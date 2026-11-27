import { expect, test } from "@playwright/test";

async function prepareDirectory(page, name, { code = false, existing = false } = {}) {
  await page.addInitScript((directoryName) => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(directoryName, { create: true });
    };
  }, name);
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(async ({ directoryName, code, existing }) => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle(directoryName, { create: true });
    if (code) {
      const write = async (parent, filename, content) => {
        const stream = await (await parent.getFileHandle(filename, { create: true })).createWritable();
        await stream.write(content);
        await stream.close();
      };
      await write(directory, "package.json", '{"name":"downloaded-project"}');
      const source = await directory.getDirectoryHandle("src", { create: true });
      await write(source, "main.ts", 'console.log("keep this source");');
    }
    if (existing) {
      const backend = new globalThis.__localDirectoryBackendForTests(directory);
      try {
        await backend.importSnapshot({
          state: globalThis.__createDefaultStateForTests(),
          workLogs: [],
          attachments: [],
          attachmentBlobs: new Map(),
        });
      } finally {
        backend.close();
      }
    }
  }, { directoryName: name, code, existing });
}

async function directorySnapshot(page, name) {
  return page.evaluate(async (directoryName) => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle(directoryName);
    const entries = {};
    const collect = async (parent, prefix = "") => {
      for await (const [filename, handle] of parent.entries()) {
        const path = `${prefix}${filename}`;
        if (handle.kind === "directory") {
          entries[`${path}/`] = null;
          await collect(handle, `${path}/`);
        } else {
          entries[path] = await (await handle.getFile()).text();
        }
      }
    };
    await collect(directory);
    return entries;
  }, name);
}

test("creating in a downloaded code directory explains how to choose an empty data folder without changing files", async ({ page }) => {
  const name = "downloaded-project";
  await prepareDirectory(page, name, { code: true });
  const before = await directorySnapshot(page, name);

  await page.locator("#createWorkspaceDirectory").click();

  await expect(page.locator("#toast")).toContainText(name);
  await expect(page.locator("#toast")).toContainText("不是空文件夹");
  await expect(page.locator("#toast")).toContainText("独立的空文件夹");
  await expect(page.locator("#workspaceSetupDialog")).not.toBeVisible();
  expect(await directorySnapshot(page, name)).toEqual(before);
});

test("opening an uninitialized nonempty folder explains the missing index and the create action without changing files", async ({ page }) => {
  const name = "not-a-workspace";
  await prepareDirectory(page, name, { code: true });
  const before = await directorySnapshot(page, name);

  await page.locator("#openWorkspaceDirectory").click();

  await expect(page.locator("#toast")).toContainText(name);
  await expect(page.locator("#toast")).toContainText("workspace.json");
  await expect(page.locator("#toast")).toContainText("创建工作区");
  await expect(page.locator("#workspaceSetupDialog")).not.toBeVisible();
  expect(await directorySnapshot(page, name)).toEqual(before);
});

test("opening an empty folder directs the user to create instead of initializing it", async ({ page }) => {
  const name = "empty-folder-to-open";
  await prepareDirectory(page, name);

  await page.locator("#openWorkspaceDirectory").click();

  await expect(page.locator("#toast")).toContainText(name);
  await expect(page.locator("#toast")).toContainText("workspace.json");
  await expect(page.locator("#toast")).toContainText("创建工作区");
  await expect(page.locator("#workspaceSetupDialog")).not.toBeVisible();
  expect(await directorySnapshot(page, name)).toEqual({});
});

test("creating a workspace in an empty folder automatically writes a valid index", async ({ page }) => {
  const name = "new-empty-workspace";
  await prepareDirectory(page, name);

  await page.locator("#createWorkspaceDirectory").click();
  await expect(page.locator("#workspaceSetupDialog")).toBeVisible();
  await Promise.all([
    page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
    page.locator("#workspaceSetupEmpty").click(),
  ]);
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true" && Boolean(globalThis.__workspaceBackendForTests?.available));

  const files = await directorySnapshot(page, name);
  const index = JSON.parse(files["workspace.json"]);
  expect(index.format).toBe("task-workbench-workspace");
  expect(index.taskIds).toEqual([]);
  expect(files).toHaveProperty("tasks/", null);
  expect(files).toHaveProperty("trash/", null);
  await expect(page.locator("#workspaceStorageStatus")).toContainText(name);
});

test("creating in an existing workspace points to opening it and preserves its complete contents", async ({ page }) => {
  const name = "existing-workspace";
  await prepareDirectory(page, name, { existing: true });
  const before = await directorySnapshot(page, name);

  await page.locator("#createWorkspaceDirectory").click();

  await expect(page.locator("#toast")).toContainText(name);
  await expect(page.locator("#toast")).toContainText("已有工作区");
  await expect(page.locator("#workspaceSetupDialog")).not.toBeVisible();
  await expect(page.locator("#confirmDialog")).not.toBeVisible();
  expect(await directorySnapshot(page, name)).toEqual(before);
});

test("opening an initialized workspace confirms the selection and loads its saved tasks", async ({ page }) => {
  const name = "saved-workspace-to-open";
  await prepareDirectory(page, name, { existing: true });

  await page.locator("#openWorkspaceDirectory").click();

  await expect(page.locator("#confirmDialog")).toBeVisible();
  await expect(page.locator("#confirmDialog")).toContainText(name);
  await expect(page.locator("#workspaceSetupDialog")).not.toBeVisible();
  await Promise.all([
    page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
    page.locator("#confirmOk").click(),
  ]);
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true" && Boolean(globalThis.__workspaceBackendForTests?.available));

  await expect(page.locator("#workspaceStorageStatus")).toContainText(name);
  await expect(page.getByRole("listitem", { name: /确定今天最重要的一件事/ })).toBeVisible();
  await expect(page.getByRole("listitem", { name: /安排一段不被打扰的专注时间/ })).toBeVisible();
  await expect(page.locator("#workspaceSetupDialog")).not.toBeVisible();
  const state = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state);
  expect(state.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"]);
});

test("a stalled create preflight times out and restores both directory actions without writing files", async ({ page }) => {
  const name = "stalled-index-check";
  await page.addInitScript(() => {
    const setNativeTimeout = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => setNativeTimeout(callback, delay === 30_000 ? 50 : delay, ...args);
  });
  await prepareDirectory(page, name);
  await page.evaluate(() => {
    const pickDirectory = window.showDirectoryPicker;
    window.showDirectoryPicker = async (...args) => {
      const directory = await pickDirectory(...args);
      return new Proxy(directory, {
        get(target, property) {
          if (property === "getFileHandle") {
            return (filename, options) => filename === "workspace.json"
              ? new Promise(() => {})
              : target.getFileHandle(filename, options);
          }
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    };
  });

  await page.locator("#createWorkspaceDirectory").click();

  await expect(page.locator("#toast")).toContainText("目录读取没有响应，请重试或选择另一个本地目录。");
  await expect(page.locator("#createWorkspaceDirectory")).toBeEnabled();
  await expect(page.locator("#openWorkspaceDirectory")).toBeEnabled();
  await expect(page.locator("#workspaceSetupDialog")).not.toBeVisible();
  expect(await directorySnapshot(page, name)).toEqual({});
});
