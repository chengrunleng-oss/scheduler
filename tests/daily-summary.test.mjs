import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { collectDailySummary, dailySummaryMarkdown } = await source.load("ui/daily-summary-data.ts");
const { createDefaultState } = await source.load("domain.ts");
after(() => source.close());

test("daily summary includes completed tasks, all same-day versions, and progress-only records", async () => {
  const state = createDefaultState();
  state.tasks[1].status = "completed";
  const backend = { listWorkLogs: async (id) => id === state.tasks[0].id ? [
    { id: "later", taskId: id, workDate: "2026-11-20", contentMarkdown: "保留版本", progressPercent: 80, conflictOrigin: "imported", createdAt: 2 },
    { id: "other-day", taskId: id, workDate: "2026-11-19", contentMarkdown: "不是当天", progressPercent: null, createdAt: 0 },
    { id: "first", taskId: id, workDate: "2026-11-20", contentMarkdown: "当天进展", progressPercent: null, createdAt: 1 },
  ] : [{ id: "done", taskId: id, workDate: "2026-11-20", contentMarkdown: "", progressPercent: 100, createdAt: 3 }] };
  const result = await collectDailySummary(state.tasks, backend, "2026-11-20");
  assert.equal(result.entries.length, 2);
  assert.deepEqual(result.entries[0].records.map((record) => record.id), ["first", "later"]);
  assert.equal(result.entries[1].task.status, "completed");
  const markdown = dailySummaryMarkdown(result);
  assert.match(markdown, /当天进展/);
  assert.match(markdown, /保留版本/);
  assert.match(markdown, /进度：100%/);
  assert.doesNotMatch(markdown, /不是当天/);
});

test("unreadable tasks are explicit and do not hide readable records", async () => {
  const { tasks } = createDefaultState();
  const backend = { listWorkLogs: async (id) => {
    if (id === tasks[0].id) throw new Error("permission lost");
    return [{ id: "ok", taskId: id, workDate: "2026-11-20", contentMarkdown: "仍能读取", progressPercent: null, createdAt: 1 }];
  } };
  const result = await collectDailySummary(tasks, backend, "2026-11-20");
  assert.deepEqual(result.failedTasks.map((task) => task.id), [tasks[0].id]);
  assert.equal(result.entries.length, 1);
  assert.match(dailySummaryMarkdown(result), /不是完整汇总/);
  assert.match(dailySummaryMarkdown(result), /仍能读取/);
});

test("daily summary keeps final same-day descendants, independent roots and parallel branches", async () => {
  const { tasks } = createDefaultState();
  const task = tasks[0];
  const base = { taskId: task.id, workDate: "2026-11-25", contentMarkdown: "body", progressPercent: null, createdAt: 1 };
  const backend = { listWorkLogs: async () => [
    { ...base, id: "a", chainId: "a" },
    { ...base, id: "b", chainId: "a", parentId: "a", createdAt: 2 },
    { ...base, id: "c", chainId: "a", parentId: "a", createdAt: 3 },
    { ...base, id: "independent", chainId: "independent", createdAt: 4 },
    { ...base, id: "recycled", chainId: "recycled", deletedAt: 1 },
  ] };
  const result = await collectDailySummary([task], backend, "2026-11-25");
  assert.deepEqual(result.entries[0].records.map((item) => item.id), ["b", "c", "independent"]);
});

test("daily summary bounds concurrent directory reads and preserves task order", async () => {
  const template = createDefaultState().tasks[0];
  const tasks = Array.from({ length: 12 }, (_, i) => ({ ...template, id: String(i) }));
  let active = 0;
  let peak = 0;
  const backend = { listWorkLogs: async (id) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, Number(id) % 3));
    active -= 1;
    return [{ id, taskId: id, workDate: "2026-11-20", contentMarkdown: id, progressPercent: null, createdAt: 1 }];
  } };
  const result = await collectDailySummary(tasks, backend, "2026-11-20");
  assert.ok(peak <= 4);
  assert.deepEqual(result.entries.map((entry) => entry.task.id), tasks.map((task) => task.id));
});
