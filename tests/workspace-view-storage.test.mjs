import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { loadWorkspaceView, saveWorkspaceView } = await source.load("workspace-view-storage.ts");
after(() => source.close());

function memoryStorage() {
  const entries = new Map();
  return {
    entries,
    getItem(key) { return entries.get(key) ?? null; },
    setItem(key, value) { entries.set(key, value); },
  };
}

function viewState() {
  return {
    version: 1,
    openTaskIds: ["task-1", "task-2"],
    selectedTaskId: "task-1",
    workspaceTab: "worklog",
    taskPages: [["task-1", "worklog"], ["task-2", "attachments"]],
    taskViews: [["task-1", {
      workDate: "2026-11-27",
      recordId: "record-1",
      worklogSelectionInitialized: true,
      showTrash: false,
      overview: { top: 12.5, left: 0 },
      worklog: {
        panel: { top: 4, left: 0 },
        history: { top: 300, left: 20 },
        editor: {
          recordId: "record-1",
          workDate: "2026-11-27",
          state: {
            source: { top: 452.5, left: 8 },
            preview: { top: 720, left: 0 },
            active: "preview",
            previewExpanded: false,
          },
        },
      },
      attachments: { folder: "项目/图片", position: { top: 42, left: 1 } },
    }]],
    query: "搜索任务",
    quickFilter: "today",
    tagFilter: "工作",
    board: { top: 200, left: 0 },
    taskTabScroll: { top: 0, left: 360 },
  };
}

test("workspace views round-trip every reading position without storing document contents", () => {
  const storage = memoryStorage();
  const state = viewState();
  const expected = structuredClone(state);
  state.contentMarkdown = "不得保存的正文";
  state.taskViews[0][1].worklog.editor.state.markdown = "不得保存的编辑器正文";
  state.taskViews[0][1].worklog.editor.contentMarkdown = "不应保存";
  assert.equal(saveWorkspaceView("workspace-1", state, storage), true);
  assert.deepEqual(loadWorkspaceView("workspace-1", storage), expected);
  const raw = [...storage.entries.values()][0];
  assert.doesNotMatch(raw, /不得保存|contentMarkdown|markdown/);
});

test("workspace identities keep independent tabs and positions", () => {
  const storage = memoryStorage();
  const first = viewState();
  const second = viewState();
  second.selectedTaskId = "task-2";
  second.board.top = 900;
  assert.equal(saveWorkspaceView("workspace/1", first, storage), true);
  assert.equal(saveWorkspaceView("workspace%2F1", second, storage), true);
  assert.deepEqual(loadWorkspaceView("workspace/1", storage), first);
  assert.deepEqual(loadWorkspaceView("workspace%2F1", storage), second);
  assert.equal(loadWorkspaceView("unknown", storage), null);
});

test("corrupt, oversized and unsupported stored snapshots safely return null", () => {
  const storage = memoryStorage();
  saveWorkspaceView("workspace-1", viewState(), storage);
  const key = [...storage.entries.keys()][0];
  for (const raw of ["{", "null", "[]", JSON.stringify({ ...viewState(), version: 2 }), JSON.stringify({ ...viewState(), openTaskIds: {} }), " ".repeat(5_000_001)]) {
    storage.entries.set(key, raw);
    assert.equal(loadWorkspaceView("workspace-1", storage), null);
  }
});

test("invalid positions, identifiers, pages and dates are normalized without throwing", () => {
  const storage = memoryStorage();
  const state = viewState();
  state.openTaskIds.push("task-1", "", " invalid ", 42, "bad\u0000id");
  state.selectedTaskId = "missing-task";
  state.workspaceTab = "invalid";
  state.quickFilter = "invalid";
  state.board = { top: -10, left: Infinity };
  state.taskTabScroll = { top: NaN, left: "30" };
  state.taskPages.push(["task-1", "invalid"], ["missing-task", "overview"]);
  state.taskViews.push(["task-2", { ...state.taskViews[0][1], workDate: "2026-02-30" }]);
  state.taskViews[0][1].overview = { top: -1, left: NaN };
  state.taskViews[0][1].worklog.editor.state.active = "unknown";
  state.taskViews[0][1].worklog.editor.state.source.top = -1;
  state.taskViews[0][1].attachments.folder = "../outside";
  assert.equal(saveWorkspaceView("workspace-1", state, storage), true);
  const loaded = loadWorkspaceView("workspace-1", storage);
  assert.deepEqual(loaded.openTaskIds, ["task-1", "task-2"]);
  assert.equal(loaded.selectedTaskId, null);
  assert.equal(loaded.workspaceTab, "overview");
  assert.equal(loaded.quickFilter, "all");
  assert.deepEqual(loaded.board, { top: 0, left: 0 });
  assert.deepEqual(loaded.taskTabScroll, { top: 0, left: 0 });
  assert.deepEqual(loaded.taskPages, [["task-1", "worklog"], ["task-2", "attachments"]]);
  assert.equal(loaded.taskViews.length, 1);
  assert.deepEqual(loaded.taskViews[0][1].overview, { top: 0, left: 0 });
  assert.equal(loaded.taskViews[0][1].worklog.editor.state.active, "source");
  assert.equal(loaded.taskViews[0][1].worklog.editor.state.source.top, 0);
  assert.equal(loaded.taskViews[0][1].attachments, undefined);
});

test("valid leap days and a large ordinary tab history are retained", () => {
  const storage = memoryStorage();
  const state = viewState();
  state.taskViews[0][1].workDate = "2024-02-29";
  state.openTaskIds = Array.from({ length: 1500 }, (_, index) => `task-${index}`);
  assert.equal(saveWorkspaceView("workspace-1", state, storage), true);
  const loaded = loadWorkspaceView("workspace-1", storage);
  assert.equal(loaded.openTaskIds.length, 1500);
  assert.equal(loaded.taskViews[0][1].workDate, "2024-02-29");
});

test("storage read, write, quota and unavailable global access failures are silent", () => {
  const denied = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("quota"); } };
  assert.equal(loadWorkspaceView("workspace-1", denied), null);
  assert.equal(saveWorkspaceView("workspace-1", viewState(), denied), false);
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("access denied"); } });
    assert.equal(loadWorkspaceView("workspace-1"), null);
    assert.equal(saveWorkspaceView("workspace-1", viewState()), false);
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else delete globalThis.localStorage;
  }
  assert.equal(saveWorkspaceView("", viewState(), memoryStorage()), false);
  assert.equal(loadWorkspaceView("bad\nworkspace", memoryStorage()), null);
  assert.equal(saveWorkspaceView("workspace-1", null, memoryStorage()), false);
});

test("excessive input is rejected while previously saved views remain available", () => {
  const storage = memoryStorage();
  const original = viewState();
  assert.equal(saveWorkspaceView("workspace-1", original, storage), true);
  const huge = viewState();
  huge.openTaskIds = Array.from({ length: 10_001 }, (_, index) => `task-${index}`);
  assert.equal(saveWorkspaceView("workspace-1", huge, storage), false);
  assert.deepEqual(loadWorkspaceView("workspace-1", storage), original);
});
