import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";
import { registerWorkspaceBackendContract } from "./workspace-backend.contract.mjs";

const contractDirectory = "workspace-backend-contract";

registerWorkspaceBackendContract("LocalDirectoryBackend", async (page) => {
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  await page.evaluate(async (directoryName) => {
    const storageRoot = await navigator.storage.getDirectory();
    try { await storageRoot.removeEntry(directoryName, { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const directory = await storageRoot.getDirectoryHandle(directoryName, { create: true });
    const LocalDirectoryBackend = globalThis.__localDirectoryBackendForTests;
    const backend = new LocalDirectoryBackend(directory);
    await backend.importSnapshot({ state: globalThis.__createDefaultStateForTests(), workLogs: [], attachments: [], attachmentBlobs: new Map() });
    globalThis.__workspaceBackendContractTarget = backend;
  }, contractDirectory);
}, async (page) => {
  const layout = await page.evaluate(async (directoryName) => {
    const root = await navigator.storage.getDirectory();
    const workspace = await root.getDirectoryHandle(directoryName);
    const names = [];
    for await (const [name, handle] of workspace.entries()) names.push(`${handle.kind}:${name}`);
    const tasks = await workspace.getDirectoryHandle("tasks");
    const task = await tasks.getDirectoryHandle(encodeURIComponent("contract-task"));
    const taskNames = [];
    for await (const [name, handle] of task.entries()) taskNames.push(`${handle.kind}:${name}`);
    const worklogs = await task.getDirectoryHandle("worklogs");
    const worklogNames = [];
    for await (const [name] of worklogs.entries()) worklogNames.push(name);
    const attachments = await task.getDirectoryHandle("attachments");
    const attachmentNames = [];
    for await (const [name] of attachments.entries()) attachmentNames.push(name);
    const index = JSON.parse(await (await (await workspace.getFileHandle("workspace.json")).getFile()).text());
    return { names, taskNames, worklogNames, attachmentNames, format: index.format };
  }, contractDirectory);

  expect(layout.names).toEqual(expect.arrayContaining(["file:workspace.json", "directory:tasks", "directory:trash"]));
  expect(layout.taskNames).toEqual(expect.arrayContaining(["file:task.json", "file:description.md", "directory:worklogs", "directory:attachments"]));
  expect(layout.worklogNames).toHaveLength(1);
  expect(layout.worklogNames[0]).toMatch(/^worklog-v4-[a-f0-9-]+\.md$/);
  expect(layout.attachmentNames.some((name) => name.includes("renamed.txt"))).toBe(true);
  expect(layout.format).toBe("task-workbench-workspace");
});

test("migration uses Windows-safe temporary names and leaves no temporary files", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry("windows-name-workspace", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const rawDirectory = await root.getDirectoryHandle("windows-name-workspace", { create: true });
    const guard = (directory) => new Proxy(directory, {
      get(target, property) {
        if (property === "getFileHandle") return async (name, options) => {
          if (name.startsWith(".") && name.includes(".tmp-")) throw new DOMException("Name is not allowed", "NotAllowedError");
          return target.getFileHandle(name, options);
        };
        if (property === "removeEntry") return async (name, options) => {
          if (name.startsWith(".") && name.includes(".tmp-")) throw new DOMException("Name is not allowed", "NotAllowedError");
          return target.removeEntry(name, options);
        };
        if (property === "getDirectoryHandle") return async (name, options) => guard(await target.getDirectoryHandle(name, options));
        if (property === "entries") return async function* () {
          for await (const [name, handle] of target.entries()) yield [name, handle.kind === "directory" ? guard(handle) : handle];
        };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const backend = new globalThis.__localDirectoryBackendForTests(guard(rawDirectory));
    const snapshot = { state: globalThis.__createDefaultStateForTests(), workLogs: [], attachments: [], attachmentBlobs: new Map() };
    await backend.importSnapshot(snapshot);
    const names = [];
    const collect = async (directory, prefix = "") => {
      for await (const [name, handle] of directory.entries()) {
        names.push(`${prefix}${name}`);
        if (handle.kind === "directory") await collect(handle, `${prefix}${name}/`);
      }
    };
    await collect(rawDirectory);
    return { hasIndex: names.includes("workspace.json"), hasTasks: names.includes("tasks"), hasTrash: names.includes("trash"), temporary: names.filter((name) => /(^|\/)tmp-/.test(name)) };
  });

  expect(result).toEqual({ hasIndex: true, hasTasks: true, hasTrash: true, temporary: [] });
});

test("same-day worklog conflicts persist as two independent local files", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry("worklog-conflict-workspace", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const directory = await root.getDirectoryHandle("worklog-conflict-workspace", { create: true });
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const base = { taskId: "task-1", workDate: "2026-08-14", progressPercent: 40, createdAt: 100, updatedAt: 200 };
    await backend.importSnapshot({
      state,
      workLogs: [
        { ...base, id: "task-1::2026-08-14", contentMarkdown: "current" },
        { ...base, id: "worklog-imported-test", contentMarkdown: "incoming", conflictOrigin: "imported", updatedAt: 201 },
      ],
      attachments: [],
      attachmentBlobs: new Map(),
    });
    const records = await backend.listWorkLogs("task-1");
    const tasks = await directory.getDirectoryHandle("tasks");
    const task = await tasks.getDirectoryHandle(encodeURIComponent("task-1"));
    const worklogs = await task.getDirectoryHandle("worklogs");
    const files = [];
    for await (const [name] of worklogs.entries()) files.push(name);
    backend.close();
    return { records: records.map(({ id, contentMarkdown, conflictOrigin }) => ({ id, contentMarkdown, conflictOrigin: conflictOrigin ?? null })), files: files.sort() };
  });

  expect(result.records).toEqual(expect.arrayContaining([
    { id: "task-1::2026-08-14", contentMarkdown: "current", conflictOrigin: null },
    { id: "worklog-imported-test", contentMarkdown: "incoming", conflictOrigin: "imported" },
  ]));
  expect(result.files).toHaveLength(2);
  expect(result.files).toContain("2026-08-14.md");
  expect(result.files.some((name) => /^2026-08-14\.conflict-[a-f0-9]{8}\.md$/.test(name))).toBe(true);
});

test("latest import recovery survives reopening the local directory backend", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry("import-recovery-workspace", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const directory = await root.getDirectoryHandle("import-recovery-workspace", { create: true });
    const first = new globalThis.__localDirectoryBackendForTests(directory);
    await first.saveImportRecovery({
      createdAt: "2026-08-14T08:00:00.000Z",
      backup: new Blob(["durable-backup"], { type: "application/zip" }),
      report: { mode: "merge", applied: 2, affectedTaskIds: ["task-1"] },
    });
    first.close();
    const reopened = new globalThis.__localDirectoryBackendForTests(directory);
    const recovery = await reopened.loadImportRecovery();
    reopened.close();
    return recovery ? { createdAt: recovery.createdAt, backup: await recovery.backup.text(), report: recovery.report } : null;
  });
  expect(result).toEqual({
    createdAt: "2026-08-14T08:00:00.000Z",
    backup: "durable-backup",
    report: { mode: "merge", applied: 2, affectedTaskIds: ["task-1"] },
  });
});

test("directory picker creates an empty local workspace without browser fallback", async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("picker-workspace", { recursive: true }); } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
      return root.getDirectoryHandle("picker-workspace", { create: true });
    };
  });
  await page.goto("/");
  await expect(page.locator(".task-item")).toHaveCount(0);
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await expect(page.locator("#workspaceSetupDialog")).toBeVisible();
  await page.locator("#workspaceSetupEmpty").click();
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：picker-workspace");
  await expect(page.locator(".task-item")).toHaveCount(0);
  const createControls = page.locator(".create-task-action, .create-folder-action");
  await expect(createControls).not.toHaveCount(0);
  for (const control of await createControls.all()) {
    await expect(control).toBeEnabled();
    await expect(control).toHaveAttribute("aria-disabled", "false");
    await expect(control).not.toHaveAttribute("title", "请先选择本地工作区目录");
  }

  const workspaceFormat = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const workspace = await root.getDirectoryHandle("picker-workspace");
    return JSON.parse(await (await (await workspace.getFileHandle("workspace.json")).getFile()).text()).format;
  });
  expect(workspaceFormat).toBe("task-workbench-workspace");

  await expect(page.locator("#useBrowserStorage")).toHaveCount(0);
});

test("local workspace writes keep browser storage free of business data", async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("storage-purity-workspace", { recursive: true }); } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
      return root.getDirectoryHandle("storage-purity-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupEmpty").click();
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：storage-purity-workspace");

  await page.locator(".root-create-actions .create-task-action").click();
  const form = page.locator('form.inline-create[data-inline-kind="task"][data-folder-id="root"]');
  await form.locator('input[name="title"]').fill("本地目录纯度验证");
  await form.locator('input[name="title"]').press("Enter");
  await expect(page.getByRole("listitem", { name: /本地目录纯度验证/ })).toBeVisible();
  await page.getByRole("listitem", { name: /本地目录纯度验证/ }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#newWorklog").click();
  await page.locator("#worklogEditor [contenteditable='true'], #worklogEditor textarea").first().fill("本地目录工作记录");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
  await page.locator("#attachmentsTab").click();
  await page.locator("#attachmentFile").setInputFiles({ name: "purity.txt", mimeType: "text/plain", buffer: Buffer.from("本地目录附件") });
  await expect(page.locator(".attachment-row")).toHaveCount(1, { timeout: 20_000 });

  const current = await page.evaluate(() => ({
    workspaceId: globalThis.__workspaceBackendForTests.workspaceId,
    taskId: document.querySelector(".task-item")?.dataset.id,
  }));
  expect(current.workspaceId).toEqual(expect.any(String));
  expect(current.taskId).toEqual(expect.any(String));
  const viewKey = `task-workbench-view-v1:${encodeURIComponent(current.workspaceId)}`;
  await expect.poll(() => page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const view = JSON.parse(raw);
    return { selectedTaskId: view.selectedTaskId, workspaceTab: view.workspaceTab };
  }, viewKey)).toEqual({ selectedTaskId: current.taskId, workspaceTab: "attachments" });

  const storage = await page.evaluate(async (key) => ({
    localStorageKeys: Object.keys(localStorage).sort(),
    localStorageValues: Object.keys(localStorage).map((name) => localStorage.getItem(name)).join("\n"),
    viewVersion: JSON.parse(localStorage.getItem(key)).version,
    databases: typeof indexedDB.databases === "function" ? (await indexedDB.databases()).map((database) => database.name).filter(Boolean).sort() : [],
  }), viewKey);
  expect(storage.localStorageKeys).toEqual(["task-workbench-preferences-v1", viewKey].sort());
  expect(storage.viewVersion).toBe(1);
  for (const businessContent of ["本地目录纯度验证", "本地目录工作记录", "purity.txt", "本地目录附件"]) {
    expect(storage.localStorageValues).not.toContain(businessContent);
  }
  expect(storage.databases).toEqual(["task-workbench-workspace-handles-v1"]);
});

test("renaming a task keeps its physical directory and local content", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry("rename-directory-workspace", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const directory = await root.getDirectoryHandle("rename-directory-workspace", { create: true });
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "rename-stable-task", title: "重命名前标题", descriptionMarkdown: "重命名后描述仍在" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    await backend.saveWorkLog({ taskId: task.id, workDate: "2026-08-13", contentMarkdown: "重命名后记录仍在", progressPercent: 42 });
    const attachment = await backend.putAttachment(task.id, new File(["重命名后附件仍在"], "rename-proof.txt", { type: "text/plain" }));
    const tasksDirectory = await directory.getDirectoryHandle("tasks");
    const before = [];
    for await (const [name] of tasksDirectory.entries()) before.push(name);
    await backend.saveTask({ ...task, title: "重命名后标题", updatedAt: Date.now() });
    const after = [];
    for await (const [name] of tasksDirectory.entries()) after.push(name);
    const loaded = await backend.loadWorkspace();
    const reloadedTask = loaded.state.tasks.find((item) => item.id === task.id);
    const worklog = (await backend.listWorkLogs(task.id))[0];
    const attachmentText = await (await backend.readAttachment(attachment.id))?.text();
    backend.close();
    return { before, after, title: reloadedTask?.title, description: reloadedTask?.descriptionMarkdown, worklog: worklog?.contentMarkdown, attachmentText };
  });
  expect(result.before).toEqual([encodeURIComponent("rename-stable-task")]);
  expect(result.after).toEqual(result.before);
  expect(result.title).toBe("重命名后标题");
  expect(result.description).toBe("重命名后描述仍在");
  expect(result.worklog).toBe("重命名后记录仍在");
  expect(result.attachmentText).toBe("重命名后附件仍在");
});

test("missing workspace index with remaining content is protected from reads and writes", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry("missing-index-workspace", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const directory = await root.getDirectoryHandle("missing-index-workspace", { create: true });
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const empty = await backend.loadWorkspace();
    await directory.getDirectoryHandle("tasks", { create: true });
    const messages = [];
    for (const operation of [
      () => backend.loadWorkspace(),
      () => backend.saveWorkspaceIndex(empty.state),
    ]) {
      try { await operation(); messages.push(""); }
      catch (error) { messages.push(error instanceof Error ? error.message : String(error)); }
    }
    const names = [];
    for await (const [name] of directory.entries()) names.push(name);
    let indexCreated = true;
    try { await directory.getFileHandle("workspace.json"); } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") indexCreated = false;
      else throw error;
    }
    return { emptyRecovered: empty.recovered, messages, names, indexCreated };
  });

  expect(result.emptyRecovered).toBe(false);
  expect(result.messages).toEqual([
    expect.stringContaining("缺少 workspace.json"),
    expect.stringContaining("缺少 workspace.json"),
  ]);
  expect(result.names).toEqual(["tasks"]);
  expect(result.indexCreated).toBe(false);
});

test("removed saved directory falls back safely and can be replaced", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("__workspace_picker_target", localStorage.getItem("__workspace_picker_target") || "stale-workspace");
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const name = localStorage.getItem("__workspace_picker_target");
      if (!name) throw new Error("Missing picker target");
      return root.getDirectoryHandle(name, { create: true });
    };
  });
  await page.goto("/");
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupEmpty").click();
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：stale-workspace");

  await page.evaluate(async () => {
    localStorage.setItem("__workspace_picker_target", "replacement-workspace");
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("stale-workspace", { recursive: true });
    try { await root.removeEntry("replacement-workspace", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
  });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-app-ready", "true");
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("原工作区不可用：stale-workspace");
  await expect(page.locator("#chooseWorkspaceDirectory")).toHaveAccessibleName("改选本地目录");
  await expect(page.locator("#reauthorizeWorkspaceDirectory")).toBeHidden();
  await expect(page.locator(".task-item")).toHaveCount(0);
  await expect(page.locator(".root-create-actions .create-task-action")).toBeDisabled();

  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await expect(page.locator("#workspaceSetupDialog")).toBeVisible();
  await page.locator("#workspaceSetupEmpty").click();
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：replacement-workspace");
  await expect(page.locator(".task-item")).toHaveCount(0);
});

test("LocalDirectoryBackend rejects a stale workspace revision", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const message = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("revision-workspace", { create: true });
    const LocalDirectoryBackend = globalThis.__localDirectoryBackendForTests;
    const backend = new LocalDirectoryBackend(directory);
    const initial = await backend.loadWorkspace();
    await backend.saveWorkspaceIndex(initial.state);
    await backend.loadWorkspace();
    const indexHandle = await directory.getFileHandle("workspace.json");
    const index = JSON.parse(await (await indexHandle.getFile()).text());
    index.revision += 1;
    const writable = await indexHandle.createWritable();
    await writable.write(JSON.stringify(index));
    await writable.close();
    try {
      await backend.saveWorkspaceIndex(initial.state);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
  expect(message).toContain("已被其它页面或程序修改");
});

test("state undo restores a trashed task with its complete local content", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const restored = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("undo-workspace", { create: true });
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "undo-task", title: "完整撤销任务", descriptionMarkdown: "保留描述" };
    const withTask = { ...state, tasks: [task] };
    await backend.saveWorkspaceIndex(withTask);
    await backend.saveWorkLog({ taskId: task.id, workDate: "2026-08-13", contentMarkdown: "保留记录", progressPercent: 50 });
    const attachment = await backend.putAttachment(task.id, new File(["keep attachment"], "keep.txt", { type: "text/plain" }));
    await backend.saveWorkspaceIndex({ ...withTask, tasks: [] });
    await backend.saveWorkspaceIndex(withTask);
    const tasks = await directory.getDirectoryHandle("tasks");
    const trash = await directory.getDirectoryHandle("trash");
    let inTrash = true;
    try { await trash.getDirectoryHandle(encodeURIComponent(task.id)); } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") inTrash = false;
      else throw error;
    }
    return {
      description: (await backend.loadWorkspace()).state.tasks.find((item) => item.id === task.id)?.descriptionMarkdown,
      worklog: (await backend.listWorkLogs(task.id))[0]?.contentMarkdown,
      attachment: await (await backend.readAttachment(attachment.id))?.text(),
      taskDirectoryRestored: Boolean(await tasks.getDirectoryHandle(encodeURIComponent(task.id))),
      inTrash,
    };
  });
  expect(restored).toEqual({
    description: "保留描述",
    worklog: "保留记录",
    attachment: "keep attachment",
    taskDirectoryRestored: true,
    inTrash: false,
  });
});

test("external description, worklog, and attachment changes are rejected", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const conflicts = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("content-conflicts", { create: true });
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "conflict-task", title: "冲突测试", descriptionMarkdown: "browser description" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    const worklog = await backend.saveWorkLog({ taskId: task.id, workDate: "2026-08-13", contentMarkdown: "browser log", progressPercent: 10 });
    const attachment = await backend.putAttachment(task.id, new File(["browser attachment"], "notes.txt", { type: "text/plain" }));
    await backend.loadWorkspace();
    await backend.getWorkLog(task.id, "2026-08-13");
    await backend.readAttachment(attachment.id);

    const taskDirectory = await (await directory.getDirectoryHandle("tasks")).getDirectoryHandle(encodeURIComponent(task.id));
    const write = async (parent, name, content) => {
      const writable = await (await parent.getFileHandle(name)).createWritable();
      await writable.write(content);
      await writable.close();
    };
    await write(taskDirectory, "description.md", "external description");
    const worklogs = await taskDirectory.getDirectoryHandle("worklogs");
    let worklogName = "";
    for await (const [name, handle] of worklogs.entries()) {
      if (handle.kind === "file" && (await (await handle.getFile()).text()).includes(`id: ${JSON.stringify(worklog.id)}\n`)) worklogName = name;
    }
    if (!worklogName) throw new Error("The saved worklog file could not be found.");
    await write(worklogs, worklogName, "external log");
    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const names = [];
    for await (const [name] of attachments.entries()) names.push(name);
    await write(attachments, names[0], "external attachment");

    const messages = [];
    for (const operation of [
      () => backend.saveDescription(task.id, "next description"),
      () => backend.saveWorkLog({ id: worklog.id, taskId: task.id, workDate: worklog.workDate, contentMarkdown: "next log", progressPercent: 20 }),
      () => backend.saveAttachment(attachment.id, new Blob(["next attachment"], { type: "text/plain" })),
    ]) {
      try { await operation(); messages.push(""); }
      catch (error) { messages.push(`${error.name}:${error.message}`); }
    }
    const copy = await backend.saveConflictCopy({ kind: "description", taskId: task.id }, new Blob(["browser copy"]));
    return { messages, copy, externalDescription: await (await (await taskDirectory.getFileHandle("description.md")).getFile()).text() };
  });
  expect(conflicts.messages).toEqual([
    expect.stringContaining("WorkspaceConflictError"),
    expect.stringContaining("WorkspaceConflictError"),
    expect.stringContaining("WorkspaceConflictError"),
  ]);
  expect(conflicts.copy).toMatch(/^description\.conflict-/);
  expect(conflicts.externalDescription).toBe("external description");
});

test("invalid first migration leaves no loadable partial workspace", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const result = await page.evaluate(async () => {
    const timed = (label, operation) => Promise.race([
      operation,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout:${label}`)), 5_000)),
    ]);
    const root = await timed("storage-root", navigator.storage.getDirectory());
    try { await timed("remove-old-directory", root.removeEntry("failed-first-migration", { recursive: true })); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const directory = await timed("create-directory", root.getDirectoryHandle("failed-first-migration", { create: true }));
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const snapshot = { state: globalThis.__createDefaultStateForTests(), workLogs: [], attachments: [], attachmentBlobs: new Map() };
    const taskId = snapshot.state.tasks[0].id;
    const attachmentId = "migration-failure-attachment";
    snapshot.attachments.push({ id: attachmentId, taskId, name: "failure.bin", type: "application/octet-stream", size: 1, lastModified: 1, kind: "binary", createdAt: 1 });
    snapshot.attachmentBlobs.set(attachmentId, { size: 1, type: "application/octet-stream", arrayBuffer: async () => { throw new Error("injected attachment read failure"); } });
    let message = "";
    try { await timed("import-invalid-snapshot", backend.importSnapshot(snapshot)); } catch (error) { message = error.message; }
    const names = [];
    for await (const [name] of directory.entries()) names.push(name);
    return { message, names, loaded: await timed("load-after-failure", backend.loadWorkspace()) };
  });
  expect(result.message).toContain("恢复附件 migration-failure-attachment失败");
  expect(result.names).not.toContain("workspace.json");
  expect(result.names).not.toContain(".task-workbench-migration.json");
  expect(result.loaded.recovered).toBe(false);
});

test("invalid replacement migration preserves the existing workspace", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry("rollback-workspace", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const directory = await root.getDirectoryHandle("rollback-workspace", { create: true });
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const original = { ...state.tasks[0], id: "original-task", title: "迁移前任务", descriptionMarkdown: "迁移前描述" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [original] });
    await backend.saveWorkLog({ taskId: original.id, workDate: "2026-08-13", contentMarkdown: "迁移前记录", progressPercent: 30 });
    const previous = await backend.exportSnapshot();
    const attachmentId = "rollback-failure-attachment";
    const invalid = { ...previous, attachments: [...previous.attachments, { id: attachmentId, taskId: original.id, name: "failure.bin", type: "application/octet-stream", size: 1, lastModified: 1, kind: "binary", createdAt: 1 }], attachmentBlobs: new Map(previous.attachmentBlobs) };
    invalid.attachmentBlobs.set(attachmentId, { size: 1, type: "application/octet-stream", arrayBuffer: async () => { throw new Error("injected attachment read failure"); } });
    let message = "";
    try { await backend.importSnapshot(invalid); } catch (error) { message = error.message; }
    const loaded = await backend.loadWorkspace();
    return {
      message,
      title: loaded.state.tasks[0]?.title,
      description: loaded.state.tasks[0]?.descriptionMarkdown,
      worklog: (await backend.listWorkLogs(original.id))[0]?.contentMarkdown,
    };
  });
  expect(result.message).toContain("恢复附件 rollback-failure-attachment失败");
  expect(result).toMatchObject({ title: "迁移前任务", description: "迁移前描述", worklog: "迁移前记录" });
});

test("permission and write failures preserve the last durable content", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry("failure-workspace", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const directory = await root.getDirectoryHandle("failure-workspace", { create: true });
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
       const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "failure-task", title: "故障任务", descriptionMarkdown: "durable" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    await backend.loadWorkspace();

    const denied = new Proxy(directory, {
      get(target, property) {
        if (property === "getFileHandle" || property === "getDirectoryHandle") return async () => {
          throw new DOMException("本地工作区需要重新授权后才能读写。", "NotAllowedError");
        };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    let permissionMessage = "";
    try { await new globalThis.__localDirectoryBackendForTests(denied).loadWorkspace(); } catch (error) { permissionMessage = error.message; }

    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const originalGetFileHandle = taskDirectory.getFileHandle.bind(taskDirectory);
    const failingTaskDirectory = new Proxy(taskDirectory, {
      get(target, property) {
        if (property === "getFileHandle") return async (name, options) => {
          const handle = await originalGetFileHandle(name, options);
          if (name === "description.md") return new Proxy(handle, {
            get(fileTarget, fileProperty) {
              if (fileProperty === "createWritable") return async () => { throw new DOMException("disk full", "QuotaExceededError"); };
              const value = Reflect.get(fileTarget, fileProperty, fileTarget);
              return typeof value === "function" ? value.bind(fileTarget) : value;
            },
          });
          return handle;
        };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const originalTasksGetDirectory = tasks.getDirectoryHandle.bind(tasks);
    const failingTasks = new Proxy(tasks, {
      get(target, property) {
        if (property === "getDirectoryHandle") return async (name, options) => name === encodeURIComponent(task.id) ? failingTaskDirectory : originalTasksGetDirectory(name, options);
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const failingRoot = new Proxy(directory, {
      get(target, property) {
        if (property === "getDirectoryHandle") return async (name, options) => name === "tasks" ? failingTasks : target.getDirectoryHandle(name, options);
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const failingBackend = new globalThis.__localDirectoryBackendForTests(failingRoot);
    await failingBackend.loadWorkspace();
    let writeError = "";
    try { await failingBackend.saveDescription(task.id, "lost change"); } catch (error) { writeError = `${error.name}:${error.message}`; }
    const durable = await (await (await taskDirectory.getFileHandle("description.md")).getFile()).text();
    return { permissionMessage, writeError, durable };
  });
  expect(result.permissionMessage).toContain("需要重新授权");
  expect(result.writeError).toContain("QuotaExceededError");
  expect(result.durable).toBe("durable");
});

test("createWritable, write, and close failures roll back the original file", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  const results = await page.evaluate(async () => {
    const storageRoot = await navigator.storage.getDirectory();
    const output = [];
    for (const failureStage of ["createWritable", "write", "close"]) {
      const directoryName = `stream-failure-${failureStage}`;
      try { await storageRoot.removeEntry(directoryName, { recursive: true }); } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
      const directory = await storageRoot.getDirectoryHandle(directoryName, { create: true });
      const backend = new globalThis.__localDirectoryBackendForTests(directory);
      const state = globalThis.__createDefaultStateForTests();
      const task = { ...state.tasks[0], id: `task-${failureStage}`, title: failureStage, descriptionMarkdown: "durable" };
      await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
      const tasks = await directory.getDirectoryHandle("tasks");
      const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
      const originalGetFileHandle = taskDirectory.getFileHandle.bind(taskDirectory);
      let injected = false;
      const failingTaskDirectory = new Proxy(taskDirectory, {
        get(target, property) {
          if (property === "getFileHandle") return async (name, options) => {
            const handle = await originalGetFileHandle(name, options);
            if (name !== "description.md") return handle;
            return new Proxy(handle, {
              get(fileTarget, fileProperty) {
                if (fileProperty === "createWritable") return async (writeOptions) => {
                  if (injected) return fileTarget.createWritable(writeOptions);
                  injected = true;
                  if (failureStage === "createWritable") throw new DOMException("create failed", "NotFoundError");
                  const writable = await fileTarget.createWritable(writeOptions);
                  return {
                    async write(data) {
                      if (failureStage === "write") throw new DOMException("write failed", "QuotaExceededError");
                      return writable.write(data);
                    },
                    async close() {
                      if (failureStage === "close") throw new DOMException("close failed", "AbortError");
                      return writable.close();
                    },
                    abort(reason) { return writable.abort(reason); },
                  };
                };
                const value = Reflect.get(fileTarget, fileProperty, fileTarget);
                return typeof value === "function" ? value.bind(fileTarget) : value;
              },
            });
          };
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const originalTasksGetDirectory = tasks.getDirectoryHandle.bind(tasks);
      const failingTasks = new Proxy(tasks, {
        get(target, property) {
          if (property === "getDirectoryHandle") return async (name, options) => name === encodeURIComponent(task.id) ? failingTaskDirectory : originalTasksGetDirectory(name, options);
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const failingRoot = new Proxy(directory, {
        get(target, property) {
          if (property === "getDirectoryHandle") return async (name, options) => name === "tasks" ? failingTasks : target.getDirectoryHandle(name, options);
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const failingBackend = new globalThis.__localDirectoryBackendForTests(failingRoot);
      await failingBackend.loadWorkspace();
      let message = "";
      try { await failingBackend.saveDescription(task.id, "new content"); } catch (error) { message = `${error.name}:${error.message}`; }
      const durable = await (await (await taskDirectory.getFileHandle("description.md")).getFile()).text();
      output.push({ failureStage, message, durable });
    }
    return output;
  });
  expect(results.map((item) => item.failureStage)).toEqual(["createWritable", "write", "close"]);
  for (const result of results) {
    expect(result.message).toBeTruthy();
    expect(result.durable).toBe("durable");
  }
});

test("worklog conflicts offer cancel, conflict copy, and external reload (TEST-V10-033)", async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("conflict-ui-workspace", { recursive: true }); } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
      return root.getDirectoryHandle("conflict-ui-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests())));
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupImport").click();
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：conflict-ui-workspace");
  await page.getByRole("listitem", { name: /确定今天最重要的一件事/ }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  // TEST-V10-033：长期描述编辑器下线，外部修改冲突流程由实际选中的工作记录文件覆盖。
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  const editor = page.locator("#worklogEditor [contenteditable='true'], #worklogEditor textarea").first();

  // 先保存独立记录，按其实际 ID 找到文件后再模拟外部修改。
  await editor.fill("browser-draft-zero");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 10_000 });
  const worklogName = await page.evaluate(async () => {
    const record = (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1"))[0];
    if (!record) throw new Error("The initial UI worklog was not saved.");
    const root = await navigator.storage.getDirectory();
    const workspace = await root.getDirectoryHandle("conflict-ui-workspace");
    const task = await (await workspace.getDirectoryHandle("tasks")).getDirectoryHandle(encodeURIComponent(record.taskId));
    const worklogs = await task.getDirectoryHandle("worklogs");
    for await (const [name, handle] of worklogs.entries()) {
      if (handle.kind === "file" && (await (await handle.getFile()).text()).includes(`id: ${JSON.stringify(record.id)}\n`)) return name;
    }
    throw new Error("The saved UI worklog file could not be found.");
  });
  const writeExternalWorklog = (content) => page.evaluate(async ({ name, value }) => {
    const root = await navigator.storage.getDirectory();
    const workspace = await root.getDirectoryHandle("conflict-ui-workspace");
    const task = await (await workspace.getDirectoryHandle("tasks")).getDirectoryHandle(encodeURIComponent("task-1"));
    const worklogs = await task.getDirectoryHandle("worklogs", { create: true });
    const writable = await (await worklogs.getFileHandle(name)).createWritable();
    await writable.write(value);
    await writable.close();
  }, { name: worklogName, value: content });
  await writeExternalWorklog("external-one");
  await editor.fill("browser-draft-one");
  await expect(page.locator("#conflictDialog")).toBeVisible({ timeout: 5_000 });
  await page.locator("#conflictCancel").click();
  await expect(page.locator("#worklogSaveStatus")).toContainText("已被其它程序修改");
  await expect(editor).toHaveValue("browser-draft-one");

  await page.locator("#worklogRetry").click();
  await expect(page.locator("#conflictDialog")).toBeVisible();
  await page.locator("#conflictCopy").click();
  await expect(page.locator("#worklogEditor textarea")).toHaveValue("external-one", { timeout: 20_000 });
  const copy = await page.evaluate(async (originalName) => {
    const root = await navigator.storage.getDirectory();
    const workspace = await root.getDirectoryHandle("conflict-ui-workspace");
    const task = await (await workspace.getDirectoryHandle("tasks")).getDirectoryHandle(encodeURIComponent("task-1"));
    const worklogs = await task.getDirectoryHandle("worklogs");
    for await (const [name, handle] of worklogs.entries()) {
      if (handle.kind === "file" && name !== originalName && name.includes(".conflict-")) return { name, content: await (await handle.getFile()).text() };
    }
    return null;
  }, worklogName);
  expect(copy).not.toBeNull();
  expect(copy.content.trimEnd()).toBe("browser-draft-one");
  await expect(page.locator("#toast")).toContainText(`已保存为 worklogs/${copy.name}`);

  await writeExternalWorklog("external-two");
  const refreshedEditor = page.locator("#worklogEditor [contenteditable='true'], #worklogEditor textarea").first();
  await refreshedEditor.fill("browser-draft-two");
  await expect(page.locator("#conflictDialog")).toBeVisible({ timeout: 5_000 });
  await page.locator("#conflictReload").click();
  await expect(page.locator("#worklogEditor textarea")).toHaveValue("external-two", { timeout: 20_000 });
});

test("task delete, UI undo, and reload restore all local task files", async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("delete-undo-ui-workspace", { recursive: true }); } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
      return root.getDirectoryHandle("delete-undo-ui-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests())));
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await Promise.all([
    page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
    page.locator("#workspaceSetupImport").click(),
  ]);
  await expect(page.locator("html")).toHaveAttribute("data-app-ready", "true");
  await page.getByRole("listitem", { name: /确定今天最重要的一件事/ }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#worklogEditor [contenteditable='true'], #worklogEditor textarea").first().fill("删除撤销后仍在");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
  await page.locator("#attachmentsTab").click();
  await page.locator("#attachmentFile").setInputFiles({ name: "undo-proof.txt", mimeType: "text/plain", buffer: Buffer.from("attachment survives") });
  await expect(page.locator(".attachment-row")).toHaveCount(1);
  await page.locator("#detailClose").click();

  const row = page.getByRole("listitem", { name: /确定今天最重要的一件事/ });
  await row.getByRole("button", { name: "更多任务操作" }).click();
  await page.locator("#moveDelete").click();
  await page.locator("#confirmOk").click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(page.getByRole("listitem", { name: /确定今天最重要的一件事/ })).toBeVisible();
  await expect(page.locator("#toast")).toContainText("撤销已保存");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-app-ready", "true");
  await page.getByRole("listitem", { name: /确定今天最重要的一件事/ }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogHistory")).toContainText("删除撤销后仍在");
  await page.locator("#attachmentsTab").click();
  await expect(page.locator(".attachment-row")).toContainText("undo-proof.txt");
  const layout = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const workspace = await root.getDirectoryHandle("delete-undo-ui-workspace");
    const trash = await workspace.getDirectoryHandle("trash");
    const names = [];
    for await (const [name] of trash.entries()) names.push(name);
    return names;
  });
  expect(layout).not.toContain(encodeURIComponent("task-1"));
});

// TEST-V10-019：附件文件树后端能力。以下用例直接驱动 LocalDirectoryBackend，验证路径规则、
// 安全写入协议（写新位置→校验→删旧位置→改元数据）与失败回滚。

async function openFolderWorkspace(page, directoryName) {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(globalThis.__localDirectoryBackendForTests));
  return page.evaluate(async ({ directoryName }) => {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry(directoryName, { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    await root.getDirectoryHandle(directoryName, { create: true });
    return directoryName;
  }, { directoryName });
}

test("attachment folders: creation rules, depth limits and empty-folder persistence (TEST-V10-019)", async ({ page }) => {
  await openFolderWorkspace(page, "attachment-folder-workspace");
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("attachment-folder-workspace");
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "folder-task", title: "文件夹任务", descriptionMarkdown: "" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });

    const errors = {};
    const attempt = async (key, run) => {
      try { await run(); errors[key] = ""; } catch (error) { errors[key] = error.message; }
    };
    await attempt("tooDeep", () => backend.createAttachmentFolder(task.id, "A/B/C/D/E"));
    await attempt("illegalName", () => backend.createAttachmentFolder(task.id, "归档/报告?"));
    await attempt("reservedName", () => backend.createAttachmentFolder(task.id, "归档/CON"));
    await attempt("missingParent", () => backend.createAttachmentFolder(task.id, "X/Y"));
    await backend.createAttachmentFolder(task.id, "A");
    await backend.createAttachmentFolder(task.id, "A/B");
    await backend.createAttachmentFolder(task.id, "A/B/C");
    await backend.createAttachmentFolder(task.id, "A/B/C/D");
    await attempt("duplicate", () => backend.createAttachmentFolder(task.id, "A/B"));
    const before = await backend.listAttachmentFolders(task.id);
    backend.close();

    // 重新打开同一个工作区：空目录必须还在（元数据里的 attachmentFolders 才是事实源）。
    const reopened = new globalThis.__localDirectoryBackendForTests(directory);
    await reopened.loadWorkspace();
    const after = await reopened.listAttachmentFolders(task.id);
    reopened.close();

    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const taskFile = JSON.parse(await (await (await taskDirectory.getFileHandle("task.json")).getFile()).text());
    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const diskEntries = [];
    for await (const [name, handle] of attachments.entries()) diskEntries.push(`${handle.kind}:${name}`);
    return {
      errors,
      before,
      after,
      schemaVersion: taskFile.schemaVersion,
      attachmentFolders: taskFile.attachmentFolders,
      diskEntries,
    };
  });

  expect(result.errors.tooDeep).toContain("最多 4 层");
  expect(result.errors.illegalName).toContain("不能包含");
  expect(result.errors.reservedName).toContain("保留名称");
  expect(result.errors.missingParent).toContain("不存在");
  expect(result.errors.duplicate).toContain("已存在");
  expect(result.before).toEqual(["A", "A/B", "A/B/C", "A/B/C/D"]);
  expect(result.after).toEqual(result.before);
  expect(result.schemaVersion).toBe(4);
  expect(result.attachmentFolders).toEqual(["A", "A/B", "A/B/C", "A/B/C/D"]);
  expect(result.diskEntries).toEqual(["directory:A"]);
});

test("uploading a folder stores it as real nested directories (TEST-V10-020)", async ({ page }) => {
  await openFolderWorkspace(page, "attachment-upload-workspace");
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("attachment-upload-workspace");
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "upload-task", title: "上传任务", descriptionMarkdown: "" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });

    const nested = await backend.putAttachment(task.id, new File(["嵌套内容"], "报告/2026/预算.xlsx", { type: "application/vnd.ms-excel" }));
    const plain = await backend.putAttachment(task.id, new File(["扁平内容"], "扁平.txt", { type: "text/plain" }));
    const errors = {};
    try { await backend.putAttachment(task.id, new File(["x"], "a/b/c/d/e/deep.txt")); } catch (error) { errors.tooDeep = error.message; }
    try { await backend.putAttachment(task.id, new File(["x"], "归档/报?告/x.txt")); } catch (error) { errors.illegal = error.message; }

    const folders = await backend.listAttachmentFolders(task.id);
    const metas = await backend.listAttachments(task.id);
    const nestedMeta = metas.find((item) => item.id === nested.id);
    const plainMeta = metas.find((item) => item.id === plain.id);
    const text = await (await backend.readAttachment(nested.id)).text();

    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const rootEntries = [];
    for await (const [name, handle] of attachments.entries()) rootEntries.push(`${handle.kind}:${name}`);
    const year = await (await attachments.getDirectoryHandle("报告")).getDirectoryHandle("2026");
    const yearEntries = [];
    for await (const [name] of year.entries()) yearEntries.push(name);
    const taskFile = JSON.parse(await (await (await taskDirectory.getFileHandle("task.json")).getFile()).text());
    backend.close();
    return {
      errors,
      folders,
      nestedName: nestedMeta?.name ?? null,
      nestedFolder: nestedMeta?.folder ?? null,
      nestedKind: nestedMeta?.kind ?? null,
      plainName: plainMeta?.name ?? null,
      plainHasFolder: Object.prototype.hasOwnProperty.call(plainMeta ?? {}, "folder"),
      text,
      rootEntries,
      yearEntries,
      attachmentFolders: taskFile.attachmentFolders,
      schemaVersion: taskFile.schemaVersion,
    };
  });

  expect(result.errors.tooDeep).toContain("最多 4 层");
  expect(result.errors.illegal).toContain("不能包含");
  expect(result.folders).toEqual(["报告", "报告/2026"]);
  expect(result.nestedName).toBe("预算.xlsx");
  expect(result.nestedFolder).toBe("报告/2026");
  expect(result.nestedKind).toBe("office");
  expect(result.plainName).toBe("扁平.txt");
  expect(result.plainHasFolder).toBe(false);
  expect(result.text).toBe("嵌套内容");
  expect(result.rootEntries.filter((entry) => entry.startsWith("directory:"))).toEqual(["directory:报告"]);
  const rootFiles = result.rootEntries.filter((entry) => entry.startsWith("file:"));
  expect(rootFiles).toHaveLength(1);
  expect(rootFiles[0].endsWith("--扁平.txt")).toBe(true);
  expect(result.yearEntries.some((name) => name.endsWith("--预算.xlsx"))).toBe(true);
  expect(result.attachmentFolders).toEqual(["报告", "报告/2026"]);
  expect(result.schemaVersion).toBe(4);
});

test("moving an attachment keeps content and hash, and rewrites the disk location (TEST-V10-019)", async ({ page }) => {
  await openFolderWorkspace(page, "attachment-move-workspace");
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("attachment-move-workspace");
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "move-task", title: "移动任务", descriptionMarkdown: "" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    await backend.createAttachmentFolder(task.id, "归档");
    await backend.createAttachmentFolder(task.id, "归档/2026");
    const attachment = await backend.putAttachment(task.id, new File(["移动前内容"], "报告.pdf", { type: "application/pdf" }));
    const beforeMeta = (await backend.listAttachments(task.id))[0];

    let missingFolderError = "";
    try { await backend.moveAttachment(attachment.id, "不存在"); } catch (error) { missingFolderError = error.message; }
    await backend.moveAttachment(attachment.id, "归档/2026");
    const movedMeta = (await backend.listAttachments(task.id))[0];
    const movedText = await (await backend.readAttachment(attachment.id)).text();

    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const rootEntries = [];
    for await (const [name, handle] of attachments.entries()) rootEntries.push(`${handle.kind}:${name}`);
    const archive = await attachments.getDirectoryHandle("归档");
    const archiveEntries = [];
    for await (const [name, handle] of archive.entries()) archiveEntries.push(`${handle.kind}:${name}`);
    const nestedEntries = [];
    for await (const [name] of (await archive.getDirectoryHandle("2026")).entries()) nestedEntries.push(name);

    // 再移动回根目录：folder 键必须被移除，而不是留下空字符串。
    await backend.moveAttachment(attachment.id, "");
    const backMeta = (await backend.listAttachments(task.id))[0];
    const backEntries = [];
    for await (const [name, handle] of attachments.entries()) backEntries.push(`${handle.kind}:${name}`);
    backend.close();
    return {
      missingFolderError,
      beforeFolder: beforeMeta?.folder ?? null,
      beforeHash: beforeMeta?.contentHash ?? null,
      movedFolder: movedMeta?.folder ?? null,
      movedHash: movedMeta?.contentHash ?? null,
      backHasFolderKey: Object.prototype.hasOwnProperty.call(backMeta ?? {}, "folder"),
      movedText,
      rootEntries,
      archiveEntries,
      nestedEntries,
      backEntries,
    };
  });

  expect(result.missingFolderError).toContain("不存在");
  expect(result.beforeFolder).toBeNull();
  expect(result.movedFolder).toBe("归档/2026");
  expect(result.movedHash).toBe(result.beforeHash);
  expect(result.movedText).toBe("移动前内容");
  expect(result.backHasFolderKey).toBe(false);
  expect(result.rootEntries).toEqual(["directory:归档"]);
  expect(result.archiveEntries).toEqual(["directory:2026"]);
  expect(result.nestedEntries.some((name) => name.endsWith("--报告.pdf"))).toBe(true);
  expect(result.backEntries).toEqual(expect.arrayContaining(["directory:归档", expect.stringMatching(/--报告\.pdf$/)]));
});

test("renaming an attachment folder rewrites descendants and drops the old directory (TEST-V10-019)", async ({ page }) => {
  await openFolderWorkspace(page, "attachment-folder-rename-workspace");
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("attachment-folder-rename-workspace");
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "rename-folder-task", title: "改目录名", descriptionMarkdown: "" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    await backend.createAttachmentFolder(task.id, "旧目录");
    await backend.createAttachmentFolder(task.id, "旧目录/子目录");
    await backend.createAttachmentFolder(task.id, "另一个");
    const attachment = await backend.putAttachment(task.id, new File(["改名后仍在"], "截图.png", { type: "image/png" }));
    await backend.moveAttachment(attachment.id, "旧目录/子目录");

    const errors = {};
    try { await backend.renameAttachmentFolder(task.id, "", "x"); } catch (error) { errors.root = error.message; }
    try { await backend.renameAttachmentFolder(task.id, "另一个", "旧目录"); } catch (error) { errors.existing = error.message; }
    try { await backend.renameAttachmentFolder(task.id, "不存在的目录", "x"); } catch (error) { errors.missing = error.message; }
    const target = await backend.renameAttachmentFolder(task.id, "旧目录", "新目录");
    const folders = await backend.listAttachmentFolders(task.id);
    const meta = (await backend.listAttachments(task.id))[0];
    const text = await (await backend.readAttachment(attachment.id)).text();

    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const rootEntries = [];
    for await (const [name, handle] of attachments.entries()) rootEntries.push(`${handle.kind}:${name}`);
    const nested = await (await attachments.getDirectoryHandle("新目录")).getDirectoryHandle("子目录");
    const nestedEntries = [];
    for await (const [name] of nested.entries()) nestedEntries.push(name);
    backend.close();
    return { errors, target, folders, folder: meta?.folder ?? null, text, rootEntries, nestedEntries };
  });

  expect(result.errors.root).toContain("不能重命名根目录");
  expect(result.errors.existing).toContain("已存在");
  expect(result.errors.missing).toContain("不存在");
  expect(result.target).toBe("新目录");
  expect(result.folders).toEqual(["另一个", "新目录", "新目录/子目录"]);
  expect(result.folder).toBe("新目录/子目录");
  expect(result.text).toBe("改名后仍在");
  expect(result.rootEntries).toEqual(["directory:新目录", "directory:另一个"]);
  expect(result.nestedEntries.some((name) => name.endsWith("--截图.png"))).toBe(true);
});

test("moving an attachment folder to another parent relocates the whole subtree (TEST-V10-020)", async ({ page }) => {
  await openFolderWorkspace(page, "attachment-folder-move-workspace");
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("attachment-folder-move-workspace");
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "move-folder-task", title: "移动目录", descriptionMarkdown: "" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    await backend.createAttachmentFolder(task.id, "报告");
    await backend.createAttachmentFolder(task.id, "报告/2026");
    await backend.createAttachmentFolder(task.id, "归档");
    const attachment = await backend.putAttachment(task.id, new File(["跨父级移动"], "预算.xlsx", { type: "application/vnd.ms-excel" }));
    await backend.moveAttachment(attachment.id, "报告/2026");

    const errors = {};
    const attempt = async (key, run) => {
      try { errors[key] = `ok:${await run()}`; } catch (error) { errors[key] = error.message; }
    };
    await attempt("intoDescendant", () => backend.moveAttachmentFolder(task.id, "报告", "报告/2026"));
    await attempt("missingParent", () => backend.moveAttachmentFolder(task.id, "归档", "不存在"));
    // 移到自己当前所在的上级 = 路径不变，按无操作处理（拖到面包屑根目录就是这种情况）。
    await attempt("sameParent", () => backend.moveAttachmentFolder(task.id, "归档", ""));

    const target = await backend.moveAttachmentFolder(task.id, "报告", "归档");
    const folders = await backend.listAttachmentFolders(task.id);
    const meta = (await backend.listAttachments(task.id))[0];
    const text = await (await backend.readAttachment(attachment.id)).text();

    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const rootEntries = [];
    for await (const [name, handle] of attachments.entries()) rootEntries.push(`${handle.kind}:${name}`);
    const moved = await (await (await attachments.getDirectoryHandle("归档")).getDirectoryHandle("报告")).getDirectoryHandle("2026");
    const movedEntries = [];
    for await (const [name] of moved.entries()) movedEntries.push(name);
    backend.close();
    return {
      errors,
      target,
      folders,
      folder: meta?.folder ?? null,
      text,
      rootEntries,
      movedEntries,
    };
  });

  expect(result.errors.intoDescendant).toContain("不能把");
  expect(result.errors.missingParent).toContain("不存在");
  expect(result.errors.sameParent).toBe("ok:归档");
  expect(result.target).toBe("归档/报告");
  expect(result.folders).toEqual(["归档", "归档/报告", "归档/报告/2026"]);
  expect(result.folder).toBe("归档/报告/2026");
  expect(result.text).toBe("跨父级移动");
  expect(result.rootEntries).toEqual(["directory:归档"]);
  expect(result.movedEntries.some((name) => name.endsWith("--预算.xlsx"))).toBe(true);
});

test("importing a snapshot restores empty attachment folders (TEST-V10-022)", async ({ page }) => {
  await openFolderWorkspace(page, "attachment-folder-import-workspace");
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("attachment-folder-import-workspace");
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "import-folder-task", title: "导入目录", descriptionMarkdown: "" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    await backend.createAttachmentFolder(task.id, "归档");
    await backend.createAttachmentFolder(task.id, "归档/空目录");
    await backend.putAttachment(task.id, new File(["预算内容"], "归档/预算.xlsx", { type: "application/vnd.ms-excel" }));
    const snapshot = await backend.exportSnapshot();
    backend.close();

    try { await root.removeEntry("attachment-folder-import-target", { recursive: true }); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }
    const target = await root.getDirectoryHandle("attachment-folder-import-target", { create: true });
    const imported = new globalThis.__localDirectoryBackendForTests(target);
    await imported.importSnapshot(snapshot);
    const folders = await imported.listAttachmentFolders(task.id);
    const metas = await imported.listAttachments(task.id);
    // 空目录能改名，说明磁盘目录真的建出来了（不是只写在元数据里）。
    let renameError = "";
    try { await imported.renameAttachmentFolder(task.id, "归档/空目录", "改过名"); } catch (error) { renameError = error.message; }
    const afterRename = await imported.listAttachmentFolders(task.id);
    imported.close();

    const tasks = await target.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const archive = await attachments.getDirectoryHandle("归档");
    const diskEntries = [];
    for await (const [name, handle] of archive.entries()) diskEntries.push(`${handle.kind}:${name}`);
    const taskFile = JSON.parse(await (await (await taskDirectory.getFileHandle("task.json")).getFile()).text());
    return {
      exportedFolders: snapshot.attachmentFolders?.[task.id] ?? null,
      folders,
      metas: metas.map((item) => ({ name: item.name, folder: item.folder ?? "" })),
      renameError,
      afterRename,
      diskEntries,
      attachmentFolders: taskFile.attachmentFolders,
    };
  });

  expect(result.exportedFolders).toEqual(["归档", "归档/空目录"]);
  expect(result.folders).toEqual(["归档", "归档/空目录"]);
  expect(result.metas).toEqual([{ name: "预算.xlsx", folder: "归档" }]);
  expect(result.renameError).toBe("");
  expect(result.afterRename).toEqual(["归档", "归档/改过名"]);
  expect(result.diskEntries.filter((entry) => entry.startsWith("directory:"))).toEqual(["directory:改过名"]);
  const fileEntries = result.diskEntries.filter((entry) => entry.startsWith("file:"));
  expect(fileEntries).toHaveLength(1);
  expect(fileEntries[0].endsWith("--预算.xlsx")).toBe(true);
  expect(result.attachmentFolders).toEqual(["归档", "归档/改过名"]);
});

test("deleting an attachment folder removes files, metadata and writes tombstones (TEST-V10-019)", async ({ page }) => {
  await openFolderWorkspace(page, "attachment-folder-delete-workspace");
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("attachment-folder-delete-workspace");
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "delete-folder-task", title: "递归删除", descriptionMarkdown: "" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    await backend.createAttachmentFolder(task.id, "待删");
    await backend.createAttachmentFolder(task.id, "待删/子目录");
    const kept = await backend.putAttachment(task.id, new File(["保留的附件"], "保留.txt", { type: "text/plain" }));
    const doomedRoot = await backend.putAttachment(task.id, new File(["根层待删"], "根层.txt", { type: "text/plain" }));
    const doomedNested = await backend.putAttachment(task.id, new File(["子层待删"], "子层.txt", { type: "text/plain" }));
    await backend.moveAttachment(doomedRoot.id, "待删");
    await backend.moveAttachment(doomedNested.id, "待删/子目录");

    const deleted = await backend.deleteAttachmentFolder(task.id, "待删");
    const folders = await backend.listAttachmentFolders(task.id);
    const remaining = await backend.listAttachments(task.id);
    const keptText = await (await backend.readAttachment(kept.id)).text();
    const doomedRead = await backend.readAttachment(doomedNested.id);
    let repeatError = "";
    try { await backend.deleteAttachmentFolder(task.id, "待删"); } catch (error) { repeatError = error.message; }

    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const diskEntries = [];
    for await (const [name, handle] of attachments.entries()) diskEntries.push(`${handle.kind}:${name}`);
    const index = JSON.parse(await (await (await directory.getFileHandle("workspace.json")).getFile()).text());
    const tombstoned = (index.tombstones ?? []).filter((item) => item.entityType === "attachment").map((item) => item.entityId);
    backend.close();
    return { deleted, folders, remainingIds: remaining.map((item) => item.id), keptText, doomedRead, repeatError, diskEntries, tombstoned };
  });

  expect(result.deleted).toHaveLength(2);
  expect(new Set(result.deleted).size).toBe(2);
  expect(result.folders).toEqual([]);
  expect(result.remainingIds).toHaveLength(1);
  expect(result.keptText).toBe("保留的附件");
  expect(result.doomedRead).toBeNull();
  expect(result.repeatError).toContain("不存在");
  expect(result.diskEntries).toHaveLength(1);
  expect(result.diskEntries[0].endsWith("--保留.txt")).toBe(true);
  for (const id of result.deleted) expect(result.tombstoned).toContain(id);
});

test("failed folder rename and attachment move roll back without losing content (TEST-V10-019)", async ({ page }) => {
  await openFolderWorkspace(page, "attachment-rollback-workspace");
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("attachment-rollback-workspace");
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    const task = { ...state.tasks[0], id: "rollback-task", title: "回滚任务", descriptionMarkdown: "" };
    await backend.saveWorkspaceIndex({ ...state, tasks: [task] });
    await backend.createAttachmentFolder(task.id, "源目录");
    await backend.createAttachmentFolder(task.id, "目标目录");
    const attachment = await backend.putAttachment(task.id, new File(["必须保住的内容"], "重要.txt", { type: "text/plain" }));
    await backend.moveAttachment(attachment.id, "源目录");
    backend.close();

    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const originalGetFileHandle = taskDirectory.getFileHandle.bind(taskDirectory);
    const originalGetDirectoryHandle = taskDirectory.getDirectoryHandle.bind(taskDirectory);

    // 场景一：改目录名时 task.json 写入失败 → 新建的目标目录必须被回滚，源目录与元数据保持原样。
    const failingTaskDirectory = new Proxy(taskDirectory, {
      get(target, property) {
        if (property === "getFileHandle") {
          return async (name, options) => {
            const handle = await originalGetFileHandle(name, options);
            if (name !== "task.json") return handle;
            return new Proxy(handle, {
              get(fileTarget, fileProperty) {
                if (fileProperty === "createWritable") return async () => { throw new DOMException("injected task.json write failure", "QuotaExceededError"); };
                const value = Reflect.get(fileTarget, fileProperty, fileTarget);
                return typeof value === "function" ? value.bind(fileTarget) : value;
              },
            });
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const failingTasks = new Proxy(tasks, {
      get(target, property) {
        if (property === "getDirectoryHandle") return async (name, options) => name === encodeURIComponent(task.id) ? failingTaskDirectory : target.getDirectoryHandle(name, options);
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const failingRoot = new Proxy(directory, {
      get(target, property) {
        if (property === "getDirectoryHandle") return async (name, options) => name === "tasks" ? failingTasks : target.getDirectoryHandle(name, options);
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const failingBackend = new globalThis.__localDirectoryBackendForTests(failingRoot);
    await failingBackend.loadWorkspace();
    let renameError = "";
    try { await failingBackend.renameAttachmentFolder(task.id, "源目录", "改名后目录"); } catch (error) { renameError = error.message; }
    failingBackend.close();

    const attachments = await taskDirectory.getDirectoryHandle("attachments");
    const afterRenameEntries = [];
    for await (const [name, handle] of attachments.entries()) afterRenameEntries.push(`${handle.kind}:${name}`);
    let orphanCheck = "missing";
    try {
      const orphan = await attachments.getDirectoryHandle("改名后目录");
      const names = [];
      for await (const [name] of orphan.entries()) names.push(name);
      orphanCheck = `exists:${names.length}`;
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
    }

    // 场景二：移动附件时删除源文件失败 → 目标副本必须被回滚，源文件与 folder 元数据保持原样。
    const failingAttachments = new Proxy(attachments, {
      get(target, property) {
        if (property === "getDirectoryHandle") {
          return async (name, options) => {
            const handle = await target.getDirectoryHandle(name, options);
            if (name !== "源目录") return handle;
            return new Proxy(handle, {
              get(dirTarget, dirProperty) {
                if (dirProperty === "removeEntry") return async () => { throw new DOMException("injected remove failure", "AbortError"); };
                const value = Reflect.get(dirTarget, dirProperty, dirTarget);
                return typeof value === "function" ? value.bind(dirTarget) : value;
              },
            });
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const moveTaskDirectory = new Proxy(taskDirectory, {
      get(target, property) {
        if (property === "getDirectoryHandle") return async (name, options) => name === "attachments" ? failingAttachments : originalGetDirectoryHandle(name, options);
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const moveTasks = new Proxy(tasks, {
      get(target, property) {
        if (property === "getDirectoryHandle") return async (name, options) => name === encodeURIComponent(task.id) ? moveTaskDirectory : target.getDirectoryHandle(name, options);
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const moveRoot = new Proxy(directory, {
      get(target, property) {
        if (property === "getDirectoryHandle") return async (name, options) => name === "tasks" ? moveTasks : target.getDirectoryHandle(name, options);
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const moveBackend = new globalThis.__localDirectoryBackendForTests(moveRoot);
    await moveBackend.loadWorkspace();
    let moveError = "";
    try { await moveBackend.moveAttachment(attachment.id, "目标目录"); } catch (error) { moveError = error.message; }
    moveBackend.close();

    const verify = new globalThis.__localDirectoryBackendForTests(directory);
    await verify.loadWorkspace();
    const meta = (await verify.listAttachments(task.id))[0];
    const text = await (await verify.readAttachment(attachment.id)).text();
    const folders = await verify.listAttachmentFolders(task.id);
    const sourceEntries = [];
    for await (const [name] of (await attachments.getDirectoryHandle("源目录")).entries()) sourceEntries.push(name);
    const targetEntries = [];
    for await (const [name] of (await attachments.getDirectoryHandle("目标目录")).entries()) targetEntries.push(name);
    const leftoverTemporary = [];
    for await (const [name] of taskDirectory.entries()) if (name.startsWith("tmp-")) leftoverTemporary.push(name);
    verify.close();
    return {
      renameError,
      moveError,
      afterRenameEntries,
      orphanCheck,
      folder: meta?.folder ?? null,
      text,
      folders,
      sourceEntries,
      targetEntries,
      leftoverTemporary,
    };
  });

  expect(result.renameError).toBeTruthy();
  expect(result.afterRenameEntries.sort()).toEqual(["directory:源目录", "directory:目标目录"].sort());
  expect(result.orphanCheck).toBe("missing");
  expect(result.moveError).toContain("移动失败");
  expect(result.folder).toBe("源目录");
  expect(result.text).toBe("必须保住的内容");
  expect(result.folders.sort()).toEqual(["源目录", "目标目录"].sort());
  expect(result.sourceEntries.some((name) => name.endsWith("--重要.txt"))).toBe(true);
  expect(result.targetEntries).toEqual([]);
  expect(result.leftoverTemporary).toEqual([]);
});

