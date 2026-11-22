import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle("folder-sort-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests())));
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupImport").click();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const state = (await backend.loadWorkspace()).state;
    const now = Date.now();
    const date = (offset) => {
      const value = new Date(); value.setDate(value.getDate() + offset);
      return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
    };
    const folder = (id, name, parentId, order) => ({ id, name, parentId, order, collapsed: false, createdAt: now + order, updatedAt: now });
    const original = state.tasks[0];
    const task = (id, title, folderId, priority, offset, order, extra = {}) => ({
      ...original, id, title, folderId, priority, dueDate: offset === null ? "" : date(offset), order, notes: "", tag: "", ...extra,
    });
    state.preferences.viewMode = "tree_manual";
    state.preferences.folderScope = "all";
    state.folders = [
      folder("a", "项目甲", null, 0), folder("b", "项目乙", null, 1), folder("c", "项目丙", null, 2),
      folder("a-early", "甲的近期分支", "a", 0), folder("a-high", "甲的重点分支", "a", 1),
    ];
    state.tasks = [
      task("root-task", "跨范围线索根任务", null, "low", null, 0),
      task("a-low", "甲直接普通任务", "a", "low", 12, 0, { notes: "跨范围线索" }),
      task("a-high-late", "甲直接重点较晚", "a", "high", 25, 1),
      task("a-high-early", "甲直接重点较早", "a", "high", 15, 2),
      task("a-early-task", "甲子级近期任务", "a-early", "low", 5, 0, { notes: "跨范围线索" }),
      task("a-high-task", "甲子级重点任务", "a-high", "high", 20, 0),
      task("b-task", "乙重点任务", "b", "high", 10, 0, { notes: "跨范围线索" }),
      task("b-completed", "乙已完成旧任务", "b", "high", 1, 1, { status: "completed", resolvedAt: now }),
      task("c-task", "丙近期普通任务", "c", "low", 2, 0, { tag: "跨范围线索" }),
    ];
    await backend.saveWorkspaceIndex(state);
  });
  await page.reload();
  await expect(page.locator('.task-item[data-id="a-low"]')).toBeVisible();
});

const choice = (page, id) => page.locator(`#folderTree [data-action="select-folder"][data-folder-id="${id}"]`);
const taskIds = (page) => page.locator('#taskList .task-item[data-status="active"]').evaluateAll((nodes) => nodes.map((node) => node.dataset.id));

async function setSort(page, priority, dueDate, first = "priority") {
  const criteria = priority && dueDate ? (first === "priority" ? ["dueDate", "priority"] : ["priority", "dueDate"]) : priority ? ["priority"] : dueDate ? ["dueDate"] : [];
  for (const criterion of criteria) {
    await page.locator(`.sort-action[data-sort="${criterion}"]`).click();
    await expect(page.locator('#taskList')).toHaveAttribute('aria-busy', 'false');
  }
}

async function folderOrder(page, parent = "root") {
  return page.locator("#taskList .folder-container").evaluateAll((nodes, parentId) => nodes
    .filter((node) => node.parentElement?.closest("[data-tree-folder-id]")?.dataset.treeFolderId === parentId)
    .map((node) => node.dataset.treeFolderId), parent);
}

async function directTaskOrder(page, folder) {
  return page.locator(`#taskList .task-item[data-folder-id="${folder}"][data-status="active"]`).evaluateAll((nodes) => nodes.map((node) => node.dataset.id));
}

test("sort actions compose stably, keep the hierarchy, and persist the current order", async ({ page }) => {
  await expect(page.locator(".sort-action")).toHaveCount(2);
  await expect(page.locator("#sortPrecedence")).toHaveCount(0);
  await expect(page.locator('.sort-action[aria-pressed]')).toHaveCount(0);
  expect(await folderOrder(page)).toEqual(["a", "b", "c"]);
  await setSort(page, false, true);
  expect(await folderOrder(page)).toEqual(["c", "a", "b"]);
  expect(await directTaskOrder(page, "a")).toEqual(["a-low", "a-high-early", "a-high-late"]);
  await setSort(page, true, false);
  expect(await folderOrder(page)).toEqual(["a", "b", "c"]);
  expect(await directTaskOrder(page, "a")).toEqual(["a-high-early", "a-high-late", "a-low"]);
  expect(await folderOrder(page, "a")).toEqual(["a-high", "a-early"]);
  await page.locator("#undoAction").click();
  await expect.poll(() => folderOrder(page)).toEqual(["c", "a", "b"]);
  expect(await directTaskOrder(page, "a")).toEqual(["a-low", "a-high-early", "a-high-late"]);
  await page.locator("#redoAction").click();
  await expect.poll(() => folderOrder(page)).toEqual(["a", "b", "c"]);
  await page.waitForFunction(() => document.documentElement.dataset.workspaceSaveState === "saved");
  await page.reload();
  await expect.poll(() => directTaskOrder(page, "a")).toEqual(["a-high-early", "a-high-late", "a-low"]);
  expect(await folderOrder(page)).toEqual(["a", "b", "c"]);
  const state = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state);
  expect(state.preferences.viewMode).toBeUndefined();
});

test("sorting animates only visible expanded items and supports rapid repeated actions", async ({ page }) => {
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    window.orderAnimations = [];
    Element.prototype.animate = function(frames, options) {
      if (options?.duration === 220) window.orderAnimations.push({ id: this.dataset.id ?? this.dataset.dropFolderId ?? this.dataset.folderDropId, hidden: Boolean(this.closest('[hidden]')), frames });
      return animate.call(this, frames, options);
    };
  });
  await page.locator('[data-drop-folder-id="a"] [data-action="toggle-folder"]').click();
  await setSort(page, false, true);
  const animations = await page.evaluate(() => window.orderAnimations);
  expect(animations.length).toBeGreaterThan(0);
  expect(animations.every((entry) => !entry.hidden)).toBe(true);
  expect(animations.some((entry) => entry.id === 'a-low' || entry.id === 'a-high-late')).toBe(false);
  await page.evaluate(() => {
    document.querySelector('.sort-action[data-sort="priority"]').click();
    document.querySelector('.sort-action[data-sort="dueDate"]').click();
  });
  await expect(page.locator('#taskList')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.task-item[data-id="a-low"]')).toBeHidden();
  await page.locator('[data-drop-folder-id="a"] [data-action="toggle-folder"]').click();
  expect(await directTaskOrder(page, "a")).toEqual(["a-low", "a-high-early", "a-high-late"]);
  await page.waitForFunction(() => !document.getAnimations().some((animation) => animation.effect?.getTiming().duration === 220));
  expect(await page.locator('.task-item[data-id="a-low"]').evaluate((node) => getComputedStyle(node).transform)).toBe("none");
});

test("narrow folder headers keep child creation available in the menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const heading = page.locator('[data-drop-folder-id="a"]');
  await heading.locator('.folder-menu-trigger').click();
  await heading.getByRole('button', { name: '添加子文件夹', exact: true }).click();
  const form = page.locator('form.inline-create[data-inline-kind="folder"][data-folder-id="a"]');
  await expect(form).toBeVisible();
  await form.locator('input[name="title"]').fill('手机中新建分支');
  await form.locator('input[name="title"]').press('Enter');
  await expect(page.getByRole('checkbox', { name: '手机中新建分支', exact: true })).toHaveCount(1);
});

test("reduced motion sorts immediately without moving animations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setSort(page, false, true);
  expect(await directTaskOrder(page, "a")).toEqual(["a-low", "a-high-early", "a-high-late"]);
  expect(await page.evaluate(() => document.getAnimations().filter((animation) => animation.effect?.getTiming().duration === 220).length)).toBe(0);
});

test("successive sort actions respond while the previous disk write is still pending", async ({ page }) => {
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const save = backend.saveWorkspaceIndex.bind(backend);
    let first = true;
    backend.saveWorkspaceIndex = async (state) => {
      if (first) {
        first = false;
        await new Promise((resolve) => { window.releaseSortWrite = resolve; });
      }
      return save(state);
    };
  });
  await setSort(page, false, true);
  await page.waitForFunction(() => typeof window.releaseSortWrite === 'function');
  expect(await directTaskOrder(page, 'a')).toEqual(['a-low', 'a-high-early', 'a-high-late']);
  await setSort(page, true, false);
  expect(await directTaskOrder(page, 'a')).toEqual(['a-high-early', 'a-high-late', 'a-low']);
  await expect(page.locator('html')).toHaveAttribute('data-workspace-save-state', 'saving');
  await page.evaluate(() => window.releaseSortWrite());
  await expect(page.locator('html')).toHaveAttribute('data-workspace-save-state', 'saved');
  await page.reload();
  await expect.poll(() => directTaskOrder(page, 'a')).toEqual(['a-high-early', 'a-high-late', 'a-low']);
});

test("sorting includes newer overview edits during a pending save without losing the draft", async ({ page }) => {
  await page.locator('.task-item[data-id="a-low"] strong').click();
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const save = backend.saveWorkspaceIndex.bind(backend);
    let first = true;
    backend.saveWorkspaceIndex = async (state) => {
      if (first) {
        first = false;
        await new Promise((resolve) => { window.releaseSortWrite = resolve; });
      }
      return save(state);
    };
  });
  await page.locator('#detailDueDate').fill('2020-01-01');
  await setSort(page, false, true);
  await page.waitForFunction(() => typeof window.releaseSortWrite === 'function');
  await page.locator('#detailDueDate').fill('2099-01-01');
  await page.locator('#detailNotes').fill('排序期间补充的说明');
  await setSort(page, false, true);
  expect(await directTaskOrder(page, 'a')).toEqual(['a-high-early', 'a-high-late', 'a-low']);
  await expect(page.locator('#detailNotes')).toHaveValue('排序期间补充的说明');
  await page.evaluate(() => window.releaseSortWrite());
  await expect(page.locator('#overviewSaveStatus')).toHaveText('已保存到本地');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-save-state', 'saved');
  await page.reload();
  await expect(page.locator('.task-item[data-id="a-low"]')).toBeVisible();
  expect(await directTaskOrder(page, 'a')).toEqual(['a-high-early', 'a-high-late', 'a-low']);
  const task = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((item) => item.id === 'a-low'));
  expect(task).toMatchObject({ dueDate: '2099-01-01', notes: '排序期间补充的说明' });
});

test("folder selection cascades, keeps parent tasks after a child is removed, and includes root separately", async ({ page }) => {
  await expect(choice(page, "all")).toHaveRole("checkbox");
  await expect(choice(page, "all")).toHaveAttribute("aria-checked", "true");
  await choice(page, "all").click();
  await expect(choice(page, "all")).toHaveAttribute("aria-checked", "false");
  expect(await taskIds(page)).toEqual([]);
  await choice(page, "all").click();
  await expect(choice(page, "all")).toHaveAttribute("aria-checked", "true");
  await page.locator("#clearFolderSelection").click();
  await expect(choice(page, "all")).toHaveAttribute("aria-checked", "false");
  expect(await taskIds(page)).toEqual([]);
  await expect(page.locator("#emptyState")).toBeVisible();

  await choice(page, "a").click();
  for (const id of ["a", "a-early", "a-high"]) await expect(choice(page, id)).toHaveAttribute("aria-checked", "true");
  await expect(choice(page, "all")).toHaveAttribute("aria-checked", "mixed");
  expect((await taskIds(page)).sort()).toEqual(["a-low", "a-high-late", "a-high-early", "a-early-task", "a-high-task"].sort());

  await choice(page, "a-early").click();
  await expect(choice(page, "a")).toHaveAttribute("aria-checked", "mixed");
  await expect(choice(page, "a-early")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator('.task-item[data-id="a-low"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="a-early-task"]')).toHaveCount(0);
  await choice(page, "root").click();
  await expect(choice(page, "root")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('.task-item[data-id="root-task"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="a-low"]')).toBeVisible();

  await expect.poll(() => page.evaluate(async () => [...(await globalThis.__workspaceBackendForTests.loadWorkspace()).state.preferences.folderScope].sort())).toEqual(["a", "a-high", "root"]);
  await page.reload();
  await expect(choice(page, "a")).toHaveAttribute("aria-checked", "mixed");
  await expect(choice(page, "root")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('.task-item[data-id="a-early-task"]')).toHaveCount(0);

  await choice(page, "all").click();
  await expect(choice(page, "all")).toHaveAttribute("aria-checked", "true");
  await choice(page, "a").click();
  await expect(choice(page, "all")).toHaveAttribute("aria-checked", "mixed");
  await expect(choice(page, "a")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator('.task-item[data-id="a-low"]')).toHaveCount(0);
  await expect(page.locator('.task-item[data-id="a-high-task"]')).toHaveCount(0);
  await expect(page.locator('.task-item[data-id="b-task"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="root-task"]')).toBeVisible();
});

test("an empty selection remains empty after refresh and selecting root shows only root tasks", async ({ page }) => {
  await page.locator("#clearFolderSelection").click();
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.preferences.folderScope)).toEqual([]);
  await page.reload();
  expect(await taskIds(page)).toEqual([]);
  await expect(page.locator("#emptyState")).toBeVisible();
  await choice(page, "root").click();
  await expect(choice(page, "root")).toHaveAccessibleName("根目录任务");
  expect(await taskIds(page)).toEqual(["root-task"]);
  await expect(page.locator('#taskList [data-tree-folder-id="a"]')).toHaveCount(0);
  await page.locator('.root-create-actions [data-action="start-inline-folder"]').click();
  const form = page.locator('form.inline-create[data-inline-kind="folder"]');
  await form.locator('input[name="title"]').fill("根目录新增文件夹");
  await form.locator('input[name="title"]').press("Enter");
  await expect(page.locator("#taskList .folder-container > .tree-group-heading > strong", { hasText: "根目录新增文件夹" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "根目录新增文件夹", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('#taskList [data-tree-folder-id="a"]')).toHaveCount(0);
  await expect(page.locator('.task-item[data-id="root-task"]')).toBeVisible();
});

test("selecting a child reveals it through a collapsed parent without selecting parent tasks", async ({ page }) => {
  await page.locator('[data-drop-folder-id="a"] [data-action="toggle-folder"]').click();
  await expect(page.locator('.task-item[data-id="a-early-task"]')).toBeHidden();
  await page.locator("#clearFolderSelection").click();
  await choice(page, "a-early").click();
  await expect(choice(page, "a")).toHaveAttribute("aria-checked", "mixed");
  await expect(page.locator('#taskList [data-tree-folder-id="a"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="a-early-task"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="a-low"]')).toHaveCount(0);
  // Loading also refreshes the backend revision cache; wait until its writer is idle.
  await page.waitForFunction(() => document.documentElement.dataset.workspaceSaveState === "saved");
  await expect.poll(() => page.evaluate(async () => {
    const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
    return { scope: state.preferences.folderScope, parentCollapsed: state.folders.find((folder) => folder.id === "a").collapsed };
  })).toEqual({ scope: ["a-early"], parentCollapsed: false });
  await page.reload();
  await expect(page.locator('.task-item[data-id="a-early-task"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="a-low"]')).toHaveCount(0);
});

test("search spans chosen branches and task fields while excluding unchosen branches and folder names", async ({ page }) => {
  await page.locator("#clearFolderSelection").click();
  await choice(page, "a").click();
  await choice(page, "c").click();
  await page.locator("#searchInput").fill("跨范围线索");
  expect((await taskIds(page)).sort()).toEqual(["a-low", "a-early-task", "c-task"].sort());
  await expect(page.locator('#taskList [data-tree-folder-id="a"]')).toBeVisible();
  await expect(page.locator('#taskList [data-tree-folder-id="a-early"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="b-task"]')).toHaveCount(0);
  await expect(page.locator('.task-item[data-id="root-task"]')).toHaveCount(0);
  await page.locator("#searchInput").fill("项目甲");
  expect(await taskIds(page)).toEqual([]);
  await page.locator("#searchInput").fill("甲子级近期");
  expect(await taskIds(page)).toEqual(["a-early-task"]);
  await page.locator("#searchInput").fill("");
  await expect(choice(page, "b")).toHaveAttribute("aria-checked", "false");
});

test("Ctrl+F searches from the editor, bare F does not change the workspace, and the new full screen shortcut works", async ({ page }) => {
  await page.locator('.task-item[data-id="a-low"] .task-main').click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/);
  const editor = page.locator("#worklogEditor .markdown-source");
  await editor.fill("保留编辑内容");
  await page.keyboard.press("Control+f");
  await expect(page.locator("#searchInput")).toBeFocused();
  await expect(page.locator("#appShell")).not.toHaveClass(/workspace-full/);
  await expect(editor).toHaveValue("保留编辑内容");
  await page.locator("#worklogTab").focus();
  await page.keyboard.press("f");
  await expect(page.locator("#appShell")).not.toHaveClass(/workspace-full/);
  await expect(page.locator('.task-item[data-id="a-low"]')).toBeVisible();
  await editor.focus();
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#appShell")).toHaveClass(/workspace-full/);
  await expect(editor).toBeFocused();
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#appShell")).not.toHaveClass(/workspace-full/);
  await page.keyboard.press("Control+/");
  await expect(page.locator("#searchInput")).toBeFocused();
  await page.locator("#worklogTab").focus();
  await page.keyboard.press("/");
  await expect(page.locator("#searchInput")).toBeFocused();
});

test("Ctrl+F saves the current draft and reveals task search on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.task-item[data-id="a-low"] .task-main').click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/);
  await page.locator("#worklogEditor .markdown-source").fill("窄屏搜索前立即输入的工作进展");
  await page.keyboard.press("Control+f");
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await expect(page.locator("#searchInput")).toBeFocused();
  await expect(page.locator("#searchInput")).toBeInViewport();
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("a-low"))[0]?.contentMarkdown)).toBe("窄屏搜索前立即输入的工作进展");
});

test("creating a task opens its collapsed pending group and reveals the new row", async ({ page }) => {
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const state = (await backend.loadWorkspace()).state;
    state.preferences.expandedHandledContainers.push("root:pending-collapsed");
    await backend.saveWorkspaceIndex(state);
  });
  await page.reload();
  await expect(page.locator('.board-group-heading[data-group="pending"][data-container-id="root"]')).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator('.task-item[data-id="root-task"]')).toHaveCount(0);
  await page.locator("#newTaskAction").click();
  const title = page.locator('form.inline-create[data-inline-kind="task"] input[name="title"]');
  await title.fill("折叠待办中新建后立即可见");
  await title.press("Enter");
  await expect(page.getByRole("listitem", { name: /折叠待办中新建后立即可见/ })).toBeVisible();
  await expect(page.locator('.task-item[data-id="root-task"]')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.preferences.expandedHandledContainers.includes("root:pending-collapsed"))).toBe(false);
});

test("Alt priority changes preserve an overview draft and inline notes keep their own arrow keys", async ({ page }) => {
  await openSettingsDrawer(page);
  await page.locator("#showTaskNotesInList").check();
  await page.locator("#sidebarClose").click();
  const row = page.locator('.task-item[data-id="a-high-early"]');
  await row.locator(".task-main").click();
  await page.locator("#detailNotes").fill("优先级快捷键前尚未自动保存的说明");
  await row.focus();
  await row.press("Alt+2");
  await expect.poll(() => page.evaluate(async () => {
    const task = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((item) => item.id === "a-high-early");
    return { notes: task.notes, priority: task.priority };
  })).toEqual({ notes: "优先级快捷键前尚未自动保存的说明", priority: "low" });
  await expect(page.locator("#detailPrioritySwitch")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#detailNotes")).toHaveValue("优先级快捷键前尚未自动保存的说明");
  await page.locator("#detailClose").click();
  await row.locator('[data-action="edit-task-notes"]').click();
  const inlineNotes = row.locator("textarea.task-notes-editor");
  await inlineNotes.fill("方向键只移动光标\n第二行");
  const before = await directTaskOrder(page, "a");
  await inlineNotes.press("ArrowDown");
  await expect(inlineNotes).toBeFocused();
  await inlineNotes.press("Alt+ArrowUp");
  await expect(inlineNotes).toBeFocused();
  await expect(inlineNotes).toHaveValue("方向键只移动光标\n第二行");
  expect(await directTaskOrder(page, "a")).toEqual(before);
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await inlineNotes.press("Escape");
});

for (const [legacyView, priority, dueDate, first] of [
  ["tree_manual", false, false, null],
  ["global_priority", true, false, null],
  ["global_due_date", false, true, null],
  ["priority_then_due_date", true, true, "priority"],
]) {
  test(`legacy ${legacyView} preferences migrate to tree sorting and a selected branch`, async ({ page }) => {
    await page.evaluate(async (view) => {
      const backend = globalThis.__workspaceBackendForTests;
      const state = (await backend.loadWorkspace()).state;
      state.preferences.viewMode = view;
      state.preferences.folderScope = "a";
      await backend.saveWorkspaceIndex(state);
    }, legacyView);
    await page.reload();
    await expect(page.locator('.sort-action')).toHaveCount(2);
    await expect(page.locator('#sortPrecedence')).toHaveCount(0);
    await expect(page.locator('.task-item[data-id="a-low"]')).toBeVisible();
    const expected = legacyView === "global_due_date" ? ["a-low", "a-high-early", "a-high-late"] : legacyView === "global_priority" ? ["a-high-late", "a-high-early", "a-low"] : legacyView === "priority_then_due_date" ? ["a-high-early", "a-high-late", "a-low"] : ["a-low", "a-high-late", "a-high-early"];
    expect(await directTaskOrder(page, "a")).toEqual(expected);
    for (const id of ["a", "a-early", "a-high"]) await expect(choice(page, id)).toHaveAttribute("aria-checked", "true");
    await expect(choice(page, "root")).toHaveAttribute("aria-checked", "false");
    await expect(page.locator('#taskList [data-tree-folder-id="a-early"]')).toBeVisible();
    await expect(page.locator('.task-item[data-id="a-low"]')).toBeVisible();
    await expect(page.locator('.task-item[data-id="b-task"]')).toHaveCount(0);
    await expect(page.locator('.task-item[data-id="root-task"]')).toHaveCount(0);
  });
}
