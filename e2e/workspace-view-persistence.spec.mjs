import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

const taskTab = (page, id) => page.locator(`.open-task-tab[data-task-tab-id="${id}"]`);
const source = (page) => page.locator("#worklogEditor .markdown-source");
const preview = (page) => page.locator("#worklogEditor .markdown-preview");
const history = (page) => page.locator("#worklogHistory");

async function ready(page) {
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
}

async function nextFrames(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function openTask(page, id) {
  const tab = taskTab(page, id);
  if (await tab.isVisible()) await tab.click();
  else await page.locator(`.task-item[data-id="${id}"] .task-main`).click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  // Read after the panel reaches its actual dimensions, as a user would.
  // Scrolling mid-transition can be clamped when the flex layout settles.
  await page.locator("#taskDetail").evaluate(async (panel) => {
    const elements = [document.querySelector("#appShell"), panel].filter(Boolean);
    for (const element of elements) void element.offsetWidth;
    const animations = elements.flatMap((element) => element.getAnimations())
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
    await Promise.all(animations.map((animation) => animation.finished.catch(() => {})));
  });
}

async function chooseDirectory(page, name, create = false) {
  await page.evaluate((name) => localStorage.setItem("__persistenceTestDirectory", name), name);
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  const confirm = page.locator(create ? "#workspaceSetupImport" : "#confirmOk");
  await Promise.all([page.waitForEvent("load"), confirm.click()]);
  await ready(page);
}

async function reopenPage(page, context) {
  const url = page.url();
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(url);
  await ready(reopened);
  return reopened;
}

async function seedRecords(page, { long = false, histories = false } = {}) {
  return page.evaluate(async ({ long, histories }) => {
    const backend = globalThis.__workspaceBackendForTests;
    const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const now = new Date();
    const previous = new Date(now);
    previous.setDate(previous.getDate() - 1);
    const content = long ? Array.from({ length: 64 }, (_, index) =>
      `## 阅读位置第 ${index + 1} 节\n\n关闭页面后也要回到这一段工作记录。\n\n- 已完成的工作\n- 下一步计划\n`).join("\n") : "用户选择的旧记录";
    const selected = await backend.saveWorkLog({ taskId: "task-1", workDate: iso(previous), contentMarkdown: content, progressPercent: 35 }, previous.getTime());
    const current = await backend.saveWorkLog({ taskId: "task-1", workDate: iso(now), contentMarkdown: "列表最上面的当前记录", progressPercent: 50 });
    const other = await backend.saveWorkLog({ taskId: "task-2", workDate: iso(now), contentMarkdown: "另一个任务的记录", progressPercent: 75 });
    if (histories) {
      for (let offset = 2; offset <= 24; offset += 1) {
        const date = new Date(now);
        date.setDate(date.getDate() - offset);
        await backend.saveWorkLog({ taskId: "task-1", workDate: iso(date), contentMarkdown: `第 ${offset} 天的历史记录`, progressPercent: offset }, date.getTime());
      }
    }
    return { selected, current, other };
  }, { long, histories });
}

async function selectRecord(page, record) {
  await page.locator(`.worklog-history-item[data-worklog-id="${record.id}"] .history-date`).click();
  await expectRecord(page, record);
}

async function expectRecord(page, record) {
  await expect(source(page)).toHaveValue(record.contentMarkdown);
  await expect(page.locator("#worklogDate")).toHaveValue(record.workDate);
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", record.id);
}

async function scrollToRatio(locator, ratio) {
  return locator.evaluate((element, ratio) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * ratio;
    return element.scrollTop;
  }, ratio);
}

async function expectScroll(locator, top) {
  await expect.poll(async () => Math.abs(await locator.evaluate((element) => element.scrollTop) - top)).toBeLessThanOrEqual(3);
}

async function expectStoredPositions(page, taskId, expected) {
  const key = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle(localStorage.getItem("__persistenceTestDirectory") ?? "workspace-view-persistence");
    const index = JSON.parse(await (await directory.getFileHandle("workspace.json")).getFile().then((file) => file.text()));
    return `task-workbench-view-v1:${encodeURIComponent(index.workspaceId)}`;
  });
  await expect.poll(() => page.evaluate(({ key, taskId, expected }) => {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    const view = saved?.taskViews?.find(([id]) => id === taskId)?.[1];
    const positions = {
      source: view?.worklog?.editor?.state?.source?.top,
      preview: view?.worklog?.editor?.state?.preview?.top,
      history: view?.worklog?.history?.top,
      overview: view?.overview?.top,
      attachments: view?.attachments?.position?.top,
    };
    return Math.max(...Object.entries(expected).map(([name, top]) =>
      typeof positions[name] === "number" ? Math.abs(positions[name] - top) : 1_000_000));
  }, { key, taskId, expected }), { message: "the final reading position should reach persistent storage before the page is closed" }).toBeLessThanOrEqual(3);
}

test.beforeEach(async ({ context, page }) => {
  // Each test owns a fresh context. Preserve this directory on subsequent visits
  // so reloads and a replacement page exercise the saved real directory handle.
  await context.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(localStorage.getItem("__persistenceTestDirectory") ?? "workspace-view-persistence", { create: true });
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(() => {
    const state = globalThis.__createDefaultStateForTests();
    state.tasks.forEach((task, index) => {
      task.notes = Array.from({ length: 80 }, (_, line) => `任务 ${index + 1} 的第 ${line + 1} 行背景信息。`).join("\n");
    });
    localStorage.setItem("task-workbench-state-v5", JSON.stringify(state));
  });
  await chooseDirectory(page, "workspace-view-persistence", true);
});

test("a selected historical record and source, preview, and history positions survive reload and closing the page", async ({ page, context }) => {
  const { selected } = await seedRecords(page, { long: true, histories: true });
  await openTask(page, "task-1");
  await page.locator("#worklogTab").click();
  await selectRecord(page, selected);
  await expect(preview(page).locator("h2")).toHaveCount(64);
  await scrollToRatio(source(page), 0.57);
  await scrollToRatio(history(page), 0.48);
  await nextFrames(page);
  await expect.poll(() => preview(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
  const position = {
    source: await source(page).evaluate((element) => element.scrollTop),
    preview: await preview(page).evaluate((element) => element.scrollTop),
    history: await history(page).evaluate((element) => element.scrollTop),
  };
  expect(position.history).toBeGreaterThan(100);
  await expectStoredPositions(page, "task-1", position);
  await page.reload();
  await ready(page);
  for (const reopen of [false, true]) {
    if (reopen) {
      await expectStoredPositions(page, "task-1", position);
      page = await reopenPage(page, context);
    }
    await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
    await expectRecord(page, selected);
    await expect(preview(page).locator("h2")).toHaveCount(64);
    await expectScroll(source(page), position.source);
    await expectScroll(preview(page), position.preview);
    await expectScroll(history(page), position.history);
  }
});

test("opened task pages retain their independent records and a missing saved record falls back to the first remaining record", async ({ page }) => {
  const { current } = await seedRecords(page);
  const first = await page.evaluate(async (current) => {
    return globalThis.__workspaceBackendForTests.saveWorkLog({ taskId: "task-1", workDate: current.workDate, contentMarkdown: "明确选择的第二条独立记录", progressPercent: 65 });
  }, current);
  await openTask(page, "task-1");
  await page.locator("#worklogTab").click();
  await selectRecord(page, first);
  await openTask(page, "task-2");
  await page.locator("#attachmentsTab").click();
  await page.reload();
  await ready(page);
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(2);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#attachmentsPanel")).toBeVisible();
  await openTask(page, "task-1");
  await expect(page.locator("#worklogPanel")).toBeVisible();
  await expectRecord(page, first);
  await page.evaluate(async (id) => {
    const backend = globalThis.__workspaceBackendForTests;
    await backend.deleteWorkLog(id);
    await backend.purgeWorkLog(id);
  }, first.id);
  await page.reload();
  await ready(page);
  await expectRecord(page, current);
  await expect(page.locator(".worklog-history-item").first()).toHaveAttribute("data-worklog-id", current.id);
});

test("overview page and its reading position survive reopening the browser page", async ({ page, context }) => {
  await openTask(page, "task-1");
  const fields = page.locator("#overviewPanel .detail-fields");
  const top = await scrollToRatio(fields, 0.64);
  expect(top).toBeGreaterThan(100);
  await expectStoredPositions(page, "task-1", { overview: top });
  page = await reopenPage(page, context);
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#overviewPanel")).toBeVisible();
  await expectScroll(page.locator("#overviewPanel .detail-fields"), top);
});

test("explicitly closed task tabs and a closed workspace stay closed after reload", async ({ page }) => {
  await openTask(page, "task-1");
  await openTask(page, "task-2");
  await page.locator('.open-task-tab-close[data-close-task-tab="task-1"]').click();
  await expect(taskTab(page, "task-1")).toHaveCount(0);
  await page.reload();
  await ready(page);
  await expect(taskTab(page, "task-1")).toHaveCount(0);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await page.locator("#detailClose").click();
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await page.reload();
  await ready(page);
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await expect(taskTab(page, "task-1")).toHaveCount(0);
  await openTask(page, "task-2");
  await page.locator('.open-task-tab-close[data-close-task-tab="task-2"]').click();
  await page.reload();
  await ready(page);
  await expect(page.locator("#openTaskTabs .open-task-tab")).toHaveCount(0);
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
});

test("invalid saved view data does not prevent opening the workspace", async ({ page, context }) => {
  await openTask(page, "task-1");
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).find((key) => key.startsWith("task-workbench-view-v1:")) ?? null)).not.toBeNull();
  const key = await page.evaluate(() => Object.keys(localStorage).find((key) => key.startsWith("task-workbench-view-v1:")));
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await context.addInitScript((key) => {
    if (localStorage.getItem("__corruptNextPersistenceView") === "true") {
      localStorage.setItem(key, "{invalid saved view");
      localStorage.removeItem("__corruptNextPersistenceView");
    }
  }, key);
  await page.evaluate(() => localStorage.setItem("__corruptNextPersistenceView", "true"));
  await page.reload();
  await ready(page);
  await openTask(page, "task-1");
  await expect(page.locator("#detailTitle")).toHaveValue("确定今天最重要的一件事");
  await page.locator("#worklogTab").click();
  await expect(source(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test("an attachment subfolder and its list position survive reload and a replacement page", async ({ page, context }) => {
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    for (let index = 1; index <= 28; index += 1) {
      await backend.putAttachment("task-1", new File([`资料 ${index}`], `资料/第${String(index).padStart(2, "0")}份.txt`, { type: "text/plain" }));
    }
  });
  await openTask(page, "task-1");
  await page.locator("#attachmentsTab").click();
  await page.getByRole("button", { name: "打开文件夹 资料", exact: true }).click();
  await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(28);
  const top = await scrollToRatio(page.locator("#attachmentsPanel"), 0.66);
  expect(top).toBeGreaterThan(100);
  await expectStoredPositions(page, "task-1", { attachments: top });
  await page.reload();
  await ready(page);
  for (const reopen of [false, true]) {
    if (reopen) {
      await expectStoredPositions(page, "task-1", { attachments: top });
      page = await reopenPage(page, context);
    }
    await expect(page.locator("#attachmentsPanel")).toBeVisible();
    await expect(page.locator("#attachmentBreadcrumb")).toContainText("资料");
    await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(28);
    await expectScroll(page.locator("#attachmentsPanel"), top);
  }
});

test("different local workspaces restore separate task selections even when task IDs match", async ({ page }) => {
  const { current } = await seedRecords(page);
  await openTask(page, "task-1");
  await page.locator("#worklogTab").click();
  await expectRecord(page, current);
  await chooseDirectory(page, "workspace-view-persistence-other", true);
  await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
  await openTask(page, "task-2");
  await page.locator("#attachmentsTab").click();
  await chooseDirectory(page, "workspace-view-persistence");
  await expect(taskTab(page, "task-1")).toHaveAttribute("aria-selected", "true");
  await expect(taskTab(page, "task-2")).toHaveCount(0);
  await expectRecord(page, current);
  await chooseDirectory(page, "workspace-view-persistence-other");
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect(taskTab(page, "task-1")).toHaveCount(0);
  await expect(page.locator("#attachmentsPanel")).toBeVisible();
});

test("view changes after importing a different workspace identity persist under the current identity and survive reload", async ({ page }) => {
  await openTask(page, "task-1");
  const originalTop = await scrollToRatio(page.locator("#overviewPanel .detail-fields"), 0.26);
  await expectStoredPositions(page, "task-1", { overview: originalTop });
  const identities = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const snapshot = await backend.exportSnapshot();
    const originalId = snapshot.metadata.workspaceId;
    const importedId = crypto.randomUUID();
    await backend.importSnapshot({ ...snapshot, metadata: { ...snapshot.metadata, workspaceId: importedId } });
    return { originalId, importedId };
  });
  await openTask(page, "task-2");
  const top = await scrollToRatio(page.locator("#overviewPanel .detail-fields"), 0.68);
  expect(top).toBeGreaterThan(100);
  await expectStoredPositions(page, "task-2", { overview: top });
  const saved = await page.evaluate(({ originalId, importedId }) => ({
    original: JSON.parse(localStorage.getItem(`task-workbench-view-v1:${encodeURIComponent(originalId)}`)),
    imported: JSON.parse(localStorage.getItem(`task-workbench-view-v1:${encodeURIComponent(importedId)}`)),
  }), identities);
  expect(saved.original.selectedTaskId).toBe("task-1");
  expect(saved.imported.selectedTaskId).toBe("task-2");
  await page.reload();
  await ready(page);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#overviewPanel")).toBeVisible();
  await expectScroll(page.locator("#overviewPanel .detail-fields"), top);
});
