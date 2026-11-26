import JSZip from "jszip";
import { hydrateState, validateBackupPayload } from "./domain.js";
import { parseBackupFile, type StorageResult } from "./storage.js";
import type { AppState, AttachmentMeta, WorkLog } from "./types.js";
import type { WorkspaceBackend, WorkspaceSnapshot } from "./workspace-backend.js";
import type { EntityRevisionMetadata, WorkspaceSnapshotMetadata } from "./workspace-backend.js";
import { normalizeWorkLog, validateWorkLogGraph } from "./worklog-versions.js";

const MANIFEST_FILE = "manifest.json";

interface WorkLogIndexEntry extends Omit<WorkLog, "contentMarkdown"> {
  path: string;
}

interface AttachmentIndexEntry extends AttachmentMeta {
  path: string;
}

interface BackupManifestV5 {
  format: "task-workbench-backup";
  schemaVersion: 5;
  exportedAt: string;
  appState: AppState;
  workLogs: WorkLogIndexEntry[];
  attachments: AttachmentIndexEntry[];
}

interface BackupManifestV6 extends Omit<BackupManifestV5, "schemaVersion">, WorkspaceSnapshotMetadata {
  schemaVersion: 6;
  // TEST-V10-022：附件目录清单（含空目录）；旧备份没有这个字段，缺失按空处理。
  attachmentFolders?: Record<string, string[]>;
}

interface BackupManifestV7 extends Omit<BackupManifestV6, "schemaVersion"> {
  schemaVersion: 7;
}

type BackupManifest = BackupManifestV5 | BackupManifestV6 | BackupManifestV7;

export interface BackupImportResult extends StorageResult {
  workspace: WorkspaceSnapshot;
  sourceVersion: "legacy-json" | 5 | 6 | 7;
}

export async function createBackupArchive(state: AppState, backend: WorkspaceBackend): Promise<Blob> {
  const original = backend.available
    ? await backend.exportSnapshot()
    : { state, workLogs: [], attachments: [], attachmentBlobs: new Map<string, Blob>() };
  const snapshot: WorkspaceSnapshot = { ...original, workLogs: original.workLogs.map((record) => normalizeWorkLog(record)) };
  validateWorkLogGraph(snapshot.workLogs);
  validateAttachmentReferences(snapshot.workLogs, snapshot.attachments);
  const zip = new JSZip();
  const taskIds = new Set(snapshot.state.tasks.map((task) => task.id));
  const workLogs: WorkLogIndexEntry[] = [];
  const attachments: AttachmentIndexEntry[] = [];

  for (const record of snapshot.workLogs.filter((item) => taskIds.has(item.taskId))) {
    // A date is not an identity: independent chains and branches may share a day.
    const path = `worklogs/${encodeURIComponent(record.taskId)}/${encodeURIComponent(record.id)}.md`;
    zip.file(path, record.contentMarkdown);
    const { contentMarkdown: _contentMarkdown, ...entry } = record;
    workLogs.push({ ...entry, path });
  }

  for (const meta of snapshot.attachments.filter((item) => taskIds.has(item.taskId))) {
    const blob = snapshot.attachmentBlobs.get(meta.id);
    if (!blob) throw new Error(`附件“${meta.name}”缺少内容，无法生成完整备份。`);
    const path = `attachments/${encodeURIComponent(meta.taskId)}/${encodeURIComponent(meta.id)}-${safePath(meta.name)}`;
    zip.file(path, new Uint8Array(await blob.arrayBuffer()));
    attachments.push({ ...meta, contentHash: await hashBlob(blob), path });
  }

  const exportedAt = new Date().toISOString();
  const metadata = await createSnapshotMetadata({ ...snapshot, attachments: attachments.map(({ path: _path, ...meta }) => meta) }, exportedAt);
  const manifest: BackupManifestV7 = {
    format: "task-workbench-backup",
    ...metadata,
    schemaVersion: 7,
    appState: snapshot.state,
    workLogs,
    attachments,
  };
  // TEST-V10-022：带上附件目录清单，空目录才能在「导出 → 导入」后保留。
  if (snapshot.attachmentFolders && Object.keys(snapshot.attachmentFolders).length) {
    manifest.attachmentFolders = snapshot.attachmentFolders;
  }
  zip.file(MANIFEST_FILE, JSON.stringify(manifest, null, 2));
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

export async function parseBackupPackage(file: File): Promise<BackupImportResult> {
  if (file.name.toLowerCase().endsWith(".json") || file.type.includes("json")) {
    const legacy = parseBackupFile(await file.text());
    return { ...legacy, workspace: emptyWorkspace(legacy.state), sourceVersion: "legacy-json" };
  }

  try {
    const zip = await JSZip.loadAsync(file);
    const manifestFile = zip.file(MANIFEST_FILE);
    if (!manifestFile) return invalidResult("备份包缺少 manifest.json，未导入。");
    const parsed: unknown = JSON.parse(await manifestFile.async("text"));
    if (!isBackupManifest(parsed)) return invalidResult("备份清单结构无效，未导入。");
    const validation = validateBackupPayload(parsed.appState);
    if (!validation.valid) return invalidResult(validation.message);

    const workLogs: WorkLog[] = [];
    const attachments: AttachmentMeta[] = [];
    const attachmentBlobs = new Map<string, Blob>();
    for (const entry of parsed.workLogs) {
      const source = zip.file(entry.path);
      if (!source) return invalidResult(`备份包缺少工作记录：${entry.path}`);
      const { path: _path, ...record } = entry;
      workLogs.push({ ...record, contentMarkdown: await source.async("text") });
    }
    for (const entry of parsed.attachments) {
      const source = zip.file(entry.path);
      if (!source) return invalidResult(`备份包缺少附件：${entry.name}`);
      const { path: _path, ...rawMeta } = entry;
      const blob = await source.async("blob");
      const contentHash = await hashBlob(blob);
      if (rawMeta.contentHash && rawMeta.contentHash !== contentHash) return invalidResult(`附件校验失败：${rawMeta.name}`);
      const meta = { ...rawMeta, contentHash };
      attachments.push(meta);
      attachmentBlobs.set(meta.id, blob);
    }

    // Verify the bytes against their original metadata before adding migration fields.
    if (parsed.schemaVersion === 7) {
      for (const [kind, entities] of [["worklog", workLogs], ["attachment", attachments]] as const) {
        for (const entity of entities) {
          const expected = parsed.entityRevisions[`${kind}:${entity.id}`]?.contentHash;
          if (!expected || expected !== await hashText(stableStringify(entity))) return invalidResult(kind === "worklog" ? `工作记录校验失败：${entity.id}` : `附件元数据校验失败：${entity.id}`);
        }
      }
      if (parsed.contentSummary.workLogs !== workLogs.length || parsed.contentSummary.attachments !== attachments.length || parsed.contentSummary.tasks !== parsed.appState.tasks.length || parsed.contentSummary.folders !== parsed.appState.folders.length || parsed.contentSummary.attachmentBytes !== attachments.reduce((sum, meta) => sum + meta.size, 0)) return invalidResult("备份内容数量与清单不一致，未导入。");
    }
    const migratedWorkLogs = workLogs.map((record) => normalizeWorkLog(record));
    validateWorkLogGraph(migratedWorkLogs);
    if (parsed.schemaVersion === 7) validateAttachmentReferences(migratedWorkLogs, attachments);
    const state = hydrateState(parsed.appState);
    const taskIds = new Set(state.tasks.map((task) => task.id));
    if (migratedWorkLogs.some((record) => !taskIds.has(record.taskId)) || attachments.some((meta) => !taskIds.has(meta.taskId))) return invalidResult("备份包含不属于任何任务的记录或附件，未导入。");
    const workspace: WorkspaceSnapshot = { state, workLogs: migratedWorkLogs, attachments, attachmentBlobs };
    if (parsed.schemaVersion >= 6) workspace.metadata = manifestMetadata(parsed as BackupManifestV6 | BackupManifestV7);
    if (parsed.schemaVersion >= 6 && "attachmentFolders" in parsed && parsed.attachmentFolders) workspace.attachmentFolders = parsed.attachmentFolders;
    return {
      state,
      workspace,
      recovered: true,
      message: parsed.schemaVersion === 7 ? "备份已解析，可以预览合并。" : "旧版备份已升级记录结构，可以预览合并；缺少修订信息时采用保守合并规则。",
      sourceVersion: parsed.schemaVersion,
    };
  } catch (error) {
    return invalidResult(error instanceof Error ? `备份包无法解析，未导入：${error.message}` : "备份包无法解析，未导入。");
  }
}

function isBackupManifest(value: unknown): value is BackupManifest {
  if (!isRecord(value) || value.format !== "task-workbench-backup" || ![5, 6, 7].includes(Number(value.schemaVersion))) return false;
  if (!isRecord(value.appState) || !Array.isArray(value.workLogs) || !Array.isArray(value.attachments)) return false;
  if (Number(value.schemaVersion) >= 6 && !isV6Metadata(value)) return false;
  const validLogs = value.workLogs.every((item) => isRecord(item) && typeof item.id === "string" && typeof item.taskId === "string" && /^\d{4}-\d{2}-\d{2}$/.test(String(item.workDate)) && typeof item.path === "string");
  const validAttachments = value.attachments.every((item) => isRecord(item) && typeof item.id === "string" && typeof item.taskId === "string" && typeof item.name === "string" && typeof item.path === "string" && typeof item.size === "number");
  // TEST-V10-022：附件目录清单可选；出现时必须是「任务 → 字符串数组」，损坏的清单直接判为无效备份。
  const folders = value.attachmentFolders;
  const validFolders = folders === undefined || (isRecord(folders) && Object.values(folders).every((paths) => Array.isArray(paths) && paths.every((path) => typeof path === "string")));
  const unique = (items: unknown[]) => new Set(items.map((item) => (item as Record<string, unknown>).id)).size === items.length;
  const validVersionFields = value.schemaVersion !== 7 || value.workLogs.every((item) => isRecord(item)
    && typeof item.chainId === "string" && (item.parentId === null || typeof item.parentId === "string")
    && typeof item.fixed === "boolean" && (item.autoFixedAt === null || (typeof item.autoFixedAt === "number" && Number.isFinite(item.autoFixedAt)))
    && (item.deletedAt === null || (typeof item.deletedAt === "number" && Number.isFinite(item.deletedAt)))
    && isRecord(item.attachmentRefs) && Object.values(item.attachmentRefs).every((id) => typeof id === "string"));
  return validLogs && validAttachments && validFolders && validVersionFields && unique(value.workLogs) && unique(value.attachments);
}

function isV6Metadata(value: Record<string, unknown>): boolean {
  if (typeof value.workspaceId !== "string" || typeof value.snapshotId !== "string" || typeof value.exportedAt !== "string") return false;
  if (value.parentSnapshotId !== null && typeof value.parentSnapshotId !== "string") return false;
  if (!isRecord(value.contentSummary) || !isRecord(value.entityRevisions) || !Array.isArray(value.tombstones)) return false;
  const summary = value.contentSummary;
  return ["tasks", "folders", "workLogs", "attachments", "attachmentBytes"].every((key) => typeof summary[key] === "number")
    && Object.values(value.entityRevisions).every((entry) => isRecord(entry) && typeof entry.revisionId === "string" && typeof entry.contentHash === "string")
    && value.tombstones.every((entry) => isRecord(entry) && typeof entry.deletionId === "string" && typeof entry.entityId === "string" && ["task", "folder", "worklog", "attachment"].includes(String(entry.entityType)) && typeof entry.deletedAt === "number");
}

function invalidResult(message: string): BackupImportResult {
  const state = hydrateState(null);
  return { state, workspace: emptyWorkspace(state), recovered: false, message, sourceVersion: 7 };
}

function emptyWorkspace(state: AppState): WorkspaceSnapshot {
  return { state, workLogs: [], attachments: [], attachmentBlobs: new Map() };
}

function safePath(value: string): string {
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120) || "item";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function createSnapshotMetadata(snapshot: WorkspaceSnapshot, exportedAt: string): Promise<WorkspaceSnapshotMetadata> {
  const previous = snapshot.metadata;
  const snapshotId = randomId();
  const entityRevisions: Record<string, EntityRevisionMetadata> = {};
  const entities = [
    ...snapshot.state.tasks.map((value) => ["task", value] as const),
    ...snapshot.state.folders.map((value) => ["folder", value] as const),
    ...snapshot.workLogs.map((value) => ["worklog", value] as const),
    ...snapshot.attachments.map((value) => ["attachment", value] as const),
  ];
  for (const [kind, value] of entities) {
    const key = `${kind}:${value.id}`;
    const contentHash = await hashText(stableStringify(value));
    const prior = previous?.entityRevisions[key];
    entityRevisions[key] = prior?.contentHash === contentHash
      ? prior
      : {
          revisionId: randomId(),
          parentRevisionId: prior?.revisionId ?? null,
          createdAt: "createdAt" in value && typeof value.createdAt === "number" ? value.createdAt : Date.now(),
          updatedAt: "updatedAt" in value && typeof value.updatedAt === "number" ? value.updatedAt : Date.now(),
          contentHash,
        };
  }
  return {
    schemaVersion: 7,
    workspaceId: previous?.workspaceId ?? randomId(),
    snapshotId,
    parentSnapshotId: previous?.snapshotId ?? null,
    exportedAt,
    contentSummary: {
      tasks: snapshot.state.tasks.length,
      folders: snapshot.state.folders.length,
      workLogs: snapshot.workLogs.length,
      attachments: snapshot.attachments.length,
      attachmentBytes: snapshot.attachments.reduce((total, item) => total + item.size, 0),
    },
    entityRevisions,
    tombstones: previous?.tombstones ?? [],
  };
}

function manifestMetadata(manifest: BackupManifestV6 | BackupManifestV7): WorkspaceSnapshotMetadata {
  return {
    schemaVersion: manifest.schemaVersion,
    workspaceId: manifest.workspaceId,
    snapshotId: manifest.snapshotId,
    parentSnapshotId: manifest.parentSnapshotId,
    exportedAt: manifest.exportedAt,
    contentSummary: manifest.contentSummary,
    entityRevisions: manifest.entityRevisions,
    tombstones: manifest.tombstones,
  };
}

function validateAttachmentReferences(records: WorkLog[], attachments: AttachmentMeta[]): void {
  const byId = new Map(attachments.map((meta) => [meta.id, meta]));
  for (const record of records) {
    for (const attachmentId of Object.values(record.attachmentRefs ?? {})) {
      const attachment = byId.get(attachmentId);
      if (!attachment || attachment.taskId !== record.taskId || attachment.historical !== true) throw new Error(`记录 ${record.workDate} 的历史附件引用无效。`);
    }
  }
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

async function hashText(value: string): Promise<string> {
  return hashBlob(new Blob([value]));
}

async function hashBlob(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomId(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
