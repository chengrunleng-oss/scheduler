import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("workbench-test-workspace", { recursive: true }); } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
      return root.getDirectoryHandle("workbench-test-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      const request = indexedDB.deleteDatabase("task-workbench-workspace-handles-v1");
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
  });
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests?.())));
  await page.reload();
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await Promise.all([
    page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
    page.locator("#workspaceSetupImport").click(),
  ]);
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
});

// TEST-V09-007：文件夹可拖拽到另一文件夹行中部=嵌套为其子级（移动到其它文件夹下）。
test("folder drag onto another folder nests it as a child", async ({ page }) => {
  const personal = page.locator('.tree-group-heading[data-drop-folder-id="folder-personal"]');
  const work = page.locator('.tree-group-heading[data-drop-folder-id="folder-work"]');
  await expect(personal).toHaveCount(1);
  await personal.getByRole("button", { name: "拖动文件夹" }).dragTo(work);
  await page.waitForTimeout(150);
  const state = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state);
  expect(state.folders.find((f) => f.id === "folder-personal")?.parentId).toBe("folder-work");
});

// TEST-V09-006：过期任务拖到另一文件夹=移动（保留其逾期状态，落到该文件夹逾期区）。
test("overdue task drag to another folder moves it", async ({ page }) => {
  const dueDate = await page.evaluate(async () => {
    const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    const d = `${yesterday.getFullYear()}-${String(yesterday.getMonth()+1).padStart(2,"0")}-${String(yesterday.getDate()).padStart(2,"0")}`;
    const t = state.tasks.find((x) => x.id === "task-1"); t.dueDate = d;
    await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
    return d;
  });
  await page.reload();
  const task = page.getByRole("listitem", { name: /确定今天最重要的一件事/ });
  const personal = page.locator('.tree-group-heading[data-drop-folder-id="folder-personal"]');
  await task.getByRole("button", { name: "拖动任务" }).dragTo(personal, { targetPosition: { x: 200, y: 20 } });
  await page.waitForTimeout(150);
  const state2 = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state);
  expect(state2.tasks.find((x) => x.id === "task-1")?.folderId).toBe("folder-personal");
  expect(state2.tasks.find((x) => x.id === "task-1")?.dueDate).toBe(dueDate);
  await expect(task).toHaveClass(/overdue/);
});

async function savedState(page) {
  await page.waitForFunction(() => document.documentElement.dataset.workspaceSaveState === "saved");
  return page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state);
}

test("navigation folders support nesting, cycle protection, root drop, undo and click selection", async ({ page }) => {
  const personal = page.locator('#folderTree .folder-name[data-folder-id="folder-personal"]');
  const work = page.locator('#folderTree .folder-row[data-folder-drop-id="folder-work"]');
  await personal.locator(".folder-label").dragTo(work);
  expect((await savedState(page)).folders.find((folder) => folder.id === "folder-personal").parentId).toBe("folder-work");
  const scope = (await savedState(page)).preferences.folderScope;
  await page.locator('#folderTree .folder-name[data-folder-id="folder-work"]').dragTo(page.locator('#folderTree .folder-row[data-folder-drop-id="folder-personal"]'));
  expect((await savedState(page)).folders.find((folder) => folder.id === "folder-work").parentId).toBeNull();
  await personal.dragTo(page.locator('#folderTree .folder-row[data-folder-drop-id="root"]'));
  expect((await savedState(page)).folders.find((folder) => folder.id === "folder-personal").parentId).toBeNull();
  expect((await savedState(page)).preferences.folderScope).toEqual(scope);
  await page.locator("#undoAction").click();
  expect((await savedState(page)).folders.find((folder) => folder.id === "folder-personal").parentId).toBe("folder-work");
  await personal.click();
  await expect(personal).toHaveAttribute("aria-checked", "false");
});

test("search results can move to a hidden folder through navigation without clearing the search", async ({ page }) => {
  await page.locator("#searchInput").fill("确定今天");
  const task = page.locator('.task-item[data-id="task-1"]');
  await expect(page.locator('.tree-group-heading[data-drop-folder-id="folder-personal"]')).toHaveCount(0);
  await task.locator(".task-title-line strong").dragTo(page.locator('#folderTree .folder-row[data-folder-drop-id="folder-personal"]'));
  await expect(task).toHaveAttribute("data-folder-id", "folder-personal");
  expect((await savedState(page)).tasks.find((item) => item.id === "task-1").folderId).toBe("folder-personal");
  await expect(page.locator("#searchInput")).toHaveValue("确定今天");
  await page.locator("#undoAction").click();
  await expect(task).toHaveAttribute("data-folder-id", "folder-work");
});

test("sorting and quick filters allow task and folder moves while retaining automatic ordering", async ({ page }) => {
  await page.locator('.sort-toggle[data-sort="dueDate"]').click();
  await page.locator('[data-quick-filter="today"]').click();
  const task = page.locator('.task-item[data-id="task-1"]');
  await task.getByRole("button", { name: "拖动任务" }).dragTo(page.locator('#folderTree .folder-row[data-folder-drop-id="folder-personal"]'));
  await expect(task).toHaveAttribute("data-folder-id", "folder-personal");
  await page.locator('#folderTree .folder-name[data-folder-id="folder-personal"]').dragTo(page.locator('#folderTree .folder-row[data-folder-drop-id="folder-work"]'));
  let state = await savedState(page);
  expect(state.folders.find((folder) => folder.id === "folder-personal").parentId).toBe("folder-work");
  expect(state.preferences.viewMode).toBe("global_due_date");
  await expect(page.locator('[data-quick-filter="today"]')).toHaveAttribute("aria-pressed", "true");
  const before = state.tasks.map(({ id, order }) => ({ id, order }));
  await task.getByRole("button", { name: "拖动任务" }).dragTo(page.locator('.tree-group-heading[data-drop-folder-id="folder-personal"]'));
  state = await savedState(page);
  expect(state.tasks.map(({ id, order }) => ({ id, order }))).toEqual(before);
  await expect(page.locator("#liveRegion")).toContainText("关闭排序");
});

test("folder grip remains usable under a tag filter and navigation supports sibling edges", async ({ page }) => {
  await page.locator('.task-tag[data-tag="重点"]').click();
  const heading = page.locator('.tree-group-heading[data-drop-folder-id="folder-work"]');
  await heading.getByRole("button", { name: "拖动文件夹" }).dragTo(page.locator('#folderTree .folder-row[data-folder-drop-id="folder-personal"]'));
  expect((await savedState(page)).folders.find((folder) => folder.id === "folder-work").parentId).toBe("folder-personal");
  await page.locator("#undoAction").click();
  const personal = page.locator('#folderTree .folder-name[data-folder-id="folder-personal"]');
  await personal.dragTo(page.locator('#folderTree .folder-row[data-folder-drop-id="folder-work"]'), { targetPosition: { x: 140, y: 3 } });
  const state = await savedState(page);
  const folders = state.folders.filter((folder) => folder.parentId === null).sort((a, b) => a.order - b.order);
  expect(folders.map((folder) => folder.id)).toEqual(["folder-personal", "folder-work"]);
  await expect(page.locator("#activeTagFilter")).toContainText("重点");
});
