import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { loadDirectoryWorkspace } = await source.load("workspace-loader.ts");
after(() => source.close());

test("loading continues beyond 30 seconds when files keep completing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let report, finish, signal;
  const loading = loadDirectoryWorkspace({
    loadWorkspace(options) {
      report = options.onProgress;
      signal = options.signal;
      report({ completedTasks: 0, totalTasks: 83, pendingPaths: ["workspace.json"] });
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  for (let position = 1; position <= 6; position++) {
    t.mock.timers.tick(10_000);
    report({ completedTasks: position, totalTasks: 83, pendingPaths: [`tasks/${position}/task.json`] });
    assert.equal(signal.aborted, false);
  }
  const result = { recovered: true };
  finish(result);
  assert.equal(await loading, result);
  assert.equal(signal.aborted, true);
});

test("a stalled native read reports all pending files and stops progress after recovery", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let report, signal, finish;
  const messages = [];
  const loading = loadDirectoryWorkspace({
    loadWorkspace(options) {
      report = options.onProgress;
      signal = options.signal;
      report({ completedTasks: 12, totalTasks: 83, pendingPaths: ["tasks/a/task.json", "tasks/b/description.md"] });
      return new Promise((resolve) => { finish = resolve; });
    },
  }, (message) => messages.push(message));
  const rejected = assert.rejects(loading, /tasks\/a\/task\.json、tasks\/b\/description\.md/);
  t.mock.timers.tick(30_000);
  await rejected;
  assert.equal(signal.aborted, true);
  assert.match(messages[0], /12\/83/);
  report({ completedTasks: 83, totalTasks: 83, pendingPaths: [] });
  finish({ recovered: true });
  await Promise.resolve();
  assert.equal(messages.length, 1);
});

test("native file errors remain intact and close the loading deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const error = new DOMException("Access revoked", "NotAllowedError");
  let signal;
  await assert.rejects(loadDirectoryWorkspace({
    async loadWorkspace(options) {
      signal = options.signal;
      options.onProgress({ completedTasks: 0, totalTasks: 0, pendingPaths: ["workspace.json"] });
      throw error;
    },
  }), (actual) => actual === error);
  assert.equal(signal.aborted, true);
  t.mock.timers.tick(60_000);
});
