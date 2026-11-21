import type {
  AppState,
  DefaultTaskDueDate,
  Folder,
  FolderDraft,
  FolderScope,
  PendingResolution,
  Preferences,
  Priority,
  RescheduleRecord,
  RescheduleSource,
  StatusEvent,
  StatusEventSource,
  Task,
  TaskDraft,
  TaskFilter,
  TaskQuickFilter,
  TaskSortOptions,
  TaskStatus,
  InterfaceStyle,
  ThemeMode,
  ViewMode,
} from "./types.js";
import { SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN, WORKSPACE_WIDTH_MAX, WORKSPACE_WIDTH_MIN, ZOOM_DOC_WIDTH_DEFAULT, ZOOM_DOC_WIDTH_MAX, ZOOM_DOC_WIDTH_MIN, clampZoomDocWidth } from "./workspace-size.js";

export const SCHEMA_VERSION = 5;
export const DEFAULT_WORKSPACE_WIDTH = 620;
/** TEST-V10-015：源码 / 预览分栏默认各占一半。 */
export const DEFAULT_MARKDOWN_SPLIT_RATIO = 0.5;
export const MARKDOWN_SPLIT_RATIO_MIN = 0.2;
export const MARKDOWN_SPLIT_RATIO_MAX = 0.8;
export const MAX_FOLDER_DEPTH = 4;

export const PRIORITY_LABELS: Record<Priority, string> = { high: "高", low: "低" };
export const STATUS_LABELS: Record<TaskStatus, string> = {
  active: "待办",
  completed: "已完成",
  discarded: "不再需要",
};
export const PRIORITY_RANK: Record<Priority, number> = { high: 0, low: 1 };

type UnknownRecord = Record<string, unknown>;

export interface BackupValidation {
  valid: boolean;
  message: string;
  kind?: "current" | "v4" | "v3" | "v2" | "legacy";
}

export type DueDateGroup = "overdue" | "today" | "next_seven_days" | "later" | "unscheduled";

export function createDefaultState(now = Date.now()): AppState {
  const today = toISODate(now);
  const workFolder = createFolder({ name: "工作", parentId: null }, now - 2_000, "folder-work", 0);
  const personalFolder = createFolder({ name: "个人", parentId: null }, now - 1_000, "folder-personal", 1);
  return {
    schemaVersion: SCHEMA_VERSION,
    preferences: {
      activeStatusFilter: "all",
      theme: "system",
      interfaceStyle: "default",
      folderScope: "all",
      defaultTaskDueDate: "none",
      defaultTaskPriority: "low",
      expandedHandledContainers: [],
      navigationCollapsedFolders: [],
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      workspaceWidth: DEFAULT_WORKSPACE_WIDTH,
      recentWorklogDays: 7,
      showTaskNotesInList: false,
      markdownSplitRatio: DEFAULT_MARKDOWN_SPLIT_RATIO,
      zoomDocWidth: ZOOM_DOC_WIDTH_DEFAULT,
    },
    folders: [workFolder, personalFolder],
    tasks: [
      createTask(
        {
          title: "确定今天最重要的一件事",
          notes: "写下明确结果，并安排第一个可执行步骤。",
          priority: "high",
          dueDate: today,
          tag: "重点",
          status: "active",
          folderId: workFolder.id,
        },
        now - 7_200_000,
        "task-1",
        0,
      ),
      createTask(
        {
          title: "安排一段不被打扰的专注时间",
          notes: "",
          priority: "low",
          dueDate: "",
          tag: "日常",
          status: "active",
          folderId: personalFolder.id,
        },
        now - 3_600_000,
        "task-2",
        0,
      ),
    ],
  };
}

export function createEmptyState(): AppState {
  return {
    schemaVersion: SCHEMA_VERSION,
    preferences: {
      activeStatusFilter: "all",
      theme: "system",
      interfaceStyle: "default",
      folderScope: "all",
      defaultTaskDueDate: "none",
      defaultTaskPriority: "low",
      expandedHandledContainers: [],
      navigationCollapsedFolders: [],
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      workspaceWidth: DEFAULT_WORKSPACE_WIDTH,
      recentWorklogDays: 7,
      showTaskNotesInList: false,
      markdownSplitRatio: DEFAULT_MARKDOWN_SPLIT_RATIO,
      zoomDocWidth: ZOOM_DOC_WIDTH_DEFAULT,
    },
    folders: [],
    tasks: [],
  };
}

export function createTask(draft: TaskDraft, now = Date.now(), id = createId("task", now), order = 0): Task {
  const status = coerceTaskStatus(draft.status);
  return {
    id,
    title: normalizeText(draft.title),
    notes: normalizeMultiline(draft.notes),
    descriptionMarkdown: "",
    priority: coercePriority(draft.priority),
    dueDate: normalizeDate(draft.dueDate),
    tag: normalizeText(draft.tag),
    status,
    folderId: normalizeNullableId(draft.folderId),
    order: coerceOrder(order),
    resolvedAt: status === "active" ? null : now,
    pendingResolution: null,
    rescheduleHistory: [],
    statusHistory: status === "active" ? [] : [createStatusEvent("active", status, now, "resolution")],
    createdAt: now,
    updatedAt: now,
  };
}

export function updateTask(task: Task, draft: TaskDraft, now = Date.now(), order = task.order): Task {
  const status = coerceTaskStatus(draft.status);
  return {
    ...task,
    title: normalizeText(draft.title),
    notes: normalizeMultilineKeep(draft.notes),
    priority: coercePriority(draft.priority),
    dueDate: normalizeDate(draft.dueDate),
    tag: normalizeText(draft.tag),
    status,
    folderId: normalizeNullableId(draft.folderId),
    order: coerceOrder(order),
    resolvedAt: status === "active" ? null : task.resolvedAt ?? now,
    pendingResolution: status === task.status ? task.pendingResolution : null,
    updatedAt: now,
  };
}

export function taskMatchesDraft(task: Task, draft: TaskDraft): boolean {
  return (
    task.title === normalizeText(draft.title) &&
    task.notes === normalizeMultilineKeep(draft.notes) &&
    task.priority === coercePriority(draft.priority) &&
    task.dueDate === normalizeDate(draft.dueDate) &&
    task.tag === normalizeText(draft.tag) &&
    task.status === coerceTaskStatus(draft.status) &&
    task.folderId === normalizeNullableId(draft.folderId)
  );
}

export function createFolder(draft: FolderDraft, now = Date.now(), id = createId("folder", now), order = 0): Folder {
  return {
    id,
    name: normalizeText(draft.name),
    parentId: normalizeNullableId(draft.parentId),
    order: coerceOrder(order),
    collapsed: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function createId(prefix: string, now = Date.now()): string {
  return `${prefix}-${now}-${Math.random().toString(16).slice(2, 10)}`;
}

export function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

export function normalizeMultiline(value: unknown): string {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
}

// TEST-V08-018：编辑任务时保留用户输入的多行空白（仅统一换行符），
// 避免自动保存后的重绘把刚敲入的行尾空格/回车抹掉。
export function normalizeMultilineKeep(value: unknown): string {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n") : "";
}

export function normalizeDate(value: unknown): string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

export function normalizeNullableId(value: unknown): string | null {
  return normalizeText(value) || null;
}

export function coercePriority(value: unknown): Priority {
  return value === "high" || value === "高" ? "high" : "low";
}

export function coerceTaskStatus(value: unknown): TaskStatus {
  return value === "completed" || value === "discarded" ? value : "active";
}

export function coerceFilter(value: unknown): TaskFilter {
  if (value === "active" || value === "completed" || value === "discarded" || value === "all") return value;
  if (value === "open") return "active";
  if (value === "done") return "completed";
  return "all";
}

export function coerceTheme(value: unknown): ThemeMode {
  return value === "light" || value === "dark" ? value : "system";
}

// TEST-V10-043：界面风格归一化（未知值回落到默认版式）。
export function coerceInterfaceStyle(value: unknown): InterfaceStyle {
  return value === "paper" || value === "compact" || value === "minimal" || value === "contrast" || value === "card" || value === "magazine" || value === "swiss"
    ? value
    : "default";
}

export function coerceViewMode(value: unknown): ViewMode {
  if (value === "global_priority" || value === "priority") return "global_priority";
  if (value === "global_due_date" || value === "due_date") return "global_due_date";
  if (value === "priority_then_due_date" || value === "due_date_then_priority") return value;
  return "tree_manual";
}

export function coerceDefaultDueDate(value: unknown): DefaultTaskDueDate {
  if (value === "today" || value === "tomorrow" || value === "next_workday" || value === "none" || value === "in_3_days" || value === "in_7_days" || value === "this_friday" || value === "next_monday") return value;
  return "none";
}

export function priorityRank(priority: Priority): number {
  return PRIORITY_RANK[priority];
}

export function toISODate(value: number | Date = Date.now()): string {
  const date = typeof value === "number" ? new Date(value) : value;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(dateISO: string, days: number): string {
  const date = new Date(`${dateISO}T00:00:00`);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

export function resolveDefaultDueDate(value: DefaultTaskDueDate, now = Date.now()): string {
  const today = toISODate(now);
  if (value === "none") return "";
  if (value === "tomorrow") return addDays(today, 1);
  if (value === "in_3_days") return addDays(today, 3);
  if (value === "in_7_days") return addDays(today, 7);
  if (value === "next_workday") {
    let next = new Date(`${addDays(today, 1)}T00:00:00`);
    while (next.getDay() === 0 || next.getDay() === 6) next = new Date(`${addDays(toISODate(next), 1)}T00:00:00`);
    return toISODate(next);
  }
  // TEST-V08-031：本周五 = 本周的周五（已过则为下周五）；下周一 = 下周一。
  if (value === "this_friday") {
    const base = new Date(`${today}T00:00:00`);
    const diff = (5 - base.getDay() + 7) % 7;
    return addDays(today, diff);
  }
  if (value === "next_monday") {
    const base = new Date(`${today}T00:00:00`);
    const diff = (1 - base.getDay() + 7) % 7;
    return addDays(today, diff === 0 ? 7 : diff);
  }
  return today;
}

export function isOverdue(task: Task, todayISO = toISODate()): boolean {
  return isEffectivelyActive(task) && Boolean(task.dueDate) && task.dueDate < todayISO;
}

export function isDueOrOverdue(task: Task, todayISO = toISODate()): boolean {
  return isEffectivelyActive(task) && Boolean(task.dueDate) && task.dueDate <= todayISO;
}

export function overdueDays(task: Task, todayISO = toISODate()): number {
  if (!task.dueDate || task.dueDate >= todayISO) return 0;
  const elapsed = new Date(`${todayISO}T00:00:00`).getTime() - new Date(`${task.dueDate}T00:00:00`).getTime();
  return Math.max(1, Math.round(elapsed / 86_400_000));
}

export function dueDateGroup(task: Task, todayISO = toISODate()): DueDateGroup {
  if (!task.dueDate) return "unscheduled";
  if (task.dueDate < todayISO) return "overdue";
  if (task.dueDate === todayISO) return "today";
  return task.dueDate <= addDays(todayISO, 7) ? "next_seven_days" : "later";
}

export function getFolderDescendantIds(folders: Folder[], folderId: string): Set<string> {
  const descendants = new Set<string>();
  const queue = [folderId];
  while (queue.length > 0) {
    const parentId = queue.shift();
    for (const folder of folders) {
      if (folder.parentId === parentId && !descendants.has(folder.id)) {
        descendants.add(folder.id);
        queue.push(folder.id);
      }
    }
  }
  return descendants;
}

export function normalizeFolderScope(folders: Folder[], value: unknown): FolderScope {
  if (value === "all") return "all";
  const allowed = ["root", ...folders.map((folder) => folder.id)];
  if (Array.isArray(value)) {
    const selected = new Set(value.filter((id): id is string => typeof id === "string"));
    const ids = allowed.filter((id) => selected.has(id));
    return ids.length === allowed.length ? "all" : ids;
  }
  const legacyScope = normalizeText(value);
  if (legacyScope === "root") return ["root"];
  if (folders.some((folder) => folder.id === legacyScope)) {
    const selected = new Set([legacyScope, ...getFolderDescendantIds(folders, legacyScope)]);
    return allowed.filter((id) => selected.has(id));
  }
  return "all";
}

export function getSelectedFolderIds(folders: Folder[], scope: FolderScope): Set<string> {
  const normalized = normalizeFolderScope(folders, scope);
  return new Set(normalized === "all" ? ["root", ...folders.map((folder) => folder.id)] : normalized);
}

export function toggleFolderScope(folders: Folder[], scope: FolderScope, folderId: string): FolderScope {
  if (folderId === "all") return normalizeFolderScope(folders, scope) === "all" ? [] : "all";
  if (folderId !== "root" && !folders.some((folder) => folder.id === folderId)) return normalizeFolderScope(folders, scope);
  const selected = getSelectedFolderIds(folders, scope);
  const branch = folderId === "root" ? ["root"] : [folderId, ...getFolderDescendantIds(folders, folderId)];
  const remove = branch.every((id) => selected.has(id));
  for (const id of branch) {
    if (remove) selected.delete(id);
    else selected.add(id);
  }
  return normalizeFolderScope(folders, [...selected]);
}

export function getFolderDepth(folders: Folder[], folderId: string | null): number {
  if (!folderId) return 0;
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const visited = new Set<string>();
  let currentId: string | null = folderId;
  let depth = 0;
  while (currentId) {
    if (visited.has(currentId)) return Number.POSITIVE_INFINITY;
    visited.add(currentId);
    const folder = byId.get(currentId);
    if (!folder) return Number.POSITIVE_INFINITY;
    depth += 1;
    currentId = folder.parentId;
  }
  return depth;
}

export function getFolderPath(folders: Folder[], folderId: string | null): string {
  if (!folderId) return "根目录";
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [];
  const visited = new Set<string>();
  let current = byId.get(folderId);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    names.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return names.join(" / ") || "根目录";
}

export function getFolderAncestorIds(folders: Folder[], folderId: string | null): string[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const ids: string[] = [];
  let current = folderId ? byId.get(folderId) : undefined;
  while (current) {
    ids.unshift(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return ids;
}

export function canMoveFolder(folders: Folder[], folderId: string, parentId: string | null): boolean {
  if (!folders.some((item) => item.id === folderId) || parentId === folderId) return false;
  if (parentId && !folders.some((item) => item.id === parentId)) return false;
  if (getFolderDescendantIds(folders, folderId).has(parentId ?? "")) return false;
  const baseDepth = getFolderDepth(folders, parentId) + 1;
  let subtreeHeight = 1;
  for (const descendantId of getFolderDescendantIds(folders, folderId)) {
    subtreeHeight = Math.max(subtreeHeight, getRelativeFolderDepth(folders, descendantId, folderId) + 1);
  }
  return Number.isFinite(baseDepth) && baseDepth + subtreeHeight - 1 <= MAX_FOLDER_DEPTH;
}

export function canAddFolder(folders: Folder[], parentId: string | null): boolean {
  return (!parentId || folders.some((folder) => folder.id === parentId)) && getFolderDepth(folders, parentId) + 1 <= MAX_FOLDER_DEPTH;
}

export interface TaskSelectionOptions {
  quickFilter?: TaskQuickFilter;
  tagFilter?: string;
}

export function selectVisibleTasks(state: AppState, query: string, options: TaskSelectionOptions = {}): Task[] {
  const normalizedQuery = normalizeText(query).toLowerCase();
  const selectedTag = normalizeText(options.tagFilter);
  const today = toISODate();
  const scopedFolderIds = getSelectedFolderIds(state.folders, state.preferences.folderScope);
  return state.tasks
    .filter((task) => {
      const effectiveStatus = task.pendingResolution ? "active" : task.status;
      const matchesStatus = state.preferences.activeStatusFilter === "all" || effectiveStatus === state.preferences.activeStatusFilter;
      const matchesScope = scopedFolderIds.has(task.folderId ?? "root");
      const haystack = `${task.title} ${task.notes} ${task.tag} ${PRIORITY_LABELS[task.priority]} ${STATUS_LABELS[task.status]}`.toLowerCase();
      const matchesQuickFilter = options.quickFilter === "today"
        ? isEffectivelyActive(task) && Boolean(task.dueDate) && task.dueDate <= today
        : options.quickFilter === "unscheduled"
          ? isEffectivelyActive(task) && !task.dueDate
          : true;
      return matchesStatus && matchesScope && matchesQuickFilter && (!selectedTag || task.tag === selectedTag) && (!normalizedQuery || haystack.includes(normalizedQuery));
    })
    .sort(stableTaskOrder);
}

function isEffectivelyActive(task: Task): boolean {
  return task.status === "active" || Boolean(task.pendingResolution);
}

export function taskComparator(viewMode: ViewMode): (a: Task, b: Task) => number {
  return (a, b) => {
    if (viewMode === "global_due_date") return compareDueDates(a, b) || stableTaskOrder(a, b);
    if (viewMode === "due_date_then_priority") return compareDueDates(a, b) || priorityRank(a.priority) - priorityRank(b.priority) || stableTaskOrder(a, b);
    if (viewMode === "priority_then_due_date") return priorityRank(a.priority) - priorityRank(b.priority) || compareDueDates(a, b) || stableTaskOrder(a, b);
    if (viewMode === "global_priority") return priorityRank(a.priority) - priorityRank(b.priority) || stableTaskOrder(a, b);
    return stableTaskOrder(a, b);
  };
}

export function getTaskSortOptions(mode: ViewMode): TaskSortOptions {
  return {
    priority: mode === "global_priority" || mode === "priority_then_due_date" || mode === "due_date_then_priority",
    dueDate: mode === "global_due_date" || mode === "priority_then_due_date" || mode === "due_date_then_priority",
    first: mode === "global_due_date" || mode === "due_date_then_priority" ? "dueDate" : "priority",
  };
}

export function getTaskSortMode(options: TaskSortOptions): ViewMode {
  if (options.priority && options.dueDate) return options.first === "dueDate" ? "due_date_then_priority" : "priority_then_due_date";
  if (options.priority) return "global_priority";
  return options.dueDate ? "global_due_date" : "tree_manual";
}

export function folderComparator(state: AppState, mode: ViewMode = "tree_manual"): (a: Folder, b: Folder) => number {
  if (mode === "tree_manual") return (a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const options = getTaskSortOptions(mode);
  const selected = getSelectedFolderIds(state.folders, state.preferences.folderScope);
  const branches = new Map<string, { rank: number; dueDate: string }>();
  for (const task of state.tasks) {
    if (!isEffectivelyActive(task) || !selected.has(task.folderId ?? "root")) continue;
    for (const id of getFolderAncestorIds(state.folders, task.folderId)) {
      const aggregate = branches.get(id) ?? { rank: 2, dueDate: "" };
      aggregate.rank = Math.min(aggregate.rank, priorityRank(task.priority));
      if (task.dueDate && (!aggregate.dueDate || task.dueDate < aggregate.dueDate)) aggregate.dueDate = task.dueDate;
      branches.set(id, aggregate);
    }
  }
  return (a, b) => {
    const left = branches.get(a.id) ?? { rank: 2, dueDate: "" };
    const right = branches.get(b.id) ?? { rank: 2, dueDate: "" };
    const priority = options.priority ? left.rank - right.rank : 0;
    const date = options.dueDate ? compareDueDates(left, right) : 0;
    const sorted = options.first === "dueDate" ? date || priority : priority || date;
    const empty = options.priority || options.dueDate ? Number(left.rank === 2) - Number(right.rank === 2) : 0;
    return sorted || empty || a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  };
}

/** Stable, explicit sorting writes the current order; hidden peers retain their slots. */
export function sortCurrentOrder(state: AppState, criterion: "priority" | "dueDate", taskIds?: string[], now = Date.now()): AppState {
  return arrangeCurrentOrder(state, criterion === "priority" ? "global_priority" : "global_due_date", taskIds, now);
}

function arrangeCurrentOrder(state: AppState, mode: ViewMode, taskIds?: string[], now?: number): AppState {
  const selected = getSelectedFolderIds(state.folders, state.preferences.folderScope);
  const allowed = new Set(taskIds ?? state.tasks.filter((task) => selected.has(task.folderId ?? "root")).map((task) => task.id));
  const taskOrders = new Map<string, number>();
  const groups = new Map<string, Task[]>();
  for (const task of state.tasks) {
    const key = `${task.folderId ?? "root"}:${task.pendingResolution ? "active" : task.status}`;
    const group = groups.get(key) ?? [];
    group.push(task);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (!group.some((task) => allowed.has(task.id))) continue;
    group.sort(stableTaskOrder).forEach((task, index) => taskOrders.set(task.id, index));
    const peers = group.filter((task) => allowed.has(task.id));
    const slots = peers.map((task) => taskOrders.get(task.id)!);
    peers.sort(taskComparator(mode)).forEach((task, index) => taskOrders.set(task.id, slots[index]!));
  }
  const includedFolders = new Set<string>();
  for (const id of selected) {
    if (id !== "root") for (const ancestor of getFolderAncestorIds(state.folders, id)) includedFolders.add(ancestor);
  }
  const folderOrders = new Map<string, number>();
  const compareFolder = folderComparator({ ...state, tasks: state.tasks.filter((task) => allowed.has(task.id)) }, mode);
  const parents = new Set(state.folders.map((folder) => folder.parentId));
  for (const parentId of parents) {
    const siblings = state.folders.filter((folder) => folder.parentId === parentId)
      .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    if (!siblings.some((folder) => includedFolders.has(folder.id))) continue;
    siblings.forEach((folder, index) => folderOrders.set(folder.id, index));
    const peers = siblings.filter((folder) => includedFolders.has(folder.id));
    const slots = peers.map((folder) => folderOrders.get(folder.id)!);
    peers.sort(compareFolder).forEach((folder, index) => folderOrders.set(folder.id, slots[index]!));
  }
  let changed = false;
  const tasks = state.tasks.map((task) => {
    const order = taskOrders.get(task.id);
    if (order === undefined || order === task.order) return task;
    changed = true;
    return { ...task, order, pendingResolution: task.pendingResolution ? { ...task.pendingResolution, originOrder: order } : null, updatedAt: now ?? task.updatedAt };
  });
  const folders = state.folders.map((folder) => {
    const order = folderOrders.get(folder.id);
    if (order === undefined || order === folder.order) return folder;
    changed = true;
    return { ...folder, order, updatedAt: now ?? folder.updatedAt };
  });
  return changed ? { ...state, tasks, folders } : state;
}

export function hydrateState(input: unknown, now = Date.now()): AppState {
  if (!isRecord(input)) return createDefaultState(now);
  if (input.schemaVersion === 5 || input.schemaVersion === 4 || input.schemaVersion === 3 || Array.isArray(input.folders)) return hydrateStructuredState(input, now);
  return migrateLegacyState(input, now);
}

export function validateBackupPayload(input: unknown): BackupValidation {
  return validatePayload(input, "备份文件");
}

export function validateStoredPayload(input: unknown): BackupValidation {
  return validatePayload(input, "本地数据");
}

function validatePayload(input: unknown, sourceLabel: string): BackupValidation {
  if (!isRecord(input)) return invalid(sourceLabel, "根节点必须是对象。");
  if (input.schemaVersion === 5) {
    if (!isRecord(input.preferences) || !isValidV5Preferences(input.preferences)) return invalid(sourceLabel, "preferences 中存在无效偏好设置。");
    if (!Array.isArray(input.tasks) || input.tasks.some((task) => !isValidV5Task(task))) return invalid(sourceLabel, "tasks 中存在无效任务。");
    if (!Array.isArray(input.folders) || input.folders.some((folder) => !isValidFolder(folder))) return invalid(sourceLabel, "folders 中存在无效文件夹。");
    return { valid: true, message: "", kind: "current" };
  }
  if (input.schemaVersion === 4) {
    if (!isRecord(input.preferences) || !isValidV4Preferences(input.preferences)) return invalid(sourceLabel, "preferences 中存在无效偏好设置。");
    if (!Array.isArray(input.tasks) || input.tasks.some((task) => !isValidV4Task(task))) return invalid(sourceLabel, "tasks 中存在无效任务。");
    if (!Array.isArray(input.folders) || input.folders.some((folder) => !isValidFolder(folder))) return invalid(sourceLabel, "folders 中存在无效文件夹。");
    return { valid: true, message: "", kind: "v4" };
  }
  if (input.schemaVersion === 3 && isRecord(input.preferences) && Array.isArray(input.tasks) && Array.isArray(input.folders)) {
    if (input.tasks.some((task) => !isValidV3Task(task)) || input.folders.some((folder) => !isValidFolder(folder))) return invalid(sourceLabel, "v3 数据结构不完整。");
    return { valid: true, message: "", kind: "v3" };
  }
  if (isV2Payload(input)) return { valid: true, message: "", kind: "v2" };
  if (isLegacyBackupPayload(input)) return { valid: true, message: "", kind: "legacy" };
  return invalid(sourceLabel, "缺少可迁移的任务数据。");
}

function invalid(sourceLabel: string, detail: string): BackupValidation {
  return { valid: false, message: `${sourceLabel}结构无效：${detail}` };
}

function hydrateStructuredState(source: UnknownRecord, now: number): AppState {
  const rawFolders = Array.isArray(source.folders)
    ? source.folders.map((value, index) => hydrateFolder(value, now + index)).filter(isFolder)
    : [];
  const folders = sanitizeFolders(uniqueById(rawFolders));
  const folderIds = new Set(folders.map((folder) => folder.id));
  const tasks = Array.isArray(source.tasks)
    ? source.tasks.map((value, index) => hydrateTask(value, now + index, index, folderIds)).filter(isTask)
    : [];
  const state: AppState = {
    schemaVersion: SCHEMA_VERSION,
    preferences: hydratePreferences(source.preferences, source, folders),
    folders,
    tasks: normalizeTaskOrders(uniqueById(tasks)),
  };
  // Older workspaces stored a live sorting mode. Materialize that displayed order once.
  const legacy = isRecord(source.preferences) ? source.preferences : source;
  const mode = coerceViewMode(legacy.viewMode);
  return mode === "tree_manual" ? state : arrangeCurrentOrder(state, mode);
}

function migrateLegacyState(source: UnknownRecord, now: number): AppState {
  const sourcePreferences = isRecord(source.preferences) ? source.preferences : source;
  const tasks = Array.isArray(source.tasks)
    ? source.tasks.map((value, index) => migrateLegacyTask(value, now + index, index)).filter(isTask)
    : [];
  return {
    schemaVersion: SCHEMA_VERSION,
    preferences: {
      activeStatusFilter: coerceFilter(sourcePreferences.activeStatusFilter ?? sourcePreferences.activeFilter),
      theme: coerceTheme(sourcePreferences.theme),
      interfaceStyle: coerceInterfaceStyle(sourcePreferences.interfaceStyle),
      folderScope: "all",
      defaultTaskDueDate: coerceDefaultDueDate(sourcePreferences.defaultTaskDueDate),
      defaultTaskPriority: "low",
      expandedHandledContainers: [],
      navigationCollapsedFolders: [],
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      workspaceWidth: DEFAULT_WORKSPACE_WIDTH,
      recentWorklogDays: 7,
      showTaskNotesInList: false,
      markdownSplitRatio: DEFAULT_MARKDOWN_SPLIT_RATIO,
      zoomDocWidth: ZOOM_DOC_WIDTH_DEFAULT,
    },
    folders: [],
    tasks: normalizeTaskOrders(uniqueById(tasks)),
  };
}

function hydratePreferences(value: unknown, legacyRoot: UnknownRecord, folders: Folder[]): Preferences {
  const source = isRecord(value) ? value : legacyRoot;
  const folderIds = new Set(folders.map((folder) => folder.id));
  const folderScope = normalizeFolderScope(folders, source.folderScope);
  return {
    activeStatusFilter: coerceFilter(source.activeStatusFilter ?? source.activeFilter),
    theme: coerceTheme(source.theme),
    interfaceStyle: coerceInterfaceStyle(source.interfaceStyle),
    folderScope,
    defaultTaskDueDate: coerceDefaultDueDate(source.defaultTaskDueDate),
    defaultTaskPriority: coercePriority(source.defaultTaskPriority),
    expandedHandledContainers: normalizeBoardGroupKeys(source.expandedHandledContainers, folderIds),
    navigationCollapsedFolders: stringArray(source.navigationCollapsedFolders).filter((id) => folderIds.has(id)),
    workspaceWidth: coerceWorkspaceWidth(source.workspaceWidth),
    sidebarWidth: coerceSidebarWidth(source.sidebarWidth),
    recentWorklogDays: coerceRecentWorklogDays(source.recentWorklogDays),
    showTaskNotesInList: source.showTaskNotesInList === true,
    markdownSplitRatio: coerceMarkdownSplitRatio(source.markdownSplitRatio),
    zoomDocWidth: clampZoomDocWidth(typeof source.zoomDocWidth === "number" ? source.zoomDocWidth : Number.NaN),
  };
}

// TEST-V10-037：任务树里每个文件夹的条目分成「待处理 / 已处理 / 不再需要」三个可折叠分组。
// 展开状态沿用 preferences.expandedHandledContainers 这一个数组，键为 `<容器 id>:<分组>`：
//   - completed / discarded：出现即展开（默认折叠，保持旧版「已处理」默认收起的手感）；
//   - pending：默认展开，用 `<容器 id>:pending-collapsed` 记录折叠（默认展开是主分组的核心诉求）。
// 旧数据里裸容器 id 表示「整个已处理区展开」，迁移为 `<id>:completed`，语义最接近。
export const BOARD_GROUPS = ["pending", "completed", "discarded"] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number];

export function boardGroupKey(containerId: string, group: BoardGroup): string {
  return `${containerId}:${group}`;
}

function boardPendingCollapsedKey(containerId: string): string {
  return `${containerId}:pending-collapsed`;
}

export function isBoardGroupExpanded(keys: readonly string[], containerId: string, group: BoardGroup): boolean {
  if (group === "pending") return !keys.includes(boardPendingCollapsedKey(containerId));
  return keys.includes(boardGroupKey(containerId, group));
}

export function toggleBoardGroup(keys: readonly string[], containerId: string, group: BoardGroup): string[] {
  const key = group === "pending" ? boardPendingCollapsedKey(containerId) : boardGroupKey(containerId, group);
  return keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key];
}

function normalizeBoardGroupKeys(value: unknown, folderIds: Set<string>): string[] {
  const allowedContainers = (containerId: string): boolean => containerId === "root" || folderIds.has(containerId);
  const keys = new Set<string>();
  for (const entry of stringArray(value)) {
    const separator = entry.lastIndexOf(":");
    const containerId = separator > 0 ? entry.slice(0, separator) : entry;
    const suffix = separator > 0 ? entry.slice(separator + 1) : "";
    if (!allowedContainers(containerId)) continue;
    if (suffix === "pending-collapsed" || suffix === "completed" || suffix === "discarded") {
      keys.add(entry);
      continue;
    }
    // 旧格式：裸容器 id = 已处理区展开，迁移到「已处理」分组。
    if (!suffix) keys.add(boardGroupKey(containerId, "completed"));
  }
  return [...keys];
}

function coerceMarkdownSplitRatio(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(MARKDOWN_SPLIT_RATIO_MIN, Math.min(MARKDOWN_SPLIT_RATIO_MAX, value))
    : DEFAULT_MARKDOWN_SPLIT_RATIO;
}

function hydrateTask(value: unknown, now: number, fallbackOrder: number, folderIds: Set<string>): Task | null {
  if (!isRecord(value)) return null;
  const title = normalizeText(value.title);
  if (!title) return null;
  const createdAt = toTimestamp(value.createdAt, now);
  const updatedAt = toTimestamp(value.updatedAt, createdAt);
  const folderId = normalizeNullableId(value.folderId);
  const status = isTaskStatus(value.status) ? value.status : Boolean(value.done) ? "completed" : "active";
  const pendingResolution = hydratePendingResolution(value.pendingResolution, status);
  const statusHistory = hydrateStatusHistory(value.statusHistory);
  return {
    id: normalizeText(value.id) || createId("task", now),
    title,
    notes: normalizeMultilineKeep(value.notes),
    descriptionMarkdown: normalizeMarkdown(value.descriptionMarkdown),
    priority: coercePriority(value.priority),
    dueDate: normalizeDate(value.dueDate) || normalizeDate(value.date),
    tag: normalizeText(value.tag),
    status,
    folderId: folderId && folderIds.has(folderId) ? folderId : null,
    order: coerceOrder(value.order, fallbackOrder),
    resolvedAt: status === "active" || pendingResolution ? null : toTimestamp(value.resolvedAt, updatedAt),
    pendingResolution,
    rescheduleHistory: hydrateRescheduleHistory(value.rescheduleHistory),
    statusHistory: statusHistory.length || status === "active" || pendingResolution
      ? statusHistory
      : [createStatusEvent("active", status, toTimestamp(value.resolvedAt, updatedAt), "migration")],
    createdAt,
    updatedAt,
  };
}

function migrateLegacyTask(value: unknown, now: number, order: number): Task | null {
  if (!isRecord(value) || !normalizeText(value.title)) return null;
  const createdAt = toTimestamp(value.createdAt, now);
  const status: TaskStatus = Boolean(value.done) ? "completed" : "active";
  const updatedAt = toTimestamp(value.updatedAt, createdAt);
  return {
    id: normalizeText(value.id) || createId("task", now),
    title: normalizeText(value.title),
    notes: normalizeMultilineKeep(value.notes),
    descriptionMarkdown: "",
    priority: coercePriority(value.priority),
    dueDate: normalizeDate(value.dueDate) || normalizeDate(value.date),
    tag: normalizeText(value.tag),
    status,
    folderId: null,
    order,
    resolvedAt: status === "active" ? null : updatedAt,
    pendingResolution: null,
    rescheduleHistory: [],
    statusHistory: status === "active" ? [] : [createStatusEvent("active", status, updatedAt, "migration")],
    createdAt,
    updatedAt,
  };
}

function hydratePendingResolution(value: unknown, status: TaskStatus): PendingResolution | null {
  if (!isRecord(value) || status === "active") return null;
  if (value.targetStatus !== "completed" && value.targetStatus !== "discarded") return null;
  if (typeof value.executeAt !== "number" || !Number.isFinite(value.executeAt)) return null;
  return {
    targetStatus: value.targetStatus,
    executeAt: value.executeAt,
    originFolderId: normalizeNullableId(value.originFolderId),
    originOrder: coerceOrder(value.originOrder),
    originPriority: coercePriority(value.originPriority),
  };
}

function hydrateRescheduleHistory(value: unknown): RescheduleRecord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): RescheduleRecord[] => {
    if (!isRecord(item)) return [];
    const fromDate = normalizeDate(item.fromDate);
    const toDate = normalizeDate(item.toDate);
    if (!toDate || typeof item.changedAt !== "number" || !Number.isFinite(item.changedAt)) return [];
    const source: RescheduleSource = item.source === "detail" ? "detail" : "quick";
    const eventId = normalizeText(item.eventId) || `event-${item.changedAt}-${legacyEventSuffix(fromDate, toDate, source)}`;
    return [{ eventId, fromDate, toDate, changedAt: item.changedAt, reason: normalizeText(item.reason), source }];
  });
}

function hydrateStatusHistory(value: unknown): StatusEvent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): StatusEvent[] => {
    if (!isRecord(item) || !isTaskStatus(item.fromStatus) || !isTaskStatus(item.toStatus)) return [];
    if (typeof item.changedAt !== "number" || !Number.isFinite(item.changedAt)) return [];
    const source: StatusEventSource = item.source === "restore" ? "restore" : item.source === "migration" ? "migration" : "resolution";
    const eventId = normalizeText(item.eventId) || `status-event-${item.changedAt}-${item.fromStatus}-${item.toStatus}`;
    return [{ eventId, fromStatus: item.fromStatus, toStatus: item.toStatus, changedAt: item.changedAt, source }];
  });
}

function createStatusEvent(fromStatus: TaskStatus, toStatus: TaskStatus, changedAt: number, source: StatusEventSource): StatusEvent {
  const eventId = source === "migration"
    ? `status-event-${changedAt}-${fromStatus}-${toStatus}-migration`
    : createId("status-event", changedAt);
  return { eventId, fromStatus, toStatus, changedAt, source };
}

function legacyEventSuffix(fromDate: string, toDate: string, source: RescheduleSource): string {
  const value = `${fromDate}:${toDate}:${source}`;
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16);
}

function hydrateFolder(value: unknown, now: number): Folder | null {
  if (!isRecord(value) || !normalizeText(value.name)) return null;
  const createdAt = toTimestamp(value.createdAt, now);
  return {
    id: normalizeText(value.id) || createId("folder", now),
    name: normalizeText(value.name),
    parentId: normalizeNullableId(value.parentId),
    order: coerceOrder(value.order),
    collapsed: Boolean(value.collapsed),
    createdAt,
    updatedAt: toTimestamp(value.updatedAt, createdAt),
  };
}

function normalizeTaskOrders(tasks: Task[]): Task[] {
  const groups = new Map<string, Task[]>();
  for (const task of tasks) {
    const key = task.folderId ?? "__root__";
    const group = groups.get(key) ?? [];
    group.push(task);
    groups.set(key, group);
  }
  const orderById = new Map<string, number>();
  for (const group of groups.values()) {
    group
      .sort(stableTaskOrder)
      .forEach((task, index) => orderById.set(task.id, index));
  }
  return tasks.map((task) => ({ ...task, order: orderById.get(task.id) ?? task.order }));
}

function sanitizeFolders(folders: Folder[]): Folder[] {
  const ids = new Set(folders.map((folder) => folder.id));
  const sanitized = folders.map((folder) => ({
    ...folder,
    parentId: folder.parentId && folder.parentId !== folder.id && ids.has(folder.parentId) ? folder.parentId : null,
  }));
  return sanitized.map((folder) => {
    const depth = getFolderDepth(sanitized, folder.id);
    return Number.isFinite(depth) && depth <= MAX_FOLDER_DEPTH ? folder : { ...folder, parentId: null };
  });
}

function getRelativeFolderDepth(folders: Folder[], folderId: string, ancestorId: string): number {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  let current = byId.get(folderId);
  let depth = 0;
  while (current && current.id !== ancestorId) {
    depth += 1;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return current?.id === ancestorId ? depth : Number.POSITIVE_INFINITY;
}

function compareDueDates(a: Pick<Task, "dueDate">, b: Pick<Task, "dueDate">): number {
  if (!a.dueDate && !b.dueDate) return 0;
  if (!a.dueDate) return 1;
  if (!b.dueDate) return -1;
  return a.dueDate.localeCompare(b.dueDate);
}

function stableTaskOrder(a: Task, b: Task): number {
  return a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function coerceOrder(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : fallback;
}

function toTimestamp(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string"))] : [];
}

function isValidV4Task(value: unknown): boolean {
  if (!isValidV3Task(value) || !isRecord(value)) return false;
  if (value.priority !== "high" && value.priority !== "low") return false;
  if (value.resolvedAt !== null && (typeof value.resolvedAt !== "number" || !Number.isFinite(value.resolvedAt))) return false;
  if (value.pendingResolution !== null && !hydratePendingResolution(value.pendingResolution, coerceTaskStatus(value.status))) return false;
  return Array.isArray(value.rescheduleHistory) && hydrateRescheduleHistory(value.rescheduleHistory).length === value.rescheduleHistory.length;
}

function isValidV5Task(value: unknown): boolean {
  return isValidV4Task(value)
    && isRecord(value)
    && typeof value.descriptionMarkdown === "string"
    && (value.statusHistory === undefined || Array.isArray(value.statusHistory) && hydrateStatusHistory(value.statusHistory).length === value.statusHistory.length);
}

function isValidV3Task(value: unknown): boolean {
  if (!isRecord(value) || !normalizeText(value.id) || !normalizeText(value.title)) return false;
  if (!(value.priority === "high" || value.priority === "medium" || value.priority === "low") || !isTaskStatus(value.status)) return false;
  if (typeof value.notes !== "string" || typeof value.dueDate !== "string" || typeof value.tag !== "string") return false;
  if (value.dueDate && !normalizeDate(value.dueDate)) return false;
  if (value.folderId !== null && typeof value.folderId !== "string") return false;
  return [value.order, value.createdAt, value.updatedAt].every((item) => typeof item === "number" && Number.isFinite(item));
}

function isValidFolder(value: unknown): boolean {
  if (!isRecord(value) || !normalizeText(value.id) || !normalizeText(value.name)) return false;
  if (value.parentId !== null && typeof value.parentId !== "string") return false;
  return typeof value.collapsed === "boolean" && [value.order, value.createdAt, value.updatedAt].every((item) => typeof item === "number" && Number.isFinite(item));
}

function isValidV4Preferences(value: UnknownRecord): boolean {
  return (
    (value.activeStatusFilter === "all" || isTaskStatus(value.activeStatusFilter)) &&
    (value.theme === "system" || value.theme === "light" || value.theme === "dark") &&
    (value.interfaceStyle === undefined || value.interfaceStyle === "default" || value.interfaceStyle === "paper" || value.interfaceStyle === "compact" || value.interfaceStyle === "minimal" || value.interfaceStyle === "contrast" || value.interfaceStyle === "card" || value.interfaceStyle === "magazine" || value.interfaceStyle === "swiss") &&
    (value.viewMode === undefined || ["tree_manual", "global_priority", "global_due_date", "priority_then_due_date", "due_date_then_priority"].includes(String(value.viewMode))) &&
    (typeof value.folderScope === "string" || (Array.isArray(value.folderScope) && value.folderScope.every((id) => typeof id === "string"))) &&
    ["today", "tomorrow", "next_workday", "in_3_days", "in_7_days", "this_friday", "next_monday", "none"].includes(String(value.defaultTaskDueDate)) &&
    (value.defaultTaskPriority === "high" || value.defaultTaskPriority === "low") &&
    Array.isArray(value.expandedHandledContainers) &&
    Array.isArray(value.navigationCollapsedFolders)
  );
}

function isValidV5Preferences(value: UnknownRecord): boolean {
  // TEST-V10-013：宽度区间与 src/workspace-size.ts 保持一致（旧实现写死 560–680，
  // 导致放宽后的大宽度在导入备份时被判为无效偏好）。
  return (
    isValidV4Preferences(value) &&
    typeof value.workspaceWidth === "number" &&
    value.workspaceWidth >= WORKSPACE_WIDTH_MIN &&
    value.workspaceWidth <= WORKSPACE_WIDTH_MAX &&
    // TEST-V10-015：旧 v5 数据没有该字段，缺省视为有效（hydrate 时补默认值）。
    (value.markdownSplitRatio === undefined ||
      (typeof value.markdownSplitRatio === "number" &&
        value.markdownSplitRatio >= MARKDOWN_SPLIT_RATIO_MIN &&
        value.markdownSplitRatio <= MARKDOWN_SPLIT_RATIO_MAX)) &&
    // TEST-V10-017：同上，放大视图文档宽度也是可选字段。
    (value.zoomDocWidth === undefined ||
      (typeof value.zoomDocWidth === "number" && value.zoomDocWidth >= ZOOM_DOC_WIDTH_MIN && value.zoomDocWidth <= ZOOM_DOC_WIDTH_MAX)) &&
    // TEST-V10-027：侧栏宽度同样可选，缺省时由 hydrate 补默认值。
    (value.sidebarWidth === undefined ||
      (typeof value.sidebarWidth === "number" && value.sidebarWidth >= SIDEBAR_WIDTH_MIN && value.sidebarWidth <= SIDEBAR_WIDTH_MAX))
  );
}

function coerceWorkspaceWidth(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(WORKSPACE_WIDTH_MIN, Math.min(WORKSPACE_WIDTH_MAX, Math.round(value)))
    : DEFAULT_WORKSPACE_WIDTH;
}

// TEST-V10-027：侧栏宽度缺省/越界时钳回绝对区间，而不是让整份数据失效。
function coerceSidebarWidth(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, Math.round(value)))
    : SIDEBAR_WIDTH_DEFAULT;
}

// TEST-V08-023：近期活跃窗口天数，0 关闭，上限 90 天，缺省或非法值回退为 7。
export function coerceRecentWorklogDays(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 90 ? value : 7;
}

function normalizeMarkdown(value: unknown): string {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n") : "";
}

function isV2Payload(input: UnknownRecord): boolean {
  return input.schemaVersion === 2 && isRecord(input.preferences) && Array.isArray(input.tasks) && isRecord(input.currentIteration) && input.tasks.every(isLegacyTask);
}

function isLegacyBackupPayload(input: UnknownRecord): boolean {
  if (isRecord(input.preferences) || !Array.isArray(input.tasks) || !isRecord(input.currentIteration)) return false;
  return typeof input.currentIteration.number === "number" && Boolean(normalizeText(input.currentIteration.title)) && input.tasks.every(isLegacyTask);
}

function isLegacyTask(value: unknown): boolean {
  return isRecord(value) && Boolean(normalizeText(value.title));
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return value === "active" || value === "completed" || value === "discarded";
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTask(value: Task | null): value is Task {
  return value !== null;
}

function isFolder(value: Folder | null): value is Folder {
  return value !== null;
}

function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}
