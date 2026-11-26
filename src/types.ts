export type Priority = "high" | "low";
export type TaskStatus = "active" | "completed" | "discarded";
export type ResolvedStatus = Exclude<TaskStatus, "active">;
export type TaskFilter = "all" | TaskStatus;
export type TaskQuickFilter = "all" | "today" | "unscheduled";
// TEST-V10-037：任务树里每个文件夹的三个可折叠分组（待处理 / 已处理 / 不再需要）。
export type BoardGroup = "pending" | "completed" | "discarded";
export type ThemeMode = "system" | "light" | "dark";
// TEST-V10-043：界面风格（版式/密度）可选，与明暗主题正交。
export type InterfaceStyle =
  | "default"
  | "paper"
  | "compact"
  | "minimal"
  | "contrast"
  | "card"
  | "magazine"
  | "swiss";
/** Read-only compatibility for importing older workspaces. New state stores only order. */
export type ViewMode = "tree_manual" | "global_priority" | "global_due_date" | "priority_then_due_date" | "due_date_then_priority";
export interface TaskSortOptions {
  priority: boolean;
  dueDate: boolean;
  first: "priority" | "dueDate";
}
export type DefaultTaskDueDate = "today" | "tomorrow" | "next_workday" | "in_3_days" | "in_7_days" | "this_friday" | "next_monday" | "none";
export type FolderScope = string | string[];
export type RescheduleSource = "quick" | "detail";
export type StatusEventSource = "resolution" | "restore" | "migration";
export type WorkspaceTab = "overview" | "worklog" | "attachments";
export type AttachmentKind = "image" | "video" | "pdf" | "text" | "office" | "binary";

export interface RescheduleRecord {
  eventId: string;
  fromDate: string;
  toDate: string;
  changedAt: number;
  reason: string;
  source: RescheduleSource;
}

export interface StatusEvent {
  eventId: string;
  fromStatus: TaskStatus;
  toStatus: TaskStatus;
  changedAt: number;
  source: StatusEventSource;
}

export interface PendingResolution {
  targetStatus: ResolvedStatus;
  executeAt: number;
  originFolderId: string | null;
  originOrder: number;
  originPriority: Priority;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  descriptionMarkdown: string;
  priority: Priority;
  dueDate: string;
  tag: string;
  status: TaskStatus;
  folderId: string | null;
  order: number;
  resolvedAt: number | null;
  pendingResolution: PendingResolution | null;
  rescheduleHistory: RescheduleRecord[];
  statusHistory: StatusEvent[];
  createdAt: number;
  updatedAt: number;
}

export interface TaskDraft {
  title: string;
  notes: string;
  priority: Priority;
  dueDate: string;
  tag: string;
  status: TaskStatus;
  folderId: string | null;
}

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  order: number;
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface FolderDraft {
  name: string;
  parentId: string | null;
}

export interface Preferences {
  activeStatusFilter: TaskFilter;
  theme: ThemeMode;
  interfaceStyle: InterfaceStyle;
  folderScope: FolderScope;
  defaultTaskDueDate: DefaultTaskDueDate;
  defaultTaskPriority: Priority;
  expandedHandledContainers: string[];
  navigationCollapsedFolders: string[];
  workspaceWidth: number;
  // TEST-V10-027：左侧导航栏宽度（仅 ≥1340px 桌面布局可拖拽调节）。
  sidebarWidth: number;
  // TEST-V08-023：近期活跃标记的时间窗口（天），0 表示关闭标记。
  recentWorklogDays: number;
  // TEST-V09-005：任务列表中是否显示说明（默认关）。
  showTaskNotesInList: boolean;
  // TEST-V10-015：源码 / 预览分栏的宽度比例（0.2–0.8），拖动分隔条调整。
  markdownSplitRatio: number;
  // TEST-V10-017：放大视图里文档列的宽度（左右边界拖动，居中）。
  zoomDocWidth: number;
}

export interface AppState {
  schemaVersion: 5;
  preferences: Preferences;
  tasks: Task[];
  folders: Folder[];
}

export interface WorkLog {
  id: string;
  taskId: string;
  workDate: string;
  contentMarkdown: string;
  progressPercent: number | null;
  conflictOrigin?: "imported" | undefined;
  createdAt: number;
  updatedAt: number;
  /** Stable record lineage. Optional only while reading pre-versioning workspaces. */
  chainId?: string;
  parentId?: string | null;
  fixed?: boolean;
  /** The automatic next-day fixing has run once; manual unlocking remains effective. */
  autoFixedAt?: number | null;
  deletedAt?: number | null;
  /** Original attachment id -> immutable historical attachment id. */
  attachmentRefs?: Record<string, string>;
}

export interface AttachmentMeta {
  id: string;
  taskId: string;
  name: string;
  type: string;
  size: number;
  lastModified: number;
  kind: AttachmentKind;
  createdAt: number;
  // TEST-V09-018 向后兼容：旧版嵌套结构写入的附件带相对目录 folder（如 "hbdds"），读取/删除/重命名按它解析。
  folder?: string;
  contentHash?: string;
  historical?: boolean;
}

export type FolderDeleteStrategy = "move-contents" | "delete-branch";

export type StateAction =
  | { type: "add-task"; draft: TaskDraft; now?: number }
  | { type: "update-task"; id: string; draft: TaskDraft; rescheduleReason?: string; now?: number }
  | { type: "set-task-description"; id: string; descriptionMarkdown: string; now?: number }
  | { type: "move-task"; id: string; folderId: string | null; targetIndex: number; priority: Priority; now?: number }
  | { type: "set-task-priority"; id: string; priority: Priority; now?: number }
  | { type: "start-task-resolution"; id: string; targetStatus: ResolvedStatus; executeAt?: number; now?: number }
  | { type: "cancel-task-resolution"; id: string; now?: number }
  | { type: "finalize-task-resolution"; id: string; now?: number }
  | { type: "finalize-expired-resolutions"; now?: number }
  | { type: "restore-task"; id: string; now?: number }
  | { type: "reschedule-task"; id: string; dueDate: string; reason?: string; source: RescheduleSource; now?: number }
  | { type: "delete-task"; id: string }
  | { type: "set-status-filter"; filter: TaskFilter }
  | { type: "set-theme"; theme: ThemeMode }
  | { type: "set-interface-style"; interfaceStyle: InterfaceStyle }
  | { type: "sort-current-order"; criterion: "priority" | "dueDate"; taskIds?: string[]; now?: number }
  | { type: "set-folder-scope"; folderScope: FolderScope }
  | { type: "set-default-task-values"; dueDate: DefaultTaskDueDate; priority: Priority }
  | { type: "set-recent-worklog-days"; days: number }
  | { type: "set-show-task-notes"; show: boolean }
  | { type: "set-markdown-split-ratio"; ratio: number }
  | { type: "set-zoom-doc-width"; width: number }
  | { type: "set-task-notes"; id: string; notes: string; now?: number }
  | { type: "move-handled-task"; id: string; folderId: string | null; now?: number }
  | { type: "move-overdue-task"; id: string; folderId: string | null; now?: number }
  | { type: "set-workspace-width"; width: number }
  | { type: "set-sidebar-width"; width: number }
  | { type: "toggle-board-group"; containerId: string; group: BoardGroup }
  | { type: "toggle-navigation-folder"; id: string }
  | { type: "add-folder"; draft: FolderDraft; now?: number }
  | { type: "update-folder"; id: string; draft: FolderDraft; now?: number }
  | { type: "move-folder"; id: string; parentId: string | null; targetIndex: number; now?: number }
  | { type: "toggle-folder"; id: string; collapsed?: boolean }
  | { type: "delete-folder"; id: string; strategy: FolderDeleteStrategy }
  | { type: "replace-state"; state: AppState }
  | { type: "reset"; now?: number };
