import { toISODate } from "../domain.js";
import type { AppStore } from "../store.js";
import type { AttachmentMeta, Task, WorkspaceTab, WorkLog } from "../types.js";
import {
  assertAttachmentFolderName,
  attachmentFolderChildren,
  attachmentFolderChain,
  attachmentFolderName,
  attachmentMoveDestinations,
  isAttachmentFolderAncestor,
  joinAttachmentFolderPath,
  listAttachmentFolderPaths,
  parentAttachmentFolderPath,
  replaceAttachmentFolderPrefix,
  splitAttachmentUploadName,
} from "../attachment-tree.js";
import { MAX_ATTACHMENT_BYTES, TASK_ATTACHMENT_WARNING_BYTES, type WorkspaceBackend, WorkspaceConflictError } from "../workspace-backend.js";
import type { Dialogs } from "./dialogs.js";
import { createElement } from "./dom.js";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { draggable, dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { icon } from "./icons.js";
import { createMarkdownEditor, type MarkdownEditorHandle } from "./markdown-editor.js";
import { attachmentImageMarkdown, attachmentLinkMarkdown, createMarkdownRenderer, type MarkdownRenderer } from "./markdown-render.js";
import { countAttachmentReferences, replaceAttachmentReferenceText } from "./attachment-references.js";
import { isLightboxOpen } from "./lightbox.js";
import { ZOOM_DOC_WIDTH_DEFAULT, clampZoomDocWidth, zoomDocWidthFromPointer } from "../workspace-size.js";
import { exportHtmlAsPdf } from "./pdf-export.js";
import type { Elements } from "./selectors.js";
import { hasWorkLogChildren, isWorkLogFixed } from "../worklog-versions.js";
import { openWorkLogComparison } from "./worklog-compare.js";
import type { ScrollPosition, TaskViewState } from "../workspace-view-storage.js";

export interface WorkspaceController {
  activateTask(taskId: string | null, tab: WorkspaceTab): Promise<void>;
  rememberView(): void;
  forgetTaskView(taskId: string): void;
  clearTaskViews(): void;
  exportTaskViews(): Array<[string, TaskViewState]>;
  restoreTaskViews(views: Array<[string, TaskViewState]>): void;
  setTab(tab: WorkspaceTab): Promise<void>;
  openWorklogDate(workDate: string, recordId?: string): Promise<void>;
  beforeTaskChange(): Promise<boolean>;
  hasUnsavedChanges(): boolean;
  exitSectionZoom(): void;
  syncTaskState(): void;
  refreshAttachments(): Promise<void>;
}

export function createWorkspaceController(
  els: Elements,
  store: AppStore,
  backend: WorkspaceBackend,
  dialogs: Dialogs,
  persistState: () => Promise<boolean>,
  onActivityChanged?: () => void,
  onViewChanged?: () => void,
): WorkspaceController {
  let activeTaskId: string | null = null;
  let activeTab: WorkspaceTab = "overview";
  let activeWorkDate = toISODate();
  let activeWorkLogId: string | null = null;
  let worklogSelectionInitialized = false;
  let activeWorkLogConflictOrigin: WorkLog["conflictOrigin"];
  let worklogRecords: WorkLog[] = [];
  let showWorklogTrash = false;
  const taskViews = new Map<string, TaskViewState>();
  const overviewFields = els.detailForm.querySelector<HTMLElement>(".detail-fields")!;
  const worklogPanel = els.worklogEditor.closest<HTMLElement>("#worklogPanel")!;
  let taskActivationRequest = 0;
  let worklogHistoryGeneration = 0;
  let worklogHistoryTaskId: string | null = null;
  let worklogEditor: MarkdownEditorHandle | null = null;
  let worklogDirty = false;
  let worklogEditVersion = 0;
  let worklogSaveLoop: Promise<boolean> | null = null;
  let creatingWorklog = false;
  let worklogFixedBusy = false;
  let worklogNavigationRequest = 0;
  let worklogNavigationPending = false;
  let savedWorklogMarkdown = "";
  let worklogTimer = 0;
  let attachmentPreviewUrl = "";
  const selectedAttachmentIds = new Set<string>();
  // TEST-V09-017：附件库本地缓存（按任务复用），带短 TTL 避免外部变更长期不刷新。
  // TEST-V10-020：缓存同时保存目录清单，文件树导航与「移动到…」复用同一份数据。
  const ATTACHMENT_CACHE_TTL_MS = 4_000;
  let attachmentCache: {
    taskId: string;
    fetchedAt: number;
    items: AttachmentMeta[];
    folders: string[];
    estimate: { usage: number; quota: number | null };
  } | null = null;
  let attachmentLibraryRequest = 0;
  let attachmentRenderGeneration = 0;
  let attachmentListView: { taskId: string; folder: string } | null = null;
  // 附件文件树的当前目录（"" = 根目录）；每个任务恢复自己的目录。
  let attachmentFolderPath = "";
  function invalidateAttachmentCache(): void {
    attachmentCache = null;
    attachmentLibraryRequest += 1;
    els.attachmentLoading.hidden = true;
  }
  function updateDeleteSelectedButton(): void {
    const count = selectedAttachmentIds.size;
    els.deleteSelectedAttachments.disabled = count === 0;
    const label = els.deleteSelectedAttachments.querySelector("span");
    if (label) label.textContent = count ? `删除选中(${count})` : "删除选中";
    els.deleteSelectedAttachments.setAttribute("aria-label", count ? `删除选中的 ${count} 个附件` : "删除选中");
  }
  let editorGeneration = 0;
  let deletedWorklog: WorkLog | null = null;
  let deletedWorklogWasActive = false;
  let worklogUndoTimer = 0;
  let markdownRenderer: MarkdownRenderer | null = null;
  let activeRendererSlot: { current: MarkdownRenderer | null } | null = null;

  els.worklogDate.max = toISODate();
  els.worklogDate.value = activeWorkDate;
  updateRecordHeading();

  function currentTask(): Task | null {
    return store.getState().tasks.find((item) => item.id === activeTaskId) ?? null;
  }

  function rememberTaskView(): void {
    // Only open task tabs retain a view. Closing a tab removes its registration,
    // so a final flush cannot accidentally recreate the forgotten view.
    if (!activeTaskId || !taskViews.has(activeTaskId)) return;
    const view = taskViews.get(activeTaskId)!;
    view.workDate = activeWorkDate;
    view.recordId = activeWorkLogId;
    view.worklogSelectionInitialized = worklogSelectionInitialized;
    view.showTrash = showWorklogTrash;
    // Hidden panels report zero offsets. Only the visible page may update its view.
    if (activeTab === "overview" && overviewFields.clientHeight) view.overview = scrollPosition(overviewFields);
    if (activeTab === "worklog" && worklogPanel.clientHeight) {
      const worklog = view.worklog ??= {};
      worklog.panel = scrollPosition(worklogPanel);
      if (worklogHistoryTaskId === activeTaskId && els.worklogHistory.clientHeight) worklog.history = scrollPosition(els.worklogHistory);
      if (worklogEditor) worklog.editor = { recordId: activeWorkLogId, workDate: activeWorkDate, state: worklogEditor.getViewState() };
    }
    if (activeTab === "attachments" && els.attachmentsPanel.clientHeight
      && attachmentListView?.taskId === activeTaskId && attachmentListView.folder === attachmentFolderPath) {
      view.attachments = { folder: attachmentFolderPath, position: scrollPosition(els.attachmentsPanel) };
    }
  }

  function scrollPosition(element: HTMLElement): ScrollPosition {
    return { top: element.scrollTop, left: element.scrollLeft };
  }

  function restoreScroll(element: HTMLElement, position?: ScrollPosition): void {
    element.scrollTop = position?.top ?? 0;
    element.scrollLeft = position?.left ?? 0;
  }

  function restoreWorklogView(): void {
    const view = activeTaskId ? taskViews.get(activeTaskId)?.worklog : undefined;
    const editor = view?.editor;
    if (editor && editor.recordId === activeWorkLogId && editor.workDate === activeWorkDate) worklogEditor?.restoreViewState(editor.state);
    if (worklogHistoryTaskId === activeTaskId) restoreScroll(els.worklogHistory, view?.history);
    restoreScroll(worklogPanel, view?.panel);
  }

  function replaceWorklogRenderer(renderer: MarkdownRenderer | null): void {
    markdownRenderer?.release();
    markdownRenderer = renderer;
    if (activeRendererSlot) activeRendererSlot.current = renderer;
  }

  function adoptWorklogRenderer(slot: { current: MarkdownRenderer | null }): void {
    replaceWorklogRenderer(null);
    activeRendererSlot = slot;
    markdownRenderer = slot.current;
  }

  function setSaveStatus(state: "saved" | "dirty" | "saving" | "error", message?: string): void {
    els.worklogSaveStatus.className = `save-status ${state}`;
    els.worklogSaveStatus.textContent = message ?? ({ saved: "已保存", dirty: "未保存", saving: "保存中…", error: "保存失败" })[state];
    els.worklogRetry.hidden = state !== "error";
  }

  function scheduleSave(): void {
    worklogDirty = true;
    worklogEditVersion += 1;
    setSaveStatus("dirty");
    window.clearTimeout(worklogTimer);
    worklogTimer = window.setTimeout(() => { void saveWorklog(); }, 700);
  }

  async function reloadExternalVersion(message: string): Promise<void> {
    const refreshed = await backend.loadWorkspace();
    worklogDirty = false;
    store.dispatch({ type: "replace-state", state: refreshed.state });
    await destroyEditors();
    if (activeTab === "worklog") await mountEditors();
    if (activeTab === "attachments") await renderAttachments();
    dialogs.toast(message);
  }

  async function resolveConflict(error: WorkspaceConflictError, content: Blob): Promise<boolean> {
    const resolution = await dialogs.resolveConflict(error.message);
    if (resolution === "cancel") return false;
    if (resolution === "copy") {
      const path = await backend.saveConflictCopy(error.target, content);
      await reloadExternalVersion(`当前内容已保存为 ${path}，并已载入外部版本。`);
      return true;
    }
    await reloadExternalVersion("已载入外部版本，未覆盖本地文件。");
    return true;
  }

  function saveWorklog(): Promise<boolean> {
    window.clearTimeout(worklogTimer);
    if (worklogSaveLoop) return worklogSaveLoop;
    worklogSaveLoop = drainWorklogSaves().finally(() => { worklogSaveLoop = null; });
    return worklogSaveLoop;
  }

  async function drainWorklogSaves(): Promise<boolean> {
    let changed = false;
    while (activeTaskId && worklogEditor) {
      // A composition is still an unfinished edit; block task/tab changes until it commits.
      if (worklogEditor.isComposing()) {
        worklogTimer = window.setTimeout(() => { void saveWorklog(); }, 400);
        return false;
      }
      const editor = worklogEditor;
      const taskId = activeTaskId;
      const markdown = editor.getMarkdown();
      if (!worklogDirty && normalizeMarkdown(markdown) === normalizeMarkdown(savedWorklogMarkdown)) break;
      if (!backend.available) {
        setSaveStatus("error", backend.errorMessage);
        return false;
      }
      const version = worklogEditVersion;
      setSaveStatus("saving");
      try {
        const progress = els.worklogProgress.value === "" ? null : Number(els.worklogProgress.value);
        const saved = await backend.saveWorkLog({
          id: activeWorkLogId ?? undefined,
          taskId,
          workDate: activeWorkDate,
          contentMarkdown: markdown,
          progressPercent: progress,
          conflictOrigin: activeWorkLogConflictOrigin,
        });
        changed = true;
        if (activeTaskId !== taskId || worklogEditor !== editor) return false;
        const continued = Boolean(activeWorkLogId && activeWorkLogId !== saved.id);
        activeWorkLogId = saved.id;
        activeWorkDate = saved.workDate;
        els.worklogDate.value = saved.workDate;
        activeWorkLogConflictOrigin = saved.conflictOrigin;
        replaceWorklogRenderer(createMarkdownRenderer(backend, taskId, saved));
        savedWorklogMarkdown = markdown;
        worklogDirty = worklogEditVersion !== version || editor.getMarkdown() !== markdown;
        setSaveStatus(worklogDirty ? "dirty" : "saved");
        if (continued && !worklogFixedBusy) dialogs.toast("已保存为今天的新版本，原记录保留。");
      } catch (error) {
        if (error instanceof WorkspaceConflictError) {
          const latest = worklogEditor?.getMarkdown() ?? markdown;
          const resolved = await resolveConflict(error, new Blob([latest], { type: "text/markdown;charset=utf-8" }));
          if (resolved) return true;
        }
        setSaveStatus("error", error instanceof Error ? error.message : undefined);
        return false;
      }
    }
    if (changed) { await renderWorklogHistory(); onActivityChanged?.(); }
    if (worklogDirty && activeTaskId && worklogEditor) return drainWorklogSaves();
    return true;
  }

  async function destroyEditors(): Promise<void> {
    worklogNavigationRequest += 1;
    worklogNavigationPending = false;
    editorGeneration += 1;
    replaceWorklogRenderer(null);
    activeRendererSlot = null;
    const previousEditor = worklogEditor;
    worklogEditor = null;
    await previousEditor?.destroy();
  }

  async function mountEditors(): Promise<void> {
    const task = currentTask();
    if (!task || activeTab !== "worklog" || worklogEditor) return;
    const generation = ++editorGeneration;
    const recordId = activeWorkLogId;
    const showTrash = showWorklogTrash;
    const isCurrent = (): boolean => generation === editorGeneration && task.id === activeTaskId && activeTab === "worklog";
    let log: WorkLog | null = null;
    let resetTrash = false;
    if (backend.available) {
      // First visits follow the visible history order. Explicit date/record
      // selections, including empty dates, keep their saved view on return.
      log = worklogSelectionInitialized || activeWorkLogId
        ? await backend.getWorkLog(task.id, activeWorkDate, activeWorkLogId ?? undefined)
        : (await backend.listWorkLogs(task.id)).find((record) => !record.deletedAt) ?? null;
      if (!isCurrent()) return;
      // A remembered record may have been removed while this browser was closed.
      // Keep an intentional empty date and valid selections in the recycle bin.
      if (recordId && (!log || (log.deletedAt && !showTrash))) {
        log = (await backend.listWorkLogs(task.id)).find((record) => !record.deletedAt) ?? null;
        resetTrash = true;
      }
    }
    const readOnly = task.status !== "active" || !backend.available || Boolean(log?.deletedAt);
    if (!isCurrent()) return;
    if (resetTrash) showWorklogTrash = false;
    worklogSelectionInitialized = true;
    activeWorkDate = log?.workDate ?? activeWorkDate;
    els.worklogDate.value = activeWorkDate;
    els.worklogProgress.value = log?.progressPercent === null || log?.progressPercent === undefined ? "" : String(log.progressPercent);
    worklogDirty = false;
    savedWorklogMarkdown = log?.contentMarkdown ?? "";
    activeWorkLogId = log?.id ?? null;
    activeWorkLogConflictOrigin = log?.conflictOrigin;
    const nextRenderer = createMarkdownRenderer(backend, task.id, log);
    const rendererSlot: { current: MarkdownRenderer | null } = { current: nextRenderer };
    const render = (markdown: string) => rendererSlot.current?.render(markdown) ?? Promise.resolve(markdown);
    const uploadFiles = readOnly ? undefined : uploadEditorFiles;
    const nextEditor = await createMarkdownEditor({
      host: els.worklogEditor,
      value: log?.contentMarkdown ?? "",
      placeholder: "记录今天的进展、结论与下一步",
      readonly: readOnly || creatingWorklog || worklogFixedBusy || worklogNavigationPending,
      onChange: () => scheduleSave(),
      onSave: () => { void saveWorklog(); },
      render,
      uploadFiles,
      // TEST-V10-034：两块窗格命名「记录源码 / 编译稿」；放大按钮留在「当前记录」标题头里。
      sourceLabel: "记录源码",
      previewLabel: "编译稿",
      toolbarExtras: [],
      splitRatio: store.getState().preferences.markdownSplitRatio,
      onSplitRatioChange: (ratio) => { store.dispatch({ type: "set-markdown-split-ratio", ratio }); },
    });
    if (!isCurrent()) {
      await nextEditor.destroy();
      nextRenderer.release();
      rendererSlot.current = null;
      return;
    }
    adoptWorklogRenderer(rendererSlot);
    worklogEditor = nextEditor;
    restoreWorklogView();
    setSaveStatus(backend.available ? "saved" : "error", backend.available ? undefined : backend.errorMessage);
    await renderWorklogHistory();
    if (isCurrent()) onViewChanged?.();
  }

  async function changeWorkDate(date: string, forceReload = false, recordId?: string): Promise<void> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > toISODate()) {
      els.worklogDate.value = activeWorkDate;
      dialogs.toast("工作记录不能选择未来日期。");
      return;
    }
    const request = ++worklogNavigationRequest;
    const taskId = activeTaskId;
    const generation = ++editorGeneration;
    worklogNavigationPending = true;
    updateVersionControls();
    const isCurrent = (): boolean => request === worklogNavigationRequest && generation === editorGeneration
      && taskId === activeTaskId && activeTab === "worklog";
    try {
      if (!(await saveWorklog())) { if (isCurrent()) els.worklogDate.value = activeWorkDate; return; }
      if (!isCurrent()) return;
      if (!forceReload && date === activeWorkDate && (recordId ?? activeWorkLogId) === activeWorkLogId && worklogEditor) {
        await renderWorklogHistory();
        if (isCurrent()) worklogEditor?.focus();
        return;
      }
      const task = currentTask();
      if (!task) return;
      const log = backend.available ? await backend.getWorkLog(task.id, date, recordId) : null;
      if (!isCurrent()) return;
      // Keep the saved editor available until the selected record has finished loading.
      const previousEditor = worklogEditor;
      worklogEditor = null;
      await previousEditor?.destroy();
      if (!isCurrent()) return;
      activeWorkDate = log?.workDate ?? date;
      activeWorkLogId = log?.id ?? null;
      worklogSelectionInitialized = true;
      els.worklogDate.value = activeWorkDate;
      els.worklogProgress.value = log?.progressPercent === null || log?.progressPercent === undefined ? "" : String(log.progressPercent);
      worklogDirty = false;
      savedWorklogMarkdown = log?.contentMarkdown ?? "";
      activeWorkLogConflictOrigin = log?.conflictOrigin;
      const readOnly = task.status !== "active" || !backend.available || Boolean(log?.deletedAt);
      const nextRenderer = createMarkdownRenderer(backend, task.id, log);
      const rendererSlot: { current: MarkdownRenderer | null } = { current: nextRenderer };
      const nextEditor = await createMarkdownEditor({
        host: els.worklogEditor,
        value: log?.contentMarkdown ?? "",
        placeholder: "记录当天的进展、结论与下一步",
        readonly: true,
        onChange: () => scheduleSave(),
        onSave: () => { void saveWorklog(); },
        render: (markdown) => rendererSlot.current?.render(markdown) ?? Promise.resolve(markdown),
        uploadFiles: readOnly ? undefined : uploadEditorFiles,
        // TEST-V10-034：两块窗格命名「记录源码 / 编译稿」；放大按钮留在「当前记录」标题头里。
        sourceLabel: "记录源码",
        previewLabel: "编译稿",
        toolbarExtras: [],
        splitRatio: store.getState().preferences.markdownSplitRatio,
        onSplitRatioChange: (ratio) => { store.dispatch({ type: "set-markdown-split-ratio", ratio }); },
      });
      if (!isCurrent()) {
        await nextEditor.destroy();
        nextRenderer.release();
        rendererSlot.current = null;
        return;
      }
      adoptWorklogRenderer(rendererSlot);
      worklogEditor = nextEditor;
      setSaveStatus(backend.available ? "saved" : "error", backend.available ? undefined : backend.errorMessage);
      await renderWorklogHistory();
      if (isCurrent()) onViewChanged?.();
    } catch (error) {
      if (isCurrent()) {
        els.worklogDate.value = activeWorkDate;
        dialogs.toast(attachmentErrorMessage(error, "读取工作记录失败，当前内容已保留。"));
      }
    } finally {
      if (request === worklogNavigationRequest) {
        worklogNavigationPending = false;
        updateVersionControls();
      }
    }
  }

  // TEST-V10-034：记录列只做选择，行不再就地展开（原展开集合 / 全部展开逻辑随之删除）。
  async function renderWorklogHistory(): Promise<void> {
    updateRecordHeading();
    const generation = ++worklogHistoryGeneration;
    const taskId = activeTaskId;
    if (!taskId || !backend.available) {
      els.worklogHistory.replaceChildren(createElement("p", { className: "workspace-empty", text: backend.errorMessage || "暂无记录" }));
      worklogHistoryTaskId = taskId;
      if (taskId) onViewChanged?.();
      return;
    }
    const allRecords = await backend.listWorkLogs(taskId, true);
    if (generation !== worklogHistoryGeneration || taskId !== activeTaskId) return;
    worklogRecords = allRecords;
    const records = allRecords.filter((record) => Boolean(record.deletedAt) === showWorklogTrash);
    const trashCount = allRecords.filter((record) => record.deletedAt).length;
    els.worklogTrashToggle.textContent = showWorklogTrash ? "返回记录" : `回收站${trashCount ? ` (${trashCount})` : ""}`;
    els.worklogTrashToggle.setAttribute("aria-pressed", String(showWorklogTrash));
    updateVersionControls();
    // Keep the existing list until the read finishes, including any scrolling
    // done during autosave. A different task starts at its own saved offset.
    const position = worklogHistoryTaskId === taskId && els.worklogHistory.clientHeight
      ? scrollPosition(els.worklogHistory) : taskViews.get(taskId)?.worklog?.history;
    const items = records.length ? records.map(createHistoryItem)
      : [createElement("p", { className: "workspace-empty", text: showWorklogTrash ? "回收站为空" : "暂无记录" })];
    els.worklogHistory.replaceChildren(...items);
    worklogHistoryTaskId = taskId;
    restoreScroll(els.worklogHistory, position);
    onViewChanged?.();
  }

  function worklogFixedBlockedReason(
    record = worklogRecords.find((entry) => entry.id === activeWorkLogId),
    records = worklogRecords,
    ownOperation = false,
  ): string | null {
    if (!backend.available) return "工作区目录不可用，请先重新连接目录。";
    if (currentTask()?.status !== "active") return "当前任务只读，不能切换记录的固定状态。";
    if (creatingWorklog) return "正在创建工作记录，请稍候再切换固定状态。";
    if (worklogNavigationPending) return "正在切换工作记录，请稍候再切换固定状态。";
    if (worklogFixedBusy && !ownOperation) return "正在切换固定状态，请稍候。";
    if (!record) return "请先选择一条工作记录。";
    if (record.deletedAt) return "回收站中的记录不能切换固定状态。";
    if (hasWorkLogChildren(record.id, records)) return "存在后续记录（含回收站），不能解固定；需彻底删除所有后续记录后再操作。";
    return null;
  }

  function updateVersionControls(): void {
    const record = worklogRecords.find((entry) => entry.id === activeWorkLogId);
    const readOnly = currentTask()?.status !== "active" || !backend.available || creatingWorklog || worklogFixedBusy || worklogNavigationPending;
    els.newWorklog.disabled = readOnly;
    els.worklogToggleFixed.hidden = !record || Boolean(record.deletedAt);
    els.worklogToggleFixed.setAttribute("aria-checked", String(Boolean(record && isWorkLogFixed(record, worklogRecords))));
    const fixedBlockedReason = worklogFixedBlockedReason(record);
    els.worklogToggleFixed.setAttribute("aria-disabled", String(Boolean(fixedBlockedReason)));
    els.worklogToggleFixed.title = fixedBlockedReason ?? "";
    els.worklogCompare.hidden = !record || worklogRecords.length < 2;
    els.worklogVersionInfo.replaceChildren();
    els.worklogProgress.disabled = readOnly || Boolean(record?.deletedAt);
    worklogEditor?.setReadonly(readOnly || Boolean(record?.deletedAt));
    if (!record) {
      els.worklogVersionInfo.textContent = "新建记录会开始一条独立记录链。";
      return;
    }
    const fixed = isWorkLogFixed(record, worklogRecords);
    const state = record.deletedAt ? "回收站 · 只读" : fixed ? "已固定 · 修改将保存为今天的新版本" : "未固定 · 可直接修改";
    els.worklogVersionInfo.append(createElement("span", { className: "record-version-state", text: state }));
    if (record.parentId) {
      const parent = worklogRecords.find((entry) => entry.id === record.parentId);
      const source = createElement("button", { className: "button text-button record-source", text: parent ? `来源：${formatListDate(parent.workDate)}${parent.deletedAt ? "（回收站）" : ""}` : "来源记录不可用" });
      source.type = "button";
      source.disabled = !parent;
      source.addEventListener("click", () => { if (parent) { showWorklogTrash = Boolean(parent.deletedAt); void changeWorkDate(parent.workDate, false, parent.id); } });
      els.worklogVersionInfo.append(source);
    } else {
      els.worklogVersionInfo.append(createElement("span", { className: "record-chain-root", text: "独立记录链起点" }));
    }
  }

  // TEST-V10-034：右侧记录头显示当前选中的日期（今天标注「今天」）。
  function updateRecordHeading(): void {
    const today = toISODate();
    const label = activeWorkDate === today ? `今天 · ${formatDate(activeWorkDate)}` : formatDate(activeWorkDate);
    els.worklogRecordDate.textContent = activeWorkLogId ? label : `${label}（未保存）`;
    els.worklogRecordDate.dateTime = activeWorkDate;
  }

  function recordSummary(markdown: string): { text: string; empty: boolean } {
    const line = markdown
      .split("\n")
      .map((entry) => entry.replace(/^[#>\-*\s]+/, "").trim())
      .find((entry) => entry.length > 0);
    if (!line) return { text: "（空记录）", empty: true };
    const compact = line.replace(/!\[[^\]]*\]\([^)]*\)/g, "[图片]").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
    return { text: compact.length > 42 ? `${compact.slice(0, 42)}…` : compact, empty: false };
  }

  function createHistoryItem(record: WorkLog): HTMLElement {
    const item = createElement("article", { className: "worklog-history-item" });
    item.dataset.worklogId = record.id;
    const active = record.id === activeWorkLogId;
    item.classList.toggle("active", active);
    const header = createElement("div", { className: "worklog-history-head" });
    const dateButton = createElement("button", { className: "history-date" });
    dateButton.type = "button";
    dateButton.dataset.worklogAction = "open";
    dateButton.dataset.workDate = record.workDate;
    dateButton.dataset.worklogId = record.id;
    dateButton.setAttribute("aria-current", String(active));
    dateButton.setAttribute("aria-label", `打开 ${formatDate(record.workDate)}${record.conflictOrigin === "imported" ? "的导入冲突副本" : "的记录"}`);
    dateButton.title = formatDate(record.workDate);
    dateButton.append(document.createTextNode(`${formatListDate(record.workDate)}${record.conflictOrigin === "imported" ? " 冲突副本" : ""}`));
    header.append(dateButton);
    header.append(record.progressPercent !== null ? createElement("span", { className: "history-progress", text: `${record.progressPercent}%` }) : createElement("span"));
    const summary = recordSummary(record.contentMarkdown);
    const summaryLine = createElement("span", { className: `history-summary${summary.empty ? " is-empty" : ""}`, text: summary.text, title: formatDateTime(record.updatedAt) });
    header.append(summaryLine);
    const fixed = isWorkLogFixed(record, worklogRecords);
    const hasChildren = hasWorkLogChildren(record.id, worklogRecords);
    const version = createElement("span", { className: "history-version", text: `${fixed ? "已固定" : "未固定"} · ${record.parentId ? "延续记录" : "独立记录"}` });
    version.title = `创建于 ${formatDateTime(record.createdAt)}${hasChildren ? "；存在后续记录（含回收站）" : ""}`;
    header.append(version);
    const actions = createElement("span", { className: "history-actions" });
    const move = createElement("button", { className: "icon-button", title: "修改记录日期" });
    move.type = "button";
    move.dataset.worklogAction = "move-date";
    move.dataset.worklogId = record.id;
    move.setAttribute("aria-label", `修改 ${formatDate(record.workDate)} 的记录日期`);
    move.append(icon("CalendarClock", 16));
    const exportPdf = createElement("button", { className: "icon-button", title: "导出 PDF" });
    exportPdf.type = "button";
    exportPdf.dataset.worklogAction = "export-pdf";
    exportPdf.dataset.worklogId = record.id;
    exportPdf.setAttribute("aria-label", `导出 ${formatDate(record.workDate)} 的记录为 PDF`);
    exportPdf.append(icon("Download", 16));
    const remove = createElement("button", { className: "icon-button danger", title: "删除记录" });
    remove.type = "button";
    remove.dataset.worklogAction = "delete";
    remove.dataset.worklogId = record.id;
    remove.setAttribute("aria-label", `删除 ${formatDate(record.workDate)} 的记录`);
    remove.append(icon("Trash2", 16));
    const readOnly = currentTask()?.status !== "active" || !backend.available;
    move.disabled = readOnly || fixed;
    if (fixed) move.title = "固定记录不能修改日期";
    remove.disabled = readOnly || fixed;
    if (fixed) remove.title = hasChildren ? "存在后续记录（含回收站），不能删除" : "固定记录不能删除，请先解固定";
    if (record.deletedAt) {
      const restore = createElement("button", { className: "button text-button", text: "恢复" });
      restore.type = "button";
      restore.dataset.worklogAction = "restore";
      restore.disabled = readOnly;
      const purge = createElement("button", { className: "button text-button danger", text: "彻底删除" });
      purge.type = "button";
      purge.dataset.worklogAction = "purge";
      purge.disabled = readOnly || hasChildren;
      purge.title = hasChildren ? "存在后续记录，不能彻底删除" : "永久清除后无法恢复";
      actions.append(restore, purge);
    } else {
      actions.append(move, exportPdf, remove);
    }
    header.append(actions);
    item.append(header);
    return item;
  }

  function hideWorklogUndo(): void {
    window.clearTimeout(worklogUndoTimer);
    worklogUndoTimer = 0;
    deletedWorklog = null;
    deletedWorklogWasActive = false;
    els.worklogUndo.hidden = true;
  }

  function offerWorklogUndo(record: WorkLog, wasActive: boolean): void {
    window.clearTimeout(worklogUndoTimer);
    deletedWorklog = record;
    deletedWorklogWasActive = wasActive;
    els.worklogUndoText.textContent = `已删除 ${formatDate(record.workDate)} 的记录`;
    els.worklogUndo.hidden = false;
    worklogUndoTimer = window.setTimeout(hideWorklogUndo, 8_000);
  }

  async function deleteWorklog(record: WorkLog): Promise<void> {
    if (isWorkLogFixed(record, worklogRecords)) { dialogs.toast("固定记录不能删除，请先解固定。存在后续记录时不能解固定。"); return; }
    if (!(await dialogs.confirm("删除工作记录", `将 ${formatDate(record.workDate)} 的工作记录移入回收站？在彻底清除前，来源记录仍保留对子节点的引用。`))) return;
    window.clearTimeout(worklogTimer);
    worklogDirty = false;
    const wasActive = record.id === activeWorkLogId;
    await backend.deleteWorkLog(record.id);
    offerWorklogUndo(record, wasActive);
    if (wasActive) { activeWorkLogId = null; await changeWorkDate(activeWorkDate, true); }
    else await renderWorklogHistory();
    onActivityChanged?.();
  }

  async function openOrCreateTodayWorklog(): Promise<void> {
    const task = currentTask();
    if (!task || task.status !== "active" || !backend.available || creatingWorklog || worklogFixedBusy) return;
    creatingWorklog = true;
    updateVersionControls();
    try {
      if (!(await saveWorklog())) return;
      const today = toISODate();
      const record = await backend.saveWorkLog({ taskId: task.id, workDate: today, contentMarkdown: "", progressPercent: null });
      if (activeTaskId !== task.id) return;
      showWorklogTrash = false;
      await changeWorkDate(today, true, record.id);
    } catch (error) {
      dialogs.toast(error instanceof Error ? error.message : "新建记录失败，请重试。");
    } finally {
      creatingWorklog = false;
      updateVersionControls();
    }
    worklogEditor?.focus();
  }

  async function importIntoWorklog(file: File): Promise<void> {
    const task = currentTask();
    if (!task || task.status !== "active" || !backend.available) return;
    const request = worklogNavigationRequest;
    try {
      // Read the file before taking the current draft, so edits made during file I/O are included.
      const text = await file.text();
      if (activeTaskId !== task.id || request !== worklogNavigationRequest) {
        dialogs.toast("当前记录已切换，导入已取消。");
        return;
      }
      await appendToCurrentWorklog(task.id, text);
    } catch (error) {
      dialogs.toast(attachmentErrorMessage(error, "导入工作记录失败，当前内容已保留。"));
    }
  }

  async function appendToCurrentWorklog(taskId: string, addition: string): Promise<boolean> {
    const task = currentTask();
    if (!task || task.id !== taskId || task.status !== "active" || !backend.available || creatingWorklog || worklogFixedBusy || worklogNavigationPending) return false;
    creatingWorklog = true;
    updateVersionControls();
    try {
      if (!(await saveWorklog()) || activeTaskId !== taskId) return false;
      const recordId = activeWorkLogId;
      const workDate = activeWorkDate;
      const request = worklogNavigationRequest;
      const editor = worklogEditor;
      const existing = editor ? null : await backend.getWorkLog(taskId, workDate, recordId ?? undefined);
      const isCurrent = (): boolean => activeTaskId === taskId && activeWorkDate === workDate
        && worklogNavigationRequest === request
        && (activeWorkLogId === recordId || (recordId === null && activeWorkLogId === existing?.id));
      if (!isCurrent()) return false;
      const current = editor?.getMarkdown() ?? existing?.contentMarkdown ?? "";
      const progress = editor ? (els.worklogProgress.value === "" ? null : Number(els.worklogProgress.value)) : existing?.progressPercent ?? null;
      const saved = await backend.saveWorkLog({
        id: recordId ?? existing?.id,
        taskId,
        workDate,
        contentMarkdown: appendMarkdown(current, addition),
        progressPercent: progress,
        conflictOrigin: existing?.conflictOrigin ?? activeWorkLogConflictOrigin,
      });
      // The existing editor is retained on failure. Only the successful result may replace it.
      if (isCurrent()) {
        const previousEditor = worklogEditor;
        worklogEditor = null;
        await previousEditor?.destroy();
        if (!isCurrent()) { onActivityChanged?.(); return true; }
        replaceWorklogRenderer(null);
        activeWorkLogId = saved.id;
        activeWorkDate = saved.workDate;
        els.worklogDate.value = saved.workDate;
        worklogDirty = false;
        if (activeTab === "worklog") await changeWorkDate(saved.workDate, true, saved.id);
        else await renderWorklogHistory();
      } else if (activeTaskId === taskId) await renderWorklogHistory();
      onActivityChanged?.();
      return true;
    } catch (error) {
      dialogs.toast(attachmentErrorMessage(error, "保存工作记录失败，当前编辑内容已保留。"));
      return false;
    } finally {
      creatingWorklog = false;
      updateVersionControls();
    }
  }

  // TEST-V10-020：附件库读取（items + 目录清单 + 空间），带短 TTL 缓存；后端不支持目录清单时从 meta.folder 推导。
  async function loadAttachmentLibrary(taskId: string, force = false): Promise<NonNullable<typeof attachmentCache>> {
    const cacheFresh = !force && attachmentCache?.taskId === taskId && Date.now() - attachmentCache.fetchedAt < ATTACHMENT_CACHE_TTL_MS;
    if (cacheFresh && attachmentCache) return attachmentCache;
    const request = ++attachmentLibraryRequest;
    els.attachmentLoading.hidden = false;
    try {
      const items = await backend.listAttachments(taskId);
      const estimate = await backend.estimateStorage();
      let folders: string[];
      try {
        folders = await backend.listAttachmentFolders(taskId);
      } catch {
        folders = listAttachmentFolderPaths(undefined, items);
      }
      const library = { taskId, fetchedAt: Date.now(), items, folders, estimate };
      if (request === attachmentLibraryRequest) attachmentCache = library;
      return library;
    } finally {
      if (request === attachmentLibraryRequest) els.attachmentLoading.hidden = true;
    }
  }

  async function renderAttachments(): Promise<void> {
    const generation = ++attachmentRenderGeneration;
    const activation = taskActivationRequest;
    const folderPath = attachmentFolderPath;
    clearAttachmentPreview();
    const task = currentTask();
    const editable = Boolean(task && task.status === "active" && backend.available);
    els.addAttachment.disabled = !editable;
    els.newAttachmentFolder.disabled = !editable;
    els.importWorklog.disabled = !editable;
    if (!task || !backend.available) {
      attachmentFolderPath = "";
      attachmentListView = null;
      renderAttachmentBreadcrumb();
      els.attachmentList.replaceChildren(createElement("p", { className: "workspace-empty", text: backend.errorMessage || "暂无附件" }));
      wireAttachmentDragAndDrop();
      return;
    }
    if (attachmentListView?.taskId !== task.id || attachmentListView.folder !== folderPath) {
      attachmentListView = null;
      els.attachmentList.replaceChildren();
    }
    const { items, folders, estimate } = await loadAttachmentLibrary(task.id);
    if (generation !== attachmentRenderGeneration || activation !== taskActivationRequest
      || task.id !== activeTaskId || activeTab !== "attachments" || folderPath !== attachmentFolderPath) return;
    // 当前目录可能已被改名或删除：退回根目录，避免停留在不存在的路径上。
    if (attachmentFolderPath && !folders.includes(attachmentFolderPath)) attachmentFolderPath = "";
    const saved = taskViews.get(task.id)?.attachments;
    const position = attachmentListView?.taskId === task.id && attachmentListView.folder === attachmentFolderPath && els.attachmentsPanel.clientHeight
      ? scrollPosition(els.attachmentsPanel) : saved?.folder === attachmentFolderPath ? saved.position : undefined;
    els.attachmentList.replaceChildren();
    attachmentListView = { taskId: task.id, folder: attachmentFolderPath };
    const currentIds = new Set(items.map((item) => item.id));
    for (const id of [...selectedAttachmentIds]) if (!currentIds.has(id)) selectedAttachmentIds.delete(id);
    const taskUsage = items.reduce((total, item) => total + item.size, 0);
    els.storageUsage.textContent = estimate.quota ? `${formatBytes(estimate.usage)} / ${formatBytes(estimate.quota)}` : formatBytes(taskUsage);
    els.storageProgress.value = estimate.quota ? Math.min(100, (estimate.usage / estimate.quota) * 100) : Math.min(100, (taskUsage / TASK_ATTACHMENT_WARNING_BYTES) * 100);
    els.storageProgress.classList.toggle("warning", taskUsage >= TASK_ATTACHMENT_WARNING_BYTES);
    renderAttachmentBreadcrumb();
    updateDeleteSelectedButton();
    const childFolders = attachmentFolderChildren(folders, attachmentFolderPath);
    const childFiles = items.filter((meta) => (meta.folder ?? "") === attachmentFolderPath);
    if (!childFolders.length && !childFiles.length) {
      els.attachmentList.append(createElement("p", {
        className: "workspace-empty",
        text: attachmentFolderPath ? "这个文件夹是空的。" : "暂无附件",
      }));
      wireAttachmentDragAndDrop();
      restoreScroll(els.attachmentsPanel, position);
      onViewChanged?.();
      return;
    }
    for (const path of childFolders) els.attachmentList.append(createAttachmentFolderRow(path, folders, items, editable));
    for (const meta of childFiles) els.attachmentList.append(createAttachmentRow(meta, editable));
    wireAttachmentDragAndDrop();
    restoreScroll(els.attachmentsPanel, position);
    onViewChanged?.();
  }

  // TEST-V10-020：面包屑（根目录 → … → 当前目录）；每一段都是导航按钮与拖拽落点。
  function renderAttachmentBreadcrumb(): void {
    els.attachmentBreadcrumb.replaceChildren();
    const items: Array<{ path: string; label: string }> = [{ path: "", label: "根目录" }];
    for (const path of attachmentFolderChain(attachmentFolderPath)) items.push({ path, label: attachmentFolderName(path) });
    for (const [index, item] of items.entries()) {
      const listItem = createElement("li");
      const button = createElement("button", { className: "breadcrumb-button", text: item.label });
      button.type = "button";
      button.dataset.attachmentPath = item.path;
      button.setAttribute("aria-label", item.path ? `进入文件夹 ${item.path}` : "回到根目录");
      if (index === items.length - 1) button.setAttribute("aria-current", "true");
      listItem.append(button);
      els.attachmentBreadcrumb.append(listItem);
    }
    els.attachmentUp.disabled = !attachmentFolderPath;
  }

  function createAttachmentFolderRow(path: string, folders: string[], items: AttachmentMeta[], editable: boolean): HTMLElement {
    const row = createElement("div", { className: "attachment-folder-row" });
    row.dataset.attachmentFolder = path;
    row.dataset.attachmentDragFolder = path;
    const info = createElement("div", { className: "attachment-info" });
    const open = createElement("button", { className: "attachment-folder-open" });
    open.type = "button";
    open.dataset.attachmentAction = "enter-folder";
    open.setAttribute("aria-label", `打开文件夹 ${attachmentFolderName(path)}`);
    open.append(icon("Folder"), createElement("strong", { text: attachmentFolderName(path) }));
    const fileCount = items.filter((meta) => isAttachmentFolderAncestor(path, meta.folder)).length;
    const childCount = attachmentFolderChildren(folders, path).length;
    const summary = `${fileCount} 个文件${childCount ? ` · ${childCount} 个子文件夹` : ""}`;
    info.append(open, createElement("span", { className: "attachment-folder-meta", text: summary }));
    const actions = createElement("div", { className: "attachment-actions" });
    if (editable) {
      actions.append(
        attachmentButton("move-folder", "FolderInput", `移动文件夹 ${attachmentFolderName(path)}`),
        attachmentButton("rename-folder", "FolderPen", `重命名文件夹 ${attachmentFolderName(path)}`),
        attachmentButton("delete-folder", "Trash2", `删除文件夹 ${attachmentFolderName(path)}`, true),
      );
    }
    row.append(info, actions);
    return row;
  }

  function createAttachmentRow(meta: AttachmentMeta, editable: boolean): HTMLElement {
    const row = createElement("div", { className: "attachment-row" });
    row.dataset.attachmentId = meta.id;
    row.dataset.attachmentFolderPath = meta.folder ?? "";
    const select = createElement("input", { className: "attachment-select" });
    select.type = "checkbox";
    select.dataset.selectAttachment = meta.id;
    select.checked = selectedAttachmentIds.has(meta.id);
    select.setAttribute("aria-label", `选择附件 ${meta.name}`);
    const typeIcon = meta.kind === "image" ? "Image" : meta.kind === "video" ? "Film" : meta.kind === "pdf" ? "FileText" : meta.kind === "text" ? "FileCode2" : "File";
    const info = createElement("div", { className: "attachment-info" });
    info.prepend(select);
    info.append(icon(typeIcon), createElement("div", { className: "attachment-copy" }));
    info.lastElementChild?.append(createElement("strong", { text: meta.name }), createElement("span", { text: `${formatBytes(meta.size)} · ${formatDateTime(meta.createdAt)}` }));
    const actions = createElement("div", { className: "attachment-actions" });
    const kind = meta.kind;
    const previewable = kind === "image" || kind === "pdf" || kind === "video" || kind === "text";
    // TEST-V09-008：不可预览(office/binary)附件主操作改为「打开任务文件夹」；可预览类保留预览。
    if (previewable) actions.append(attachmentButton("preview", "Eye", "预览附件"));
    if (kind === "office" || kind === "binary") {
      actions.append(attachmentButton("open-folder", "FolderOpen", "打开任务文件夹"));
    } else if (kind !== "text") {
      actions.append(attachmentButton("open", "ExternalLink", "使用浏览器打开"));
      actions.append(attachmentButton("open-folder", "FolderOpen", "打开任务文件夹"));
    }
    actions.append(attachmentButton("download", "Download", "导出附件"));
    if (meta.kind === "text" && editable) actions.append(attachmentButton("edit", "FilePenLine", "编辑文本附件"));
    if (meta.kind === "image" && editable) actions.append(attachmentButton("insert-image", "ImagePlus", "插入到当前记录"));
    if (editable) actions.append(attachmentButton("move", "FolderInput", `移动附件 ${meta.name}`), attachmentButton("rename", "Pencil", `重命名附件 ${meta.name}`), attachmentButton("delete", "Trash2", `删除附件 ${meta.name}`, true));
    row.append(info, actions);
    return row;
  }

  function attachmentButton(action: string, iconName: Parameters<typeof icon>[0], label: string, danger = false): HTMLButtonElement {
    const button = createElement("button", { className: `icon-button${danger ? " danger" : ""}`, title: label });
    button.type = "button";
    button.dataset.attachmentAction = action;
    button.setAttribute("aria-label", label);
    button.append(icon(iconName));
    return button;
  }

  async function previewAttachment(id: string): Promise<void> {
    const task = currentTask();
    if (!task) return;
    const meta = (await backend.listAttachments(task.id)).find((item) => item.id === id);
    const blob = await backend.readAttachment(id);
    if (!meta || !blob) return;
    clearAttachmentPreview();
    els.attachmentPreview.hidden = false;
    const header = createElement("div", { className: "preview-header" });
    header.append(createElement("strong", { text: meta.name }));
    const close = createElement("button", { className: "icon-button", title: "关闭预览" });
    close.type = "button";
    close.dataset.attachmentAction = "close-preview";
    close.setAttribute("aria-label", "关闭预览");
    close.append(icon("X"));
    header.append(close);
    els.attachmentPreview.append(header);
    if (meta.kind === "image" || meta.kind === "pdf" || meta.kind === "video") {
      attachmentPreviewUrl = URL.createObjectURL(blob);
      if (meta.kind === "image") {
        const image = document.createElement("img"); image.src = attachmentPreviewUrl; image.alt = meta.name; els.attachmentPreview.append(image);
      } else if (meta.kind === "video") {
        // TEST-V08-032：视频附件应用内预览播放。
        const video = document.createElement("video"); video.src = attachmentPreviewUrl; video.controls = true; video.title = meta.name;
        els.attachmentPreview.append(video);
      } else {
        const frame = document.createElement("iframe"); frame.src = attachmentPreviewUrl; frame.title = meta.name; els.attachmentPreview.append(frame);
      }
    } else if (meta.kind === "text") {
      els.attachmentPreview.append(createElement("pre", { className: "text-preview", text: await blob.text() }));
    } else {
      els.attachmentPreview.append(createElement("p", { className: "workspace-empty", text: "此文件可导出后使用本机应用打开。" }));
    }
  }

  async function editTextAttachment(id: string): Promise<void> {
    const task = currentTask();
    if (!task || task.status !== "active") return;
    const meta = (await backend.listAttachments(task.id)).find((item) => item.id === id);
    const blob = await backend.readAttachment(id);
    if (!meta || !blob || meta.kind !== "text") return;
    clearAttachmentPreview();
    els.attachmentPreview.hidden = false;
    const header = createElement("div", { className: "preview-header" });
    header.append(createElement("strong", { text: meta.name }));
    const save = createElement("button", { className: "button primary compact-button", text: "保存" });
    save.type = "button";
    const close = createElement("button", { className: "icon-button", title: "关闭编辑" });
    close.type = "button";
    close.dataset.attachmentAction = "close-preview";
    close.setAttribute("aria-label", "关闭编辑");
    close.append(icon("X"));
    const actions = createElement("span", { className: "preview-actions" });
    actions.append(save, close);
    header.append(actions);
    const editor = createElement("textarea", { className: "attachment-text-editor" });
    editor.value = await blob.text();
    editor.setAttribute("aria-label", `编辑 ${meta.name}`);
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        const content = new Blob([editor.value.replace(/\r\n?/g, "\n")], { type: meta.type || "text/plain;charset=utf-8" });
        await backend.saveAttachment(id, content);
        invalidateAttachmentCache();
        dialogs.toast("文本附件已保存。");
        await renderAttachments();
      } catch (error) {
        if (error instanceof WorkspaceConflictError) {
          const content = new Blob([editor.value.replace(/\r\n?/g, "\n")], { type: meta.type || "text/plain;charset=utf-8" });
          if (await resolveConflict(error, content)) return;
        }
        dialogs.toast(error instanceof Error ? error.message : "文本附件保存失败。");
        save.disabled = false;
      }
    });
    els.attachmentPreview.append(header, editor);
    editor.focus();
  }

  function clearAttachmentPreview(): void {
    if (attachmentPreviewUrl) URL.revokeObjectURL(attachmentPreviewUrl);
    attachmentPreviewUrl = "";
    els.attachmentPreview.replaceChildren();
    els.attachmentPreview.hidden = true;
  }

  async function downloadAttachment(id: string): Promise<void> {
    const task = currentTask();
    if (!task) return;
    const meta = (await backend.listAttachments(task.id)).find((item) => item.id === id);
    const blob = await backend.readAttachment(id);
    if (!meta || !blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a"); link.href = url; link.download = meta.name; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function openAttachment(id: string): Promise<void> {
    const blob = await backend.readAttachment(id);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function insertImage(id: string): Promise<void> {
    const task = currentTask();
    if (!task || task.status !== "active" || !backend.available) return;
    const request = worklogNavigationRequest;
    const meta = (await backend.listAttachments(task.id)).find((item) => item.id === id);
    if (!meta || activeTaskId !== task.id || request !== worklogNavigationRequest) return;
    // TEST-V10-033：长期描述区块下线后，附件面板的「插入图片引用」写入当前记录（与编辑器内拖入同一个落点）。
    if (await appendToCurrentWorklog(task.id, `![${meta.name}](attachment:${meta.id})`)) dialogs.toast("图片引用已插入当前记录。");
  }

  // 编辑器内拖入/粘贴的文件自动入库为附件，并返回插入光标处的 Markdown 引用片段。
  // TEST-V09-012：把浏览器本地文件系统常见错误翻译成可操作提示（文件被移动/删除/位于不可访问路径或目录权限失效）。
  function uploadErrorHint(error: unknown): string {
    if (error instanceof DOMException && error.name === "NotFoundError") {
      return "无法读取或写入该文件：它可能已被移动/删除、位于不可访问的路径/网络位置，或本地目录权限已失效。请打开任务文件夹确认文件仍在后重试。";
    }
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      return "没有读写权限：请重新授权本地目录后重试。";
    }
    return error instanceof Error ? error.message : String(error);
  }
  // TEST-V10-020：上传时把「当前目录 + 文件自带相对路径」拼成上传路径，由后端拆成目录 + 文件名落成真实目录。
  // 相对路径优先取 webkitRelativePath（<input webkitdirectory> 选择整个文件夹时只有它带层级），
  // 其次才是拖入文件夹时由 entry.fullPath 写进文件名的路径。
  // （TEST-V09-015 的「文件夹自动打包成 zip」已按 superseded 关闭。）
  function attachmentUploadRelativePath(file: File): string {
    const relative = file.webkitRelativePath;
    return relative && relative.includes("/") ? relative : file.name;
  }

  function toUploadFile(file: File, targetFolder: string): { file: File; name: string } {
    const relative = splitAttachmentUploadName(attachmentUploadRelativePath(file));
    const path = [targetFolder, relative.folder].filter(Boolean).join("/");
    const uploadName = path ? `${path}/${relative.name}` : relative.name;
    if (uploadName === file.name) return { file, name: relative.name };
    return { file: new File([file], uploadName, { type: file.type, lastModified: file.lastModified }), name: relative.name };
  }

  // TEST-V10-020：编辑器拖入文件夹不再打包 zip——按相对层级落成真实目录，逐个插入引用。
  async function uploadEditorFiles(files: File[]): Promise<string | null> {
    const task = currentTask();
    if (!task || !backend.available) return null;
    const uploads = files.map((file) => toUploadFile(file, ""));
    const snippets: string[] = [];
    const accepted = uploads.filter((upload) => {
      if (upload.file.size > MAX_ATTACHMENT_BYTES) {
        dialogs.toast(`文件“${upload.name}”超过 20 MB，未添加。`);
        return false;
      }
      return true;
    });
    let done = 0;
    for (const upload of accepted) {
      done += 1;
      if (accepted.length > 1) dialogs.toast(`正在入库附件 ${done}/${accepted.length}：${upload.name}`);
      try {
        const meta = await backend.putAttachment(task.id, upload.file);
        snippets.push(meta.kind === "image" ? attachmentImageMarkdown(meta.name, meta.id) : attachmentLinkMarkdown(meta.name, meta.id));
      } catch (error) {
        dialogs.toast(`文件“${upload.name}”入库失败：${uploadErrorHint(error)}`);
      }
    }
    if (snippets.length) {
      dialogs.toast(`已入库 ${snippets.length} 个附件并插入引用。`);
      invalidateAttachmentCache();
      await renderAttachments();
    }
    return snippets.length ? snippets.join("\n\n") : null;
  }

  // 把长期描述（TEST-V10-033 起界面不再展示，数据仍保留）与工作记录中内嵌的 data: URI 图片提取为附件，替换为 attachment: 引用。
  const DATA_IMAGE_PATTERN = /!\[([^\]]*)\]\((data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+)\)/g;

  function dataUriToFile(uri: string, fallbackName: string): File | null {
    const comma = uri.indexOf(",");
    if (comma < 0) return null;
    const mimeMatch = /^data:([^;]+)/.exec(uri.slice(0, comma));
    const mime = mimeMatch?.[1] ?? "image/png";
    let binary: string;
    try { binary = atob(uri.slice(comma + 1)); } catch { return null; }
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const extensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/bmp": "bmp", "image/svg+xml": "svg" };
    const extension = extensions[mime] ?? "png";
    const name = fallbackName && !/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(fallbackName) ? `${fallbackName}.${extension}` : (fallbackName || `embedded-image.${extension}`);
    return new File([bytes], name, { type: mime });
  }

  async function replaceEmbeddedImages(taskId: string, markdown: string): Promise<{ text: string; migrated: number; skipped: number }> {
    let migrated = 0;
    let skipped = 0;
    let cursor = 0;
    let output = "";
    for (const match of markdown.matchAll(DATA_IMAGE_PATTERN)) {
      const index = match.index ?? 0;
      output += markdown.slice(cursor, index);
      const alt = match[1] || "";
      const file = dataUriToFile(match[2] ?? "", alt);
      if (!file || file.size > MAX_ATTACHMENT_BYTES) {
        skipped += 1;
        output += match[0];
      } else {
        try {
          const meta = await backend.putAttachment(taskId, file);
          output += attachmentImageMarkdown(meta.name, meta.id);
          migrated += 1;
        } catch {
          skipped += 1;
          output += match[0];
        }
      }
      cursor = index + match[0].length;
    }
    output += markdown.slice(cursor);
    return { text: output, migrated, skipped };
  }

  async function migrateEmbeddedImages(): Promise<void> {
    const task = currentTask();
    if (!task || task.status !== "active" || !backend.available) return;
    let migrated = 0;
    let skipped = 0;
    const description = await replaceEmbeddedImages(task.id, task.descriptionMarkdown);
    migrated += description.migrated;
    skipped += description.skipped;
    if (description.text !== task.descriptionMarkdown) {
      await backend.saveDescription(task.id, description.text);
      store.dispatch({ type: "set-task-description", id: task.id, descriptionMarkdown: description.text });
      await persistState();
    }
    const records = await backend.listWorkLogs(task.id, true);
    for (const record of records.filter((entry) => !entry.deletedAt && !isWorkLogFixed(entry, records))) {
      const replaced = await replaceEmbeddedImages(task.id, record.contentMarkdown);
      migrated += replaced.migrated;
      skipped += replaced.skipped;
      if (replaced.text !== record.contentMarkdown) await backend.saveWorkLog({ ...record, contentMarkdown: replaced.text });
    }
    await destroyEditors();
    if (activeTab === "worklog") await mountEditors();
    invalidateAttachmentCache();
    await renderAttachments();
    onActivityChanged?.();
    dialogs.toast(migrated
      ? `已迁移 ${migrated} 张内嵌图片为附件引用${skipped ? `，跳过 ${skipped} 张` : ""}。`
      : (skipped ? "内嵌图片均未迁移，请检查图片大小。 " : "没有找到需要迁移的内嵌图片。"));
  }

  els.migrateEmbeddedImages.addEventListener("click", () => { void migrateEmbeddedImages(); });

  // TEST-V08-022：组件级放大。每个需要放大查看的组件各自提供按钮，打开后该组件全屏阅读，Esc 或按钮恢复。
  // TEST-V08-025：按钮图标随状态切换（放大 Maximize2 ↔ 恢复 Minimize2），历史记录放大时自动展开全部条目。
  const zoomSections = new Map<HTMLButtonElement, HTMLElement>([
    [els.zoomDaily, els.dailySection],
    [els.zoomHistory, els.worklogHistorySection],
  ]);
  const zoomLabels = new Map<HTMLButtonElement, string>([
    [els.zoomDaily, "每日记录"],
    [els.zoomHistory, "历史记录"],
  ]);
  let zoomedButton: HTMLButtonElement | null = null;
  function refreshZoomButtons(): void {
    for (const [button, label] of zoomLabels) {
      const zoomed = button === zoomedButton;
      const holder = document.createElement("span");
      holder.className = "section-zoom-icon";
      holder.append(icon(zoomed ? "Minimize2" : "Maximize2", 18));
      button.querySelector(".section-zoom-icon")?.remove();
      button.prepend(holder);
      button.title = zoomed ? `恢复${label}` : `放大${label}`;
      button.setAttribute("aria-label", zoomed ? `恢复${label}` : `放大${label}`);
      button.setAttribute("aria-pressed", String(zoomed));
    }
  }
  // TEST-V08-026：当前记录的折叠开关（会话内状态）。
  // TEST-V08-030：折叠热区扩展到整个区块表头（按钮、输入、标签等交互元素除外）。
  // TEST-V08-039/034：记录列表总折叠开关；各区块折叠按钮统一排在标题头最左并左对齐。
  const collapseSections = new Map<HTMLButtonElement, HTMLElement>([
    [els.collapseDaily, els.dailySection],
    [els.collapseHistory, els.worklogHistorySection],
  ]);
  const collapseLabels = new Map<HTMLButtonElement, string>([
    [els.collapseDaily, "当前记录"],
    [els.collapseHistory, "记录列表"],
  ]);
  function setSectionCollapsed(section: HTMLElement, button: HTMLButtonElement, collapsed: boolean): void {
    rememberTaskView();
    const label = collapseLabels.get(button) ?? "区块";
    section.classList.toggle("section-collapsed", collapsed);
    button.setAttribute("aria-pressed", String(collapsed));
    button.title = collapsed ? `展开${label}` : `折叠${label}`;
    button.setAttribute("aria-label", collapsed ? `展开${label}` : `折叠${label}`);
    // TEST-V08-036：折叠后按钮改为“展开”按钮（图标切换而非旋转）。
    button.querySelector("svg")?.remove();
    const glyph = icon(collapsed ? "ChevronRight" : "ChevronDown", 16);
    glyph.dataset.collapseGlyph = collapsed ? "expand" : "collapse";
    button.prepend(glyph);
    section.querySelector<HTMLElement>(":scope > .workspace-section-heading")?.setAttribute("title", collapsed ? "点击展开该区块" : "点击折叠该区块");
  }
  for (const [button, section] of collapseSections) {
    button.addEventListener("click", (event) => {
      // TEST-V08-036：阻止冒泡到表头热区；图标替换会移除原事件目标，closest 在脱离节点上失效。
      event.stopPropagation();
      setSectionCollapsed(section, button, !section.classList.contains("section-collapsed"));
    });
    const heading = section.querySelector<HTMLElement>(":scope > .workspace-section-heading");
    if (heading) {
      heading.classList.add("section-heading-toggleable");
      heading.title = section.classList.contains("section-collapsed") ? "点击展开该区块" : "点击折叠该区块";
      heading.addEventListener("click", (event) => {
        const interactive = event.composedPath().some((entry) => entry instanceof Element && entry.matches("button, input, select, label, a"));
        if (interactive) return;
        setSectionCollapsed(section, button, !section.classList.contains("section-collapsed"));
      });
    }
  }

  function setSectionZoom(button: HTMLButtonElement | null): void {
    if (zoomedButton === button) return;
    if (zoomedButton) {
      const previous = zoomSections.get(zoomedButton);
      previous?.classList.remove("zoom-overlay");
    }
    zoomedButton = button;
    // TEST-V10-017：放大时显示左右边界把手。
    document.documentElement.dataset.zoomActive = String(Boolean(button));
    if (button) {
      const section = zoomSections.get(button);
      section?.classList.add("zoom-overlay");
      // 放大已折叠的区块时先展开，保证放大视图完整；走完整折叠函数让图标、title、aria 状态一致。
      if (section?.classList.contains("section-collapsed")) {
        for (const [collapseButton, collapseSection] of collapseSections) {
          if (collapseSection === section) setSectionCollapsed(collapseSection, collapseButton, false);
        }
      }
      // TEST-V10-034：放大记录列表时准备好日期目录（行不再就地展开）。
      if (button === els.zoomHistory) {
        populateHistoryZoomToc();
        refreshHistoryTocActive();
      }
    }
    if (zoomedButton !== els.zoomHistory) els.historyZoomToc.hidden = true;
    refreshZoomButtons();
  }

  // TEST-V08-026：记录列表放大视图的左侧日期目录；点击条目丝滑滚动到对应记录。
  function populateHistoryZoomToc(): void {
    els.historyZoomToc.replaceChildren();
    const items = [...els.worklogHistory.querySelectorAll<HTMLElement>(".worklog-history-item")];
    els.historyZoomToc.hidden = items.length === 0;
    for (const item of items) {
      const toggle = item.querySelector<HTMLButtonElement>(".history-date");
      const progress = item.querySelector<HTMLElement>(".history-progress");
      const entry = document.createElement("button");
      entry.type = "button";
      entry.className = "history-zoom-toc-entry";
      entry.dataset.tocTarget = item.dataset.worklogId ?? "";
      entry.append(icon("CalendarClock", 14), document.createTextNode(toggle?.textContent?.trim() ?? ""));
      if (progress?.textContent) {
        const meter = document.createElement("span");
        meter.className = "toc-progress";
        meter.textContent = progress.textContent;
        entry.append(meter);
      }
      entry.setAttribute("aria-label", `跳转到 ${toggle?.textContent?.trim() ?? ""} 的记录`);
      els.historyZoomToc.append(entry);
    }
  }
  // TEST-V08-045：目录高亮跟随滚动——高亮当前视口顶部的记录，点击目录或手动翻页后始终同步。
  function refreshHistoryTocActive(): void {
    const list = els.worklogHistory;
    const items = [...list.querySelectorAll<HTMLElement>(".worklog-history-item")];
    const listTop = list.getBoundingClientRect().top;
    let currentId: string | null = null;
    for (const item of items) {
      const head = item.querySelector<HTMLElement>(".worklog-history-head") ?? item;
      const rect = head.getBoundingClientRect();
      if (rect.top <= listTop + 32 && rect.bottom > listTop) currentId = item.dataset.worklogId ?? null;
    }
    if (!currentId && items.length) currentId = items[0]?.dataset.worklogId ?? null;
    for (const entry of els.historyZoomToc.querySelectorAll<HTMLElement>(".history-zoom-toc-entry")) {
      entry.classList.toggle("active", Boolean(currentId) && entry.dataset.tocTarget === currentId);
    }
  }
  let historyTocSpyFrame = 0;
  els.worklogHistory.addEventListener("scroll", () => {
    if (zoomedButton !== els.zoomHistory || historyTocSpyFrame) return;
    historyTocSpyFrame = window.requestAnimationFrame(() => {
      historyTocSpyFrame = 0;
      refreshHistoryTocActive();
    });
  }, { passive: true });
  els.historyZoomToc.addEventListener("click", (event) => {
    const entry = (event.target as HTMLElement).closest<HTMLButtonElement>(".history-zoom-toc-entry");
    const targetId = entry?.dataset.tocTarget;
    if (!targetId) return;
    // 点击瞬间先把高亮切到目标条目，丝滑滚动途中再由 scroll-spy 跟随途经/目标条目。
    for (const tocEntry of els.historyZoomToc.querySelectorAll<HTMLElement>(".history-zoom-toc-entry")) {
      tocEntry.classList.toggle("active", tocEntry.dataset.tocTarget === targetId);
    }
    const item = els.worklogHistory.querySelector<HTMLElement>(`.worklog-history-item[data-worklog-id="${CSS.escape(targetId)}"]`);
    item?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  refreshZoomButtons();
  for (const button of zoomSections.keys()) {
    button.addEventListener("click", () => setSectionZoom(zoomedButton === button ? null : button));
  }

  // TEST-V10-017：放大视图左右边界拖动调整文档列宽度（对称变化，始终居中）。
  function applyZoomDocWidth(width: number): number {
    const clamped = clampZoomDocWidth(width);
    document.documentElement.style.setProperty("--zoom-doc-width", `${clamped}px`);
    return clamped;
  }
  function bindZoomEdgeHandle(handle: HTMLElement): void {
    handle.addEventListener("pointerdown", (event) => {
      if (!zoomedButton) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      handle.classList.add("is-dragging");
      const apply = (clientX: number) => applyZoomDocWidth(zoomDocWidthFromPointer(clientX, window.innerWidth));
      apply(event.clientX);
      const move = (moveEvent: PointerEvent) => apply(moveEvent.clientX);
      const end = (endEvent: PointerEvent) => {
        handle.releasePointerCapture(endEvent.pointerId);
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.classList.remove("is-dragging");
        const width = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--zoom-doc-width"), 10);
        store.dispatch({ type: "set-zoom-doc-width", width });
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
    });
    handle.addEventListener("dblclick", () => {
      if (!zoomedButton) return;
      store.dispatch({ type: "set-zoom-doc-width", width: ZOOM_DOC_WIDTH_DEFAULT });
    });
    handle.addEventListener("keydown", (event) => {
      if (!zoomedButton) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const step = event.shiftKey ? 160 : 40;
      const delta = event.key === "ArrowLeft" ? step : -step;
      store.dispatch({ type: "set-zoom-doc-width", width: store.getState().preferences.zoomDocWidth + delta });
    });
  }
  bindZoomEdgeHandle(els.zoomEdgeLeft);
  bindZoomEdgeHandle(els.zoomEdgeRight);
  document.addEventListener("keydown", (event) => {
    // TEST-V08-029：Esc 分层退出——图片放大遮罩打开时只关遮罩，下一次 Esc 再关区块放大。
    // TEST-V10-011：本次 Esc 由这里消费（preventDefault），避免同一个按键继续关闭任务工作区。
    if (event.key === "Escape" && zoomedButton && !isLightboxOpen()) {
      event.preventDefault();
      setSectionZoom(null);
    }
  });

  // TEST-V08-024：修改工作记录日期。
  let moveDateRecordId: string | null = null;
  async function moveWorklogDate(record: WorkLog): Promise<void> {
    if (isWorkLogFixed(record, worklogRecords)) { dialogs.toast("固定记录不能修改日期，请先解固定。"); return; }
    moveDateRecordId = record.id;
    els.worklogDatePrompt.textContent = `将“${formatDate(record.workDate)}${record.conflictOrigin === "imported" ? " · 导入冲突副本" : ""}”的记录移动到：`;
    els.worklogNewDate.max = toISODate();
    els.worklogNewDate.value = record.workDate;
    els.worklogDateDialog.showModal();
    els.worklogNewDate.focus();
  }
  els.worklogDateForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = moveDateRecordId;
    const nextDate = els.worklogNewDate.value;
    if (!id || !nextDate || !/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || nextDate > toISODate()) {
      dialogs.toast("工作记录不能选择未来日期。");
      return;
    }
    try {
      // 若移动的是正在编辑的记录，先落盘再移动。
      if (id === activeWorkLogId && !(await saveWorklog())) return;
      const moved = await backend.changeWorkLogDate(id, nextDate);
      if (moved.id === activeWorkLogId) {
        activeWorkLogId = moved.id;
        activeWorkDate = moved.workDate;
        els.worklogDate.value = moved.workDate;
      }
      els.worklogDateDialog.close();
      await renderWorklogHistory();
      onActivityChanged?.();
      dialogs.toast(`记录已移动到 ${formatDate(moved.workDate)}。`);
    } catch (error) {
      dialogs.toast(error instanceof Error ? error.message : "修改记录日期失败。");
    }
  });

  els.worklogDate.addEventListener("change", () => { void changeWorkDate(els.worklogDate.value); });
  els.worklogProgress.addEventListener("input", () => scheduleSave());
  els.worklogRetry.addEventListener("click", () => { void saveWorklog(); });
  els.newWorklog.addEventListener("click", () => { void openOrCreateTodayWorklog(); });
  els.worklogTrashToggle.addEventListener("click", async () => {
    if (!(await saveWorklog())) return;
    showWorklogTrash = !showWorklogTrash;
    await renderWorklogHistory();
  });
  els.worklogToggleFixed.addEventListener("click", async () => {
    const blockedReason = worklogFixedBlockedReason();
    if (blockedReason) { dialogs.toast(blockedReason); return; }
    if (!activeTaskId) return;
    const nextFixed = els.worklogToggleFixed.getAttribute("aria-checked") !== "true";
    const taskId = activeTaskId;
    const request = worklogNavigationRequest;
    worklogFixedBusy = true;
    updateVersionControls();
    try {
      if (!(await saveWorklog()) || activeTaskId !== taskId || request !== worklogNavigationRequest || !activeWorkLogId) return;
      const recordId = activeWorkLogId;
      const isCurrent = (): boolean => activeTaskId === taskId && activeWorkLogId === recordId && request === worklogNavigationRequest;
      const records = await backend.listWorkLogs(taskId, true);
      if (!isCurrent()) return;
      const record = records.find((entry) => entry.id === recordId);
      const refreshedBlockedReason = worklogFixedBlockedReason(record, records, true);
      if (!record || refreshedBlockedReason) {
        dialogs.toast(refreshedBlockedReason ?? "记录已不可用，请重新选择。");
        await renderWorklogHistory();
        return;
      }
      const saved = await backend.setWorkLogFixed(record.id, nextFixed);
      if (!isCurrent()) return;
      replaceWorklogRenderer(createMarkdownRenderer(backend, saved.taskId, saved));
      await renderWorklogHistory();
    } catch (error) { dialogs.toast(attachmentErrorMessage(error, "切换固定状态失败。")); }
    finally {
      worklogFixedBusy = false;
      updateVersionControls();
    }
  });
  els.worklogCompare.addEventListener("click", async () => {
    if (!activeTaskId || !activeWorkLogId) return;
    try {
      const records = await backend.listWorkLogs(activeTaskId, true);
      await openWorkLogComparison(backend, records, activeWorkLogId, currentTask()?.title ?? "工作记录");
    } catch (error) { dialogs.toast(attachmentErrorMessage(error, "打开记录比较失败。")); }
  });

  // TEST-V08-027：导出 Markdown 文档为 PDF（浏览器原生打印，attachment 图片经渲染层解析为 blob URL 后正常显示）。
  function exportSubtitle(record: WorkLog): string {
    const parts = [formatDate(record.workDate)];
    if (record.progressPercent !== null) parts.push(`进度 ${record.progressPercent}%`);
    parts.push(`更新于 ${formatDateTime(record.updatedAt)}`);
    return parts.join(" · ");
  }
  async function exportWorklogAsPdf(record: WorkLog | null, flush = false): Promise<void> {
    const task = currentTask();
    if (!task || !backend.available) return;
    if (flush && !(await saveWorklog())) { dialogs.toast("每日记录保存失败，导出已取消。"); return; }
    const target = record ?? await backend.getWorkLog(task.id, activeWorkDate, activeWorkLogId ?? undefined);
    if (!target) { dialogs.toast("当前日期还没有工作记录。"); return; }
    const renderer = createMarkdownRenderer(backend, task.id, target);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      renderer.release();
    };
    try {
      const html = await renderer.render(target.contentMarkdown);
      exportHtmlAsPdf({ title: `${task.title} ${formatDate(target.workDate)} 工作记录`, subtitle: exportSubtitle(target), bodyHtml: html, onCleanup: release });
    } catch (error) {
      release();
      throw error;
    }
  }
  els.exportWorklogPdf.addEventListener("click", () => { void exportWorklogAsPdf(null, true); });

  els.undoWorklogDelete.addEventListener("click", async () => {
    const record = deletedWorklog;
    if (!record) return;
    const wasActive = deletedWorklogWasActive;
    if (!(await saveWorklog())) return;
    try {
      await backend.restoreWorkLog(record);
      hideWorklogUndo();
      if (wasActive && record.taskId === activeTaskId && record.workDate === activeWorkDate) await changeWorkDate(activeWorkDate, true, record.id);
      else await renderWorklogHistory();
      onActivityChanged?.();
      dialogs.toast("工作记录已恢复。");
    } catch (error) { dialogs.toast(attachmentErrorMessage(error, "恢复工作记录失败，当前内容已保留。")); }
  });
  els.worklogHistory.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-worklog-action]");
    const item = button?.closest<HTMLElement>(".worklog-history-item");
    if (!button || !item || !activeTaskId) return;
    try {
      const action = button.dataset.worklogAction;
      if (action === "open" && button.dataset.workDate) { await changeWorkDate(button.dataset.workDate, false, button.dataset.worklogId); return; }
      if (action !== "export-pdf" && !(await saveWorklog())) return;
      const record = (await backend.listWorkLogs(activeTaskId, true)).find((entry) => entry.id === item.dataset.worklogId);
      if (!record) return;
      if (action === "move-date") await moveWorklogDate(record);
      if (action === "export-pdf") await exportWorklogAsPdf(record);
      if (action === "delete") await deleteWorklog(record);
      if (action === "restore") {
        await backend.restoreWorkLog(record);
        showWorklogTrash = false;
        await changeWorkDate(record.workDate, true, record.id);
        onActivityChanged?.();
      }
      if (action === "purge" && await dialogs.confirm("彻底删除记录", "永久清除这条记录？此操作无法恢复，清除后其来源记录才会解除对子节点的引用。")) {
        await backend.purgeWorkLog(record.id);
        if (deletedWorklog?.id === record.id) hideWorklogUndo();
        if (activeWorkLogId === record.id) { activeWorkLogId = null; await changeWorkDate(toISODate(), true); }
        await renderWorklogHistory();
        onActivityChanged?.();
      }
    } catch (error) { dialogs.toast(attachmentErrorMessage(error, "记录操作失败。")); }
  });
  els.addAttachment.addEventListener("click", () => els.attachmentFile.click());
  // TEST-V09-012：上传文件夹（同一套入库流程，保留相对路径作为附件名）。
  els.uploadFolder.addEventListener("click", () => els.attachmentFolder.click());
  els.attachmentFolder.addEventListener("change", async () => {
    const files = Array.from(els.attachmentFolder.files ?? []);
    els.attachmentFolder.value = "";
    await uploadAttachments(files.map((file) => makePathFile(file, file.webkitRelativePath || file.name)));
  });
  els.importWorklog.addEventListener("click", () => els.worklogImportFile.click());
  // TEST-V08-019：文件选择器与拖拽共用同一套入库流程（20 MB 限制、逐项错误提示、刷新列表与空间）。
  // TEST-V10-020：上传目标是当前所在目录；文件夹上传按相对层级落成真实目录。
  async function uploadAttachments(files: File[]): Promise<number> {
    if (!activeTaskId || !files.length) return 0;
    const target = attachmentFolderPath;
    let uploaded = 0;
    const errors: string[] = [];
    for (const raw of files) {
      const upload = toUploadFile(raw, target);
      try {
        if (upload.file.size > MAX_ATTACHMENT_BYTES) throw new Error(`“${upload.name}”超过 20 MB。`);
        await backend.putAttachment(activeTaskId, upload.file);
        uploaded += 1;
      } catch (error) {
        errors.push(`“${upload.name}”：${uploadErrorHint(error)}`);
      }
    }
    invalidateAttachmentCache();
    await renderAttachments();
    if (uploaded) dialogs.toast(target ? `已上传 ${uploaded} 个附件到“${target}”。` : `已添加 ${uploaded} 个附件。`);
    for (const message of errors.slice(0, 3)) dialogs.toast(message);
    return uploaded;
  }
  // ── TEST-V10-020：附件文件树操作 ───────────────────────────────────────────────
  function requireEditableTask(): Task | null {
    const task = currentTask();
    if (!task || task.status !== "active" || !backend.available) return null;
    return task;
  }

  async function findAttachmentMeta(id: string): Promise<AttachmentMeta | null> {
    const task = currentTask();
    if (!task) return null;
    const cached = attachmentCache?.taskId === task.id ? attachmentCache.items.find((item) => item.id === id) : undefined;
    return cached ?? (await backend.listAttachments(task.id)).find((item) => item.id === id) ?? null;
  }

  function attachmentErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  // 弹窗内即时校验文件夹名：非法字符/保留名/层数/同级重名。
  function attachmentFolderNameProblem(folders: string[], parent: string, value: string): string | null {
    try {
      assertAttachmentFolderName(value);
      const target = joinAttachmentFolderPath(parent, value);
      if (folders.includes(target)) return `“${target}”已存在。`;
      return null;
    } catch (error) {
      return attachmentErrorMessage(error, "文件夹名称无效。");
    }
  }

  function enterAttachmentFolder(path: string): void {
    if (attachmentFolderPath === path) return;
    attachmentFolderPath = path;
    selectedAttachmentIds.clear();
    void renderAttachments();
  }

  async function createAttachmentFolderHere(): Promise<void> {
    const task = requireEditableTask();
    if (!task) return;
    const parent = attachmentFolderPath;
    const { folders } = await loadAttachmentLibrary(task.id);
    const prompt = await dialogs.promptText({
      title: parent ? `在“${parent}”中新建文件夹` : "新建附件文件夹",
      label: "文件夹名称",
      confirmText: "创建",
      validate: (value) => attachmentFolderNameProblem(folders, parent, value),
    });
    if (!prompt) return;
    const name = prompt.value;
    try {
      const created = await backend.createAttachmentFolder(task.id, joinAttachmentFolderPath(parent, name));
      invalidateAttachmentCache();
      await renderAttachments();
      dialogs.toast(`已创建文件夹“${created}”。`);
    } catch (error) {
      dialogs.toast(attachmentErrorMessage(error, "新建文件夹失败。"));
    }
  }

  async function renameAttachmentFolderAt(path: string): Promise<void> {
    const task = requireEditableTask();
    if (!task) return;
    const { folders } = await loadAttachmentLibrary(task.id);
    const parent = parentAttachmentFolderPath(path);
    const prompt = await dialogs.promptText({
      title: `重命名文件夹“${attachmentFolderName(path)}”`,
      label: "文件夹名称",
      value: attachmentFolderName(path),
      confirmText: "保存",
      validate: (value) => attachmentFolderNameProblem(folders.filter((folder) => folder !== path), parent, value),
    });
    if (!prompt) return;
    const name = prompt.value;
    try {
      const target = await backend.renameAttachmentFolder(task.id, path, name);
      attachmentFolderPath = replaceAttachmentFolderPrefix(attachmentFolderPath, path, target);
      invalidateAttachmentCache();
      await renderAttachments();
      dialogs.toast(`文件夹已改名为“${target}”。`);
    } catch (error) {
      dialogs.toast(attachmentErrorMessage(error, "重命名文件夹失败。"));
    }
  }

  async function deleteAttachmentFolderAt(path: string): Promise<void> {
    const task = requireEditableTask();
    if (!task) return;
    const { items, folders } = await loadAttachmentLibrary(task.id);
    const name = attachmentFolderName(path);
    const fileCount = items.filter((meta) => isAttachmentFolderAncestor(path, meta.folder)).length;
    const childCount = attachmentFolderChildren(folders, path).length;
    const detail = fileCount || childCount
      ? `“${name}”里有 ${fileCount} 个附件${childCount ? `、${childCount} 个子文件夹` : ""}，删除后无法通过任务撤销恢复。`
      : `“${name}”是空文件夹。`;
    if (!(await dialogs.confirm("删除附件文件夹", `${detail}继续删除吗？`))) return;
    try {
      const deleted = await backend.deleteAttachmentFolder(task.id, path);
      if (isAttachmentFolderAncestor(path, attachmentFolderPath)) attachmentFolderPath = parentAttachmentFolderPath(path);
      invalidateAttachmentCache();
      await renderAttachments();
      dialogs.toast(deleted.length ? `已删除 ${deleted.length} 个附件。` : "已删除空文件夹。");
    } catch (error) {
      dialogs.toast(attachmentErrorMessage(error, "删除文件夹失败。"));
    }
  }

  // TEST-V10-021：重命名附件后同步 Markdown 链接文字（id 不变，引用不断）。
  // 扫描范围限定该任务的长期描述（TEST-V10-033 起界面不再展示，但数据仍要同步）+ 全部工作记录；围栏代码块内不动。
  async function countAttachmentReferencesInTask(taskId: string, attachmentId: string): Promise<number> {
    const task = currentTask();
    let total = task && task.id === taskId ? countAttachmentReferences(task.descriptionMarkdown, attachmentId) : 0;
    const records = await backend.listWorkLogs(taskId, true);
    for (const record of records.filter((entry) => !entry.deletedAt && !isWorkLogFixed(entry, records))) {
      total += countAttachmentReferences(record.contentMarkdown, attachmentId);
    }
    return total;
  }

  async function syncAttachmentReferences(taskId: string, attachmentId: string, nextLabel: string): Promise<{ synced: number; failed: number; error: string }> {
    let synced = 0;
    let failed = 0;
    let error = "";
    const task = currentTask();
    if (task && task.id === taskId) {
      const result = replaceAttachmentReferenceText(task.descriptionMarkdown, attachmentId, nextLabel);
      if (result.replaced) {
        try {
          await backend.saveDescription(taskId, result.text);
          store.dispatch({ type: "set-task-description", id: taskId, descriptionMarkdown: result.text });
          synced += result.replaced;
        } catch (failure) {
          failed += result.replaced;
          error ||= attachmentErrorMessage(failure, "长期描述写入失败。");
        }
      }
    }
    const records = await backend.listWorkLogs(taskId, true);
    for (const record of records.filter((entry) => !entry.deletedAt && !isWorkLogFixed(entry, records))) {
      const result = replaceAttachmentReferenceText(record.contentMarkdown, attachmentId, nextLabel);
      if (!result.replaced) continue;
      try {
        await backend.saveWorkLog({
          id: record.id,
          taskId: record.taskId,
          workDate: record.workDate,
          contentMarkdown: result.text,
          progressPercent: record.progressPercent,
          conflictOrigin: record.conflictOrigin,
        });
        synced += result.replaced;
      } catch (failure) {
        failed += result.replaced;
        error ||= attachmentErrorMessage(failure, "工作记录写入失败。");
      }
    }
    return { synced, failed, error };
  }

  async function renameAttachmentWithDialog(meta: AttachmentMeta): Promise<void> {
    const task = requireEditableTask();
    if (!task) return;
    const references = await countAttachmentReferencesInTask(task.id, meta.id);
    const result = await dialogs.promptText({
      title: "重命名附件",
      label: "文件名",
      value: meta.name,
      confirmText: "保存",
      validate: (value) => (value ? null : "文件名不能为空。"),
      ...(references
        ? {
            toggle: {
              label: `同时更新 Markdown 引用（${references} 处）`,
              checked: true,
              describe: (value: string) => (value && value !== meta.name
                ? `引用文字将改为“${value}”；附件标识不变，代码块内的示例不受影响。`
                : "只有改名后才会同步引用文字。"),
            },
          }
        : {}),
    });
    if (!result) return;
    const nextName = result.value;
    if (!nextName || nextName === meta.name) return;
    // 顺序要求：先 flush 编辑器（否则 700ms 自动保存会用旧文字覆盖同步结果）→ 改文件名 → 回写引用 → 重载编辑器缓冲。
    const flushed = await saveWorklog();
    if (!flushed) {
      dialogs.toast("编辑器内容尚未保存成功，已取消重命名。");
      return;
    }
    try {
      await backend.renameAttachment(meta.id, nextName);
    } catch (error) {
      dialogs.toast(attachmentErrorMessage(error, "附件重命名失败。"));
      return;
    }
    let synced = 0;
    let failed = 0;
    if (result.toggle) {
      const outcome = await syncAttachmentReferences(task.id, meta.id, nextName);
      synced = outcome.synced;
      failed = outcome.failed;
      if (failed && await dialogs.confirm("引用未同步", `文件名已改，但 ${failed} 处引用未同步（${outcome.error}）。现在重试同步吗？`)) {
        const retry = await syncAttachmentReferences(task.id, meta.id, nextName);
        synced += retry.synced;
        failed = retry.failed;
      }
    }
    invalidateAttachmentCache();
    await destroyEditors();
    await renderAttachments();
    if (activeTab === "worklog") await mountEditors();
    if (failed) dialogs.toast(`文件名已改，仍有 ${failed} 处引用未同步，请重新保存编辑器内容后再试。`);
    else if (synced) dialogs.toast(`已重命名为“${nextName}”，并同步 ${synced} 处引用。`);
    else dialogs.toast(`已重命名为“${nextName}”。`);
  }

  // 拖拽与「移动到…」共用的落点逻辑：文件只改位置，目录整棵搬到目标上级。
  async function moveAttachmentEntry(payload: { id?: string; path?: string; name: string; from: string }, targetFolder: string): Promise<void> {
    const task = requireEditableTask();
    if (!task || targetFolder === payload.from) return;
    const label = targetFolder ? `“${targetFolder}”` : "根目录";
    try {
      if (payload.id) await backend.moveAttachment(payload.id, targetFolder);
      else if (payload.path) {
        const moved = await backend.moveAttachmentFolder(task.id, payload.path, targetFolder);
        attachmentFolderPath = replaceAttachmentFolderPrefix(attachmentFolderPath, payload.path, moved);
      }
      invalidateAttachmentCache();
      await renderAttachments();
      dialogs.toast(`已把“${payload.name}”移动到${label}。`);
    } catch (error) {
      dialogs.toast(attachmentErrorMessage(error, `移动“${payload.name}”失败。`));
    }
  }

  async function moveAttachmentWithDialog(meta: AttachmentMeta): Promise<void> {
    const task = requireEditableTask();
    if (!task) return;
    const { folders } = await loadAttachmentLibrary(task.id);
    const target = await dialogs.chooseOption({
      title: `移动“${meta.name}”`,
      label: "目标文件夹",
      value: meta.folder ?? "",
      options: [{ value: "", label: "根目录" }, ...folders.map((folder) => ({ value: folder, label: folder }))],
    });
    if (target === null) return;
    await moveAttachmentEntry({ id: meta.id, name: meta.name, from: meta.folder ?? "" }, target);
  }

  async function moveAttachmentFolderWithDialog(path: string): Promise<void> {
    const task = requireEditableTask();
    if (!task) return;
    const { folders } = await loadAttachmentLibrary(task.id);
    const name = attachmentFolderName(path);
    const target = await dialogs.chooseOption({
      title: `移动文件夹“${name}”`,
      label: "目标上级",
      value: parentAttachmentFolderPath(path),
      options: [{ value: "", label: "根目录" }, ...attachmentMoveDestinations(folders, path).map((folder) => ({ value: folder, label: folder }))],
    });
    if (target === null) return;
    await moveAttachmentEntry({ path, name, from: parentAttachmentFolderPath(path) }, target);
  }

  // TEST-V10-020：附件文件树拖拽（整行可拖，行内控件除外；落点是目录行与面包屑）。
  let attachmentDragCleanup = () => {};

  function attachmentDragGuard(element: HTMLElement): void {
    if (element.dataset.attachmentDragGuard) return;
    element.dataset.attachmentDragGuard = "true";
    element.addEventListener(
      "pointerdown",
      (event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, select, input, textarea, a, summary, label")) event.stopPropagation();
      },
      { capture: true },
    );
  }

  function canDropAttachmentInto(source: Record<string | symbol, unknown>, target: string): boolean {
    if (source.kind === "attachment") return String(source.folder ?? "") !== target;
    if (source.kind === "attachment-folder") {
      const from = String(source.folderPath ?? "");
      return from !== target && !isAttachmentFolderAncestor(from, target);
    }
    return false;
  }

  function wireAttachmentDragAndDrop(): void {
    attachmentDragCleanup();
    const cleanups: Array<() => void> = [];
    const registerSource = (row: HTMLElement, data: Record<string, unknown>): void => {
      attachmentDragGuard(row);
      cleanups.push(draggable({
        element: row,
        dragHandle: row,
        getInitialData: () => ({ ...data }),
        onDragStart: () => row.classList.add("is-dragging"),
        onDrop: () => row.classList.remove("is-dragging"),
      }));
    };
    for (const row of els.attachmentList.querySelectorAll<HTMLElement>("[data-attachment-id]")) {
      registerSource(row, { kind: "attachment", attachmentId: row.dataset.attachmentId ?? "", folder: row.dataset.attachmentFolderPath ?? "" });
    }
    for (const row of els.attachmentList.querySelectorAll<HTMLElement>("[data-attachment-drag-folder]")) {
      registerSource(row, { kind: "attachment-folder", folderPath: row.dataset.attachmentDragFolder ?? "" });
    }
    const registerTarget = (element: HTMLElement, target: string): void => {
      cleanups.push(dropTargetForElements({
        element,
        canDrop: ({ source }) => canDropAttachmentInto(source.data, target),
        getData: () => ({ kind: "attachment-folder-target", folderPath: target }),
        onDragEnter: () => element.classList.add("drop-target"),
        onDragLeave: () => element.classList.remove("drop-target"),
        onDrop: () => element.classList.remove("drop-target"),
      }));
    };
    for (const row of els.attachmentList.querySelectorAll<HTMLElement>("[data-attachment-folder]")) {
      registerTarget(row, row.dataset.attachmentFolder ?? "");
    }
    for (const button of els.attachmentBreadcrumb.querySelectorAll<HTMLElement>("[data-attachment-path]")) {
      registerTarget(button, button.dataset.attachmentPath ?? "");
    }
    cleanups.push(monitorForElements({
      canMonitor: ({ source }) => source.data.kind === "attachment" || source.data.kind === "attachment-folder",
      onDrop: ({ source, location }) => {
        const target = location.current.dropTargets[0]?.data;
        if (!target || target.kind !== "attachment-folder-target") return;
        const targetFolder = String(target.folderPath ?? "");
        if (source.data.kind === "attachment") {
          const id = String(source.data.attachmentId ?? "");
          const meta = attachmentCache?.items.find((item) => item.id === id);
          void moveAttachmentEntry({ id, name: meta?.name ?? "附件", from: String(source.data.folder ?? "") }, targetFolder);
          return;
        }
        const path = String(source.data.folderPath ?? "");
        void moveAttachmentEntry({ path, name: attachmentFolderName(path), from: parentAttachmentFolderPath(path) }, targetFolder);
      },
    }));
    attachmentDragCleanup = combine(...cleanups);
  }

  // TEST-V09-012：拖拽支持文件夹——递归收集目录内全部文件，并以相对路径作为附件名。
  async function collectDroppedFiles(event: DragEvent): Promise<File[]> {
    const dt = event.dataTransfer;
    if (!dt) return [];
    const items = dt.items ? Array.from(dt.items) : [];
    if (items.length) {
      const out: File[] = [];
      for (const item of items) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.() ?? null;
        // TEST-V09-013：目录一律递归收集（避免把 getAsFile 返回的、以文件夹命名的不可读伪文件当文件入库），非目录才用 getAsFile。
        if (entry?.isDirectory) out.push(...await filesFromEntry(entry));
        else if (file) out.push(file);
        else if (entry) out.push(...await filesFromEntry(entry));
      }
      if (out.length) return out;
    }
    return Array.from(dt.files ?? []);
  }
  async function filesFromEntry(entry: FileSystemEntry): Promise<File[]> {
    const out: File[] = [];
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      out.push(makePathFile(file, entry.fullPath.replace(/^\//, "")));
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      let batch = await readAllDirectoryEntries(reader);
      while (batch.length) {
        for (const child of batch) out.push(...await filesFromEntry(child));
        batch = await readAllDirectoryEntries(reader);
      }
    }
    return out;
  }
  function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
    return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  }
  function makePathFile(file: File, relativePath: string): File {
    return new File([file], relativePath || file.name, { type: file.type, lastModified: file.lastModified });
  }
  function wireAttachmentDropZone(): void {
    const panel = els.attachmentsPanel;
    let dragDepth = 0;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    panel.addEventListener("dragenter", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      panel.classList.add("drag-over");
    });
    panel.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    panel.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) panel.classList.remove("drag-over");
    });
    panel.addEventListener("drop", async (event) => {
      event.preventDefault();
      dragDepth = 0;
      panel.classList.remove("drag-over");
      if (!activeTaskId) return;
      await uploadAttachments(await collectDroppedFiles(event));
    });
  }
  wireAttachmentDropZone();
  // TEST-V08-021：文件拖到应用窗口任意位置都不再由浏览器直接打开（如 PDF 直接导航）。
  // 选中任务时落点不在附件面板/编辑器内的文件统一入库为附件；未选中时给出提示。
  function wireGlobalFileDropGuard(): void {
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    window.addEventListener("dragover", (event) => {
      if (!(event instanceof DragEvent) || !hasFiles(event)) return;
      event.preventDefault();
      if (!event.dataTransfer) return;
      const target = event.target as HTMLElement | null;
      const handledElsewhere = Boolean(target?.closest?.("#attachmentsPanel") || target?.closest?.(".markdown-editor"));
      event.dataTransfer.dropEffect = handledElsewhere || activeTaskId ? "copy" : "none";
    });
    window.addEventListener("drop", async (event) => {
      if (!(event instanceof DragEvent) || !hasFiles(event)) return;
      event.preventDefault();
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("#attachmentsPanel") || target?.closest?.(".markdown-editor")) return; // 面板与编辑器自行处理
      if (!activeTaskId) {
        dialogs.toast("先选中一个任务，再把文件拖进来上传为附件。");
        return;
      }
      const files = await collectDroppedFiles(event);
      void uploadAttachments(files);
    });
  }
  wireGlobalFileDropGuard();
  // TEST-V08-020：纯 Web 应用无法直接呼出系统资源管理器，这里由本地目录后端用系统文件选择器
  // 定位到任务目录，让用户可以直接查看该任务的本地文件。
  // TEST-V09-008：打开当前任务所在目录（不可预览附件主操作也复用此能力）。
  async function revealTaskDirectory(): Promise<void> {
    if (!activeTaskId) { dialogs.toast("请先选择任务。"); return; }
    const reveal = backend.revealTaskDirectory;
    if (!reveal) { dialogs.toast("当前存储后端不支持打开系统文件夹。"); return; }
    try {
      const opened = await reveal.call(backend, activeTaskId);
      if (!opened) dialogs.toast("无法访问任务文件夹，请先确认工作区目录权限。");
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        dialogs.toast(`打开任务文件夹失败：${error instanceof Error ? error.message : "未知错误"}`);
      }
    }
  }
  els.openTaskFolder.addEventListener("click", () => { void revealTaskDirectory(); });
  // TEST-V09-008：md 文档中不可预览附件(office/binary)的链接点击→「打开任务文件夹」；可预览类维持浏览器打开。
  document.addEventListener("click", async (event) => {
    const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[data-attachment-id]");
    if (!anchor) return;
    const id = anchor.dataset.attachmentId ?? "";
    if (!id) return;
    const task = currentTask();
    if (!task) return;
    const meta = (await backend.listAttachments(task.id)).find((item) => item.id === id);
    if (!meta || (meta.kind !== "office" && meta.kind !== "binary")) return;
    event.preventDefault();
    await revealTaskDirectory();
  });
  els.attachmentFile.addEventListener("change", async () => {
    const files = Array.from(els.attachmentFile.files ?? []); els.attachmentFile.value = "";
    await uploadAttachments(files);
  });
  els.worklogImportFile.addEventListener("change", async () => {
    const file = els.worklogImportFile.files?.[0]; els.worklogImportFile.value = ""; if (file) await importIntoWorklog(file);
  });
  els.attachmentList.addEventListener("click", async (event) => {
    const selectBox = (event.target as HTMLElement).closest<HTMLInputElement>("input[data-select-attachment]");
    if (selectBox) {
      const id = selectBox.dataset.selectAttachment ?? "";
      if (selectBox.checked) selectedAttachmentIds.add(id);
      else selectedAttachmentIds.delete(id);
      updateDeleteSelectedButton();
      return;
    }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-attachment-action]");
    if (!button) return;
    const action = button.dataset.attachmentAction;
    const folderRow = button.closest<HTMLElement>("[data-attachment-folder]");
    if (folderRow && ["enter-folder", "rename-folder", "delete-folder", "move-folder"].includes(action ?? "")) {
      const folderPath = folderRow.dataset.attachmentFolder ?? "";
      if (action === "enter-folder") enterAttachmentFolder(folderPath);
      if (action === "rename-folder") await renameAttachmentFolderAt(folderPath);
      if (action === "delete-folder") await deleteAttachmentFolderAt(folderPath);
      if (action === "move-folder") await moveAttachmentFolderWithDialog(folderPath);
      return;
    }
    const id = button.closest<HTMLElement>("[data-attachment-id]")?.dataset.attachmentId;
    if (!id) return;
    if (action === "preview") await previewAttachment(id);
    if (action === "edit") await editTextAttachment(id);
    if (action === "open") await openAttachment(id);
    if (action === "open-folder") await revealTaskDirectory();
    if (action === "download") await downloadAttachment(id);
    if (action === "insert-image") await insertImage(id);
    if (action === "rename") {
      const meta = await findAttachmentMeta(id);
      if (meta) await renameAttachmentWithDialog(meta);
    }
    if (action === "move") {
      const meta = await findAttachmentMeta(id);
      if (meta) await moveAttachmentWithDialog(meta);
    }
    if (action === "delete" && await dialogs.confirm("删除附件", "删除后无法通过任务撤销恢复，继续吗？")) { await backend.deleteAttachment(id); invalidateAttachmentCache(); await renderAttachments(); }
  });
  els.attachmentPreview.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("[data-attachment-action='close-preview']")) clearAttachmentPreview();
  });
  els.attachmentBreadcrumb.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-attachment-path]");
    if (button) enterAttachmentFolder(button.dataset.attachmentPath ?? "");
  });
  els.attachmentUp.addEventListener("click", () => enterAttachmentFolder(parentAttachmentFolderPath(attachmentFolderPath)));
  els.newAttachmentFolder.addEventListener("click", () => { void createAttachmentFolderHere(); });
  els.deleteSelectedAttachments.addEventListener("click", async () => {
    const ids = [...selectedAttachmentIds];
    if (!ids.length) return;
    if (!(await dialogs.confirm("删除附件", `确认删除选中的 ${ids.length} 个附件吗？删除后无法通过任务撤销恢复。`))) return;
    for (const id of ids) {
      await backend.deleteAttachment(id);
      invalidateAttachmentCache();
    }
    selectedAttachmentIds.clear();
    updateDeleteSelectedButton();
    await renderAttachments();
    dialogs.toast(`已删除 ${ids.length} 个附件。`);
  });

  const controller: WorkspaceController = {
    async activateTask(taskId, tab) {
      const request = ++taskActivationRequest;
      if (activeTaskId === taskId) {
        const changedTab = activeTab !== tab;
        if (taskId && !taskViews.has(taskId)) taskViews.set(taskId, { workDate: activeWorkDate, recordId: activeWorkLogId, worklogSelectionInitialized, showTrash: showWorklogTrash });
        activeTab = tab;
        if (changedTab && tab === "overview") restoreScroll(overviewFields, taskId ? taskViews.get(taskId)?.overview : undefined);
        if (changedTab && tab === "worklog" && worklogEditor) restoreWorklogView();
        if (tab === "worklog") await mountEditors();
        if (tab === "attachments") await renderAttachments();
        return;
      }
      await destroyEditors();
      if (request !== taskActivationRequest) return;
      hideWorklogUndo();
      activeTaskId = taskId;
      activeTab = tab;
      const view = taskId ? taskViews.get(taskId) : undefined;
      activeWorkDate = view?.workDate ?? toISODate();
      activeWorkLogId = view?.recordId ?? null;
      worklogSelectionInitialized = view?.worklogSelectionInitialized ?? false;
      activeWorkLogConflictOrigin = undefined;
      worklogRecords = [];
      showWorklogTrash = view?.showTrash ?? false;
      if (taskId && !view) taskViews.set(taskId, { workDate: activeWorkDate, recordId: activeWorkLogId, worklogSelectionInitialized, showTrash: showWorklogTrash });
      els.worklogDate.value = activeWorkDate;
      worklogHistoryTaskId = null;
      els.worklogHistory.replaceChildren();
      clearAttachmentPreview();
      attachmentListView = null;
      els.attachmentList.replaceChildren();
      // Restore this task's own folder; missing folders fall back during rendering.
      attachmentFolderPath = view?.attachments?.folder ?? "";
      selectedAttachmentIds.clear();
      if (taskId && tab === "overview") restoreScroll(overviewFields, view?.overview);
      if (taskId && tab === "worklog") await mountEditors();
      if (taskId && tab === "attachments") await renderAttachments();
    },
    rememberView: rememberTaskView,
    forgetTaskView(taskId) { taskViews.delete(taskId); },
    clearTaskViews() {
      taskViews.clear();
      // Imports and rollbacks replace the attachment contents as well as task views.
      invalidateAttachmentCache();
      attachmentRenderGeneration += 1;
      attachmentListView = null;
    },
    exportTaskViews() {
      rememberTaskView();
      return structuredClone([...taskViews.entries()]);
    },
    restoreTaskViews(views) {
      const taskIds = new Set(store.getState().tasks.map((task) => task.id));
      taskViews.clear();
      for (const [taskId, view] of views) {
        if (taskIds.has(taskId)) taskViews.set(taskId, structuredClone(view));
      }
    },
    async setTab(tab) {
      activeTab = tab;
      if (tab === "worklog") await mountEditors();
      if (tab === "attachments") await renderAttachments();
    },
    openWorklogDate: (workDate, recordId) => changeWorkDate(workDate, false, recordId),
    async beforeTaskChange() {
      const taskId = activeTaskId;
      const saved = await saveWorklog();
      // Saving a fixed historical record can create a child record with a new
      // date and ID; remember that resolved view only after the save succeeds.
      if (saved && activeTaskId === taskId) rememberTaskView();
      return saved;
    },
    hasUnsavedChanges() {
      return worklogDirty || Boolean(worklogSaveLoop) || Boolean(worklogEditor?.isComposing());
    },
    exitSectionZoom: () => setSectionZoom(null),
    syncTaskState() {
      const readOnly = currentTask()?.status !== "active" || !backend.available;
      worklogEditor?.setReadonly(readOnly);
      els.newWorklog.disabled = readOnly;
      updateVersionControls();
    },
    refreshAttachments: renderAttachments,
  };
  return controller;
}

function appendMarkdown(current: string, addition: string): string {
  return [current.trimEnd(), addition.trim()].filter(Boolean).join("\n\n");
}

function normalizeMarkdown(value: string): string {
  return value.replace(/\r\n?/g, "\n").trimEnd();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function formatDate(date: string): string {
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "short", day: "numeric", weekday: "short" }).format(new Date(`${date}T00:00:00`));
}

// TEST-V10-034：记录列表列很窄（约 168px），列表里用紧凑日期，完整日期放 title/aria-label。
function formatListDate(date: string): string {
  const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(new Date(`${date}T00:00:00`));
  return `${date.slice(5, 7)}/${date.slice(8, 10)} ${weekday}`;
}

function formatDateTime(timestamp: number): string {
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(timestamp));
}
