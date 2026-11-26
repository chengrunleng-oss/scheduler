import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { analyzeMerge, applyMergePlan } = await source.load("merge.ts");
const { createEmptyState } = await source.load("domain.ts");
after(() => source.close());

function task(id, title, createdAt = 100) {
  return { id, title, notes: "", descriptionMarkdown: "", priority: "low", dueDate: "", tag: "", status: "active", folderId: null, order: 0, resolvedAt: null, pendingResolution: null, rescheduleHistory: [], statusHistory: [], createdAt, updatedAt: createdAt };
}

function snapshot({ tasks = [], folders = [], workLogs = [], attachments = [], attachmentFolders, blobs = new Map(), metadata } = {}) {
  const value = { state: { ...createEmptyState(), tasks, folders }, workLogs, attachments, attachmentBlobs: blobs };
  if (attachmentFolders) value.attachmentFolders = attachmentFolders;
  if (metadata) value.metadata = metadata;
  return value;
}

test("merge adds a new task while preserving current preferences", () => {
  const current = snapshot();
  current.state.preferences.theme = "dark";
  const incoming = snapshot({ tasks: [task("task-new", "Imported")] });
  incoming.state.preferences.theme = "light";
  const plan = analyzeMerge(current, incoming);
  assert.equal(plan.summary.added, 1);
  const result = applyMergePlan(plan);
  assert.deepEqual(result.workspace.state.tasks.map((item) => item.id), ["task-new"]);
  assert.equal(result.workspace.state.preferences.theme, "dark");
});

test("reapplying an identical snapshot is idempotent", () => {
  const current = snapshot({ tasks: [task("task-1", "Same")] });
  const plan = analyzeMerge(current, snapshot({ tasks: [task("task-1", "Same")] }));
  assert.equal(plan.summary.unchanged, 1);
  const result = applyMergePlan(plan);
  assert.equal(result.applied, 0);
  assert.equal(result.workspace.state.tasks.length, 1);
});

test("matching timestamps and titles with different ids are only suspected duplicates", () => {
  const current = snapshot({ tasks: [task("task-current", "Same title", 200)] });
  const incoming = snapshot({ tasks: [task("task-imported", " same title ", 200)] });
  const plan = analyzeMerge(current, incoming);
  assert.equal(plan.summary.suspectedDuplicates, 1);
  const result = applyMergePlan(plan);
  assert.deepEqual(result.workspace.state.tasks.map((item) => item.id), ["task-current"]);
});

test("same id with different content is a conflict without a revision proof", () => {
  const current = snapshot({ tasks: [task("task-1", "Current")] });
  const incoming = snapshot({ tasks: [task("task-1", "Imported")] });
  const plan = analyzeMerge(current, incoming);
  assert.equal(plan.summary.conflicts, 1);
  assert.equal(applyMergePlan(plan).workspace.state.tasks[0].title, "Current");
});

test("a direct entity revision is classified as a safe update", () => {
  const currentTask = task("task-1", "Current");
  const incomingTask = task("task-1", "Imported");
  const revision = (revisionId, parentRevisionId, contentHash) => ({ revisionId, parentRevisionId, contentHash, createdAt: 100, updatedAt: 101 });
  const metadata = (entityRevisions) => ({ schemaVersion: 6, workspaceId: "workspace", snapshotId: crypto.randomUUID(), parentSnapshotId: null, exportedAt: new Date(0).toISOString(), contentSummary: { tasks: 1, folders: 0, workLogs: 0, attachments: 0, attachmentBytes: 0 }, entityRevisions, tombstones: [] });
  const current = snapshot({ tasks: [currentTask], metadata: metadata({ "task:task-1": revision("r1", null, "one") }) });
  const incoming = snapshot({ tasks: [incomingTask], metadata: metadata({ "task:task-1": revision("r2", "r1", "two") }) });
  const plan = analyzeMerge(current, incoming);
  assert.equal(plan.summary.updated, 1);
  assert.equal(applyMergePlan(plan).workspace.state.tasks[0].title, "Imported");
});

test("attachments with different ids and the same content hash are deduplicated", () => {
  const base = task("task-1", "Task");
  const attachment = (id, name) => ({ id, taskId: "task-1", name, type: "text/plain", size: 3, lastModified: 100, kind: "text", createdAt: 100, contentHash: "sha256:same" });
  const current = snapshot({ tasks: [base], attachments: [attachment("a-current", "current.txt")], blobs: new Map([["a-current", new Blob(["abc"]) ]]) });
  const incoming = snapshot({ tasks: [base], attachments: [attachment("a-import", "imported.txt")], blobs: new Map([["a-import", new Blob(["abc"]) ]]) });
  const plan = analyzeMerge(current, incoming);
  assert.equal(plan.summary.unchanged, 2);
  assert.equal(applyMergePlan(plan).workspace.attachments.length, 1);
});

test("deletion tombstones preserve current data by default and can be explicitly applied", () => {
  const current = snapshot({ tasks: [task("task-1", "Current")] });
  const incoming = snapshot({ metadata: { schemaVersion: 6, workspaceId: "workspace", snapshotId: "snapshot", parentSnapshotId: null, exportedAt: new Date(0).toISOString(), contentSummary: { tasks: 0, folders: 0, workLogs: 0, attachments: 0, attachmentBytes: 0 }, entityRevisions: {}, tombstones: [{ deletionId: "delete-1", entityType: "task", entityId: "task-1", deletedAt: 300 }] } });
  const plan = analyzeMerge(current, incoming);
  assert.equal(plan.summary.deletions, 1);
  assert.equal(applyMergePlan(plan).workspace.state.tasks.length, 1);
  assert.equal(applyMergePlan(plan, { "delete:task:task-1": "use-imported" }).workspace.state.tasks.length, 0);
});

test("worklog conflicts can keep both records with an imported conflict identity", () => {
  const base = task("task-1", "Task");
  const worklog = (content) => ({ id: "task-1::2026-08-14", taskId: "task-1", workDate: "2026-08-14", contentMarkdown: content, progressPercent: 50, createdAt: 100, updatedAt: 200 });
  const plan = analyzeMerge(
    snapshot({ tasks: [base], workLogs: [worklog("current")] }),
    snapshot({ tasks: [base], workLogs: [worklog("incoming")] }),
  );
  const item = plan.items.find((entry) => entry.entityType === "worklog");
  assert.ok(item.allowedDecisions.includes("keep-both"));
  const result = applyMergePlan(plan, { [item.key]: "keep-both" });
  assert.equal(result.workspace.workLogs.length, 2);
  assert.equal(result.workspace.workLogs.find((entry) => entry.id !== "task-1::2026-08-14").conflictOrigin, "imported");
});

test("repeated keep-both for a worklog conflict is idempotent (TEST-V08-009)", () => {
  const base = task("task-1", "Task");
  const worklog = (content) => ({ id: "task-1::2026-08-14", taskId: "task-1", workDate: "2026-08-14", contentMarkdown: content, progressPercent: 50, createdAt: 100, updatedAt: 200 });
  const incoming = snapshot({ tasks: [base], workLogs: [worklog("incoming")] });
  const first = applyMergePlan(analyzeMerge(snapshot({ tasks: [base], workLogs: [worklog("current")] }), incoming), { "worklog:task-1::2026-08-14": "keep-both" });
  assert.equal(first.workspace.workLogs.length, 2);
  const second = applyMergePlan(analyzeMerge(first.workspace, incoming), { "worklog:task-1::2026-08-14": "keep-both" });
  assert.equal(second.applied, 0);
  assert.equal(second.workspace.workLogs.length, 2);
  assert.equal(new Set(second.workspace.workLogs.map((entry) => entry.id)).size, 2);
});

test("repeated keep-both for a task conflict is idempotent (TEST-V08-009)", () => {
  const incoming = snapshot({ tasks: [task("task-1", "Incoming")] });
  const first = applyMergePlan(analyzeMerge(snapshot({ tasks: [task("task-1", "Current")] }), incoming), { "task:task-1": "keep-both" });
  assert.equal(first.workspace.state.tasks.length, 2);
  const second = applyMergePlan(analyzeMerge(first.workspace, incoming), { "task:task-1": "keep-both" });
  assert.equal(second.applied, 0);
  assert.equal(second.workspace.state.tasks.length, 2);
  assert.equal(new Set(second.workspace.state.tasks.map((entry) => entry.id)).size, 2);
});

test("repeated keep-both for a folder conflict is idempotent (TEST-V08-009)", () => {
  const folder = (name) => ({ id: "folder-1", name, parentId: null, order: 0, collapsed: false, createdAt: 100, updatedAt: 100 });
  const incoming = snapshot({ folders: [folder("Incoming")] });
  const first = applyMergePlan(analyzeMerge(snapshot({ folders: [folder("Current")] }), incoming), { "folder:folder-1": "keep-both" });
  assert.equal(first.workspace.state.folders.length, 2);
  const second = applyMergePlan(analyzeMerge(first.workspace, incoming), { "folder:folder-1": "keep-both" });
  assert.equal(second.applied, 0);
  assert.equal(second.workspace.state.folders.length, 2);
  assert.equal(new Set(second.workspace.state.folders.map((entry) => entry.id)).size, 2);
});

test("repeated keep-both for an attachment conflict is idempotent (TEST-V08-009)", () => {
  const base = task("task-1", "Task");
  const attachment = (hash) => ({ id: "a-1", taskId: "task-1", name: "notes.txt", type: "text/plain", size: 3, lastModified: 100, kind: "text", createdAt: 100, contentHash: hash });
  const incoming = snapshot({ tasks: [base], attachments: [attachment("sha256:incoming")], blobs: new Map([["a-1", new Blob(["incoming"])]]) });
  const first = applyMergePlan(analyzeMerge(snapshot({ tasks: [base], attachments: [attachment("sha256:current")], blobs: new Map([["a-1", new Blob(["current"])]]) }), incoming), { "attachment:a-1": "keep-both" });
  assert.equal(first.workspace.attachments.length, 2);
  const second = applyMergePlan(analyzeMerge(first.workspace, incoming), { "attachment:a-1": "keep-both" });
  assert.equal(second.applied, 0);
  assert.equal(second.workspace.attachments.length, 2);
  assert.equal(second.workspace.attachmentBlobs.size, 2);
  assert.equal(new Set(second.workspace.attachments.map((entry) => entry.id)).size, 2);
});

test("keep-both with changed content under the same id gets a distinct conflict id (TEST-V08-009)", () => {
  const base = task("task-1", "Task");
  const worklog = (content) => ({ id: "task-1::2026-08-14", taskId: "task-1", workDate: "2026-08-14", contentMarkdown: content, progressPercent: 50, createdAt: 100, updatedAt: 200 });
  const importA = snapshot({ tasks: [base], workLogs: [worklog("incoming-a")] });
  const first = applyMergePlan(analyzeMerge(snapshot({ tasks: [base], workLogs: [worklog("current")] }), importA), { "worklog:task-1::2026-08-14": "keep-both" });
  const importB = snapshot({ tasks: [base], workLogs: [worklog("incoming-b")] });
  const second = applyMergePlan(analyzeMerge(first.workspace, importB), { "worklog:task-1::2026-08-14": "keep-both" });
  assert.equal(second.workspace.workLogs.length, 3);
  const ids = second.workspace.workLogs.map((entry) => entry.id);
  assert.equal(new Set(ids).size, 3);
  const importedIds = ids.filter((id) => id !== "task-1::2026-08-14");
  assert.equal(importedIds.length, 2);
  assert.ok(importedIds.every((id) => id.startsWith("worklog-imported-")));
  const third = applyMergePlan(analyzeMerge(second.workspace, importB), { "worklog:task-1::2026-08-14": "keep-both" });
  assert.equal(third.applied, 0);
  assert.equal(third.workspace.workLogs.length, 3);
});

test("task reschedule and status histories merge by stable event id", () => {
  const current = task("task-1", "Task");
  current.rescheduleHistory = [{ eventId: "event-a", fromDate: "", toDate: "2026-08-15", changedAt: 200, reason: "A", source: "quick" }];
  current.statusHistory = [{ eventId: "status-a", fromStatus: "active", toStatus: "completed", changedAt: 210, source: "resolution" }];
  const imported = structuredClone(current);
  imported.rescheduleHistory = [{ eventId: "event-b", fromDate: "2026-08-15", toDate: "2026-08-16", changedAt: 300, reason: "B", source: "detail" }];
  imported.statusHistory = [{ eventId: "status-b", fromStatus: "completed", toStatus: "active", changedAt: 310, source: "restore" }];
  const plan = analyzeMerge(snapshot({ tasks: [current] }), snapshot({ tasks: [imported] }));
  assert.equal(plan.summary.updated, 1);
  const merged = applyMergePlan(plan).workspace.state.tasks[0];
  assert.deepEqual(merged.rescheduleHistory.map((entry) => entry.eventId), ["event-a", "event-b"]);
  assert.deepEqual(merged.statusHistory.map((entry) => entry.eventId), ["status-a", "status-b"]);
  const repeated = applyMergePlan(analyzeMerge(snapshot({ tasks: [merged] }), snapshot({ tasks: [imported] }))).workspace.state.tasks[0];
  assert.equal(repeated.rescheduleHistory.length, 2);
  assert.equal(repeated.statusHistory.length, 2);
});

test("different content under the same task event id remains a conflict", () => {
  const current = task("task-1", "Task");
  const imported = task("task-1", "Task");
  current.rescheduleHistory = [{ eventId: "event-a", fromDate: "", toDate: "2026-08-15", changedAt: 200, reason: "current", source: "quick" }];
  imported.rescheduleHistory = [{ ...current.rescheduleHistory[0], reason: "incoming" }];
  const plan = analyzeMerge(snapshot({ tasks: [current] }), snapshot({ tasks: [imported] }));
  assert.equal(plan.summary.conflicts, 1);
  assert.equal(applyMergePlan(plan).workspace.state.tasks[0].rescheduleHistory[0].reason, "current");
});

test("moving or renaming an attachment is no longer treated as unchanged (TEST-V10-022)", () => {
  const base = task("task-1", "Base");
  const attachment = (overrides = {}) => ({ id: "a-1", taskId: "task-1", name: "报告.pdf", type: "application/pdf", size: 3, lastModified: 100, kind: "pdf", createdAt: 100, contentHash: "sha256:same", ...overrides });
  const blobs = () => new Map([["a-1", new Blob(["abc"])]]);
  const current = snapshot({ tasks: [base], attachments: [attachment()], blobs: blobs() });

  const moved = analyzeMerge(current, snapshot({ tasks: [base], attachments: [attachment({ folder: "归档/2026" })], blobs: blobs() }));
  const movedItem = moved.items.find((entry) => entry.entityType === "attachment");
  assert.equal(movedItem.status, "safe-update");
  assert.equal(movedItem.defaultDecision, "use-imported");
  assert.equal(applyMergePlan(moved).workspace.attachments[0].folder, "归档/2026");

  const renamed = analyzeMerge(current, snapshot({ tasks: [base], attachments: [attachment({ name: "报告-v2.pdf" })], blobs: blobs() }));
  const renamedItem = renamed.items.find((entry) => entry.entityType === "attachment");
  assert.equal(renamedItem.status, "safe-update");
  assert.equal(applyMergePlan(renamed).workspace.attachments[0].name, "报告-v2.pdf");

  const identical = analyzeMerge(current, snapshot({ tasks: [base], attachments: [attachment()], blobs: blobs() }));
  assert.equal(identical.items.find((entry) => entry.entityType === "attachment").status, "unchanged");

  const edited = analyzeMerge(current, snapshot({ tasks: [base], attachments: [attachment({ contentHash: "sha256:other" })], blobs: new Map([["a-1", new Blob(["xyz"])]]) }));
  assert.equal(edited.items.find((entry) => entry.entityType === "attachment").status, "conflict");
});

test("empty attachment folders survive a merge (TEST-V10-022)", () => {
  const base = task("task-1", "Base");
  const plan = analyzeMerge(
    snapshot({ tasks: [base], attachmentFolders: { "task-1": ["空目录"] } }),
    snapshot({ tasks: [base], attachmentFolders: { "task-1": ["归档", "归档/2026"] } }),
  );
  // 顺序与目录树一致：先父目录（同层按名称），再子目录。
  assert.deepEqual(applyMergePlan(plan).workspace.attachmentFolders, { "task-1": ["归档", "空目录", "归档/2026"] });
  // 两边都没有清单时保持缺省，不写入空对象。
  assert.equal(applyMergePlan(analyzeMerge(snapshot({ tasks: [base] }), snapshot({ tasks: [base] }))).workspace.attachmentFolders, undefined);
});

function version(id, overrides = {}) {
  return { id, taskId: "task-1", workDate: "2026-11-25", contentMarkdown: id, progressPercent: 20, createdAt: 100, updatedAt: 100, chainId: id, parentId: null, fixed: true, autoFixedAt: 100, deletedAt: null, attachmentRefs: {}, ...overrides };
}

test("importing a conflicting fixed record preserves the original and remaps its complete descendant chain", () => {
  const base = task("task-1", "Task");
  const current = snapshot({ tasks: [base], workLogs: [version("root", { contentMarkdown: "original" })] });
  const incoming = snapshot({ tasks: [base], workLogs: [version("child", { parentId: "root", chainId: "root" }), version("root", { contentMarkdown: "different original" }), version("grandchild", { parentId: "child", chainId: "root", fixed: false, deletedAt: 300 })] });
  const first = applyMergePlan(analyzeMerge(current, incoming), { "worklog:root": "use-imported" });
  assert.equal(first.workspace.workLogs.find((record) => record.id === "root").contentMarkdown, "original");
  const imported = first.workspace.workLogs.find((record) => record.contentMarkdown === "different original");
  const child = first.workspace.workLogs.find((record) => record.contentMarkdown === "child");
  const grandchild = first.workspace.workLogs.find((record) => record.contentMarkdown === "grandchild");
  assert.notEqual(imported.id, "root");
  assert.equal(child.parentId, imported.id);
  assert.equal(grandchild.parentId, child.id);
  assert.equal(child.chainId, imported.chainId);
  assert.equal(grandchild.deletedAt, 300);
  const repeated = applyMergePlan(analyzeMerge(first.workspace, incoming), { "worklog:root": "use-imported" });
  assert.equal(repeated.applied, 0);
  assert.equal(repeated.workspace.workLogs.length, first.workspace.workLogs.length);
});

test("rejecting an incoming conflicting parent also skips its dependent children", () => {
  const base = task("task-1", "Task");
  const current = snapshot({ tasks: [base], workLogs: [version("root", { contentMarkdown: "original" })] });
  const incoming = snapshot({ tasks: [base], workLogs: [version("root", { contentMarkdown: "other" }), version("child", { parentId: "root", chainId: "root" })] });
  const merged = applyMergePlan(analyzeMerge(current, incoming));
  assert.deepEqual(merged.workspace.workLogs.map((record) => record.id), ["root"]);
  assert.equal(merged.skipped, 2);
});

test("a newest-first history of 5000 linked records imports without overflowing the call stack", () => {
  const base = task("task-1", "Task");
  const records = Array.from({ length: 5000 }, (_, index) => version(`node-${index}`, {
    chainId: "node-0",
    parentId: index ? `node-${index - 1}` : null,
  })).reverse();
  const merged = applyMergePlan(analyzeMerge(snapshot({ tasks: [base] }), snapshot({ tasks: [base], workLogs: records })));
  assert.equal(merged.workspace.workLogs.length, 5000);
  assert.equal(merged.applied, 5000);
  const byId = new Map(merged.workspace.workLogs.map((record) => [record.id, record]));
  assert.equal(byId.get("node-0").parentId, null);
  for (let index = 1; index < 5000; index++) {
    assert.equal(byId.get(`node-${index}`).parentId, `node-${index - 1}`);
    assert.equal(byId.get(`node-${index}`).chainId, "node-0");
  }
});

test("explicitly importing a leaf lock state applies both freezing and unlocking without losing its automatic-freeze marker", () => {
  const base = task("task-1", "Task");
  const unlocked = version("leaf", { fixed: false, autoFixedAt: 100 });
  const locked = { ...unlocked, fixed: true, updatedAt: 200 };
  const current = snapshot({ tasks: [base], workLogs: [unlocked] });
  const incoming = snapshot({ tasks: [base], workLogs: [locked] });
  const plan = analyzeMerge(current, incoming);
  assert.equal(applyMergePlan(plan).workspace.workLogs[0].fixed, false);
  const imported = applyMergePlan(plan, { "worklog:leaf": "use-imported" });
  assert.equal(imported.applied, 1);
  assert.equal(imported.workspace.workLogs[0].id, "leaf");
  assert.equal(imported.workspace.workLogs[0].fixed, true);
  const unlockPlan = analyzeMerge(imported.workspace, snapshot({ tasks: [base], workLogs: [{ ...unlocked, updatedAt: 300 }] }));
  assert.equal(applyMergePlan(unlockPlan).workspace.workLogs[0].fixed, true);
  const unlockedResult = applyMergePlan(unlockPlan, { "worklog:leaf": "use-imported" });
  assert.equal(unlockedResult.applied, 1);
  assert.equal(unlockedResult.workspace.workLogs[0].fixed, false);
  assert.equal(unlockedResult.workspace.workLogs[0].autoFixedAt, 100);
  assert.equal(applyMergePlan(analyzeMerge(unlockedResult.workspace, incoming)).workspace.workLogs[0].fixed, false);
});

test("an imported unlock cannot release a parent with surviving children and the merge preview explains why", () => {
  const base = task("task-1", "Task");
  const parent = version("parent");
  const current = snapshot({ tasks: [base], workLogs: [parent, version("child", { parentId: "parent", chainId: "parent" })] });
  const incoming = snapshot({ tasks: [base], workLogs: [{ ...parent, fixed: false }] });
  const plan = analyzeMerge(current, incoming);
  assert.match(plan.items.find((item) => item.key === "worklog:parent").reason, /后续引用.*保持固定/);
  const merged = applyMergePlan(plan, { "worklog:parent": "use-imported" });
  assert.equal(merged.workspace.workLogs.find((record) => record.id === "parent").fixed, true);
});

test("keeping both tasks duplicates their records with stable task, parent and chain identities", () => {
  const records = [version("root"), version("child", { parentId: "root", chainId: "root" })];
  const current = snapshot({ tasks: [task("task-1", "Current")], workLogs: records });
  const incoming = snapshot({ tasks: [task("task-1", "Other")], workLogs: records });
  const merged = applyMergePlan(analyzeMerge(current, incoming), { "task:task-1": "keep-both" });
  const copiedTask = merged.workspace.state.tasks.find((entry) => entry.id !== "task-1");
  const copied = merged.workspace.workLogs.filter((record) => record.taskId === copiedTask.id);
  assert.equal(copied.length, 2);
  assert.equal(copied.find((record) => record.parentId).parentId, copied.find((record) => !record.parentId).id);
  assert.equal(new Set(copied.map((record) => record.chainId)).size, 1);
  const repeated = applyMergePlan(analyzeMerge(merged.workspace, incoming), { "task:task-1": "keep-both" });
  assert.equal(repeated.applied, 0);
  assert.equal(repeated.workspace.workLogs.length, 4);
});

test("historical attachment hash deduplication remaps frozen record references", () => {
  const base = task("task-1", "Task");
  const meta = (id) => ({ id, taskId: "task-1", name: "snapshot.txt", type: "text/plain", size: 3, lastModified: 100, kind: "text", createdAt: 100, historical: true, contentHash: "same" });
  const current = snapshot({ tasks: [base], attachments: [meta("old-snapshot")], blobs: new Map([["old-snapshot", new Blob(["abc"])]]) });
  const incoming = snapshot({ tasks: [base], attachments: [meta("incoming-snapshot")], blobs: new Map([["incoming-snapshot", new Blob(["abc"])] ]), workLogs: [version("root", { attachmentRefs: { original: "incoming-snapshot" } })] });
  const merged = applyMergePlan(analyzeMerge(current, incoming));
  assert.equal(merged.workspace.attachments.length, 1);
  assert.deepEqual(merged.workspace.workLogs[0].attachmentRefs, { original: "old-snapshot" });
});

test("a frozen reference cannot be imported as a link to a mutable live attachment", () => {
  const base = task("task-1", "Task");
  const live = { id: "live", taskId: "task-1", name: "live.txt", type: "text/plain", size: 3, lastModified: 100, kind: "text", createdAt: 100 };
  const incoming = snapshot({ tasks: [base], attachments: [live], blobs: new Map([["live", new Blob(["abc"])]]), workLogs: [version("root", { attachmentRefs: { original: "live" } })] });
  assert.throws(() => applyMergePlan(analyzeMerge(snapshot({ tasks: [base] }), incoming)), /历史附件引用/);
});

test("merge deletion markers cannot delete a fixed record or a referenced historical attachment", () => {
  const base = task("task-1", "Task");
  const meta = { id: "history", taskId: "task-1", name: "snapshot.txt", type: "text/plain", size: 3, lastModified: 100, kind: "text", createdAt: 100, historical: true };
  const current = snapshot({ tasks: [base], workLogs: [version("root", { attachmentRefs: { original: "history" } })], attachments: [meta], blobs: new Map([["history", new Blob(["abc"])]]) });
  const incoming = snapshot({ tasks: [base], metadata: { schemaVersion: 7, workspaceId: "workspace", snapshotId: "snapshot", parentSnapshotId: null, exportedAt: new Date(0).toISOString(), contentSummary: { tasks: 1, folders: 0, workLogs: 0, attachments: 0, attachmentBytes: 0 }, entityRevisions: {}, tombstones: [{ deletionId: "del-record", entityType: "worklog", entityId: "root", deletedAt: 300 }, { deletionId: "del-attachment", entityType: "attachment", entityId: "history", deletedAt: 300 }] } });
  const merged = applyMergePlan(analyzeMerge(current, incoming), { "delete:worklog:root": "use-imported", "delete:attachment:history": "use-imported" });
  assert.equal(merged.workspace.workLogs.length, 1);
  assert.equal(merged.workspace.attachments.length, 1);
});

test("a conflicting historical attachment never overwrites bytes referenced by an existing version", () => {
  const base = task("task-1", "Task");
  const attachment = (contentHash) => ({ id: "history", taskId: "task-1", name: "snapshot.txt", type: "text/plain", size: 3, lastModified: 100, kind: "text", createdAt: 100, historical: true, contentHash });
  const current = snapshot({ tasks: [base], workLogs: [version("current", { attachmentRefs: { original: "history" } })], attachments: [attachment("old")], blobs: new Map([["history", new Blob(["old"])]]) });
  const incoming = snapshot({ tasks: [base], workLogs: [version("imported", { attachmentRefs: { original: "history" } })], attachments: [attachment("new")], blobs: new Map([["history", new Blob(["new"])]]) });
  const merged = applyMergePlan(analyzeMerge(current, incoming), { "attachment:history": "use-imported" });
  assert.equal(merged.workspace.attachmentBlobs.size, 2);
  assert.equal(merged.workspace.workLogs.find((record) => record.id === "current").attachmentRefs.original, "history");
  const importedReference = merged.workspace.workLogs.find((record) => record.id === "imported").attachmentRefs.original;
  assert.notEqual(importedReference, "history");
  assert.equal(merged.workspace.attachments.find((meta) => meta.id === importedReference).historical, true);
});

test("task copies remap ordinary and historical attachments together with record references", () => {
  const attachment = (id, historical = false) => ({ id, taskId: "task-1", name: `${id}.txt`, type: "text/plain", size: 3, lastModified: 100, kind: "text", createdAt: 100, historical, contentHash: id });
  const make = (title) => snapshot({ tasks: [task("task-1", title)], workLogs: [version("root", { contentMarkdown: "[文档](attachment:original)", attachmentRefs: { original: "history" } })], attachments: [attachment("original"), attachment("history", true)], blobs: new Map([["original", new Blob(["new"])], ["history", new Blob(["old"])]]) });
  const incoming = make("Incoming");
  const merged = applyMergePlan(analyzeMerge(make("Current"), incoming), { "task:task-1": "keep-both" });
  const copiedTask = merged.workspace.state.tasks.find((entry) => entry.id !== "task-1");
  const copiedRecord = merged.workspace.workLogs.find((record) => record.taskId === copiedTask.id);
  const copiedAttachments = merged.workspace.attachments.filter((meta) => meta.taskId === copiedTask.id);
  assert.equal(copiedAttachments.length, 2);
  const ordinary = copiedAttachments.find((meta) => !meta.historical);
  const historical = copiedAttachments.find((meta) => meta.historical);
  assert.equal(copiedRecord.contentMarkdown, `[文档](attachment:${ordinary.id})`);
  assert.deepEqual(copiedRecord.attachmentRefs, { [ordinary.id]: historical.id });
  const repeated = applyMergePlan(analyzeMerge(merged.workspace, incoming), { "task:task-1": "keep-both" });
  assert.equal(repeated.applied, 0);
  assert.equal(repeated.workspace.attachments.length, 4);
});
