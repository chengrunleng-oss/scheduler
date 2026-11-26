import type { WorkLog } from "./types.js";

function localDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Normalize old independent records without inventing relationships between dates. */
export function normalizeWorkLog(record: WorkLog, now = Date.now()): WorkLog {
  let autoFixedAt = record.autoFixedAt ?? null;
  let fixed = record.fixed === true;
  if (!record.deletedAt && autoFixedAt === null && localDate(record.createdAt) < localDate(now)) {
    fixed = true;
    autoFixedAt = now;
  }
  return {
    ...record,
    chainId: record.chainId ?? record.id,
    parentId: record.parentId ?? null,
    fixed,
    autoFixedAt,
    deletedAt: record.deletedAt ?? null,
    attachmentRefs: { ...record.attachmentRefs },
  };
}

/** Deleted children continue to reference their parent until permanently removed. */
export function hasWorkLogChildren(id: string, records: readonly WorkLog[]): boolean {
  return records.some((record) => record.parentId === id);
}

export function isWorkLogFixed(record: WorkLog, records: readonly WorkLog[], now = Date.now()): boolean {
  return normalizeWorkLog(record, now).fixed === true || hasWorkLogChildren(record.id, records);
}

export function validateWorkLogGraph(records: readonly WorkLog[]): void {
  const byId = new Map<string, WorkLog>();
  for (const record of records) {
    if (!record.id || byId.has(record.id)) throw new Error("工作记录标识缺失或重复。");
    if (record.chainId !== undefined && (typeof record.chainId !== "string" || !record.chainId)) throw new Error("工作记录链标识无效。");
    if (record.parentId !== undefined && record.parentId !== null && (typeof record.parentId !== "string" || !record.parentId)) throw new Error("工作记录来源标识无效。");
    if (record.fixed !== undefined && typeof record.fixed !== "boolean") throw new Error("工作记录固定状态无效。");
    if (record.fixed && record.deletedAt) throw new Error("固定记录不能位于回收站。");
    for (const timestamp of [record.createdAt, record.updatedAt, record.autoFixedAt, record.deletedAt]) {
      if (timestamp !== undefined && timestamp !== null && (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp < 0)) throw new Error("工作记录时间无效。");
    }
    if (record.attachmentRefs !== undefined && (record.attachmentRefs === null || typeof record.attachmentRefs !== "object" || Array.isArray(record.attachmentRefs) || Object.entries(record.attachmentRefs).some(([key, value]) => !key || typeof value !== "string" || !value))) throw new Error("工作记录附件版本无效。");
    byId.set(record.id, record);
  }
  for (const record of records) {
    if (!record.parentId) continue;
    const parent = byId.get(record.parentId);
    if (!parent || parent.taskId !== record.taskId || (parent.chainId ?? parent.id) !== (record.chainId ?? record.id)) throw new Error("工作记录的来源缺失，或不属于同一任务和记录链。");
    if (parent.deletedAt) throw new Error("存在后续引用的来源记录不能位于回收站。");
  }
  const visited = new Set<string>();
  for (const record of records) {
    const path = new Set<string>();
    let current: WorkLog | undefined = record;
    while (current && !visited.has(current.id)) {
      if (path.has(current.id)) throw new Error("工作记录的来源关系存在循环。");
      path.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    for (const id of path) visited.add(id);
  }
}

export interface WorkLogDiffLine { kind: "equal" | "added" | "removed"; text: string }

/** Bounded line comparison: large rewrites fall back to replacing the changed middle. */
export function diffWorkLogLines(before: string, after: string): WorkLogDiffLine[] {
  const left = before.replace(/\r\n?/g, "\n").split("\n");
  const right = after.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start++;
  let endLeft = left.length;
  let endRight = right.length;
  while (endLeft > start && endRight > start && left[endLeft - 1] === right[endRight - 1]) { endLeft--; endRight--; }
  const result: WorkLogDiffLine[] = left.slice(0, start).map((text) => ({ kind: "equal", text }));
  const n = endLeft - start;
  const m = endRight - start;
  if (n * m > 1_000_000) {
    for (let i = start; i < endLeft; i++) result.push({ kind: "removed", text: left[i]! });
    for (let j = start; j < endRight; j++) result.push({ kind: "added", text: right[j]! });
  } else {
    const width = m + 1;
    const lengths = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) lengths[i * width + j] = left[start + i] === right[start + j]
        ? lengths[(i + 1) * width + j + 1]! + 1
        : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!);
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && left[start + i] === right[start + j]) { result.push({ kind: "equal", text: left[start + i]! }); i++; j++; }
      else if (i < n && (j === m || lengths[(i + 1) * width + j]! >= lengths[i * width + j + 1]!)) { result.push({ kind: "removed", text: left[start + i++]! }); }
      else { result.push({ kind: "added", text: right[start + j++]! }); }
    }
  }
  for (let i = endLeft; i < left.length; i++) result.push({ kind: "equal", text: left[i]! });
  return result;
}
