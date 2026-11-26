import { createHash } from "node:crypto";
import { cp, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Uses the application's migration code, after a verified complete directory backup.
// --check never opens the backend and therefore never triggers migration writes.
const [directoryArgument, mode = "--check"] = process.argv.slice(2);
if (!directoryArgument || !["--check", "--apply"].includes(mode)) {
  throw new Error("用法：node scripts/upgrade-workspace.mjs <工作区目录> [--check|--apply]");
}
const directory = await realpath(resolve(directoryArgument));
const originalFiles = await inventory(directory);
const index = JSON.parse(await readFile(join(directory, "workspace.json"), "utf8"));
if (index.format !== "task-workbench-workspace" || !Array.isArray(index.taskIds)) throw new Error("所选目录不是任务工作区。");
const taskFiles = await Promise.all(index.taskIds.map(async (id) => {
  const task = JSON.parse(await readFile(join(directory, "tasks", encodeURIComponent(id), "task.json"), "utf8"));
  return { id, task };
}));
const recordCount = taskFiles.reduce((sum, { task }) => sum + task.workLogs.length, 0);
const attachmentCount = taskFiles.reduce((sum, { task }) => sum + task.attachments.filter((item) => !item.historical).length, 0);
// Audit indexed attachment bytes even in read-only mode; no backend is opened here.
for (const { id, task } of taskFiles) {
  const byId = new Map(task.attachments.map((meta) => [meta.id, meta]));
  for (const record of task.workLogs) for (const reference of Object.values(record.attachmentRefs ?? {})) {
    if (byId.get(reference)?.historical !== true) throw new Error(`记录 ${record.id} 的历史附件引用无效。`);
  }
  for (const meta of task.attachments) {
    const safeName = meta.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").slice(0, 120) || "attachment";
    const path = `tasks/${encodeURIComponent(id)}/attachments/${meta.folder ? `${meta.folder}/` : ""}${encodeURIComponent(meta.id)}--${safeName}`;
    const file = originalFiles.get(path);
    if (!file || file.size !== meta.size || (meta.contentHash && file.hash !== meta.contentHash)) throw new Error(`附件缺失或内容不符：${path}`);
  }
}
const report = { directory, tasks: taskFiles.length, folders: index.folders.length, records: recordCount, attachments: attachmentCount, historicalAttachments: taskFiles.reduce((sum, { task }) => sum + task.attachments.filter((item) => item.historical).length, 0), files: originalFiles.size, bytes: [...originalFiles.values()].reduce((sum, file) => sum + file.size, 0), needsUpgrade: taskFiles.filter(({ task }) => (task.schemaVersion ?? 0) < 4).length, verifiedAttachmentContent: true };
if (mode === "--check") {
  console.log(JSON.stringify(report, null, 2));
} else {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = join(dirname(directory), `${basename(directory)}-before-record-versions-${timestamp}`);
  await cp(directory, backup, { recursive: true, force: false, errorOnExist: true });
  assertSameInventory(originalFiles, await inventory(backup), "升级前备份校验失败");
  assertSameInventory(originalFiles, await inventory(directory), "备份期间原工作区发生变化，请停止编辑后重试");
  console.log(`完整备份已验证：${backup}`);

  const { createServer } = await import("vite");
  const { createNodeDirectoryHandle } = await import("./lib/node-directory-handle.mjs");
  const projectRoot = fileURLToPath(new URL("..", import.meta.url));
  const server = await createServer({ root: projectRoot, appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  let backend;
  try {
    globalThis.window ??= new EventTarget();
    const { LocalDirectoryBackend } = await server.ssrLoadModule("/src/local-directory-backend.ts");
    backend = new LocalDirectoryBackend(await createNodeDirectoryHandle(directory));
    const loaded = await backend.loadWorkspace();
    if (loaded.state.tasks.length !== report.tasks || loaded.state.folders.length !== report.folders) throw new Error("升级后任务或文件夹数量不符。");
    const records = [];
    for (const task of loaded.state.tasks) records.push(...await backend.listWorkLogs(task.id, true));
    if (records.length !== recordCount) throw new Error("升级后工作记录数量不符。");
    const { validateWorkLogGraph } = await server.ssrLoadModule("/src/worklog-versions.ts");
    validateWorkLogGraph(records);
    for (const record of records) {
      if (!record.chainId || record.parentId === undefined || record.fixed === undefined || record.deletedAt === undefined || record.autoFixedAt === undefined || !record.attachmentRefs) throw new Error("升级后存在不完整的版本信息。");
    }
    const recordsById = new Map(records.map((record) => [record.id, record]));
    for (const { task } of taskFiles) for (const original of task.workLogs) {
      const record = recordsById.get(original.id);
      if (!record || record.taskId !== original.taskId || record.workDate !== original.workDate) throw new Error("升级改变了原记录标识、任务或日期。");
    }
    let historicalAttachments = 0;
    for (const { id } of taskFiles) {
      const task = JSON.parse(await readFile(join(directory, "tasks", encodeURIComponent(id), "task.json"), "utf8"));
      const attachmentIds = new Set(task.attachments.map((meta) => meta.id));
      for (const record of records.filter((item) => item.taskId === id)) {
        for (const snapshotId of Object.values(record.attachmentRefs)) if (!attachmentIds.has(snapshotId)) throw new Error(`记录 ${record.id} 的历史附件不存在。`);
      }
      for (const meta of task.attachments) {
        const blob = await backend.readAttachment(meta.id);
        if (!blob || blob.size !== meta.size) throw new Error(`附件 ${meta.name} 缺失或大小不符。`);
        const hash = createHash("sha256").update(new Uint8Array(await blob.arrayBuffer())).digest("hex");
        if (meta.contentHash && hash !== meta.contentHash) throw new Error(`附件 ${meta.name} 的内容摘要不符。`);
        if (meta.historical) historicalAttachments++;
      }
    }
    const upgraded = await inventory(directory);
    for (const [path, file] of originalFiles) {
      // Task and workspace indexes are the only original files migration may change.
      if (path === "workspace.json" || /(^|\/)task\.json$/.test(path)) continue;
      if (upgraded.get(path)?.hash !== file.hash) throw new Error(`升级改变了原始文件内容：${path}`);
    }
    await backend.loadWorkspace();
    assertSameInventory(upgraded, await inventory(directory), "重复打开后仍在修改数据，迁移未达到幂等");
    const result = { ...report, backup, upgraded: true, fixedRecords: records.filter((item) => item.fixed).length, independentChains: new Set(records.map((item) => item.chainId)).size, historicalAttachments, verifiedOriginalContent: true, verifiedAttachmentContent: true, verifiedIdempotency: true };
    await writeFile(join(backup, "record-version-upgrade-report.json"), JSON.stringify(result, null, 2), { flag: "wx" });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`升级未完成，完整原始备份保留在：${backup}`);
    throw error;
  } finally {
    backend?.close();
    await server.close();
  }
}

async function inventory(root) {
  const files = new Map();
  async function walk(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink()) throw new Error("工作区包含符号链接，请先使用没有符号链接的完整目录副本。");
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        const content = await readFile(path);
        files.set(relative(root, path).split(sep).join("/"), { hash: createHash("sha256").update(content).digest("hex"), size: (await stat(path)).size });
      }
    }
  }
  await walk(root);
  return files;
}

function assertSameInventory(expected, actual, message) {
  if (expected.size !== actual.size) throw new Error(message);
  for (const [path, value] of expected) if (actual.get(path)?.hash !== value.hash) throw new Error(`${message}：${path}`);
}
