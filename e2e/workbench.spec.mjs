import { expect, test } from "@playwright/test";
import { openSettingsDrawer, setTheme } from "./sidebar-helpers.mjs";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";

const primaryTask = "确定今天最重要的一件事";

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

async function createRootTask(page, title, options = {}) {
  await page.locator(".root-create-actions .create-task-action").click();
  const form = page.locator('form.inline-create[data-inline-kind="task"][data-folder-id="root"]');
  await form.locator('input[name="title"]').fill(title);
  if (options.priority) await form.locator('select[name="priority"]').selectOption(options.priority);
  if (options.dueDate !== undefined) await form.locator('input[name="dueDate"]').fill(options.dueDate);
  await form.locator('input[name="title"]').press("Enter");
  await waitForWorkspaceTask(page, title);
  return page.getByRole("listitem", { name: new RegExp(title) });
}

async function createFolderTask(page, folderName, title, priority = "high") {
  const heading = page.locator(".tree-group-heading").filter({ hasText: folderName }).first();
  await heading.getByRole("button", { name: "在此处新建任务" }).click();
  const form = page.locator('form.inline-create[data-inline-kind="task"]');
  await form.locator('input[name="title"]').fill(title);
  await form.locator('select[name="priority"]').selectOption(priority);
  await form.locator('input[name="title"]').press("Enter");
  await waitForWorkspaceTask(page, title);
  return page.getByRole("listitem", { name: new RegExp(title) });
}

async function persistDefaultState(page) {
  // TEST-V10-028：主题设置现在在覆盖式抽屉里（侧栏只承担设置）。
  await page.locator("#navToggle").click();
  await setTheme(page, "light");
  await page.locator("#sidebarClose").click();
}

async function waitForWorkspaceSave(page) {
  await expect.poll(() => page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    if (!backend?.available || document.documentElement.dataset.workspaceSaveState !== "saved") return -1;
    return (await backend.loadWorkspace()).state.tasks.length;
  })).toBeGreaterThan(0);
}

async function waitForWorkspaceTask(page, title) {
  await expect.poll(() => page.evaluate(async (expectedTitle) => {
    const backend = globalThis.__workspaceBackendForTests;
    return Boolean(backend?.available && (await backend.loadWorkspace()).state.tasks.some((task) => task.title === expectedTitle));
  }, title)).toBe(true);
}

async function dragWithHover(page, source, hoverTarget, dropTarget = hoverTarget, hoverMs = 700) {
  await page.waitForFunction(() => !document.getAnimations().some((animation) => animation.effect?.getTiming().duration === 220));
  const sourceBox = await source.boundingBox();
  const hoverBox = await hoverTarget.boundingBox();
  expect(sourceBox).not.toBeNull();
  expect(hoverBox).not.toBeNull();
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(hoverBox.x + hoverBox.width / 2, hoverBox.y + hoverBox.height / 2, { steps: 12 });
  await page.waitForTimeout(hoverMs);
  const dropBox = await dropTarget.boundingBox();
  expect(dropBox).not.toBeNull();
  await page.mouse.move(dropBox.x + dropBox.width / 2, dropBox.y + dropBox.height / 2, { steps: 8 });
  await page.mouse.up();
}

test("task ordering exposes stable priority and date actions", async ({ page }) => {
  await expect(page.locator("#defaultPriority option")).toHaveCount(2);
  await expect(page.locator('option[value="medium"]')).toHaveCount(0);
  await expect(page.locator("#sortMode")).toHaveCount(0);
  await expect(page.locator(".view-segment")).toHaveCount(0);
  await expect(page.locator(".sort-action")).toHaveCount(2);
  await expect(page.locator("#sortPrecedence")).toHaveCount(0);
  await page.locator('.sort-action[data-sort="dueDate"]').click();
  await page.locator('.sort-action[data-sort="priority"]').click();
  await expect(page.locator('.sort-action[aria-pressed]')).toHaveCount(0);
});

test("folder headings create tasks and child folders inline", async ({ page }) => {
  const workHeading = page.locator(".tree-group-heading").filter({ hasText: "工作" }).first();
  await expect(workHeading.getByRole("button", { name: "建议按截止日期整理" })).toHaveCount(0);
  await workHeading.getByRole("button", { name: "在此处新建任务" }).click();
  const taskForm = page.locator('form.inline-create[data-inline-kind="task"]');
  await taskForm.locator('input[name="title"]').fill("行内创建任务");
  await taskForm.locator('select[name="priority"]').selectOption("low");
  await taskForm.locator('input[name="title"]').press("Enter");
  await expect(page.getByRole("listitem", { name: /行内创建任务/ })).toBeVisible();
  await expect(page.locator('.sort-action[data-sort="dueDate"]')).toBeVisible();

  await workHeading.getByRole("button", { name: "新建子文件夹" }).click();
  const folderForm = page.locator('form.inline-create[data-inline-kind="folder"]');
  await folderForm.locator('input[name="title"]').fill("发布准备");
  await folderForm.locator('input[name="title"]').press("Enter");
  await expect(page.locator(".tree-group-heading").filter({ hasText: "发布准备" })).toBeVisible();

  await workHeading.getByRole("button", { name: "新建子文件夹" }).click();
  await folderForm.locator('input[name="title"]').fill("取消创建");
  await folderForm.locator('input[name="title"]').press("Escape");
  await expect(page.locator(".tree-group-heading").filter({ hasText: "取消创建" })).toHaveCount(0);
});

test("main tree folder menu moves by parent and position, deletes with exact impact, and supports undo", async ({ page }) => {
  const workHeading = page.locator('[data-drop-folder-id="folder-work"]');
  await workHeading.locator('summary[aria-label^="管理文件夹"]').click();
  await workHeading.getByRole("button", { name: "移动" }).click();
  const moveDialog = page.locator("#folderMoveDialog");
  await moveDialog.getByLabel("目标上级").selectOption("folder-personal");
  await moveDialog.getByLabel("同级位置").selectOption("0");
  await moveDialog.getByRole("button", { name: "确认移动" }).click();
  expect(await page.locator('[data-tree-folder-id="folder-work"]').evaluate((node) => node.parentElement?.closest("[data-tree-folder-id]")?.dataset.treeFolderId)).toBe("folder-personal");
  await page.getByRole("button", { name: "撤销" }).click();
  expect(await page.locator('[data-tree-folder-id="folder-work"]').evaluate((node) => node.parentElement?.closest("[data-tree-folder-id]")?.dataset.treeFolderId)).toBe("root");

  await workHeading.locator('summary[aria-label^="管理文件夹"]').click();
  await workHeading.getByRole("button", { name: "删除" }).click();
  await expect(page.locator("#folderDeleteText")).toContainText("0 个子文件夹和 1 个任务");
  await page.locator("#folderDeleteMove").click();
  await expect(page.locator('[data-drop-folder-id="folder-work"]')).toHaveCount(0);
  await expect(page.getByRole("listitem", { name: new RegExp(primaryTask) })).toHaveAttribute("data-folder-id", "root");
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(page.locator('[data-drop-folder-id="folder-work"]')).toBeVisible();
  await expect(page.getByRole("listitem", { name: new RegExp(primaryTask) })).toHaveAttribute("data-folder-id", "folder-work");
});

test("root create actions stay at the tree end and use distinct accessible colors", async ({ page }) => {
  const actions = page.locator(".root-create-actions");
  await expect(actions).toBeVisible();
  expect(await actions.evaluate((node) => node === node.parentElement?.lastElementChild)).toBe(true);
  const taskButton = actions.getByRole("button", { name: "新建根目录任务" });
  const folderButton = actions.getByRole("button", { name: "新建根文件夹" });
  const colors = await Promise.all([taskButton, folderButton].map((button) => button.evaluate((node) => getComputedStyle(node).color)));
  expect(colors[0]).not.toBe(colors[1]);

  await taskButton.click();
  let taskForm = page.locator('form.inline-create[data-folder-id="root"]');
  await taskForm.locator('input[name="title"]').press("Enter");
  await expect(taskForm).toBeVisible();
  await taskForm.locator('input[name="title"]').press("Escape");
  await expect(page.getByRole("button", { name: "撤销" })).toBeDisabled();

  await folderButton.click();
  const folderForm = page.locator('form.inline-create[data-inline-kind="folder"][data-folder-id="root"]');
  await folderForm.locator('input[name="title"]').fill("根级取消文件夹");
  await folderForm.locator('input[name="title"]').press("Escape");
  await expect(page.locator(".tree-group-heading").filter({ hasText: "根级取消文件夹" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "撤销" })).toBeDisabled();

  await taskButton.click();
  taskForm = page.locator('form.inline-create[data-folder-id="root"]');
  await taskForm.locator('input[name="title"]').fill("根级回车任务");
  await taskForm.locator('input[name="title"]').press("Enter");
  await expect(page.getByRole("listitem", { name: /根级回车任务/ })).toBeVisible();
  await expect(actions).toBeVisible();
  expect(await actions.evaluate((node) => node === node.parentElement?.lastElementChild)).toBe(true);
});

test("completion remains undoable across refresh and finalizes into handled section", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).getByRole("button", { name: "标记为已完成" }).click();
  await expect.poll(() => page.evaluate(async () => Boolean((await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((task) => task.id === "task-1")?.pendingResolution))).toBe(true);
  let pending = page.getByRole("listitem", { name: new RegExp(`${primaryTask}，等待确认`) });
  await expect(pending).toHaveClass(/pending/);
  await expect(pending.getByRole("button", { name: "撤销处理" })).toBeVisible();

  await page.reload();
  pending = page.getByRole("listitem", { name: new RegExp(`${primaryTask}，等待确认`) });
  await expect(pending).toBeVisible();
  await expect(pending).toContainText(/秒内可撤销/);
  // TEST-V10-037：撤销窗口内不出现「已处理」分组标题（条目仍在待处理分组里）。
  await expect(page.locator('.board-group-heading[data-group="completed"]')).toHaveCount(0);

  // 窗口结束后条目落入「已处理」分组；该分组默认折叠，展开后可直接恢复为待办。
  const completedHeading = page.locator('.board-group-heading[data-group="completed"]').first();
  await expect(completedHeading).toBeVisible({ timeout: 10_000 });
  await expect(completedHeading).toHaveAttribute("aria-expanded", "false");
  await expect(completedHeading).toContainText("已处理");
  await expect(page.getByRole("listitem", { name: new RegExp(`${primaryTask}，已完成`) })).toHaveCount(0);
  await completedHeading.click();
  await expect(completedHeading).toHaveAttribute("aria-expanded", "true");
  const completed = page.getByRole("listitem", { name: new RegExp(`${primaryTask}，已完成`) });
  await expect(completed.getByRole("button", { name: "恢复为待办" })).toBeVisible();
  await completed.getByRole("button", { name: "恢复为待办" }).click();
  await expect(page.getByRole("listitem", { name: new RegExp(`${primaryTask}，待办`) })).toBeVisible();
});

test("handled groups render after child folders and collapse entirely until expanded (TEST-V08-016/037)", async ({ page }) => {
  await persistDefaultState(page);
  await page.evaluate(async () => {
    const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
    const now = Date.now();
    state.folders.push({ id: "folder-work-child", name: "工作子文件夹", parentId: "folder-work", order: 0, collapsed: false, createdAt: now, updatedAt: now });
    for (let index = 0; index < 4; index += 1) {
      state.tasks.push({
        ...state.tasks[0], id: `handled-${index}`, title: `已处理-${index}`, status: "completed", pendingResolution: null,
        resolvedAt: now - index * 1_000, createdAt: now - index * 1_000, updatedAt: now - index * 1_000, order: index + 10,
      });
    }
    for (let index = 0; index < 2; index += 1) {
      state.tasks.push({
        ...state.tasks[0], id: `dropped-${index}`, title: `不再需要-${index}`, status: "discarded", pendingResolution: null,
        resolvedAt: now - index * 1_000, createdAt: now - index * 1_000, updatedAt: now - index * 1_000, order: index + 20,
      });
    }
    await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
  });
  await page.reload();

  const childHeading = page.locator('[data-drop-folder-id="folder-work-child"]');
  const pendingHeading = page.locator('.board-group-heading[data-group="pending"][data-container-id="folder-work"]');
  const completedHeading = page.locator('.board-group-heading[data-group="completed"]').first();
  const discardedHeading = page.locator('.board-group-heading[data-group="discarded"]').first();
  await expect(childHeading).toBeVisible();
  await expect(completedHeading).toBeVisible();
  // TEST-V10-038：子文件夹排在父目录内容最前面——在「待处理」分组标题之上，而不是落在待处理区里面。
  await expect(pendingHeading).toBeVisible();
  expect((await childHeading.boundingBox()).y).toBeLessThan((await pendingHeading.boundingBox()).y);
  expect((await pendingHeading.boundingBox()).y).toBeLessThan((await completedHeading.boundingBox()).y);
  // 折叠态完全收起：标题可见但不渲染任何已处理条目。
  await expect(completedHeading).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listitem", { name: /已处理-/ })).toHaveCount(0);
  await completedHeading.click();
  await expect(completedHeading).toHaveAttribute("aria-expanded", "true");
  for (const index of [0, 1, 2, 3]) await expect(page.getByRole("listitem", { name: new RegExp(`已处理-${index}`) })).toBeVisible();
  await completedHeading.click();
  await expect(completedHeading).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listitem", { name: /已处理-/ })).toHaveCount(0);

  // TEST-V10-037：不再需要是独立分组，同样折叠/展开互不影响。
  await expect(discardedHeading).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listitem", { name: /不再需要-/ })).toHaveCount(0);
  await discardedHeading.click();
  await expect(discardedHeading).toHaveAttribute("aria-expanded", "true");
  for (const index of [0, 1]) await expect(page.getByRole("listitem", { name: new RegExp(`不再需要-${index}`) })).toBeVisible();
  // 展开状态按分组独立持久化：刷新后「已处理」仍折叠、「不再需要」仍展开。
  await page.waitForFunction(() => document.documentElement.dataset.workspaceSaveState === "saved");
  await page.reload();
  await expect(page.locator('.board-group-heading[data-group="completed"]').first()).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator('.board-group-heading[data-group="discarded"]').first()).toHaveAttribute("aria-expanded", "true");
});

test("folder tasks split into three collapsible groups and handled rows keep priority colors (TEST-V10-037)", async ({ page }) => {
  await persistDefaultState(page);
  await page.evaluate(async () => {
    const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
    const now = Date.now();
    const base = state.tasks[0];
    const push = (id, title, priority, status, resolvedOffset, order) => {
      state.tasks.push({
        ...base, id, title, priority, status, pendingResolution: null,
        folderId: "folder-work",
        resolvedAt: status === "active" ? null : now - resolvedOffset,
        createdAt: now - 50_000, updatedAt: now - 10_000, order,
      });
    };
    push("g-pending-high", "分组-待办高", "high", "active", 0, 10);
    push("g-pending-low", "分组-待办低", "low", "active", 0, 11);
    push("g-completed-high", "分组-完成高", "high", "completed", 3_000, 12);
    push("g-completed-low", "分组-完成低", "low", "completed", 2_000, 13);
    push("g-discarded-high", "分组-弃高", "high", "discarded", 1_000, 14);
    push("g-discarded-low", "分组-弃低", "low", "discarded", 500, 15);
    await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
  });
  await page.reload();

  const heading = (group) => page.locator(`.board-group-heading[data-group="${group}"][data-container-id="folder-work"]`);
  const pending = heading("pending");
  const completed = heading("completed");
  const discarded = heading("discarded");
  // 三个分组标题都在同一个文件夹下，各自带计数。
  await expect(pending).toBeVisible();
  await expect(completed).toBeVisible();
  await expect(discarded).toBeVisible();
  await expect(pending).toContainText("待处理");
  await expect(completed).toContainText("已处理");
  await expect(discarded).toContainText("不再需要");
  // 待处理默认展开、另两个默认折叠；三个分组互不影响。
  await expect(pending).toHaveAttribute("aria-expanded", "true");
  await expect(completed).toHaveAttribute("aria-expanded", "false");
  await expect(discarded).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listitem", { name: /分组-待办高/ })).toBeVisible();
  await expect(page.getByRole("listitem", { name: /分组-完成高/ })).toHaveCount(0);
  await expect(page.getByRole("listitem", { name: /分组-弃高/ })).toHaveCount(0);

  // 已处理区保留优先级配色：高/低两行的左侧色条与底色分别取自优先级令牌，而不是完成态绿色。
  const priorityColors = async () => page.evaluate(() => {
    const read = (title) => {
      const row = [...document.querySelectorAll(".task-item")].find((node) => node.querySelector("strong")?.textContent === title);
      if (!row) return null;
      const style = getComputedStyle(row);
      return { border: style.borderLeftColor, background: style.backgroundColor, marker: getComputedStyle(row.querySelector(".priority")).color, classes: [...row.classList].filter((name) => name.startsWith("priority-band")).join(" ") };
    };
    const root = getComputedStyle(document.documentElement);
    return {
      high: { row: read("分组-待办高"), done: read("分组-完成高"), dropped: read("分组-弃高") },
      low: { row: read("分组-待办低"), done: read("分组-完成低"), dropped: read("分组-弃低") },
      tokens: {
        highLine: root.getPropertyValue("--priority-high-line").trim(),
        lowLine: root.getPropertyValue("--priority-low-line").trim(),
        completed: root.getPropertyValue("--completed").trim(),
        discarded: root.getPropertyValue("--discarded").trim(),
      },
    };
  });
  const toRgb = (hex) => {
    const value = hex.replace("#", "");
    return `rgb(${Number.parseInt(value.slice(0, 2), 16)}, ${Number.parseInt(value.slice(2, 4), 16)}, ${Number.parseInt(value.slice(4, 6), 16)})`;
  };
  await completed.click();
  await expect(completed).toHaveAttribute("aria-expanded", "true");
  await discarded.click();
  await expect(discarded).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("listitem", { name: /分组-完成高/ })).toBeVisible();
  await expect(page.getByRole("listitem", { name: /分组-弃高/ })).toBeVisible();
  const colors = await priorityColors();
  expect(colors.high.row.classes).toContain("priority-band-high");
  expect(colors.high.done.classes).toContain("priority-band-high");
  expect(colors.high.dropped.classes).toContain("priority-band-high");
  expect(colors.high.done.border).toBe(colors.high.row.border);
  expect(colors.high.dropped.border).toBe(colors.high.row.border);
  expect(colors.high.done.marker).toBe(colors.high.row.marker);
  expect(colors.high.dropped.marker).toBe(colors.high.row.marker);
  expect(colors.low.done.marker).toBe(colors.low.dropped.marker);
  expect(colors.high.done.marker).not.toBe(colors.low.done.marker);
  expect(colors.high.done.background).toBe(colors.low.done.background);

  // 折叠待处理只收起待办行，已处理 / 不再需要保持展开；折叠状态刷新后保留。
  await pending.click();
  await expect(pending).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listitem", { name: /分组-待办高/ })).toHaveCount(0);
  await expect(page.getByRole("listitem", { name: /分组-完成高/ })).toBeVisible();
  await page.waitForFunction(() => document.documentElement.dataset.workspaceSaveState === "saved");
  await page.reload();
  await expect(page.locator('.board-group-heading[data-group="pending"][data-container-id="folder-work"]')).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator('.board-group-heading[data-group="completed"][data-container-id="folder-work"]')).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('.board-group-heading[data-group="discarded"][data-container-id="folder-work"]')).toHaveAttribute("aria-expanded", "true");
});

test("interface style switches and the overview uses a priority switch plus date chips (TEST-V10-043)", async ({ page }) => {
  await persistDefaultState(page);
  // 抽屉里的三档风格：默认 → 纸感 → 紧凑，写到 html[data-style] 并落盘。
  await page.locator("#navToggle").click();
  const segments = page.locator(".interface-style-segment");
  await expect(segments).toHaveCount(8);
  await expect(page.locator("html")).toHaveAttribute("data-style", "default");
  await page.locator('.interface-style-segment[data-style-value="paper"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-style", "paper");
  await expect(page.locator('.interface-style-segment[data-style-value="paper"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator("#sidebarClose").click();
  await page.waitForFunction(() => document.documentElement.dataset.workspaceSaveState === "saved");
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await expect(page.locator("html")).toHaveAttribute("data-style", "paper");
  await openSettingsDrawer(page);
  await page.locator('.interface-style-segment[data-style-value="compact"]').click();
  await page.locator("#sidebarClose").click();
  await expect(page.locator("html")).toHaveAttribute("data-style", "compact");
  const compactRow = await page.locator(".task-item").first().evaluate((node) => Math.round(node.getBoundingClientRect().height));
  await openSettingsDrawer(page);
  await page.locator('.interface-style-segment[data-style-value="default"]').click();
  await page.locator("#sidebarClose").click();
  await expect(page.locator("html")).toHaveAttribute("data-style", "default");
  const defaultRow = await page.locator(".task-item").first().evaluate((node) => Math.round(node.getBoundingClientRect().height));
  expect(compactRow).toBeLessThan(defaultRow);
  // TEST-V10-044：另外三档（极简 / 高对比 / 卡片）都能切到并写进 html[data-style]。
  for (const style of ["minimal", "contrast", "card", "magazine", "swiss"]) {
    await openSettingsDrawer(page);
    await page.locator(`.interface-style-segment[data-style-value="${style}"]`).click();
    await page.locator("#sidebarClose").click();
    await expect(page.locator("html")).toHaveAttribute("data-style", style);
  }
  await openSettingsDrawer(page);
  await page.locator('.interface-style-segment[data-style-value="default"]').click();
  await page.locator("#sidebarClose").click();
  await expect(page.locator("html")).toHaveAttribute("data-style", "default");

  // 概览：优先级开关一点即切，文字与配色随状态变。
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail")).toHaveClass(/is-open/);

  // TEST-V10-044：内容模块——标题是单行输入（不再是 3 行文本域），说明是无框自适应文本。
  await expect(page.locator("#detailTitle")).toHaveAttribute("type", "text");
  await expect(page.locator(".detail-content-section")).toBeVisible();
  // The panel animates from a narrow width; content-sized notes settle after that transition.
  await expect.poll(() => page.locator("#detailNotes").evaluate((node) => Math.round(node.getBoundingClientRect().height))).toBeLessThanOrEqual(80);
  const contentHeights = await page.evaluate(() => {
    const title = document.querySelector("#detailTitle").getBoundingClientRect();
    const notes = document.querySelector("#detailNotes").getBoundingClientRect();
    return { title: Math.round(title.height), notes: Math.round(notes.height) };
  });
  expect(contentHeights.title).toBeLessThanOrEqual(48);
  expect(contentHeights.notes).toBeLessThanOrEqual(80);


  const prioritySwitch = page.locator("#detailPrioritySwitch");
  await expect(prioritySwitch).toBeVisible();
  await expect(prioritySwitch).toHaveAttribute("role", "switch");
  const before = await prioritySwitch.getAttribute("aria-checked");
  await prioritySwitch.click();
  await expect(prioritySwitch).not.toHaveAttribute("aria-checked", before ?? "");
  const after = await prioritySwitch.getAttribute("aria-checked");
  await expect(prioritySwitch.locator(".priority-switch-text")).toHaveText(after === "true" ? "高优先级" : "普通优先级");

  // 截止日期快捷 chips：点「明天」写回日期输入框并自动保存。
  await page.locator('.date-chip[data-due-offset="1"]').click();
  await expect.poll(async () => page.locator("#detailDueDate").inputValue()).not.toBe("");
  const tomorrow = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  });
  await expect(page.locator("#detailDueDate")).toHaveValue(tomorrow);
  await expect(page.locator("#overviewSaveStatus")).toHaveText("已保存到本地", { timeout: 5_000 });
});

test("every interface style shows folder hierarchy with indentation and a guide line (TEST-V10-047)", async ({ page }) => {
  await persistDefaultState(page);
  // 造两级子文件夹：工作 → 本周评审 → 边带测量。
  await page.evaluate(async () => {
    const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
    const now = Date.now();
    state.folders.push(
      { id: "folder-work-child", name: "本周评审", parentId: "folder-work", order: 0, collapsed: false, createdAt: now, updatedAt: now },
      { id: "folder-work-grandchild", name: "边带测量", parentId: "folder-work-child", order: 0, collapsed: false, createdAt: now, updatedAt: now },
    );
    await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
  });
  await page.reload();
  await expect(page.locator('[data-drop-folder-id="folder-work-grandchild"]')).toBeVisible();

  const measure = () => page.evaluate(() => {
    const x = (selector) => {
      const node = document.querySelector(selector);
      return node ? Math.round(node.getBoundingClientRect().x) : null;
    };
    return {
      parent: x('[data-drop-folder-id="folder-work"]'),
      child: x('[data-drop-folder-id="folder-work-child"]'),
      grandchild: x('[data-drop-folder-id="folder-work-grandchild"]'),
      sibling: x('[data-drop-folder-id="folder-personal"]'),
    };
  });

  for (const style of ["default", "paper", "swiss", "minimal", "compact", "contrast", "card", "magazine"]) {
    await openSettingsDrawer(page);
    await page.locator(`.interface-style-segment[data-style-value="${style}"]`).click();
    await page.locator("#sidebarClose").click();
    await expect(page.locator("html")).toHaveAttribute("data-style", style);
    await page.waitForTimeout(150);
    const boxes = await measure();
    expect(boxes.child - boxes.parent, `${style}: 子文件夹应比父级缩进`).toBeGreaterThanOrEqual(10);
    expect(boxes.grandchild - boxes.child, `${style}: 孙级应比子级继续缩进`).toBeGreaterThanOrEqual(10);
    expect(boxes.sibling, `${style}: 同级文件夹应回到父级缩进`).toBe(boxes.parent);
  }
});

test("pending heading only renders when it adds information and handled groups sort by priority (TEST-V10-041)", async ({ page }) => {
  await persistDefaultState(page);
  await page.evaluate(async () => {
    const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
    const now = Date.now();
    const base = state.tasks[0];
    state.folders.push(
      { id: "folder-active-only", name: "只有待办", parentId: null, order: 0, collapsed: false, createdAt: now, updatedAt: now },
      { id: "folder-mixed", name: "混合状态", parentId: null, order: 1, collapsed: false, createdAt: now, updatedAt: now },
    );
    const push = (id, title, folderId, status, priority, resolvedOffset, order) => {
      state.tasks.push({
        ...base, id, title, folderId, status, priority, pendingResolution: null,
        resolvedAt: status === "active" ? null : now - resolvedOffset,
        createdAt: now - 100_000, updatedAt: now - 10_000, order,
      });
    };
    push("vd-a1", "仅待办-高", "folder-active-only", "active", "high", 0, 30);
    push("vd-a2", "仅待办-低", "folder-active-only", "active", "low", 0, 31);
    push("vd-m1", "混合-待办", "folder-mixed", "active", "high", 0, 32);
    push("vd-m2", "混合-已完成低较新", "folder-mixed", "completed", "low", 1_000, 33);
    push("vd-m3", "混合-已完成高较旧", "folder-mixed", "completed", "high", 9_000, 34);
    push("vd-m4", "混合-弃用低较新", "folder-mixed", "discarded", "low", 500, 35);
    push("vd-m5", "混合-弃用高较旧", "folder-mixed", "discarded", "high", 8_000, 36);
    state.preferences.expandedHandledContainers = ["folder-mixed:completed", "folder-mixed:discarded"];
    await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
  });
  await page.reload();

  // 只有待办的文件夹：不渲染「待处理」标题（文件夹标题已经足够，多一行只是噪音）。
  await expect(page.locator('.board-group-heading[data-group="pending"][data-container-id="folder-active-only"]')).toHaveCount(0);
  await expect(page.getByRole("listitem", { name: /仅待办-高/ })).toBeVisible();
  await expect(page.getByRole("listitem", { name: /仅待办-低/ })).toBeVisible();

  // 混合文件夹：三个分组标题并列；已处理 / 不再需要内部保留当前顺序。
  await expect(page.locator('.board-group-heading[data-container-id="folder-mixed"]')).toHaveCount(3);
  const order = await page.evaluate(() => {
    const branch = document.querySelector('.tree-container[data-tree-folder-id="folder-mixed"]');
    return [...branch.querySelectorAll(".task-item")].map((row) => ({
      title: row.querySelector("strong")?.textContent ?? "",
      priority: row.getAttribute("data-priority"),
    })).filter((row) => row.title.startsWith("混合-"));
  });
  const completedTitles = order.filter((row) => row.title.includes("已完成")).map((row) => row.title);
  const discardedTitles = order.filter((row) => row.title.includes("弃用")).map((row) => row.title);
  expect(completedTitles).toEqual(["混合-已完成低较新", "混合-已完成高较旧"]);
  expect(discardedTitles).toEqual(["混合-弃用低较新", "混合-弃用高较旧"]);

  // 折叠待处理：标题必须重新出现（否则没有展开入口）。
  await page.locator('.board-group-heading[data-container-id="folder-mixed"][data-group="pending"]').click();
  await expect(page.locator('.board-group-heading[data-container-id="folder-mixed"][data-group="pending"]')).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listitem", { name: /混合-待办/ })).toHaveCount(0);
  // 只有待办的文件夹没有折叠入口；若偏好里留着折叠态，标题会出现（便于重新展开），
  // 展开后因为不再有兄弟分组，标题按「按需显示」规则消失，只剩条目本身。
  await page.evaluate(async () => {
    const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
    state.preferences.expandedHandledContainers = [...state.preferences.expandedHandledContainers, "folder-active-only:pending-collapsed"];
    await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
  });
  await page.reload();
  const activeOnlyHeading = page.locator('.board-group-heading[data-group="pending"][data-container-id="folder-active-only"]');
  await expect(activeOnlyHeading).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listitem", { name: /仅待办-高/ })).toHaveCount(0);
  await activeOnlyHeading.click();
  await expect(page.getByRole("listitem", { name: /仅待办-高/ })).toBeVisible();
  await expect(activeOnlyHeading).toHaveCount(0);
});

test("pending resolution can be cancelled immediately", async ({ page }) => {
  const row = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  await row.getByRole("button", { name: "更多任务操作" }).click();
  await page.locator("#moveDiscard").click();
  const pending = page.getByRole("listitem", { name: new RegExp(`${primaryTask}，等待确认`) });
  await pending.getByRole("button", { name: "撤销处理" }).click();
  await expect(page.getByRole("listitem", { name: new RegExp(`${primaryTask}，待办`) })).toBeVisible();
  await expect(page.locator("#metricDiscarded")).toHaveText("0");
});

test("active filter keeps independent pending tasks in place until each timer resolves", async ({ page }) => {
  await page.clock.install();
  await page.locator('[data-filter="active"]').click();
  const first = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  const secondTitle = "安排一段不被打扰的专注时间";
  const second = page.getByRole("listitem", { name: new RegExp(secondTitle) });
  const beforeIds = await page.locator(".task-item").evaluateAll((rows) => rows.map((row) => row.dataset.id));

  await first.getByRole("button", { name: "标记为已完成" }).click();
  await expect(first).toHaveClass(/pending/);
  await expect(page.locator("#metricActive")).toHaveText("1");
  await expect(page.locator("#metricCompleted")).toHaveText("1");
  expect(await page.locator(".task-item").evaluateAll((rows) => rows.map((row) => row.dataset.id))).toEqual(beforeIds);

  await page.locator('[data-filter="completed"]').click();
  await expect(first).toHaveCount(0);
  await page.locator('[data-filter="active"]').click();
  await expect(first).toBeVisible();

  await page.clock.fastForward(1_000);
  await second.getByRole("button", { name: "更多任务操作" }).click();
  await page.locator("#moveDiscard").click();
  await first.getByRole("button", { name: "撤销处理" }).click();
  await page.clock.fastForward(7_100);
  await expect(second).toHaveClass(/pending/);
  await expect(first).not.toHaveClass(/pending/);
  await page.clock.fastForward(1_000);
  await expect(second).toHaveCount(0);
  await expect(page.locator("#metricDiscarded")).toHaveText("1");
  await page.locator('[data-filter="discarded"]').click();
  await expect(page.getByRole("listitem", { name: new RegExp(secondTitle) })).toBeVisible();
});

test("overdue task retains free ordering, can be rescheduled, and records a timeline", async ({ page }) => {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const past = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
  const overdue = await createRootTask(page, "逾期改期任务", { dueDate: past });
  await expect(overdue).toHaveClass(/overdue/);
  await expect(overdue.locator("time")).toContainText("已逾期 1 天");
  const actionLabels = await overdue.locator(".task-actions button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
  expect(actionLabels).toEqual(["标记为已完成", "重新安排截止日期", "更多任务操作"]);
  await overdue.locator(".task-main").click();
  await expect(page.locator("#timelineSection")).toBeHidden();
  await page.locator("#detailClose").click();

  await overdue.getByRole("button", { name: "更多任务操作" }).click();
  const moreDialog = page.locator("#moveDialog");
  await expect(moreDialog.locator("#moveRestriction")).toBeHidden();
  await expect(moreDialog.getByLabel("目标文件夹")).toBeEnabled();
  await expect(moreDialog.getByLabel("优先级")).toBeEnabled();
  await expect(moreDialog.locator("#movePrevious")).toBeEnabled();
  await expect(moreDialog.locator("#moveNext")).toBeEnabled();
  await expect(moreDialog.getByRole("button", { name: "删除任务" })).toBeVisible();
  await expect(moreDialog.locator("#moveSubmit")).toBeEnabled();
  await moreDialog.getByLabel("目标文件夹").selectOption("folder-personal");
  await moreDialog.getByLabel("优先级").selectOption("high");
  await moreDialog.locator("#moveSubmit").click();
  await expect(overdue).toHaveAttribute("data-folder-id", "folder-personal");
  await expect(overdue).toHaveAttribute("data-priority", "high");
  await expect(overdue).toHaveClass(/overdue/);
  expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((task) => task.title === "逾期改期任务")?.dueDate)).toBe(past);

  await overdue.getByRole("button", { name: "重新安排截止日期" }).click();

  const dialog = page.locator("#rescheduleDialog");
  await dialog.getByRole("button", { name: "3 天后" }).click();
  await dialog.getByLabel("原因").fill("等待上游数据");
  await dialog.getByRole("button", { name: "确认改期" }).click();
  await expect(overdue).not.toHaveClass(/overdue/);
  await overdue.locator(".task-main").click();
  await expect(page.locator("#timelineSection")).toBeVisible();
  await expect(page.locator("#rescheduleTimeline")).toContainText("等待上游数据");
  await expect(page.locator("#rescheduleTimeline")).toContainText("快捷改期");
});

test("move menu changes folder and priority without drag", async ({ page }) => {
  const row = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  await row.getByRole("button", { name: "更多任务操作" }).click();
  const dialog = page.locator("#moveDialog");
  await dialog.getByLabel("目标文件夹").selectOption("folder-personal");
  await dialog.getByLabel("优先级").selectOption("low");
  await dialog.getByRole("button", { name: "移动到末尾" }).click();
  await expect(row).toHaveAttribute("data-folder-id", "folder-personal");
  await expect(row).toHaveAttribute("data-priority", "low");
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(row).toHaveAttribute("data-folder-id", "folder-work");
});

test("task name, tag, and six-dot handle each start drag while click still selects", async ({ page }) => {
  const row = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  const target = page.locator(".tree-group-heading").filter({ hasText: "个人" }).first();

  await row.locator(".task-title-line strong").click();
  await expect(page.locator("#taskDetail")).toHaveClass(/is-open/);
  await page.locator("#detailClose").click();
  // 面板收起有 190ms 的宽度过渡；等版面稳定后再取拖拽起点，避免坐标在动画中途失效。
  await page.waitForTimeout(260);

  await row.locator(".task-title-line strong").dragTo(target);
  await expect(row).toHaveAttribute("data-folder-id", "folder-personal", { timeout: 20_000 });
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(row).toHaveAttribute("data-folder-id", "folder-work", { timeout: 20_000 });

  await row.locator(".task-meta").dragTo(target);
  await expect(row).toHaveAttribute("data-folder-id", "folder-personal", { timeout: 20_000 });
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(row).toHaveAttribute("data-folder-id", "folder-work", { timeout: 20_000 });

  await row.getByRole("button", { name: "拖动任务" }).dragTo(target);
  await expect(row).toHaveAttribute("data-folder-id", "folder-personal", { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "撤销" })).toBeEnabled();
});

test("task drag supports exact reorder, undo, redo, root drop, and self-drop no-op", async ({ page }) => {
  await createFolderTask(page, "工作", "同组第二项", "high");
  await waitForWorkspaceSave(page);
  await page.reload();
  const workRows = page.locator('.task-item[data-folder-id="folder-work"][data-priority="high"]');
  const titles = () => workRows.locator("strong").allTextContents();
  await expect(workRows).toHaveCount(2);
  expect(await titles()).toEqual([primaryTask, "同组第二项"]);

  const first = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  const second = page.getByRole("listitem", { name: /同组第二项/ });
  // TEST-V10-037：任务行现在位于「待处理」分组内，行高/位置带小数；落点显式指定行的下缘，
  // 避免「拖到正中间」在 before/after 边界上抖动。
  await first.getByRole("button", { name: "拖动任务" }).dragTo(second, { targetPosition: { x: 40, y: 40 } });
  expect(await titles()).toEqual(["同组第二项", primaryTask]);
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(workRows.locator("strong")).toHaveText([primaryTask, "同组第二项"]);
  await page.getByRole("button", { name: "重做" }).click();
  await expect(workRows.locator("strong")).toHaveText(["同组第二项", primaryTask]);

  await page.reload();
  await first.getByRole("button", { name: "拖动任务" }).dragTo(first);
  await expect(page.getByRole("button", { name: "撤销" })).toBeDisabled();
  await first.getByRole("button", { name: "拖动任务" }).dragTo(page.locator('[data-drop-folder-id="root"]'));
  await expect(first).toHaveAttribute("data-folder-id", "root");
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(first).toHaveAttribute("data-folder-id", "folder-work");
});

test("task drag previews the insertion and sibling motion before one atomic drop", async ({ page }) => {
  await createFolderTask(page, "工作", "实时预排列目标", "high");
  await waitForWorkspaceSave(page);
  await page.reload();
  await expect(page.locator('.task-item[data-folder-id="folder-work"][data-priority="high"]')).toHaveCount(2);
  const source = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  const target = page.getByRole("listitem", { name: /实时预排列目标/ });
  // 重载后行会重绘一次，先等手柄可见再量，避免拿到 null 的 boundingBox。
  const handle = source.getByRole("button", { name: "拖动任务" });
  await expect(handle).toBeVisible();
  const handleBox = await handle.boundingBox();
  expect(handleBox).not.toBeNull();
  const persistedBefore = await page.evaluate(async () => JSON.stringify((await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks));
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 8, handleBox.y + handleBox.height / 2 + 8, { steps: 4 });
  await expect(page.locator(".task-drop-placeholder")).toHaveCount(1);
  await expect(source).toHaveClass(/drag-source-collapsed/);
  const targetBefore = await target.boundingBox();
  expect(targetBefore).not.toBeNull();
  // TEST-V10-037：落点判定依赖行高/位置（分组标题带来小数偏移），这里断言预览占位条紧贴目标行（前后均可）；
  // 精确的 before/after → 重排结果由上一个用例用显式 targetPosition 覆盖。
  await page.mouse.move(targetBefore.x + targetBefore.width / 2, targetBefore.y + targetBefore.height * 0.25, { steps: 12 });
  await page.waitForTimeout(220);
  const placeholderAdjacent = await page.locator(".task-drop-placeholder").evaluate((placeholder, targetId) => {
    const row = [...document.querySelectorAll(".task-item")].find((item) => item.getAttribute("data-id") === targetId);
    return Boolean(row) && (placeholder.nextElementSibling === row || placeholder.previousElementSibling === row);
  }, await target.getAttribute("data-id"));
  expect(placeholderAdjacent).toBe(true);
  const movedTarget = await target.boundingBox();
  await page.mouse.move(movedTarget.x + movedTarget.width / 2, movedTarget.y + movedTarget.height * 0.85);
  await page.waitForTimeout(40);
  const persistedDuringPreview = await page.evaluate(async () => JSON.stringify((await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks));
  expect(persistedDuringPreview).toBe(persistedBefore);
  await page.mouse.up();
  await expect(page.locator(".task-drop-placeholder")).toHaveCount(0);
  const titles = await page.locator('.task-item[data-folder-id="folder-work"][data-priority="high"] strong').allTextContents();
  expect(titles).toEqual(["实时预排列目标", primaryTask]);
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(page.locator('.task-item[data-folder-id="folder-work"][data-priority="high"] strong')).toHaveText([primaryTask, "实时预排列目标"]);
});

test("invalid drop restores preview immediately and reduced motion skips FLIP animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await createFolderTask(page, "工作", "取消拖拽目标", "high");
  await waitForWorkspaceSave(page);
  await page.reload();
  const source = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  const target = page.getByRole("listitem", { name: /取消拖拽目标/ });
  const highPriorityTitles = page.locator('.task-item[data-folder-id="folder-work"][data-priority="high"] strong');
  await expect(highPriorityTitles).toHaveText([primaryTask, "取消拖拽目标"]);
  const orderBefore = await highPriorityTitles.allTextContents();
  const handleBox = await source.getByRole("button", { name: "拖动任务" }).boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 8, handleBox.y + handleBox.height / 2 + 8, { steps: 4 });
  const targetBox = await target.boundingBox();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height * 0.8, { steps: 10 });
  await expect(page.locator(".task-drop-placeholder")).toHaveCount(1);
  const animationCount = await page.locator(".task-list").evaluate((node) => node.getAnimations({ subtree: true }).length);
  expect(animationCount).toBe(0);
  await page.mouse.move(1438, 10);
  await page.mouse.up();
  await expect(page.locator(".task-drop-placeholder")).toHaveCount(0);
  await expect(source).not.toHaveClass(/drag-source-collapsed/);
  await expect(highPriorityTitles).toHaveText(orderBefore);
});

test("cross-priority drag preserves priority and persists as the current order", async ({ page }) => {
  const low = await createFolderTask(page, "工作", "自由排序低优先级", "low");
  const high = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  await waitForWorkspaceSave(page);
  await page.locator('.sort-action[data-sort="priority"]').click();
  await low.getByRole("button", { name: "拖动任务" }).dragTo(high, { targetPosition: { x: 180, y: 3 } });
  await expect(low).toHaveAttribute("data-priority", "low");
  const titles = page.locator('.task-item[data-folder-id="folder-work"] strong');
  await expect(titles).toHaveText(["自由排序低优先级", primaryTask]);
  await waitForWorkspaceSave(page);
  await page.reload();
  await expect(titles).toHaveText(["自由排序低优先级", primaryTask]);
});

test("clean rows use priority markers and keyboard priority edits retain position", async ({ page }) => {
  const low = await createFolderTask(page, "工作", "普通优先级标记", "low");
  const high = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  await expect(page.locator('.priority-divider')).toHaveCount(0);
  const colors = await Promise.all([high, low].map((row) => row.evaluate((node) => getComputedStyle(node).backgroundColor)));
  expect(colors[0]).toBe(colors[1]);
  const marks = await Promise.all([high, low].map((row) => row.locator('.priority').evaluate((node) => getComputedStyle(node).color)));
  expect(marks[0]).not.toBe(marks[1]);
  await low.focus();
  await page.keyboard.press("Alt+1");
  await expect(low).toHaveAttribute("data-priority", "high");
  await expect(page.locator('.task-item[data-folder-id="folder-work"] strong')).toHaveText([primaryTask, "普通优先级标记"]);
  await page.locator("#undoAction").click();
  await expect(low).toHaveAttribute("data-priority", "low");
});

test("priority-aware selection stays distinct and every non-control task region selects the row", async ({ page }) => {
  const high = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  const low = page.getByRole("listitem", { name: /安排一段不被打扰的专注时间/ });
  for (const theme of ["light", "dark"]) {
    await openSettingsDrawer(page);
    await setTheme(page, theme);
    await high.locator(".task-title-line strong").click();
    const highColor = await high.evaluate((node) => getComputedStyle(node).backgroundColor);
    await low.locator(".priority").click();
    const lowColor = await low.evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(highColor).toBe(lowColor);
    await expect(low).toHaveAttribute("aria-current", "true");
  }

  const actions = high.locator(".task-actions");
  await actions.click({ position: { x: 42, y: 20 } });
  await expect(high).toHaveAttribute("aria-current", "true");
  await low.locator("time").click();
  await expect(low).toHaveAttribute("aria-current", "true");
  await high.click({ position: { x: 8, y: 8 } });
  await expect(high).toHaveAttribute("aria-current", "true");
});

test("folder headings and workspace resizer use discoverable quiet styling", async ({ page }) => {
  await expect(page.locator('.priority-divider')).toHaveCount(0);
  const folderBorders = await page.locator(".tree-group-heading").evaluateAll((headings) => headings.map((heading) => getComputedStyle(heading).borderBottomStyle));
  expect(folderBorders.every((style) => style === "none")).toBe(true);

  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-title-line strong").click();
  const trackColor = await page.locator("#detailResizer").evaluate((node) => getComputedStyle(node, "::after").backgroundColor);
  expect(trackColor).not.toBe("rgba(0, 0, 0, 0)");
});

test("collapsed folder expands after hover, restores when left, and stays open after drop", async ({ page }) => {
  const workHeading = page.locator('[data-drop-folder-id="folder-work"]');
  const rootHeading = page.locator('[data-drop-folder-id="root"]');
  const sourceTitle = "安排一段不被打扰的专注时间";
  const source = page.getByRole("listitem", { name: new RegExp(sourceTitle) });
  await workHeading.getByRole("button", { name: "折叠文件夹" }).click();
  await expect(workHeading.getByRole("button", { name: "展开文件夹" })).toBeVisible();

  await dragWithHover(page, source.getByRole("button", { name: "拖动任务" }), workHeading, rootHeading);
  await expect(source).toHaveAttribute("data-folder-id", "root");
  await expect(workHeading.getByRole("button", { name: "展开文件夹" })).toBeVisible();

  await dragWithHover(page, source.getByRole("button", { name: "拖动任务" }), workHeading);
  await expect(source).toHaveAttribute("data-folder-id", "folder-work");
  await expect(workHeading.getByRole("button", { name: "折叠文件夹" })).toBeVisible();
});

test("clicking the folder heading body toggles collapse while inner action buttons stay independent (TEST-V08-011)", async ({ page }) => {
  const workHeading = page.locator('[data-drop-folder-id="folder-work"]');
  const workContents = page.locator('[data-tree-folder-id="folder-work"] > .tree-container-contents');
  await expect(workHeading.getByRole("button", { name: "折叠文件夹" })).toBeVisible();
  // 点击标题文字（不是箭头按钮）→ 折叠
  await workHeading.locator("strong").click();
  await expect(workHeading.getByRole("button", { name: "展开文件夹" })).toBeVisible();
  await expect(workContents).toBeHidden();
  // 再点标题文字 → 展开
  await workHeading.locator("strong").click();
  await expect(workHeading.getByRole("button", { name: "折叠文件夹" })).toBeVisible();
  await expect(workContents).toBeVisible();
  // 筛选不应让折叠只改变箭头、却仍展示目录内容。
  for (const filter of ["status", "query", "date", "tag", "sort"]) {
    if (filter === "status") await page.getByRole("button", { name: "待办", exact: true }).click();
    if (filter === "query") await page.locator("#searchInput").fill(primaryTask);
    if (filter === "date") await page.getByRole("button", { name: "今天与逾期", exact: true }).click();
    if (filter === "tag") await workContents.getByRole("button", { name: "筛选标签 重点", exact: true }).click();
    if (filter === "sort") await page.locator('.sort-action[data-sort="priority"]').click();
    await expect(workContents.locator(".task-item").first()).toBeVisible();
    await workHeading.getByRole("button", { name: "折叠文件夹", exact: true }).click();
    await expect(workContents).toBeHidden();
    await workHeading.locator("strong").click();
    await expect(workContents.locator(".task-item").first()).toBeVisible();
    if (filter === "sort") await page.locator('.sort-action[data-sort="priority"]').click();
    else await page.locator("#clearTaskFilters").click();
  }
  // 头部内的操作按钮保持独立行为，不会触发折叠
  await workHeading.getByRole("button", { name: "在此处新建任务" }).click();
  await expect(workHeading.getByRole("button", { name: "折叠文件夹" })).toBeVisible();
  await expect(page.locator('form.inline-create[data-inline-kind="task"]')).toBeVisible();
  await page.keyboard.press("Escape");
});

test("opening a task preserves wide column headers and hides them for a narrow task board (TEST-V08-012)", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  const head = page.locator(".list-head");
  await expect(head).toBeVisible();
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  await expect(head).toBeVisible();
  for (const label of ["任务", "优先级", "截止日期", "操作"]) {
    await expect(head.locator("span").filter({ hasText: new RegExp(`^${label}$`) })).toBeVisible();
  }
  const contract = await head.evaluate((node) => ({
    areas: getComputedStyle(node).gridTemplateAreas,
    display: getComputedStyle(node).display,
    columns: getComputedStyle(node).gridTemplateColumns.split(" ").length,
  }));
  expect(contract.display).toBe("grid");
  // TEST-V09-009：工作区打开后表头保持单行（grid-template-areas 为空、四列），「操作/优先级/截止日期」不再折行。
  expect(contract.areas).toBe("none");
  expect(contract.columns).toBeGreaterThanOrEqual(4);
  const shellTransition = await page.locator("#appShell").evaluate((node) => getComputedStyle(node).transitionProperty);
  expect(shellTransition).toContain("grid-template-columns");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(head).toBeHidden();
  await expect(page.getByRole("listitem", { name: new RegExp(primaryTask) })).toBeVisible();
});

test("sorted task search keeps the folder hierarchy", async ({ page }) => {
  await page.locator('.sort-action[data-sort="priority"]').click();
  await page.locator("#searchInput").fill("重点");
  const row = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  await expect(row).toBeVisible();
  expect(await row.evaluate((node) => node.closest("[data-tree-folder-id]")?.dataset.treeFolderId)).toBe("folder-work");
  await expect(page.locator('[data-drop-folder-id="folder-work"]')).toBeVisible();
  await page.locator("#clearTaskFilters").click();
  await expect(page.locator("#searchInput")).toHaveValue("");
  expect(await page.locator('.sort-action[data-sort="priority"]').getAttribute("aria-pressed")).toBeNull();
  await row.locator(".task-main").click();
  await expect(page.locator("#detailForm")).toBeVisible();
});

test("task detail saves later due date and undo restores the timeline", async ({ page }) => {
  const row = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  await row.locator(".task-main").click();
  const future = new Date();
  future.setDate(future.getDate() + 10);
  const date = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, "0")}-${String(future.getDate()).padStart(2, "0")}`;
  await page.locator("#detailDueDate").fill(date);
  await page.locator("#detailRescheduleReason").fill("交付范围变化");
  await page.getByRole("button", { name: "立即保存", exact: true }).click();
  await expect(page.locator("#rescheduleTimeline")).toContainText("交付范围变化");
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(page.locator("#timelineSection")).toBeHidden();
});

test("task workspace autosaves Markdown description and dated work log before switching tasks", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#workspaceTabs")).toBeVisible();
  await page.locator("#worklogTab").click();
  // TEST-V10-033：长期描述区块下线，工作记录里只剩每日记录（当前记录）一个编辑器。
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  const daily = page.locator("#worklogEditor [contenteditable='true'], #worklogEditor textarea").first();
  await daily.fill("- [x] 完成数据迁移\n- [ ] 验证附件备份");
  await page.locator("#worklogProgress").fill("65");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });

  const saved = await page.evaluate(async () => {
    const task = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((item) => item.id === "task-1");
    return { description: task.descriptionMarkdown, log: (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1"))[0] };
  });
  // 长期描述字段与后端保留（老数据不丢），但界面不再有它的编辑器，因此内容不变。
  expect(saved.description).toBe("");
  expect(saved.log.contentMarkdown).toContain("完成数据迁移");
  expect(saved.log.progressPercent).toBe(65);

  await page.getByRole("listitem", { name: /安排一段不被打扰的专注时间/ }).locator(".task-main").click();
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#worklogEditor textarea")).toHaveValue(/完成数据迁移/, { timeout: 20_000 });
  await expect(page.locator("#worklogDate")).toHaveAttribute("max", /^\d{4}-\d{2}-\d{2}$/);
  const currentDate = await page.locator("#worklogDate").inputValue();
  await page.locator("#worklogDate").evaluate((input) => { input.value = "2999-01-01"; input.dispatchEvent(new Event("change", { bubbles: true })); });
  await expect(page.locator("#worklogDate")).toHaveValue(currentDate);

  await page.locator("#detailClose").click();
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).getByRole("button", { name: "标记为已完成" }).click();
  await page.getByRole("listitem", { name: new RegExp(`${primaryTask}，等待确认`) }).locator(".task-main").click();
  await expect(page.locator("#worklogEditor textarea[readonly]")).toBeVisible();
  await page.locator("#detailClose").click();
  await page.getByRole("listitem", { name: new RegExp(`${primaryTask}，等待确认`) }).getByRole("button", { name: "撤销处理" }).click();
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#worklogEditor textarea:not([readonly])")).toBeVisible();
});

test("work logs support explicit create, open, recycle, and short undo", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#newWorklog").click();
  const editor = page.locator("#worklogEditor [contenteditable='true'], #worklogEditor textarea").first();
  await editor.fill("今天完成了可撤销删除验证");
  await page.locator("#worklogProgress").fill("80");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
  const history = page.locator(".worklog-history-item");
  await expect(history).toHaveCount(1);
  // TEST-V10-034：记录行不再有「打开编辑」按钮，点日期即选中（源码与编译稿随之切换）。
  await history.locator(".history-date").click();
  await expect(editor).toHaveValue(/可撤销删除验证/);

  await history.getByRole("button", { name: /删除/ }).click();
  await page.locator("#confirmOk").click();
  await expect(page.locator("#worklogUndo")).toBeVisible();
  await expect(history).toHaveCount(0);
  expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1")).length)).toBe(0);
  const recycled = await page.evaluate(async () => globalThis.__workspaceBackendForTests.listWorkLogs("task-1", true));
  expect(recycled).toHaveLength(1);
  expect(recycled[0].deletedAt).toBeGreaterThan(0);
  expect(recycled[0].contentMarkdown).toBe("今天完成了可撤销删除验证");

  await page.locator("#undoWorklogDelete").click();
  await expect(page.locator("#worklogUndo")).toBeHidden();
  await expect(history).toHaveCount(1);
  await expect(editor).toHaveValue(/可撤销删除验证/);
  expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1", true))[0].deletedAt)).toBeNull();
});

test("worklog editor keeps Markdown source and the compiled pane renders HTML (TEST-V08-014a/034)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#newWorklog").click();
  const editor = page.locator("#worklogEditor textarea").first();
  await editor.fill("# 今日标题\n\n**加粗结论** 与 [示例链接](https://example.com)");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });

  // 源码窗格保留 Markdown 源码。
  await expect(editor).toHaveValue("# 今日标题\n\n**加粗结论** 与 [示例链接](https://example.com)");
  // TEST-V10-034：编译稿窗格（与源码同属编辑器，常驻）显示编译后的 HTML，而不是源码。
  const compiled = page.locator("#worklogEditor .markdown-preview");
  await expect(compiled).toBeVisible();
  await expect(compiled.locator("h1")).toHaveText("今日标题");
  await expect(compiled.locator("strong")).toHaveText("加粗结论");
  await expect(compiled.locator("a")).toHaveAttribute("href", "https://example.com");
  await expect(compiled).not.toContainText("**");
});

test("records select instead of expanding, and drive source + compiled panes (TEST-V09-011 retired / TEST-V10-034)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ dates }) => {
    for (let index = 0; index < dates.length; index += 1) {
      await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: dates[index], contentMarkdown: `# 记录${index}\n\n${"内容".repeat(20)}`, progressPercent: 10 * index });
    }
  }, { dates: [iso(0), iso(-1), iso(-2)] });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await expect(page.locator("#worklogHistory .worklog-history-item")).toHaveCount(3, { timeout: 20_000 });

  // TEST-V10-034：「全部展开/收起」随就地展开一起下线。
  await expect(page.locator("#historyExpandAll")).toHaveCount(0);
  await expect(page.locator("#worklogHistory .history-content")).toHaveCount(0);

  // 当天记录默认选中：源码与编译稿都是「记录0」。
  const rows = page.locator("#worklogHistory .worklog-history-item");
  await expect(rows.nth(0)).toHaveClass(/active/);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(/记录0/);
  await expect(page.locator("#worklogEditor .markdown-preview")).toContainText("记录0");

  // 点第二条即选中：右侧源码与编译稿一起切换到「记录1」。
  await rows.nth(1).locator(".history-date").click();
  await expect(rows.nth(1)).toHaveClass(/active/);
  await expect(rows.nth(0)).not.toHaveClass(/active/);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(/记录1/);
  await expect(page.locator("#worklogEditor .markdown-preview")).toContainText("记录1");
});

test("picking a folder stores its structure as real directories (TEST-V09-012/020)", async ({ page }) => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join, basename } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "task-workbench-upload-"));
  await mkdir(join(dir, "sub", "deep"), { recursive: true });
  await writeFile(join(dir, "readme.md"), "# hi\n");
  await writeFile(join(dir, "data.txt"), "hello\n");
  await writeFile(join(dir, "sub", "a.png"), "png-bytes");
  await writeFile(join(dir, "sub", "deep", "b.log"), "log-bytes");
  const root = basename(dir);
  try {
    await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
    await page.locator("#attachmentsTab").click();
    await expect(page.locator("#attachmentList")).toBeVisible();
    await page.locator("#attachmentFolder").setInputFiles(dir);
    await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length), { timeout: 20_000 }).toBe(4);
    const metas = await page.evaluate(async () => await globalThis.__workspaceBackendForTests.listAttachments("task-1"));
    const byName = Object.fromEntries(metas.map((item) => [item.name, item.folder ?? ""]));
    // 层级来自 webkitRelativePath：选择的文件夹本身成为一级目录，深层目录保留。
    expect(byName).toEqual({ "readme.md": root, "data.txt": root, "a.png": `${root}/sub`, "b.log": `${root}/sub/deep` });
    const list = page.locator("#attachmentList");
    await expect(list.locator(".attachment-folder-row")).toHaveCount(1);
    await expect(list.locator(".attachment-folder-row")).toContainText(root);
    await expect(list.locator(".attachment-row")).toHaveCount(0);
    await list.locator(".attachment-folder-open").click();
    await expect(list.locator(".attachment-row")).toHaveCount(2);
    await expect(list.locator(".attachment-row").filter({ hasText: "readme.md" })).toBeVisible();
    await expect(list.locator(".attachment-folder-row")).toContainText("sub");
    await expect(page.locator("#uploadFolder")).toBeVisible();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("dropping a folder into the markdown editor stores real directories and inserts references (TEST-V09-013/020)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  // 合成一个文件夹 drop：把 DataTransferItem 的 getAsFile/webkitGetAsEntry 替换为"目录条目"以便复现真实拖文件夹。
  await page.evaluate(() => {
    const fileA = new File(["aaa"], "a.txt", { type: "text/plain" });
    const fileB = new File(["bbb"], "b.png", { type: "image/png" });
    const entryA = { isFile: true, isDirectory: false, fullPath: "/folder/a.txt", file: (ok) => ok(fileA) };
    const entryB = { isFile: true, isDirectory: false, fullPath: "/folder/sub/b.png", file: (ok) => ok(fileB) };
    const folderEntry = {
      isFile: false, isDirectory: true, fullPath: "/folder",
      createReader: () => { let read = 0; return { readEntries: (ok) => { if (read === 0) { read += 1; ok([entryA, entryB]); } else ok([]); } }; },
    };
    const origGetAsFile = DataTransferItem.prototype.getAsFile;
    const origWebkit = DataTransferItem.prototype.webkitGetAsEntry;
    let folderActive = true;
    DataTransferItem.prototype.getAsFile = function () { if (folderActive) return new File(["x"], "hbdds"); return origGetAsFile.call(this); };
    DataTransferItem.prototype.webkitGetAsEntry = function () { if (folderActive) return folderEntry; return origWebkit ? origWebkit.call(this) : null; };
    const dt = new DataTransfer();
    dt.items.add(new File(["x"], "ignored.png", { type: "image/png" }));
    folderActive = true;
    document.querySelector("#worklogEditor").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    DataTransferItem.prototype.getAsFile = origGetAsFile;
    DataTransferItem.prototype.webkitGetAsEntry = origWebkit;
  });
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length), { timeout: 20_000 }).toBe(2);
  const metas = await page.evaluate(async () => await globalThis.__workspaceBackendForTests.listAttachments("task-1"));
  const byName = Object.fromEntries(metas.map((item) => [item.name, item.folder ?? ""]));
  expect(byName).toEqual({ "a.txt": "folder", "b.png": "folder/sub" });
  // 每个文件各插入一条引用（图片用内嵌语法），不再打包成单个 zip。
  const source = await page.locator("#worklogEditor .markdown-source").inputValue();
  expect(source).toContain("](attachment:");
  expect(source).toContain("![b.png](attachment:");
  await expect(page.locator(".attachment-row")).toHaveCount(0);
  await page.locator("#attachmentsTab").click();
  await expect(page.locator("#attachmentList .attachment-folder-row")).toHaveCount(1);
  await expect(page.locator("#attachmentList .attachment-folder-row")).toContainText("folder");
});

test("attachment folders render as a navigable tree with empty folders (TEST-V10-020)", async ({ page }) => {
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    await backend.putAttachment("task-1", new File(["顶层内容"], "顶层.txt", { type: "text/plain" }));
    await backend.putAttachment("task-1", new File(["预算内容"], "报告/2026/预算.xlsx", { type: "application/vnd.ms-excel" }));
    await backend.createAttachmentFolder("task-1", "空目录");
  });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  const list = page.locator("#attachmentList");
  const folderRow = (name) => list.locator(".attachment-folder-row").filter({ hasText: name });
  // 根目录：两个目录行（报告、空目录）+ 一个文件行；计数含子孙层。
  await expect(list.locator(".attachment-folder-row")).toHaveCount(2);
  await expect(list.locator(".attachment-row")).toHaveCount(1);
  await expect(folderRow("报告")).toContainText("1 个文件");
  await expect(folderRow("空目录")).toContainText("0 个文件");
  await expect(page.locator("#attachmentUp")).toBeDisabled();
  // 进入 报告 → 只显示 2026 目录行
  await folderRow("报告").locator(".attachment-folder-open").click();
  await expect(list.locator(".attachment-folder-row")).toHaveCount(1);
  await expect(list.locator(".attachment-folder-row")).toContainText("2026");
  await expect(page.locator("#attachmentBreadcrumb button[aria-current='true']")).toHaveText("报告");
  await expect(page.locator("#attachmentUp")).toBeEnabled();
  // 进入 2026 → 文件行只显示纯文件名（隐藏 <id>-- 前缀）
  await list.locator(".attachment-folder-open").click();
  await expect(list.locator(".attachment-row")).toHaveCount(1);
  await expect(list.locator(".attachment-row strong")).toHaveText("预算.xlsx");
  // 返回上级与面包屑跳转
  await page.locator("#attachmentUp").click();
  await expect(page.locator("#attachmentBreadcrumb button[aria-current='true']")).toHaveText("报告");
  await page.locator("#attachmentBreadcrumb button").first().click();
  await expect(list.locator(".attachment-folder-row")).toHaveCount(2);
  // 刷新后目录树保持（空目录来自元数据 attachmentFolders）
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await expect(list.locator(".attachment-folder-row")).toHaveCount(2);
  await expect(folderRow("空目录")).toBeVisible();
});

test("uploading while inside a folder targets that folder (TEST-V10-020)", async ({ page }) => {
  await page.evaluate(async () => { await globalThis.__workspaceBackendForTests.createAttachmentFolder("task-1", "报道"); });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await page.locator("#attachmentList .attachment-folder-open").click();
  await expect(page.locator("#attachmentBreadcrumb button[aria-current='true']")).toHaveText("报道");
  await page.locator("#attachmentFile").setInputFiles({ name: "稿子.txt", mimeType: "text/plain", buffer: Buffer.from("稿件") });
  await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(1, { timeout: 20_000 });
  const metas = await page.evaluate(async () => await globalThis.__workspaceBackendForTests.listAttachments("task-1"));
  expect(metas[0].name).toBe("稿子.txt");
  expect(metas[0].folder).toBe("报道");
});

test("attachment folders can be created, moved, renamed and recursively deleted (TEST-V10-020)", async ({ page }) => {
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    await backend.putAttachment("task-1", new File(["预算内容"], "报告/2026/预算.xlsx", { type: "application/vnd.ms-excel" }));
    const note = await backend.putAttachment("task-1", new File(["说明内容"], "说明.txt", { type: "text/plain" }));
    // 一条引用该附件的记录，用来验证递归删除后引用渲染为「已失效」占位。
    await backend.saveWorkLog({
      taskId: "task-1",
      workDate: new Date().toISOString().slice(0, 10),
      contentMarkdown: `见 [说明.txt](attachment:${note.id})` ,
      progressPercent: null,
    });
  });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  const list = page.locator("#attachmentList");
  const folderRow = (name) => list.locator(".attachment-folder-row").filter({ hasText: name });
  // 新建：弹窗内即时校验非法字符与同级重名，不关闭弹窗。
  await page.locator("#newAttachmentFolder").click();
  await page.locator("#textPromptInput").fill("归 档?");
  await page.locator("#textPromptConfirm").click();
  await expect(page.locator("#textPromptError")).toContainText("不能包含");
  await page.locator("#textPromptInput").fill("报告");
  await page.locator("#textPromptConfirm").click();
  await expect(page.locator("#textPromptError")).toContainText("已存在");
  await page.locator("#textPromptInput").fill("归档");
  await page.locator("#textPromptConfirm").click();
  await expect(folderRow("归档")).toContainText("0 个文件");
  // 「移动到…」把新目录移进 报告
  await folderRow("归档").getByRole("button", { name: /移动文件夹/ }).click();
  await page.locator("#choiceSelect").selectOption("报告");
  await page.locator("#choiceForm button[type=submit]").click();
  await expect(folderRow("归档")).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => await globalThis.__workspaceBackendForTests.listAttachmentFolders("task-1"))).toEqual(["报告", "报告/2026", "报告/归档"]);
  // 进入 报告 重命名 归档 → 已归档
  await folderRow("报告").locator(".attachment-folder-open").click();
  await folderRow("归档").getByRole("button", { name: /重命名文件夹/ }).click();
  await page.locator("#textPromptInput").fill("已归档");
  await page.locator("#textPromptConfirm").click();
  await expect(folderRow("已归档")).toBeVisible();
  // 顺带校验移动目标清单排除了自己与自己的子孙
  await folderRow("已归档").getByRole("button", { name: /移动文件夹/ }).click();
  const destinations = await page.locator("#choiceSelect option").allTextContents();
  expect(destinations).toEqual(["根目录", "报告", "报告/2026"]);
  await page.locator("#choiceDialog").getByRole("button", { name: "取消" }).click();
  // 根目录下把 说明.txt 移动进 报告/已归档（键盘可达的移动路径）
  await page.locator("#attachmentBreadcrumb button").first().click();
  await list.locator(".attachment-row").filter({ hasText: "说明.txt" }).getByRole("button", { name: /移动附件/ }).click();
  await page.locator("#choiceSelect").selectOption("报告/已归档");
  await page.locator("#choiceForm button[type=submit]").click();
  await expect(folderRow("报告")).toContainText("2 个文件");
  // 递归删除非空目录：二次确认后附件与目录一起消失
  await folderRow("报告").getByRole("button", { name: /删除文件夹/ }).click();
  await expect(page.locator("#confirmText")).toContainText("2 个附件");
  await page.locator("#confirmOk").click();
  await expect(folderRow("报告")).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length)).toBe(0);
  expect(await page.evaluate(async () => await globalThis.__workspaceBackendForTests.listAttachmentFolders("task-1"))).toEqual([]);
  // 被删除的附件在 Markdown 里渲染为「已失效」占位，而不是坏链接（TEST-V10-034：编译稿窗格承载渲染结果）。
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor .markdown-preview")).toContainText("已失效", { timeout: 20_000 });
});

test("task workspace panel is flush with the viewport top in every layout (TEST-V10-024)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const key = `task-workbench-view-v1:${encodeURIComponent(globalThis.__workspaceBackendForTests.workspaceId)}`;
    return JSON.parse(localStorage.getItem(key) ?? "null")?.selectedTaskId;
  })).toBe("task-1");
  for (const [width, expectedPosition, expectedTop] of [[1440, "relative", 0], [1280, "relative", 0], [1024, "static", 0], [725, "fixed", 64], [390, "fixed", 0]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.appReady === "true" && Boolean(globalThis.__workspaceBackendForTests?.available));
    await expect(page.locator("#taskDetail.is-open")).toBeVisible();
    await expect(page.locator("#appShell")).toHaveClass(/workspace-open/);
    await expect(page.locator("#openTaskTabs")).toBeVisible();
    await expect(page.locator("#workspaceTabs")).toBeVisible();
    await page.waitForTimeout(320);
    const geometry = await page.evaluate(() => {
      const panel = document.querySelector("#taskDetail");
      const box = panel.getBoundingClientRect();
      const header = panel.querySelector(".detail-header").getBoundingClientRect();
      const taskTabs = panel.querySelector("#openTaskTabs").getBoundingClientRect();
      const tabs = panel.querySelector(".workspace-tabs").getBoundingClientRect();
      const content = panel.querySelector(".workspace-content").getBoundingClientRect();
      const visible = [...panel.querySelectorAll(".workspace-panel")].find((item) => !item.hasAttribute("hidden"));
      const firstChild = visible?.firstElementChild ?? null;
      return {
        position: getComputedStyle(panel).position,
        // ≤880 的浮层布局保留 1px 上边框，标题与标签相对面板要按边框宽度对齐。
        borderTop: Math.round(Number.parseFloat(getComputedStyle(panel).borderTopWidth) || 0),
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        viewportHeight: window.innerHeight,
        headerOffset: Math.round(header.top - box.top),
        headerHeight: header.height,
        taskTabsHeight: taskTabs.height,
        tabsHeight: tabs.height,
        headerToTaskTabsGap: taskTabs.top - header.bottom,
        taskTabsToPageTabsGap: tabs.top - taskTabs.bottom,
        pageTabsToContentGap: content.top - tabs.bottom,
        contentTop: Math.round(content.top),
        firstChildTop: firstChild ? Math.round(firstChild.getBoundingClientRect().top) : null,
      };
    });
    // TEST-V10-024：三轨/双轨布局里面板是 grid 项，必须贴着视口顶部；残留的 fixed top:64px 会让整块下移。
    expect(geometry.position, `${width}px position`).toBe(expectedPosition);
    expect(geometry.top, `${width}px 面板顶部`).toBe(expectedTop);
    expect(geometry.headerOffset, `${width}px 标题相对面板`).toBe(geometry.borderTop);
    expect(geometry.headerHeight, `${width}px 标题有可见高度`).toBeGreaterThan(0);
    expect(geometry.taskTabsHeight, `${width}px 任务标签栏有可见高度`).toBeGreaterThan(0);
    expect(geometry.tabsHeight, `${width}px 页面标签栏有可见高度`).toBeGreaterThan(0);
    // 两层标签栏依次紧贴标题与内容，不用固定高度掩盖空白带或重叠。
    expect(Math.abs(geometry.headerToTaskTabsGap), `${width}px 标题与任务标签栏相邻`).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.taskTabsToPageTabsGap), `${width}px 两层标签栏相邻`).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.pageTabsToContentGap), `${width}px 页面标签栏与内容相邻`).toBeLessThanOrEqual(1);
    expect(geometry.bottom, `${width}px 面板底部`).toBeLessThanOrEqual(geometry.viewportHeight);
    // 面板内首个区块紧贴内容区顶部，不能凭空多出空白带。
    expect(geometry.firstChildTop, `${width}px 首块位置`).toBe(geometry.contentTop);
  }
});

test("compiled pane renders markdown with normal document spacing (TEST-V10-023/034)", async ({ page }) => {
  await page.evaluate(async () => {
    await globalThis.__workspaceBackendForTests.saveWorkLog({
      taskId: "task-1",
      workDate: new Date().toISOString().slice(0, 10),
      contentMarkdown: "第一段文字。\n\n第二段文字。\n\n- 列表一\n- 列表二\n",
      progressPercent: null,
    });
  });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  // TEST-V10-034：编译稿常驻（不必再点预览开关），记录行只显示首行摘要。
  const compiled = page.locator("#worklogEditor .markdown-preview");
  await expect(compiled.locator("p")).toHaveCount(2, { timeout: 20_000 });
  const gaps = await page.evaluate(() => {
    const root = document.querySelector("#worklogEditor .markdown-preview");
    if (!root) return null;
    const paragraphs = [...root.querySelectorAll("p")];
    const first = paragraphs[0].getBoundingClientRect();
    const second = paragraphs[1].getBoundingClientRect();
    const item = root.querySelector("ul li");
    const style = getComputedStyle(paragraphs[0]);
    return {
      paragraphGap: Math.round((second.top - first.bottom) * 100) / 100,
      listGap: item ? Math.round((item.getBoundingClientRect().top - second.bottom) * 100) / 100 : null,
      lineHeight: Math.round(Number.parseFloat(style.lineHeight) * 100) / 100,
      whiteSpace: style.whiteSpace,
    };
  });
  expect(gaps).not.toBeNull();
  // pre-wrap 会把编译后 HTML 里的换行当空行渲染（段间距 16px → 57.6px、列表间距 16px → 83.2px），这里守住正常排版。
  expect(gaps.whiteSpace).toBe("normal");
  expect(gaps.paragraphGap).toBeLessThanOrEqual(24);
  expect(gaps.listGap).toBeLessThanOrEqual(24);
  expect(gaps.lineHeight).toBeGreaterThan(15);
  // 记录行只显示首行摘要，不再承载整份编译稿。
  await expect(page.locator("#worklogHistory .history-summary").first()).toHaveText("第一段文字。");
});

test("renaming an attachment syncs markdown link text without touching code fences (TEST-V10-021)", async ({ page }) => {
  const attachmentId = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const meta = await backend.putAttachment("task-1", new File(["图片内容"], "旧名.png", { type: "image/png" }));
    const today = new Date().toISOString().slice(0, 10);
    await backend.saveWorkLog({ taskId: "task-1", workDate: today, contentMarkdown: `记录里引用 [旧名.png](attachment:${meta.id})`, progressPercent: null });
    const state = (await backend.loadWorkspace()).state;
    const task = state.tasks.find((item) => item.id === "task-1");
    await backend.saveTask({ ...task, descriptionMarkdown: `正文 ![旧名.png](attachment:${meta.id})\n\n\`\`\`md\n![旧名.png](attachment:${meta.id})\n\`\`\`\n` });
    return meta.id;
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  // 先让工作记录编辑器处于「脏」状态：重命名必须先 flush，否则 700ms 自动保存会用旧文字覆盖同步结果。
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#worklogEditor .markdown-source").fill(`记录里引用 [旧名.png](attachment:${attachmentId})\n后补的一行`);
  await expect(page.locator("#worklogSaveStatus")).toHaveText("未保存");
  // 改名：弹窗默认勾选「同时更新 Markdown 引用」，并实时预览新的链接文字。
  await page.locator("#attachmentsTab").click();
  const row = page.locator(".attachment-row").filter({ hasText: "旧名.png" });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.getByRole("button", { name: /重命名附件/ }).click();
  await expect(page.locator("#textPromptToggleField")).toBeVisible();
  await expect(page.locator("#textPromptToggleLabel")).toContainText("2 处");
  await expect(page.locator("#textPromptToggle")).toBeChecked();
  await page.locator("#textPromptInput").fill("新名.png");
  await expect(page.locator("#textPromptHint")).toContainText("新名.png");
  await page.locator("#textPromptConfirm").click();
  await expect(page.locator("#toast")).toContainText("同步 2 处引用");
  // 过掉自动保存窗口：编辑器缓冲不得用旧文字覆盖同步结果。
  await page.waitForTimeout(1_200);
  const stored = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const state = (await backend.loadWorkspace()).state;
    const records = await backend.listWorkLogs("task-1");
    return { description: state.tasks.find((item) => item.id === "task-1").descriptionMarkdown, worklog: records[0].contentMarkdown };
  });
  expect((stored.worklog.match(/新名\.png/g) ?? []).length).toBe(1);
  expect(stored.worklog).not.toContain("旧名.png");
  expect(stored.worklog).toContain("后补的一行");
  expect((stored.description.match(/新名\.png/g) ?? []).length).toBe(1);
  expect(stored.description).toContain("```md\n![旧名.png](attachment:");
  // 重新打开编辑器：缓冲区已从磁盘重载为新文字。
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(/新名\.png/);
});

test("dragging an attachment onto a folder row moves it (TEST-V10-020)", async ({ page }) => {
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    await backend.putAttachment("task-1", new File(["拖拽内容"], "拖我.txt", { type: "text/plain" }));
    await backend.createAttachmentFolder("task-1", "目标目录");
  });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  const list = page.locator("#attachmentList");
  const fileRow = list.locator(".attachment-row").filter({ hasText: "拖我.txt" });
  const target = list.locator(".attachment-folder-row").filter({ hasText: "目标目录" });
  await fileRow.dragTo(target);
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1"))[0].folder)).toBe("目标目录");
  await expect(list.locator(".attachment-row")).toHaveCount(0);
  await target.locator(".attachment-folder-open").click();
  await expect(list.locator(".attachment-row")).toContainText("拖我.txt");
});

test("attachments support batch delete, a scan loading indicator, and a local cache (TEST-V09-016)", async ({ page }) => {
  await page.evaluate(async () => {
    await globalThis.__workspaceBackendForTests.putAttachment("task-1", new File(["1"], "one.txt", { type: "text/plain" }));
    await globalThis.__workspaceBackendForTests.putAttachment("task-1", new File(["2"], "two.txt", { type: "text/plain" }));
    await globalThis.__workspaceBackendForTests.putAttachment("task-1", new File(["3"], "three.txt", { type: "text/plain" }));
  });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(3, { timeout: 20_000 });
  // 扫描加载指示：元素存在，扫描完成后隐藏。
  await expect(page.locator("#attachmentLoading")).toHaveCount(1);
  await expect(page.locator("#attachmentLoading")).toBeHidden();
  // 勾选两个附件 -> 删除选中。
  const boxes = page.locator("#attachmentList .attachment-select");
  await boxes.nth(0).check();
  await boxes.nth(2).check();
  await expect(page.locator("#deleteSelectedAttachments")).toHaveAttribute("aria-label", "删除选中的 2 个附件");
  await page.locator("#deleteSelectedAttachments").click();
  await expect(page.locator("#confirmOk")).toBeVisible();
  await page.locator("#confirmOk").click();
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length), { timeout: 20_000 }).toBe(1);
  const names = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).map((m) => m.name));
  expect(names).toEqual(["two.txt"]);
});

test("can read + delete a legacy (folder) attachment after the revert (TEST-V09-018)", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const loaded = await globalThis.__workspaceBackendForTests.loadWorkspace();
    const meta = { id: "attachment-legacy-A1", taskId: "task-1", name: "a.py", type: "application/octet-stream", size: 4, lastModified: 1, kind: "binary", createdAt: 1, folder: "hbdds" };
    await globalThis.__workspaceBackendForTests.importSnapshot({ state: loaded.state, workLogs: [], attachments: [meta], attachmentBlobs: new Map([["attachment-legacy-A1", new Blob(["aaaa"], { type: "application/octet-stream" })]]) });
    const list = await globalThis.__workspaceBackendForTests.listAttachments("task-1");
    const read = await globalThis.__workspaceBackendForTests.readAttachment("attachment-legacy-A1");
    let deleted = true;
    try { await globalThis.__workspaceBackendForTests.deleteAttachment("attachment-legacy-A1"); } catch { deleted = false; }
    const after = await globalThis.__workspaceBackendForTests.listAttachments("task-1");
    return { list: list.map((m) => ({ name: m.name, folder: m.folder })), readSize: read?.size, deleted, afterCount: after.length };
  });
  expect(result.list.some((m) => m.name === "a.py" && m.folder === "hbdds")).toBeTruthy();
  expect(result.readSize).toBe(4);
  expect(result.deleted).toBe(true);
  expect(result.afterCount).toBe(0);
});

test("image dropped into daily record is stored as an attachment reference and survives reload (TEST-V08-014b)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const dragFile = (targetSelector, eventTypes) => page.evaluate(({ base64, selector, types }) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const file = new File([bytes], "photo.png", { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const target = document.querySelector(selector);
    const options = { bubbles: true, cancelable: true, dataTransfer: transfer };
    for (const type of types) target.dispatchEvent(new DragEvent(type, options));
  }, { base64: pngBase64, selector: targetSelector, types: eventTypes });

  // 真实拖放序列：dragenter/dragover（浏览器要求 preventDefault 才会交付文件），
  // 且落在预览区——监听只在 textarea 上时这里完全不生效。
  await dragFile("#worklogEditor .markdown-preview", ["dragenter", "dragover"]);
  await expect(page.locator("#worklogEditor .markdown-shell")).toHaveClass(/drag-active/);
  await dragFile("#worklogEditor .markdown-preview", ["drop"]);
  await expect(page.locator("#worklogEditor .markdown-shell")).not.toHaveClass(/drag-active/);

  // 编辑器源码出现 attachment: 引用；TEST-V10-034：编译稿常驻，直接渲染为真实图片。
  await expect(page.locator("#worklogEditor textarea")).toHaveValue(/!\[photo\.png\]\(attachment:[^)]+\)/, { timeout: 20_000 });
  await expect(page.locator("#worklogEditor .markdown-preview")).toBeVisible();
  await expect(page.locator("#worklogEditor .markdown-preview img")).toHaveAttribute("src", /^blob:/, { timeout: 20_000 });
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });

  // 照片落入附件分区（backend 附件清单），而不是嵌入会话链接。
  const attachment = await page.evaluate(async () => {
    const metas = await globalThis.__workspaceBackendForTests.listAttachments("task-1");
    return metas[0] ? { name: metas[0].name, kind: metas[0].kind, bytes: (await globalThis.__workspaceBackendForTests.readAttachment(metas[0].id)).size } : null;
  });
  expect(attachment).toMatchObject({ name: "photo.png", kind: "image" });
  expect(attachment.bytes).toBeGreaterThan(0);

  // 刷新后编译稿仍能解析 attachment: 引用并显示图片（TEST-V10-034：编译稿在编辑器窗格里）。
  await page.reload();
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor .markdown-preview img")).toHaveAttribute("src", /^blob:/, { timeout: 20_000 });
});

test("attachments panel accepts drag-and-drop upload and the task folder opens in the system picker (TEST-V08-019/020)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();

  // TEST-V08-020：stub 系统文件选择器，验证它被定位到当前任务目录（tasks/task-1）。
  await page.evaluate(() => {
    window.__pickerCalls = [];
    window.showOpenFilePicker = async (options = {}) => {
      window.__pickerCalls.push({ startInName: options?.startIn?.name ?? null, multiple: options?.multiple ?? false });
      return [];
    };
  });
  await page.locator("#openTaskFolder").click();
  await expect.poll(() => page.evaluate(() => window.__pickerCalls.length)).toBe(1);
  const pickerCall = await page.evaluate(() => window.__pickerCalls[0]);
  expect(pickerCall).toMatchObject({ startInName: "task-1", multiple: true });

  // TEST-V08-019：真实拖放序列（dragenter/dragover 高亮，drop 入库）。
  const dropFile = (selector, types, { name, type, content }) => page.evaluate(({ targetSelector, eventTypes, fileName, fileType, fileContent }) => {
    const file = new File([fileContent], fileName, { type: fileType });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const target = document.querySelector(targetSelector);
    const options = { bubbles: true, cancelable: true, dataTransfer: transfer };
    for (const eventType of eventTypes) target.dispatchEvent(new DragEvent(eventType, options));
  }, { targetSelector: selector, eventTypes: types, fileName: name, fileType: type, fileContent: content });

  await dropFile("#attachmentsPanel", ["dragenter", "dragover"], { name: "拖入笔记.txt", type: "text/plain", content: "dragged content" });
  await expect(page.locator("#attachmentsPanel")).toHaveClass(/drag-over/);
  await dropFile("#attachmentsPanel", ["drop"], { name: "拖入笔记.txt", type: "text/plain", content: "dragged content" });
  await expect(page.locator("#attachmentsPanel")).not.toHaveClass(/drag-over/);
  await expect(page.locator(".attachment-row").filter({ hasText: "拖入笔记.txt" })).toBeVisible({ timeout: 20_000 });

  const stored = await page.evaluate(async () => {
    const metas = await globalThis.__workspaceBackendForTests.listAttachments("task-1");
    const meta = metas.find((item) => item.name === "拖入笔记.txt");
    if (!meta) return null;
    const blob = await globalThis.__workspaceBackendForTests.readAttachment(meta.id);
    return { name: meta.name, kind: meta.kind, content: await blob.text() };
  });
  expect(stored).toMatchObject({ name: "拖入笔记.txt", kind: "text", content: "dragged content" });

  // 超过 20 MB 的文件被拒绝并提示。
  await dropFile("#attachmentsPanel", ["drop"], { name: "超大.bin", type: "application/octet-stream", content: "x".repeat(21 * 1024 * 1024) });
  await expect(page.locator("#toast")).toContainText("超过 20 MB");
  const count = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length);
  expect(count).toBe(1);
});

test("files dropped anywhere in the app attach to the selected task instead of opening in the browser (TEST-V08-021)", async ({ page }) => {
  const urlBefore = page.url();
  const dropOn = (selector, { name, type, content }) => page.evaluate(({ targetSelector, fileName, fileType, fileContent }) => {
    const file = new File([fileContent], fileName, { type: fileType });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const target = document.querySelector(targetSelector);
    for (const eventType of ["dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(eventType, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  }, { targetSelector: selector, fileName: name, fileType: type, fileContent: content });

  // 未选中任务：提示而不是被浏览器直接打开。
  await dropOn("#appShell", { name: "随手.pdf", type: "application/pdf", content: "pdf-bytes" });
  await expect(page.locator("#toast")).toContainText("先选中一个任务");
  expect(page.url()).toBe(urlBefore);

  // 选中任务：拖到窗口任意位置（附件页之外）也入库为附件。
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await dropOn("#appShell", { name: "随手.pdf", type: "application/pdf", content: "pdf-bytes" });
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).some((meta) => meta.name === "随手.pdf"))).toBe(true);
  expect(page.url()).toBe(urlBefore);
});

test("component zoom overlays fill the viewport and Escape restores (TEST-V08-022)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  // TEST-V10-033：长期描述区块下线，用每日记录区块验证同一套放大行为。
  const zoomButton = page.locator("#zoomDaily");
  await expect(zoomButton.locator("svg.lucide-maximize-2")).toHaveCount(1);
  await zoomButton.click();
  const section = page.locator("#dailySection");
  await expect(section).toHaveClass(/zoom-overlay/);
  await expect(zoomButton).toHaveAttribute("aria-pressed", "true");
  // TEST-V08-025：放大状态切换为“缩小”图标与恢复语义。
  await expect(zoomButton.locator("svg.lucide-minimize-2")).toHaveCount(1);
  await expect(zoomButton).toHaveAttribute("aria-label", "恢复每日记录");
  const box = await section.boundingBox();
  expect(Math.round(box.width)).toBe(1440);
  expect(Math.round(box.height)).toBe(900);
  await page.keyboard.press("Escape");
  await expect(section).not.toHaveClass(/zoom-overlay/);
  await expect(zoomButton).toHaveAttribute("aria-pressed", "false");
  await expect(zoomButton.locator("svg.lucide-maximize-2")).toHaveCount(1);
});

test("records list zoom fills the viewport and the date index jumps between records (TEST-V08-025/034)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ today, yesterday }) => {
    await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: today, contentMarkdown: `# 今天\n\n${"长内容 ".repeat(60)}`, progressPercent: 10 });
    await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: yesterday, contentMarkdown: `# 昨天\n\n${"昨日内容 ".repeat(60)}`, progressPercent: 20 });
  }, { today: iso(0), yesterday: iso(-1) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogHistory .worklog-history-item")).toHaveCount(2, { timeout: 20_000 });

  const zoomButton = page.locator("#zoomHistory");
  await zoomButton.click();
  const section = page.locator("#worklogHistorySection");
  await expect(section).toHaveClass(/zoom-overlay/);
  // TEST-V10-034：记录行不再就地展开，放大视图用左侧日期目录 + 右侧完整列表呈现。
  await expect(section.locator(".history-content")).toHaveCount(0);
  await expect(page.locator("#historyZoomToc")).toBeVisible();
  await expect(page.locator("#historyZoomToc .history-zoom-toc-entry")).toHaveCount(2, { timeout: 20_000 });
  // 行摘要始终只占一行，长内容不会把列表撑成文档。
  const summaryHeight = await page.locator("#worklogHistory .history-summary").first().evaluate((node) => Math.round(node.getBoundingClientRect().height));
  expect(summaryHeight).toBeLessThanOrEqual(24);
  const overlayBox = await section.boundingBox();
  expect(Math.round(overlayBox.width)).toBe(1440);
  expect(Math.round(overlayBox.height)).toBe(900);
  await expect(zoomButton.locator("svg.lucide-minimize-2")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(section).not.toHaveClass(/zoom-overlay/);
});

test("daily record collapses, and records-list zoom offers a date index with smooth jumps (TEST-V08-026/034)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ dates }) => {
    for (let index = 0; index < dates.length; index += 1) {
      // TEST-V10-034：记录行改成紧凑两行卡片后，需要足够多的记录才能撑出列表滚动，从而验证「点目录滚动跳转」。
      await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: dates[index], contentMarkdown: `# 记录${index}\n\n${"内容".repeat(30)}${index}`, progressPercent: 10 * index });
    }
  }, { dates: Array.from({ length: 20 }, (_, index) => iso(-index)) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  // 当前记录折叠/展开（长期描述区块已按 TEST-V10-033 下线）。
  const collapseDaily = page.locator("#collapseDaily");
  await collapseDaily.click();
  await expect(page.locator("#worklogEditor")).toBeHidden();
  // TEST-V10-040：折叠后只留一条标题栏（小标签），不占满面板；控件（进度/导出/放大）随折叠隐藏。
  // 折叠有 180ms 的行高过渡，等它结束再量，避免读到中间值。
  await page.waitForTimeout(320);
  const collapsed = await page.evaluate(() => {
    const detail = document.querySelector("#dailySection");
    const records = document.querySelector("#worklogHistorySection");
    const heading = detail?.querySelector(".record-heading");
    return {
      height: Math.round(detail?.getBoundingClientRect().height ?? 0),
      headingHeight: Math.round(heading?.getBoundingClientRect().height ?? 0),
      recordsHeight: Math.round(records?.getBoundingClientRect().height ?? 0),
      progressVisible: getComputedStyle(detail.querySelector(".progress-field")).display !== "none",
      exportVisible: getComputedStyle(detail.querySelector("#exportWorklogPdf")).display !== "none",
    };
  });
  expect(collapsed.height).toBeLessThanOrEqual(collapsed.headingHeight + 30);
  expect(collapsed.progressVisible).toBe(false);
  expect(collapsed.exportVisible).toBe(false);
  await collapseDaily.click();
  await expect(page.locator("#worklogEditor")).toBeVisible();
  const expanded = await page.evaluate(() => ({
    height: Math.round(document.querySelector("#dailySection")?.getBoundingClientRect().height ?? 0),
    recordsHeight: Math.round(document.querySelector("#worklogHistorySection")?.getBoundingClientRect().height ?? 0),
    progressVisible: getComputedStyle(document.querySelector("#dailySection .progress-field")).display !== "none",
  }));
  expect(expanded.height).toBeGreaterThan(collapsed.height * 3);
  expect(expanded.progressVisible).toBe(true);
  // 折叠时省下来的高度交给记录列表（同一栅格里的另一段）。
  expect(expanded.recordsHeight).toBeLessThanOrEqual(collapsed.recordsHeight);

  // 记录列表放大：左侧日期目录按日期倒序，点击末条丝滑滚动到对应记录。
  await expect(page.locator("#worklogHistory .worklog-history-item")).toHaveCount(20, { timeout: 20_000 });
  await page.locator("#zoomHistory").click();
  await page.waitForTimeout(300);
  const toc = page.locator("#historyZoomToc");
  await expect(toc).toBeVisible();
  const entries = toc.locator(".history-zoom-toc-entry");
  await expect(entries).toHaveCount(20);
  // 目录首条为当前（最新）记录并高亮。
  await expect(entries.first()).toHaveClass(/active/);
  await entries.last().click();
  await page.waitForTimeout(700);
  const jumpGeometry = await page.evaluate(() => {
    const overlay = document.querySelector("#worklogHistorySection");
    const list = overlay.querySelector(".worklog-history");
    const items = [...document.querySelectorAll("#worklogHistory .worklog-history-item")];
    const last = items[items.length - 1];
    const overlayRect = overlay.getBoundingClientRect();
    const lastRect = last.getBoundingClientRect();
    return { overlayTop: overlayRect.top, overlayBottom: overlayRect.bottom, lastTop: lastRect.top, scrollTop: list.scrollTop };
  });
  expect(jumpGeometry.lastTop).toBeGreaterThanOrEqual(jumpGeometry.overlayTop - 1);
  expect(jumpGeometry.lastTop).toBeLessThan(jumpGeometry.overlayBottom);
  expect(jumpGeometry.scrollTop).toBeGreaterThan(0);
  // 滚动到位后 scroll-spy 高亮的是列表顶部那条（能滚到最底时不会是首条），说明高亮确实跟着滚动走。
  const activeIndex = await page.evaluate(() => [...document.querySelectorAll("#historyZoomToc .history-zoom-toc-entry")].findIndex((entry) => entry.classList.contains("active")));
  expect(activeIndex).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#historyZoomToc")).toBeHidden();

  // 记录行不展开正文；新增版本状态后包含日期、摘要、固定状态与链类型三行。
  await page.locator("#worklogHistory .worklog-history-item").nth(1).locator(".history-date").click();
  await page.locator("#worklogHistory .worklog-history-item").nth(2).locator(".history-date").click();
  await page.waitForTimeout(400);
  const geometry = await page.evaluate(() => {
    return [...document.querySelectorAll("#worklogHistory .worklog-history-item")].map((item) => ({
      active: item.classList.contains("active"),
      height: Math.round(item.getBoundingClientRect().height),
      hasContent: Boolean(item.querySelector(".history-content-wrap, .history-content")),
    }));
  });
  for (const entry of geometry) {
    expect(entry.hasContent).toBe(false);
    // 未选中行保持紧凑，选中行额外显示操作按钮。
    expect(entry.height).toBeLessThan(entry.active ? 140 : 90);
  }
  expect(geometry.filter((entry) => entry.active)).toHaveLength(1);
});

test("worklog records select, switch panes, and move dates (TEST-V08-024/034)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  const today = iso(0);
  const yesterday = iso(-1);
  const twoDaysAgo = iso(-2);

  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  const editor = page.locator("#worklogEditor textarea").first();
  await editor.fill("今天的记录");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
  await page.locator("#worklogDate").fill(yesterday);
  await editor.fill("昨天的记录");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
  await page.locator("#worklogDate").fill(today);
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
  const history = page.locator(".worklog-history-item");
  await expect(history).toHaveCount(2);

  // TEST-V10-034：点击记录行＝选中（源码与编译稿一起切换），没有展开/折叠态。
  const second = history.nth(1);
  const selectButton = second.locator(".history-date");
  await selectButton.click();
  await expect(second).toHaveClass(/active/);
  await expect(second).not.toHaveClass(/expanded/);
  await expect(second.locator(".history-content-wrap")).toHaveCount(0);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(/昨天的记录/);
  await expect(page.locator("#worklogEditor .markdown-preview")).toContainText("昨天的记录");
  // 改期按钮只在选中行可见。
  await expect(second.locator(".history-actions")).toBeVisible();

  // 改期：把昨天的记录移动到前天。
  await second.getByRole("button", { name: /修改 .* 的记录日期/ }).click();
  await expect(page.locator("#worklogDateDialog")).toBeVisible();
  await page.locator("#worklogNewDate").fill(twoDaysAgo);
  await page.locator("#worklogDateForm").getByRole("button", { name: "确认移动" }).click();
  await expect(page.locator("#worklogDateDialog")).toBeHidden();
  await expect.poll(() => page.evaluate(async (target) => {
    const records = await globalThis.__workspaceBackendForTests.listWorkLogs("task-1");
    return records.some((record) => record.workDate === target && record.contentMarkdown === "昨天的记录");
  }, twoDaysAgo)).toBe(true);
  await expect.poll(() => page.evaluate(async (gone) => {
    const records = await globalThis.__workspaceBackendForTests.listWorkLogs("task-1");
    return records.length === 2 && records.every((record) => record.workDate !== gone);
  }, yesterday)).toBe(true);
});

test("markdown export opens a print document with embedded attachment images (TEST-V08-027)", async ({ page }) => {
  // 在包括 iframe 在内的所有 frame 中 stub window.print。
  await page.addInitScript(() => {
    window.print = () => { window.__printCalled = (window.__printCalled ?? 0) + 1; };
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  // 注入一张附件图片并写入引用，验证导出文档中的图片以 blob URL 正常显示。
  const attachmentId = await page.evaluate(async () => {
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (character) => character.charCodeAt(0));
    const meta = await globalThis.__workspaceBackendForTests.putAttachment("task-1", new File([bytes], "导出图.png", { type: "image/png" }));
    return meta.id;
  });
  const editor = page.locator("#worklogEditor textarea").first();
  await editor.fill(`# 今日导出\n\n![截图](attachment:${attachmentId})`);
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });

  await page.locator("#exportWorklogPdf").click();
  await expect.poll(() => page.evaluate(() => {
    const frame = document.querySelector("iframe.pdf-export-frame");
    return frame ? frame.contentWindow.__printCalled : 0;
  })).toBe(1);
  const doc = await page.evaluate(() => {
    const frame = document.querySelector("iframe.pdf-export-frame");
    const img = frame.contentDocument.querySelector(".rendered-markdown img");
    return { title: frame.contentDocument.title, imgSrc: img?.src ?? null, imgLoaded: img ? img.complete && img.naturalWidth > 0 : false };
  });
  expect(doc.title).toContain("工作记录");
  expect(doc.imgSrc).toMatch(/^blob:/);
  expect(doc.imgLoaded).toBe(true);

  // 历史记录条目导出：生成第二个打印文档（TEST-V10-033 起长期描述的导出随区块下线）。
  const historyExport = page.locator(".worklog-history-item").first().getByRole("button", { name: /导出 .* 的记录为 PDF/ });
  await historyExport.click();
  await expect.poll(() => page.evaluate(() => {
    const frames = Array.from(document.querySelectorAll("iframe.pdf-export-frame"));
    return frames.length >= 2 && frames[frames.length - 1].contentWindow.__printCalled === 1;
  })).toBe(true);
});

test("math formulas compile to native MathML in the compiled pane and stay literal elsewhere (TEST-V10-035)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  // 打印对话框在无头环境里会立刻触发 afterprint 并回收 iframe，这里沿用 TEST-V08-027 的做法先 stub window.print。
  await page.addInitScript(() => {
    window.print = () => { window.__printCalled = (window.__printCalled ?? 0) + 1; };
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.evaluate(async ({ date }) => {
    await globalThis.__workspaceBackendForTests.saveWorkLog({
      taskId: "task-1",
      workDate: date,
      contentMarkdown: [
        "本底约为 $6.9\\times10^{-16}$，理论值 $3.2\\times10^{-15}$。",
        "",
        "$$",
        "\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}",
        "$$",
        "",
        "价格 $5 和 $10 的对比（不是公式）。",
        "",
        "行内代码 `$x^2$` 也不算公式：",
        "",
        "```js",
        "const price = `$${amount}`; // $x^2$ 不是公式",
        "```",
        "",
        "写错的公式 $\\frac{1}$ 保留原文。",
      ].join("\n"),
      progressPercent: 0,
    });
  }, { date: iso(0) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  const preview = page.locator("#worklogEditor .markdown-preview");
  await expect(preview.locator(".math-inline math")).toHaveCount(2, { timeout: 20_000 });
  await expect(preview.locator(".math-block math")).toHaveCount(1);
  const compiled = await page.evaluate(() => {
    const root = document.querySelector("#worklogEditor .markdown-preview");
    const text = (selector) => (root.querySelector(selector)?.textContent ?? "").replace(/\s+/g, "");
    return {
      inline: text(".math-inline"),
      block: text(".math-block"),
      sup: root.querySelectorAll("msup").length,
      frac: root.querySelectorAll("mfrac").length,
      mathInCode: root.querySelectorAll("pre math, code math").length,
      text: (root.textContent ?? "").replace(/\s+/g, ""),
      errorText: (root.querySelector(".math-error")?.textContent ?? "").replace(/\s+/g, ""),
      displayAttr: root.querySelector(".math-block math")?.getAttribute("display") ?? null,
    };
  });
  // 行内 / 块级都编译成真正的 MathML（不是贴图，也不是原始 TeX 文本）。
  expect(compiled.inline).toContain("6.9×10−16");
  expect(compiled.block).toContain("∫");
  expect(compiled.sup).toBeGreaterThanOrEqual(2);
  expect(compiled.frac).toBeGreaterThanOrEqual(1);
  expect(compiled.displayAttr).toBe("block");
  // 代码块与行内代码里的 $...$ 原样保留，金额不会被当成公式。
  expect(compiled.mathInCode).toBe(0);
  expect(compiled.text).toContain("$x^2$");
  expect(compiled.text).toContain("$5");
  expect(compiled.text).toContain("$10");
  // 写错的公式保留原文并标红，不会让整段渲染失败。
  expect(compiled.errorText).toContain("$\\frac{1}$");

  // 导出 PDF 的打印文档里同样是 MathML（原生打印即可显示公式）。
  await page.locator("#exportWorklogPdf").click();
  await expect.poll(() => page.evaluate(() => {
    const frame = document.querySelector("iframe.pdf-export-frame");
    return frame?.contentDocument?.querySelectorAll("math").length ?? 0;
  })).toBeGreaterThanOrEqual(3);
  const printed = await page.evaluate(() => {
    const doc = document.querySelector("iframe.pdf-export-frame").contentDocument;
    return {
      math: doc.querySelectorAll("article.rendered-markdown math").length,
      block: doc.querySelectorAll(".math-block").length,
      blockStyle: doc.querySelector(".math-block") ? getComputedStyle(doc.querySelector(".math-block")).textAlign : null,
    };
  });
  expect(printed.math).toBeGreaterThanOrEqual(3);
  expect(printed.block).toBe(1);
  expect(printed.blockStyle).toBe("center");
});

test("mermaid flowchart blocks compile to inline SVG with theme-aware palette (TEST-V10-036)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  // 打印文档在无头环境里会被立即回收，先 stub window.print（同 TEST-V08-027）。
  await page.addInitScript(() => {
    window.print = () => { window.__printCalled = (window.__printCalled ?? 0) + 1; };
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.evaluate(async ({ date }) => {
    await globalThis.__workspaceBackendForTests.saveWorkLog({
      taskId: "task-1",
      workDate: date,
      contentMarkdown: [
        "下图是整条链路的信号流：",
        "",
        "```mermaid",
        "flowchart TB",
        '    subgraph F1["一楼"]',
        '        LU["Lu⁺ 848 nm 激光"]',
        "    end",
        '    subgraph B1["负一楼"]',
        '        MIX(["光学混频 / 拍频"])',
        '        FB["f_b"]',
        '        COMB["光梳"]',
        '        HM["氢钟"]',
        '        MM["测量模块<br/>(电子学混频测量)"]',
        "    end",
        '    FIB(["单模光纤 / 光纤"])',
        '    LU -->|"848 nm 光"| FIB',
        "    FIB --> MIX",
        '    COMB -->|"848 nm 梳齿"| MIX',
        '    HM -->|"f_H = 10 MHz"| MM',
        '    MM -.->|"驯服"| COMB',
        "```",
        "",
        "语法错误的图保留源码：",
        "",
        "```mermaid",
        "flowchart TB",
        "  A[未闭合",
        "```",
      ].join("\n"),
      progressPercent: 0,
    });
  }, { date: iso(0) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  const preview = page.locator("#worklogEditor .markdown-preview");
  await expect(preview.locator(".mermaid-diagram svg")).toHaveCount(1, { timeout: 30_000 });
  const diagram = await page.evaluate(() => {
    const root = document.querySelector("#worklogEditor .markdown-preview");
    const svg = root.querySelector(".mermaid-diagram svg");
    const text = (root.querySelector(".mermaid-diagram")?.textContent ?? "").replace(/\s+/g, " ");
    return {
      text,
      foreignObjects: root.querySelectorAll(".mermaid-diagram foreignObject").length,
      svgStyle: svg?.querySelector("style")?.textContent ?? "",
      svgBox: svg ? { width: Math.round(svg.getBoundingClientRect().width), height: Math.round(svg.getBoundingClientRect().height) } : null,
      remainingSource: root.querySelectorAll("pre code.language-mermaid").length,
      errorNote: (root.querySelector(".mermaid-error")?.textContent ?? "").replace(/\s+/g, " "),
      viewBox: svg?.getAttribute("viewBox") ?? null,
    };
  });
  // 子图、节点、带标签连线都进了 SVG（htmlLabels 走 foreignObject）。
  expect(diagram.text).toContain("一楼");
  expect(diagram.text).toContain("负一楼");
  expect(diagram.text).toContain("测量模块");
  expect(diagram.text).toContain("光梳");
  expect(diagram.text).toContain("驯服");
  expect(diagram.text).toContain("f_H = 10 MHz");
  expect(diagram.foreignObjects).toBeGreaterThan(3);
  expect(diagram.viewBox).toMatch(/^[\d.]+ [\d.]+ [\d.]+ [\d.]+$/);
  expect(diagram.svgBox.width).toBeGreaterThan(120);
  // 浅色主题的调色板写进了 SVG 自带的 <style>。
  expect(diagram.svgStyle).toContain("#fdfcf4");
  // 语法错误的图保留源码并提示，不影响正确的图。
  expect(diagram.remainingSource).toBe(1);
  expect(diagram.errorNote).toContain("图表语法有误，已保留源码");

  // 切到深色主题：编辑器重绘编译稿，图表换成深色调色板。
  await setTheme(page, "dark");
  await expect.poll(() => page.evaluate(() => {
    const style = document.querySelector("#worklogEditor .markdown-preview .mermaid-diagram svg style")?.textContent ?? "";
    return /#242a2f|#2b3237|#202528/.test(style);
  }), { timeout: 30_000 }).toBe(true);
  await expect(preview.locator(".mermaid-diagram svg")).toHaveCount(1);

  // 导出 PDF：打印文档里带同一份 SVG，块级居中。
  await page.locator("#exportWorklogPdf").click();
  await expect.poll(() => page.evaluate(() => {
    const doc = document.querySelector("iframe.pdf-export-frame")?.contentDocument;
    return doc?.querySelectorAll("article.rendered-markdown .mermaid-diagram svg").length ?? 0;
  }), { timeout: 30_000 }).toBe(1);
  const printed = await page.evaluate(() => {
    const doc = document.querySelector("iframe.pdf-export-frame").contentDocument;
    const wrapper = doc.querySelector(".mermaid-diagram");
    return { align: wrapper ? getComputedStyle(wrapper).textAlign : null, hasSvg: Boolean(wrapper?.querySelector("svg")) };
  });
  expect(printed.hasSvg).toBe(true);
  expect(printed.align).toBe("center");
});

test("zoomed daily record panes stretch to the viewport and scroll long content (TEST-V08-028)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ date }) => {
    await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: date, contentMarkdown: `# 长记录\n\n${Array.from({ length: 80 }, (_, index) => `第 ${index + 1} 段：${"内容".repeat(20)}`).join("\n\n")}`, progressPercent: 0 });
  }, { date: iso(0) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#zoomDaily").click();
  await page.waitForTimeout(300);

  // 源码窗格撑满放大层并可滚动到底。
  const source = page.locator("#dailySection .markdown-source");
  const sourceGeometry = await source.evaluate((node) => ({ clientHeight: node.clientHeight, scrollHeight: node.scrollHeight }));
  expect(sourceGeometry.clientHeight).toBeGreaterThan(280);
  expect(sourceGeometry.scrollHeight).toBeGreaterThan(sourceGeometry.clientHeight);
  await source.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  expect(await source.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);

  // TEST-V10-034：编译稿常驻（无需再点预览开关），放大后同样撑满并可滚动到底。
  const preview = page.locator("#dailySection .markdown-preview");
  await expect(preview).toBeVisible();
  const previewGeometry = await preview.evaluate((node) => ({ clientHeight: node.clientHeight, scrollHeight: node.scrollHeight }));
  expect(previewGeometry.clientHeight).toBeGreaterThan(280);
  expect(previewGeometry.scrollHeight).toBeGreaterThan(previewGeometry.clientHeight);
  // 源码滚到底时编译稿跟随，反向滚动也能返回源码对应位置。
  await expect.poll(() => preview.evaluate((node) => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(2);
  await preview.evaluate((node) => { node.scrollTop = 0; });
  await expect.poll(() => source.evaluate((node) => node.scrollTop)).toBeLessThanOrEqual(2);
  await source.evaluate((node) => { node.scrollTop = (node.scrollHeight - node.clientHeight) * 0.4; });
  await expect.poll(() => preview.evaluate((node) => node.scrollTop)).toBeGreaterThan(20);
  const pairedPosition = await source.evaluate((node) => node.scrollTop);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await source.evaluate((node, expected) => Math.abs(node.scrollTop - expected), pairedPosition)).toBeLessThanOrEqual(2);
  await preview.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  expect(await preview.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await expect.poll(() => source.evaluate((node) => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(2);

  await page.keyboard.press("Escape");
  await expect(page.locator("#dailySection")).not.toHaveClass(/zoom-overlay/);
});

test("Esc closes layers step by step: lightbox first, then the section zoom (TEST-V08-029)", async ({ page }) => {
  const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const attachmentId = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const meta = await globalThis.__workspaceBackendForTests.putAttachment("task-1", new File([bytes], "层图.png", { type: "image/png" }));
    return meta.id;
  }, pngBase64);
  const today = await page.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  });
  await page.evaluate(async ({ date, id }) => {
    await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: date, contentMarkdown: `![层级图片](attachment:${id})`, progressPercent: 0 });
  }, { date: today, id: attachmentId });

  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#zoomDaily").click();
  await expect(page.locator("#dailySection")).toHaveClass(/zoom-overlay/);
  // TEST-V10-034：编译稿常驻，直接点图片开灯箱。
  await expect(page.locator("#dailySection .markdown-preview img")).toBeVisible();
  await page.locator("#dailySection .markdown-preview img").click();
  await expect(page.locator(".markdown-lightbox")).toBeVisible();

  // 第一次 Esc：只关图片放大遮罩，区块放大保持打开。
  await page.keyboard.press("Escape");
  await expect(page.locator(".markdown-lightbox")).toHaveCount(0);
  await expect(page.locator("#dailySection")).toHaveClass(/zoom-overlay/);
  // 第二次 Esc：关闭区块放大。
  await page.keyboard.press("Escape");
  await expect(page.locator("#dailySection")).not.toHaveClass(/zoom-overlay/);
});

test("section headings toggle collapse on the whole row and stick while scrolling (TEST-V08-030/035)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  // 030：点击表头非交互区域（标题文字）折叠/展开；点表头内的按钮不误触折叠（TEST-V10-033：用每日记录区块）。
  const heading = page.locator("#dailySection .workspace-section-heading");
  await heading.locator("h3").click();
  await expect(page.locator("#collapseDaily")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#worklogEditor")).toBeHidden();
  await heading.locator("h3").click();
  await expect(page.locator("#collapseDaily")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#worklogEditor")).toBeVisible();
  await page.locator("#zoomDaily").click();
  await expect(page.locator("#collapseDaily")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#dailySection")).toHaveClass(/zoom-overlay/);
  await page.keyboard.press("Escape");

  // 035（TEST-V10-034 重写）：面板不再整页滚动，改为记录列表自身内滚；列表滚到底时区块标题栏始终贴面板顶部。
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ dates }) => {
    for (let index = 0; index < dates.length; index += 1) {
      await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: dates[index], contentMarkdown: `# 记录${index}\n\n${"内容".repeat(40)}`, progressPercent: 0 });
    }
  }, { dates: Array.from({ length: 20 }, (_, index) => iso(-index)) });
  await page.locator("#detailClose").click();
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogHistory .worklog-history-item")).toHaveCount(20, { timeout: 20_000 });
  const panel = page.locator("#worklogPanel");
  const before = await page.evaluate(() => {
    const panel = document.querySelector("#worklogPanel");
    const list = document.querySelector("#worklogHistory");
    const heading = document.querySelector("#worklogHistorySection .workspace-section-heading");
    return {
      panelScrollable: panel.scrollHeight - panel.clientHeight,
      listScrollable: list.scrollHeight - list.clientHeight,
      headingOffset: Math.round(heading.getBoundingClientRect().top - panel.getBoundingClientRect().top),
    };
  });
  expect(before.panelScrollable).toBe(0);
  expect(before.listScrollable).toBeGreaterThan(0);
  expect(before.headingOffset).toBeLessThanOrEqual(12);
  await page.locator("#worklogHistory").evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await page.waitForTimeout(200);
  const sticky = await page.evaluate(() => {
    const panel = document.querySelector("#worklogPanel");
    const list = document.querySelector("#worklogHistory");
    const heading = document.querySelector("#worklogHistorySection .workspace-section-heading");
    return {
      panelTop: panel.getBoundingClientRect().top,
      headingOffset: Math.round(heading.getBoundingClientRect().top - panel.getBoundingClientRect().top),
      listScrollTop: list.scrollTop,
    };
  });
  expect(sticky.listScrollTop).toBeGreaterThan(0);
  expect(sticky.headingOffset).toBe(before.headingOffset);
  await expect(panel).toBeVisible();
});

test("default due date offers extended options and pre-fills the inline form (TEST-V08-031)", async ({ page }) => {
  await openSettingsDrawer(page);
  await page.locator("details.defaults-section summary").click();
  await page.locator("#defaultDueDate").selectOption("in_3_days");
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.locator(".root-create-actions .create-task-action").click();
  await expect(page.locator('form.inline-create[data-inline-kind="task"] input[name="dueDate"]')).toHaveValue(iso(3));
  await page.keyboard.press("Escape");
  await page.locator("#defaultDueDate").selectOption("this_friday");
  const expectedFriday = await page.evaluate(() => {
    const now = new Date();
    const base = new Date(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T00:00:00`);
    const diff = (5 - base.getDay() + 7) % 7;
    const target = new Date(base);
    target.setDate(target.getDate() + diff);
    return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}-${String(target.getDate()).padStart(2, "0")}`;
  });
  await page.locator(".root-create-actions .create-task-action").click();
  await expect(page.locator('form.inline-create[data-inline-kind="task"] input[name="dueDate"]')).toHaveValue(expectedFriday);
  await page.keyboard.press("Escape");
});

test("video attachments preview inline and embed into rendered markdown (TEST-V08-032)", async ({ page }) => {
  const videoId = await page.evaluate(async () => {
    const bytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00, 0x00, 0x00]);
    const meta = await globalThis.__workspaceBackendForTests.putAttachment("task-1", new File([bytes], "演示视频.mp4", { type: "video/mp4" }));
    return meta.id;
  });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await expect(page.locator(".attachment-row").filter({ hasText: "演示视频.mp4" })).toBeVisible();
  await page.locator(".attachment-row").filter({ hasText: "演示视频.mp4" }).getByRole("button", { name: "预览附件" }).click();
  const previewVideo = page.locator("#attachmentPreview video");
  await expect(previewVideo).toBeVisible();
  await expect(previewVideo).toHaveAttribute("src", /^blob:/);

  // md 引用渲染为内嵌播放器。
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#worklogEditor textarea").first().fill(`# 今日视频\n\n[演示视频](attachment:${videoId})`);
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
  // TEST-V10-034：编译稿常驻，直接渲染内嵌播放器。
  await expect(page.locator("#dailySection .markdown-preview video.attachment-video")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#dailySection .markdown-preview video.attachment-video")).toHaveAttribute("src", /^blob:/);
});

test("record zoom button lives in the record heading and panes fill the overlay (TEST-V08-033/034)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  // 033（TEST-V10-034 重写）：放大按钮现在在「当前记录」标题头里（编辑器两块常驻，工具栏只剩「收起/展开编译稿」）。
  const order = await page.evaluate(() => {
    const zoom = document.querySelector("#zoomDaily");
    const heading = document.querySelector(".record-heading");
    return {
      zoomInHeading: heading?.contains(zoom) ?? false,
      zoomInWorklogEditor: Boolean(zoom.closest("#worklogEditor")),
      toggleInEditor: Boolean(document.querySelector("#worklogEditor .markdown-preview-toggle")),
    };
  });
  expect(order.zoomInHeading).toBe(true);
  expect(order.zoomInWorklogEditor).toBe(false);
  expect(order.toggleInEditor).toBe(true);

  // 034：放大后源码区铺展（覆盖用户手动设置的内联高度）且禁用手动 resize；编译稿同样撑开。
  await page.evaluate(() => {
    const source = document.querySelector("#dailySection .markdown-source");
    source.style.height = "300px";
  });
  await page.locator("#zoomDaily").click();
  await page.waitForTimeout(250);
  const geometry = await page.evaluate(() => {
    const source = document.querySelector("#dailySection .markdown-source");
    const preview = document.querySelector("#dailySection .markdown-preview");
    const style = getComputedStyle(source);
    return { clientHeight: source.clientHeight, previewHeight: preview.clientHeight, resize: style.resize };
  });
  expect(geometry.clientHeight).toBeGreaterThan(250);
  expect(geometry.previewHeight).toBeGreaterThan(250);
  expect(geometry.resize).toBe("none");
  await page.keyboard.press("Escape");
  await expect(page.locator("#dailySection")).not.toHaveClass(/zoom-overlay/);
});

test("collapse buttons switch to an expand chevron when collapsed (TEST-V08-036)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  // TEST-V10-033/034：两个区块分别是「当前记录」与记录列表，验证折叠按钮的图标切换。
  const collapse = page.locator("#collapseDaily");
  await expect(collapse).toHaveAttribute("aria-label", "折叠当前记录");
  await collapse.click();
  await expect(collapse).toHaveAttribute("aria-pressed", "true");
  await expect(collapse).toHaveAttribute("aria-label", "展开当前记录");
  await expect(collapse.locator("[data-collapse-glyph='expand']")).toHaveCount(1);
  await expect(page.locator("#worklogEditor")).toBeHidden();
  await collapse.click();
  await expect(collapse).toHaveAttribute("aria-pressed", "false");
  await expect(collapse).toHaveAttribute("aria-label", "折叠当前记录");
  await expect(collapse.locator("[data-collapse-glyph='collapse']")).toHaveCount(1);
  await expect(page.locator("#worklogEditor")).toBeVisible();
});

test("history collapses, three collapse buttons align left, zoom TOC never slides under the heading (TEST-V08-039/040/041)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ dates }) => {
    for (let index = 0; index < dates.length; index += 1) {
      await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: dates[index], contentMarkdown: `# 记录${index}\n\n${"内容".repeat(80)}`, progressPercent: 10 * index });
    }
  }, { dates: Array.from({ length: 20 }, (_, index) => iso(-index)) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  // 040：每个折叠按钮都是各自标题头的第一个元素，且贴着自己标题头左边缘（TEST-V10-034：两块分处左右两栏，x 不再相同）。
  const alignment = await page.evaluate(() => {
    return ["collapseDaily", "collapseHistory"].map((id) => {
      const button = document.querySelector(`#${id}`);
      const heading = button.closest(".workspace-section-heading");
      const style = getComputedStyle(heading);
      const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
      const buttonRect = button.getBoundingClientRect();
      const headingRect = heading.getBoundingClientRect();
      return { id, first: heading.firstElementChild === button, offset: Math.round(buttonRect.left - headingRect.left - paddingLeft) };
    });
  });
  for (const entry of alignment) {
    expect(entry.first).toBe(true);
    expect(entry.offset).toBeLessThanOrEqual(1);
  }

  // 039：记录列表总折叠开关，折叠后目录、撤销条与列表全部隐藏。
  const collapseHistory = page.locator("#collapseHistory");
  const historySection = page.locator("#worklogHistorySection");
  await expect(collapseHistory).toHaveAttribute("aria-label", "折叠记录列表");
  await expect(page.locator("#worklogHistory .worklog-history-item")).toHaveCount(20, { timeout: 20_000 });
  await collapseHistory.click();
  await expect(collapseHistory).toHaveAttribute("aria-pressed", "true");
  await expect(collapseHistory).toHaveAttribute("aria-label", "展开记录列表");
  await expect(collapseHistory.locator("[data-collapse-glyph='expand']")).toHaveCount(1);
  await expect(historySection).toHaveClass(/section-collapsed/);
  await expect(page.locator("#worklogHistory")).toBeHidden();
  await expect(page.locator("#historyZoomToc")).toBeHidden();
  await collapseHistory.click();
  await expect(collapseHistory).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#worklogHistory")).toBeVisible();

  // 折叠态下放大 → 自动展开，且按钮图标、title、aria 状态一致。
  await collapseHistory.click();
  await page.locator("#zoomHistory").click();
  await expect(historySection).toHaveClass(/zoom-overlay/);
  await expect(historySection).not.toHaveClass(/section-collapsed/);
  await expect(collapseHistory).toHaveAttribute("aria-pressed", "false");
  await expect(collapseHistory).toHaveAttribute("title", "折叠记录列表");
  await expect(collapseHistory.locator("svg.lucide-chevron-down")).toHaveCount(1);
  await expect(page.locator("#worklogHistory")).toBeVisible();

  // 放大视图内折叠再展开：仅标题头保留，内容随展开恢复。
  await collapseHistory.click();
  await expect(page.locator("#worklogHistory")).toBeHidden();
  await expect(page.locator("#historyZoomToc")).toBeHidden();
  await collapseHistory.click();
  await expect(page.locator("#worklogHistory")).toBeVisible();
  await expect(page.locator("#historyZoomToc")).toBeVisible();

  // 041：列表滚动时，左侧日期目录始终在标题头下方、不被遮挡。
  await page.waitForTimeout(300);
  const tocInfo = await page.evaluate(() => {
    const section = document.querySelector("#worklogHistorySection");
    const heading = section.querySelector(".workspace-section-heading");
    const toc = section.querySelector(".history-zoom-toc");
    const list = section.querySelector(".worklog-history");
    list.scrollTop = list.scrollHeight;
    const headingRect = heading.getBoundingClientRect();
    const tocRect = toc.getBoundingClientRect();
    return {
      listScrollTop: list.scrollTop,
      overlap: tocRect.top < headingRect.bottom,
      tocBelowViewport: tocRect.bottom > window.innerHeight + 1,
      headingBottom: Math.round(headingRect.bottom),
      tocTop: Math.round(tocRect.top),
    };
  });
  expect(tocInfo.listScrollTop).toBeGreaterThan(0);
  expect(tocInfo.overlap).toBe(false);
  expect(tocInfo.tocBelowViewport).toBe(false);
  await page.keyboard.press("Escape");
  await expect(historySection).not.toHaveClass(/zoom-overlay/);
});

test("daily heading stays on one line and zoom history collapse leaves no inflated gaps (TEST-V08-042/043)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ dates }) => {
    for (let index = 0; index < dates.length; index += 1) {
      await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: dates[index], contentMarkdown: `# 记录${index}\n\n${"内容".repeat(200)}`, progressPercent: 10 * index });
    }
  }, { dates: [iso(0), iso(-1), iso(-2), iso(-3), iso(-4), iso(-5), iso(-6), iso(-7)] });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });

  // 042（TEST-V10-034/040 重写）：展开态记录头高度稳定（切换选中记录不跳动）；
  // 折叠后只留一行（进度/导出/放大隐藏），高度明显变小。
  const headingHeight = async () => page.locator(".record-heading").evaluate((node) => Math.round(node.getBoundingClientRect().height));
  const baseline = await headingHeight();
  const items = page.locator("#worklogHistory .worklog-history-item");
  await items.first().locator(".history-date").click();
  await page.waitForTimeout(300);
  expect(await headingHeight()).toBe(baseline);
  await items.nth(1).locator(".history-date").click();
  await page.waitForTimeout(300);
  expect(await headingHeight()).toBe(baseline);
  await page.locator("#collapseDaily").click();
  await page.waitForTimeout(320);
  const collapsedHeading = await headingHeight();
  expect(collapsedHeading).toBeLessThan(baseline - 20);
  await page.locator("#collapseDaily").click();
  await page.waitForTimeout(320);
  expect(await headingHeight()).toBe(baseline);

  // 043（TEST-V10-034 重写）：放大记录列表后，记录行保持紧凑卡片、条目之间只有便利贴间距，无拉伸大间隙。
  await page.locator("#zoomHistory").click();
  await page.waitForTimeout(300);
  const geometry = await page.evaluate(() => {
    const rects = [...document.querySelectorAll("#worklogHistory .worklog-history-item")].map((item) => {
      const rect = item.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: rect.height, active: item.classList.contains("active") };
    });
    const gaps = rects.slice(1).map((rect, index) => rect.top - rects[index].bottom);
    return { rects, gaps };
  });
  for (const rect of geometry.rects) {
    expect(rect.height).toBeLessThanOrEqual(rect.active ? 140 : 90);
  }
  for (const gap of geometry.gaps) {
    expect(gap).toBeLessThanOrEqual(12);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#worklogHistorySection")).not.toHaveClass(/zoom-overlay/);
});

test("markdown document surfaces stay distinct in every theme (TEST-V08-044)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ today }) => {
    await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: today, contentMarkdown: "# 今天\n\n内容", progressPercent: 20 });
  }, { today: iso(0) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  // TEST-V10-034：编译稿常驻（不再有展开态的历史内容块）。
  await expect(page.locator("#worklogEditor .markdown-preview")).toBeVisible();

  const readColors = () => page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const bgOf = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
    return {
      bg: root.getPropertyValue("--bg").trim(),
      surface: root.getPropertyValue("--surface").trim(),
      doc: root.getPropertyValue("--doc-surface").trim(),
      editor: bgOf(".markdown-editor"),
      source: bgOf("#worklogEditor .markdown-source"),
      preview: bgOf("#worklogEditor .markdown-shell"),
      row: bgOf("#worklogHistory .worklog-history-item"),
    };
  });
  // 浅色主题：文档表面为暖纸白，与整体背景和面板表面都不同；源码窗格用略深的控件表面，记录行是纯白便利贴。
  await setTheme(page, "light");
  const light = await readColors();
  expect(light.doc).toBe("#fdfcf4");
  expect(light.editor).toBe("rgb(253, 252, 244)");
  expect(light.preview).toBe("rgb(253, 252, 244)");
  expect(light.source).toBe("rgb(245, 247, 248)");
  expect(light.row).toBe("rgb(255, 255, 255)");
  expect(light.doc).not.toBe(light.bg);
  expect(light.doc).not.toBe(light.surface);
  expect(light.row).not.toBe(light.editor);
  expect(light.source).not.toBe(light.editor);
  // 深色主题：文档表面为提亮的冷灰，同样与背景/面板区分；源码窗格更深、记录行是嵌套色。
  await setTheme(page, "dark");
  const dark = await readColors();
  expect(dark.doc).toBe("#242a2f");
  expect(dark.editor).toBe("rgb(36, 42, 47)");
  expect(dark.preview).toBe("rgb(36, 42, 47)");
  expect(dark.source).toBe("rgb(32, 37, 40)");
  expect(dark.row).toBe("rgb(27, 32, 36)");
  expect(dark.doc).not.toBe(dark.bg);
  expect(dark.doc).not.toBe(dark.surface);
  expect(dark.row).not.toBe(dark.editor);
  expect(dark.source).not.toBe(dark.editor);
});

test("zoom history TOC highlight follows the visible record while scrolling and clicking (TEST-V08-045)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ dates }) => {
    for (let index = 0; index < dates.length; index += 1) {
      await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: dates[index], contentMarkdown: `# 记录${index}\n\n${"内容".repeat(200)}`, progressPercent: 10 * index });
    }
  }, { dates: Array.from({ length: 20 }, (_, index) => iso(-index)) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await expect(page.locator("#worklogHistory .worklog-history-item")).toHaveCount(20, { timeout: 20_000 });
  await page.locator("#zoomHistory").click();
  await page.waitForTimeout(350);
  const toc = page.locator("#historyZoomToc .history-zoom-toc-entry");
  await expect(toc).toHaveCount(20);
  // 打开放大视图时，高亮当前视口顶部的记录（第一条）。
  await expect(toc.first()).toHaveClass(/active/);
  await expect(toc.nth(1)).not.toHaveClass(/active/);
  // 手动翻页到第 5 条记录：目录高亮同步跟随。
  await page.evaluate(() => {
    const items = [...document.querySelectorAll("#worklogHistory .worklog-history-item")];
    items[4].scrollIntoView({ block: "start" });
  });
  await page.waitForTimeout(450);
  await expect(toc.nth(4)).toHaveClass(/active/);
  await expect(toc.first()).not.toHaveClass(/active/);
  // 点击目录条目：高亮即时切换，丝滑滚动结束后保持在目标条目。
  await toc.nth(2).click();
  await expect(toc.nth(2)).toHaveClass(/active/);
  await page.waitForTimeout(900);
  await expect(toc.nth(2)).toHaveClass(/active/);
  await expect(toc.nth(4)).not.toHaveClass(/active/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#worklogHistorySection")).not.toHaveClass(/zoom-overlay/);
});

test("worklog sections render as sticky notes with nested history records (TEST-V08-046)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ dates }) => {
    for (let index = 0; index < dates.length; index += 1) {
      await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: dates[index], contentMarkdown: `# 记录${index}\n\n${"内容".repeat(60)}`, progressPercent: 10 * index });
    }
  }, { dates: [iso(0), iso(-1), iso(-2)] });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await expect(page.locator("#worklogHistory .worklog-history-item")).toHaveCount(3, { timeout: 20_000 });

  const read = () => page.evaluate(() => {
    const bg = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
    const radius = (selector) => getComputedStyle(document.querySelector(selector)).borderRadius;
    return {
      // TEST-V10-033：长期描述区块已下线，父便利贴表面改由每日记录与历史记录两个区块体现。
      daily: { bg: bg("#dailySection"), radius: radius("#dailySection") },
      history: { bg: bg("#worklogHistorySection"), radius: radius("#worklogHistorySection") },
      item: { bg: bg("#worklogHistory .worklog-history-item"), radius: radius("#worklogHistory .worklog-history-item") },
      collapsedItemHeight: Math.round(document.querySelectorAll("#worklogHistory .worklog-history-item")[2].getBoundingClientRect().height),
    };
  });
  // 浅色：工作记录区块都是暖纸白父便利贴，历史条目是纯白子便利贴（嵌套层次分明）。
  await setTheme(page, "light");
  const light = await read();
  for (const section of [light.daily, light.history]) {
    expect(section.bg).toBe("rgb(253, 252, 244)");
    expect(section.radius).toBe("10px");
  }
  expect(light.item.bg).toBe("rgb(255, 255, 255)");
  expect(light.item.radius).toBe("8px");
  expect(light.item.bg).not.toBe(light.history.bg);
  // 日期、摘要、版本状态三行保持紧凑，未选中行不含操作按钮。
  expect(light.collapsedItemHeight).toBeLessThanOrEqual(90);
  // 深色：父便利贴为提亮冷灰，子便利贴为更深的嵌套色。
  await setTheme(page, "dark");
  const dark = await read();
  for (const section of [dark.daily, dark.history]) {
    expect(section.bg).toBe("rgb(36, 42, 47)");
    expect(section.radius).toBe("10px");
  }
  expect(dark.item.bg).toBe("rgb(27, 32, 36)");
  expect(dark.item.bg).not.toBe(dark.history.bg);
  // 放大视图同样保持子便利贴表面。
  await page.locator("#zoomHistory").click();
  await page.waitForTimeout(300);
  const zoomItemBg = await page.evaluate(() => getComputedStyle(document.querySelector("#worklogHistory .worklog-history-item")).backgroundColor);
  expect(zoomItemBg).toBe("rgb(27, 32, 36)");
  await page.keyboard.press("Escape");
});

test("records list scrolls internally while the section heading stays put (TEST-V08-037 rewritten / TEST-V10-034)", async ({ page }) => {
  const iso = (offsetDays) => {
    const now = new Date();
    now.setDate(now.getDate() + offsetDays);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  await page.evaluate(async ({ dates }) => {
    for (let index = 0; index < dates.length; index += 1) {
      await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: dates[index], contentMarkdown: `# 记录${index}\n\n${"内容".repeat(80)}`, progressPercent: 10 * index });
    }
  }, { dates: Array.from({ length: 20 }, (_, index) => iso(-index)) });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogHistory .worklog-history-item")).toHaveCount(20, { timeout: 20_000 });

  // TEST-V10-034：日期表头不再吸顶（行不再就地展开），改由「列表内滚、标题栏固定」承担同样的定位作用。
  const result = await page.evaluate(() => {
    const panelNode = document.querySelector("#worklogPanel");
    const list = document.querySelector("#worklogHistorySection .worklog-history");
    const heading = document.querySelector("#worklogHistorySection .workspace-section-heading");
    const panelTop = panelNode.getBoundingClientRect().top;
    const beforeHeadingTop = heading.getBoundingClientRect().top;
    list.scrollTop = 400;
    return {
      panelScrollable: panelNode.scrollHeight - panelNode.clientHeight,
      listScrollable: list.scrollHeight - list.clientHeight,
      scrollTop: list.scrollTop,
      headingOffset: Math.round(heading.getBoundingClientRect().top - panelTop),
      beforeHeadingTop: Math.round(beforeHeadingTop - panelTop),
      expandedRows: document.querySelectorAll("#worklogHistory .worklog-history-item.expanded").length,
    };
  });
  expect(result.panelScrollable).toBe(0);
  expect(result.listScrollable).toBeGreaterThan(0);
  expect(result.scrollTop).toBeGreaterThan(0);
  expect(result.headingOffset).toBe(result.beforeHeadingTop);
  expect(result.expandedRows).toBe(0);

  // 放大视图里同样是列表自身滚动。
  await page.locator("#zoomHistory").click();
  await page.waitForTimeout(300);
  const zoomed = await page.evaluate(() => {
    const list = document.querySelector("#worklogHistorySection .worklog-history");
    list.scrollTop = 400;
    return { scrollTop: list.scrollTop };
  });
  expect(zoomed.scrollTop).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#worklogHistorySection")).not.toHaveClass(/zoom-overlay/);
});

test("recent worklogs mark the task and its folder with a ribbon and the window is configurable (TEST-V08-023)", async ({ page }) => {
  const row = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  const workHeading = page.locator('[data-drop-folder-id="folder-work"]');
  await expect(row).not.toHaveClass(/activity-recent/);

  // 通过界面写入今天的工作记录后，任务与所属文件夹出现丝带标记。
  await row.locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#worklogEditor textarea").first().fill("今天的进展记录。");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
  await expect(row).toHaveClass(/activity-recent/);
  await expect(workHeading).toHaveClass(/activity-recent/);

  // 关闭标记后丝带消失；恢复默认一周后重新出现。
  await openSettingsDrawer(page);
  await page.locator("details.defaults-section summary").click();
  await page.locator("#recentWorklogDays").selectOption("0");
  await expect(row).not.toHaveClass(/activity-recent/);
  await expect(workHeading).not.toHaveClass(/activity-recent/);
  await page.locator("#recentWorklogDays").selectOption("7");
  await expect(row).toHaveClass(/activity-recent/);
  await expect(workHeading).toHaveClass(/activity-recent/);
});

test("embedded data-uri images migrate into attachments (TEST-V08-014c)", async ({ page }) => {
  const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const date = await page.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  });
  await page.evaluate(async ({ workDate, base64 }) => {
    await globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate, contentMarkdown: `![内嵌截图](data:image/png;base64,${base64})`, progressPercent: 0 });
  }, { workDate: date, base64: pngBase64 });

  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await page.locator(".attachment-more summary").click();

  await page.locator("#migrateEmbeddedImages").click();
  await expect(page.locator("#toast")).toContainText("已迁移 1 张内嵌图片", { timeout: 20_000 });

  const result = await page.evaluate(async () => {
    const attachments = await globalThis.__workspaceBackendForTests.listAttachments("task-1");
    const record = (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1"))[0];
    return { attachments: attachments.map((meta) => ({ name: meta.name, kind: meta.kind })), content: record?.contentMarkdown ?? "" };
  });
  expect(result.attachments).toEqual([{ name: "内嵌截图.png", kind: "image" }]);
  expect(result.content).not.toContain("data:image");
  expect(result.content).toContain("attachment:");
});

test("IME composition is not persisted mid-pinyin and commits the final text (TEST-V08-017a)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  const editor = page.locator("#worklogEditor textarea");
  await editor.click();

  const cdp = await page.context().newCDPSession(page);
  // 输入拼音（合成中）：停顿超过自动保存窗口也不得把拼音存盘。
  await cdp.send("Input.imeSetComposition", { text: "nihao", selectionStart: 5, selectionEnd: 5 });
  await page.waitForTimeout(1000);
  expect(await editor.inputValue()).toBe("nihao");
  const midCompositionSaved = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1"))[0]?.contentMarkdown ?? "");
  expect(midCompositionSaved).toBe("");

  // 提交候选汉字：真实浏览器在提交后还会派发 input 与 compositionend。
  await cdp.send("Input.imeSetComposition", { text: "你好", selectionStart: 2, selectionEnd: 2 });
  await page.evaluate(() => {
    const textarea = document.querySelector("#worklogEditor textarea");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "你好" }));
  });
  await expect(editor).toHaveValue("你好");
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1"))[0]?.contentMarkdown ?? ""), { timeout: 5_000 }).toBe("你好");

  // 连续数字输入保持完整。
  await editor.fill("");
  await page.keyboard.type("1");
  await page.keyboard.type("2");
  await expect(editor).toHaveValue("12");
});

test("worklog editor keeps source and compiled panes with a collapse toggle (TEST-V08-017b/034)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  const editor = page.locator("#worklogEditor textarea");
  const preview = page.locator("#worklogEditor .markdown-preview");
  await editor.fill("**加粗** 内容");
  // TEST-V10-034：两块窗格各有名字——源码块「记录源码」、编译稿块「编译稿」。
  await expect(page.locator("#worklogEditor .markdown-pane-label")).toHaveText("记录源码");
  await expect(page.locator("#worklogEditor .markdown-preview")).toHaveAttribute("aria-label", "编译稿");
  // 源码与编译稿两块常驻，默认都可见。
  await expect(editor).toBeVisible();
  await expect(preview).toBeVisible();
  await expect(preview.locator("strong")).toHaveText("加粗");
  await expect(editor).toHaveValue("**加粗** 内容");
  // 工具栏按钮的语义改为「收起/展开编译稿」（专注写源码）。
  const toggle = page.locator("#worklogEditor .markdown-preview-toggle");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveAttribute("title", "收起编译稿，只看记录源码");
  await toggle.click();
  await expect(preview).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toHaveAttribute("title", "展开编译稿");
  await toggle.click();
  await expect(preview).toBeVisible();
  await expect(preview.locator("strong")).toHaveText("加粗");
});

test("clicking a rendered image opens a zoom lightbox closable with Escape (TEST-V08-017c)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const file = new File([bytes], "photo.png", { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const target = document.querySelector("#worklogEditor .markdown-preview");
    const options = { bubbles: true, cancelable: true, dataTransfer: transfer };
    target.dispatchEvent(new DragEvent("dragenter", options));
    target.dispatchEvent(new DragEvent("dragover", options));
    target.dispatchEvent(new DragEvent("drop", options));
  }, pngBase64);
  await expect(page.locator("#worklogEditor textarea")).toHaveValue(/attachment:/, { timeout: 20_000 });
  // TEST-V10-034：编译稿常驻，图片直接可见可点。
  const renderedImage = page.locator("#worklogEditor .markdown-preview img");
  await expect(renderedImage).toBeVisible({ timeout: 20_000 });
  await renderedImage.click();
  const lightbox = page.locator(".markdown-lightbox");
  await expect(lightbox).toBeVisible();
  const lightboxImage = lightbox.locator("img.markdown-lightbox-image");
  await expect(lightboxImage).toHaveAttribute("src", /^blob:/);
  // TEST-V08-025：放大视图填满可用空间（小图也会放大到可读尺寸），而不是按原始像素显示。
  const imageBox = await lightboxImage.boundingBox();
  expect(imageBox.width).toBeGreaterThan(500);
  expect(imageBox.height).toBeGreaterThan(500);
  // 放大/缩小切换：图标与状态互斥，不再共用同一个放大图标。
  const zoomToggle = lightbox.locator(".markdown-lightbox-zoom");
  await expect(zoomToggle).toHaveText(/放大/);
  await expect(zoomToggle.locator("svg.lucide-zoom-in")).toHaveCount(1);
  await zoomToggle.click();
  await expect(lightbox.locator(".markdown-lightbox-stage")).toHaveClass(/zoomed/);
  await expect(zoomToggle).toHaveText(/缩小/);
  await expect(zoomToggle.locator("svg.lucide-zoom-out")).toHaveCount(1);
  await zoomToggle.click();
  await expect(lightbox.locator(".markdown-lightbox-stage")).not.toHaveClass(/zoomed/);
  await expect(zoomToggle).toHaveText(/放大/);
  // 关闭按钮关闭；再次打开后 Esc 关闭。
  await lightbox.locator(".markdown-lightbox-close").click();
  await expect(lightbox).toHaveCount(0);
  await renderedImage.click();
  await expect(page.locator(".markdown-lightbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".markdown-lightbox")).toHaveCount(0);
});

test("workspace panel resizes at 1280px desktop width (TEST-V08-017d)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  // 等面板滑入动画（190ms）结束再量分隔条，否则坐标落在中间帧上，拖拽会抓空。
  await page.waitForTimeout(350);
  const widthBefore = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--workspace-width").trim());
  const resizer = page.locator("#detailResizer");
  await expect(resizer).toBeVisible();
  // TEST-V10-012：分隔条必须贴在面板左缘且热区足够宽（此前绝对定位锚到视口左侧，面板边缘抓不到）。
  const panelBox = await page.locator("#taskDetail").boundingBox();
  const box = await resizer.boundingBox();
  expect(Math.abs(box.x - panelBox.x)).toBeLessThanOrEqual(2);
  expect(box.width).toBeGreaterThanOrEqual(12);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const widthAfter = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--workspace-width").trim());
  expect(widthAfter).not.toBe(widthBefore);
  // TEST-V10-013：下限从 560 放宽到 360（1280px 视口上限 788）。
  expect(Number.parseInt(widthAfter, 10)).toBeGreaterThanOrEqual(360);
  // 面板本身也要跟着变宽/变窄，而不只是 CSS 变量。
  const panelWidthAfter = (await page.locator("#taskDetail").boundingBox()).width;
  expect(Math.abs(panelWidthAfter - panelBox.width)).toBeGreaterThan(10);

  // TEST-V10-013：范围放大后可以拖到超过旧的 680px 上限。
  // TEST-V10-028：文件夹列常驻会占掉 236px，1280px 下的可用上限只有 624px，这里换到 1440px 验证。
  await page.setViewportSize({ width: 1440, height: 800 });
  // 等面板过渡结束再抓分隔条，否则坐标会落在动画中间帧上。
  await page.waitForTimeout(400);
  const wideBox = await resizer.boundingBox();
  await page.mouse.move(wideBox.x + wideBox.width / 2, wideBox.y + wideBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(wideBox.x + wideBox.width / 2 - 400, wideBox.y + wideBox.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const wideWidth = Number.parseInt(
    await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--workspace-width").trim()),
    10,
  );
  expect(wideWidth).toBeGreaterThan(680);

  // 大宽度必须能持久化：旧校验（560–680）会在重载时把它钳回 680，甚至让含该宽度的备份被判为无效。
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  await expect(page.locator("#taskDetail")).toHaveCSS("width", `${wideWidth}px`);

  // 双击分隔条恢复默认宽度。
  await resizer.dblclick();
  await expect(page.locator("#taskDetail")).toHaveCSS("width", "620px");
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("overview fields keep user whitespace through autosave and re-renders (TEST-V08-018)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  const notes = page.locator("#detailNotes");
  await notes.fill("第一行\n第二行 \n");
  await expect(page.locator("#overviewSaveStatus")).toHaveText("已保存到本地", { timeout: 5_000 });
  // 保存后触发界面重绘（窗口尺寸变化）：聚焦中的字段不被规范化值覆盖。
  await page.setViewportSize({ width: 1440, height: 880 });
  await expect(notes).toHaveValue("第一行\n第二行 \n");
  // 失焦后再重绘：保存值同样保留用户空白。
  await page.locator("#workspaceTitle").click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(notes).toHaveValue("第一行\n第二行 \n");
  const savedNotes = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((task) => task.id === "task-1")?.notes ?? "");
  expect(savedNotes).toBe("第一行\n第二行 \n");
});

test("Escape closes layers one at a time: help dialog then task workspace (TEST-V10-008/011)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();

  await page.keyboard.press("?");
  await expect(page.locator("#shortcutDialog")).toBeVisible();
  // 快捷键注册表生成 Markdown，再复用记录编译稿的渲染流程。
  await expect(page.locator("#shortcutList h2")).toHaveText(["常用操作", "列表与标签页", "记录编辑", "使用说明"]);
  await expect(page.locator("#shortcutList table")).toHaveCount(3);
  await expect(page.locator("#shortcutList li")).toHaveCount(4);
  const helpRows = await page.evaluate(() => [...document.querySelectorAll("#shortcutList tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent).join(" ")));
  expect(helpRows.some((row) => row.startsWith("? / Ctrl+?") && row.includes("快捷键帮助"))).toBe(true);
  expect(helpRows.some((row) => row.startsWith("/ / Ctrl+F") && row.includes("聚焦搜索框"))).toBe(true);
  expect(helpRows.some((row) => row.startsWith("Ctrl+Shift+Enter") && row.includes("全屏显示"))).toBe(true);
  expect(helpRows.some((row) => row.startsWith("Ctrl+N ") && row.includes("新建任务"))).toBe(true);
  expect(helpRows.some((row) => row.startsWith("Ctrl+B") && row.includes("加粗"))).toBe(true);
  expect(helpRows.some((row) => row.startsWith("Ctrl+S") && row.includes("立即保存当前记录"))).toBe(true);
  expect(helpRows.some((row) => row.startsWith("↑ / ↓"))).toBe(true);
  expect(helpRows.some((row) => row.startsWith("Home / End") && row.includes("已打开的任务标签") && row.includes("第一个 / 最后一个任务"))).toBe(true);
  expect(helpRows.some((row) => row.startsWith("Delete") && row.includes("关闭该标签") && row.includes("保留任务本身"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator("#shortcutDialog")).not.toBeVisible();
  // 第一下只关帮助弹窗，工作区仍然打开。
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.locator("#taskDetail.is-open")).not.toBeVisible();

  // 再按一次不应产生副作用。
  await page.keyboard.press("Escape");
  await expect(page.locator("#taskDetail.is-open")).not.toBeVisible();
});

test("buttons show their shortcut on hover and Ctrl variants work while editing (TEST-V10-039)", async ({ page }) => {
  await persistDefaultState(page);
  // 悬停提示带键位（aria-label 仍是纯动作名，选择器不受影响）。
  await expect(page.locator("#undoAction")).toHaveAttribute("title", "撤销（Ctrl+Z）");
  await expect(page.locator("#redoAction")).toHaveAttribute("title", "重做（Ctrl+Shift+Z）");
  await expect(page.locator("#undoAction")).toHaveAttribute("aria-label", "撤销");
  await expect(page.locator("#searchInput")).toHaveAttribute("title", "聚焦搜索框（/ 或 Ctrl+F）");
  await page.locator("#navToggle").click();
  await expect(page.locator("#shortcutHelp")).toHaveAttribute("title", "查看键盘快捷键（? 或 Ctrl+?）");
  await page.locator("#sidebarClose").click();

  // 非输入态：/ 聚焦搜索。
  await page.keyboard.press("/");
  await expect(page.locator("#searchInput")).toBeFocused();
  await page.keyboard.press("Escape");

  // 编辑器中的全屏快捷键保留焦点，Ctrl+F 则聚焦任务搜索。
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#worklogEditor .markdown-source").click();
  await page.keyboard.type("abc");
  await expect(page.locator("#detailFullscreen")).toHaveAttribute("title", "全屏显示任务工作区（Ctrl+Shift+Enter）");
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#appShell")).toHaveClass(/workspace-full/);
  await expect(page.locator("#detailFullscreen")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#detailFullscreen")).toHaveAttribute("title", "退出全屏（Ctrl+Shift+Enter）");
  // 焦点仍留在编辑器里，文本没被吞。
  await expect(page.locator("#worklogEditor .markdown-source")).toBeFocused();
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#appShell")).not.toHaveClass(/workspace-full/);
  await page.keyboard.press("Control+f");
  await expect(page.locator("#searchInput")).toBeFocused();
  await expect(page.locator("#appShell")).not.toHaveClass(/workspace-full/);
  await page.locator("#worklogEditor .markdown-source").focus();

  // 编辑器内 Ctrl+B / Ctrl+I：加粗、斜体包住选区（工具栏按钮的 hover 提示同样是这两个键）。
  await expect(page.locator('#worklogEditor .markdown-tool[aria-label="加粗（Ctrl+B）"]')).toBeVisible();
  await page.locator("#worklogEditor .markdown-source").press("Control+a");
  await page.keyboard.press("Control+b");
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("**abc**");
  await page.keyboard.press("Control+i");
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("***abc***");

  // 编辑器内 Ctrl+/：聚焦搜索（裸键 / 会作为正文输入）。
  await page.keyboard.press("Control+/");
  await expect(page.locator("#searchInput")).toBeFocused();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("***abc***");
});

test("zoom view document column resizes from either edge and stays centered (TEST-V10-017)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#zoomDaily").click();

  const right = page.locator("#zoomEdgeRight");
  await expect(right).toBeVisible();
  const readWidth = () => page.evaluate(() => Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--zoom-doc-width"), 10));
  const widthBefore = await readWidth();

  // 右边界向外拖 → 文档列变宽（左边界对称外移，保持居中）。
  const box = await right.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 220);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 160, box.y + 220, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const widthAfter = await readWidth();
  expect(widthAfter).toBeGreaterThan(widthBefore);

  // 居中：左右边界中心关于视口中心对称。
  const geometry = await page.evaluate(() => {
    const left = document.querySelector("#zoomEdgeLeft").getBoundingClientRect();
    const rightRect = document.querySelector("#zoomEdgeRight").getBoundingClientRect();
    return { leftCenter: left.x + left.width / 2, rightCenter: rightRect.x + rightRect.width / 2, viewport: window.innerWidth };
  });
  expect(Math.abs(geometry.leftCenter + geometry.rightCenter - geometry.viewport)).toBeLessThanOrEqual(2);

  // 双击边界复位默认宽度。
  await right.dblclick();
  await expect.poll(readWidth).toBe(1120);
});

test("markdown source/preview splitter drags in the zoom view and persists (TEST-V10-015)", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#newWorklog").click();
  await page.locator("#worklogEditor .markdown-source").fill("# 标题\n\n| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n| 1 | 2 | 3 |");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });

  // 放大当前记录：宽容器下源码与编译稿左右分栏（TEST-V10-034：两块常驻，无需再切预览）。
  await page.locator("#zoomDaily").click();
  const splitter = page.locator("#worklogEditor .markdown-splitter");
  await expect(splitter).toBeVisible();

  const sourceBefore = await page.locator("#worklogEditor .markdown-source").boundingBox();
  const box = await splitter.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 220, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const sourceAfter = await page.locator("#worklogEditor .markdown-source").boundingBox();
  expect(sourceAfter.width).toBeLessThan(sourceBefore.width - 80);

  const ratio = await page.evaluate(() =>
    getComputedStyle(document.querySelector("#worklogEditor .markdown-fallback")).getPropertyValue("--md-source-ratio").trim(),
  );
  expect(ratio).not.toBe("50.0%");

  // 比例持久化：刷新后重新打开编辑器仍是拖过的比例。
  // 偏好是异步写进 workspace.json 的，刷新前必须等到保存完成，否则会读回默认 50%（此前偶发失败）。
  await page.waitForFunction(() => document.documentElement.dataset.workspaceSaveState === "saved");
  const mirrored = await page.evaluate(() => JSON.parse(localStorage.getItem("task-workbench-preferences-v1") ?? "{}").markdownSplitRatio);
  expect(mirrored).toBeCloseTo(Number.parseFloat(ratio) / 100, 3);
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  const restored = await page.evaluate(() =>
    getComputedStyle(document.querySelector("#worklogEditor .markdown-fallback")).getPropertyValue("--md-source-ratio").trim(),
  );
  expect(restored).toBe(ratio);
});

test("attachments persist blobs, preview text, and insert image references into Markdown", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await page.locator("#attachmentFile").setInputFiles([
    { name: "进展.log", mimeType: "text/plain", buffer: Buffer.from("build ok\nall checks passed") },
    { name: "截图.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") },
  ]);
  await expect(page.locator(".attachment-row")).toHaveCount(2, { timeout: 20_000 });
  const textRow = page.locator(".attachment-row").filter({ hasText: "进展.log" });
  await textRow.getByRole("button", { name: "预览附件" }).click();
  await expect(page.locator("#attachmentPreview")).toContainText("all checks passed");
  const imageRow = page.locator(".attachment-row").filter({ hasText: "截图.png" });
  // TEST-V10-033：附件面板的「插入图片引用」写入当前记录（长期描述区块已下线）。
  await imageRow.getByRole("button", { name: "插入到当前记录" }).click();
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1")).some((log) => log.contentMarkdown.includes("attachment:")))).toBe(true);
  const blobCount = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length);
  expect(blobCount).toBe(2);

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#dataMenu summary").click();

  await page.locator("#exportData").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/task-workbench-\d{4}-\d{2}-\d{2}\.zip/);
  const downloadPath = await download.path();
  const archive = await JSZip.loadAsync(await readFile(downloadPath));
  const manifest = JSON.parse(await archive.file("manifest.json").async("text"));
  expect(manifest.schemaVersion).toBe(7);
  expect(manifest.workspaceId).toBeTruthy();
  expect(manifest.snapshotId).toBeTruthy();
  expect(manifest.contentSummary.attachments).toBe(2);
  expect(manifest.attachments).toHaveLength(2);
  for (const item of manifest.attachments) {
    expect(item.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(archive.file(item.path)).not.toBeNull();
  }

  // 前端已移除「重置为示例数据」入口；此处改由后端重置为示例工作区，再测导入恢复。
  // TEST-V09-015 起附件改为从磁盘扫描：只重写索引不会让附件消失，合并计划会判定为
  // 「无变化」而提前返回，导入恢复路径就覆盖不到。必须真正删除附件文件制造差异。
  await page.evaluate(async () => {
    await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(globalThis.__createDefaultStateForTests?.());
    const metas = await globalThis.__workspaceBackendForTests.listAttachments("task-1");
    for (const meta of metas) await globalThis.__workspaceBackendForTests.deleteAttachment(meta.id);
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  // 固定 Date，定时器仍正常运行：导入期间缓存不能靠四秒 TTL 自行过期来掩盖失效遗漏。
  await page.clock.setFixedTime(new Date());
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#overviewTab").click();
  await page.locator("#attachmentsTab").click();
  await expect(page.locator("#attachmentList .workspace-empty")).toHaveText("暂无附件");
  await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(0);
  await page.locator("#importFile").setInputFiles(downloadPath);
  await expect(page.locator("#importCenterDialog")).toBeVisible();
  await expect(page.locator("#importSourceMeta")).toContainText("v7");
  await expect(page.locator("#importItemList .import-item")).not.toHaveCount(0);
  const safetyDownloadPromise = page.waitForEvent("download");
  await page.locator("#importApplyMerge").click();
  const safetyDownload = await safetyDownloadPromise;
  expect(safetyDownload.suggestedFilename()).toMatch(/task-workbench-before-import-/);
  await expect(page.locator("#importResultDialog")).toBeVisible({ timeout: 20_000 });
  const reportDownloadPromise = page.waitForEvent("download");
  await page.locator("#importDownloadReport").click();
  expect((await reportDownloadPromise).suggestedFilename()).toMatch(/task-workbench-import-report-/);
  await page.locator("#importRollback").click();
  await expect(page.locator("#importResultDialog")).not.toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length), { timeout: 20_000 }).toBe(0);
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await expect(page.locator("#attachmentList .workspace-empty")).toHaveText("暂无附件");
  await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(0);

  await page.locator("#importFile").setInputFiles(downloadPath);
  await expect(page.locator("#importCenterDialog")).toBeVisible();
  const secondSafetyDownloadPromise = page.waitForEvent("download");
  await page.locator("#importApplyMerge").click();
  await secondSafetyDownloadPromise;
  await expect(page.locator("#importResultDialog")).toBeVisible({ timeout: 20_000 });
  await page.locator("#importResultDone").click();
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length), { timeout: 20_000, intervals: [100, 250, 500] }).toBe(2);
  await expect(page.getByRole("listitem", { name: new RegExp(primaryTask) })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible({ timeout: 20_000 });
  await page.locator("#attachmentsTab").evaluate((button) => button.click());
  await expect(page.locator(".attachment-row")).toHaveCount(2, { timeout: 20_000 });

  await expect.poll(() => page.evaluate(() => {
    const key = `task-workbench-view-v1:${encodeURIComponent(globalThis.__workspaceBackendForTests.workspaceId)}`;
    const view = JSON.parse(localStorage.getItem(key) ?? "null");
    return { taskId: view?.selectedTaskId, tab: view?.workspaceTab };
  })).toEqual({ taskId: "task-1", tab: "attachments" });
  await page.reload();
  // 先恢复包含两条附件的页面，再回滚，确保回滚同样清除已填充的附件缓存。
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(2);
  await page.locator("#dataMenu summary").click();

  await page.locator("#importHistory").click();
  await expect(page.locator("#importResultDialog")).toBeVisible();
  await expect(page.locator("#importResultText")).toContainText("恢复点保存在工作区目录中");
  await expect(page.locator("#importRollback")).toBeEnabled();
  await page.locator("#importRollback").click();
  await expect(page.locator("#confirmDialog")).toBeVisible();
  await page.locator("#confirmOk").click();
  await expect(page.locator("#importResultDialog")).not.toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listAttachments("task-1")).length), { timeout: 20_000 }).toBe(0);
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await expect(page.locator("#attachmentList .workspace-empty")).toHaveText("暂无附件");
  await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(0);
  await page.locator("#dataMenu summary").click();

  await page.locator("#importHistory").click();
  await expect(page.locator("#importResultText")).toContainText("已于");
  await expect(page.locator("#importRollback")).toBeDisabled();
  await page.locator("#importResultDone").click();
});

test("import preview focuses conflicts and updates impact for individual and batch decisions", async ({ page }) => {
  const exportPromise = page.waitForEvent("download");
  await page.locator("#dataMenu summary").click();

  await page.locator("#exportData").click();
  const exported = await exportPromise;
  const archive = await JSZip.loadAsync(await readFile(await exported.path()));
  const manifestFile = archive.file("manifest.json");
  expect(manifestFile).not.toBeNull();
  const manifest = JSON.parse(await manifestFile.async("text"));
  for (const [index, task] of manifest.appState.tasks.slice(0, 2).entries()) {
    task.title = `${task.title}（导入版本 ${index + 1}）`;
    task.updatedAt += 1;
  }
  archive.file("manifest.json", JSON.stringify(manifest, null, 2));
  const conflictBackup = await archive.generateAsync({ type: "nodebuffer" });

  await page.locator("#importFile").setInputFiles({ name: "双任务冲突.zip", mimeType: "application/zip", buffer: conflictBackup });
  const dialog = page.locator("#importCenterDialog");
  await expect(dialog).toBeVisible();
  await expect(page.locator('#importFilters [data-merge-filter="attention"]')).toHaveClass(/active/);
  await expect(page.locator("#importSourceMeta")).toContainText("导出于");
  await expect(page.locator("#importSourceMeta")).toContainText("来源");
  await expect(page.locator("#importVisibleCount")).toContainText("显示 2 /");
  await expect(page.locator("#importItemList .import-item:visible")).toHaveCount(2);

  const firstDifference = page.locator("#importItemList .import-item:visible .import-diff").first();
  await firstDifference.locator("summary").click();
  await expect(firstDifference).toContainText("当前：");
  await expect(firstDifference).toContainText("导入：");
  const impactValue = (label) => page.locator("#importSummary .import-stat", { hasText: label }).locator("strong");
  await expect(impactValue("将更新")).toHaveText("0");
  await expect(impactValue("跳过")).toHaveText("2");

  await page.locator("#importItemList .import-item:visible .import-decision").first().selectOption("use-imported");
  await expect(impactValue("将更新")).toHaveText("1");
  await expect(impactValue("跳过")).toHaveText("1");
  await page.locator("#importBatchGroup").selectOption("task:conflict");
  await page.locator("#importBatchDecision").selectOption("use-imported");
  await page.locator("#importBatchApply").click();
  await expect(impactValue("将更新")).toHaveText("2");
  await expect(impactValue("跳过")).toHaveText("0");
  await page.locator("#importCenterCancel").click();
  await expect(dialog).not.toBeVisible();
});

test("import content verification mismatch automatically restores the previous workspace", async ({ page }) => {
  const originalTitle = await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks[0].title);
  const exportPromise = page.waitForEvent("download");
  await page.locator("#dataMenu summary").click();

  await page.locator("#exportData").click();
  const exported = await exportPromise;
  const archive = await JSZip.loadAsync(await readFile(await exported.path()));
  const manifestFile = archive.file("manifest.json");
  const manifest = JSON.parse(await manifestFile.async("text"));
  manifest.appState.tasks[0].title = "写后校验故障注入版本";
  manifest.appState.tasks[0].updatedAt += 1;
  archive.file("manifest.json", JSON.stringify(manifest, null, 2));
  const backup = await archive.generateAsync({ type: "nodebuffer" });
  await page.locator("#importFile").setInputFiles({ name: "校验故障.zip", mimeType: "application/zip", buffer: backup });
  await expect(page.locator("#importCenterDialog")).toBeVisible();
  await page.locator('#importItemList .import-item[data-merge-status="conflict"] .import-decision').first().selectOption("use-imported");

  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const importSnapshot = backend.importSnapshot.bind(backend);
    const exportSnapshot = backend.exportSnapshot.bind(backend);
    let importCount = 0;
    let firstImportCompleted = false;
    let injected = false;
    backend.importSnapshot = async (snapshot) => {
      importCount += 1;
      await importSnapshot(snapshot);
      if (importCount === 1) firstImportCompleted = true;
    };
    backend.exportSnapshot = async () => {
      const snapshot = await exportSnapshot();
      if (firstImportCompleted && !injected) {
        injected = true;
        return { ...snapshot, state: { ...snapshot.state, tasks: snapshot.state.tasks.map((task, index) => index === 0 ? { ...task, title: "被截断的错误内容" } : task) } };
      }
      return snapshot;
    };
  });
  const safetyDownload = page.waitForEvent("download");
  await page.locator("#importApplyMerge").click();
  await safetyDownload;
  await expect(page.locator("#importProgressDialog")).not.toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#toast")).toContainText("导入失败，已自动回滚", { timeout: 20_000 });
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks[0].title), { timeout: 20_000 }).toBe(originalTitle);
});

test("backup with a worklog passes write verification and merges the record (TEST-V08-013)", async ({ page }) => {
  // 导出当前工作区作为种子：appState 与当前一致，且不含工作记录。
  const exportPromise = page.waitForEvent("download");
  await page.locator("#dataMenu summary").click();

  await page.locator("#exportData").click();
  const exported = await exportPromise;
  const archive = await JSZip.loadAsync(await readFile(await exported.path()));
  const manifest = JSON.parse(await archive.file("manifest.json").async("text"));
  expect(manifest.contentSummary.workLogs).toBe(0);

  // 注入一条不含 conflictOrigin 键的工作记录。JSON 序列化会丢弃 undefined 值，
  // 所以未发生导入冲突的正常记录不会写入该键——这正是修复前写后校验把
  // “键存在但值为 undefined”与“键不存在”误判为内容不同、导致含工作记录的
  // 导入全部自动回滚的回归种子。
  const worklog = {
    id: "task-1::2026-08-12",
    taskId: "task-1",
    workDate: "2026-08-12",
    progressPercent: 100,
    createdAt: 1786472141892,
    updatedAt: 1786472246085,
    chainId: "task-1::2026-08-12",
    parentId: null,
    fixed: true,
    autoFixedAt: 1786472246085,
    deletedAt: null,
    attachmentRefs: {},
  };
  const worklogPath = `worklogs/${encodeURIComponent(worklog.taskId)}/${encodeURIComponent(worklog.id)}.md`;
  const contentMarkdown = "K+K 相位测量回归验证";
  const { createHash } = await import("node:crypto");
  // v7 验证完整记录（正文及版本字段）；ZIP 路径不属于记录内容。
  const revisionPayload = Object.fromEntries(Object.entries({ ...worklog, contentMarkdown }).sort(([a], [b]) => a.localeCompare(b)));
  manifest.entityRevisions[`worklog:${worklog.id}`] = {
    revisionId: "fixture-worklog-v08-013",
    parentRevisionId: null,
    createdAt: worklog.createdAt,
    updatedAt: worklog.updatedAt,
    contentHash: createHash("sha256").update(JSON.stringify(revisionPayload)).digest("hex"),
  };
  manifest.workLogs = [{ ...worklog, path: worklogPath }];
  manifest.contentSummary.workLogs = 1;
  archive.file("manifest.json", JSON.stringify(manifest, null, 2));
  archive.file(worklogPath, contentMarkdown);
  const backup = await archive.generateAsync({ type: "nodebuffer" });

  await page.locator("#importFile").setInputFiles({ name: "含工作记录备份.zip", mimeType: "application/zip", buffer: backup });
  await expect(page.locator("#importCenterDialog")).toBeVisible();
  const worklogItem = page.locator('#importItemList .import-item[data-merge-type="worklog"]');
  await expect(worklogItem).toHaveCount(1);
  await expect(worklogItem).toContainText("2026-08-12 工作记录");

  const safetyDownload = page.waitForEvent("download");
  await page.locator("#importApplyMerge").click();
  await safetyDownload;
  await expect(page.locator("#importProgressDialog")).not.toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#importResultDialog")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#importResultText")).toContainText("通过写入校验");
  await page.locator("#importResultDone").click();

  // 合并写入的工作记录通过写后校验并持久化。
  await expect.poll(() => page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1"))[0]?.contentMarkdown), { timeout: 20_000 }).toBe("K+K 相位测量回归验证");
});

test("text attachments can be edited and saved through the active backend", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await page.locator("#attachmentFile").setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("before") });
  const row = page.locator(".attachment-row").filter({ hasText: "notes.md" });
  await expect(row.getByRole("button", { name: "使用浏览器打开" })).toHaveCount(0);
  await row.getByRole("button", { name: "编辑文本附件" }).click();
  await page.locator(".attachment-text-editor").fill("after\nupdated");
  await page.locator("#attachmentPreview").getByRole("button", { name: "保存" }).click();
  await expect(page.locator("#toast")).toContainText("文本附件已保存");
  await page.locator("#overviewTab").click();
  const [toastBox, detailActionBox] = await Promise.all([page.locator("#toast").boundingBox(), page.locator("#cancelDetail").boundingBox()]);
  expect(toastBox).not.toBeNull();
  expect(detailActionBox).not.toBeNull();
  expect(toastBox.y + toastBox.height).toBeLessThan(detailActionBox.y);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#toast").evaluate((toast) => { toast.hidden = false; toast.textContent = "移动端提示位置验证"; });
  const [mobileToastBox, mobileSaveBox] = await Promise.all([page.locator("#toast").boundingBox(), page.locator("#detailForm button[type='submit']").boundingBox()]);
  expect(mobileToastBox).not.toBeNull();
  expect(mobileSaveBox).not.toBeNull();
  expect(mobileToastBox.y + mobileToastBox.height).toBeLessThan(mobileSaveBox.y);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("#attachmentsTab").click();
  await row.getByRole("button", { name: "预览附件" }).click();
  await expect(page.locator("#attachmentPreview")).toContainText("after");
  await expect(page.locator("#attachmentPreview")).toContainText("updated");
});

test("HTML and SVG stay inert while PDF uses the dedicated preview", async ({ page }) => {
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await page.locator("#attachmentsTab").click();
  await page.locator("#attachmentFile").setInputFiles([
    { name: "unsafe.html", mimeType: "text/html", buffer: Buffer.from("<script>window.__unsafeExecuted = true</script><h1>HTML text</h1>") },
    { name: "unsafe.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='window.__unsafeExecuted = true'><text>SVG text</text></svg>") },
    { name: "guide.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") },
  ]);
  await expect(page.locator(".attachment-row")).toHaveCount(3);
  for (const name of ["unsafe.html", "unsafe.svg"]) {
    const row = page.locator(".attachment-row").filter({ hasText: name });
    await expect(row.getByRole("button", { name: "使用浏览器打开" })).toHaveCount(0);
    await row.getByRole("button", { name: "预览附件" }).click();
    await expect(page.locator("#attachmentPreview .text-preview")).toContainText(name.endsWith("html") ? "<script>" : "<svg");
  }
  expect(await page.evaluate(() => Boolean(window.__unsafeExecuted))).toBe(false);
  const pdfRow = page.locator(".attachment-row").filter({ hasText: "guide.pdf" });
  await pdfRow.getByRole("button", { name: "预览附件" }).click();
  await expect(page.locator("#attachmentPreview iframe")).toHaveAttribute("title", "guide.pdf");
  await expect(pdfRow.getByRole("button", { name: "编辑文本附件" })).toHaveCount(0);
});

test("workspace width persists on wide desktop and becomes full-screen on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#taskDetail")).toHaveCSS("width", "620px");
  await page.locator("#detailResizer").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#taskDetail")).toHaveCSS("width", "636px");
  await expect(page.locator("html")).toHaveAttribute("data-workspace-save-state", "saved");
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.preferences.workspaceWidth)).toBe(636);
  // 工作区现在会恢复上次选中的任务，刷新后无需再从列表打开。
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  await expect(page.locator("#taskDetail")).toHaveCSS("width", "636px");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => {
    const box = await page.locator("#taskDetail").boundingBox();
    return box && { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
  }).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  await page.setViewportSize({ width: 1920, height: 900 });
  await expect(page.locator("#taskDetail")).toHaveCSS("width", "636px");
});

test("sidebar drawer width drags, clamps, resets and persists (TEST-V10-027)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await persistDefaultState(page);
  const sidebar = page.locator("#sidebar");
  await expect(sidebar).not.toBeInViewport();
  await expect(sidebar).toHaveCSS("width", "232px");

  // 抽屉没打开时分隔条不存在（不会残留热区挡住主面板）。
  const resizer = page.locator("#sidebarResizer");
  await expect(resizer).toBeHidden();

  // 打开抽屉：分隔条贴在抽屉右缘（热区左缘 = 宽度 − 6）。
  await page.locator("#navToggle").click();
  await expect(sidebar).toBeInViewport();
  await page.waitForTimeout(300);
  await expect(resizer).toBeVisible();
  const openedBox = await sidebar.boundingBox();
  const box = await resizer.boundingBox();
  expect(Math.abs(box.x - (openedBox.x + openedBox.width - 6))).toBeLessThanOrEqual(2);
  expect(box.width).toBeGreaterThanOrEqual(12);

  // 向右拖 → 变宽。
  await resizer.hover();
  const start = await resizer.boundingBox();
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 60, start.y + start.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await sidebar.boundingBox()).width)).toBeGreaterThan(240);

  // 一直往右拖 → 钳在 360px 上限。
  await resizer.hover();
  const wideBox = await resizer.boundingBox();
  await page.mouse.down();
  await page.mouse.move(720, wideBox.y + wideBox.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(sidebar).toHaveCSS("width", "360px");

  // 键盘微调（ArrowLeft 变窄 16px）并落盘到工作区偏好。
  await resizer.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(sidebar).toHaveCSS("width", "344px");
  await expect(page.locator("html")).toHaveAttribute("data-workspace-save-state", "saved");
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.preferences.sidebarWidth)).toBe(344);
  await expect(page.locator("#sidebar")).toHaveCSS("width", "344px");

  // 双击复位到默认 232px。
  await page.locator("#navToggle").click();
  await page.locator("#sidebarResizer").dblclick();
  await expect(page.locator("#sidebar")).toHaveCSS("width", "232px");

  // 关闭抽屉后分隔条随之消失。
  await page.keyboard.press("Escape");
  await expect(page.locator("#sidebar")).not.toBeInViewport();
  await expect(page.locator("#sidebarResizer")).toBeHidden();
});

test("workspace-open task rows stay compact at all supported panel widths", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await persistDefaultState(page);
  for (const workspaceWidth of [560, 620, 680]) {
    await page.evaluate(async (width) => {
      const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
      state.preferences.workspaceWidth = width;
      await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
    }, workspaceWidth);
    await page.reload();
    const row = page.getByRole("listitem", { name: new RegExp(primaryTask) });
    await row.locator(".task-title-line strong").click();
    await expect(page.locator("#taskDetail")).toHaveCSS("width", `${workspaceWidth}px`);
    const metrics = await row.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const actions = node.querySelector(".task-actions").getBoundingClientRect();
      const title = node.querySelector(".task-title-line").getBoundingClientRect();
      const meta = node.querySelector(".task-meta").getBoundingClientRect();
      const priority = node.querySelector(".priority").getBoundingClientRect();
      const time = node.querySelector("time").getBoundingClientRect();
      const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      return {
        height: rect.height,
        unusedAfterActions: rect.right - actions.right,
        titleActionsOverlap: overlap(title, actions),
        metaPriorityOverlap: overlap(meta, priority),
        priorityTimeOverlap: overlap(priority, time),
      };
    });
    // 完整标题、独立标签和 40px 操作区在窄任务列内分行显示。
    expect(metrics.height).toBeLessThanOrEqual(144);
    expect(metrics.unusedAfterActions).toBeLessThanOrEqual(80);
    expect(metrics.titleActionsOverlap).toBe(0);
    expect(metrics.metaPriorityOverlap).toBe(0);
    expect(metrics.priorityTimeOverlap).toBe(0);
  }
});

test("task row right-hand columns stay content-tight and the gutter scales with the row width (TEST-V10-025)", async ({ page }) => {
  // 根目录任务同样保留在树内；验证右侧控件收敛，并允许任务树相对表头的缩进。
  await page.setViewportSize({ width: 1440, height: 1200 });
  await persistDefaultState(page);
  const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const title = "右侧列宽收敛与弹性列间距";
  await createRootTask(page, title, { dueDate: future });
  await page.locator('.sort-action[data-sort="priority"]').click();
  const row = page.getByRole("listitem", { name: new RegExp(title) });
  await expect(row).toBeVisible();

  const taskId = await row.getAttribute("data-id");
  const measure = () => page.evaluate((id) => {
    const node = document.querySelector(`.task-item[data-id="${CSS.escape(id)}"]`);
    if (!node) throw new Error(`Task row ${id} is missing from the current DOM.`);
    const round = (value) => Math.round(value * 100) / 100;
    const rect = (element) => element.getBoundingClientRect();
    const main = node.querySelector(".task-main");
    const priority = node.querySelector(".priority");
    const time = node.querySelector("time");
    const actions = node.querySelector(".task-actions");
    const head = document.querySelector(".list-head");
    const headLabels = Array.from(head.querySelectorAll("span"), rect);
    const headPadding = getComputedStyle(head);
    const mainRect = rect(main);
    const priorityRect = rect(priority);
    const timeRect = rect(time);
    const actionsRect = rect(actions);
    const list = document.querySelector("#taskList");
    const actionButtons = Array.from(actions.querySelectorAll("button"), rect);
    return {
      columns: getComputedStyle(node).gridTemplateColumns,
      headColumns: getComputedStyle(head).gridTemplateColumns,
      listScrollbar: list.offsetWidth - list.clientWidth,
      listWidth: round(list.clientWidth),
      actionTightWidth: round(actionButtons.reduce((total, button) => total + button.width, 0) + Math.max(0, actionButtons.length - 1) * 5),
      mainWidth: round(mainRect.width),
      priorityWidth: round(priorityRect.width),
      dateWidth: round(timeRect.width),
      actionsWidth: round(actionsRect.width),
      gutter: round(priorityRect.left - mainRect.right),
      contentRight: round(rect(node).right - Number.parseFloat(getComputedStyle(node).paddingRight)),
      contentLeft: round(rect(node).left + Number.parseFloat(getComputedStyle(node).borderLeftWidth) + Number.parseFloat(getComputedStyle(node).paddingLeft)),
      headContentLeft: round(rect(head).left + Number.parseFloat(headPadding.paddingLeft)),
      headContentRight: round(rect(head).right - Number.parseFloat(headPadding.paddingRight)),
      headPriority: round(headLabels[1].left),
      headDate: round(headLabels[2].left),
      headActionsRight: round(headLabels[3].right),
      priorityLeft: round(priorityRect.left),
      dateLeft: round(timeRect.left),
      actionsRight: round(actionsRect.right),
      overflow: node.scrollWidth - node.clientWidth,
    };
  }, taskId);

  // 两种仍能容纳四列的列表宽度各测一次；低于容器断点时的标题优先布局另测。
  const wide = await measure();
  await page.setViewportSize({ width: 1100, height: 1200 });
  const narrow = await measure();
  expect(narrow.listWidth).toBeLessThan(wide.listWidth - 250);
  expect(narrow.listWidth).toBeGreaterThan(620);

  const rightColumns = (value) => value.split(" ").slice(1).map((track) => Math.round(Number.parseFloat(track)));
  const mainColumn = (value) => Number.parseFloat(value.split(" ")[0]);
  const contentWidth = (metrics) => metrics.mainWidth + metrics.priorityWidth + metrics.dateWidth + metrics.actionsWidth + 3 * metrics.gutter;
  for (const metrics of [wide, narrow]) {
    // 列表没有滚动条，树内任务行与表头使用相同的右侧列宽。
    expect(metrics.listScrollbar).toBe(0);
    // 树容器保留缩进，优先级、日期、操作仍使用同一套列宽。
    expect(rightColumns(metrics.columns)).toEqual(rightColumns(metrics.headColumns));
    expect(mainColumn(metrics.columns)).toBeLessThanOrEqual(mainColumn(metrics.headColumns) + 1.5);
    // 普通任务保留完成与更多两个常驻操作，操作列随真实控件宽度收敛。
    expect(metrics.priorityWidth).toBe(40);
    expect(metrics.actionsWidth).toBe(Math.max(85, metrics.actionTightWidth));
    expect(metrics.actionsWidth).toBeLessThanOrEqual(130);
    expect(metrics.dateWidth).toBeGreaterThanOrEqual(64);
    expect(metrics.dateWidth).toBeLessThanOrEqual(112);
    expect(metrics.priorityWidth + metrics.dateWidth + metrics.actionsWidth).toBeLessThanOrEqual(282);
    // 列间距随条目宽度伸缩，且始终落在 8–22px 区间内。
    expect(metrics.gutter).toBeGreaterThanOrEqual(8);
    expect(metrics.gutter).toBeLessThanOrEqual(22);
    // 根目录行的内容盒留在表头范围内，缩进不会推出右边界。
    expect(metrics.contentLeft).toBeGreaterThanOrEqual(metrics.headContentLeft - 1);
    expect(metrics.contentRight).toBeLessThanOrEqual(metrics.headContentRight + 1);
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    // 四列 + 三个间隙恰好铺满行内容盒，没有谁被挤出去。
    expect(Math.abs(contentWidth(metrics) - (metrics.contentRight - metrics.contentLeft))).toBeLessThanOrEqual(1.5);
  }
  // 行越宽间隙越大，较窄列表仍把剩余空间留给标题。
  expect(wide.gutter).toBeGreaterThan(narrow.gutter);
  expect(wide.mainWidth).toBeGreaterThan(narrow.mainWidth);
  expect(narrow.mainWidth).toBeGreaterThan(400);
  expect(wide.mainWidth).toBeGreaterThan(760);
});

test("narrow task boards stack the row instead of crushing the title (TEST-V10-026)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await persistDefaultState(page);
  // 用根任务度量：任务树里的行还会被文件夹容器缩进，根任务最接近任务区真实可用宽度。
  const title = "窄任务区标题宽度检查并确认重要任务内容在打开详情后仍然易读";
  await createRootTask(page, title);
  const row = page.getByRole("listitem", { name: new RegExp(title) });
  const measure = () => row.evaluate((node) => {
    const round = (value) => Math.round(value * 100) / 100;
    const rect = (element) => element.getBoundingClientRect();
    const title = rect(node.querySelector(".task-title-line strong"));
    const titleLine = rect(node.querySelector(".task-title-line"));
    const priority = rect(node.querySelector(".priority"));
    const time = rect(node.querySelector("time"));
    const actions = rect(node.querySelector(".task-actions"));
    const list = document.querySelector("#taskList");
    const handle = node.querySelector(".drag-handle");
    return {
      headDisplay: getComputedStyle(document.querySelector(".list-head")).display,
      rowHeight: round(rect(node).height),
      // 标题可用宽度 = 标题行减去拖拽手柄（40px）与它的 8px 间距。
      titleSpace: round(titleLine.width - (handle ? 48 : 0)),
      titleText: round(title.width),
      titleClipped: node.querySelector(".task-title-line strong").scrollWidth - node.querySelector(".task-title-line strong").clientWidth,
      titleRight: round(title.right),
      titleLineRight: round(titleLine.right),
      titleLeft: round(title.left),
      titleBottom: round(title.bottom),
      priorityTop: round(priority.top),
      dateTop: round(time.top),
      actionsTop: round(actions.top),
      dateLeft: round(time.left),
      overflow: node.scrollWidth - node.clientWidth,
      listWidth: round(list.clientWidth),
    };
  });

  const wide = await measure();
  expect(wide.headDisplay).not.toBe("none");
  expect(wide.dateTop).toBeLessThan(wide.titleBottom);
  expect(wide.actionsTop).toBeLessThan(wide.titleBottom);

  // 默认详情面板压缩列表时，提前给标题完整一行，元数据与操作落到下一行。
  await row.locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  await page.waitForTimeout(260);
  const roomy = await measure();
  expect(roomy.listWidth).toBeLessThanOrEqual(620);
  expect(roomy.headDisplay).toBe("none");

  // 把分隔条往左拖到底：面板变宽、任务区压到最小宽度（420px），四列已经放不下。
  const resizer = page.locator("#detailResizer");
  const box = await resizer.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 420, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(320);
  const tight = await measure();
  expect(tight.listWidth).toBeLessThan(roomy.listWidth);
  for (const metrics of [roomy, tight]) {
    // 标题占据行宽，允许自然换行，并且不被操作列挤成逐字堆叠。
    expect(metrics.titleSpace).toBeGreaterThan(240);
    expect(metrics.titleSpace).toBeGreaterThan(metrics.listWidth - 120);
    expect(metrics.titleClipped).toBeLessThanOrEqual(1);
    expect(metrics.titleRight).toBeLessThanOrEqual(metrics.titleLineRight + 1);
    expect(metrics.priorityTop).toBeGreaterThanOrEqual(metrics.titleBottom - 1);
    expect(metrics.dateTop).toBeGreaterThanOrEqual(metrics.titleBottom - 1);
    expect(metrics.actionsTop).toBeGreaterThanOrEqual(metrics.titleBottom - 1);
    expect(metrics.headDisplay).toBe("none");
    expect(metrics.rowHeight).toBeLessThanOrEqual(132);
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    expect(Math.abs(metrics.dateLeft - metrics.titleLeft)).toBeLessThanOrEqual(60);
  }
});

test("task workspace toggles full screen and restores the panel width (TEST-V10-032)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await persistDefaultState(page);
  const row = page.getByRole("listitem", { name: new RegExp(primaryTask) });
  await row.locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  await page.waitForTimeout(260);

  const measure = () => page.evaluate(() => {
    const round = (value) => Math.round(value * 100) / 100;
    const box = (selector) => {
      const element = document.querySelector(selector);
      const rect = element.getBoundingClientRect();
      return { x: round(rect.x), y: round(rect.y), w: round(rect.width), h: round(rect.height), visibility: getComputedStyle(element).visibility, display: getComputedStyle(element).display };
    };
    const button = document.querySelector("#detailFullscreen");
    return {
      viewport: [window.innerWidth, window.innerHeight],
      fullscreen: document.querySelector("#appShell").classList.contains("workspace-full"),
      panel: box("#taskDetail"),
      sidebar: box("#sidebar"),
      board: box("main.workspace"),
      resizer: box("#detailResizer"),
      pressed: button.getAttribute("aria-pressed"),
      // TEST-V10-039：title 带键位提示，aria-label 保持纯动作名。
      label: button.getAttribute("title"),
      accessibleName: button.getAttribute("aria-label"),
      minimize: button.querySelector("svg")?.classList.contains("lucide-minimize-2") ?? false,
      hiddenAsMobile: getComputedStyle(button).display === "none",
      widthPreference: getComputedStyle(document.documentElement).getPropertyValue("--workspace-width").trim(),
    };
  });

  const normal = await measure();
  expect(normal.fullscreen).toBe(false);
  expect(normal.pressed).toBe("false");
  expect(normal.sidebar.visibility).toBe("visible");
  expect(normal.board.visibility).toBe("visible");
  expect(normal.minimize).toBe(false);

  // 按钮进入全屏：面板铺满视口，侧栏与任务区让位，分隔条隐藏（宽度偏好原样保留）。
  await page.locator("#detailFullscreen").click();
  await page.waitForTimeout(220);
  const full = await measure();
  expect(full.fullscreen).toBe(true);
  expect(full.panel.x).toBe(0);
  expect(full.panel.y).toBe(0);
  expect(Math.abs(full.panel.w - full.viewport[0])).toBeLessThanOrEqual(1);
  expect(Math.abs(full.panel.h - full.viewport[1])).toBeLessThanOrEqual(1);
  expect(full.sidebar.visibility).toBe("hidden");
  expect(full.board.visibility).toBe("hidden");
  expect(full.resizer.display).toBe("none");
  expect(full.pressed).toBe("true");
  expect(full.label).toBe("退出全屏（Ctrl+Shift+Enter）");
  expect(full.accessibleName).toBe("退出全屏");
  expect(full.minimize).toBe(true);
  expect(full.widthPreference).toBe(normal.widthPreference);

  // 全屏组合键退出，面板回到原来的宽度与位置。
  await page.keyboard.press("Control+Shift+Enter");
  await page.waitForTimeout(200);
  const restored = await measure();
  expect(restored.fullscreen).toBe(false);
  expect(restored.panel.w).toBe(normal.panel.w);
  expect(restored.panel.x).toBe(normal.panel.x);
  expect(restored.sidebar.visibility).toBe("visible");
  expect(restored.minimize).toBe(false);
  expect(restored.widthPreference).toBe(normal.widthPreference);

  // 全屏后 Esc 只退一层：全屏退出但工作区仍打开；再 Esc 才关闭并复位。
  await page.keyboard.press("Control+Shift+Enter");
  await page.waitForTimeout(200);
  expect((await measure()).fullscreen).toBe(true);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const afterEsc = await measure();
  expect(afterEsc.fullscreen).toBe(false);
  expect(await page.locator("#taskDetail").evaluate((node) => node.classList.contains("is-open"))).toBe(true);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(240);
  expect(await page.locator("#taskDetail").evaluate((node) => node.classList.contains("is-open"))).toBe(false);
  expect(await page.evaluate(() => document.querySelector("#appShell").className)).toBe("app-shell");

  // 重新打开并进入全屏：输入控件内按 F 不触发（不打断写记录）。
  await row.locator(".task-main").click();
  await expect(page.locator("#taskDetail.is-open")).toBeVisible();
  await page.locator("#detailFullscreen").click();
  await page.waitForTimeout(200);
  expect((await measure()).fullscreen).toBe(true);
  await page.locator("#detailTitle").click();
  await page.keyboard.type("F");
  await page.waitForTimeout(150);
  expect((await measure()).fullscreen).toBe(true);
});

test("workspace and task list never overlap across target desktop and mobile viewports", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  for (const viewport of [
    { width: 1440, height: 900, split: true },
    { width: 1366, height: 768, split: true },
    { width: 1280, height: 800, split: true },
    { width: 1180, height: 800, split: true },
    { width: 1024, height: 768, split: false },
    { width: 768, height: 1024, split: false },
    { width: 390, height: 844, split: false },
  ]) {
    await page.setViewportSize(viewport);
    // 等待网格轨道过渡（190ms）结束，避免测量到过渡中的旧位置。
    await page.waitForTimeout(250);
    const geometry = await page.evaluate(() => {
      const list = document.querySelector("#taskList");
      const main = document.querySelector("main.workspace");
      const panel = document.querySelector("#taskDetail");
      const visible = (node) => {
        const style = getComputedStyle(node);
        return style.display !== "none" && style.visibility !== "hidden" && node.getBoundingClientRect().width > 0;
      };
      const listVisible = visible(list);
      const listRect = list.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const overlapWidth = listVisible ? Math.max(0, Math.min(listRect.right, panelRect.right) - Math.max(listRect.left, panelRect.left)) : 0;
      const overlapHeight = listVisible ? Math.max(0, Math.min(listRect.bottom, panelRect.bottom) - Math.max(listRect.top, panelRect.top)) : 0;
      return {
        listVisible,
        overlapArea: overlapWidth * overlapHeight,
        mainWidth: visible(main) ? main.getBoundingClientRect().width : 0,
        panelLeft: panelRect.left,
        panelRight: panelRect.right,
      };
    });
    expect(geometry.overlapArea).toBe(0);
    expect(geometry.listVisible).toBe(viewport.split);
    if (viewport.split) expect(geometry.mainWidth).toBeGreaterThanOrEqual(viewport.width >= 1340 ? 500 : 420);
    expect(geometry.panelLeft).toBeGreaterThanOrEqual(0);
    expect(geometry.panelRight).toBeLessThanOrEqual(viewport.width + 1);
  }
});

test("窄桌面用覆盖式抽屉承载设置，文件夹树留在主面板（TEST-V10-028）", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const sidebar = page.locator("#sidebar");
  const workspaceWidth = async () => Math.round((await page.locator(".workspace").boundingBox()).width);

  // 抽屉默认在视口外，主面板占满全宽。
  await expect(sidebar).not.toBeInViewport();
  const widthBefore = await workspaceWidth();
  expect(widthBefore).toBe(1024);

  // 打开抽屉：覆盖在主面板之上，主面板宽度不变（不参与动态调节）。
  await page.locator("#navToggle").click();
  await expect(sidebar).toBeInViewport();
  // 等滑入动画结束再量位置/宽度。
  await page.waitForTimeout(300);
  await expect(page.locator("#themeToggle")).toBeVisible();
  // 这条分支只跟踪 GUI：不含 AI 助手区，这里改用「任务概览」指标代表抽屉里的设置内容可见。
  await expect(page.locator("#metricActive")).toBeVisible();
  await expect(sidebar).toHaveCSS("width", "232px");
  expect(Math.round((await sidebar.boundingBox()).x)).toBe(0);
  expect(await workspaceWidth()).toBe(widthBefore);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.body.scrollWidth - document.body.clientWidth)).toBeLessThanOrEqual(1);
  // TEST-V10-030：抽屉只承担设置，标题就是「设置」；关闭按钮与顶栏「打开设置」按钮位置/尺寸重合，
  // 开合时看起来是同一个按钮。
  await expect(page.locator("#sidebar h1")).toHaveText("设置");
  const navBox = await page.locator("#navToggle").boundingBox();
  const closeBox = await page.locator("#sidebarClose").boundingBox();
  expect(Math.abs(closeBox.x - navBox.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(closeBox.y - navBox.y)).toBeLessThanOrEqual(2);
  expect(Math.round(closeBox.width)).toBe(Math.round(navBox.width));
  expect(Math.round(closeBox.height)).toBe(Math.round(navBox.height));
  // TEST-V10-031：没有「任」方块，标题「设置」贴抽屉右上角（与右侧 20px 内边距对齐）。
  await expect(page.locator("#sidebar .brand-mark")).toHaveCount(0);
  const titleBox = await page.locator("#sidebar h1").boundingBox();
  const drawerBox = await sidebar.boundingBox();
  expect(Math.abs(titleBox.x + titleBox.width - (drawerBox.x + drawerBox.width - 20))).toBeLessThanOrEqual(2);

  // Esc 第一优先级：先收起抽屉，主面板依旧不重排。
  await page.keyboard.press("Escape");
  await expect(sidebar).not.toBeInViewport();
  expect(await workspaceWidth()).toBe(widthBefore);

  // 文件夹树在主面板左列。
  await expect(page.locator("#folderTree")).toBeVisible();
  const folderPanel = page.locator("#folderPanel");
  expect((await folderPanel.boundingBox()).width).toBeGreaterThan(150);
  // TEST-V10-030：没有其它层时，Esc 也能收起文件夹列（折叠后主面板宽度不变）。
  await page.keyboard.press("Escape");
  await expect(folderPanel).toBeHidden();
  expect(await workspaceWidth()).toBe(widthBefore);
  // 用顶栏按钮展开回来，再验证按钮折叠同样有效。
  await page.locator("#folderPanelToggle").click();
  await expect(folderPanel).toBeVisible();
  await page.locator("#folderPanelToggle").click();
  await expect(folderPanel).toBeHidden();

  // ≤880px：文件夹树改为从左侧滑出的覆盖层，Esc 同样优先收起它。
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#folderPanel")).not.toBeInViewport();
  await page.locator("#folderPanelToggle").click();
  await expect(page.locator("#folderTree")).toBeVisible();
  await expect(page.locator("#folderPanel")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(page.locator("#folderPanel")).not.toBeInViewport();
});

test("theme switches update immediately, persist, and override system preference with keyboard access", async ({ page }) => {
  await setTheme(page, "system");
  await page.emulateMedia({ colorScheme: "dark" });
  const quick = page.locator("#themeQuickToggle");
  await expect(quick).toHaveAttribute("aria-checked", "true");
  await quick.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("html")).toHaveAttribute("data-theme-preference", "light");
  await expect(page.locator("#themeToggle")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#themeSystem")).not.toBeChecked();
  await page.waitForFunction(() => document.documentElement.dataset.workspaceSaveState === "saved");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await quick.focus();
  await page.keyboard.press("Space");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(quick).toHaveAttribute("aria-checked", "true");
  await openSettingsDrawer(page);
  await page.locator("#themeToggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await quick.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

test("system theme and reduced motion keep the visual hierarchy without animated movement", async ({ browser }) => {
  const context = await browser.newContext({
    colorScheme: "dark",
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await setTheme(page, "system");
  const values = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const row = document.querySelector(".task-item") ?? document.querySelector("main");
    return {
      colorScheme: root.colorScheme,
      background: root.getPropertyValue("--bg").trim(),
      transitionDuration: getComputedStyle(row).transitionDuration,
      animationDuration: getComputedStyle(row).animationDuration,
    };
  });
  expect(values.colorScheme).toContain("dark");
  expect(values.background).toBe("#101315");
  expect(values.transitionDuration).toBe("0s");
  expect(values.animationDuration).toBe("0s");
  await page.locator("#navToggle").click();
  const readPalette = () => page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    return ["--bg", "--surface", "--text", "--teal", "--high", "--folder-layer-1"].map((key) => root.getPropertyValue(key).trim());
  });
  for (const style of ["default", "paper", "compact", "minimal", "contrast", "card", "magazine", "swiss"]) {
    await page.locator(`[data-style-value="${style}"]`).click();
    await setTheme(page, "dark");
    const darkPalette = await readPalette();
    await setTheme(page, "system");
    expect(await readPalette()).toEqual(darkPalette);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const systemLightPalette = await readPalette();
    await setTheme(page, "light");
    expect(await readPalette()).toEqual(systemLightPalette);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await setTheme(page, "system");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await readPalette()).toEqual(darkPalette);
  }
  await context.close();
});

test("four-level folders retain guide lines, neutral rows, and no overflow", async ({ page }) => {
  await persistDefaultState(page);
  await page.evaluate(async () => {
    const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
    const now = Date.now();
    state.folders = ["一级目录", "二级目录", "三级目录", "四级目录"].map((name, index) => ({
      id: `depth-${index + 1}`, name, parentId: index ? `depth-${index}` : null, order: 0, collapsed: false, createdAt: now + index, updatedAt: now + index,
    }));
    state.tasks[0].folderId = "depth-4";
    state.tasks[0].title = "完成四级目录下超长中文任务名称在放大显示时的可读性检查并确保文字和操作不会互相遮挡";
    state.tasks[1].folderId = null;
    await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
  });
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  const folderIds = ["depth-1", "depth-2", "depth-3", "depth-4"];
  await expect.poll(() => page.evaluate((ids) => ids.map((id) => Boolean(document.querySelector(`[data-tree-folder-id="${id}"]`))), folderIds)).toEqual([true, true, true, true]);
  await expect(page.locator('[data-tree-folder-id="depth-4"] .task-item[data-folder-id="depth-4"]')).toBeVisible();
  const inspectLayers = () => page.evaluate(() => {
    const ids = ["depth-1", "depth-2", "depth-3", "depth-4"];
    const layers = ids.map((id) => {
      const node = document.querySelector(`[data-tree-folder-id="${id}"]`);
      if (!node) throw new Error(`folder-node-missing:${id}`);
      const parent = node.parentElement?.closest("[data-tree-folder-id]");
      const rect = node.getBoundingClientRect();
      const parentRect = parent?.getBoundingClientRect();
      return {
        id,
        className: node.className,
        background: getComputedStyle(node).backgroundColor,
        width: rect.width,
        leftInset: parentRect ? rect.left - parentRect.left : 0,
        rightInset: parentRect ? parentRect.right - rect.right : 0,
      };
    });
    const row = document.querySelector('[data-tree-folder-id="depth-4"] [data-folder-id="depth-4"]');
    if (!row) throw new Error("fourth-level-task-missing");
    return { layers, documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, rowOverflow: row.scrollWidth - row.clientWidth };
  });
  let geometry = await inspectLayers();
  expect(new Set(geometry.layers.map((layer) => layer.background)).size).toBe(1);
  geometry.layers.forEach((layer, index) => {
    expect(layer.className).toContain(`tree-depth-${index + 1}`);
    expect(layer.leftInset).toBeGreaterThanOrEqual(5);
    expect(layer.rightInset).toBeGreaterThanOrEqual(0);
    if (index) {
      expect(layer.width).toBeLessThan(geometry.layers[index - 1].width);
      expect(layer.background).toBe(geometry.layers[index - 1].background);
    }
  });
  expect(geometry.documentOverflow).toBeLessThanOrEqual(1);
  expect(geometry.rowOverflow).toBeLessThanOrEqual(1);

  await setTheme(page, "dark");
  await page.evaluate(() => { document.documentElement.style.zoom = "150%"; });
  await expect.poll(() => page.evaluate((ids) => ids.map((id) => Boolean(document.querySelector(`[data-tree-folder-id="${id}"]`))), folderIds)).toEqual([true, true, true, true]);
  await expect(page.locator('[data-tree-folder-id="depth-4"] .task-item[data-folder-id="depth-4"]')).toBeVisible();
  geometry = await inspectLayers();
  expect(new Set(geometry.layers.map((layer) => layer.background)).size).toBe(1);
  expect(geometry.documentOverflow).toBeLessThanOrEqual(1);
  expect(geometry.rowOverflow).toBeLessThanOrEqual(1);
});

test("manual dark theme uses distinct charcoal surfaces with readable contrast", async ({ page }) => {
  await setTheme(page, "dark");
  const colors = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const parse = (value) => {
      const input = value.trim();
      if (input.startsWith("#")) {
        const hex = input.slice(1);
        return (hex.length === 3 ? hex.split("").map((part) => part + part) : [hex.slice(0, 2), hex.slice(2, 4), hex.slice(4, 6)]).map((part) => Number.parseInt(part, 16));
      }
      return input.match(/[\d.]+/g).slice(0, 3).map(Number);
    };
    const luminance = (rgb) => {
      const values = rgb.map((value) => { const channel = value / 255; return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; });
      return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
    };
    const contrast = (a, b) => { const [high, low] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
    const bg = root.getPropertyValue("--bg");
    const surface = root.getPropertyValue("--surface");
    const raised = root.getPropertyValue("--surface-raised");
    return {
      bg,
      surface,
      raised,
      sidebar: getComputedStyle(document.querySelector("#sidebar")).backgroundColor,
      resolvedSurface: getComputedStyle(document.querySelector(".brand")).backgroundColor,
      textContrast: contrast(root.getPropertyValue("--text"), surface),
      mutedContrast: contrast(root.getPropertyValue("--muted"), surface),
    };
  });
  expect(new Set([colors.bg.trim(), colors.surface.trim(), colors.raised.trim()]).size).toBe(3);
  expect(colors.sidebar).toBe(colors.resolvedSurface);
  expect(colors.textContrast).toBeGreaterThanOrEqual(7);
  expect(colors.mutedContrast).toBeGreaterThanOrEqual(4.5);
});

test("long task title retains a readable task column at common desktop width", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const title = "完成常见笔记本窗口下超长任务标题的可读性检查并确认内容不会被固定功能列压缩成逐字堆叠";
  await createRootTask(page, title);
  const metrics = await page.getByRole("listitem", { name: new RegExp(title) }).locator("strong").evaluate((element) => {
    const style = getComputedStyle(element);
    return { lines: element.getBoundingClientRect().height / Number.parseFloat(style.lineHeight), width: element.parentElement?.getBoundingClientRect().width ?? 0 };
  });
  expect(metrics.width).toBeGreaterThan(560);
  expect(metrics.lines).toBeLessThanOrEqual(3);
});

for (const viewport of [{ name: "桌面", width: 1440, height: 900 }, { name: "手机", width: 390, height: 844 }]) {
  test(`${viewport.name}视口无横向溢出且逾期主操作和图标按钮尺寸合格`, async ({ page }) => {
    await persistDefaultState(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.evaluate(async () => {
      const state = (await globalThis.__workspaceBackendForTests.loadWorkspace()).state;
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      state.tasks[0].dueDate = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
      await globalThis.__workspaceBackendForTests.saveWorkspaceIndex(state);
    });
    await page.reload();
    const overflow = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      body: document.body.scrollWidth - document.body.clientWidth,
      rows: Array.from(document.querySelectorAll(".task-item"), (row) => row.scrollWidth - row.clientWidth),
    }));
    expect(overflow.document).toBeLessThanOrEqual(1);
    expect(overflow.body).toBeLessThanOrEqual(1);
    expect(overflow.rows.every((amount) => amount <= 1)).toBe(true);
    const overdue = page.getByRole("listitem", { name: new RegExp(primaryTask) });
    const labels = await overdue.locator(".task-actions button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
    expect(labels).toEqual(["标记为已完成", "重新安排截止日期", "更多任务操作"]);
    const actionSizes = await overdue.locator(".task-actions .icon-button").evaluateAll((buttons) => buttons.map((button) => ({ width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })));
    const minimum = viewport.width <= 560 ? 44 : 40;
    expect(actionSizes.every(({ width, height }) => width >= minimum && height >= minimum)).toBe(true);
    if (viewport.width === 390) {
      await page.getByRole("button", { name: "打开设置" }).click();
      await expect(page.locator("#sidebar")).toHaveClass(/is-open/);
      const sidebarOverflow = await page.locator("#sidebar").evaluate((node) => node.scrollWidth - node.clientWidth);
      expect(sidebarOverflow).toBeLessThanOrEqual(1);
    }
    const iconSizes = await page.locator("button").evaluateAll((buttons) => buttons
      .filter((button) => {
        const rect = button.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && button.querySelector("svg") && !button.textContent.trim();
      })
      .map((button) => ({ label: button.getAttribute("aria-label"), width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })));
    expect(iconSizes.length).toBeGreaterThan(0);
    expect(iconSizes.filter(({ width, height }) => width < minimum || height < minimum)).toEqual([]);
  });
}
