import type { WorkspaceTab } from "./types.js";
import type { MarkdownEditorViewState } from "./ui/markdown-editor.js";

export interface ScrollPosition { top: number; left: number; }

export interface TaskViewState {
  workDate: string;
  recordId: string | null;
  worklogSelectionInitialized: boolean;
  showTrash: boolean;
  overview?: ScrollPosition;
  worklog?: {
    panel?: ScrollPosition;
    history?: ScrollPosition;
    editor?: { recordId: string | null; workDate: string; state: MarkdownEditorViewState };
  };
  attachments?: { folder: string; position: ScrollPosition };
}

export interface WorkspaceViewState {
  version: 1;
  openTaskIds: string[];
  selectedTaskId: string | null;
  workspaceTab: WorkspaceTab;
  taskPages: Array<[string, WorkspaceTab]>;
  taskViews: Array<[string, TaskViewState]>;
  query: string;
  quickFilter: "all" | "today" | "unscheduled";
  tagFilter: string;
  board: ScrollPosition;
  taskTabScroll: ScrollPosition;
}

const KEY_PREFIX = "task-workbench-view-v1:";
const MAX_STORAGE_LENGTH = 5_000_000;
const MAX_TASK_ENTRIES = 10_000;
const MAX_SCROLL = 1_000_000_000;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function identifier(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 512
    && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
}

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "") : "";
}

function date(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

function page(value: unknown): WorkspaceTab | null {
  return value === "overview" || value === "worklog" || value === "attachments" ? value : null;
}

function coordinate(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(MAX_SCROLL, Math.max(0, value)) : 0;
}

function position(value: unknown): ScrollPosition {
  const point = object(value);
  return { top: coordinate(point?.top), left: coordinate(point?.left) };
}

function editorState(value: unknown): MarkdownEditorViewState | null {
  const state = object(value);
  if (!state) return null;
  return {
    source: position(state.source),
    preview: position(state.preview),
    active: state.active === "preview" ? "preview" : "source",
    previewExpanded: state.previewExpanded !== false,
  };
}

function taskView(value: unknown): TaskViewState | null {
  const input = object(value);
  const workDate = date(input?.workDate);
  if (!input || !workDate) return null;
  const result: TaskViewState = {
    workDate,
    recordId: identifier(input.recordId),
    worklogSelectionInitialized: input.worklogSelectionInitialized === true,
    showTrash: input.showTrash === true,
  };
  if (object(input.overview)) result.overview = position(input.overview);
  const worklog = object(input.worklog);
  if (worklog) {
    result.worklog = {};
    if (object(worklog.panel)) result.worklog.panel = position(worklog.panel);
    if (object(worklog.history)) result.worklog.history = position(worklog.history);
    const editor = object(worklog.editor);
    const editorDate = date(editor?.workDate);
    const state = editorState(editor?.state);
    if (editor && editorDate && state) {
      result.worklog.editor = { recordId: identifier(editor.recordId), workDate: editorDate, state };
    }
  }
  const attachments = object(input.attachments);
  if (attachments && typeof attachments.folder === "string" && attachments.folder.length <= 4096) {
    const folder = attachments.folder.replace(/\\/g, "/");
    if (!/[\u0000-\u001f\u007f]/.test(folder) && !folder.split("/").some((part) => part === "." || part === "..")) {
      result.attachments = { folder, position: position(attachments.position) };
    }
  }
  return result;
}

function normalize(value: unknown): WorkspaceViewState | null {
  const input = object(value);
  if (!input || input.version !== 1 || !Array.isArray(input.openTaskIds)
    || !Array.isArray(input.taskPages) || !Array.isArray(input.taskViews)
    || [input.openTaskIds, input.taskPages, input.taskViews].some((items) => items.length > MAX_TASK_ENTRIES)) return null;
  const openTaskIds = [...new Set(input.openTaskIds.map(identifier).filter((id): id is string => id !== null))];
  const opened = new Set(openTaskIds);
  const selected = identifier(input.selectedTaskId);
  const pages = new Map<string, WorkspaceTab>();
  for (const entry of input.taskPages) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const id = identifier(entry[0]);
    const tab = page(entry[1]);
    if (id && tab && opened.has(id)) pages.set(id, tab);
  }
  const views = new Map<string, TaskViewState>();
  for (const entry of input.taskViews) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const id = identifier(entry[0]);
    const view = taskView(entry[1]);
    if (id && view && opened.has(id)) views.set(id, view);
  }
  return {
    version: 1,
    openTaskIds,
    selectedTaskId: selected && opened.has(selected) ? selected : null,
    workspaceTab: page(input.workspaceTab) ?? "overview",
    taskPages: [...pages],
    taskViews: [...views],
    query: text(input.query, 2000),
    quickFilter: input.quickFilter === "today" || input.quickFilter === "unscheduled" ? input.quickFilter : "all",
    tagFilter: text(input.tagFilter, 256),
    board: position(input.board),
    taskTabScroll: position(input.taskTabScroll),
  };
}

export function loadWorkspaceView(workspaceId: string, storage?: Storage): WorkspaceViewState | null {
  try {
    const id = identifier(workspaceId);
    if (!id) return null;
    // Resolve localStorage inside the guard: its getter can itself throw.
    const target = storage ?? globalThis.localStorage;
    const raw = target.getItem(`${KEY_PREFIX}${encodeURIComponent(id)}`);
    if (!raw || raw.length > MAX_STORAGE_LENGTH) return null;
    return normalize(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveWorkspaceView(workspaceId: string, state: WorkspaceViewState, storage?: Storage): boolean {
  try {
    const id = identifier(workspaceId);
    if (!id) return false;
    const normalized = normalize(state);
    if (!normalized) return false;
    const raw = JSON.stringify(normalized);
    if (raw.length > MAX_STORAGE_LENGTH) return false;
    const target = storage ?? globalThis.localStorage;
    target.setItem(`${KEY_PREFIX}${encodeURIComponent(id)}`, raw);
    return true;
  } catch {
    return false;
  }
}
