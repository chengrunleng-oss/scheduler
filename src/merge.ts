import type { AppState, AttachmentMeta, Folder, Task, WorkLog } from "./types.js";
import { hydrateState } from "./domain.js";
import { listAttachmentFolderPaths } from "./attachment-tree.js";
import { normalizeWorkLog, validateWorkLogGraph, isWorkLogFixed } from "./worklog-versions.js";
import { transformOutsideCodeFences } from "./ui/markdown-fences.js";
import type {
  DeletionTombstone,
  EntityRevisionMetadata,
  SnapshotEntityType,
  WorkspaceSnapshot,
} from "./workspace-backend.js";

export type MergeItemStatus = "new" | "safe-update" | "unchanged" | "suspected-duplicate" | "conflict" | "deletion";
export type MergeDecision = "keep-current" | "use-imported" | "keep-both" | "skip";

export interface MergePlanItem {
  key: string;
  entityType: SnapshotEntityType;
  entityId: string;
  label: string;
  status: MergeItemStatus;
  reason: string;
  defaultDecision: MergeDecision;
  allowedDecisions: MergeDecision[];
  matchedCurrentId?: string;
  tombstone?: DeletionTombstone;
}

export interface MergePlanSummary {
  added: number;
  updated: number;
  unchanged: number;
  suspectedDuplicates: number;
  conflicts: number;
  deletions: number;
}

export interface MergePlan {
  current: WorkspaceSnapshot;
  incoming: WorkspaceSnapshot;
  items: MergePlanItem[];
  summary: MergePlanSummary;
  compatibilityNotes: string[];
}

export interface MergeApplyResult {
  workspace: WorkspaceSnapshot;
  applied: number;
  skipped: number;
  conflictsKept: number;
}

export function analyzeMerge(current: WorkspaceSnapshot, incoming: WorkspaceSnapshot): MergePlan {
  const now = Date.now();
  current = { ...current, workLogs: current.workLogs.map((record) => normalizeWorkLog(record, now)) };
  incoming = { ...incoming, workLogs: incoming.workLogs.map((record) => normalizeWorkLog(record, now)) };
  validateWorkLogGraph(current.workLogs);
  validateWorkLogGraph(incoming.workLogs);
  const items: MergePlanItem[] = [];
  const compatibilityNotes: string[] = [];
  if (!incoming.metadata) compatibilityNotes.push("旧版备份缺少修订链信息；同标识但内容不同的项目将按冲突处理。");

  compareEntities("folder", current.state.folders, incoming.state.folders, current, incoming, items, folderLabel, findSimilarFolder);
  compareTasks(current, incoming, items);
  compareEntities("worklog", current.workLogs, incoming.workLogs, current, incoming, items, workLogLabel);
  compareAttachments(current, incoming, items);
  compareTombstones(current, incoming, items);

  const summary: MergePlanSummary = {
    added: count(items, "new"),
    updated: count(items, "safe-update"),
    unchanged: count(items, "unchanged"),
    suspectedDuplicates: count(items, "suspected-duplicate"),
    conflicts: count(items, "conflict"),
    deletions: count(items, "deletion"),
  };
  return { current, incoming, items, summary, compatibilityNotes };
}

export function applyMergePlan(plan: MergePlan, decisions: Readonly<Record<string, MergeDecision>> = {}): MergeApplyResult {
  const folderMap = new Map<string, string>();
  const taskMap = new Map<string, string>();
  const attachmentMap = new Map<string, string | null>();
  const folders = [...plan.current.state.folders];
  const tasks = [...plan.current.state.tasks];
  const workLogs = [...plan.current.workLogs];
  const attachments = [...plan.current.attachments];
  const blobs = new Map(plan.current.attachmentBlobs);
  let applied = 0;
  let skipped = 0;
  let conflictsKept = 0;

  for (const item of plan.items.filter((entry) => entry.entityType === "folder" && !entry.tombstone)) {
    const incoming = plan.incoming.state.folders.find((entry) => entry.id === item.entityId)!;
    const decision = selectedDecision(item, decisions);
    const currentIndex = folders.findIndex((entry) => entry.id === item.entityId);
    if (decision === "use-imported") {
      const next = { ...incoming, parentId: remapNullable(incoming.parentId, folderMap) };
      if (currentIndex >= 0) folders[currentIndex] = next; else folders.push(next);
      folderMap.set(incoming.id, incoming.id);
      applied += item.status === "unchanged" ? 0 : 1;
    } else if (decision === "keep-both") {
      const candidate = { ...incoming, parentId: remapNullable(incoming.parentId, folderMap), createdAt: importedCreatedAt(incoming.updatedAt) };
      const copy = keepBothCopy("folder", incoming.id, item.key, folders, candidate);
      if (copy.alreadyApplied) skipped += 1; else { folders.push(copy.value); applied += 1; }
      folderMap.set(incoming.id, copy.value.id);
    } else {
      folderMap.set(incoming.id, item.matchedCurrentId ?? incoming.id);
      skipped += item.status === "unchanged" ? 0 : 1;
      if (item.status === "conflict") conflictsKept += 1;
    }
  }

  for (const item of plan.items.filter((entry) => entry.entityType === "task" && !entry.tombstone)) {
    const incoming = plan.incoming.state.tasks.find((entry) => entry.id === item.entityId)!;
    const decision = selectedDecision(item, decisions);
    const currentIndex = tasks.findIndex((entry) => entry.id === item.entityId);
    const current = currentIndex >= 0 ? tasks[currentIndex] : undefined;
    const folderId = remapNullable(incoming.folderId, folderMap);
    if (decision === "use-imported") {
      const next = { ...incoming, ...mergeTaskEvents(current, incoming, "incoming"), folderId };
      if (currentIndex >= 0) tasks[currentIndex] = next; else tasks.push(next);
      taskMap.set(incoming.id, incoming.id);
      applied += item.status === "unchanged" ? 0 : 1;
    } else if (decision === "keep-both") {
      const candidate = { ...incoming, folderId, createdAt: importedCreatedAt(incoming.updatedAt), updatedAt: importedCreatedAt(incoming.updatedAt) };
      const copy = keepBothCopy("task", incoming.id, item.key, tasks, candidate);
      if (copy.alreadyApplied) skipped += 1; else { tasks.push(copy.value); applied += 1; }
      taskMap.set(incoming.id, copy.value.id);
    } else {
      if (current && item.entityId === current.id) tasks[currentIndex] = { ...current, ...mergeTaskEvents(current, incoming, "current") };
      taskMap.set(incoming.id, item.matchedCurrentId ?? incoming.id);
      skipped += item.status === "unchanged" ? 0 : 1;
      if (item.status === "conflict") conflictsKept += 1;
    }
  }

  const availableTaskIds = new Set(tasks.map((task) => task.id));
  for (const item of plan.items.filter((entry) => entry.entityType === "attachment" && !entry.tombstone)) {
    const incoming = plan.incoming.attachments.find((entry) => entry.id === item.entityId)!;
    const decision = selectedDecision(item, decisions);
    const taskId = taskMap.get(incoming.taskId) ?? incoming.taskId;
    if (!availableTaskIds.has(taskId)) { attachmentMap.set(incoming.id, null); skipped += 1; continue; }
    const sourceBlob = plan.incoming.attachmentBlobs.get(incoming.id);
    const currentIndex = attachments.findIndex((entry) => entry.id === incoming.id);
    const remappedTask = taskId !== incoming.taskId || (currentIndex >= 0 && attachments[currentIndex]!.taskId !== taskId);
    const immutableConflict = Boolean(currentIndex >= 0 && (incoming.historical || attachments[currentIndex]!.historical) && attachmentFingerprint(attachments[currentIndex]!) !== attachmentFingerprint(incoming));
    if ((remappedTask || decision === "keep-both" || (decision === "use-imported" && immutableConflict)) && sourceBlob) {
      const candidate = { ...incoming, taskId, createdAt: importedCreatedAt(incoming.createdAt) };
      const copy = keepBothCopy("attachment", incoming.id, `${item.key}:${taskId}`, attachments, candidate);
      if (copy.alreadyApplied) skipped += 1; else { attachments.push(copy.value); blobs.set(copy.value.id, sourceBlob); applied += 1; }
      attachmentMap.set(incoming.id, copy.value.id);
    } else if (decision === "use-imported" && sourceBlob) {
      const next = { ...incoming, taskId };
      if (currentIndex >= 0) attachments[currentIndex] = next; else attachments.push(next);
      blobs.set(next.id, sourceBlob);
      attachmentMap.set(incoming.id, next.id);
      applied += item.status === "unchanged" ? 0 : 1;
    } else {
      const retained = attachments.find((meta) => meta.id === (item.matchedCurrentId ?? incoming.id) && meta.taskId === taskId);
      attachmentMap.set(incoming.id, retained && attachmentContentHash(retained) === attachmentContentHash(incoming) ? retained.id : null);
      skipped += item.status === "unchanged" ? 0 : 1;
      if (item.status === "conflict") conflictsKept += 1;
    }
  }

  const logResult = mergeVersionedWorkLogs(plan, decisions, workLogs, taskMap, attachmentMap, availableTaskIds);
  applied += logResult.applied;
  skipped += logResult.skipped;
  conflictsKept += logResult.conflictsKept;

  applyDeletions(plan, decisions, folders, tasks, workLogs, attachments, blobs);
  const taskIds = new Set(tasks.map((task) => task.id));
  const folderIds = new Set(folders.map((folder) => folder.id));
  const state: AppState = hydrateState({
    ...plan.current.state,
    preferences: plan.current.state.preferences,
    folders: folders.filter((folder) => folder.parentId === null || folderIds.has(folder.parentId)),
    tasks: tasks.filter((task) => taskIds.has(task.id) && (task.folderId === null || folderIds.has(task.folderId))),
  });
  const mergedAttachments = attachments.filter((meta) => taskIds.has(meta.taskId));
  const workspace: WorkspaceSnapshot = {
      state,
      workLogs: workLogs.filter((record) => taskIds.has(record.taskId)),
      attachments: mergedAttachments,
      attachmentBlobs: blobs,
  };
  validateWorkLogGraph(workspace.workLogs);
  validateMergedAttachmentReferences(workspace);
  // TEST-V10-022：空目录清单取并集（并丢掉已消失的任务），否则导入后空文件夹会消失。
  const mergedFolders = mergeAttachmentFolders(plan, tasks, mergedAttachments);
  if (mergedFolders) workspace.attachmentFolders = mergedFolders;
  workspace.metadata = materializeMetadata(plan, workspace);
  return {
    workspace,
    applied,
    skipped,
    conflictsKept,
  };
}

// TEST-V10-022：合并两边的附件目录清单（按任务取并集），用存活附件补齐父级，丢弃已消失的任务。
function mergeAttachmentFolders(plan: MergePlan, tasks: Task[], attachments: AttachmentMeta[]): Record<string, string[]> | undefined {
  const sources = [plan.current.attachmentFolders, plan.incoming.attachmentFolders]
    .filter((value): value is Record<string, string[]> => Boolean(value));
  if (!sources.length) return undefined;
  const result: Record<string, string[]> = {};
  for (const task of tasks) {
    const paths = new Set<string>();
    for (const source of sources) for (const path of source[task.id] ?? []) paths.add(path);
    const folders = listAttachmentFolderPaths([...paths], attachments.filter((meta) => meta.taskId === task.id));
    if (folders.length) result[task.id] = folders;
  }
  return Object.keys(result).length ? result : undefined;
}

// Resolve ancestry before materializing children. A rejected conflicting parent is
// never silently replaced by a different local parent with the same identifier.
function mergeVersionedWorkLogs(
  plan: MergePlan,
  decisions: Readonly<Record<string, MergeDecision>>,
  records: WorkLog[],
  taskMap: Map<string, string>,
  attachmentMap: Map<string, string | null>,
  taskIds: Set<string>,
): Pick<MergeApplyResult, "applied" | "skipped" | "conflictsKept"> {
  const result = { applied: 0, skipped: 0, conflictsKept: 0 };
  const sources = new Map(plan.incoming.workLogs.map((record) => [record.id, record]));
  const items = new Map(plan.items.filter((item) => item.entityType === "worklog" && !item.tombstone).map((item) => [item.entityId, item]));
  const resolved = new Map<string, WorkLog | null>();
  const recordIndices = new Map(records.map((record, index) => [record.id, index]));
  const referencedParents = new Set(records.flatMap((record) => record.parentId ? [record.parentId] : []));
  const merge = (sourceId: string): WorkLog | null => {
    if (resolved.has(sourceId)) return resolved.get(sourceId) ?? null;
    const incoming = sources.get(sourceId)!;
    const item = items.get(sourceId)!;
    const decision = selectedDecision(item, decisions);
    const taskId = taskMap.get(incoming.taskId) ?? incoming.taskId;
    const reject = () => { resolved.set(sourceId, null); result.skipped += item.status === "unchanged" ? 0 : 1; if (item.status === "conflict") result.conflictsKept++; return null; };
    if (!taskIds.has(taskId) || decision === "skip") return reject();
    const parent = incoming.parentId ? resolved.get(incoming.parentId) ?? null : null;
    if (incoming.parentId && !parent) return reject();
    const references = Object.entries(incoming.attachmentRefs ?? {});
    if (references.some(([, id]) => attachmentMap.has(id) && attachmentMap.get(id) === null)) return reject();
    const attachmentRefs = Object.fromEntries(references.map(([id, versionId]) => [attachmentMap.get(id) ?? id, attachmentMap.get(versionId) ?? versionId]));
    const parentId = parent?.id ?? null;
    const remapped = taskId !== incoming.taskId || parentId !== incoming.parentId;
    const candidate = { ...incoming, taskId, parentId, attachmentRefs, contentMarkdown: rewriteAttachmentIds(incoming.contentMarkdown, attachmentMap) };
    const currentIndex = recordIndices.get(incoming.id) ?? -1;
    const existing = currentIndex >= 0 ? records[currentIndex]! : undefined;
    const sameContent = Boolean(existing && versionContentHash(existing) === versionContentHash(candidate));
    if (!remapped && decision === "keep-current") {
      if (!sameContent) return reject();
      resolved.set(sourceId, existing!);
      return existing!;
    }
    // Importing a competing value must not overwrite a frozen historical node.
    const immutableConflict = Boolean(existing && !sameContent && isWorkLogFixed(existing, records));
    const clone = remapped || decision === "keep-both" || immutableConflict;
    const id = clone ? `worklog-imported-${hashString(stableStringify({ sourceId, taskId, parentId, content: versionContentHash(incoming) }))}` : incoming.id;
    const chainId = parent?.chainId ?? (clone ? id : incoming.chainId ?? id);
    const next: WorkLog = { ...candidate, id, chainId, ...(clone ? { conflictOrigin: "imported" as const } : {}) };
    const nextIndex = recordIndices.get(id) ?? -1;
    if (nextIndex >= 0 && versionContentHash(records[nextIndex]!) === versionContentHash(next)) {
      let retained = records[nextIndex]!;
      if (!clone && decision === "use-imported") {
        const fixed = referencedParents.has(id) || next.fixed === true;
        // Once an automatic freeze has happened, importing an explicit unlock
        // must not erase that fact and cause the next read to freeze it again.
        const autoFixedAt = retained.autoFixedAt ?? next.autoFixedAt ?? null;
        if (retained.fixed !== fixed || retained.autoFixedAt !== autoFixedAt) {
          retained = { ...retained, fixed, autoFixedAt, updatedAt: Math.max(retained.updatedAt, next.updatedAt) };
          records[nextIndex] = retained;
          result.applied++;
        }
      }
      resolved.set(sourceId, retained);
      return retained;
    }
    if (nextIndex >= 0 && clone) throw new Error("导入记录的稳定标识发生冲突，未合并。");
    if (nextIndex >= 0) records[nextIndex] = next;
    else { recordIndices.set(id, records.length); records.push(next); }
    if (parent) {
      referencedParents.add(parent.id);
      const index = recordIndices.get(parent.id)!;
      records[index] = { ...records[index]!, fixed: true };
    }
    resolved.set(sourceId, next);
    result.applied++;
    return next;
  };
  for (const record of plan.incoming.workLogs) {
    // Backups normally list newest records first. Walk to the first unresolved
    // ancestor explicitly so a long history never consumes the JavaScript stack.
    const pending: string[] = [];
    let ancestor: WorkLog | undefined = record;
    while (ancestor && !resolved.has(ancestor.id)) {
      pending.push(ancestor.id);
      ancestor = ancestor.parentId ? sources.get(ancestor.parentId) : undefined;
    }
    while (pending.length) merge(pending.pop()!);
  }
  return result;
}

function versionContentHash(record: WorkLog): string {
  const { fixed: _fixed, autoFixedAt: _autoFixedAt, updatedAt: _updatedAt, conflictOrigin: _conflictOrigin, ...content } = record;
  return contentHash(content);
}

function rewriteAttachmentIds(markdown: string, mapping: Map<string, string | null>): string {
  return transformOutsideCodeFences(markdown, (text) => text.replace(/\]\(attachment:([^\s)]+)\)/g, (match, id: string) => {
    const mapped = mapping.get(id);
    return mapped ? `](attachment:${mapped})` : match;
  }));
}

function validateMergedAttachmentReferences(workspace: WorkspaceSnapshot): void {
  const attachments = new Map(workspace.attachments.map((meta) => [meta.id, meta]));
  for (const record of workspace.workLogs) {
    for (const id of Object.values(record.attachmentRefs ?? {})) {
      const attachment = attachments.get(id);
      if (!attachment || attachment.taskId !== record.taskId || attachment.historical !== true) throw new Error("合并将产生无效的历史附件引用，未合并。");
    }
  }
}

function currentItemsWithHash(current: WorkspaceSnapshot, incoming: AttachmentMeta): AttachmentMeta | undefined {
  return current.attachments.find((meta) => meta.taskId === incoming.taskId && Boolean(meta.historical) === Boolean(incoming.historical) && meta.contentHash === incoming.contentHash);
}

function materializeMetadata(plan: MergePlan, workspace: WorkspaceSnapshot): NonNullable<WorkspaceSnapshot["metadata"]> {
  const currentMetadata = plan.current.metadata;
  const incomingMetadata = plan.incoming.metadata;
  const entities = [
    ...workspace.state.tasks.map((value) => ["task", value] as const),
    ...workspace.state.folders.map((value) => ["folder", value] as const),
    ...workspace.workLogs.map((value) => ["worklog", value] as const),
    ...workspace.attachments.map((value) => ["attachment", value] as const),
  ];
  const entityRevisions: Record<string, EntityRevisionMetadata> = {};
  for (const [entityType, value] of entities) {
    const key = entityKey(entityType, value.id);
    const finalHash = contentHash(value);
    const currentValue = entityValue(plan.current, entityType, value.id);
    const incomingValue = entityValue(plan.incoming, entityType, value.id);
    if (currentValue && contentHash(currentValue) === finalHash && currentMetadata?.entityRevisions[key]) {
      entityRevisions[key] = currentMetadata.entityRevisions[key];
    } else if (incomingValue && contentHash(incomingValue) === finalHash && incomingMetadata?.entityRevisions[key]) {
      entityRevisions[key] = incomingMetadata.entityRevisions[key];
    } else {
      const parent = currentMetadata?.entityRevisions[key] ?? incomingMetadata?.entityRevisions[key];
      entityRevisions[key] = {
        revisionId: `revision-${hashString(`${key}:${finalHash}`)}`,
        parentRevisionId: parent?.revisionId ?? null,
        createdAt: value.createdAt,
        updatedAt: "updatedAt" in value ? value.updatedAt : value.createdAt,
        contentHash: finalHash,
      };
    }
  }
  const existingKeys = new Set(entities.map(([type, value]) => entityKey(type, value.id)));
  const tombstones = [...currentMetadata?.tombstones ?? [], ...incomingMetadata?.tombstones ?? []]
    .filter((item, index, all) => !existingKeys.has(entityKey(item.entityType, item.entityId)) && all.findIndex((entry) => entry.deletionId === item.deletionId) === index);
  const snapshotSeed = stableStringify({ parent: currentMetadata?.snapshotId ?? null, revisions: entityRevisions, tombstones });
  return {
    schemaVersion: 7,
    workspaceId: currentMetadata?.workspaceId ?? incomingMetadata?.workspaceId ?? `workspace-${hashString(snapshotSeed)}`,
    snapshotId: `snapshot-${hashString(snapshotSeed)}`,
    parentSnapshotId: currentMetadata?.snapshotId ?? null,
    exportedAt: incomingMetadata?.exportedAt ?? currentMetadata?.exportedAt ?? new Date(0).toISOString(),
    contentSummary: {
      tasks: workspace.state.tasks.length,
      folders: workspace.state.folders.length,
      workLogs: workspace.workLogs.length,
      attachments: workspace.attachments.length,
      attachmentBytes: workspace.attachments.reduce((total, item) => total + item.size, 0),
    },
    entityRevisions,
    tombstones,
  };
}

function entityValue(snapshot: WorkspaceSnapshot, entityType: SnapshotEntityType, id: string): unknown {
  if (entityType === "task") return snapshot.state.tasks.find((item) => item.id === id);
  if (entityType === "folder") return snapshot.state.folders.find((item) => item.id === id);
  if (entityType === "worklog") return snapshot.workLogs.find((item) => item.id === id);
  return snapshot.attachments.find((item) => item.id === id);
}

function compareTasks(current: WorkspaceSnapshot, incoming: WorkspaceSnapshot, output: MergePlanItem[]): void {
  const currentById = new Map(current.state.tasks.map((item) => [item.id, item]));
  for (const item of incoming.state.tasks) {
    const key = entityKey("task", item.id);
    const existing = currentById.get(item.id);
    if (!existing) {
      const similar = findSimilarTask(item, current.state.tasks, current.state, incoming.state);
      if (similar) {
        const entry = planItem(key, "task", item.id, taskLabel(item), "suspected-duplicate", "标识不同，但名称、创建时间和位置高度相似。", "skip", ["skip", "use-imported", "keep-both"]);
        entry.matchedCurrentId = similar.id;
        output.push(entry);
      } else output.push(planItem(key, "task", item.id, taskLabel(item), "new", "当前工作区中不存在该标识。", "use-imported", ["use-imported", "skip"]));
      continue;
    }

    const eventConflict = hasEventConflict(existing.rescheduleHistory, item.rescheduleHistory)
      || hasEventConflict(existing.statusHistory, item.statusHistory);
    if (contentHash(existing) === contentHash(item)) {
      output.push(planItem(key, "task", item.id, taskLabel(item), "unchanged", "标识、字段和事件历史均相同。", "keep-current", ["keep-current"]));
    } else if (eventConflict) {
      output.push(planItem(key, "task", item.id, taskLabel(item), "conflict", "同一事件标识包含不同内容，需要明确选择版本。", "keep-current", ["keep-current", "use-imported", "keep-both"]));
    } else if (taskCoreHash(existing) === taskCoreHash(item)) {
      output.push(planItem(key, "task", item.id, taskLabel(item), "safe-update", "任务字段相同，导入项包含可按事件标识安全并入的新历史。", "use-imported", ["keep-current", "use-imported"]));
    } else if (isDirectRevision(current.metadata?.entityRevisions[key], incoming.metadata?.entityRevisions[key])) {
      output.push(planItem(key, "task", item.id, taskLabel(item), "safe-update", "修订链证明导入项是当前项的后继版本。", "use-imported", ["keep-current", "use-imported"]));
    } else {
      output.push(planItem(key, "task", item.id, taskLabel(item), "conflict", "同一任务标识包含不同字段内容，无法安全判定应保留哪一版。", "keep-current", ["keep-current", "use-imported", "keep-both"]));
    }
  }
}

function taskCoreHash(task: Task): string {
  const { rescheduleHistory: _rescheduleHistory, statusHistory: _statusHistory, ...core } = task;
  return contentHash(core);
}

function hasEventConflict<T extends { eventId: string }>(current: T[] = [], incoming: T[] = []): boolean {
  const currentById = new Map(current.map((event) => [event.eventId, event]));
  return incoming.some((event) => {
    const existing = currentById.get(event.eventId);
    return Boolean(existing && contentHash(existing) !== contentHash(event));
  });
}

function mergeTaskEvents(current: Task | undefined, incoming: Task, preferred: "current" | "incoming"): Pick<Task, "rescheduleHistory" | "statusHistory"> {
  return {
    rescheduleHistory: mergeEvents(current?.rescheduleHistory ?? [], incoming.rescheduleHistory ?? [], preferred),
    statusHistory: mergeEvents(current?.statusHistory ?? [], incoming.statusHistory ?? [], preferred),
  };
}

function mergeEvents<T extends { eventId: string; changedAt: number }>(current: T[], incoming: T[], preferred: "current" | "incoming"): T[] {
  const merged = new Map<string, T>();
  const ordered = preferred === "incoming" ? [current, incoming] : [incoming, current];
  for (const events of ordered) for (const event of events) merged.set(event.eventId, event);
  return [...merged.values()].sort((a, b) => a.changedAt - b.changedAt || a.eventId.localeCompare(b.eventId));
}

function compareEntities<T extends { id: string }>(
  entityType: SnapshotEntityType,
  currentItems: T[],
  incomingItems: T[],
  current: WorkspaceSnapshot,
  incoming: WorkspaceSnapshot,
  output: MergePlanItem[],
  label: (item: T) => string,
  findSimilar?: (item: T, currentItems: T[], currentState: AppState, incomingState: AppState) => T | undefined,
): void {
  const currentById = new Map(currentItems.map((item) => [item.id, item]));
  for (const item of incomingItems) {
    const key = entityKey(entityType, item.id);
    const existing = currentById.get(item.id);
    if (existing) {
      const lockReason = entityType === "worklog" && (item as unknown as WorkLog).fixed === false
        && current.workLogs.some((record) => record.parentId === item.id)
        && versionContentHash(existing as unknown as WorkLog) === versionContentHash(item as unknown as WorkLog)
        ? "该记录仍有后续引用，合并后会保持固定。" : "";
      if (contentHash(existing) === contentHash(item)) {
        output.push(planItem(key, entityType, item.id, label(item), "unchanged", "标识和内容均相同。", "keep-current", ["keep-current"]));
      } else if (entityType === "worklog" && isWorkLogFixed(existing as unknown as WorkLog, current.workLogs) && versionContentHash(existing as unknown as WorkLog) !== versionContentHash(item as unknown as WorkLog)) {
        output.push(planItem(key, entityType, item.id, label(item), "conflict", "当前记录已固定，不能覆盖原文；导入版本会保留为独立分支。", "keep-current", ["keep-current", "use-imported", "keep-both"]));
      } else if (isDirectRevision(current.metadata?.entityRevisions[key], incoming.metadata?.entityRevisions[key])) {
        output.push(planItem(key, entityType, item.id, label(item), "safe-update", `修订链证明导入项是当前项的后继版本。${lockReason}`, "use-imported", ["keep-current", "use-imported"]));
      } else {
        output.push(planItem(key, entityType, item.id, label(item), "conflict", `同一标识包含不同内容，无法安全判定应保留哪一版。${lockReason}`, "keep-current", ["keep-current", "use-imported", ...(entityType === "task" || entityType === "folder" || entityType === "worklog" ? ["keep-both" as const] : [])]));
      }
      continue;
    }
    const similar = findSimilar?.(item, currentItems, current.state, incoming.state);
    if (similar) {
      const entry = planItem(key, entityType, item.id, label(item), "suspected-duplicate", "标识不同，但名称、创建时间和位置高度相似。", "skip", ["skip", "use-imported", "keep-both"]);
      entry.matchedCurrentId = similar.id;
      output.push(entry);
    } else {
      output.push(planItem(key, entityType, item.id, label(item), "new", "当前工作区中不存在该标识。", "use-imported", ["use-imported", "skip"]));
    }
  }
}

function compareAttachments(current: WorkspaceSnapshot, incoming: WorkspaceSnapshot, output: MergePlanItem[]): void {
  const currentById = new Map(current.attachments.map((item) => [item.id, item]));
  for (const item of incoming.attachments) {
    const key = entityKey("attachment", item.id);
    const existing = currentById.get(item.id);
    if (existing) {
      // TEST-V10-022：附件指纹 = 内容 + 位置/名称。只比内容会让「移动/改名」被判成无变化而在导入时丢失。
      if (attachmentFingerprint(existing) === attachmentFingerprint(item)) {
        output.push(planItem(key, "attachment", item.id, item.name, "unchanged", "附件标识、内容与所在目录均相同。", "keep-current", ["keep-current"]));
      } else if ((existing.historical || item.historical) && attachmentFingerprint(existing) !== attachmentFingerprint(item)) {
        output.push(planItem(key, "attachment", item.id, item.name, "conflict", "历史附件快照不能被改写；导入内容会另行保留。", "keep-current", ["keep-current", "use-imported", "keep-both"]));
      } else if (attachmentContentHash(existing) === attachmentContentHash(item)) {
        output.push(planItem(key, "attachment", item.id, item.name, "safe-update", "附件内容相同，所在目录或文件名有变化。", "use-imported", ["use-imported", "keep-current"]));
      } else {
        output.push(planItem(key, "attachment", item.id, item.name, "conflict", "同一附件标识对应不同内容。", "keep-current", ["keep-current", "use-imported", "keep-both"]));
      }
      continue;
    }
    const duplicate = item.contentHash ? currentItemsWithHash(current, item) : undefined;
    if (duplicate) {
      const entry = planItem(key, "attachment", item.id, item.name, "unchanged", `内容与现有附件“${duplicate.name}”相同，按哈希去重。`, "skip", ["skip"]);
      entry.matchedCurrentId = duplicate.id;
      output.push(entry);
    } else output.push(planItem(key, "attachment", item.id, item.name, "new", "附件内容在当前工作区中不存在。", "use-imported", ["use-imported", "skip"]));
  }
}

function compareTombstones(current: WorkspaceSnapshot, incoming: WorkspaceSnapshot, output: MergePlanItem[]): void {
  const currentIds = new Set([
    ...current.state.tasks.map((item) => entityKey("task", item.id)),
    ...current.state.folders.map((item) => entityKey("folder", item.id)),
    ...current.workLogs.map((item) => entityKey("worklog", item.id)),
    ...current.attachments.map((item) => entityKey("attachment", item.id)),
  ]);
  for (const tombstone of incoming.metadata?.tombstones ?? []) {
    const key = entityKey(tombstone.entityType, tombstone.entityId);
    if (!currentIds.has(key)) continue;
    output.push({
      ...planItem(`delete:${key}`, tombstone.entityType, tombstone.entityId, `删除 ${tombstone.entityId}`, "deletion", "导入备份记录了删除操作；默认保留当前内容。", "keep-current", ["keep-current", "use-imported"]),
      tombstone,
    });
  }
}

function applyDeletions(plan: MergePlan, decisions: Readonly<Record<string, MergeDecision>>, folders: Folder[], tasks: Task[], workLogs: WorkLog[], attachments: AttachmentMeta[], blobs: Map<string, Blob>): void {
  for (const item of plan.items.filter((entry) => entry.tombstone && selectedDecision(entry, decisions) === "use-imported")) {
    const id = item.entityId;
    if (item.entityType === "task") removeById(tasks, id);
    if (item.entityType === "folder") removeById(folders, id);
    if (item.entityType === "worklog") {
      const record = workLogs.find((entry) => entry.id === id);
      if (record && !isWorkLogFixed(record, workLogs) && !workLogs.some((entry) => entry.parentId === id)) removeById(workLogs, id);
    }
    if (item.entityType === "attachment" && !workLogs.some((record) => Object.values(record.attachmentRefs ?? {}).includes(id))) { removeById(attachments, id); blobs.delete(id); }
  }
  const taskIds = new Set(tasks.map((item) => item.id));
  for (let index = workLogs.length - 1; index >= 0; index -= 1) {
    const record = workLogs[index];
    if (record && !taskIds.has(record.taskId)) workLogs.splice(index, 1);
  }
  for (let index = attachments.length - 1; index >= 0; index -= 1) {
    const attachment = attachments[index];
    if (attachment && !taskIds.has(attachment.taskId)) { blobs.delete(attachment.id); attachments.splice(index, 1); }
  }
}

function selectedDecision(item: MergePlanItem, decisions: Readonly<Record<string, MergeDecision>>): MergeDecision {
  const selected = decisions[item.key] ?? item.defaultDecision;
  return item.allowedDecisions.includes(selected) ? selected : item.defaultDecision;
}

function findSimilarTask(item: Task, currentItems: Task[], currentState: AppState, incomingState: AppState): Task | undefined {
  const path = folderPath(item.folderId, incomingState.folders);
  return currentItems.find((candidate) => candidate.createdAt === item.createdAt && normalize(candidate.title) === normalize(item.title) && folderPath(candidate.folderId, currentState.folders) === path);
}

function findSimilarFolder(item: Folder, currentItems: Folder[], currentState: AppState, incomingState: AppState): Folder | undefined {
  const parentPath = folderPath(item.parentId, incomingState.folders);
  return currentItems.find((candidate) => candidate.createdAt === item.createdAt && normalize(candidate.name) === normalize(item.name) && folderPath(candidate.parentId, currentState.folders) === parentPath);
}

function folderPath(id: string | null, folders: Folder[]): string {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [];
  const visited = new Set<string>();
  let current = id;
  while (current && !visited.has(current)) {
    visited.add(current);
    const folder = byId.get(current);
    if (!folder) break;
    names.unshift(normalize(folder.name));
    current = folder.parentId;
  }
  return names.join("/");
}

function isDirectRevision(current: EntityRevisionMetadata | undefined, incoming: EntityRevisionMetadata | undefined): boolean {
  return Boolean(current && incoming && incoming.parentRevisionId === current.revisionId);
}

function contentHash(value: unknown): string {
  return hashString(stableStringify(value));
}

function attachmentHash(value: AttachmentMeta): string {
  return value.contentHash ?? contentHash(value);
}

// TEST-V10-022：区分「内容哈希」与「完整指纹」。内容哈希用于按内容去重；
// 指纹额外带上所在目录与文件名，用于判断同一标识的附件是否真的没有变化。
function attachmentContentHash(value: AttachmentMeta): string {
  return attachmentHash(value);
}

function attachmentFingerprint(value: AttachmentMeta): string {
  return contentHash({ content: attachmentContentHash(value), taskId: value.taskId, historical: Boolean(value.historical), folder: value.folder ?? "", name: value.name });
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function hashString(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function importedId(kind: SnapshotEntityType, id: string, key: string): string {
  return `${kind}-imported-${hashString(`${id}:${key}`)}`;
}

// TEST-V08-009：keep-both 副本生成必须是幂等的。确定性基础 ID 已存在时：
// 内容相同视为已应用（跳过）；内容不同则生成受内容哈希区分的新冲突 ID。
function keepBothCopy<T extends { id: string }>(kind: SnapshotEntityType, incomingId: string, key: string, collection: ReadonlyArray<T>, candidate: Omit<T, "id">): { value: T; alreadyApplied: boolean } {
  const base = importedId(kind, incomingId, key);
  const byId = new Map(collection.map((entry) => [entry.id, entry]));
  const baseValue = { ...candidate, id: base } as T;
  const existing = byId.get(base);
  if (!existing) return { value: baseValue, alreadyApplied: false };
  if (copyContentHash(existing) === copyContentHash(baseValue)) return { value: baseValue, alreadyApplied: true };
  let discriminator = copyContentHash(baseValue);
  let nextId = `${kind}-imported-${hashString(`${incomingId}:${key}`)}-${discriminator}`;
  while (byId.has(nextId) && copyContentHash(byId.get(nextId) as T) !== copyContentHash(baseValue)) {
    discriminator = hashString(`${discriminator}:next`);
    nextId = `${kind}-imported-${hashString(`${incomingId}:${key}`)}-${discriminator}`;
  }
  return { value: { ...baseValue, id: nextId } as T, alreadyApplied: byId.has(nextId) };
}

// 副本内容指纹不包含 id 与 order：id 由 keepBothCopy 生成，order 会在 hydrateState 中按位置重新归一化。
function copyContentHash(value: { id: string; order?: number }): string {
  const { id: _id, order: _order, ...withoutId } = value;
  return contentHash(withoutId);
}

function importedCreatedAt(updatedAt: number): number {
  return Math.max(1, updatedAt + 1);
}

function remapNullable(id: string | null, mapping: Map<string, string>): string | null {
  return id === null ? null : mapping.get(id) ?? id;
}

function removeById(items: Array<{ id: string }>, id: string): void {
  const index = items.findIndex((item) => item.id === id);
  if (index >= 0) items.splice(index, 1);
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function entityKey(type: SnapshotEntityType, id: string): string {
  return `${type}:${id}`;
}

function taskLabel(item: Task): string { return item.title; }
function folderLabel(item: Folder): string { return item.name; }
function workLogLabel(item: WorkLog): string { return `${item.workDate} 工作记录`; }

function count(items: MergePlanItem[], status: MergeItemStatus): number {
  return items.filter((item) => item.status === status).length;
}

function planItem(key: string, entityType: SnapshotEntityType, entityId: string, label: string, status: MergeItemStatus, reason: string, defaultDecision: MergeDecision, allowedDecisions: MergeDecision[]): MergePlanItem {
  return { key, entityType, entityId, label, status, reason, defaultDecision, allowedDecisions };
}
