import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

const primaryTitle = "确定今天最重要的一件事";
const secondaryTitle = "安排一段不被打扰的专注时间";

const taskTab = (page, id) => page.locator(`.open-task-tab[data-task-tab-id="${id}"]`);
const closeTaskTab = (page, id) => page.locator(`.open-task-tab-close[data-close-task-tab="${id}"]`);

async function openTaskRow(page, id, title) {
  await page.locator(`.task-item[data-id="${id}"] .task-main`).click();
  await expect(taskTab(page, id)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailTitle")).toHaveValue(title);
}

async function savedTask(page, id) {
  return page.evaluate(async (taskId) => {
    const { state } = await globalThis.__workspaceBackendForTests.loadWorkspace();
    return state.tasks.find((task) => task.id === taskId);
  }, id);
}

async function deleteTaskThroughMenu(page, id) {
  await page.locator(`.task-item[data-id="${id}"]`).getByRole("button", { name: "更多任务操作" }).click();
  await page.locator("#moveDelete").click();
  await expect(page.locator("#confirmDialog")).toBeVisible();
  await page.locator("#confirmOk").click();
  await expect(page.locator(`.task-item[data-id="${id}"]`)).toHaveCount(0);
}

async function expectWorkspaceFullscreen(page, fullscreen) {
  if (fullscreen) await expect(page.locator("#appShell")).toHaveClass(/workspace-full/);
  else await expect(page.locator("#appShell")).not.toHaveClass(/workspace-full/);
  await expect(page.locator("#detailFullscreen")).toHaveAttribute("aria-pressed", String(fullscreen));
  await expect(page.locator("#detailFullscreen")).toHaveAccessibleName(fullscreen ? "退出全屏" : "全屏显示任务工作区");
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("task-tabs-workspace", { recursive: true }); }
      catch (error) { if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error; }
      return root.getDirectoryHandle("task-tabs-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests())));
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupImport").click();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await openTaskRow(page, "task-1", primaryTitle);
});

test("task tabs deduplicate visits and remember each task's workspace page", async ({ page }) => {
  await expect(page.locator("#openTaskTabs")).toHaveAttribute("role", "tablist");
  await expect(page.locator("#openTaskTabs")).toHaveAccessibleName("已打开的任务");
  await expect(taskTab(page, "task-1")).toHaveAttribute("role", "tab");
  await expect(closeTaskTab(page, "task-1")).toHaveAccessibleName(`关闭任务：${primaryTitle}`);

  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toBeVisible();
  await openTaskRow(page, "task-2", secondaryTitle);
  // A newly opened task starts on the page that was already being used.
  await expect(page.locator("#worklogTab")).toHaveAttribute("aria-selected", "true");
  await page.locator("#attachmentsTab").click();
  await expect(page.locator("#attachmentsPanel")).toBeVisible();

  await taskTab(page, "task-1").click();
  await expect(page.locator("#worklogPanel")).toBeVisible();
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  await taskTab(page, "task-2").click();
  await expect(page.locator("#attachmentsPanel")).toBeVisible();
  await openTaskRow(page, "task-1", primaryTitle);
  await expect(page.locator("#worklogPanel")).toBeVisible();
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(2);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "false");
});

test("task tabs follow the current fullscreen mode across pages and keyboard changes", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await taskTab(page, "task-1").click();
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await page.locator("#detailFullscreen").click();
  await expectWorkspaceFullscreen(page, true);
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toBeVisible();
  await expectWorkspaceFullscreen(page, true);
  await page.locator("#attachmentsTab").click();
  await expect(page.locator("#attachmentsPanel")).toBeVisible();
  await expectWorkspaceFullscreen(page, true);

  await taskTab(page, "task-2").click();
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expectWorkspaceFullscreen(page, true);
  await expect(page.locator("#overviewPanel")).toBeVisible();
  await taskTab(page, "task-1").click();
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expectWorkspaceFullscreen(page, true);
  await expect(page.locator("#attachmentsPanel")).toBeVisible();

  await page.keyboard.press("Escape");
  await expectWorkspaceFullscreen(page, false);
  await expect(page.locator("#taskDetail")).toHaveClass(/is-open/);
  await taskTab(page, "task-2").click();
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expectWorkspaceFullscreen(page, false);
  await taskTab(page, "task-1").click();
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expectWorkspaceFullscreen(page, false);

  await page.keyboard.press("Control+Shift+Enter");
  await expectWorkspaceFullscreen(page, true);
  await taskTab(page, "task-2").click();
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expectWorkspaceFullscreen(page, true);
  await taskTab(page, "task-1").click();
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expectWorkspaceFullscreen(page, true);
});

test("closing the workspace or its last task tab resets fullscreen mode", async ({ page }) => {
  await page.locator("#detailFullscreen").click();
  await expectWorkspaceFullscreen(page, true);
  await page.locator("#detailClose").click();
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await expectWorkspaceFullscreen(page, false);

  await openTaskRow(page, "task-1", primaryTitle);
  await expectWorkspaceFullscreen(page, false);
  await page.locator("#detailFullscreen").click();
  await expectWorkspaceFullscreen(page, true);
  await closeTaskTab(page, "task-1").click();
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(0);
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await expectWorkspaceFullscreen(page, false);

  await openTaskRow(page, "task-1", primaryTitle);
  await expectWorkspaceFullscreen(page, false);
});

test("closing the current task tab keeps fullscreen while selecting its neighbor", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await taskTab(page, "task-1").click();
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await page.locator("#detailFullscreen").click();
  await expectWorkspaceFullscreen(page, true);
  await taskTab(page, "task-2").click();
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expectWorkspaceFullscreen(page, true);

  await closeTaskTab(page, "task-2").click();
  await expect(taskTab(page, "task-2")).toHaveCount(0);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expectWorkspaceFullscreen(page, true);
  await closeTaskTab(page, "task-1").click();
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(0);
  await expectWorkspaceFullscreen(page, false);
  await expect(page.locator('.task-item[data-id="task-1"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="task-2"]')).toBeVisible();
});

test("deleting the current task keeps the current fullscreen mode for its neighbor", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const remove = backend.deleteTask.bind(backend);
    backend.deleteTask = async (id) => {
      if (id === "task-2") {
        globalThis.__fullscreenDeletionStarted = true;
        await new Promise((resolve) => { globalThis.__releaseFullscreenDeletion = resolve; });
      }
      return remove(id);
    };
  });
  await page.locator('.task-item[data-id="task-2"]').getByRole("button", { name: "更多任务操作" }).click();
  await page.locator("#moveDelete").click();
  await expect(page.locator("#confirmDialog")).toBeVisible();
  await page.locator("#confirmOk").click();
  await page.waitForFunction(() => globalThis.__fullscreenDeletionStarted);
  await expect(page.locator("#confirmDialog")).not.toBeVisible();
  // A slow disk operation can finish after the user has changed display mode.
  await page.locator("#detailFullscreen").click();
  await expectWorkspaceFullscreen(page, true);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await page.evaluate(() => globalThis.__releaseFullscreenDeletion());
  await expect(taskTab(page, "task-2")).toHaveCount(0);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  await expectWorkspaceFullscreen(page, true);
});

test("renaming updates the task tab and filters preserve opened tasks", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  const renamed = "专注时间：完成一份清晰的方案";
  await page.locator("#detailTitle").fill(renamed);
  await page.locator('#detailForm button[type="submit"]').click();
  await expect(page.locator("#overviewSaveStatus")).toHaveText("已保存到本地");
  await expect(taskTab(page, "task-2")).toContainText(renamed);
  await expect(closeTaskTab(page, "task-2")).toHaveAccessibleName(`关闭任务：${renamed}`);

  await taskTab(page, "task-1").click();
  await page.locator('[data-quick-filter="unscheduled"]').click();
  await expect(page.locator('.task-item[data-id="task-1"]')).toHaveCount(0);
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(2);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  await taskTab(page, "task-2").click();
  await expect(page.locator("#detailTitle")).toHaveValue(renamed);
  await page.locator("#clearTaskFilters").click();
  await expect(page.locator('.task-item[data-id="task-1"]')).toBeVisible();
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(2);
});

test("closing tabs preserves the current draft, selects a neighbor, and closes the last workspace", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  const draft = "关闭另一个标签时，这份正在输入的说明需要保留。";
  await page.locator("#detailNotes").fill(draft);
  await closeTaskTab(page, "task-1").click();
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(1);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailNotes")).toHaveValue(draft);

  await openTaskRow(page, "task-1", primaryTitle);
  await expect.poll(async () => (await savedTask(page, "task-2")).notes).toBe(draft);
  await closeTaskTab(page, "task-1").click();
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailTitle")).toHaveValue(secondaryTitle);
  await expect(page.locator("#detailNotes")).toHaveValue(draft);
  await closeTaskTab(page, "task-2").click();
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(0);
  await expect(page.locator("#openTaskTabs")).toBeHidden();
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
});

test("a failed overview save blocks tab switching and closing until retry succeeds", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await taskTab(page, "task-1").click();
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const save = backend.saveWorkspaceIndex.bind(backend);
    globalThis.__rejectTaskTabOverviewWrites = true;
    backend.saveWorkspaceIndex = async (state) => {
      if (globalThis.__rejectTaskTabOverviewWrites) throw new Error("测试任务标签切换时写入失败");
      return save(state);
    };
  });
  const draft = "写盘失败时保留在当前任务里的说明";
  await page.locator("#detailNotes").fill(draft);
  await page.locator('#detailForm button[type="submit"]').click();
  await expect(page.locator("#overviewSaveStatus")).toHaveText("保存失败，请重试");
  await taskTab(page, "task-2").click();
  await expect(page.locator("#toast")).toHaveText("当前任务仍有内容未保存，请重试后再切换。");
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  await expect(page.locator("#detailNotes")).toHaveValue(draft);
  await closeTaskTab(page, "task-1").click();
  await expect(page.locator("#toast")).toHaveText("当前任务仍有内容未保存，请重试后再关闭。");
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(2);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailNotes")).toHaveValue(draft);

  await page.evaluate(() => { globalThis.__rejectTaskTabOverviewWrites = false; });
  await taskTab(page, "task-2").click();
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => (await savedTask(page, "task-1")).notes).toBe(draft);
});

test("tabs restore the selected historical record and independent records on the same date", async ({ page }) => {
  const seeded = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const historical = await backend.saveWorkLog({ taskId: "task-1", workDate: day(yesterday), contentMarkdown: "昨天选择的历史记录", progressPercent: 20 }, yesterday.getTime());
    const first = await backend.saveWorkLog({ taskId: "task-1", workDate: day(now), contentMarkdown: "今天第一条独立记录", progressPercent: 40 });
    const second = await backend.saveWorkLog({ taskId: "task-1", workDate: day(now), contentMarkdown: "今天第二条独立记录", progressPercent: 60 });
    await backend.saveWorkLog({ taskId: "task-2", workDate: day(now), contentMarkdown: "另一任务的记录", progressPercent: 80 });
    return { historical, first, second };
  });
  await page.locator("#worklogTab").click();
  for (const record of [seeded.first, seeded.historical]) {
    await page.locator(`.worklog-history-item[data-worklog-id="${record.id}"] .history-date`).click();
    await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(record.contentMarkdown);
    await openTaskRow(page, "task-2", secondaryTitle);
    await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("另一任务的记录");
    await taskTab(page, "task-1").click();
    await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(record.contentMarkdown);
    await expect(page.locator("#worklogDate")).toHaveValue(record.workDate);
    await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", record.id);
  }
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(2);
});

test("a failed worklog save keeps its draft when switching or closing a task tab", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await taskTab(page, "task-1").click();
  await page.locator("#worklogTab").click();
  const editor = page.locator("#worklogEditor .markdown-source");
  await expect(editor).toBeVisible();
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const save = backend.saveWorkLog.bind(backend);
    globalThis.__rejectTaskTabWorklogWrites = true;
    backend.saveWorkLog = async (...args) => {
      if (globalThis.__rejectTaskTabWorklogWrites) throw new Error("测试工作记录保存失败");
      return save(...args);
    };
  });
  const draft = "任务标签切换前需要保存的工作记录";
  await editor.fill(draft);
  await editor.press("Control+s");
  await expect(page.locator("#worklogSaveStatus")).toContainText("保存失败");
  await taskTab(page, "task-2").click();
  await expect(page.locator("#toast")).toHaveText("当前任务仍有内容未保存，请重试后再切换。");
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(editor).toHaveValue(draft);
  await closeTaskTab(page, "task-1").click();
  await expect(page.locator("#toast")).toHaveText("当前任务仍有内容未保存，请重试后再关闭。");
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(2);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(editor).toHaveValue(draft);

  await page.evaluate(() => { globalThis.__rejectTaskTabWorklogWrites = false; });
  await taskTab(page, "task-2").click();
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  const records = await page.evaluate(() => globalThis.__workspaceBackendForTests.listWorkLogs("task-1"));
  expect(records.some((record) => record.contentMarkdown === draft)).toBe(true);
});

test("many long task tabs scroll within a narrow workspace without widening the page", async ({ page }) => {
  const tasks = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const { state } = await backend.loadWorkspace();
    const added = Array.from({ length: 7 }, (_, index) => ({
      ...state.tasks[0],
      id: `task-tab-long-${index}`,
      title: `第${index + 1}项：${"任务标题很长，也应当保持标签紧凑并能够查看完整名称。".repeat(3)}`,
      folderId: null,
      dueDate: "",
      order: index,
    }));
    state.tasks.push(...added);
    await backend.saveWorkspaceIndex(state);
    return added.map(({ id, title }) => ({ id, title }));
  });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  // Reload restores the open task; reveal the board before exercising phone navigation.
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await page.locator("#detailClose").click();
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await page.setViewportSize({ width: 390, height: 844 });
  await openTaskRow(page, "task-1", primaryTitle);
  for (const task of tasks) {
    // At phone widths the workspace overlays the list; closing the panel retains its tabs.
    await page.locator("#detailClose").click();
    await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
    await openTaskRow(page, task.id, task.title);
  }
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(tasks.length + 1);
  await expect.poll(() => page.locator("#openTaskTabs").evaluate((strip) => {
    const selected = strip.querySelector('.open-task-tab[aria-selected="true"]');
    if (!selected) return false;
    const outer = strip.getBoundingClientRect();
    const inner = selected.getBoundingClientRect();
    return strip.scrollWidth > strip.clientWidth && strip.scrollLeft > 0 && inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const lastTitle = taskTab(page, tasks.at(-1).id).locator(".open-task-tab-title");
  await expect(lastTitle).toHaveCSS("text-overflow", "ellipsis");
  expect(await lastTitle.evaluate((title) => title.scrollWidth > title.clientWidth)).toBe(true);
  await expect(page.locator("#workspaceContent")).toBeVisible();
  expect(await page.locator("#workspaceContent").evaluate((content) => content.clientHeight)).toBeGreaterThan(200);
});

test("task tab keyboard navigation retains focus through redraws and Delete closes tabs", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await taskTab(page, "task-2").focus();
  for (const [key, id] of [
    ["ArrowLeft", "task-1"],
    ["ArrowLeft", "task-2"],
    ["Home", "task-1"],
    ["End", "task-2"],
    ["ArrowRight", "task-1"],
  ]) {
    await page.keyboard.press(key);
    await expect(taskTab(page, id)).toHaveAttribute("aria-selected", "true");
    await expect(taskTab(page, id)).toBeFocused();
  }
  await page.evaluate(() => {
    globalThis.__focusedTaskTabBeforeRender = document.activeElement;
    // A theme preference always redraws, even when tasks are already sorted.
    document.querySelector("#themeQuickToggle").click();
  });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(taskTab(page, "task-1")).toBeFocused();
  expect(await taskTab(page, "task-1").evaluate((tab) => tab === globalThis.__focusedTaskTabBeforeRender)).toBe(true);

  await page.keyboard.press("Delete");
  await expect(taskTab(page, "task-1")).toHaveCount(0);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect(taskTab(page, "task-2")).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(0);
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await expect(page.locator('.task-item[data-id="task-1"]')).toBeVisible();
  await expect(page.locator('.task-item[data-id="task-2"]')).toBeVisible();
});

test("deleting tasks cleans their tabs without rebuilding an unrelated task editor", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await taskTab(page, "task-1").click();
  await page.locator("#worklogTab").click();
  const editor = page.locator("#worklogEditor .markdown-source");
  await expect(editor).toBeVisible();
  const draft = "删除另一个任务时仍然保留的编辑内容";
  await editor.fill(draft);
  await page.evaluate(() => {
    globalThis.__taskEditorBeforeUnrelatedDeletion = document.querySelector("#worklogEditor .markdown-source");
  });
  await deleteTaskThroughMenu(page, "task-2");
  await expect(taskTab(page, "task-2")).toHaveCount(0);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(editor).toHaveValue(draft);
  expect(await editor.evaluate((source) => source === globalThis.__taskEditorBeforeUnrelatedDeletion)).toBe(true);

  await deleteTaskThroughMenu(page, "task-1");
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(0);
  await expect(page.locator("#openTaskTabs")).toBeHidden();
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
});

test("a slow task B worklog read cannot replace task A after switching A to B to A", async ({ page }) => {
  const seeded = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const primary = await backend.saveWorkLog({ taskId: "task-1", workDate: today, contentMarkdown: "任务 A 的记录不能被过时读取覆盖", progressPercent: 25 });
    await backend.saveWorkLog({ taskId: "task-2", workDate: today, contentMarkdown: "任务 B 较晚返回的记录", progressPercent: 75 });
    return primary;
  });
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(seeded.contentMarkdown);
  await openTaskRow(page, "task-2", secondaryTitle);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("任务 B 较晚返回的记录");
  await taskTab(page, "task-1").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(seeded.contentMarkdown);

  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.getWorkLog.bind(backend);
    let release;
    let delayed = false;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.__taskTabDelayedWorklogRead = { started: false, settled: false };
    backend.getWorkLog = async (...args) => {
      const record = await original(...args);
      if (!delayed && args[0] === "task-2") {
        delayed = true;
        globalThis.__taskTabDelayedWorklogRead.started = true;
        await gate;
        setTimeout(() => { globalThis.__taskTabDelayedWorklogRead.settled = true; }, 0);
      }
      return record;
    };
    globalThis.__releaseTaskTabWorklogRead = () => { backend.getWorkLog = original; release(); };
  });
  await taskTab(page, "task-2").click();
  await page.waitForFunction(() => globalThis.__taskTabDelayedWorklogRead.started);
  await taskTab(page, "task-1").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(seeded.contentMarkdown);
  await page.evaluate(() => globalThis.__releaseTaskTabWorklogRead());
  await page.waitForFunction(() => globalThis.__taskTabDelayedWorklogRead.settled);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(seeded.contentMarkdown);
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", seeded.id);
  await expect(page.locator("#worklogProgress")).toHaveValue("25");
});

test("a delayed attachment list from an earlier task cannot overwrite the current task", async ({ page }) => {
  const files = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const earlier = await backend.putAttachment("task-1", new File(["A 的附件"], "任务A附件.txt", { type: "text/plain" }));
    const current = await backend.putAttachment("task-2", new File(["B 的附件"], "任务B附件.txt", { type: "text/plain" }));
    return { earlier, current };
  });
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const list = backend.listAttachments.bind(backend);
    const folders = backend.listAttachmentFolders.bind(backend);
    let release;
    let delayed = false;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.__taskTabDelayedAttachmentRead = { started: false, released: false, settled: false };
    backend.listAttachments = async (...args) => {
      const items = await list(...args);
      if (!delayed && args[0] === "task-1") {
        delayed = true;
        globalThis.__taskTabDelayedAttachmentRead.started = true;
        await gate;
      }
      return items;
    };
    backend.listAttachmentFolders = async (...args) => {
      const items = await folders(...args);
      if (args[0] === "task-1" && globalThis.__taskTabDelayedAttachmentRead.released) {
        // Folder metadata is read last; the next task observes the completed stale render.
        setTimeout(() => { globalThis.__taskTabDelayedAttachmentRead.settled = true; }, 0);
      }
      return items;
    };
    globalThis.__releaseTaskTabAttachmentRead = () => {
      globalThis.__taskTabDelayedAttachmentRead.released = true;
      release();
    };
    globalThis.__restoreTaskTabAttachmentReads = () => {
      backend.listAttachments = list;
      backend.listAttachmentFolders = folders;
    };
  });
  await page.locator("#attachmentsTab").click();
  await page.waitForFunction(() => globalThis.__taskTabDelayedAttachmentRead.started);
  await openTaskRow(page, "task-2", secondaryTitle);
  await expect(page.locator(`#attachmentList [data-attachment-id="${files.current.id}"]`)).toBeVisible();
  await expect(page.locator(`#attachmentList [data-attachment-id="${files.earlier.id}"]`)).toHaveCount(0);
  await page.evaluate(() => globalThis.__releaseTaskTabAttachmentRead());
  await page.waitForFunction(() => globalThis.__taskTabDelayedAttachmentRead.settled);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailTitle")).toHaveValue(secondaryTitle);
  await expect(page.locator(`#attachmentList [data-attachment-id="${files.current.id}"]`)).toBeVisible();
  await expect(page.locator(`#attachmentList [data-attachment-id="${files.earlier.id}"]`)).toHaveCount(0);
  await expect(page.locator("#attachmentLoading")).toBeHidden();
  await page.evaluate(() => globalThis.__restoreTaskTabAttachmentReads());
});

test("closing a destination tab during a save does not reopen it when switching finishes", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await taskTab(page, "task-1").click();
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const save = backend.saveWorkspaceIndex.bind(backend);
    let first = true;
    globalThis.__taskTabDestinationSave = { started: false, settled: false };
    backend.saveWorkspaceIndex = async (state) => {
      const gated = first;
      if (gated) {
        first = false;
        globalThis.__taskTabDestinationSave.started = true;
        await new Promise((resolve) => { globalThis.__releaseTaskTabDestinationSave = resolve; });
      }
      const result = await save(state);
      if (gated) setTimeout(() => { globalThis.__taskTabDestinationSave.settled = true; }, 0);
      return result;
    };
  });
  const draft = "目标标签关闭之后仍应安全留在任务 A 的说明";
  await page.locator("#detailNotes").fill(draft);
  await taskTab(page, "task-2").click();
  await page.waitForFunction(() => globalThis.__taskTabDestinationSave.started);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await closeTaskTab(page, "task-2").click();
  await expect(taskTab(page, "task-2")).toHaveCount(0);
  await page.evaluate(() => globalThis.__releaseTaskTabDestinationSave());
  await page.waitForFunction(() => globalThis.__taskTabDestinationSave.settled);
  await expect(page.locator("#overviewSaveStatus")).toHaveText("已保存到本地");
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(taskTab(page, "task-2")).toHaveCount(0);
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  await expect(page.locator("#detailNotes")).toHaveValue(draft);
  expect((await savedTask(page, "task-1")).notes).toBe(draft);
  await expect(page.locator('.task-item[data-id="task-2"]')).toBeVisible();
});

test("edits during the final workspace write are saved before switching task tabs", async ({ page }) => {
  await openTaskRow(page, "task-2", secondaryTitle);
  await taskTab(page, "task-1").click();
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTitle);
  const draft = "在最后一次写盘等待期间继续输入的新说明";
  await page.evaluate((draft) => {
    const backend = globalThis.__workspaceBackendForTests;
    const save = backend.saveWorkspaceIndex.bind(backend);
    let first = true;
    globalThis.__taskTabFinalWrite = { started: false, draftStarted: false };
    backend.saveWorkspaceIndex = async (state) => {
      if (first) {
        first = false;
        globalThis.__taskTabFinalWrite.started = true;
        await new Promise((resolve) => { globalThis.__releaseTaskTabFinalWrite = resolve; });
      } else if (!globalThis.__taskTabFinalWrite.draftStarted && state.tasks.find((task) => task.id === "task-1")?.notes === draft) {
        globalThis.__taskTabFinalWrite.draftStarted = true;
        await new Promise((resolve) => { globalThis.__releaseTaskTabNewDraftWrite = resolve; });
      }
      return save(state);
    };
  }, draft);
  // This preference write keeps the final persist pending while overview and
  // worklog initially have no edits; persistence deduplicates an unchanged index.
  await page.locator("#themeQuickToggle").click();
  await page.waitForFunction(() => globalThis.__taskTabFinalWrite.started);
  await taskTab(page, "task-2").click();
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await page.evaluate((draft) => {
    const notes = document.querySelector("#detailNotes");
    notes.value = draft;
    notes.dispatchEvent(new Event("input", { bubbles: true }));
    // Release in this task so the 700 ms autosave cannot hide a missed flush.
    globalThis.__releaseTaskTabFinalWrite();
  }, draft);
  await page.waitForFunction(() => globalThis.__taskTabFinalWrite.draftStarted);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailNotes")).toHaveValue(draft);
  expect((await savedTask(page, "task-1")).notes).not.toBe(draft);
  await page.evaluate(() => globalThis.__releaseTaskTabNewDraftWrite());
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#detailTitle")).toHaveValue(secondaryTitle);
  expect((await savedTask(page, "task-1")).notes).toBe(draft);
  expect((await savedTask(page, "task-2")).notes).toBe("");
});
