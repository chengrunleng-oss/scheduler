import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const {
  canAddFolder,
  canMoveFolder,
  coerceDefaultDueDate,
  createDefaultState,
  createEmptyState,
  dueDateGroup,
  folderComparator,
  getFolderDepth,
  getFolderPath,
  getSelectedFolderIds,
  getTaskSortMode,
  getTaskSortOptions,
  hydrateState,
  isDueOrOverdue,
  isOverdue,
  resolveDefaultDueDate,
  selectVisibleTasks,
  taskComparator,
  toISODate,
  toggleFolderScope,
  validateBackupPayload,
  validateStoredPayload,
} = await source.load("domain.ts");
after(() => source.close());

const now = new Date(2026, 7, 10, 10, 0, 0).getTime();

function legacyV2State() {
  return {
    schemaVersion: 2,
    preferences: { activeFilter: "open", theme: "dark" },
    currentIteration: { number: 2, title: "旧版", completed: [], next: [] },
    tasks: [{ id: "legacy", title: "旧任务", priority: "中", date: "2026-08-11", done: false }],
    iterations: [],
  };
}

test("schema v3 migrates to v5, removes medium priority, and maps views", () => {
  const base = createDefaultState(now);
  const v3 = {
    schemaVersion: 3,
    preferences: { activeStatusFilter: "all", theme: "system", viewMode: "priority", sortMode: "due_date", folderScope: "all" },
    folders: base.folders,
    tasks: base.tasks.map(({ resolvedAt, pendingResolution, rescheduleHistory, ...task }, index) => ({ ...task, priority: index === 0 ? "medium" : task.priority })),
  };
  const state = hydrateState(v3, now);

  assert.equal(state.schemaVersion, 5);
  assert.equal(state.preferences.viewMode, undefined);
  assert.equal(state.preferences.defaultTaskPriority, "low");
  assert.ok(state.tasks.every((task) => task.priority === "high" || task.priority === "low"));
  assert.ok(state.tasks.every((task) => task.pendingResolution === null && Array.isArray(task.rescheduleHistory)));
  assert.ok(state.tasks.every((task) => task.descriptionMarkdown === ""));
  assert.equal(state.preferences.workspaceWidth, 620);
});

test("schema v3 resolved tasks receive resolvedAt while active tasks do not", () => {
  const base = createDefaultState(now);
  const rawTasks = base.tasks.map(({ resolvedAt, pendingResolution, rescheduleHistory, ...task }, index) => ({
    ...task,
    status: index === 0 ? "completed" : "active",
  }));
  const state = hydrateState({ schemaVersion: 3, preferences: { ...base.preferences, viewMode: "tree", sortMode: "manual" }, folders: base.folders, tasks: rawTasks }, now);
  assert.equal(state.tasks[0].resolvedAt, state.tasks[0].updatedAt);
  assert.equal(state.tasks[1].resolvedAt, null);
});

test("validateBackupPayload enforces the complete v5 task and preference shape", () => {
  const state = createDefaultState(now);
  assert.deepEqual(validateBackupPayload(state), { valid: true, message: "", kind: "current" });
  const missingTimeline = structuredClone(state);
  delete missingTimeline.tasks[0].rescheduleHistory;
  assert.equal(validateBackupPayload(missingTimeline).valid, false);
  const invalidPriority = structuredClone(state);
  invalidPriority.tasks[0].priority = "medium";
  assert.equal(validateBackupPayload(invalidPriority).valid, false);
  const missingDescription = structuredClone(state);
  delete missingDescription.tasks[0].descriptionMarkdown;
  assert.equal(validateBackupPayload(missingDescription).valid, false);
});

test("workspace width accepts the widened range and round-trips (TEST-V10-013)", () => {
  const wide = createDefaultState(now);
  wide.preferences.workspaceWidth = 788;
  assert.equal(validateBackupPayload(wide).valid, true);
  assert.equal(hydrateState(structuredClone(wide), now).preferences.workspaceWidth, 788);

  // 越界值在迁移时钳回区间而不是让整份数据失效。
  const tooWide = createDefaultState(now);
  tooWide.preferences.workspaceWidth = 5000;
  assert.equal(validateBackupPayload(tooWide).valid, false);
  assert.equal(hydrateState(structuredClone(tooWide), now).preferences.workspaceWidth, 1600);

  const tooNarrow = createDefaultState(now);
  tooNarrow.preferences.workspaceWidth = 100;
  assert.equal(hydrateState(structuredClone(tooNarrow), now).preferences.workspaceWidth, 360);
});

test("sidebar width defaults, migrates and validates (TEST-V10-027)", () => {
  const state = createDefaultState(now);
  assert.equal(state.preferences.sidebarWidth, 232);
  assert.equal(validateBackupPayload(state).valid, true);

  // 旧 v5 / v6 数据没有该字段时仍然有效，hydrate 补默认值。
  const legacy = createDefaultState(now);
  delete legacy.preferences.sidebarWidth;
  assert.equal(validateBackupPayload(legacy).valid, true);
  assert.equal(hydrateState(structuredClone(legacy), now).preferences.sidebarWidth, 232);

  // 越界值在迁移时钳回区间而不是让整份数据失效。
  const tooWide = createDefaultState(now);
  tooWide.preferences.sidebarWidth = 900;
  assert.equal(validateBackupPayload(tooWide).valid, false);
  assert.equal(hydrateState(structuredClone(tooWide), now).preferences.sidebarWidth, 360);

  const tooNarrow = createDefaultState(now);
  tooNarrow.preferences.sidebarWidth = 40;
  assert.equal(validateBackupPayload(tooNarrow).valid, false);
  assert.equal(hydrateState(structuredClone(tooNarrow), now).preferences.sidebarWidth, 200);
});

test("markdown split ratio defaults, migrates and validates (TEST-V10-015)", () => {
  const state = createDefaultState(now);
  assert.equal(state.preferences.markdownSplitRatio, 0.5);
  assert.equal(validateBackupPayload(state).valid, true);

  // 旧 v5 数据没有该字段时仍然有效，hydrate 补默认值。
  const legacy = createDefaultState(now);
  delete legacy.preferences.markdownSplitRatio;
  assert.equal(validateBackupPayload(legacy).valid, true);
  assert.equal(hydrateState(structuredClone(legacy), now).preferences.markdownSplitRatio, 0.5);

  const outOfRange = createDefaultState(now);
  outOfRange.preferences.markdownSplitRatio = 0.95;
  assert.equal(validateBackupPayload(outOfRange).valid, false);
  assert.equal(hydrateState(structuredClone(outOfRange), now).preferences.markdownSplitRatio, 0.8);
});

test("zoom doc width defaults, migrates and validates (TEST-V10-017)", () => {
  const state = createDefaultState(now);
  assert.equal(state.preferences.zoomDocWidth, 1120);

  const legacy = createDefaultState(now);
  delete legacy.preferences.zoomDocWidth;
  assert.equal(validateBackupPayload(legacy).valid, true);
  assert.equal(hydrateState(structuredClone(legacy), now).preferences.zoomDocWidth, 1120);

  const outOfRange = createDefaultState(now);
  outOfRange.preferences.zoomDocWidth = 5000;
  assert.equal(validateBackupPayload(outOfRange).valid, false);
  assert.equal(hydrateState(structuredClone(outOfRange), now).preferences.zoomDocWidth, 1600);
});

test("v2 and legacy backups remain accepted for migration", () => {
  assert.equal(validateBackupPayload(legacyV2State()).kind, "v2");
  const legacy = { activeFilter: "open", currentIteration: { number: 1, title: "旧版" }, tasks: [{ id: "a", title: "任务", priority: "高", date: "2026-08-01" }] };
  assert.equal(validateBackupPayload(legacy).kind, "legacy");
  assert.equal(hydrateState(legacyV2State(), now).tasks[0].priority, "low");
});

test("stored payload validation uses local-data wording", () => {
  const result = validateStoredPayload({});
  assert.equal(result.valid, false);
  assert.match(result.message, /本地数据结构无效/);
  assert.doesNotMatch(result.message, /备份文件/);
});

test("orphaned task references and cyclic folders are repaired without task loss", () => {
  const base = createDefaultState(now);
  const input = {
    ...base,
    folders: [
      { id: "a", name: "A", parentId: "b", order: 0, collapsed: false, createdAt: 1, updatedAt: 1 },
      { id: "b", name: "B", parentId: "a", order: 0, collapsed: false, createdAt: 2, updatedAt: 2 },
    ],
    tasks: [{ ...base.tasks[0], folderId: "missing" }],
  };
  const state = hydrateState(input, now);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].folderId, null);
  assert.ok(state.folders.every((folder) => folder.parentId === null));
});

test("folder movement rejects cycles and hierarchy deeper than four levels", () => {
  const folders = [
    { id: "a", name: "A", parentId: null, order: 0, collapsed: false, createdAt: 1, updatedAt: 1 },
    { id: "b", name: "B", parentId: "a", order: 0, collapsed: false, createdAt: 2, updatedAt: 2 },
    { id: "c", name: "C", parentId: "b", order: 0, collapsed: false, createdAt: 3, updatedAt: 3 },
    { id: "d", name: "D", parentId: "c", order: 0, collapsed: false, createdAt: 4, updatedAt: 4 },
  ];
  assert.equal(getFolderDepth(folders, "d"), 4);
  assert.equal(canAddFolder(folders, "d"), false);
  assert.equal(canMoveFolder(folders, "a", "c"), false);
});

test("search and status/folder filters return the same task set for all five sort modes", () => {
  const base = createDefaultState(now);
  const views = ["tree_manual", "global_priority", "global_due_date", "priority_then_due_date", "due_date_then_priority"];
  const resultSets = views.map((viewMode) => selectVisibleTasks({ ...base, preferences: { ...base.preferences, activeStatusFilter: "active", folderScope: "folder-work", viewMode } }, "重点").map((task) => task.id));
  assert.deepEqual(resultSets, views.map(() => ["task-1"]));
});

test("pending resolutions remain visible only as active until their timer finalizes", () => {
  const base = createDefaultState(now);
  const pending = {
    ...base.tasks[0],
    status: "completed",
    pendingResolution: {
      targetStatus: "completed",
      executeAt: now + 8_000,
      originFolderId: base.tasks[0].folderId,
      originOrder: base.tasks[0].order,
      originPriority: base.tasks[0].priority,
    },
  };
  const state = { ...base, tasks: [pending, ...base.tasks.slice(1)] };
  const active = selectVisibleTasks({ ...state, preferences: { ...state.preferences, activeStatusFilter: "active" } }, "");
  const completed = selectVisibleTasks({ ...state, preferences: { ...state.preferences, activeStatusFilter: "completed" } }, "");
  assert.ok(active.some((task) => task.id === pending.id));
  assert.ok(!completed.some((task) => task.id === pending.id));
  assert.equal(isOverdue({ ...pending, dueDate: "2026-08-09" }, "2026-08-10"), true);
});

test("overdue is strictly before local today while due metric includes today", () => {
  const task = { ...createDefaultState(now).tasks[0], dueDate: "2026-08-10" };
  assert.equal(isOverdue(task, "2026-08-10"), false);
  assert.equal(isDueOrOverdue(task, "2026-08-10"), true);
  assert.equal(dueDateGroup({ ...task, dueDate: "2026-08-09" }, "2026-08-10"), "overdue");
  assert.equal(isOverdue({ ...task, status: "completed", dueDate: "2026-08-09" }, "2026-08-10"), false);
});

test("default dates use local time and next workday skips weekends", () => {
  const friday = new Date(2026, 7, 14, 10).getTime();
  assert.equal(resolveDefaultDueDate("today", friday), "2026-08-14");
  assert.equal(resolveDefaultDueDate("tomorrow", friday), "2026-08-15");
  assert.equal(resolveDefaultDueDate("next_workday", friday), "2026-08-17");
  assert.equal(toISODate(new Date(2026, 6, 7, 0, 30)), "2026-07-07");
});

test("new workspaces collect tasks without a deadline and preserve explicit existing defaults", () => {
  assert.equal(createDefaultState(now).preferences.defaultTaskDueDate, "none");
  assert.equal(createEmptyState().preferences.defaultTaskDueDate, "none");
  assert.equal(coerceDefaultDueDate(undefined), "none");
  assert.equal(coerceDefaultDueDate("unrecognized"), "none");
  const existing = createDefaultState(now);
  existing.preferences.defaultTaskDueDate = "today";
  assert.equal(hydrateState(existing, now).preferences.defaultTaskDueDate, "today");
  delete existing.preferences.defaultTaskDueDate;
  assert.equal(hydrateState(existing, now).preferences.defaultTaskDueDate, "none");
  const legacy = legacyV2State();
  assert.equal(hydrateState(legacy, now).preferences.defaultTaskDueDate, "none");
  legacy.preferences.defaultTaskDueDate = "tomorrow";
  assert.equal(hydrateState(legacy, now).preferences.defaultTaskDueDate, "tomorrow");
});

test("quick filters and exact tags intersect with search, status and folder scope in every view", () => {
  const base = createDefaultState(now);
  const today = toISODate();
  const sample = (id, dueDate, overrides = {}) => ({ ...base.tasks[0], id, dueDate, tag: "发布", notes: "待核实", ...overrides });
  const pendingResolution = { targetStatus: "completed", executeAt: Date.now() + 8_000, originFolderId: "folder-work", originOrder: 0, originPriority: "high" };
  const tasks = [
    sample("today", today),
    sample("overdue", "2000-01-01"),
    sample("future", "9999-01-01"),
    sample("unscheduled", ""),
    sample("completed", "2000-01-01", { status: "completed" }),
    sample("pending", "2000-01-01", { status: "completed", pendingResolution }),
    sample("pending-unscheduled", "", { status: "completed", pendingResolution }),
    sample("other-tag", today, { tag: "发布准备" }),
    sample("other-folder", today, { folderId: "folder-personal" }),
  ];
  for (const viewMode of ["tree_manual", "global_priority", "global_due_date", "priority_then_due_date", "due_date_then_priority"]) {
    const state = { ...base, tasks, preferences: { ...base.preferences, viewMode } };
    const ids = (query, options) => selectVisibleTasks(state, query, options).map((task) => task.id).sort();
    assert.deepEqual(ids("", { quickFilter: "today" }), ["other-folder", "other-tag", "overdue", "pending", "today"]);
    assert.deepEqual(ids("", { quickFilter: "unscheduled" }), ["pending-unscheduled", "unscheduled"]);
    state.preferences.folderScope = "folder-work";
    assert.deepEqual(ids("待核实", { quickFilter: "today", tagFilter: "发布" }), ["overdue", "pending", "today"]);
    assert.deepEqual(ids("不存在的内容", { quickFilter: "today", tagFilter: "发布" }), []);
    state.preferences.activeStatusFilter = "completed";
    assert.deepEqual(ids("", { quickFilter: "today" }), []);
    assert.deepEqual(ids("", { quickFilter: "all", tagFilter: "发布" }), ["completed"]);
  }
});

test("extended default due dates resolve to the intended calendar days (TEST-V08-031)", () => {
  const friday = new Date(2026, 7, 14, 10).getTime(); // 2026-08-14 周五
  const monday = new Date(2026, 7, 17, 10).getTime(); // 2026-08-17 周一
  assert.equal(resolveDefaultDueDate("in_3_days", friday), "2026-08-17");
  assert.equal(resolveDefaultDueDate("in_7_days", friday), "2026-08-21");
  assert.equal(resolveDefaultDueDate("this_friday", monday), "2026-08-21");
  assert.equal(resolveDefaultDueDate("this_friday", friday), "2026-08-14");
  assert.equal(resolveDefaultDueDate("this_friday", new Date(2026, 7, 15, 10).getTime()), "2026-08-21");
  assert.equal(resolveDefaultDueDate("next_monday", friday), "2026-08-17");
  assert.equal(resolveDefaultDueDate("next_monday", monday), "2026-08-24"); // 当天为周一时取下周一
  assert.equal(resolveDefaultDueDate("none", friday), "");
});

test("folder paths include ancestors", () => {
  const folders = [
    { id: "a", name: "工作", parentId: null, order: 0, collapsed: false, createdAt: 1, updatedAt: 1 },
    { id: "b", name: "发布", parentId: "a", order: 0, collapsed: false, createdAt: 2, updatedAt: 2 },
  ];
  assert.equal(getFolderPath(folders, "b"), "工作 / 发布");
  assert.equal(getFolderPath(folders, null), "根目录");
  assert.equal(getFolderPath(folders, "missing"), "根目录");
});

function nestedFolders() {
  return [
    { id: "a", name: "A", parentId: null, order: 3, collapsed: false, createdAt: 1, updatedAt: 1 },
    { id: "b", name: "B", parentId: null, order: 2, collapsed: false, createdAt: 2, updatedAt: 2 },
    { id: "a1", name: "A1", parentId: "a", order: 0, collapsed: false, createdAt: 3, updatedAt: 3 },
    { id: "a2", name: "A2", parentId: "a1", order: 0, collapsed: false, createdAt: 4, updatedAt: 4 },
  ];
}

test("folder scopes migrate legacy branches and preserve explicit child exclusions and an empty selection", () => {
  const state = { ...createDefaultState(now), folders: nestedFolders() };
  const hydrateScope = (folderScope) => hydrateState({ ...state, preferences: { ...state.preferences, folderScope } }, now).preferences.folderScope;
  assert.deepEqual(hydrateScope("a"), ["a", "a1", "a2"]);
  assert.deepEqual(hydrateScope("root"), ["root"]);
  assert.equal(hydrateScope("all"), "all");
  assert.deepEqual(hydrateScope(["a", "root", "a", "missing"]), ["root", "a"]);
  assert.deepEqual(hydrateScope([]), []);
  assert.deepEqual([...getSelectedFolderIds(state.folders, ["a"])], ["a"]);
  assert.deepEqual([...getSelectedFolderIds(state.folders, "a")], ["a", "a1", "a2"]);
  assert.deepEqual([...getSelectedFolderIds(state.folders, "all")], ["root", "a", "b", "a1", "a2"]);
  assert.equal(validateBackupPayload({ ...state, preferences: { ...state.preferences, folderScope: [] } }).valid, true);
  assert.equal(validateBackupPayload({ ...state, preferences: { ...state.preferences, folderScope: [42] } }).valid, false);
});

test("folder toggles cascade a branch, allow deselecting children, and restore dynamic select-all", () => {
  const folders = nestedFolders();
  assert.deepEqual(toggleFolderScope(folders, [], "a"), ["a", "a1", "a2"]);
  const partial = toggleFolderScope(folders, "all", "a1");
  assert.deepEqual(partial, ["root", "a", "b"]);
  assert.equal(toggleFolderScope(folders, partial, "a1"), "all");
  assert.deepEqual(toggleFolderScope(folders, "all", "root"), ["a", "b", "a1", "a2"]);
  assert.deepEqual(toggleFolderScope(folders, ["a"], "a"), ["a", "a1", "a2"]);
  assert.deepEqual(toggleFolderScope(folders, ["a", "a1", "a2"], "a"), []);
  assert.deepEqual(toggleFolderScope(folders, "all", "all"), []);
  assert.equal(toggleFolderScope(folders, [], "all"), "all");
});

test("task scope filtering selects exact folders, explicitly includes root tasks, and keeps query intersections", () => {
  const state = createDefaultState(now);
  state.folders = nestedFolders();
  state.tasks = [null, "a", "b", "a1", "a2"].map((folderId, order) => ({ ...state.tasks[0], id: folderId ?? "root", folderId, order }));
  state.preferences.folderScope = ["root", "a"];
  assert.deepEqual(selectVisibleTasks(state, "").map((task) => task.id), ["root", "a"]);
  state.preferences.folderScope = [];
  assert.deepEqual(selectVisibleTasks(state, ""), []);
  state.preferences.folderScope = ["a1", "b"];
  assert.deepEqual(selectVisibleTasks(state, "").map((task) => task.id), ["b", "a1"]);
  assert.deepEqual(selectVisibleTasks(state, "找不到"), []);
});

test("legacy sort options remain readable and are materialized once during hydration", () => {
  for (const mode of ["tree_manual", "global_priority", "global_due_date", "priority_then_due_date", "due_date_then_priority"]) {
    assert.equal(getTaskSortMode(getTaskSortOptions(mode)), mode);
  }
  assert.equal(getTaskSortMode({ priority: false, dueDate: false, first: "dueDate" }), "tree_manual");
  assert.equal(getTaskSortMode({ priority: true, dueDate: false, first: "dueDate" }), "global_priority");
  const state = createDefaultState(now);
  state.preferences.viewMode = "due_date_then_priority";
  assert.equal(validateBackupPayload(state).valid, true);
  assert.equal(hydrateState(state, now).preferences.viewMode, undefined);
  assert.deepEqual(hydrateState(hydrateState(state, now), now), hydrateState(state, now));
});

test("task sorting uses only enabled criteria and honors priority/date precedence", () => {
  const base = createDefaultState(now).tasks[0];
  const tasks = [
    { ...base, id: "low-early", priority: "low", dueDate: "2026-08-10", order: 0 },
    { ...base, id: "high-later", priority: "high", dueDate: "2026-08-11", order: 1 },
    { ...base, id: "high-early", priority: "high", dueDate: "2026-08-10", order: 2 },
    { ...base, id: "no-date", priority: "low", dueDate: "", order: 3 },
  ];
  const ids = (mode) => [...tasks].sort(taskComparator(mode)).map((task) => task.id);
  assert.deepEqual(ids("tree_manual"), ["low-early", "high-later", "high-early", "no-date"]);
  assert.deepEqual(ids("global_priority"), ["high-later", "high-early", "low-early", "no-date"]);
  assert.deepEqual(ids("global_due_date"), ["low-early", "high-early", "high-later", "no-date"]);
  assert.deepEqual(ids("priority_then_due_date"), ["high-early", "high-later", "low-early", "no-date"]);
  assert.deepEqual(ids("due_date_then_priority"), ["high-early", "low-early", "high-later", "no-date"]);
});

test("folder sorting summarizes selected active descendants, includes pending work, and leaves empty branches last", () => {
  const state = createDefaultState(now);
  state.folders = [...nestedFolders(),
    { id: "c", name: "C", parentId: null, order: 1, collapsed: false, createdAt: 5, updatedAt: 5 },
    { id: "empty", name: "Empty", parentId: null, order: 0, collapsed: false, createdAt: 6, updatedAt: 6 },
  ];
  const base = state.tasks[0];
  state.tasks = [
    { ...base, id: "pending", folderId: "a2", dueDate: "2026-08-20", status: "completed", pendingResolution: { targetStatus: "completed", executeAt: now + 8_000 } },
    { ...base, id: "early", folderId: "b", dueDate: "2026-08-11", priority: "low" },
    { ...base, id: "undated", folderId: "c", dueDate: "" },
    { ...base, id: "resolved", folderId: "empty", dueDate: "2026-08-01", status: "completed" },
  ];
  const siblings = state.folders.filter((folder) => folder.parentId === null);
  const ids = (mode) => [...siblings].sort(folderComparator(state, mode)).map((folder) => folder.id);
  assert.deepEqual(ids("tree_manual"), ["empty", "c", "b", "a"]);
  assert.deepEqual(ids("global_priority"), ["c", "a", "b", "empty"]);
  assert.deepEqual(ids("global_due_date"), ["b", "a", "c", "empty"]);
  assert.deepEqual(ids("priority_then_due_date"), ["a", "c", "b", "empty"]);
  assert.deepEqual(ids("due_date_then_priority"), ["b", "a", "c", "empty"]);
  state.preferences.folderScope = ["b"];
  assert.deepEqual(ids("global_priority"), ["b", "empty", "c", "a"]);
});
