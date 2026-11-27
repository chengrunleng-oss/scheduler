import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

const primaryTask = "确定今天最重要的一件事";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry("save-reliability-workspace", { recursive: true }); }
      catch (error) { if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error; }
      return root.getDirectoryHandle("save-reliability-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests())));
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupImport").click();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTask);
});

async function savedTask(page) {
  return page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((task) => task.id === "task-1"));
}

test("task switching animates once per selection and respects reduced motion", async ({ page }) => {
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    window.taskSwitchAnimations = [];
    Element.prototype.animate = function(frames, options) {
      if (this.id === 'workspaceContent') window.taskSwitchAnimations.push(options.duration);
      return animate.call(this, frames, options);
    };
  });
  const other = page.getByRole('listitem', { name: /安排一段不被打扰的专注时间/ }).locator('strong');
  const primary = page.getByRole('listitem', { name: new RegExp(primaryTask) }).locator('strong');
  await other.click();
  await expect(page.locator('#detailTitle')).toHaveValue('安排一段不被打扰的专注时间');
  expect(await page.evaluate(() => window.taskSwitchAnimations)).toEqual([160]);
  await other.click();
  await page.locator('.sort-action[data-sort="priority"]').click();
  expect(await page.evaluate(() => window.taskSwitchAnimations)).toEqual([160]);
  await primary.click();
  await expect(page.locator('#detailTitle')).toHaveValue(primaryTask);
  expect(await page.evaluate(() => window.taskSwitchAnimations)).toEqual([160, 160]);
  await page.waitForFunction(() => !document.querySelector('#workspaceContent').getAnimations().length);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await other.click();
  await expect(page.locator('#detailTitle')).toHaveValue('安排一段不被打扰的专注时间');
  expect(await page.evaluate(() => window.taskSwitchAnimations)).toEqual([160, 160]);
});

test("a later selection cancels an earlier task switch waiting on a save", async ({ page }) => {
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const save = backend.saveWorkspaceIndex.bind(backend);
    let first = true;
    backend.saveWorkspaceIndex = async (state) => {
      if (first) {
        first = false;
        await new Promise((resolve) => { window.releaseSelectionWrite = resolve; });
      }
      return save(state);
    };
  });
  await page.locator('#detailNotes').fill('快速切换前仍需保存的说明');
  await page.getByRole('listitem', { name: /安排一段不被打扰的专注时间/ }).locator('strong').click();
  await page.waitForFunction(() => typeof window.releaseSelectionWrite === 'function');
  await page.getByRole('listitem', { name: new RegExp(primaryTask) }).locator('strong').click();
  await page.evaluate(() => window.releaseSelectionWrite());
  await expect(page.locator('#overviewSaveStatus')).toHaveText('已保存到本地');
  await expect(page.locator('#detailTitle')).toHaveValue(primaryTask);
  await expect(page.getByRole('listitem', { name: new RegExp(primaryTask) })).toHaveAttribute('aria-current', 'true');
  expect((await savedTask(page)).notes).toBe('快速切换前仍需保存的说明');
});

test("priority changes save the whole current overview draft", async ({ page }) => {
  await page.locator("#detailNotes").fill("刚写好的说明不能被优先级切换覆盖。");
  await page.locator("#detailPrioritySwitch").click();
  await expect(page.locator("#overviewSaveStatus")).toHaveText("已保存到本地");
  await expect.poll(async () => {
    const task = await savedTask(page);
    return { notes: task.notes, priority: task.priority };
  }).toEqual({ notes: "刚写好的说明不能被优先级切换覆盖。", priority: "low" });
  await expect(page.locator("#detailNotes")).toHaveValue("刚写好的说明不能被优先级切换覆盖。");
});

test("new edits survive a slow overview save and filters hiding the selected row", async ({ page }) => {
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.saveWorkspaceIndex.bind(backend);
    let first = true;
    backend.saveWorkspaceIndex = async (state) => {
      if (first) {
        first = false;
        globalThis.__overviewWriteStarted = true;
        await new Promise((resolve) => { globalThis.__releaseOverviewWrite = resolve; });
      }
      return original(state);
    };
  });
  await page.locator("#detailNotes").fill("第一版说明");
  await page.locator('#detailForm button[type="submit"]').click();
  await page.waitForFunction(() => globalThis.__overviewWriteStarted);
  await page.locator("#detailNotes").fill("写盘期间继续补充的最终说明");
  await page.locator('[data-quick-filter="unscheduled"]').click();
  await expect(page.getByRole("listitem", { name: new RegExp(primaryTask) })).toHaveCount(0);
  await expect(page.locator("#taskDetail")).toHaveClass(/is-open/);
  await expect(page.locator("#detailNotes")).toHaveValue("写盘期间继续补充的最终说明");
  await page.evaluate(() => globalThis.__releaseOverviewWrite());
  await expect.poll(async () => (await savedTask(page)).notes).toBe("写盘期间继续补充的最终说明");
  await expect(page.locator("#overviewSaveStatus")).toHaveText("已保存到本地");
  await page.locator("#clearTaskFilters").click();
  await expect(page.getByRole("listitem", { name: new RegExp(primaryTask) })).toBeVisible();
});

test("a failed overview write stays visible across renders and can be retried", async ({ page }) => {
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.saveWorkspaceIndex.bind(backend);
    globalThis.__rejectOverviewWrites = true;
    backend.saveWorkspaceIndex = async (state) => {
      if (globalThis.__rejectOverviewWrites) throw new Error("测试写盘失败");
      return original(state);
    };
  });
  await page.locator("#detailNotes").fill("失败后仍保留的草稿");
  await page.locator('#detailForm button[type="submit"]').click();
  await expect(page.locator("#overviewSaveStatus")).toHaveText("保存失败，请重试");
  await page.locator('[data-quick-filter="unscheduled"]').click();
  await expect(page.locator("#overviewSaveStatus")).toHaveText("保存失败，请重试");
  await expect(page.locator("#detailNotes")).toHaveValue("失败后仍保留的草稿");
  expect((await savedTask(page)).notes).not.toBe("失败后仍保留的草稿");
  await page.evaluate(() => { globalThis.__rejectOverviewWrites = false; });
  await page.locator('#detailForm button[type="submit"]').click();
  await expect(page.locator("#overviewSaveStatus")).toHaveText("已保存到本地");
  await expect.poll(async () => (await savedTask(page)).notes).toBe("失败后仍保留的草稿");
});

test("worklog switching waits for edits and progress entered during an earlier write", async ({ page }) => {
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/);
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.saveWorkLog.bind(backend);
    let first = true;
    backend.saveWorkLog = async (input, now) => {
      if (first) {
        first = false;
        globalThis.__worklogWriteStarted = true;
        await new Promise((resolve) => { globalThis.__releaseWorklogWrite = resolve; });
      }
      return original(input, now);
    };
  });
  const editor = page.locator("#worklogEditor .markdown-source");
  await editor.fill("记录第一版");
  await page.locator("#worklogProgress").fill("10");
  await editor.press("Control+s");
  await page.waitForFunction(() => globalThis.__worklogWriteStarted);
  await editor.fill("记录写盘期间补充的最终结果");
  await page.locator("#worklogProgress").fill("80");
  await page.getByRole("listitem", { name: /安排一段不被打扰的专注时间/ }).locator(".task-main").click();
  await expect(page.locator("#detailTitle")).toHaveValue(primaryTask);
  await page.evaluate(() => globalThis.__releaseWorklogWrite());
  await expect(page.locator("#detailTitle")).toHaveValue("安排一段不被打扰的专注时间");
  const records = await page.evaluate(() => globalThis.__workspaceBackendForTests.listWorkLogs("task-1"));
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({ contentMarkdown: "记录写盘期间补充的最终结果", progressPercent: 80 });
});

test("refresh warns while a draft is waiting for disk and works after the write completes", async ({ page }) => {
  await page.evaluate(() => {
    const backend = globalThis.__workspaceBackendForTests;
    const original = backend.saveWorkspaceIndex.bind(backend);
    let first = true;
    backend.saveWorkspaceIndex = async (state) => {
      if (first) {
        first = false;
        await new Promise((resolve) => { globalThis.__releaseRefreshWrite = resolve; });
      }
      return original(state);
    };
  });
  await page.locator("#detailNotes").fill("刷新前必须安全保存的说明");
  const warning = page.waitForEvent("dialog");
  await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
  const dialog = await warning;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await expect(page.locator("#detailNotes")).toHaveValue("刷新前必须安全保存的说明");
  await page.waitForFunction(() => typeof globalThis.__releaseRefreshWrite === "function");
  await page.evaluate(() => globalThis.__releaseRefreshWrite());
  await expect(page.locator("#overviewSaveStatus")).toHaveText("已保存到本地");
  await page.reload();
  await expect.poll(async () => (await savedTask(page)).notes).toBe("刷新前必须安全保存的说明");
});
