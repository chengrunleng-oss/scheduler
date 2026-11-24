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

test("a stalled directory permission check preserves the handle and can be retried", async ({ page }) => {
  await seedSavedDirectory(page);
  await page.clock.install();
  await page.addInitScript(() => {
    if (localStorage.getItem("startup-permission-ready") !== "1") {
      FileSystemDirectoryHandle.prototype.queryPermission = () => new Promise(() => {});
    }
    localStorage.setItem("task-workbench-preferences-v1", JSON.stringify({ theme: "light" }));
  });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-workspace-startup-step", "permission");
  await page.clock.fastForward(5_001);
  await expectUsableRecovery(page, "检查目录权限超时");
  await expect(page.locator("#reauthorizeWorkspaceDirectory")).toBeVisible();
  expect(await page.evaluate(async () => {
    const { loadWorkspaceDirectoryHandle } = await import("/src/workspace-handle-store.ts");
    return (await loadWorkspaceDirectoryHandle())?.name;
  })).toBe("startup-recovery-workspace");
  await page.evaluate(() => {
    FileSystemDirectoryHandle.prototype.queryPermission = async () => "granted";
    localStorage.setItem("startup-permission-ready", "1");
  });
  await page.locator("#reauthorizeWorkspaceDirectory").click();
  await expect(page.locator("#confirmDialog")).toBeVisible();
  await page.locator("#confirmOk").click();
  await expect(page.locator("#workspaceStorageStatus")).toHaveText("本地目录：startup-recovery-workspace");
  await expect(page.locator(".task-item").first()).toBeVisible();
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
