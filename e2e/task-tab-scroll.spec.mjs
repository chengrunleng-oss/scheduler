import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

const taskTab = (page, id) => page.locator(`.open-task-tab[data-task-tab-id="${id}"]`);
const source = (page) => page.locator("#worklogEditor .markdown-source");
const preview = (page) => page.locator("#worklogEditor .markdown-preview");
const history = (page) => page.locator("#worklogHistory");

async function nextFrames(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function openTask(page, id) {
  const tab = taskTab(page, id);
  if (await tab.count()) await tab.click();
  else await page.locator(`.task-item[data-id="${id}"] .task-main`).click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

async function seedRecords(page, { histories = false, image = false } = {}) {
  return page.evaluate(async ({ histories, image }) => {
    const backend = globalThis.__workspaceBackendForTests;
    const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const now = new Date();
    const records = {};
    for (const [taskId, label] of [["task-1", "任务 A"], ["task-2", "任务 B"]]) {
      let imageMarkdown = "";
      if (image && taskId === "task-1") {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="900"><rect width="800" height="900" fill="teal"/></svg>';
        const attachment = await backend.putAttachment(taskId, new File([svg], "阅读位置示意图.svg", { type: "image/svg+xml" }));
        imageMarkdown = `![阅读位置示意图](attachment:${attachment.id})\n\n`;
      }
      const contentMarkdown = imageMarkdown + Array.from({ length: 64 }, (_, index) =>
        `## ${label} 第 ${index + 1} 节\n\n这是第 ${index + 1} 节的阅读内容，切换标签后应当回到原来的阅读位置。\n\n- 已确认的结论\n- 下一步安排\n`).join("\n");
      records[taskId] = await backend.saveWorkLog({ taskId, workDate: iso(now), contentMarkdown, progressPercent: 35 });
      if (histories) {
        for (let offset = 1; offset <= 22; offset += 1) {
          const date = new Date(now);
          date.setDate(date.getDate() - offset);
          await backend.saveWorkLog({ taskId, workDate: iso(date), contentMarkdown: `${label} 第 ${offset} 天的历史记录`, progressPercent: offset }, date.getTime());
        }
      }
    }
    return records;
  }, { histories, image });
}

async function waitForRecord(page, record) {
  await expect(source(page)).toHaveValue(record.contentMarkdown);
  await expect(preview(page).locator("h2")).toHaveCount(64);
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", record.id);
  await nextFrames(page);
}

async function setReadingPosition(page, sourceRatio, historyRatio = 0) {
  await source(page).evaluate((element, ratio) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * ratio;
  }, sourceRatio);
  await history(page).evaluate((element, ratio) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * ratio;
  }, historyRatio);
  await nextFrames(page);
  await expect.poll(() => preview(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
  await nextFrames(page);
  return page.evaluate(() => ({
    source: document.querySelector("#worklogEditor .markdown-source").scrollTop,
    preview: document.querySelector("#worklogEditor .markdown-preview").scrollTop,
    history: document.querySelector("#worklogHistory").scrollTop,
  }));
}

async function expectReadingPosition(page, position) {
  for (const [name, locator] of [["source", source(page)], ["preview", preview(page)], ["history", history(page)]]) {
    await expect.poll(async () => Math.abs(await locator.evaluate((element) => element.scrollTop) - position[name]), {
      message: `${name} should return to the position saved for this task`,
    }).toBeLessThanOrEqual(3);
  }
}

async function delayNextPreview(page, recordId, allReads = false) {
  await page.evaluate(({ id, allReads }) => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.readWorkLogAttachment.bind(backend);
    let release;
    let delayed = false;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.__scrollPreviewDelay = { started: false, settled: false, reads: 0 };
    backend.readWorkLogAttachment = async (...args) => {
      const blob = await original(...args);
      if (args[0] === id && (!delayed || allReads)) {
        delayed = true;
        globalThis.__scrollPreviewDelay.started = true;
        globalThis.__scrollPreviewDelay.reads += 1;
        await gate;
        setTimeout(() => { globalThis.__scrollPreviewDelay.settled = true; }, 0);
      }
      return blob;
    };
    globalThis.__releaseScrollPreview = () => { backend.readWorkLogAttachment = original; release(); };
  }, { id: recordId, allReads });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("task-tab-scroll-workspace", { recursive: true }); }
      catch (error) { if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error; }
      return root.getDirectoryHandle("task-tab-scroll-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(() => {
    const state = globalThis.__createDefaultStateForTests();
    state.tasks.forEach((task, index) => {
      task.notes = Array.from({ length: 80 }, (_, line) => `任务 ${index + 1} 的第 ${line + 1} 行说明。`).join("\n");
    });
    localStorage.setItem("task-workbench-state-v5", JSON.stringify(state));
  });
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupImport").click();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await openTask(page, "task-1");
});

test("task tabs restore independent Markdown and record-list reading positions", async ({ page }) => {
  const records = await seedRecords(page, { histories: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  const first = await setReadingPosition(page, 0.46, 0.52);
  expect(first.history).toBeGreaterThan(100);

  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await expect(source(page)).toHaveJSProperty("scrollTop", 0);
  await expect(history(page)).toHaveJSProperty("scrollTop", 0);
  const second = await setReadingPosition(page, 0.73, 0.28);
  expect(Math.abs(first.source - second.source)).toBeGreaterThan(100);

  for (let round = 0; round < 2; round += 1) {
    await openTask(page, "task-1");
    await waitForRecord(page, records["task-1"]);
    await expectReadingPosition(page, first);
    await openTask(page, "task-2");
    await waitForRecord(page, records["task-2"]);
    await expectReadingPosition(page, second);
  }
});

test("each task keeps its overview scroll position when switching tabs", async ({ page }) => {
  await nextFrames(page);
  const fields = page.locator("#overviewPanel .detail-fields");
  const first = await fields.evaluate((element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.65;
    return element.scrollTop;
  });
  expect(first).toBeGreaterThan(100);
  await openTask(page, "task-2");
  await expect(fields).toHaveJSProperty("scrollTop", 0);
  const second = await fields.evaluate((element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.3;
    return element.scrollTop;
  });
  await openTask(page, "task-1");
  await expect.poll(async () => Math.abs(await fields.evaluate((element) => element.scrollTop) - first)).toBeLessThanOrEqual(3);
  await openTask(page, "task-2");
  await expect.poll(async () => Math.abs(await fields.evaluate((element) => element.scrollTop) - second)).toBeLessThanOrEqual(3);
});

test("task tabs keep the current fullscreen mode and their independent reading positions", async ({ page }) => {
  const records = await seedRecords(page, { histories: true });
  const shell = page.locator("#appShell");
  const fullscreen = page.locator("#detailFullscreen");
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await openTask(page, "task-1");
  await waitForRecord(page, records["task-1"]);
  await fullscreen.click();
  await expect(shell).toHaveClass(/workspace-full/);
  await nextFrames(page);
  const first = await setReadingPosition(page, 0.62, 0.53);
  await openTask(page, "task-2");
  await expect(shell).toHaveClass(/workspace-full/);
  await waitForRecord(page, records["task-2"]);
  const second = await setReadingPosition(page, 0.37, 0.26);

  for (let round = 0; round < 2; round += 1) {
    await openTask(page, "task-1");
    await expect(shell).toHaveClass(/workspace-full/);
    await expect(fullscreen).toHaveAttribute("aria-pressed", "true");
    await waitForRecord(page, records["task-1"]);
    await expectReadingPosition(page, first);
    await openTask(page, "task-2");
    await expect(shell).toHaveClass(/workspace-full/);
    await expect(fullscreen).toHaveAttribute("aria-pressed", "true");
    await waitForRecord(page, records["task-2"]);
    await expectReadingPosition(page, second);
  }
});

test("switching workspace pages preserves the current record and history scroll", async ({ page }) => {
  const records = await seedRecords(page, { histories: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  const saved = await setReadingPosition(page, 0.61, 0.47);
  await page.locator("#overviewTab").click();
  await expect(page.locator("#overviewPanel")).toBeVisible();
  await page.locator("#attachmentsTab").click();
  await expect(page.locator("#attachmentsPanel")).toBeVisible();
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  await expectReadingPosition(page, saved);
});

test("a delayed initial preview restores its reading position after attachment rendering completes", async ({ page }) => {
  const records = await seedRecords(page, { image: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  await expect.poll(() => preview(page).locator("img").evaluate((image) => image.complete && image.naturalHeight > 0)).toBe(true);
  const saved = await setReadingPosition(page, 0.55);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await delayNextPreview(page, records["task-1"].id);
  await openTask(page, "task-1");
  await page.waitForFunction(() => globalThis.__scrollPreviewDelay.started);
  await expect(preview(page).locator("img")).toHaveCount(0);
  await page.evaluate(() => globalThis.__releaseScrollPreview());
  await waitForRecord(page, records["task-1"]);
  await expect.poll(() => preview(page).locator("img").evaluate((image) => image.complete && image.naturalHeight > 0)).toBe(true);
  await expectReadingPosition(page, saved);
});

test("scrolling while a preview is delayed keeps the newly chosen reading position", async ({ page }) => {
  const records = await seedRecords(page, { image: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  const saved = await setReadingPosition(page, 0.55);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await delayNextPreview(page, records["task-1"].id);
  await openTask(page, "task-1");
  await page.waitForFunction(() => globalThis.__scrollPreviewDelay.started);
  await source(page).hover();
  await page.mouse.wheel(0, 400);
  await nextFrames(page);
  const chosen = await source(page).evaluate((element) => element.scrollTop);
  expect(Math.abs(chosen - saved.source)).toBeGreaterThan(100);
  await page.evaluate(() => globalThis.__releaseScrollPreview());
  await waitForRecord(page, records["task-1"]);
  await expect.poll(async () => Math.abs(await source(page).evaluate((element) => element.scrollTop) - chosen)).toBeLessThanOrEqual(3);
  // A later image load or resize must not bring back the superseded saved view.
  await page.setViewportSize({ width: 1440, height: 860 });
  await nextFrames(page);
  await expect.poll(async () => Math.abs(await source(page).evaluate((element) => element.scrollTop) - chosen)).toBeLessThanOrEqual(3);
});

test("narrow task tabs restore each record list's horizontal position", async ({ page }) => {
  const records = await seedRecords(page, { histories: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  // Open both tabs before the narrow layout covers the task tree.
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await openTask(page, "task-1");
  await waitForRecord(page, records["task-1"]);
  await page.setViewportSize({ width: 480, height: 900 });
  await nextFrames(page);
  await expect(history(page)).toHaveCSS("display", "flex");

  const setPosition = (ratio) => history(page).evaluate((element, ratio) => {
    element.scrollLeft = (element.scrollWidth - element.clientWidth) * ratio;
    return element.scrollLeft;
  }, ratio);
  const first = await setPosition(0.64);
  expect(first).toBeGreaterThan(100);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await expect(history(page)).toHaveJSProperty("scrollLeft", 0);
  const second = await setPosition(0.28);
  expect(Math.abs(first - second)).toBeGreaterThan(100);

  for (const [taskId, position] of [["task-1", first], ["task-2", second]]) {
    await openTask(page, taskId);
    await waitForRecord(page, records[taskId]);
    await expect.poll(async () => Math.abs(await history(page).evaluate((element) => element.scrollLeft) - position)).toBeLessThanOrEqual(3);
  }
});

test("autosave keeps the latest record-list position while history reloads", async ({ page }) => {
  const records = await seedRecords(page, { histories: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  await expect(history(page).locator(".worklog-history-item")).toHaveCount(23);
  await history(page).evaluate((element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.4;
    element.firstElementChild.dataset.beforeAutosave = "true";
  });
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.listWorkLogs.bind(backend);
    let delayed = false;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.__scrollHistoryReloadStarted = false;
    backend.listWorkLogs = async (...args) => {
      const records = await original(...args);
      if (!delayed && args[0] === "task-1") {
        delayed = true;
        globalThis.__scrollHistoryReloadStarted = true;
        await gate;
      }
      return records;
    };
    globalThis.__releaseScrollHistoryReload = () => { backend.listWorkLogs = original; release(); };
  });
  const updated = `自动保存后的记录摘要\n\n${records["task-1"].contentMarkdown}`;
  await source(page).fill(updated);
  await page.waitForFunction(() => globalThis.__scrollHistoryReloadStarted);
  await expect(history(page).locator("[data-before-autosave]")).toHaveCount(1);
  const latest = await history(page).evaluate((element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.73;
    return element.scrollTop;
  });
  expect(latest).toBeGreaterThan(100);
  await page.evaluate(() => globalThis.__releaseScrollHistoryReload());
  await expect(history(page).locator("[data-before-autosave]")).toHaveCount(0);
  await expect(history(page).locator(".worklog-history-item")).toHaveCount(23);
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存");
  await expect.poll(async () => Math.abs(await history(page).evaluate((element) => element.scrollTop) - latest)).toBeLessThanOrEqual(3);
  const saved = await page.evaluate(async (record) => globalThis.__workspaceBackendForTests.getWorkLog("task-1", record.workDate, record.id), records["task-1"]);
  expect(saved.contentMarkdown).toBe(updated);
});

test("task tabs retain independent scroll positions in long attachment root lists", async ({ page }) => {
  const firstFiles = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const firstFiles = {};
    for (const [taskId, label] of [["task-1", "任务 A"], ["task-2", "任务 B"]]) {
      for (let index = 1; index <= 28; index += 1) {
        const file = await backend.putAttachment(taskId, new File([`${label} 的附件 ${index}`], `${label} 附件 ${String(index).padStart(2, "0")}.txt`, { type: "text/plain" }));
        firstFiles[taskId] ??= file.id;
      }
    }
    return firstFiles;
  });
  const panel = page.locator("#attachmentsPanel");
  const waitForAttachments = async (taskId) => {
    await expect(panel).toBeVisible();
    await expect(page.locator(`#attachmentList [data-attachment-id="${firstFiles[taskId]}"]`)).toHaveCount(1);
    await expect(page.locator("#attachmentList .attachment-row")).toHaveCount(28);
    await nextFrames(page);
  };
  const setPosition = (ratio) => panel.evaluate((element, ratio) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * ratio;
    return element.scrollTop;
  }, ratio);
  await page.locator("#attachmentsTab").click();
  await waitForAttachments("task-1");
  const first = await setPosition(0.72);
  expect(first).toBeGreaterThan(100);
  await openTask(page, "task-2");
  await waitForAttachments("task-2");
  await expect(panel).toHaveJSProperty("scrollTop", 0);
  const second = await setPosition(0.31);
  expect(Math.abs(first - second)).toBeGreaterThan(100);

  for (let round = 0; round < 2; round += 1) {
    for (const [taskId, position] of [["task-1", first], ["task-2", second]]) {
      await openTask(page, taskId);
      await waitForAttachments(taskId);
      await expect.poll(async () => Math.abs(await panel.evaluate((element) => element.scrollTop) - position)).toBeLessThanOrEqual(3);
    }
  }
});

test("switching away from an unfinished preview restore keeps its original reading position", async ({ page }) => {
  const records = await seedRecords(page, { image: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  await expect.poll(() => preview(page).locator("img").evaluate((image) => image.complete && image.naturalHeight > 0)).toBe(true);
  const first = await setReadingPosition(page, 0.59);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  const second = await setReadingPosition(page, 0.27);

  await delayNextPreview(page, records["task-1"].id);
  await openTask(page, "task-1");
  await page.waitForFunction(() => globalThis.__scrollPreviewDelay.started);
  await expect(preview(page).locator("h2")).toHaveCount(0);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await expectReadingPosition(page, second);
  // The next render can complete even while the older, now destroyed editor waits.
  await openTask(page, "task-1");
  await waitForRecord(page, records["task-1"]);
  await expectReadingPosition(page, first);
  await page.evaluate(() => globalThis.__releaseScrollPreview());
  await page.waitForFunction(() => globalThis.__scrollPreviewDelay.settled);
  await nextFrames(page);
  await expectReadingPosition(page, first);
});

test("a collapsed preview preserves its reading position across task tabs and expansion", async ({ page }) => {
  const records = await seedRecords(page);
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  await setReadingPosition(page, 0.48);
  // Make the preview the last pane scrolled, which must not become zero when hidden.
  await preview(page).hover();
  await page.mouse.wheel(0, 320);
  await nextFrames(page);
  const saved = await page.evaluate(() => ({
    source: document.querySelector("#worklogEditor .markdown-source").scrollTop,
    preview: document.querySelector("#worklogEditor .markdown-preview").scrollTop,
    history: document.querySelector("#worklogHistory").scrollTop,
  }));
  const toggle = page.locator("#worklogEditor [data-preview-toggle]");
  await toggle.click();
  await expect(preview(page)).toBeHidden();
  await expect.poll(async () => Math.abs(await source(page).evaluate((element) => element.scrollTop) - saved.source)).toBeLessThanOrEqual(3);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await expect(preview(page)).toBeVisible();
  await openTask(page, "task-1");
  await expect(source(page)).toHaveValue(records["task-1"].contentMarkdown);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(preview(page)).toBeHidden();
  await expect.poll(async () => Math.abs(await source(page).evaluate((element) => element.scrollTop) - saved.source)).toBeLessThanOrEqual(3);
  await toggle.click();
  await expect(preview(page)).toBeVisible();
  await waitForRecord(page, records["task-1"]);
  await expectReadingPosition(page, saved);
});

test("collapsing and expanding an unfinished preview restore preserves both saved positions", async ({ page }) => {
  const records = await seedRecords(page, { image: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  await expect.poll(() => preview(page).locator("img").evaluate((image) => image.complete && image.naturalHeight > 0)).toBe(true);
  const saved = await setReadingPosition(page, 0.52);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);

  // Expanding starts another render; keep every attempt behind the same gate.
  await delayNextPreview(page, records["task-1"].id, true);
  await openTask(page, "task-1");
  await page.waitForFunction(() => globalThis.__scrollPreviewDelay.started);
  await expect(preview(page).locator("h2")).toHaveCount(0);
  const toggle = page.locator("#worklogEditor [data-preview-toggle]");
  await toggle.click();
  await expect(preview(page)).toBeHidden();
  await nextFrames(page);
  await expect.poll(async () => Math.abs(await source(page).evaluate((element) => element.scrollTop) - saved.source)).toBeLessThanOrEqual(3);
  await toggle.click();
  await expect(preview(page)).toBeVisible();
  await page.waitForFunction(() => globalThis.__scrollPreviewDelay.reads >= 2);
  await expect(preview(page).locator("h2")).toHaveCount(0);
  await page.evaluate(() => globalThis.__releaseScrollPreview());
  await waitForRecord(page, records["task-1"]);
  await expect.poll(() => preview(page).locator("img").evaluate((image) => image.complete && image.naturalHeight > 0)).toBe(true);
  await expectReadingPosition(page, saved);
});

test("a pending preview follows a new source position chosen while it is collapsed", async ({ page }) => {
  const records = await seedRecords(page, { image: true });
  await page.locator("#worklogTab").click();
  await waitForRecord(page, records["task-1"]);
  await expect.poll(() => preview(page).locator("img").evaluate((image) => image.complete && image.naturalHeight > 0)).toBe(true);
  // Establish the expected corresponding preview position using the complete document.
  const later = await setReadingPosition(page, 0.66);
  const saved = await setReadingPosition(page, 0.34);
  expect(later.source - saved.source).toBeGreaterThan(100);
  await openTask(page, "task-2");
  await waitForRecord(page, records["task-2"]);
  await delayNextPreview(page, records["task-1"].id, true);
  await openTask(page, "task-1");
  await page.waitForFunction(() => globalThis.__scrollPreviewDelay.started);
  await expect(preview(page).locator("h2")).toHaveCount(0);
  const toggle = page.locator("#worklogEditor [data-preview-toggle]");
  await toggle.click();
  await expect(preview(page)).toBeHidden();
  await nextFrames(page);
  await expect.poll(async () => Math.abs(await source(page).evaluate((element) => element.scrollTop) - saved.source)).toBeLessThanOrEqual(3);
  const current = await source(page).evaluate((element) => element.scrollTop);
  await source(page).hover();
  await page.mouse.wheel(0, later.source - current);
  await nextFrames(page);
  await expect.poll(async () => Math.abs(await source(page).evaluate((element) => element.scrollTop) - later.source)).toBeLessThanOrEqual(3);
  await toggle.click();
  await expect(preview(page)).toBeVisible();
  await page.waitForFunction(() => globalThis.__scrollPreviewDelay.reads >= 2);
  await expect(preview(page).locator("h2")).toHaveCount(0);
  await page.evaluate(() => globalThis.__releaseScrollPreview());
  await waitForRecord(page, records["task-1"]);
  await expect.poll(() => preview(page).locator("img").evaluate((image) => image.complete && image.naturalHeight > 0)).toBe(true);
  await expectReadingPosition(page, later);
});
