import type { Task, WorkLog } from "../types.js";
import type { WorkspaceBackend } from "../workspace-backend.js";

export interface DailySummaryEntry {
  task: Task;
  records: WorkLog[];
}

export interface DailySummary {
  workDate: string;
  entries: DailySummaryEntry[];
  failedTasks: Task[];
}

// Read each task independently so an unreadable task does not hide the rest of the day.
// Limit directory reads rather than opening every task file at the same time.
export async function collectDailySummary(
  tasks: readonly Task[],
  backend: Pick<WorkspaceBackend, "listWorkLogs">,
  workDate: string,
): Promise<DailySummary> {
  const entries: Array<DailySummaryEntry | undefined> = new Array(tasks.length);
  const failed: Array<Task | undefined> = new Array(tasks.length);
  let nextIndex = 0;
  const readNext = async () => {
    while (nextIndex < tasks.length) {
      const index = nextIndex++;
      const task = tasks[index]!;
      try {
        const allRecords = await backend.listWorkLogs(task.id);
        const byId = new Map(allRecords.map((record) => [record.id, record]));
        const dayRecords = allRecords.filter((record) => !record.deletedAt && record.workDate === workDate);
        const superseded = new Set<string>();
        for (const record of dayRecords) {
          let parent = record.parentId;
          while (parent && !superseded.has(parent)) {
            superseded.add(parent);
            parent = byId.get(parent)?.parentId;
          }
        }
        const records = dayRecords.filter((record) => !superseded.has(record.id))
          .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
        if (records.length) entries[index] = { task, records };
      } catch {
        failed[index] = task;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, readNext));
  return {
    workDate,
    entries: entries.filter((entry): entry is DailySummaryEntry => Boolean(entry)),
    failedTasks: failed.filter((task): task is Task => Boolean(task)),
  };
}

export function dailySummaryMarkdown(summary: DailySummary): string {
  const lines = [`# 工作记录汇总 · ${summary.workDate}`, ""];
  if (summary.failedTasks.length) {
    lines.push(`> 有 ${summary.failedTasks.length} 个任务读取失败，以下内容不是完整汇总。`, "");
  }
  for (const { task, records } of summary.entries) {
    lines.push(`## ${task.title.replace(/[\r\n]+/g, " ")}`, "");
    for (const record of records) {
      if (record.conflictOrigin) lines.push("> 导入时保留的另一版本", "");
      if (record.parentId) lines.push("> 续写版本", "");
      if (record.progressPercent !== null) lines.push(`进度：${record.progressPercent}%`, "");
      lines.push(record.contentMarkdown.trim() || "（本条记录没有正文）", "");
    }
  }
  if (!summary.entries.length && !summary.failedTasks.length) lines.push("当天还没有工作记录。", "");
  return lines.join("\n");
}
