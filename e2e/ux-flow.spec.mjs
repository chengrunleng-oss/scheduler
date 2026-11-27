import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle("ux-flow-workspace", { create: true });
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
  await page.evaluate(() => localStorage.setItem("task-workbench-state-v5", JSON.stringify(globalThis.__createDefaultStateForTests())));
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupImport").click();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
});

test("top create action works with every sort combination and new tasks have no forced deadline", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator("#newTaskAction")).toBeInViewport();
  await expect(page.locator("#dailySummaryAction")).toBeInViewport();
  await expect(page.locator('[data-quick-filter="today"]')).toBeInViewport();
  await expect(page.locator('[data-filter="discarded"]')).toBeInViewport();
  const orders = [[false, false, "priority"], [true, false, "priority"], [false, true, "priority"], [true, true, "priority"], [true, true, "dueDate"]];
  for (const [index, [priority, dueDate, first]] of orders.entries()) {
    const criteria = priority && dueDate ? (first === "priority" ? ["dueDate", "priority"] : ["priority", "dueDate"]) : priority ? ["priority"] : dueDate ? ["dueDate"] : [];
    for (const criterion of criteria) await page.locator(`.sort-action[data-sort="${criterion}"]`).click();
    await page.locator("#newTaskAction").click();
    const form = page.locator('form.inline-create[data-inline-kind="task"]');
    await expect(form).toBeVisible();
    await expect(form.locator('input[name="dueDate"]')).toHaveValue("");
    await form.locator('input[name="title"]').fill(`任意视图新建-${index}`);
    await form.locator('input[name="title"]').press("Enter");
    await expect(page.getByRole("listitem", { name: new RegExp(`任意视图新建-${index}`) })).toBeVisible();
  }
});

test("today, unscheduled, and exact tag filters expose and clear their scope", async ({ page }) => {
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const state = (await backend.loadWorkspace()).state;
    const date = new Date();
    date.setDate(date.getDate() - 1);
    const yesterday = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const original = state.tasks[0];
    state.tasks.push({ ...original, id: "ux-overdue", title: "快捷筛选逾期任务", tag: "重点后续", dueDate: yesterday, order: 3 });
    state.tasks.push({ ...original, id: "ux-completed", title: "已经完成的旧任务", status: "completed", resolvedAt: Date.now(), pendingResolution: null });
    await backend.saveWorkspaceIndex(state);
  });
  await page.reload();
  await page.locator('[data-quick-filter="today"]').click();
  await expect(page.getByRole("listitem", { name: /确定今天最重要的一件事/ })).toBeVisible();
  await expect(page.getByRole("listitem", { name: /快捷筛选逾期任务/ })).toBeVisible();
  await expect(page.getByRole("listitem", { name: /已经完成的旧任务/ })).toHaveCount(0);
  await expect(page.getByRole("listitem", { name: /安排一段不被打扰的专注时间/ })).toHaveCount(0);
  await page.locator('[data-quick-filter="unscheduled"]').click();
  await expect(page.getByRole("listitem", { name: /安排一段不被打扰的专注时间/ })).toBeVisible();
  await page.locator("#clearTaskFilters").click();
  await page.locator('[data-action="filter-tag"][data-tag="重点"]').first().click();
  await expect(page.locator("#activeTagFilter")).toContainText("重点");
  await expect(page.getByRole("listitem", { name: /快捷筛选逾期任务/ })).toHaveCount(0);
  await page.locator("#clearTaskFilters").click();
  await expect(page.getByRole("listitem", { name: /快捷筛选逾期任务/ })).toBeVisible();
});

test("daily summary includes all folders and completed tasks, supports historical dates and copying", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const state = (await backend.loadWorkspace()).state;
    const date = new Date();
    const iso = (value) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
    const today = iso(date);
    date.setDate(date.getDate() - 1);
    const yesterday = iso(date);
    await backend.saveWorkLog({ taskId: state.tasks[0].id, workDate: today, contentMarkdown: "## 产品进展\n\n完成用户访谈。", progressPercent: 50 });
    await backend.saveWorkLog({ taskId: state.tasks[1].id, workDate: today, contentMarkdown: "个人任务也应该进入汇总。", progressPercent: 100 });
    await backend.saveWorkLog({ taskId: state.tasks[0].id, workDate: yesterday, contentMarkdown: "昨天的历史进展。", progressPercent: 20 });
    state.tasks[1].status = "completed";
    state.tasks[1].resolvedAt = Date.now();
    await backend.saveWorkspaceIndex(state);
  });
  await page.reload();
  await page.locator("#clearFolderSelection").click();
  await page.locator('[data-action="select-folder"][data-folder-id="folder-work"]').click();
  await expect(page.locator('[data-action="select-folder"][data-folder-id="folder-work"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-action="select-folder"][data-folder-id="folder-personal"]')).toHaveAttribute("aria-checked", "false");
  await page.locator("#dailySummaryAction").click();
  const dialog = page.locator("#dailySummaryDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".daily-summary-entry")).toHaveCount(2);
  await expect(dialog.locator("#dailySummaryTitle")).toContainText("每日汇总");
  await expect(dialog).toContainText("个人任务也应该进入汇总。");
  await expect(dialog).toContainText("50%");
  await page.locator("#dailySummaryCopy").click();
  await expect(page.locator("#dailySummaryCopy")).toHaveText("已复制");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("## 产品进展");
  expect(copied).toContain("个人任务也应该进入汇总。");
  const yesterday = await page.evaluate(() => { const date = new Date(); date.setDate(date.getDate() - 1); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; });
  await page.locator("#dailySummaryDate").fill(yesterday);
  await page.locator("#dailySummaryDate").press("Tab");
  await expect(dialog.locator(".daily-summary-entry")).toHaveCount(1);
  await expect(dialog).toContainText("昨天的历史进展。");
  await expect(dialog).not.toContainText("个人任务也应该进入汇总。");
  await dialog.getByRole("button", { name: "打开任务", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("#taskDetail")).toHaveClass(/is-open/);
  await expect(page.locator("#worklogTab")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#worklogDate")).toHaveValue(yesterday);
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue("昨天的历史进展。");
});

test("daily summary makes partial read failures visible and allows retry", async ({ page }) => {
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const state = (await backend.loadWorkspace()).state;
    const date = new Date();
    const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    await backend.saveWorkLog({ taskId: state.tasks[1].id, workDate: today, contentMarkdown: "可读取的进展", progressPercent: null });
    const original = backend.listWorkLogs.bind(backend);
    globalThis.__restoreSummaryReadsForTests = () => { backend.listWorkLogs = original; };
    backend.listWorkLogs = async (id) => {
      if (id === state.tasks[0].id) throw new Error("simulated read error");
      return original(id);
    };
  });
  await page.locator("#dailySummaryAction").click();
  await expect(page.locator("#dailySummaryContent")).toContainText("读取失败");
  await expect(page.locator("#dailySummaryContent")).toContainText("可读取的进展");
  await page.evaluate(() => globalThis.__restoreSummaryReadsForTests());
  await page.locator("#dailySummaryRetry").click();
  await expect(page.locator("#dailySummaryContent")).not.toContainText("读取失败");
  await expect(page.locator("#dailySummaryContent")).toContainText("可读取的进展");
});

for (const viewport of [{ name: "mobile", width: 390, height: 844 }, { name: "laptop", width: 1024, height: 768 }, { name: "fullscreen", width: 1440, height: 900 }]) {
  test(`new task shortcut reveals the form and preserves the current draft on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.getByRole("listitem", { name: /确定今天最重要的一件事/ }).locator(".task-main").click();
    await page.locator("#detailNotes").fill("新建前应保存的概览草稿");
    if (viewport.name === "fullscreen") await page.locator("#detailFullscreen").click();
    await page.locator("#detailNotes").focus();
    await expect(page.locator("#detailNotes")).toBeFocused();
    await page.keyboard.press("Control+n");
    await expect(page.locator("#taskDetail")).not.toHaveClass(/is-open/);
    await expect(page.locator("#appShell")).not.toHaveClass(/workspace-full/);
    const title = page.locator('form.inline-create[data-inline-kind="task"] input[name="title"]');
    await expect(title).toBeVisible();
    await expect(title).toBeFocused();
    expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((task) => task.id === "task-1")?.notes)).toBe("新建前应保存的概览草稿");
  });
}

test("Ctrl+N saves the current Markdown record before opening a new task", async ({ page }) => {
  await page.getByRole("listitem", { name: /确定今天最重要的一件事/ }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  const source = page.locator("#worklogEditor .markdown-source");
  await source.fill("## 新建前的记录\n\n保留尚未保存的正文。");
  await source.press("Control+n");
  await expect(page.locator('form.inline-create[data-inline-kind="task"] input[name="title"]')).toBeFocused();
  const logs = await page.evaluate(async () => globalThis.__workspaceBackendForTests.listWorkLogs("task-1"));
  expect(logs.some((log) => log.contentMarkdown === "## 新建前的记录\n\n保留尚未保存的正文。")).toBe(true);
});

test("plain N remains text and only Ctrl+N creates a task", async ({ page }) => {
  await expect(page.locator("#newTaskAction")).toHaveAttribute("title", "新建任务（Ctrl+N）");
  await page.locator("#workspaceTitle").click();
  await page.keyboard.press("n");
  await page.keyboard.press("Shift+n");
  await expect(page.locator('form.inline-create[data-inline-kind="task"]')).toHaveCount(0);
  await page.getByRole("listitem", { name: /确定今天最重要的一件事/ }).locator(".task-main").click();
  await page.locator("#detailNotes").fill("保留正文");
  await page.keyboard.press("n");
  await expect(page.locator("#detailNotes")).toHaveValue("保留正文n");
  await page.evaluate(() => {
    for (const modifiers of [{ ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }, { ctrlKey: true, isComposing: true }]) {
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true, ...modifiers }));
    }
  });
  await expect(page.locator('form.inline-create[data-inline-kind="task"]')).toHaveCount(0);
  await page.keyboard.press("Control+n");
  await expect(page.locator('form.inline-create[data-inline-kind="task"] input[name="title"]')).toBeFocused();
  expect(await page.evaluate(async () => (await globalThis.__workspaceBackendForTests.loadWorkspace()).state.tasks.find((task) => task.id === "task-1")?.notes)).toBe("保留正文n");
});

test("new task shortcut leaves modal dialogs and their background filters unchanged", async ({ page }) => {
  await page.locator('[data-quick-filter="today"]').click();
  await page.locator("#dailySummaryAction").click();
  await expect(page.locator("#dailySummaryDialog")).toBeVisible();
  await page.locator("#dailySummaryClose").focus();
  await page.keyboard.press("Control+n");
  await expect(page.locator("#dailySummaryDialog")).toBeVisible();
  await expect(page.locator('form.inline-create[data-inline-kind="task"]')).toHaveCount(0);
  await expect(page.locator('[data-quick-filter="today"]')).toHaveAttribute("aria-pressed", "true");
});
