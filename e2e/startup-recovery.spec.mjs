import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

async function expectUsableRecovery(page, message) {
  await expect(page.locator("html")).toHaveAttribute("data-app-ready", "true");
  await expect(page.locator("#emptyState")).toBeVisible();
  await expect(page.locator("#emptyStateText")).toContainText(message);
  await expect(page.locator(".task-skeleton")).toHaveCount(0);
  await expect(page.locator("#newTaskAction")).toBeDisabled();
  await expect(page.locator("#navToggle svg")).toBeVisible();
  await page.locator("#themeQuickToggle").click();
  await expect(page.locator("#themeQuickToggle")).toHaveAttribute("aria-checked", "true");
  await openSettingsDrawer(page);
  await expect(page.locator("#chooseWorkspaceDirectory")).toBeEnabled();
}

test("a stalled settings database leaves startup with a usable recovery page", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  await page.addInitScript(() => {
    globalThis.__settingsOpenCalls = 0;
    indexedDB.open = () => { globalThis.__settingsOpenCalls++; return {}; };
    localStorage.setItem("task-workbench-preferences-v1", JSON.stringify({ theme: "light" }));
    localStorage.setItem("startup-preserve-marker", "keep");
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-workspace-startup-step", "settings");
  await page.clock.fastForward(5_001);
  await expectUsableRecovery(page, "读取工作区目录设置超时");
  expect(await page.evaluate(() => globalThis.__settingsOpenCalls)).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("startup-preserve-marker"))).toBe("keep");
  expect(errors).toEqual([]);
});

test("an unavailable settings database is not opened again for destructive recovery", async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.__settingsOpenCalls = 0;
    indexedDB.open = () => {
      globalThis.__settingsOpenCalls++;
      throw new DOMException("工作区设置暂时不可读", "UnknownError");
    };
    localStorage.setItem("task-workbench-preferences-v1", JSON.stringify({ theme: "light" }));
  });
  await page.goto("/");
  await expectUsableRecovery(page, "工作区设置暂时不可读");
  expect(await page.evaluate(() => globalThis.__settingsOpenCalls)).toBe(1);
});

test("a stalled settings read aborts and closes its connection after timing out", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    globalThis.__settingsCleanup = { aborted: 0, closed: 0 };
    indexedDB.open = () => {
      const transaction = {
        objectStore: () => ({ get: () => ({}) }),
        abort: () => { globalThis.__settingsCleanup.aborted++; },
      };
      const request = {
        result: {
          transaction: () => transaction,
          close: () => { globalThis.__settingsCleanup.closed++; },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    };
    localStorage.setItem("task-workbench-preferences-v1", JSON.stringify({ theme: "light" }));
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-workspace-startup-step", "settings");
  await page.clock.fastForward(5_001);
  await expectUsableRecovery(page, "读取工作区目录设置超时");
  expect(await page.evaluate(() => globalThis.__settingsCleanup)).toEqual({ aborted: 1, closed: 1 });
});

test("a late settings open is closed without replacing the recovery page", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    globalThis.__lateOpenClosed = false;
    indexedDB.open = () => {
      const request = { result: { close: () => { globalThis.__lateOpenClosed = true; } } };
      globalThis.__finishSettingsOpen = () => request.onsuccess();
      return request;
    };
    localStorage.setItem("task-workbench-preferences-v1", JSON.stringify({ theme: "light" }));
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-workspace-startup-step", "settings");
  await page.clock.fastForward(5_001);
  await expectUsableRecovery(page, "读取工作区目录设置超时");
  await page.evaluate(() => globalThis.__finishSettingsOpen());
  expect(await page.evaluate(() => globalThis.__lateOpenClosed)).toBe(true);
  await expect(page.locator("#emptyStateText")).toContainText("读取工作区目录设置超时");
});

async function seedSavedDirectory(page) {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-app-ready", "true");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("startup-recovery-workspace", { create: true });
    const backend = new globalThis.__localDirectoryBackendForTests(directory);
    const state = globalThis.__createDefaultStateForTests();
    state.preferences.theme = "light";
    await backend.importSnapshot({ state, workLogs: [], attachments: [], attachmentBlobs: new Map() });
    backend.close();
    const { saveWorkspaceDirectoryHandle } = await import("/src/workspace-handle-store.ts");
    await saveWorkspaceDirectoryHandle(directory);
  });
}

test("a stalled advisory permission query does not block restoring or saving a workspace", async ({ page }) => {
  await seedSavedDirectory(page);
  await page.addInitScript(() => {
    globalThis.__permissionQueryCalls = 0;
    FileSystemDirectoryHandle.prototype.queryPermission = () => {
      globalThis.__permissionQueryCalls++;
      return new Promise(() => {});
    };
  });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-app-ready", "true");
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：startup-recovery-workspace");
  await expect(page.locator(".task-item").first()).toBeVisible();
  await page.keyboard.press("Control+n");
  const title = page.locator('form.inline-create input[name="title"]');
  await title.fill("权限查询无响应时仍可保存");
  await title.press("Enter");
  await expect(page.getByRole("listitem", { name: /权限查询无响应时仍可保存/ })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-workspace-save-state", "saved");
  expect(await page.evaluate(() => globalThis.__permissionQueryCalls)).toBe(0);
  await page.reload();
  await expect(page.getByRole("listitem", { name: /权限查询无响应时仍可保存/ })).toBeVisible();
  expect(await page.evaluate(() => globalThis.__permissionQueryCalls)).toBe(0);
});

async function simulateRevokedDirectory(page, denied = false) {
  await page.addInitScript(({ denied }) => {
    globalThis.__permissionQueryCalls = 0;
    globalThis.__permissionRequestCalls = 0;
    FileSystemDirectoryHandle.prototype.queryPermission = () => {
      globalThis.__permissionQueryCalls++;
      return new Promise(() => {});
    };
    FileSystemDirectoryHandle.prototype.requestPermission = () => {
      globalThis.__permissionRequestCalls++;
      globalThis.__permissionRequestUserActive = navigator.userActivation.isActive;
      if (denied) return Promise.resolve("denied");
      return new Promise((resolve) => {
        globalThis.__completeDirectoryPermission = () => {
          localStorage.setItem("startup-permission-ready", "1");
          resolve("granted");
        };
      });
    };
    const getFileHandle = FileSystemDirectoryHandle.prototype.getFileHandle;
    FileSystemDirectoryHandle.prototype.getFileHandle = function (name, options) {
      if (this.name === "startup-recovery-workspace" && localStorage.getItem("startup-permission-ready") !== "1") {
        return Promise.reject(new DOMException("目录权限已过期", "NotAllowedError"));
      }
      return getFileHandle.call(this, name, options);
    };
    localStorage.setItem("task-workbench-preferences-v1", JSON.stringify({ theme: "light" }));
  }, { denied });
}

test("revoked file access can be authorized directly while advisory permission queries remain stalled", async ({ page }) => {
  await seedSavedDirectory(page);
  await page.clock.install();
  await simulateRevokedDirectory(page);
  await page.reload();
  await expectUsableRecovery(page, "需要重新授权：startup-recovery-workspace");
  await page.locator("#reauthorizeWorkspaceDirectory").click();
  await expect.poll(() => page.evaluate(() => globalThis.__permissionRequestCalls)).toBe(1);
  expect(await page.evaluate(() => globalThis.__permissionRequestUserActive)).toBe(true);
  await page.clock.fastForward(6_000);
  await expect(page.locator("#reauthorizeWorkspaceDirectory")).toBeDisabled();
  await page.evaluate(() => globalThis.__completeDirectoryPermission());
  await expect(page.locator("#confirmDialog")).toBeVisible();
  await page.locator("#confirmOk").click();
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：startup-recovery-workspace");
  await expect(page.locator(".task-item").first()).toBeVisible();
  expect(await page.evaluate(() => globalThis.__permissionQueryCalls)).toBe(0);
});

test("declining renewed permission keeps the workspace unavailable and retains its directory record", async ({ page }) => {
  await seedSavedDirectory(page);
  await simulateRevokedDirectory(page, true);
  await page.reload();
  await expectUsableRecovery(page, "需要重新授权：startup-recovery-workspace");
  await page.locator("#reauthorizeWorkspaceDirectory").click();
  await expect(page.locator("#toast")).toContainText("未获得目录读写权限");
  await expect(page.locator("#newTaskAction")).toBeDisabled();
  await expect(page.locator("#reauthorizeWorkspaceDirectory")).toBeEnabled();
  expect(await page.evaluate(async () => {
    const { loadWorkspaceDirectoryHandle } = await import("/src/workspace-handle-store.ts");
    return (await loadWorkspaceDirectoryHandle())?.name;
  })).toBe("startup-recovery-workspace");
  expect(await page.evaluate(() => globalThis.__permissionQueryCalls)).toBe(0);
});

test("native permission revocation still rejects writes and preserves durable task content", async ({ page }) => {
  await seedSavedDirectory(page);
  const result = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("startup-recovery-workspace");
    let revoked = false;
    const guarded = new Proxy(directory, {
      get(target, property) {
        if (revoked && (property === "getFileHandle" || property === "getDirectoryHandle")) {
          return async () => { throw new DOMException("目录权限已撤销", "NotAllowedError"); };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const backend = new globalThis.__localDirectoryBackendForTests(guarded);
    const loaded = await backend.loadWorkspace();
    const task = loaded.state.tasks[0];
    const tasks = await directory.getDirectoryHandle("tasks");
    const taskDirectory = await tasks.getDirectoryHandle(encodeURIComponent(task.id));
    const description = await taskDirectory.getFileHandle("description.md");
    const before = await (await description.getFile()).text();
    revoked = true;
    let errorName = "";
    try { await backend.saveDescription(task.id, "不应被写入的内容"); } catch (error) { errorName = error.name; }
    backend.close();
    return { errorName, unchanged: before === await (await description.getFile()).text() };
  });
  expect(result).toEqual({ errorName: "NotAllowedError", unchanged: true });
});

test("a stalled workspace file read times out without deleting the saved directory", async ({ page }) => {
  await seedSavedDirectory(page);
  await page.clock.install();
  await page.addInitScript(() => {
    FileSystemDirectoryHandle.prototype.queryPermission = async () => "granted";
    const getFileHandle = FileSystemDirectoryHandle.prototype.getFileHandle;
    FileSystemDirectoryHandle.prototype.getFileHandle = function (name, options) {
      if (name === "workspace.json") return new Promise(() => {});
      return getFileHandle.call(this, name, options);
    };
    localStorage.setItem("task-workbench-preferences-v1", JSON.stringify({ theme: "light" }));
  });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-workspace-startup-step", "files");
  await page.clock.fastForward(30_001);
  await expectUsableRecovery(page, "读取本地工作区超时");
  await expect(page.locator("#reauthorizeWorkspaceDirectory")).toBeVisible();
  expect(await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("startup-recovery-workspace");
    for await (const [name] of directory.entries()) if (name === "workspace.json") return true;
    return false;
  })).toBe(true);
});

test("a saved local workspace still restores normally", async ({ page }) => {
  await seedSavedDirectory(page);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-app-ready", "true");
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：startup-recovery-workspace");
  await expect(page.locator(".task-item").first()).toBeVisible();
  await expect(page.locator("#newTaskAction")).toBeEnabled();
});
