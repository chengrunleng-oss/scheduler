import test, { after } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { createBackupArchive, parseBackupPackage } = await source.load("backup.ts");
const { createEmptyState } = await source.load("domain.ts");
after(() => source.close());

function task() {
  return { id: "task-1", title: "Backup task", notes: "", descriptionMarkdown: "", priority: "low", dueDate: "", tag: "", status: "active", folderId: null, order: 0, resolvedAt: null, pendingResolution: null, rescheduleHistory: [], statusHistory: [], createdAt: 100, updatedAt: 100 };
}

test("backup export writes schema v7 identity, revision, and content summary", async () => {
  const state = { ...createEmptyState(), tasks: [task()] };
  const workspace = { state, workLogs: [], attachments: [], attachmentBlobs: new Map() };
  const backend = { available: true, exportSnapshot: async () => workspace };
  const archive = await createBackupArchive(state, backend);
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  const manifest = JSON.parse(await zip.file("manifest.json").async("text"));
  assert.equal(manifest.schemaVersion, 7);
  assert.ok(manifest.workspaceId);
  assert.ok(manifest.snapshotId);
  assert.equal(manifest.contentSummary.tasks, 1);
  assert.equal(manifest.contentSummary.attachments, 0);
  assert.ok(manifest.entityRevisions["task:task-1"]);

  const input = Object.assign(new Uint8Array(await archive.arrayBuffer()), { name: "backup.zip", type: "application/zip" });
  const parsed = await parseBackupPackage(input);
  assert.equal(parsed.recovered, true);
  assert.equal(parsed.sourceVersion, 7);
  assert.equal(parsed.workspace.metadata.snapshotId, manifest.snapshotId);
});

test("ZIP backup round-trips attachment folders including empty ones (TEST-V10-022)", async () => {
  const state = { ...createEmptyState(), tasks: [task()] };
  // Node 下 jszip 不接受 Blob 作为写入源，这里用带 arrayBuffer() 的 Uint8Array 代替（hashBlob 只用到 arrayBuffer）。
  const bytes = new TextEncoder().encode("abc");
  const blobLike = Object.assign(bytes, { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  const attachment = { id: "a-1", taskId: "task-1", name: "报告.pdf", type: "application/pdf", size: 3, lastModified: 100, kind: "pdf", createdAt: 100, folder: "归档/2026" };
  const workspace = {
    state,
    workLogs: [],
    attachments: [attachment],
    attachmentBlobs: new Map([["a-1", blobLike]]),
    attachmentFolders: { "task-1": ["归档", "归档/2026", "空目录"] },
  };
  const backend = { available: true, exportSnapshot: async () => workspace };
  const archive = await createBackupArchive(state, backend);
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  const manifest = JSON.parse(await zip.file("manifest.json").async("text"));
  assert.deepEqual(manifest.attachmentFolders["task-1"], ["归档", "归档/2026", "空目录"]);

  const input = Object.assign(new Uint8Array(await archive.arrayBuffer()), { name: "backup.zip", type: "application/zip" });
  const parsed = await parseBackupPackage(input);
  assert.equal(parsed.recovered, true);
  assert.deepEqual(parsed.workspace.attachmentFolders["task-1"], ["归档", "归档/2026", "空目录"]);
  assert.equal(parsed.workspace.attachments[0].folder, "归档/2026");
});

test("a backup with a malformed attachment folder list is rejected (TEST-V10-022)", async () => {
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify({ format: "task-workbench-backup", schemaVersion: 5, exportedAt: new Date(0).toISOString(), appState: { ...createEmptyState(), tasks: [task()] }, workLogs: [], attachments: [], attachmentFolders: { "task-1": "不是数组" } }));
  const blob = await zip.generateAsync({ type: "blob" });
  const input = Object.assign(new Uint8Array(await blob.arrayBuffer()), { name: "broken.zip", type: "application/zip" });
  const parsed = await parseBackupPackage(input);
  assert.equal(parsed.recovered, false);
  assert.match(parsed.message, /清单结构无效/);
});

test("schema v5 ZIP backups remain readable with conservative merge metadata", async () => {
  const state = { ...createEmptyState(), tasks: [task()] };
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify({ format: "task-workbench-backup", schemaVersion: 5, exportedAt: new Date(0).toISOString(), appState: state, workLogs: [], attachments: [] }));
  const blob = await zip.generateAsync({ type: "blob" });
  const input = Object.assign(new Uint8Array(await blob.arrayBuffer()), { name: "backup-v5.zip", type: "application/zip" });
  const parsed = await parseBackupPackage(input);
  assert.equal(parsed.recovered, true);
  assert.equal(parsed.sourceVersion, 5);
  assert.equal(parsed.workspace.metadata, undefined);
  assert.match(parsed.message, /保守合并/);
});

function version(id, overrides = {}) {
  return { id, taskId: "task-1", workDate: "2026-11-25", contentMarkdown: `# ${id}\n\n完整内容`, progressPercent: 25, createdAt: 100, updatedAt: 100, chainId: id, parentId: null, fixed: true, autoFixedAt: 100, deletedAt: null, attachmentRefs: {}, ...overrides };
}

async function zipInput(zip) {
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return Object.assign(bytes, { name: "versions.zip", type: "application/zip" });
}

test("v7 keeps same-day independent records, branches, and recycled children without ZIP collisions", async () => {
  const state = { ...createEmptyState(), tasks: [task()] };
  const records = [version("root:a"), version("root_a"), version("child", { chainId: "root:a", parentId: "root:a", fixed: false, deletedAt: 200 })];
  const archive = await createBackupArchive(state, { available: true, exportSnapshot: async () => ({ state, workLogs: records, attachments: [], attachmentBlobs: new Map() }) });
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  const manifest = JSON.parse(await zip.file("manifest.json").async("text"));
  assert.equal(new Set(manifest.workLogs.map((entry) => entry.path)).size, 3);
  const parsed = await parseBackupPackage(await zipInput(zip));
  assert.equal(parsed.recovered, true, parsed.message);
  assert.deepEqual(parsed.workspace.workLogs, records);
});

test("legacy v6 records migrate as separate roots without changing their full content or dates", async () => {
  const state = { ...createEmptyState(), tasks: [task()] };
  const record = { id: "task-1::2026-01-01", taskId: "task-1", workDate: "2026-01-01", progressPercent: 45, createdAt: 100, updatedAt: 200 };
  const zip = new JSZip();
  zip.file("old.md", "# 历史全文\n\n不能丢失");
  zip.file("manifest.json", JSON.stringify({ format: "task-workbench-backup", schemaVersion: 6, exportedAt: new Date(0).toISOString(), workspaceId: "legacy", snapshotId: "s1", parentSnapshotId: null, contentSummary: { tasks: 1, folders: 0, workLogs: 1, attachments: 0, attachmentBytes: 0 }, entityRevisions: {}, tombstones: [], appState: state, workLogs: [{ ...record, path: "old.md" }], attachments: [] }));
  const parsed = await parseBackupPackage(await zipInput(zip));
  assert.equal(parsed.recovered, true, parsed.message);
  assert.equal(parsed.sourceVersion, 6);
  assert.equal(parsed.workspace.workLogs[0].chainId, record.id);
  assert.equal(parsed.workspace.workLogs[0].parentId, null);
  assert.equal(parsed.workspace.workLogs[0].fixed, true);
  assert.equal(parsed.workspace.workLogs[0].workDate, record.workDate);
  assert.equal(parsed.workspace.workLogs[0].contentMarkdown, "# 历史全文\n\n不能丢失");
});

test("v7 verifies worklog content before restoring version metadata", async () => {
  const state = { ...createEmptyState(), tasks: [task()] };
  const archive = await createBackupArchive(state, { available: true, exportSnapshot: async () => ({ state, workLogs: [version("root")], attachments: [], attachmentBlobs: new Map() }) });
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  const manifest = JSON.parse(await zip.file("manifest.json").async("text"));
  zip.file(manifest.workLogs[0].path, "被修改的正文");
  const parsed = await parseBackupPackage(await zipInput(zip));
  assert.equal(parsed.recovered, false);
  assert.match(parsed.message, /工作记录校验失败/);
});

test("version backup rejects dangling/cyclic ancestry and missing historical attachment data", async () => {
  const state = { ...createEmptyState(), tasks: [task()] };
  const backend = (workLogs, attachments = [], attachmentBlobs = new Map()) => ({ available: true, exportSnapshot: async () => ({ state, workLogs, attachments, attachmentBlobs }) });
  await assert.rejects(createBackupArchive(state, backend([version("child", { parentId: "missing" })])), /来源缺失/);
  await assert.rejects(createBackupArchive(state, backend([version("a", { parentId: "b", chainId: "a" }), version("b", { parentId: "a", chainId: "a" })])), /循环/);
  await assert.rejects(createBackupArchive(state, backend([version("root", { attachmentRefs: { original: "missing" } })])), /历史附件引用无效/);
  const attachment = { id: "historical", taskId: "task-1", name: "历史图片.png", size: 3, type: "image/png", kind: "image", createdAt: 100, lastModified: 100, historical: true };
  await assert.rejects(createBackupArchive(state, backend([version("root", { attachmentRefs: { original: "historical" } })], [attachment])), /缺少内容/);
  await assert.rejects(createBackupArchive(state, backend([version("root", { attachmentRefs: { original: "historical" } })], [{ ...attachment, historical: false }], new Map([["historical", new Blob(["abc"])]]))), /历史附件引用无效/);
});

test("historical attachment snapshots and their references survive a backup round trip", async () => {
  const state = { ...createEmptyState(), tasks: [task()] };
  const record = version("root", { contentMarkdown: "![原图](attachment:original)", attachmentRefs: { original: "historical" } });
  const bytes = new TextEncoder().encode("old-image");
  const attachment = { id: "historical", taskId: "task-1", name: "原图.png", size: bytes.length, type: "image/png", kind: "image", createdAt: 100, lastModified: 100, historical: true };
  const archive = await createBackupArchive(state, { available: true, exportSnapshot: async () => ({ state, workLogs: [record], attachments: [attachment], attachmentBlobs: new Map([["historical", new Blob([bytes])]]) }) });
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  const parsed = await parseBackupPackage(await zipInput(zip));
  assert.equal(parsed.recovered, true, parsed.message);
  assert.equal(parsed.workspace.attachments[0].historical, true);
  assert.deepEqual(parsed.workspace.workLogs[0].attachmentRefs, record.attachmentRefs);
  assert.equal(await parsed.workspace.attachmentBlobs.get("historical").text(), "old-image");
});
