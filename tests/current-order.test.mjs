import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { createEmptyState, createTask, hydrateState, validateBackupPayload } = await source.load("domain.ts");
const { createStore } = await source.load("store.ts");
after(() => source.close());

function fixture() {
  const state = createEmptyState();
  state.tasks = [
    ["low-late", "low", "2026-12-20"],
    ["high-late", "high", "2026-12-15"],
    ["low-early", "low", "2026-12-01"],
    ["high-early", "high", "2026-12-05"],
    ["undated", "low", ""],
  ].map(([id, priority, dueDate], order) => createTask({ title: id, priority, dueDate, folderId: null, status: "active", notes: "", tag: "" }, 1, id, order));
  return state;
}
const ids = (store) => [...store.getState().tasks].sort((a, b) => a.order - b.order).map((task) => task.id);

test("successive stable sort actions make the last criterion primary and undo atomically", () => {
  const store = createStore(fixture());
  const original = ids(store);
  store.dispatch({ type: "sort-current-order", criterion: "dueDate" });
  const byDate = ["low-early", "high-early", "high-late", "low-late", "undated"];
  assert.deepEqual(ids(store), byDate);
  store.dispatch({ type: "sort-current-order", criterion: "priority" });
  assert.deepEqual(ids(store), ["high-early", "high-late", "low-early", "low-late", "undated"]);
  const sorted = store.getState();
  store.dispatch({ type: "sort-current-order", criterion: "priority" });
  assert.equal(store.getState(), sorted);
  store.undo(); assert.deepEqual(ids(store), byDate);
  store.undo(); assert.deepEqual(ids(store), original);
  store.redo(); assert.deepEqual(ids(store), byDate);
});

test("dragging across priorities and overdue dates updates the single order without reprioritizing", () => {
  const state = fixture();
  state.tasks[0].dueDate = "2020-01-01";
  const store = createStore(state);
  store.dispatch({ type: "sort-current-order", criterion: "priority" });
  store.dispatch({ type: "move-task", id: "low-late", folderId: null, priority: "low", targetIndex: 0 });
  assert.equal(ids(store)[0], "low-late");
  assert.equal(store.getState().tasks[0].priority, "low");
  assert.deepEqual(ids(createStore(hydrateState(store.getState()))), ids(store));
  store.dispatch({ type: "set-task-priority", id: "undated", priority: "high" });
  assert.equal(ids(store).at(-1), "undated");
});

test("filtered sorting leaves hidden peers in place and dates edited later do not silently resort", () => {
  const store = createStore(fixture());
  store.dispatch({ type: "sort-current-order", criterion: "dueDate", taskIds: ["low-late", "low-early"] });
  assert.deepEqual(ids(store), ["low-early", "high-late", "low-late", "high-early", "undated"]);
  const before = ids(store);
  store.dispatch({ type: "reschedule-task", id: "low-early", dueDate: "2027-01-01", source: "detail" });
  assert.deepEqual(ids(store), before);
  assert.equal(validateBackupPayload(store.getState()).valid, true);
  assert.equal(store.getState().preferences.viewMode, undefined);
});

test("folders use descendant aggregates, stable ties, and one history entry with tasks", () => {
  const state = fixture();
  state.folders = ["a", "b", "c", "empty"].map((id, order) => ({ id, name: id, parentId: null, order, collapsed: id === "a", createdAt: 1, updatedAt: 1 }));
  state.folders.push({ id: "child", name: "child", parentId: "a", order: 0, collapsed: false, createdAt: 1, updatedAt: 1 });
  state.tasks.forEach((task, i) => { task.folderId = ["c", "b", "a", "child", "c"][i]; });
  const store = createStore(state);
  const folders = () => [...store.getState().folders].filter((f) => !f.parentId).sort((a, b) => a.order - b.order).map((f) => f.id);
  store.dispatch({ type: "sort-current-order", criterion: "dueDate" });
  assert.deepEqual(folders(), ["a", "b", "c", "empty"]);
  store.dispatch({ type: "sort-current-order", criterion: "priority" });
  assert.deepEqual(folders(), ["a", "b", "c", "empty"]);
  assert.equal(store.getState().folders[0].collapsed, true);
  assert.equal(store.getState().folders.at(-1).parentId, "a");
});

test("legacy live sort modes materialize once and cannot override subsequent manual ordering", () => {
  for (const mode of ["global_priority", "global_due_date", "priority_then_due_date", "due_date_then_priority"]) {
    const state = fixture(); state.preferences.viewMode = mode;
    const migrated = hydrateState(state);
    assert.equal(migrated.preferences.viewMode, undefined);
    const store = createStore(migrated);
    store.dispatch({ type: "move-task", id: "undated", folderId: null, priority: "low", targetIndex: 0 });
    assert.deepEqual(ids(createStore(hydrateState(store.getState()))), ids(store));
    assert.equal(ids(store)[0], "undated");
  }
});

test("cancelling a pending resolution keeps the newly sorted position", () => {
  const store = createStore(fixture());
  store.dispatch({ type: "start-task-resolution", id: "high-early", targetStatus: "completed" });
  store.dispatch({ type: "sort-current-order", criterion: "priority" });
  const before = ids(store);
  store.dispatch({ type: "cancel-task-resolution", id: "high-early" });
  assert.deepEqual(ids(store), before);
  assert.equal(store.getState().tasks.find((task) => task.id === "high-early").status, "active");
});
