import type { AppState, AttachmentMeta, Task, WorkLog } from "./types.js";

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const TASK_ATTACHMENT_WARNING_BYTES = 100 * 1024 * 1024;

export interface WorkspaceLoadResult {
  state: AppState;
  recovered: boolean;
  message: string;
  workspaceId?: string;
}

export interface WorkspaceSnapshot {
  state: AppState;
  workLogs: WorkLog[];
  attachments: AttachmentMeta[];
  attachmentBlobs: Map<string, Blob>;
  // TEST-V10-022：附件目录清单（taskId → 相对路径）。空目录不在附件元数据里，必须单独随快照与备份往返，
  // 否则「新建后导出再导入」会凭空少掉空文件夹。
  attachmentFolders?: Record<string, string[]>;
  metadata?: WorkspaceSnapshotMetadata;
}

export type SnapshotEntityType = "task" | "folder" | "worklog" | "attachment";

export interface EntityRevisionMetadata {
  revisionId: string;
  parentRevisionId: string | null;
  createdAt: number;
  updatedAt: number;
  contentHash: string;
}

export interface DeletionTombstone {
  deletionId: string;
  entityType: SnapshotEntityType;
  entityId: string;
  deletedAt: number;
}

export interface SnapshotContentSummary {
  tasks: number;
  folders: number;
  workLogs: number;
  attachments: number;
  attachmentBytes: number;
}

export interface WorkspaceSnapshotMetadata {
  schemaVersion: 6 | 7;
  workspaceId: string;
  snapshotId: string;
  parentSnapshotId: string | null;
  exportedAt: string;
  contentSummary: SnapshotContentSummary;
  entityRevisions: Record<string, EntityRevisionMetadata>;
  tombstones: DeletionTombstone[];
}

export interface ImportRecoveryPoint {
  createdAt: string;
  backup: Blob;
  report: Record<string, unknown>;
}

export interface StorageEstimate {
  usage: number;
  quota: number;
}

export type WorkLogInput = Omit<WorkLog, "id" | "createdAt" | "updatedAt"> & { id?: string | undefined };

export type WorkspaceConflictTarget =
  | { kind: "description"; taskId: string }
  | { kind: "worklog"; taskId: string; workDate: string }
  | { kind: "attachment"; taskId: string; attachmentId: string; name: string };

export class WorkspaceConflictError extends Error {
  override readonly name = "WorkspaceConflictError";

  constructor(message: string, readonly target: WorkspaceConflictTarget) {
    super(message);
  }
}

export interface WorkspaceBackend {
  readonly available: boolean;
  readonly errorMessage: string;
  readonly workspaceId?: string | undefined;

  loadWorkspace(): Promise<WorkspaceLoadResult>;
  saveWorkspaceIndex(state: AppState): Promise<void>;
  saveTask(task: Task): Promise<void>;
  deleteTask(taskId: string): Promise<void>;
  restoreTask(task: Task): Promise<void>;
  saveDescription(taskId: string, descriptionMarkdown: string): Promise<void>;

  getWorkLog(taskId: string, workDate: string, recordId?: string): Promise<WorkLog | null>;
  listWorkLogs(taskId: string, includeDeleted?: boolean): Promise<WorkLog[]>;
  saveWorkLog(input: WorkLogInput, now?: number): Promise<WorkLog>;
  setWorkLogFixed(id: string, fixed: boolean, now?: number): Promise<WorkLog>;
  purgeWorkLog(id: string): Promise<void>;
  readWorkLogAttachment?(recordId: string, attachmentId: string): Promise<Blob | null>;
  // TEST-V08-024：未固定叶子可以改日期；同一任务同一天允许多条独立记录。返回移动后的记录。
  changeWorkLogDate(id: string, workDate: string, now?: number): Promise<WorkLog>;
  deleteWorkLog(id: string): Promise<void>;
  restoreWorkLog(record: WorkLog): Promise<void>;

  listAttachments(taskId: string): Promise<AttachmentMeta[]>;
  putAttachment(taskId: string, file: File, now?: number): Promise<AttachmentMeta>;
  readAttachment(id: string): Promise<Blob | null>;
  saveAttachment(id: string, content: Blob): Promise<void>;
  renameAttachment(id: string, name: string): Promise<void>;
  deleteAttachment(id: string): Promise<void>;
  // TEST-V10-019：附件文件树能力。File System Access API 没有 move/rename，实现统一走
  // “写入新位置并校验 → 删除旧位置 → 改元数据”，任一步失败都回滚新文件并保留原状。
  // 目录路径为 "/" 分隔的相对路径，"" 表示根目录；层数上限见 ATTACHMENT_FOLDER_MAX_DEPTH。
  listAttachmentFolders(taskId: string): Promise<string[]>;
  createAttachmentFolder(taskId: string, path: string): Promise<string>;
  renameAttachmentFolder(taskId: string, path: string, name: string): Promise<string>;
  // 跨父级移动目录（拖拽到别的目录）；目标不能是自己或自己的子孙，返回移动后的路径。
  moveAttachmentFolder(taskId: string, path: string, targetFolder: string): Promise<string>;
  moveAttachment(id: string, targetFolder: string): Promise<void>;
  // 递归删除目录及其下全部附件，返回被删除的附件 id（供引用同步与提示使用）。
  deleteAttachmentFolder(taskId: string, path: string): Promise<string[]>;
  saveConflictCopy(target: WorkspaceConflictTarget, content: Blob): Promise<string>;
  estimateStorage(): Promise<StorageEstimate>;
  // TEST-V08-020：可选能力，用系统文件选择器定位到任务目录（纯 Web 无法直接呼出资源管理器）。
  // 返回是否成功打开；权限不可用或后端不支持时返回 false（IndexedDB 与不可用后端没有真实目录）。
  revealTaskDirectory?(taskId: string): Promise<boolean>;
  // TEST-V08-023：可选能力，返回每个任务最近的工作日期（YYYY-MM-DD，无记录为 null），
  // 用于“近期活跃”标记；只读取任务索引元数据，不加载 Markdown 内容。
  listLatestWorklogDates?(taskIds?: string[]): Promise<Map<string, string | null>>;

  exportSnapshot(): Promise<WorkspaceSnapshot>;
  importSnapshot(snapshot: WorkspaceSnapshot): Promise<void>;
  saveImportRecovery?(recovery: ImportRecoveryPoint): Promise<void>;
  loadImportRecovery?(): Promise<ImportRecoveryPoint | null>;
  clear(): Promise<void>;
  close(): void;
}
