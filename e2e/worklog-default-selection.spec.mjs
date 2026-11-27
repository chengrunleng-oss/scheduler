import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

const source = (page) => page.locator("#worklogEditor .markdown-source");
const taskTab = (page, id) => page.locator(`.open-task-tab[data-task-tab-id="${id}"]`);

async function openTask(page, id) {
  const tab = taskTab(page, id);
  if (await tab.count()) await tab.click();
  else await page.locator(`.task-item[data-id="${id}"] .task-main`).click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

async function expectRecord(page, record) {
  await expect(source(page)).toHaveValue(record.contentMarkdown);
  await expect(page.locator("#worklogDate")).toHaveValue(record.workDate);
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", record.id);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("worklog-default-selection", { recursive: true }); }
      catch (error) { if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error; }
      return root.getDirectoryHandle("worklog-default-selection", { create: true });
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests())));
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupImport").click();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await openTask(page, "task-1");
});

test("the first worklog visit opens the top historical record and excludes recycled records", async ({ page }) => {
  const latest = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const older = new Date(now);
    older.setDate(older.getDate() - 2);
    await backend.saveWorkLog({ taskId: "task-1", workDate: day(older), contentMarkdown: "前天的记录", progressPercent: 10 }, older.getTime());
    const latest = await backend.saveWorkLog({ taskId: "task-1", workDate: day(yesterday), contentMarkdown: "昨天最上面的记录", progressPercent: 35 }, yesterday.getTime());
    const recycled = await backend.saveWorkLog({ taskId: "task-1", workDate: day(now), contentMarkdown: "不应自动选中的回收站记录", progressPercent: 60 });
    await backend.deleteWorkLog(recycled.id);
    return latest;
  });
  await page.locator("#worklogTab").click();
  await expectRecord(page, latest);
  await expect(page.locator(".worklog-history-item").first()).toHaveAttribute("data-worklog-id", latest.id);
  await expect(page.locator("#worklogProgress")).toHaveValue("35");
  expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1")).length)).toBe(2);
});

test("the default worklog follows history order rather than the most recently edited record on the same day", async ({ page }) => {
  const latest = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const first = await backend.saveWorkLog({ taskId: "task-1", workDate: today, contentMarkdown: "先创建的记录", progressPercent: 20 }, now.getTime());
    const latest = await backend.saveWorkLog({ taskId: "task-1", workDate: today, contentMarkdown: "后创建且位于列表最上面的记录", progressPercent: 50 }, now.getTime() + 10);
    await backend.saveWorkLog({ ...first, contentMarkdown: "先创建的记录后来又修改过" }, now.getTime() + 20);
    const dateDefault = await backend.getWorkLog("task-1", today);
    if (dateDefault.id !== first.id) throw new Error("测试数据需要日期查询与历史列表顺序不同");
    return latest;
  });
  await page.locator("#worklogTab").click();
  await expectRecord(page, latest);
  await expect(page.locator(".worklog-history-item").first()).toHaveAttribute("data-worklog-id", latest.id);
});

test("explicit historical and empty-date selections survive page and task switches", async ({ page }) => {
  const seeded = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const now = new Date();
    const previous = new Date(now);
    previous.setDate(previous.getDate() - 1);
    const empty = new Date(now);
    empty.setDate(empty.getDate() - 3);
    const historical = await backend.saveWorkLog({ taskId: "task-1", workDate: day(previous), contentMarkdown: "用户选择的历史记录", progressPercent: 20 }, previous.getTime());
    await backend.saveWorkLog({ taskId: "task-1", workDate: day(now), contentMarkdown: "默认应选的顶部记录", progressPercent: 50 });
    await backend.saveWorkLog({ taskId: "task-2", workDate: day(now), contentMarkdown: "另一任务的记录", progressPercent: 80 });
    return { historical, emptyDate: day(empty) };
  });
  await page.locator("#worklogTab").click();
  await page.locator(`.worklog-history-item[data-worklog-id="${seeded.historical.id}"] .history-date`).click();
  await expectRecord(page, seeded.historical);
  await page.locator("#overviewTab").click();
  await page.locator("#worklogTab").click();
  await expectRecord(page, seeded.historical);
  await openTask(page, "task-2");
  await expect(source(page)).toHaveValue("另一任务的记录");
  await openTask(page, "task-1");
  await expectRecord(page, seeded.historical);

  await page.locator("#worklogDate").evaluate((input, date) => {
    input.value = date;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, seeded.emptyDate);
  await expect(source(page)).toHaveValue("");
  await expect(page.locator("#worklogDate")).toHaveValue(seeded.emptyDate);
  await expect(page.locator(".worklog-history-item.active")).toHaveCount(0);
  await page.locator("#overviewTab").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogDate")).toHaveValue(seeded.emptyDate);
  await expect(source(page)).toHaveValue("");
  await openTask(page, "task-2");
  await expect(source(page)).toHaveValue("另一任务的记录");
  await openTask(page, "task-1");
  await expect(page.locator("#worklogDate")).toHaveValue(seeded.emptyDate);
  await expect(source(page)).toHaveValue("");
  await expect(page.locator(".worklog-history-item.active")).toHaveCount(0);
});

test("an empty task stays empty without implicit writes and can explicitly create a record", async ({ page }) => {
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.saveWorkLog.bind(backend);
    globalThis.__defaultSelectionWorklogWrites = 0;
    backend.saveWorkLog = async (...args) => {
      globalThis.__defaultSelectionWorklogWrites += 1;
      return original(...args);
    };
  });
  await page.locator("#worklogTab").click();
  await expect(source(page)).toHaveValue("");
  await expect(page.locator("#worklogHistory")).toHaveText("暂无记录");
  await page.locator("#overviewTab").click();
  await page.locator("#worklogTab").click();
  await openTask(page, "task-2");
  await expect(source(page)).toHaveValue("");
  await openTask(page, "task-1");
  await expect(source(page)).toHaveValue("");
  expect(await page.evaluate(() => globalThis.__defaultSelectionWorklogWrites)).toBe(0);
  expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-1", true)).length)).toBe(0);

  await page.locator("#newWorklog").click();
  await expect(page.locator(".worklog-history-item.active")).toHaveCount(1);
  const records = await page.evaluate(() => globalThis.__workspaceBackendForTests.listWorkLogs("task-1", true));
  expect(records).toHaveLength(1);
  expect(records[0].contentMarkdown).toBe("");
  await expectRecord(page, records[0]);
  expect(await page.evaluate(() => globalThis.__defaultSelectionWorklogWrites)).toBe(1);
});

test("a delayed first history read cannot replace another task's selected record", async ({ page }) => {
  const other = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    await backend.saveWorkLog({ taskId: "task-1", workDate: day(yesterday), contentMarkdown: "迟到的首次历史查询", progressPercent: 25 }, yesterday.getTime());
    const other = await backend.saveWorkLog({ taskId: "task-2", workDate: day(now), contentMarkdown: "切换后应保持的另一任务记录", progressPercent: 75 });
    const original = backend.listWorkLogs.bind(backend);
    let release;
    let delayed = false;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.__defaultSelectionHistoryDelay = { started: false, settled: false };
    backend.listWorkLogs = async (...args) => {
      const records = await original(...args);
      if (!delayed && args[0] === "task-1") {
        delayed = true;
        globalThis.__defaultSelectionHistoryDelay.started = true;
        await gate;
        setTimeout(() => { globalThis.__defaultSelectionHistoryDelay.settled = true; }, 0);
      }
      return records;
    };
    globalThis.__releaseDefaultSelectionHistory = () => { backend.listWorkLogs = original; release(); };
    return other;
  });
  await page.locator("#worklogTab").click();
  await page.waitForFunction(() => globalThis.__defaultSelectionHistoryDelay.started);
  await openTask(page, "task-2");
  await expectRecord(page, other);
  await page.evaluate(() => globalThis.__releaseDefaultSelectionHistory());
  await page.waitForFunction(() => globalThis.__defaultSelectionHistoryDelay.settled);
  await expect(taskTab(page, "task-2")).toHaveAttribute("aria-selected", "true");
  await expectRecord(page, other);
  await expect(page.locator("#worklogProgress")).toHaveValue("75");
});
