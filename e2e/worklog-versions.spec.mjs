import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("worklog-versions-ui", { recursive: true }); }
      catch (error) { if (error.name !== "NotFoundError") throw error; }
      return root.getDirectoryHandle("worklog-versions-ui", { create: true });
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests())));
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupImport").click();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.getByRole("listitem", { name: /确定今天最重要的一件事/ }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toBeVisible();
});

async function records(page, includeDeleted = false) {
  return page.evaluate((include) => globalThis.__workspaceBackendForTests.listWorkLogs("task-1", include), includeDeleted);
}

async function write(page, text, taskId = "task-1") {
  const editor = page.locator("#worklogEditor .markdown-source");
  await editor.fill(text);
  await editor.press("Control+s");
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存");
  // Saving publishes its status before the asynchronously rebuilt history selects the child.
  await expect.poll(() => page.evaluate(async ({ text, taskId }) => {
    const activeId = document.querySelector(".worklog-history-item.active")?.dataset.worklogId;
    const saved = (await globalThis.__workspaceBackendForTests.listWorkLogs(taskId)).find((record) => record.id === activeId);
    return saved?.contentMarkdown === text;
  }, { text, taskId })).toBe(true);
  await expect(editor).toBeEditable();
}

async function seedSelectionRecords(page) {
  return page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const now = new Date();
    const previousDay = new Date(now);
    previousDay.setDate(previousDay.getDate() - 1);
    const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const older = await backend.saveWorkLog({ taskId: "task-1", workDate: day(previousDay), contentMarkdown: "较早记录", progressPercent: null }, previousDay.getTime());
    const current = await backend.saveWorkLog({ taskId: "task-1", workDate: day(now), contentMarkdown: "当前记录", progressPercent: null });
    const other = await backend.saveWorkLog({ taskId: "task-2", workDate: day(now), contentMarkdown: "另一任务记录", progressPercent: null });
    return { older, current, other };
  });
}

async function refreshHistory(page) {
  await page.locator("#worklogTrashToggle").click();
  await expect(page.locator("#worklogTrashToggle")).toHaveText("返回记录");
  await page.locator("#worklogTrashToggle").click();
  await expect(page.locator("#worklogTrashToggle")).toHaveText(/^回收站/);
}

async function delayRecordRead(page, recordId) {
  await page.evaluate((recordId) => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.getWorkLog.bind(backend);
    let release;
    let delayed = false;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.__worklogReadDelay = { started: false, settled: false };
    backend.getWorkLog = async (...args) => {
      const result = await original(...args);
      if (!delayed && args[2] === recordId) {
        delayed = true;
        globalThis.__worklogReadDelay.started = true;
        await gate;
        // Observe after the caller has consumed this result, without an arbitrary sleep.
        window.setTimeout(() => { globalThis.__worklogReadDelay.settled = true; }, 0);
      }
      return result;
    };
    globalThis.__releaseWorklogRead = () => { backend.getWorkLog = original; release(); };
  }, recordId);
}

async function releaseRecordRead(page) {
  await page.evaluate(() => globalThis.__releaseWorklogRead());
  await page.waitForFunction(() => globalThis.__worklogReadDelay.settled);
}

test("independent records share a date and fixed edits continue once", async ({ page }) => {
  await page.locator("#newWorklog").click();
  await write(page, "方案一");
  const first = (await records(page))[0];
  await page.locator("#newWorklog").click();
  await write(page, "测试结果");
  const second = (await records(page)).find((record) => record.id !== first.id);
  expect(second.workDate).toBe(first.workDate);
  expect(second.chainId).not.toBe(first.chainId);
  await page.locator(`[data-worklog-id="${first.id}"] .history-date`).click();
  const fixedSwitch = page.getByRole("switch", { name: "固定记录" });
  await expect(fixedSwitch).not.toBeChecked();
  await expect(page.locator("#toast")).toBeHidden();
  await fixedSwitch.click();
  await expect(fixedSwitch).toBeChecked();
  await fixedSwitch.click();
  await expect(fixedSwitch).not.toBeChecked();
  await expect(page.locator("#confirmDialog")).not.toBeVisible();
  await expect(page.locator("#toast")).toBeHidden();
  expect((await records(page)).find((record) => record.id === first.id).fixed).toBe(false);
  await fixedSwitch.press("Space");
  await expect(fixedSwitch).toBeChecked();
  await expect(page.locator("#worklogVersionInfo")).toContainText("已固定");
  await expect(page.locator(".worklog-history-item.active [data-worklog-action=delete]")).toBeDisabled();
  await write(page, "方案一\n\n补充结论");
  await expect.poll(async () => (await records(page)).length).toBe(3);
  const child = (await records(page)).find((record) => record.parentId === first.id);
  expect(child.contentMarkdown).toBe("方案一\n\n补充结论");
  await expect(page.locator("#worklogVersionInfo")).toContainText("来源");
  await write(page, "方案一\n\n补充结论，继续修改");
  expect(await records(page)).toHaveLength(3);
  expect((await records(page)).find((record) => record.id === first.id).contentMarkdown).toBe("方案一");
});

test("recycled children keep the parent fixed until permanently cleared", async ({ page }) => {
  await page.locator("#newWorklog").click();
  await write(page, "原始方案");
  const parent = (await records(page))[0];
  await page.locator("#worklogToggleFixed").click();
  await expect(page.locator("#worklogVersionInfo")).toContainText("已固定");
  await expect(page.locator("#worklogEditor .markdown-source")).toBeEditable();
  await write(page, "后续方案");
  const child = (await records(page)).find((record) => record.parentId === parent.id);
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", child.id);
  await page.locator(".worklog-history-item.active [data-worklog-action=delete]").click();
  await page.locator("#confirmOk").click();
  await expect.poll(async () => (await records(page)).length).toBe(1);
  await page.locator(`[data-worklog-id="${parent.id}"] .history-date`).click();
  const fixedSwitch = page.getByRole("switch", { name: "固定记录" });
  await expect(fixedSwitch).toBeDisabled();
  await expect(fixedSwitch).toBeChecked();
  await expect(fixedSwitch).toHaveAttribute("title", /存在后续记录（含回收站）/);
  await expect(page.locator("#toast")).toBeHidden();
  await fixedSwitch.hover();
  await expect(page.locator("#toast")).toBeHidden();
  await fixedSwitch.click({ force: true });
  await expect(page.locator("#toast")).toHaveText(/存在后续记录（含回收站）/);
  await expect(fixedSwitch).toBeChecked();
  await expect(page.locator("#confirmDialog")).not.toBeVisible();
  expect(await records(page, true)).toHaveLength(2);
  await page.locator("#worklogTrashToggle").click();
  await page.locator(`[data-worklog-id="${child.id}"] .history-date`).click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveAttribute("readonly", "");
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("后续方案");
  await page.locator(".worklog-history-item.active [data-worklog-action=purge]").click();
  await page.locator("#confirmOk").click();
  await expect.poll(async () => (await records(page, true)).length).toBe(1);
  await page.locator("#worklogTrashToggle").click();
  await page.locator(`[data-worklog-id="${parent.id}"] .history-date`).click();
  await expect(fixedSwitch).toBeEnabled();
  await expect(fixedSwitch).toBeChecked();
  await expect(fixedSwitch).toHaveAttribute("title", "");
  await expect(page.locator("#toast")).toBeHidden();
  await fixedSwitch.click();
  await expect(fixedSwitch).not.toBeChecked();
  await expect(page.locator("#toast")).toBeHidden();
  await expect(page.locator("#confirmDialog")).not.toBeVisible();
  expect((await records(page))[0].fixed).toBe(false);
});

test("fixing a record locks editing before the asynchronous record lookup completes", async ({ page }) => {
  await page.locator("#newWorklog").click();
  await write(page, "固定前的完整内容");
  const parent = (await records(page))[0];
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.listWorkLogs.bind(backend);
    let release;
    let delayed = false;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.__worklogFixedLookupStarted = false;
    backend.listWorkLogs = async (...args) => {
      if (!delayed && args[0] === "task-1" && args[1] === true) {
        delayed = true;
        globalThis.__worklogFixedLookupStarted = true;
        await gate;
      }
      return original(...args);
    };
    globalThis.__releaseWorklogFixedLookup = () => { backend.listWorkLogs = original; release(); };
  });
  await page.locator("#worklogToggleFixed").click();
  await page.waitForFunction(() => globalThis.__worklogFixedLookupStarted);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveAttribute("readonly", "");
  await expect(page.locator("#worklogProgress")).toBeDisabled();
  await expect(page.locator("#worklogToggleFixed")).toBeDisabled();
  await expect(page.locator("#newWorklog")).toBeDisabled();
  expect((await records(page))[0].contentMarkdown).toBe("固定前的完整内容");
  await page.evaluate(() => globalThis.__releaseWorklogFixedLookup());
  await expect(page.locator("#worklogVersionInfo")).toContainText("已固定");
  await expect(page.locator("#worklogEditor .markdown-source")).toBeEditable();
  await write(page, "固定后继续补充");
  const saved = await records(page);
  expect(saved).toHaveLength(2);
  expect(saved.find((record) => record.id === parent.id).contentMarkdown).toBe("固定前的完整内容");
  expect(saved.find((record) => record.parentId === parent.id).contentMarkdown).toBe("固定后继续补充");
});

test("comparison is read only and exposes rendered and source differences", async ({ page }) => {
  const attachments = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const oldNote = await backend.putAttachment("task-1", new File(["旧说明"], "旧说明.txt", { type: "text/plain" }));
    const newNote = await backend.putAttachment("task-1", new File(["新说明"], "新说明.txt", { type: "text/plain" }));
    const image = await backend.putAttachment("task-1", new File(['<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="teal"/></svg>'], "示意图.svg", { type: "image/svg+xml" }));
    return { oldNote: oldNote.id, newNote: newNote.id, image: image.id };
  });
  const imageMarkdown = `![示意图](attachment:${attachments.image})`;
  await page.locator("#newWorklog").click();
  await write(page, `# 方案\n\n旧结论\n\n[旧说明.txt](attachment:${attachments.oldNote})\n\n${imageMarkdown}`);
  await page.locator("#worklogToggleFixed").click();
  await expect(page.locator("#worklogVersionInfo")).toContainText("已固定");
  await write(page, `# 方案\n\n新结论\n\n[新说明.txt](attachment:${attachments.newNote})\n\n${imageMarkdown}`);
  const before = await records(page, true);
  await page.locator("#worklogCompare").click();
  const dialog = page.getByRole("dialog", { name: "比较工作记录" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".worklog-compare-relation")).toContainText("直接延续");
  await expect(dialog.locator(".worklog-diff-block.added").filter({ hasText: "新结论" })).toBeVisible();
  await expect(dialog.locator(".worklog-compare-metadata")).toContainText("新增：新说明.txt");
  await expect(dialog.locator(".worklog-compare-metadata")).toContainText("移除：旧说明.txt");
  await expect(dialog.locator(".worklog-compare-rendered img")).toHaveCount(2);
  await expect(dialog.locator(".worklog-compare-rendered img").first()).toBeVisible();
  await dialog.getByLabel("比较显示方式").selectOption("source");
  await expect(dialog.locator(".worklog-diff-line.removed").filter({ hasText: "旧结论" })).toBeVisible();
  await expect(dialog.locator(".worklog-diff-line.added").filter({ hasText: "新结论" })).toBeVisible();
  await dialog.getByLabel("只看变化").check();
  await expect(dialog.locator(".worklog-diff-line.equal")).toHaveCount(0);
  await dialog.getByRole("button", { name: "交换左右" }).click();
  await expect(dialog.locator(".worklog-diff-line.added").filter({ hasText: "旧结论" })).toBeVisible();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  expect(await records(page, true)).toEqual(before);
});

test("inserting an image into a fixed historical record selects and continues today's child", async ({ page }) => {
  const seeded = await seedSelectionRecords(page);
  const image = await page.evaluate(() => {
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
    return globalThis.__workspaceBackendForTests.putAttachment("task-1", new File([bytes], "历史续写.png", { type: "image/png" }));
  });
  await refreshHistory(page);
  await page.locator(`[data-worklog-id="${seeded.older.id}"] .history-date`).click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("较早记录");
  await expect(page.locator("#worklogVersionInfo")).toContainText("已固定");
  await page.locator("#attachmentsTab").click();
  await page.locator(`[data-attachment-id="${image.id}"] [data-attachment-action=insert-image]`).click();
  await expect.poll(async () => (await records(page)).some((record) => record.parentId === seeded.older.id)).toBe(true);
  const child = (await records(page)).find((record) => record.parentId === seeded.older.id);
  await page.locator("#worklogTab").click();
  const expected = `较早记录\n\n![历史续写.png](attachment:${image.id})`;
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(expected);
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", child.id);
  await expect(page.locator("#worklogDate")).toHaveValue(seeded.current.workDate);
  await write(page, `${expected}\n\n继续补充`);
  const saved = await records(page);
  expect(saved).toHaveLength(3);
  expect(saved.find((record) => record.id === seeded.older.id).contentMarkdown).toBe("较早记录");
  expect(saved.find((record) => record.id === child.id).contentMarkdown).toContain("继续补充");
});

test("a late record read cannot replace the latest selected record or its date", async ({ page }) => {
  const seeded = await seedSelectionRecords(page);
  await refreshHistory(page);
  await page.locator(`[data-worklog-id="${seeded.current.id}"] .history-date`).click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("当前记录");
  await delayRecordRead(page, seeded.older.id);
  await page.locator(`[data-worklog-id="${seeded.older.id}"] .history-date`).click();
  await page.waitForFunction(() => globalThis.__worklogReadDelay.started);
  await page.locator(`[data-worklog-id="${seeded.current.id}"] .history-date`).click();
  await expect(page.locator("#worklogEditor .markdown-source")).toBeEditable();
  await releaseRecordRead(page);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("当前记录");
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", seeded.current.id);
  await expect(page.locator("#worklogDate")).toHaveValue(seeded.current.workDate);
  await write(page, "当前记录继续修改");
  const saved = await records(page);
  expect(saved.find((record) => record.id === seeded.older.id).workDate).toBe(seeded.older.workDate);
  expect(saved.find((record) => record.id === seeded.current.id).contentMarkdown).toBe("当前记录继续修改");
});

test("a late record read from another task cannot overwrite the current task editor", async ({ page }) => {
  const seeded = await seedSelectionRecords(page);
  await refreshHistory(page);
  await page.locator(`[data-worklog-id="${seeded.current.id}"] .history-date`).click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("当前记录");
  await delayRecordRead(page, seeded.older.id);
  await page.locator(`[data-worklog-id="${seeded.older.id}"] .history-date`).click();
  await page.waitForFunction(() => globalThis.__worklogReadDelay.started);
  await page.getByRole("listitem", { name: /安排一段不被打扰的专注时间/ }).locator(".task-main").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("另一任务记录");
  await releaseRecordRead(page);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("另一任务记录");
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", seeded.other.id);
  await write(page, "另一任务继续修改", "task-2");
  expect(await page.evaluate(async (id) => (await globalThis.__workspaceBackendForTests.listWorkLogs("task-2")).find((record) => record.id === id).contentMarkdown, seeded.other.id)).toBe("另一任务继续修改");
  expect((await records(page)).find((record) => record.id === seeded.older.id).contentMarkdown).toBe("较早记录");
});

test("undoing deletion saves a progress-only draft before reopening the restored record", async ({ page }) => {
  await page.locator("#newWorklog").click();
  await write(page, "保留的独立记录");
  const first = (await records(page))[0];
  await page.locator("#newWorklog").click();
  await write(page, "准备删除的记录");
  const removed = (await records(page)).find((record) => record.id !== first.id);
  await page.locator(".worklog-history-item.active [data-worklog-action=delete]").click();
  await page.locator("#confirmOk").click();
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", first.id);
  await expect(page.locator("#worklogProgress")).toBeEditable();
  // Both UI events occur in one task, before the 700 ms autosave can run.
  await page.evaluate(() => {
    const progress = document.querySelector("#worklogProgress");
    progress.value = "42";
    progress.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#undoWorklogDelete").click();
  });
  await expect.poll(async () => (await records(page)).find((record) => record.id === first.id)?.progressPercent).toBe(42);
  await expect.poll(async () => (await records(page)).some((record) => record.id === removed.id)).toBe(true);
  await expect(page.locator(".worklog-history-item.active")).toHaveAttribute("data-worklog-id", removed.id);
});

test("failed import and image writes keep the editor draft available and can be retried", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.locator("#worklogEditor .markdown-source").fill("尚未保存的草稿");
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.saveWorkLog.bind(backend);
    globalThis.__worklogRejectedWrites = 0;
    backend.saveWorkLog = async (input, ...args) => {
      if (input.contentMarkdown.includes("失败导入")) {
        globalThis.__worklogRejectedWrites += 1;
        throw new Error("模拟导入写入失败");
      }
      return original(input, ...args);
    };
    globalThis.__restoreWorklogWrites = () => { backend.saveWorkLog = original; };
  });
  const imported = { name: "导入.md", mimeType: "text/markdown", buffer: Buffer.from("失败导入") };
  await page.locator("#worklogImportFile").setInputFiles(imported);
  await page.waitForFunction(() => globalThis.__worklogRejectedWrites === 1);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("尚未保存的草稿");
  await expect(page.locator("#worklogEditor .markdown-source")).toBeEditable();
  expect((await records(page))[0].contentMarkdown).toBe("尚未保存的草稿");
  await page.evaluate(() => globalThis.__restoreWorklogWrites());
  await page.locator("#worklogImportFile").setInputFiles(imported);
  const expected = "尚未保存的草稿\n\n失败导入";
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(expected);
  const image = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
    const image = await backend.putAttachment("task-1", new File([bytes], "重试.png", { type: "image/png" }));
    const original = backend.saveWorkLog.bind(backend);
    globalThis.__worklogRejectedWrites = 0;
    backend.saveWorkLog = async (input, ...args) => {
      if (input.contentMarkdown.includes("attachment:")) {
        globalThis.__worklogRejectedWrites += 1;
        throw new Error("模拟图片写入失败");
      }
      return original(input, ...args);
    };
    globalThis.__restoreWorklogWrites = () => { backend.saveWorkLog = original; };
    return image;
  });
  await page.locator("#attachmentsTab").click();
  const insert = page.locator(`[data-attachment-id="${image.id}"] [data-attachment-action=insert-image]`);
  await insert.click();
  await page.waitForFunction(() => globalThis.__worklogRejectedWrites === 1);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveCount(1);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(expected);
  await page.evaluate(() => globalThis.__restoreWorklogWrites());
  await insert.click();
  await expect.poll(async () => (await records(page))[0].contentMarkdown.includes(`attachment:${image.id}`)).toBe(true);
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(`${expected}\n\n![重试.png](attachment:${image.id})`);
  expect(errors).toEqual([]);
});

test("import includes edits made while the selected Markdown file is still being read", async ({ page }) => {
  await page.locator("#worklogEditor .markdown-source").fill("读取前的草稿");
  await page.evaluate(() => {
    const original = File.prototype.text;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.__worklogFileReadStarted = false;
    File.prototype.text = async function () {
      const text = await original.call(this);
      if (this.name === "慢读取.md") {
        globalThis.__worklogFileReadStarted = true;
        await gate;
      }
      return text;
    };
    globalThis.__releaseWorklogFileRead = () => { File.prototype.text = original; release(); };
  });
  await page.locator("#worklogImportFile").setInputFiles({ name: "慢读取.md", mimeType: "text/markdown", buffer: Buffer.from("导入段落") });
  await page.waitForFunction(() => globalThis.__worklogFileReadStarted);
  await page.locator("#worklogEditor .markdown-source").fill("读取期间继续输入");
  await page.evaluate(() => globalThis.__releaseWorklogFileRead());
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("读取期间继续输入\n\n导入段落");
  await expect.poll(async () => (await records(page))[0]?.contentMarkdown).toBe("读取期间继续输入\n\n导入段落");
});
