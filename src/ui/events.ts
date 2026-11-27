import {
  addDays,
  coercePriority,
  getFolderAncestorIds,
  getFolderDescendantIds,
  getFolderDepth,
  getSelectedFolderIds,
  isBoardGroupExpanded,
  isOverdue,
  normalizeMultilineKeep,
  normalizeText,
  selectVisibleTasks,
  toISODate,
  toggleFolderScope,
} from "../domain.js";
import { createBackupArchive, parseBackupPackage } from "../backup.js";
import { analyzeMerge, applyMergePlan, type MergeDecision, type MergePlan, type MergePlanItem } from "../merge.js";
import type { AppStore } from "../store.js";
import type { DefaultTaskDueDate, InterfaceStyle, Priority, Task, TaskDraft, TaskFilter, ThemeMode, WorkspaceTab } from "../types.js";
import type { WorkspaceBackend } from "../workspace-backend.js";
import type { ImportRecoveryPoint, WorkspaceSnapshot } from "../workspace-backend.js";
import type { Dialogs } from "./dialogs.js";
import { consumeSuppressedFolderClick, consumeSuppressedTaskClick } from "./drag-drop.js";
import { icon } from "./icons.js";
import { isLightboxOpen } from "./lightbox.js";
import { fillFolderSelect, type InlineCreateState, type ViewState } from "./renderer.js";
import type { Elements } from "./selectors.js";
import { renderShortcutHelp, withShortcut } from "./shortcuts.js";
import type { WorkspaceController } from "./workspace.js";
import { FOLDER_OVERLAY_MAX_VIEWPORT, SIDEBAR_WIDTH_DEFAULT, WORKSPACE_WIDTH_DEFAULT, clampSidebarWidth, clampWorkspaceWidth, folderPanelReservation } from "../workspace-size.js";
import { loadWorkspaceView, saveWorkspaceView, type WorkspaceViewState } from "../workspace-view-storage.js";

export interface EventBindings {
  getViewState(): ViewState;
  flushWorkspace(): Promise<boolean>;
  restoreWorkspaceView(): Promise<void>;
  scheduleWorkspaceViewSave(): void;
  persistWorkspaceView(): void;
  openTask(taskId: string, tab?: WorkspaceTab, workDate?: string, recordId?: string): Promise<void>;
  reconcileSelection(): void;
  reconcileResolutionTimers(): void;
}

export function bindEvents(
  els: Elements,
  store: AppStore,
  dialogs: Dialogs,
  workspace: WorkspaceController,
  backend: WorkspaceBackend,
  persistState: () => Promise<boolean>,
  requestRender: () => void,
  onActivityChanged?: () => void,
  workspaceId?: string,
): EventBindings {
  let selectedTaskId: string | null = null;
  let taskSelectionRequest = 0;
  let detailPanelOpen = false;
  let detailDirty = false;
  let overviewEditVersion = 0;
  let overviewComposing = false;
  let overviewSaveState: "saved" | "dirty" | "saving" | "error" = "saved";
  let overviewSaveLoop: Promise<boolean> | null = null;
  let quickFilter: "all" | "today" | "unscheduled" = "all";
  let tagFilter = "";
  let workspaceTab: WorkspaceTab = "overview";
  let openTaskIds: string[] = [];
  const taskPages = new Map<string, WorkspaceTab>();
  let inlineCreate: InlineCreateState | null = null;
  let flashTaskId: string | null = null;
  let moveTaskId: string | null = null;
  let rescheduleTaskId: string | null = null;
  let flashTimer = 0;
  let overviewTimer = 0;
  let rollbackSnapshot: WorkspaceSnapshot | null = null;
  let latestImportReport: Record<string, unknown> | null = null;
  let resetOperation: Promise<void> = Promise.resolve();
  let importGuardActive = false;
  let historyOperationActive = false;
  const resolutionTimers = new Map<string, number>();
  let workspaceViewReady = false;
  let workspaceViewTimer = 0;
  let lastSavedWorkspaceView = "";

  function persistWorkspaceView(): void {
    window.clearTimeout(workspaceViewTimer);
    const currentWorkspaceId = backend.workspaceId ?? workspaceId;
    if (!workspaceViewReady || !currentWorkspaceId || !backend.available || importGuardActive) return;
    const pages = new Map(taskPages);
    if (selectedTaskId) pages.set(selectedTaskId, workspaceTab);
    const state: WorkspaceViewState = {
      version: 1,
      openTaskIds: [...openTaskIds],
      selectedTaskId: detailPanelOpen ? selectedTaskId : null,
      workspaceTab,
      taskPages: [...pages],
      taskViews: workspace.exportTaskViews(),
      query: els.searchInput.value,
      quickFilter,
      tagFilter,
      board: { top: els.taskList.scrollTop, left: els.taskList.scrollLeft },
      taskTabScroll: { top: els.openTaskTabs.scrollTop, left: els.openTaskTabs.scrollLeft },
    };
    const serialized = JSON.stringify([currentWorkspaceId, state]);
    if (serialized !== lastSavedWorkspaceView && saveWorkspaceView(currentWorkspaceId, state)) lastSavedWorkspaceView = serialized;
  }

  function scheduleWorkspaceViewSave(): void {
    if (!workspaceViewReady) return;
    window.clearTimeout(workspaceViewTimer);
    workspaceViewTimer = window.setTimeout(persistWorkspaceView, 150);
  }

  async function restoreWorkspaceView(): Promise<void> {
    if (workspaceViewReady) return;
    const currentWorkspaceId = backend.workspaceId ?? workspaceId;
    const saved = currentWorkspaceId && backend.available ? loadWorkspaceView(currentWorkspaceId) : null;
    const previousTransition = els.appShell.style.transition;
    try {
      if (!saved) return;
      // Restore into the final panel width. An opening grid transition changes
      // text wrapping after the editor has already restored its scroll offsets.
      els.appShell.style.transition = "none";
      const taskIds = new Set(store.getState().tasks.map((task) => task.id));
      openTaskIds = saved.openTaskIds.filter((id) => taskIds.has(id));
      for (const [id, tab] of saved.taskPages) if (openTaskIds.includes(id)) taskPages.set(id, tab);
      workspace.restoreTaskViews(saved.taskViews);
      els.searchInput.value = saved.query;
      quickFilter = saved.quickFilter;
      tagFilter = saved.tagFilter;
      const selected = saved.selectedTaskId === null ? null
        : openTaskIds.includes(saved.selectedTaskId) ? saved.selectedTaskId : openTaskIds[0] ?? null;
      const tab = selected ? taskPages.get(selected) ?? saved.workspaceTab : saved.workspaceTab;
      const request = ++taskSelectionRequest;
      await activateSelection(selected, tab);
      if (request !== taskSelectionRequest) return;
      // Render the saved filters and allow the tab strip's own layout to finish.
      await new Promise<void>((resolve) => {
        let complete = false;
        const finish = (): void => {
          if (complete) return;
          complete = true;
          window.clearTimeout(timer);
          if (request === taskSelectionRequest) {
            els.taskList.scrollTop = saved.board.top;
            els.taskList.scrollLeft = saved.board.left;
            els.openTaskTabs.scrollTop = saved.taskTabScroll.top;
            els.openTaskTabs.scrollLeft = saved.taskTabScroll.left;
          }
          resolve();
        };
        // Background tabs can suspend animation frames; they must still open.
        const timer = window.setTimeout(finish, 150);
        requestAnimationFrame(() => requestAnimationFrame(finish));
      });
    } catch {
      // A stale reading position must never stop the workspace itself opening.
      requestRender();
      dialogs.toast("上次的阅读位置暂时无法恢复，可以重新选择任务或记录。");
    } finally {
      // Commit the restored layout before enabling later opening animations.
      if (saved) void els.appShell.offsetWidth;
      els.appShell.style.transition = previousTransition;
      workspaceViewReady = true;
      persistWorkspaceView();
    }
  }

  // Capture view changes separately from content saves. Closing a browser must
  // finish the small synchronous position write without waiting for disk I/O.
  document.addEventListener("scroll", scheduleWorkspaceViewSave, { capture: true, passive: true });
  for (const name of ["click", "input", "change", "keydown"] as const) document.addEventListener(name, scheduleWorkspaceViewSave, true);
  window.addEventListener("pagehide", persistWorkspaceView);

  function requireWritable(): boolean {
    if (backend.available) return true;
    dialogs.toast(backend.errorMessage || "请先选择本地工作区目录。");
    return false;
  }

  function readDetailDraft(task: Task): TaskDraft {
    return {
      title: normalizeText(els.detailTitle.value), notes: normalizeMultilineKeep(els.detailNotes.value), priority: els.detailPrioritySwitch.dataset.priority === "high" ? "high" : "low",
      dueDate: els.detailDueDate.value, tag: normalizeText(els.detailTag.value), status: task.status, folderId: els.detailFolder.value || null,
    };
  }

  function setOverviewSaveState(state: typeof overviewSaveState): void {
    overviewSaveState = state;
    els.overviewSaveStatus.className = `save-status ${state}`;
    els.overviewSaveStatus.textContent = ({ saved: "已保存到本地", dirty: "未保存", saving: "保存中…", error: "保存失败，请重试" })[state];
  }

  function markOverviewDirty(): void {
    detailDirty = true;
    overviewEditVersion += 1;
    setOverviewSaveState("dirty");
    window.clearTimeout(overviewTimer);
    overviewTimer = window.setTimeout(() => { void saveOverview(); }, 700);
  }

  document.addEventListener("workspace-save-state", () => {
    if (detailDirty) return;
    const state = document.documentElement.dataset.workspaceSaveState;
    if (state === "saved" || state === "saving" || state === "error") setOverviewSaveState(state);
  });

  function saveOverview(): Promise<boolean> {
    window.clearTimeout(overviewTimer);
    if (overviewSaveLoop) return overviewSaveLoop;
    if (!detailDirty) return Promise.resolve(true);
    overviewSaveLoop = drainOverviewSaves().finally(() => { overviewSaveLoop = null; });
    return overviewSaveLoop;
  }

  async function drainOverviewSaves(): Promise<boolean> {
    while (detailDirty) {
      const task = store.getState().tasks.find((item) => item.id === selectedTaskId);
      if (!task) return false;
      // IME candidates are not a finished draft. Keep the editor open until composition ends.
      if (overviewComposing) return false;
      const draft = readDetailDraft(task);
      if (!draft.title) { els.detailTitle.focus(); setOverviewSaveState("dirty"); return false; }
      const version = overviewEditVersion;
      setOverviewSaveState("saving");
      store.dispatch({ type: "update-task", id: task.id, draft, rescheduleReason: els.detailRescheduleReason.value });
      if (!(await persistState())) {
        setOverviewSaveState("error");
        return false;
      }
      if (selectedTaskId === task.id && overviewEditVersion === version) {
        detailDirty = false;
        setOverviewSaveState("saved");
      }
      // A newer draft may have arrived during disk I/O. Save it before claiming success.
    }
    requestRender();
    return true;
  }

  async function flushWorkspace(): Promise<boolean> {
    while (true) {
      if (!(await saveOverview()) || !(await workspace.beforeTaskChange()) || !(await persistState())) return false;
      // Disk writes can take long enough for another edit to arrive. Drain it
      // before switching away, even if it arrived during the final index write.
      if (overviewComposing) return false;
      if (!detailDirty && !workspace.hasUnsavedChanges()) return true;
    }
  }

  async function runHistoryOperation(operation: "undo" | "redo"): Promise<void> {
    if (historyOperationActive || !requireWritable()) return;
    historyOperationActive = true;
    els.undoAction.disabled = true;
    els.redoAction.disabled = true;
    try {
      if (!(await flushWorkspace())) return;
      if (operation === "undo") store.undo();
      else store.redo();
      els.undoAction.disabled = true;
      els.redoAction.disabled = true;
      if (await persistState()) dialogs.toast(operation === "undo" ? "撤销已保存。" : "重做已保存。");
    } finally {
      historyOperationActive = false;
      els.undoAction.disabled = !store.canUndo();
      els.redoAction.disabled = !store.canRedo();
    }
  }

  async function restoreImportRecovery(recovery: ImportRecoveryPoint): Promise<boolean> {
    if (!(await dialogs.confirm("回滚最近一次导入", "这会用导入前恢复点替换当前工作区。当前内容不会另行保留，仍要继续吗？"))) return false;
    const parsed = await parseBackupPackage(new File([recovery.backup], "latest-before-import.zip", { type: "application/zip" }));
    if (!parsed.recovered) { dialogs.toast("导入恢复点已损坏，无法回滚。请使用已下载的导入前备份。"); return false; }
    importGuardActive = true;
    try {
      await backend.importSnapshot(parsed.workspace);
      await verifyImportedWorkspace(backend, parsed.workspace);
      clearTaskTabs();
      selectedTaskId = null; detailPanelOpen = false; detailDirty = false; inlineCreate = null;
      store.dispatch({ type: "replace-state", state: parsed.workspace.state });
      await workspace.activateTask(null, workspaceTab);
      if (!(await persistState())) throw new Error("恢复后的工作区索引保存失败。");
      const updatedRecovery: ImportRecoveryPoint = {
        ...recovery,
        report: { ...recovery.report, rolledBackAt: new Date().toISOString() },
      };
      await backend.saveImportRecovery?.(updatedRecovery);
      latestImportReport = updatedRecovery.report;
      dialogs.toast("最近一次导入已从持久化恢复点回滚。");
      return true;
    } catch (error) {
      dialogs.toast(error instanceof Error ? `回滚失败：${error.message}` : "回滚失败，请使用导入前备份恢复。");
      return false;
    } finally {
      importGuardActive = false;
    }
  }

  function clearTaskTabs(): void {
    taskSelectionRequest += 1;
    openTaskIds = [];
    taskPages.clear();
    setWorkspaceFullscreen(false);
    workspace.clearTaskViews();
  }

  async function activateSelection(taskId: string | null, tab: WorkspaceTab): Promise<void> {
    workspace.rememberView();
    selectedTaskId = taskId;
    workspaceTab = tab;
    detailPanelOpen = Boolean(taskId);
    detailDirty = false;
    setOverviewSaveState("saved");
    if (!taskId) setWorkspaceFullscreen(false);
    requestRender();
    await workspace.activateTask(taskId, tab);
    scheduleWorkspaceViewSave();
  }

  async function selectTask(taskId: string, tab?: WorkspaceTab, workDate?: string, recordId?: string): Promise<boolean> {
    const request = ++taskSelectionRequest;
    const wasOpen = openTaskIds.includes(taskId);
    if (!store.getState().tasks.some((task) => task.id === taskId)) return false;
    if (selectedTaskId === taskId && !tab && !workDate) {
      detailPanelOpen = true;
      requestRender();
      return true;
    }
    if (!(await flushWorkspace())) { dialogs.toast("当前任务仍有内容未保存，请重试后再切换。"); return false; }
    if (request !== taskSelectionRequest || (wasOpen && !openTaskIds.includes(taskId))
      || !store.getState().tasks.some((task) => task.id === taskId)) return false;
    if (selectedTaskId) taskPages.set(selectedTaskId, workspaceTab);
    if (!openTaskIds.includes(taskId)) openTaskIds.push(taskId);
    await activateSelection(taskId, tab ?? taskPages.get(taskId) ?? workspaceTab);
    if (request !== taskSelectionRequest || selectedTaskId !== taskId) return false;
    if (workspaceTab === "worklog" && workDate) await workspace.openWorklogDate(workDate, recordId);
    return request === taskSelectionRequest && selectedTaskId === taskId;
  }

  async function closeTaskTab(taskId: string): Promise<void> {
    const index = openTaskIds.indexOf(taskId);
    if (index < 0) return;
    if (selectedTaskId !== taskId) {
      openTaskIds.splice(index, 1);
      taskPages.delete(taskId);
      workspace.forgetTaskView(taskId);
      requestRender();
      return;
    }
    const request = ++taskSelectionRequest;
    if (!(await flushWorkspace())) { dialogs.toast("当前任务仍有内容未保存，请重试后再关闭。"); return; }
    if (request !== taskSelectionRequest) return;
    // An inactive tab may have been closed while this save was pending.
    const currentIndex = openTaskIds.indexOf(taskId);
    openTaskIds.splice(currentIndex, 1);
    taskPages.delete(taskId);
    workspace.forgetTaskView(taskId);
    const nextId = openTaskIds[currentIndex] ?? openTaskIds[currentIndex - 1] ?? null;
    await activateSelection(nextId, nextId ? taskPages.get(nextId) ?? workspaceTab : workspaceTab);
  }

  async function closeDetail(): Promise<boolean> {
    const request = ++taskSelectionRequest;
    if (!(await flushWorkspace())) { dialogs.toast("当前任务仍有内容未保存，请重试后再关闭。"); return false; }
    if (request !== taskSelectionRequest) return false;
    if (selectedTaskId) taskPages.set(selectedTaskId, workspaceTab);
    await activateSelection(null, workspaceTab);
    return true;
  }

  async function prepareSelectedTaskMutation(taskId: string): Promise<boolean> {
    return selectedTaskId !== taskId || await flushWorkspace();
  }

  async function deleteTask(task: Task): Promise<void> {
    if (!(await dialogs.confirm("删除任务", `确认删除“${task.title}”吗？任务的工作记录和附件会保留以支持撤销。`))) return;
    if (!(await prepareSelectedTaskMutation(task.id))) { dialogs.toast("当前任务仍有内容未保存，请重试后再删除。"); return; }
    try {
      await backend.deleteTask(task.id);
      store.dispatch({ type: "delete-task", id: task.id });
    } catch (error) {
      dialogs.toast(error instanceof Error ? error.message : "任务删除失败，原任务已保留。");
    }
  }

  async function manageFolder(action: string, folderId: string): Promise<void> {
    const state = store.getState();
    const folder = state.folders.find((item) => item.id === folderId);
    if (!folder) return;
    if (action === "edit-folder" || action === "rename-folder") {
      const draft = await dialogs.editFolder(folder, state.folders);
      if (draft) store.dispatch({ type: "update-folder", id: folder.id, draft: { ...draft, parentId: folder.parentId } });
      return;
    }
    if (action === "move-folder") {
      const target = await dialogs.moveFolder(folder, state.folders);
      if (!target) return;
      store.dispatch({ type: "move-folder", id: folder.id, ...target });
      announce(`已移动文件夹“${folder.name}”。`);
      return;
    }
    if (action !== "delete-folder") return;
    const descendants = getFolderDescendantIds(state.folders, folder.id);
    const taskCount = state.tasks.filter((task) => task.folderId === folder.id || Boolean(task.folderId && descendants.has(task.folderId))).length;
    if (descendants.size > 0 || taskCount > 0) {
      const strategy = await dialogs.chooseFolderDeletion(folder, descendants.size, taskCount);
      if (strategy) {
        if (strategy === "delete-branch" && !(await flushWorkspace())) { dialogs.toast("当前任务仍有内容未保存，请重试后再删除。"); return; }
        store.dispatch({ type: "delete-folder", id: folder.id, strategy });
      }
    } else if (await dialogs.confirm("删除文件夹", `确认删除空文件夹“${folder.name}”吗？`)) {
      store.dispatch({ type: "delete-folder", id: folder.id, strategy: "delete-branch" });
    }
  }

  function announce(message: string): void {
    els.liveRegion.textContent = "";
    requestAnimationFrame(() => { els.liveRegion.textContent = message; });
  }

  function setInline(kind: "task" | "folder", rawFolderId: string | undefined): void {
    const folderId = !rawFolderId || rawFolderId === "root" ? null : rawFolderId;
    quickFilter = "all";
    tagFilter = "";
    els.searchInput.value = "";
    store.dispatch({ type: "set-status-filter", filter: "all" });
    const state = store.getState();
    const selected = getSelectedFolderIds(state.folders, state.preferences.folderScope);
    const targetScope = folderId ?? "root";
    if (!selected.has(targetScope)) {
      store.dispatch({ type: "set-folder-scope", folderScope: [...selected, targetScope] });
    }
    for (const id of getFolderAncestorIds(state.folders, folderId)) store.dispatch({ type: "toggle-folder", id, collapsed: false });
    inlineCreate = { kind, folderId };
    requestRender();
  }

  // TEST-V09-005：行内编辑任务说明——点击说明变输入框，Enter 保存、Escape 取消、失焦自动保存。
  function beginTaskNotesEdit(button: HTMLButtonElement): void {
    const taskId = button.dataset.taskId ?? "";
    const task = store.getState().tasks.find((item) => item.id === taskId);
    if (!task) return;
    let finished = false;
    const finish = (save: boolean) => { if (finished) return; finished = true; if (save) void saveTaskNotes(taskId, textarea.value); else requestRender(); };
    const textarea = document.createElement("textarea");
    textarea.className = "task-notes-editor";
    textarea.value = task.notes;
    textarea.setAttribute("aria-label", "任务说明");
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); finish(false); }
      else if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); finish(true); }
    });
    textarea.addEventListener("blur", () => finish(true));
    button.replaceWith(textarea);
    textarea.focus();
    textarea.select();
  }

  async function saveTaskNotes(taskId: string, value: string): Promise<void> {
    if (!requireWritable()) return;
    store.dispatch({ type: "set-task-notes", id: taskId, notes: normalizeMultilineKeep(value) });
    if (!(await persistState())) dialogs.toast("说明保存失败，请重试。");
    requestRender();
  }

  function moveRelative(task: Task, direction: -1 | 1): void {
    if (els.searchInput.value || quickFilter !== "all" || tagFilter) {
      announce("清除任务筛选后，可使用上一项、下一项调整顺序；拖动可直接调整当前可见任务。");
      return;
    }
    const peers = store.getState().tasks
      .filter((item) => item.status === "active" && !item.pendingResolution && item.folderId === task.folderId)
      .sort(stableTaskOrder);
    const index = peers.findIndex((item) => item.id === task.id);
    if (index < 0) return;
    const targetIndex = Math.max(0, Math.min(peers.length - 1, index + direction));
    if (targetIndex === index) return;
    store.dispatch({ type: "move-task", id: task.id, folderId: task.folderId, priority: task.priority, targetIndex });
    announce(`已将“${task.title}”移到${direction < 0 ? "上一项" : "下一项"}。`);
  }

  async function locateTask(task: Task): Promise<void> {
    if (!(await selectTask(task.id))) return;
    const cleared = Boolean(els.searchInput.value) || quickFilter !== "all" || Boolean(tagFilter) || store.getState().preferences.activeStatusFilter !== "all";
    els.searchInput.value = "";
    quickFilter = "all";
    tagFilter = "";
    store.dispatch({ type: "set-status-filter", filter: "all" });
    store.dispatch({ type: "set-folder-scope", folderScope: "all" });
    for (const folderId of getFolderAncestorIds(store.getState().folders, task.folderId)) store.dispatch({ type: "toggle-folder", id: folderId, collapsed: false });
    flashTaskId = task.id;
    window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => { flashTaskId = null; requestRender(); }, 2_000);
    requestRender();
    requestAnimationFrame(() => els.taskList.querySelector<HTMLElement>(`.task-item[data-id="${CSS.escape(task.id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
    if (cleared) dialogs.toast("已清除搜索或筛选，并在任务树中定位。")
    announce(`已在任务树中定位“${task.title}”。`);
  }

  function openMoveDialog(task: Task): void {
    moveTaskId = task.id;
    fillFolderSelect(els.moveFolder, store.getState().folders, task.folderId ?? "", "根目录");
    els.movePriority.value = task.priority;
    const restricted = task.status !== "active";
    els.moveFolder.disabled = restricted;
    els.movePriority.disabled = restricted;
    const manualOrderUnavailable = Boolean(els.searchInput.value) || quickFilter !== "all" || Boolean(tagFilter);
    els.movePrevious.disabled = restricted || manualOrderUnavailable;
    els.moveNext.disabled = restricted || manualOrderUnavailable;
    els.moveSubmit.disabled = restricted;
    els.moveSubmit.hidden = restricted;
    els.moveRestriction.hidden = true;
    els.moveDialog.showModal();
  }

  function openRescheduleDialog(task: Task): void {
    rescheduleTaskId = task.id;
    const tomorrow = addDays(toISODate(), 1);
    els.rescheduleDate.min = tomorrow;
    els.rescheduleDate.value = tomorrow;
    els.rescheduleReason.value = "";
    els.rescheduleDialog.showModal();
  }

  els.searchInput.addEventListener("input", requestRender);

  async function startTaskFromCurrentFolder(): Promise<void> {
    if (!requireWritable()) return;
    if (document.querySelector("dialog[open]") || !(await closeDetail())) return;
    const state = store.getState();
    const selected = getSelectedFolderIds(state.folders, state.preferences.folderScope);
    const branchRoots = state.folders.filter((folder) => selected.has(folder.id) && !getFolderAncestorIds(state.folders, folder.parentId).some((id) => selected.has(id)));
    setInline("task", !selected.has("root") && branchRoots.length === 1 ? branchRoots[0]!.id : "root");
  }
  els.newTaskAction.addEventListener("click", startTaskFromCurrentFolder);
  els.newTaskAction.title = withShortcut("新建任务", "newTask");
  els.quickFilters.forEach((button) => button.addEventListener("click", () => {
    const next = button.dataset.quickFilter;
    quickFilter = next === "today" || next === "unscheduled" ? next : "all";
    requestRender();
  }));
  els.clearTaskFilters.addEventListener("click", () => {
    quickFilter = "all";
    tagFilter = "";
    els.searchInput.value = "";
    store.dispatch({ type: "set-status-filter", filter: "all" });
    requestRender();
  });

  async function focusTaskSearch(): Promise<void> {
    if (document.querySelector("dialog[open]") || isLightboxOpen() || !backend.available) return;
    workspace.exitSectionZoom();
    setWorkspaceFullscreen(false);
    if (window.innerWidth < 1180 && detailPanelOpen && !(await closeDetail())) return;
    setSidebarOpen(false);
    if (window.innerWidth <= FOLDER_OVERLAY_MAX_VIEWPORT) setFolderOverlayOpen(false);
    requestAnimationFrame(() => {
      els.searchInput.focus();
      els.searchInput.select();
    });
  }

  // TEST-V10-008/039：快捷键帮助与搜索聚焦。裸键在输入控件内不拦截；
  // Ctrl+F 搜索当前文件夹选择范围，Ctrl+Shift+Enter 控制任务工作区全屏。
  els.shortcutHelp.addEventListener("click", () => dialogs.showShortcuts());
  renderShortcutHelp(els.shortcutList);
  const toggleShortcutHelp = (): void => {
    if (els.shortcutDialog.open) els.shortcutDialog.close();
    else dialogs.showShortcuts();
  };
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target as HTMLElement | null;
    const typing = Boolean(target && (target.closest("input, textarea, select") || target.isContentEditable));
    const modified = event.ctrlKey || event.metaKey;
    const key = event.key;
    const letter = key.length === 1 ? key.toLowerCase() : key;
    // 输入态也可用的 Ctrl 变体。
    if (modified && !event.altKey) {
      if (letter === "n" && !event.shiftKey && backend.available && !document.querySelector("dialog[open]") && !isLightboxOpen()) {
        event.preventDefault();
        if (!event.repeat) void startTaskFromCurrentFolder();
        return;
      }
      if (key === "Enter" && event.shiftKey && detailPanelOpen && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setWorkspaceFullscreen(!isWorkspaceFullscreen());
        return;
      }
      if (key === "?" || (event.shiftKey && letter === "/")) {
        event.preventDefault();
        toggleShortcutHelp();
        return;
      }
      if ((letter === "f" || letter === "/") && !event.shiftKey && backend.available && !document.querySelector("dialog[open]") && !isLightboxOpen()) {
        event.preventDefault();
        void focusTaskSearch();
        return;
      }
      // 撤销/重做：编辑框里保留浏览器原生的文本撤销，不抢。
      if (!typing && !event.altKey && letter === "z") {
        event.preventDefault();
        void runHistoryOperation(event.shiftKey ? "redo" : "undo");
        return;
      }
      return;
    }
    if (event.altKey) return;
    if (key === "?" && !typing) {
      event.preventDefault();
      toggleShortcutHelp();
      return;
    }
    if (key === "/" && !typing) {
      event.preventDefault();
      void focusTaskSearch();
      return;
    }
  });

  // TEST-V10-011：Esc 分层退出——原生弹窗 / 图片灯箱 / 区块放大自己处理 Esc，
  // 这些都没有打开时才关闭任务工作区（关闭前会先保存当前编辑）。
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    // TEST-V10-028：先收起设置抽屉，再收 ≤880px 的文件夹覆盖层，最后才轮到弹窗/灯箱/任务工作区。
    if (els.sidebar.classList.contains("is-open")) { event.preventDefault(); setSidebarOpen(false); return; }
    if (els.folderPanel.classList.contains("is-open")) { event.preventDefault(); setFolderOverlayOpen(false); return; }
    if (document.querySelector("dialog[open]")) return;
    if (isLightboxOpen()) return;
    if (document.querySelector(".zoom-overlay")) return;
    // TEST-V10-032：区块放大之后、关闭工作区之前退出全屏——Esc 一次只退一层。
    if (isWorkspaceFullscreen()) { event.preventDefault(); setWorkspaceFullscreen(false); return; }
    if (!detailPanelOpen || !selectedTaskId) {
      // TEST-V10-030：没有其它层时，Esc 收起主面板里的文件夹列（≥881px 的常驻模式）。
      if (window.innerWidth > FOLDER_OVERLAY_MAX_VIEWPORT && !els.workspace.classList.contains("folder-panel-collapsed")) {
        event.preventDefault();
        setFolderColumnCollapsed(true);
      }
      return;
    }
    event.preventDefault();
    void closeDetail();
  });

  // TEST-V10-009：顶栏「数据」菜单选中任一项后收起，点击外部也关闭。
  els.dataMenu.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("button")) els.dataMenu.open = false;
  });
  document.addEventListener("click", (event) => {
    if (els.dataMenu.open && !(event.target as HTMLElement).closest("#dataMenu")) els.dataMenu.open = false;
  });

  els.statusFilters.forEach((button) => button.addEventListener("click", () => store.dispatch({ type: "set-status-filter", filter: (button.dataset.filter || "all") as TaskFilter })));
  els.sortActions.forEach((button) => button.addEventListener("click", () => {
    if (!requireWritable()) return;
    const criterion = button.dataset.sort === "dueDate" ? "dueDate" : "priority";
    // Sorting keeps the editors mounted, so it need not wait for disk or worklog saves.
    // Include the latest overview draft before sorting, including during an earlier save.
    if (detailDirty) {
      if (overviewComposing) { announce("请完成当前文字输入后再整理。"); return; }
      const task = store.getState().tasks.find((item) => item.id === selectedTaskId);
      if (!task) return;
      const draft = readDetailDraft(task);
      if (!draft.title) { els.detailTitle.focus(); announce("请先填写任务名称。"); return; }
      store.dispatch({ type: "update-task", id: task.id, draft, rescheduleReason: els.detailRescheduleReason.value });
      void saveOverview();
    }
    els.taskList.setAttribute("aria-busy", "true");
    try {
      const state = store.getState();
      const taskIds = selectVisibleTasks(state, els.searchInput.value, { quickFilter, tagFilter }).map((task) => task.id);
      store.dispatch({ type: "sort-current-order", criterion, taskIds });
      announce(state === store.getState() ? "当前顺序已符合此排序依据。" : `已按${criterion === "priority" ? "优先级" : "日期"}整理当前范围，相同项保留原顺序。`);
    } catch {
      dialogs.toast("整理顺序失败，请重试。");
    } finally {
      els.taskList.setAttribute("aria-busy", "false");
    }
  }));
  els.clearFolderSelection.addEventListener("click", () => {
    inlineCreate = null;
    store.dispatch({ type: "set-folder-scope", folderScope: [] });
    announce("已取消全部文件夹选择。");
  });
  els.themeToggles.forEach((toggle) => toggle.addEventListener("click", () => {
    store.dispatch({ type: "set-theme", theme: document.documentElement.dataset.theme === "dark" ? "light" : "dark" });
  }));
  els.themeSystem.addEventListener("change", () => {
    const theme: ThemeMode = els.themeSystem.checked ? "system" : document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    store.dispatch({ type: "set-theme", theme });
  });
  const saveDefaults = () => {
    store.dispatch({ type: "set-default-task-values", dueDate: els.defaultDueDate.value as DefaultTaskDueDate, priority: els.defaultPriority.value as Priority });
  };
  els.defaultDueDate.addEventListener("change", saveDefaults);
  els.defaultPriority.addEventListener("change", saveDefaults);
  // TEST-V08-023：近期活跃标记窗口设置。
  els.recentWorklogDays.addEventListener("change", () => {
    store.dispatch({ type: "set-recent-worklog-days", days: Number(els.recentWorklogDays.value) });
  });
  // TEST-V09-005：列表是否显示说明。
  els.showTaskNotesInList.addEventListener("change", () => {
    store.dispatch({ type: "set-show-task-notes", show: els.showTaskNotesInList.checked });
  });

  els.taskList.addEventListener("submit", (event) => {
    if (!backend.available) { event.preventDefault(); requireWritable(); return; }
    const form = (event.target as HTMLElement).closest<HTMLFormElement>("form.inline-create");
    if (!form) return;
    event.preventDefault();
    const title = normalizeText(new FormData(form).get("title"));
    if (!title) return;
    const folderId = form.dataset.folderId === "root" ? null : form.dataset.folderId ?? null;
    if (form.dataset.inlineKind === "folder") {
      store.dispatch({ type: "add-folder", draft: { name: title, parentId: folderId } });
      announce(`已新建文件夹“${title}”。`);
    } else {
      const data = new FormData(form);
      store.dispatch({ type: "add-task", draft: {
        title, notes: "", priority: coercePriority(data.get("priority")), dueDate: String(data.get("dueDate") ?? ""),
        tag: "", status: "active", folderId,
      } });
      const containerId = folderId ?? "root";
      if (!isBoardGroupExpanded(store.getState().preferences.expandedHandledContainers, containerId, "pending")) {
        store.dispatch({ type: "toggle-board-group", containerId, group: "pending" });
      }
      announce(`已新建任务“${title}”。`);
    }
    inlineCreate = null;
    requestRender();
  });

  // TEST-V09-001：行内创建标题/优先级/截止日期草稿写回状态，重渲染不丢已输入内容。
  els.taskList.addEventListener("input", (event) => {
    const el = event.target as HTMLElement;
    if (!inlineCreate || !el.closest("form.inline-create") || !(el instanceof HTMLInputElement)) return;
    if (el.name === "title") inlineCreate.draftTitle = el.value;
    else if (el.name === "dueDate") inlineCreate.draftDueDate = el.value;
  });
  els.taskList.addEventListener("change", (event) => {
    const el = event.target as HTMLElement;
    if (!inlineCreate || !el.closest("form.inline-create") || !(el instanceof HTMLSelectElement)) return;
    if (el.name === "priority") inlineCreate.draftPriority = el.value as Priority;
  });

  els.taskList.addEventListener("keydown", async (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target as HTMLElement;
    if (target.closest("form.inline-create") && event.key === "Escape") {
      event.preventDefault(); inlineCreate = null; requestRender(); return;
    }
    if (target.closest("button, input, textarea, select, summary, [contenteditable='true']")) return;
    const row = target.closest<HTMLElement>(".task-item");
    if (!row?.dataset.id) return;
    const task = store.getState().tasks.find((item) => item.id === row.dataset.id);
    if (!task) return;
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      if (requireWritable() && await prepareSelectedTaskMutation(task.id)) moveRelative(task, event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (event.altKey && (event.key === "1" || event.key === "2")) {
      event.preventDefault();
      if (requireWritable() && await prepareSelectedTaskMutation(task.id)) store.dispatch({ type: "set-task-priority", id: task.id, priority: event.key === "1" ? "high" : "low" });
      return;
    }
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); await selectTask(task.id); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const rows = Array.from(els.taskList.querySelectorAll<HTMLElement>(".task-item"));
    const index = rows.indexOf(row);
    const next = rows[event.key === "ArrowDown" ? Math.min(rows.length - 1, index + 1) : Math.max(0, index - 1)];
    if (next?.dataset.id) { await selectTask(next.dataset.id); next.focus(); }
  });

  els.taskList.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;
    // TEST-V08-011：点击文件夹头部的按钮以外区域（标题、图标、计数、留白）切换展开/折叠。
    const heading = target.closest<HTMLElement>(".tree-group-heading[data-toggle-folder-id]");
    if (heading?.dataset.toggleFolderId && consumeSuppressedFolderClick(heading.dataset.toggleFolderId)) return;
    if (heading && !target.closest("button, summary, input, select, a")) {
      store.dispatch({ type: "toggle-folder", id: heading.dataset.toggleFolderId ?? "" });
      return;
    }
    const button = target.closest<HTMLButtonElement>("button[data-action]");
    const action = button?.dataset.action;
    if (action === "filter-tag" && button?.dataset.tag) {
      tagFilter = button.dataset.tag;
      requestRender();
      return;
    }
    if (action === "toggle-folder" && button?.dataset.folderId) { store.dispatch({ type: "toggle-folder", id: button.dataset.folderId }); return; }
    if (action === "start-inline-task" || action === "start-inline-folder") { if (requireWritable()) setInline(action === "start-inline-task" ? "task" : "folder", button?.dataset.folderId); return; }
    if (action === "cancel-inline") { inlineCreate = null; requestRender(); return; }
    if (action === "save-inline") return;
    if (action === "toggle-board-group" && button?.dataset.containerId) {
      const group = button.dataset.group;
      if (group === "pending" || group === "completed" || group === "discarded") {
        store.dispatch({ type: "toggle-board-group", containerId: button.dataset.containerId, group });
        return;
      }
    }
    if (action === "edit-task-notes") { if (button) beginTaskNotesEdit(button); return; }
    if ((action === "rename-folder" || action === "move-folder" || action === "delete-folder") && button?.dataset.folderId) {
      await manageFolder(action, button.dataset.folderId);
      return;
    }
    const row = target.closest<HTMLElement>(".task-item");
    if (!row?.dataset.id) return;
    const task = store.getState().tasks.find((item) => item.id === row.dataset.id);
    if (!task) return;
    if (consumeSuppressedTaskClick(task.id)) return;
    const interactive = target.closest("button, input, select, textarea, summary, a, [contenteditable='true']");
    if (!interactive) { await selectTask(task.id); return; }
    if (!button) return;
    if (action === "drag-task") return;
    if (!(await prepareSelectedTaskMutation(task.id))) return;
    if (action === "delete") {
      await deleteTask(task);
    }
    if (action === "complete" || action === "discard") {
      const targetStatus = action === "complete" ? "completed" : "discarded";
      store.dispatch({ type: "start-task-resolution", id: task.id, targetStatus });
      announce(`“${task.title}”已${targetStatus === "completed" ? "完成" : "标记为不再需要"}，8 秒内可以撤销。`);
    }
    if (action === "cancel-resolution") { store.dispatch({ type: "cancel-task-resolution", id: task.id }); announce(`已撤销对“${task.title}”的处理。`); }
    if (action === "restore") { store.dispatch({ type: "restore-task", id: task.id }); announce(`已将“${task.title}”恢复为待办。`); }
    if (action === "move-menu") openMoveDialog(task);
    if (action === "reschedule") openRescheduleDialog(task);
    if (action === "locate-task") await locateTask(task);
  });

  els.detailForm.addEventListener("input", markOverviewDirty);
  els.detailForm.addEventListener("compositionstart", () => { overviewComposing = true; });
  els.detailForm.addEventListener("compositionend", () => { overviewComposing = false; markOverviewDirty(); });
  els.detailForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (await saveOverview()) dialogs.toast("任务概览已保存。");
  });
  // TEST-V10-043：优先级开关——一点即切，立即落库（与列表行的 Alt+1/2、拖过分隔线等价）。
  els.detailPrioritySwitch.addEventListener("click", async () => {
    if (!requireWritable()) return;
    const task = store.getState().tasks.find((item) => item.id === selectedTaskId);
    if (!task || task.status !== "active") return;
    const next = els.detailPrioritySwitch.dataset.priority === "high" ? "low" : "high";
    els.detailPrioritySwitch.dataset.priority = next;
    markOverviewDirty();
    if (await saveOverview()) {
      const saved = store.getState().tasks.find((item) => item.id === task.id);
      if (saved?.priority === next) dialogs.toast(next === "high" ? "已设为高优先级 · Ctrl+Z 撤销" : "已设为普通优先级 · Ctrl+Z 撤销");
    }
  });
  // TEST-V10-043：日期快捷 chips——写回日期输入框并复用既有 input 事件（700ms 自动保存）。
  els.dateChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      const offset = chip.dataset.dueOffset;
      const clear = chip.dataset.dueClear === "true";
      const date = new Date();
      date.setDate(date.getDate() + (clear ? 0 : Number(offset ?? 0)));
      const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      els.detailDueDate.value = clear ? "" : iso;
      els.detailDueDate.dispatchEvent(new Event("input", { bubbles: true }));
      els.detailDueDate.focus();
    });
  });
  els.cancelDetail.addEventListener("click", closeDetail);
  els.detailClose.addEventListener("click", closeDetail);
  els.openTaskTabs.addEventListener("click", async (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (target?.dataset.closeTaskTab) {
      const restoreFocus = document.activeElement === target;
      await closeTaskTab(target.dataset.closeTaskTab);
      if (restoreFocus && !target.isConnected) {
        const next = els.openTaskTabs.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
        (next ?? els.taskList.querySelector<HTMLElement>(".task-item") ?? els.searchInput).focus();
      }
    } else if (target?.dataset.taskTabId) await selectTask(target.dataset.taskTabId);
  });
  els.openTaskTabs.addEventListener("keydown", async (event) => {
    const current = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-task-tab-id]");
    if (!current) return;
    const index = openTaskIds.indexOf(current.dataset.taskTabId ?? "");
    if (index < 0) return;
    if (event.key === "Delete") {
      event.preventDefault();
      await closeTaskTab(openTaskIds[index]!);
      (els.openTaskTabs.querySelector<HTMLButtonElement>('[aria-selected="true"]')
        ?? els.taskList.querySelector<HTMLElement>(".task-item") ?? els.searchInput).focus();
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? openTaskIds.length - 1
      : (index + (event.key === "ArrowRight" ? 1 : -1) + openTaskIds.length) % openTaskIds.length;
    const nextId = openTaskIds[nextIndex]!;
    if (await selectTask(nextId)) {
      els.openTaskTabs.querySelector<HTMLButtonElement>(`[data-task-tab-id="${CSS.escape(nextId)}"]`)?.focus();
    }
  });
  els.workspaceTabs.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-workspace-tab]");
    if (!button) return;
    const nextTab = (button.dataset.workspaceTab ?? "overview") as WorkspaceTab;
    if (nextTab === workspaceTab || !selectedTaskId) return;
    await selectTask(selectedTaskId, nextTab);
  });
  els.workspaceTabs.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const tabs = Array.from(els.workspaceTabButtons);
    const index = tabs.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length]?.click();
  });

  els.folderTree.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
    const action = button?.dataset.action;
    const folderId = button?.dataset.folderId;
    if (!action) return;
    if (folderId && consumeSuppressedFolderClick(folderId)) return;
    if (action === "select-folder" && folderId) {
      const state = store.getState();
      const previousSelection = getSelectedFolderIds(state.folders, state.preferences.folderScope);
      inlineCreate = null;
      store.dispatch({ type: "set-folder-scope", folderScope: toggleFolderScope(state.folders, state.preferences.folderScope, folderId) });
      const selected = getSelectedFolderIds(state.folders, store.getState().preferences.folderScope);
      const expandIds = new Set<string>();
      for (const id of selected) {
        if (!previousSelection.has(id)) for (const ancestorId of getFolderAncestorIds(state.folders, id)) expandIds.add(ancestorId);
      }
      for (const id of expandIds) store.dispatch({ type: "toggle-folder", id, collapsed: false });
      requestAnimationFrame(() => els.folderTree.querySelector<HTMLButtonElement>(`[data-action="select-folder"][data-folder-id="${CSS.escape(folderId)}"]`)?.focus());
      return;
    }
    if (action === "start-inline-task" || action === "start-inline-folder") {
      if (!requireWritable()) return;
      if (folderId && folderId !== "root") store.dispatch({ type: "set-folder-scope", folderScope: folderId });
      else store.dispatch({ type: "set-folder-scope", folderScope: "root" });
      els.sidebar.classList.remove("is-open");
      setInline(action === "start-inline-task" ? "task" : "folder", folderId);
      return;
    }
    if (!folderId) return;
    if (action === "toggle-navigation-folder") { store.dispatch({ type: "toggle-navigation-folder", id: folderId }); return; }
    await manageFolder(action, folderId);
  });

  els.moveDialogForm.addEventListener("submit", async (event) => {
    if (!backend.available) { event.preventDefault(); requireWritable(); return; }
    event.preventDefault();
    const task = store.getState().tasks.find((item) => item.id === moveTaskId);
    if (!task || !(await prepareSelectedTaskMutation(task.id))) return;
    const folderId = els.moveFolder.value || null;
    const priority = coercePriority(els.movePriority.value);
    const end = store.getState().tasks.filter((item) => item.id !== task.id && item.status === "active" && !item.pendingResolution && item.folderId === folderId).length;
    const before = store.getState();
    store.dispatch({ type: "move-task", id: task.id, folderId, priority, targetIndex: end });
    if (store.getState() === before) { els.moveDialog.close(); return; }
    els.moveDialog.close();
    if (await persistState()) announce(`已移动“${task.title}”。`);
  });
  els.movePrevious.addEventListener("click", () => { const task = store.getState().tasks.find((item) => item.id === moveTaskId); if (task) moveRelative(task, -1); els.moveDialog.close(); });
  els.moveNext.addEventListener("click", () => { const task = store.getState().tasks.find((item) => item.id === moveTaskId); if (task) moveRelative(task, 1); els.moveDialog.close(); });
  els.moveDelete.addEventListener("click", async () => {
    const task = store.getState().tasks.find((item) => item.id === moveTaskId);
    if (!task) return;
    els.moveDialog.close();
    await deleteTask(task);
  });
  els.moveDiscard.addEventListener("click", async () => {
    if (!requireWritable()) return;
    const task = store.getState().tasks.find((item) => item.id === moveTaskId);
    if (!task || !(await prepareSelectedTaskMutation(task.id))) return;
    store.dispatch({ type: "start-task-resolution", id: task.id, targetStatus: "discarded" });
    els.moveDialog.close();
    if (await persistState()) announce(`“${task.title}”已标记为不再需要，8 秒内可以撤销。`);
  });
  els.moveDialog.addEventListener("close", () => { moveTaskId = null; });

  els.rescheduleForm.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-reschedule-days]");
    if (!button) return;
    els.rescheduleDate.value = addDays(toISODate(), Number(button.dataset.rescheduleDays));
  });
  els.rescheduleForm.addEventListener("submit", (event) => {
    if (!backend.available) { event.preventDefault(); requireWritable(); return; }
    event.preventDefault();
    const task = store.getState().tasks.find((item) => item.id === rescheduleTaskId);
    if (!task) return;
    store.dispatch({ type: "reschedule-task", id: task.id, dueDate: els.rescheduleDate.value, reason: els.rescheduleReason.value, source: "quick" });
    els.rescheduleDialog.close();
    announce(`已将“${task.title}”改期至 ${els.rescheduleDate.value}。`);
  });
  els.rescheduleDialog.addEventListener("close", () => { rescheduleTaskId = null; });

  // TEST-V10-028：侧栏（纯设置）在所有宽度都是覆盖式抽屉；打开状态同步到 app-shell，
  // 以便显示贴在抽屉右缘的分隔条。Esc 分层退出时优先收起它（见上方 keydown）。
  function setSidebarOpen(open: boolean): void {
    els.sidebar.classList.toggle("is-open", open);
    els.appShell.classList.toggle("sidebar-open", open);
    els.navToggle.setAttribute("aria-expanded", String(open));
    els.navToggle.title = open ? "关闭设置" : "打开设置";
    els.navToggle.setAttribute("aria-label", els.navToggle.title);
  }
  els.navToggle.addEventListener("click", () => setSidebarOpen(!els.sidebar.classList.contains("is-open")));
  els.sidebarClose.addEventListener("click", () => setSidebarOpen(false));
  // 点抽屉外部（主面板/工作区）收起，避免它一直遮着内容；拖动分隔条不算点外部。
  document.addEventListener("pointerdown", (event) => {
    if (!els.sidebar.classList.contains("is-open")) return;
    const target = event.target as HTMLElement;
    if (target.closest("#sidebar") || target.closest("#navToggle") || target.closest("#sidebarResizer")) return;
    setSidebarOpen(false);
  });

  // TEST-V10-032：任务工作区全屏（会话内状态，不写入偏好）：面板铺满视口，侧栏与任务区让位。
  // Esc 只吃掉一层；切换任务沿用当前显示模式，关闭工作区时退出全屏。
  function isWorkspaceFullscreen(): boolean {
    return els.appShell.classList.contains("workspace-full");
  }
  function setWorkspaceFullscreen(on: boolean): void {
    els.appShell.classList.toggle("workspace-full", on);
    // TEST-V10-039：悬停提示带上键位（aria-label 保持纯动作名，避免影响读屏与选择器）。
    const label = on ? "退出全屏" : "全屏显示任务工作区";
    els.detailFullscreen.setAttribute("aria-pressed", String(on));
    els.detailFullscreen.title = withShortcut(label, "fullscreen");
    els.detailFullscreen.setAttribute("aria-label", label);
    els.detailFullscreen.querySelector("svg, i")?.remove();
    els.detailFullscreen.prepend(icon(on ? "Minimize2" : "Maximize2", 24));
  }
  els.detailFullscreen.addEventListener("click", () => setWorkspaceFullscreen(!isWorkspaceFullscreen()));

  // TEST-V10-028：文件夹面板——≥881px 折叠主面板里的树列；≤880px 作为从左侧滑出的覆盖层。
  function setFolderOverlayOpen(open: boolean): void {
    els.folderPanel.classList.toggle("is-open", open);
    const label = open ? "收起文件夹面板" : "展开文件夹面板";
    els.folderPanelToggle.title = label;
    els.folderPanelToggle.setAttribute("aria-label", label);
    els.folderPanelToggle.setAttribute("aria-expanded", String(open));
  }
  function setFolderColumnCollapsed(collapsed: boolean): void {
    els.workspace.classList.toggle("folder-panel-collapsed", collapsed);
    const label = collapsed ? "展开文件夹面板" : "折叠文件夹面板";
    els.folderPanelToggle.title = label;
    els.folderPanelToggle.setAttribute("aria-label", label);
    els.folderPanelToggle.setAttribute("aria-expanded", String(!collapsed));
  }
  els.folderPanelToggle.addEventListener("click", () => {
    if (window.innerWidth <= FOLDER_OVERLAY_MAX_VIEWPORT) {
      setFolderOverlayOpen(!els.folderPanel.classList.contains("is-open"));
      return;
    }
    setFolderColumnCollapsed(!els.workspace.classList.contains("folder-panel-collapsed"));
  });
  window.addEventListener("resize", requestRender);
  // TEST-V10-043：界面风格切换（与明暗主题正交，落在偏好里持久化）。
  els.interfaceStyles.forEach((button) => {
    button.addEventListener("click", () => {
      const style = button.dataset.styleValue as InterfaceStyle | undefined;
      if (!style) return;
      store.dispatch({ type: "set-interface-style", interfaceStyle: style });
      requestRender();
      void persistState();
    });
  });
  els.undoAction.addEventListener("click", () => { void runHistoryOperation("undo"); });
  els.redoAction.addEventListener("click", () => { void runHistoryOperation("redo"); });
  // TEST-V10-013：拖拽范围由 workspaceSizeBounds 统一计算（旧实现写死 560–680）。
  // 拖动时在分隔条上显示当前宽度，双击恢复默认宽度。
  els.detailResizer.addEventListener("pointerdown", (event) => {
    if (window.innerWidth < 1180) return;
    event.preventDefault();
    els.detailResizer.setPointerCapture(event.pointerId);
    els.detailResizer.classList.add("is-dragging");
    const applyWidth = (width: number): number => {
      // TEST-V10-028：设置抽屉是覆盖层（不占布局宽度），但主面板里的文件夹列要一起预留。
      const folderReservation = folderPanelReservation(window.innerWidth, els.workspace.classList.contains("folder-panel-collapsed"));
      const clamped = clampWorkspaceWidth(width, window.innerWidth, 0, folderReservation);
      document.documentElement.style.setProperty("--workspace-width", `${clamped}px`);
      els.detailResizer.dataset.width = `${clamped}px`;
      return clamped;
    };
    applyWidth(window.innerWidth - event.clientX);
    const move = (moveEvent: PointerEvent) => {
      applyWidth(window.innerWidth - moveEvent.clientX);
    };
    const end = (endEvent: PointerEvent) => {
      els.detailResizer.releasePointerCapture(endEvent.pointerId);
      els.detailResizer.removeEventListener("pointermove", move);
      els.detailResizer.removeEventListener("pointerup", end);
      els.detailResizer.classList.remove("is-dragging");
      delete els.detailResizer.dataset.width;
      const width = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--workspace-width"), 10);
      store.dispatch({ type: "set-workspace-width", width });
    };
    els.detailResizer.addEventListener("pointermove", move);
    els.detailResizer.addEventListener("pointerup", end);
  });
  els.detailResizer.addEventListener("dblclick", () => {
    if (window.innerWidth < 1180) return;
    store.dispatch({ type: "set-workspace-width", width: WORKSPACE_WIDTH_DEFAULT });
  });
  els.detailResizer.addEventListener("keydown", (event) => {
    if (window.innerWidth < 1180) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    // Shift 加速：一次 64px，便于在大范围里快速跳。
    const step = event.shiftKey ? 64 : 16;
    const delta = event.key === "ArrowLeft" ? step : -step;
    store.dispatch({ type: "set-workspace-width", width: store.getState().preferences.workspaceWidth + delta });
  });
  // TEST-V10-027/028：拖动设置抽屉的右缘调整宽度；双击复位，方向键微调（Shift 加速 64px）。
  // 分隔条只在抽屉打开时显示（.app-shell.sidebar-open），因此所有宽度都能用。
  const SIDEBAR_RESIZER_INSET = 6;
  const applySidebarWidth = (width: number): number => {
    const clamped = clampSidebarWidth(width, window.innerWidth);
    document.documentElement.style.setProperty("--sidebar-user-width", `${clamped}px`);
    els.sidebarResizer.dataset.width = `${clamped}px`;
    return clamped;
  };
  els.sidebarResizer.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    els.sidebarResizer.setPointerCapture(event.pointerId);
    els.sidebarResizer.classList.add("is-dragging");
    // 热区左缘在「抽屉宽度 − 6px」处，所以目标宽度 = clientX + 6。
    applySidebarWidth(event.clientX + SIDEBAR_RESIZER_INSET);
    const move = (moveEvent: PointerEvent) => { applySidebarWidth(moveEvent.clientX); };
    const end = (endEvent: PointerEvent) => {
      els.sidebarResizer.releasePointerCapture(endEvent.pointerId);
      els.sidebarResizer.removeEventListener("pointermove", move);
      els.sidebarResizer.removeEventListener("pointerup", end);
      els.sidebarResizer.classList.remove("is-dragging");
      delete els.sidebarResizer.dataset.width;
      const width = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--sidebar-user-width"), 10);
      store.dispatch({ type: "set-sidebar-width", width });
    };
    els.sidebarResizer.addEventListener("pointermove", move);
    els.sidebarResizer.addEventListener("pointerup", end);
  });
  els.sidebarResizer.addEventListener("dblclick", () => {
    store.dispatch({ type: "set-sidebar-width", width: SIDEBAR_WIDTH_DEFAULT });
  });
  els.sidebarResizer.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.shiftKey ? 64 : 16;
    // 分隔条在侧栏右缘：向右变宽，向左变窄。
    const delta = event.key === "ArrowRight" ? step : -step;
    store.dispatch({ type: "set-sidebar-width", width: store.getState().preferences.sidebarWidth + delta });
  });
  els.exportData.addEventListener("click", async () => {
    if (!(await flushWorkspace())) { dialogs.toast("仍有内容未保存，备份已取消。"); return; }
    if (!backend.available) { dialogs.toast("工作记录存储不可用，无法生成完整备份。"); return; }
    const archive = await createBackupArchive(store.getState(), backend);
    downloadBlob(archive, `task-workbench-${toISODate()}.zip`);
  });
  els.importHistory.addEventListener("click", async () => {
    if (!backend.loadImportRecovery) { dialogs.toast("当前工作区不支持持久化导入记录。"); return; }
    const recovery = await backend.loadImportRecovery();
    if (!recovery) { dialogs.toast("还没有可查看的导入记录。"); return; }
    latestImportReport = recovery.report;
    const ids = Array.isArray(recovery.report.affectedTaskIds)
      ? new Set(recovery.report.affectedTaskIds.filter((value): value is string => typeof value === "string"))
      : new Set<string>();
    showImportResult(els, recovery.report, () => restoreImportRecovery(recovery), async () => {
      const task = store.getState().tasks.find((item) => ids.has(item.id));
      if (task) await locateTask(task);
      else dialogs.toast("这次导入没有仍存在的受影响任务可定位。");
    }, true);
  });
  els.importData.addEventListener("click", () => els.importFile.click());
  els.importFile.addEventListener("change", async () => {
    if (!requireWritable()) return;
    const file = els.importFile.files?.[0]; els.importFile.value = ""; if (!file) return;
    await resetOperation;
    if (!(await flushWorkspace())) { dialogs.toast("仍有内容未保存，导入已取消。"); return; }
    const result = await parseBackupPackage(file);
    if (!result.recovered) { dialogs.toast(result.message); return; }
    const current = await backend.exportSnapshot();
    const plan = analyzeMerge(current, result.workspace);
    importGuardActive = true;
    const selection = await openImportCenter(els, plan, file.name, result.sourceVersion);
    if (!selection) { importGuardActive = false; return; }
    let nextWorkspace: WorkspaceSnapshot;
    let report: Record<string, unknown>;
    if (selection.mode === "restore") {
      if (!(await dialogs.confirm("全量恢复备份", "这会用备份完整替换当前任务、工作记录和附件。系统会先下载当前工作区的自动备份，仍要继续吗？"))) {
        importGuardActive = false;
        return;
      }
      nextWorkspace = result.workspace;
      report = { mode: "full-restore", source: file.name, sourceVersion: result.sourceVersion };
    } else {
      const applied = applyMergePlan(plan, selection.decisions);
      nextWorkspace = applied.workspace;
      report = { mode: "merge", source: file.name, sourceVersion: result.sourceVersion, summary: plan.summary, applied: applied.applied, skipped: applied.skipped, conflictsKept: applied.conflictsKept, decisions: selection.decisions };
      if (applied.applied === 0) { importGuardActive = false; dialogs.toast("没有需要应用的新变化，当前工作区未修改。"); return; }
    }
    const changedTaskIds = affectedTaskIds(plan, selection);
    const recoveryCreatedAt = new Date().toISOString();
    report = { ...report, createdAt: recoveryCreatedAt, affectedTaskIds: [...changedTaskIds] };
    let safetyBackup: Blob | null = null;
    const progress = showImportProgress(els);
    try {
      progress.setStage("backup", "正在创建并下载合并前备份；此阶段可以安全取消。");
      safetyBackup = await createBackupArchive(store.getState(), backend);
      downloadBlob(safetyBackup, `task-workbench-before-import-${toISODate()}.zip`);
      if (progress.cancelled()) {
        progress.close(); importGuardActive = false; dialogs.toast("导入已取消，当前工作区未修改。"); return;
      }
      await backend.saveImportRecovery?.({ createdAt: recoveryCreatedAt, backup: safetyBackup, report: { ...report, status: "prepared" } });
      rollbackSnapshot = current;
      progress.lock();
      progress.setStage("write", "正在写入临时内容并发布工作区索引，请勿关闭页面。");
      await backend.importSnapshot(nextWorkspace);
      progress.setStage("publish", "工作区索引已发布，正在重新读取全部内容。");
      progress.setStage("verify", "正在校验任务、文件夹、工作记录、附件和版本元数据。");
      await verifyImportedWorkspace(backend, nextWorkspace);
      latestImportReport = { ...report, status: "completed", completedAt: new Date().toISOString(), verified: true };
      await backend.saveImportRecovery?.({ createdAt: recoveryCreatedAt, backup: safetyBackup, report: latestImportReport });
    } catch (error) {
      progress.close();
      if (rollbackSnapshot) {
        try { await backend.importSnapshot(rollbackSnapshot); }
        catch { importGuardActive = false; dialogs.toast("导入校验失败，自动回滚也未完成；请使用刚下载的导入前备份恢复。"); return; }
      }
      rollbackSnapshot = null;
      importGuardActive = false;
      dialogs.toast(error instanceof Error ? `导入失败，已自动回滚：${error.message}` : "导入失败，原有数据已恢复。");
      return;
    }
    progress.setStage("done", "导入与完整性校验已完成。");
    progress.close();
    clearTaskTabs();
    selectedTaskId = null; detailPanelOpen = false; detailDirty = false; inlineCreate = null;
    store.dispatch({ type: "replace-state", state: nextWorkspace.state });
    await workspace.activateTask(null, workspaceTab);
    if (!(await persistState())) {
      try { if (rollbackSnapshot) await backend.importSnapshot(rollbackSnapshot); }
      catch { importGuardActive = false; dialogs.toast("合并后的状态保存失败，自动回滚未完成；请使用刚下载的导入前备份恢复。"); return; }
      if (rollbackSnapshot) store.dispatch({ type: "replace-state", state: rollbackSnapshot.state });
      rollbackSnapshot = null;
      importGuardActive = false;
      dialogs.toast("合并后的状态保存失败，已恢复导入前数据。");
      return;
    }
    onActivityChanged?.();
    importGuardActive = false;
    latestImportReport ??= { ...report, status: "completed", completedAt: new Date().toISOString(), verified: true };
    showImportResult(els, latestImportReport, async () => {
      if (!rollbackSnapshot) return false;
      await backend.importSnapshot(rollbackSnapshot);
      clearTaskTabs();
      selectedTaskId = null; detailPanelOpen = false; detailDirty = false; inlineCreate = null;
      store.dispatch({ type: "replace-state", state: rollbackSnapshot.state });
      await workspace.activateTask(null, workspaceTab);
      if (!(await persistState())) return false;
      latestImportReport = { ...latestImportReport, rolledBackAt: new Date().toISOString() };
      if (safetyBackup) await backend.saveImportRecovery?.({ createdAt: recoveryCreatedAt, backup: safetyBackup, report: latestImportReport });
      rollbackSnapshot = null;
      dialogs.toast("本次导入已回滚。");
      return true;
    }, async () => {
      const task = store.getState().tasks.find((item) => changedTaskIds.has(item.id));
      if (task) await locateTask(task);
    });
    dialogs.toast(selection.mode === "restore" ? "全量恢复已完成并通过校验。" : "备份合并已完成并通过校验。");
  });


  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") persistWorkspaceView();
    if (document.visibilityState === "visible") store.dispatch({ type: "finalize-expired-resolutions" });
    else if (!importGuardActive) void flushWorkspace();
  });
  window.addEventListener("beforeunload", (event) => {
    persistWorkspaceView();
    const diskState = document.documentElement.dataset.workspaceSaveState;
    const inlineDirty = Boolean(inlineCreate?.draftTitle?.trim());
    if (!importGuardActive && !detailDirty && !overviewSaveLoop && !workspace.hasUnsavedChanges() && !inlineDirty && diskState !== "saving" && diskState !== "error") return;
    event.preventDefault();
    event.returnValue = "";
    if (!importGuardActive) void flushWorkspace();
  });

  return {
    getViewState: () => ({ query: els.searchInput.value, selectedTaskId, openTaskIds, detailPanelOpen, detailDirty, overviewSaveState, workspaceTab, inlineCreate, flashTaskId, quickFilter, tagFilter }),
    flushWorkspace,
    restoreWorkspaceView,
    scheduleWorkspaceViewSave,
    persistWorkspaceView,
    async openTask(taskId, tab = "overview", workDate, recordId) {
      await selectTask(taskId, tab, workDate, recordId);
    },
    reconcileSelection() {
      const taskIds = new Set(store.getState().tasks.map((task) => task.id));
      const selectedIndex = openTaskIds.indexOf(selectedTaskId ?? "");
      for (const taskId of openTaskIds) {
        if (taskIds.has(taskId)) continue;
        taskPages.delete(taskId);
        workspace.forgetTaskView(taskId);
      }
      openTaskIds = openTaskIds.filter((id) => taskIds.has(id));
      if (!selectedTaskId) return;
      // Filters only change the list. Keep the current editor and its unsaved draft intact.
      if (!taskIds.has(selectedTaskId)) {
        taskSelectionRequest += 1;
        selectedTaskId = openTaskIds[Math.max(0, Math.min(selectedIndex, openTaskIds.length - 1))] ?? null;
        detailPanelOpen = Boolean(selectedTaskId); detailDirty = false;
        workspaceTab = selectedTaskId ? taskPages.get(selectedTaskId) ?? workspaceTab : workspaceTab;
        setOverviewSaveState("saved");
        if (!selectedTaskId) setWorkspaceFullscreen(false);
        void workspace.activateTask(selectedTaskId, workspaceTab);
      }
    },
    reconcileResolutionTimers() {
      store.dispatch({ type: "finalize-expired-resolutions" });
      const pending = new Map(store.getState().tasks.filter((task) => task.pendingResolution).map((task) => [task.id, task.pendingResolution?.executeAt ?? 0]));
      for (const [id, timer] of resolutionTimers) if (!pending.has(id)) { window.clearTimeout(timer); resolutionTimers.delete(id); }
      for (const [id, executeAt] of pending) {
        if (resolutionTimers.has(id)) continue;
        const timer = window.setTimeout(() => { resolutionTimers.delete(id); store.dispatch({ type: "finalize-task-resolution", id, now: executeAt }); }, Math.max(0, executeAt - Date.now()));
        resolutionTimers.set(id, timer);
      }
    },
  };
}

function stableTaskOrder(a: Task, b: Task): number {
  return a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

type ImportCenterResult = { mode: "merge"; decisions: Record<string, MergeDecision> } | { mode: "restore" };

function openImportCenter(els: Elements, plan: MergePlan, sourceName: string, sourceVersion: "legacy-json" | 5 | 6 | 7): Promise<ImportCenterResult | null> {
  const statusLabels: Record<string, string> = {
    "new": "新增",
    "safe-update": "安全更新",
    "unchanged": "无变化",
    "suspected-duplicate": "疑似重复",
    "conflict": "冲突",
    "deletion": "删除记录",
  };
  const typeLabels: Record<string, string> = { task: "任务", folder: "文件夹", worklog: "工作记录", attachment: "附件" };
  const decisionLabels: Record<MergeDecision, string> = { "keep-current": "保留当前", "use-imported": "采用导入项", "keep-both": "两者都保留", "skip": "跳过" };
  els.importSourceName.textContent = sourceName;
  const metadata = plan.incoming.metadata;
  const sourceParts = [sourceVersion === 7 ? "v7 版本记录备份" : sourceVersion === 6 ? "v6 完整备份" : sourceVersion === 5 ? "v5 兼容备份" : "旧版 JSON 备份"];
  if (metadata?.exportedAt) sourceParts.push(`导出于 ${formatImportDate(metadata.exportedAt)}`);
  if (metadata?.workspaceId) sourceParts.push(`来源 ${compactIdentifier(metadata.workspaceId)}`);
  els.importSourceMeta.textContent = sourceParts.join(" · ");
  els.importCompatibilityNote.textContent = plan.compatibilityNotes.join(" ");
  els.importCompatibilityNote.hidden = plan.compatibilityNotes.length === 0;

  const needsAttention = (item: MergePlanItem) => ["suspected-duplicate", "conflict", "deletion"].includes(item.status);
  const statuses = ["attention", "all", "new", "safe-update", "unchanged", "suspected-duplicate", "conflict", "deletion"];
  els.importFilters.replaceChildren(...statuses.map((status, index) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = `segment${index === 0 ? " active" : ""}`; button.dataset.mergeFilter = status;
    const count = status === "all" ? plan.items.length : status === "attention" ? plan.items.filter(needsAttention).length : plan.items.filter((item) => item.status === status).length;
    button.textContent = `${status === "all" ? "全部" : status === "attention" ? "待处理" : statusLabels[status]} ${count}`;
    return button;
  }));
  const itemElements = plan.items.map((item) => {
    const row = document.createElement("div"); row.className = "import-item"; row.dataset.mergeStatus = item.status; row.dataset.mergeType = item.entityType;
    const status = document.createElement("span"); status.className = `merge-status ${item.status}`; status.textContent = statusLabels[item.status] ?? item.status;
    const label = document.createElement("div"); label.className = "import-item-label";
    const name = document.createElement("strong"); name.textContent = item.label;
    const kind = document.createElement("span"); kind.textContent = `${typeLabels[item.entityType]} · ${item.entityId}`;
    label.append(name, kind);
    const reason = document.createElement("div"); reason.className = "import-reason";
    const explanation = document.createElement("span"); explanation.textContent = item.reason; reason.append(explanation);
    const difference = mergeDifference(plan, item);
    if (difference) {
      const details = document.createElement("details"); details.className = "import-diff";
      const summary = document.createElement("summary"); summary.textContent = difference.fields.length ? `查看差异：${difference.fields.join("、")}` : "查看当前与导入内容";
      const current = document.createElement("p"); current.textContent = `当前：${difference.current}`;
      const imported = document.createElement("p"); imported.textContent = `导入：${difference.incoming}`;
      details.append(summary, current, imported); reason.append(details);
    }
    const select = document.createElement("select"); select.className = "import-decision"; select.dataset.mergeKey = item.key; select.setAttribute("aria-label", `${item.label}的处理方式`);
    for (const decision of item.allowedDecisions) select.add(new Option(decisionLabels[decision], decision));
    select.value = item.defaultDecision; select.disabled = item.allowedDecisions.length === 1;
    row.append(status, label, reason, select);
    return row;
  });
  els.importItemList.replaceChildren(...itemElements);

  const decisions = new Map(plan.items.map((item) => [item.key, item.defaultDecision]));
  const renderImpact = () => {
    const impact = { added: 0, updated: 0, copies: 0, deleted: 0, skipped: 0, unchanged: 0 };
    for (const item of plan.items) {
      const decision = decisions.get(item.key) ?? item.defaultDecision;
      if (item.status === "unchanged") impact.unchanged += 1;
      else if (decision === "keep-both") impact.copies += 1;
      else if (decision === "use-imported" && item.status === "deletion") impact.deleted += 1;
      else if (decision === "use-imported" && (item.status === "new" || item.status === "suspected-duplicate")) impact.added += 1;
      else if (decision === "use-imported") impact.updated += 1;
      else impact.skipped += 1;
    }
    const entries = [["将新增", impact.added], ["将更新", impact.updated], ["保留副本", impact.copies], ["将删除", impact.deleted], ["跳过", impact.skipped], ["无变化", impact.unchanged]] as const;
    els.importSummary.replaceChildren(...entries.map(([label, value]) => {
      const stat = document.createElement("div"); stat.className = "import-stat";
      const amount = document.createElement("strong"); amount.textContent = String(value);
      const caption = document.createElement("span"); caption.textContent = label;
      stat.append(amount, caption); return stat;
    }));
  };

  const batchGroups = new Map<string, MergePlanItem[]>();
  for (const item of plan.items.filter((entry) => entry.allowedDecisions.length > 1)) {
    const key = `${item.entityType}:${item.status}`;
    batchGroups.set(key, [...batchGroups.get(key) ?? [], item]);
  }
  els.importBatchGroup.replaceChildren(...[...batchGroups].map(([key, items]) => new Option(`${typeLabels[items[0]!.entityType]} · ${statusLabels[items[0]!.status]}（${items.length} 项）`, key)));
  const syncBatchDecisions = () => {
    const items = batchGroups.get(els.importBatchGroup.value) ?? [];
    const allowed = items[0]?.allowedDecisions ?? [];
    els.importBatchDecision.replaceChildren(...allowed.map((decision) => new Option(decisionLabels[decision], decision)));
    els.importBatchApply.disabled = items.length === 0;
    els.importBatchActions.hidden = batchGroups.size === 0;
  };
  syncBatchDecisions();
  renderImpact();

  const applyFilter = (filter: string) => {
    let visible = 0;
    for (const [index, row] of itemElements.entries()) {
      const item = plan.items[index]!;
      row.hidden = filter !== "all" && (filter === "attention" ? !needsAttention(item) : row.dataset.mergeStatus !== filter);
      if (!row.hidden) visible += 1;
    }
    els.importVisibleCount.textContent = `显示 ${visible} / ${itemElements.length} 项`;
    if (visible === 0) {
      const empty = document.createElement("p"); empty.className = "import-empty"; empty.dataset.importEmpty = "true"; empty.textContent = "当前筛选下没有项目。";
      els.importItemList.append(empty);
    } else els.importItemList.querySelector("[data-import-empty]")?.remove();
  };
  applyFilter("attention");

  return new Promise((resolve) => {
    const controller = new AbortController();
    let settled = false;
    const finish = (value: ImportCenterResult | null) => {
      if (settled) return;
      settled = true; controller.abort();
      if (els.importCenterDialog.open) els.importCenterDialog.close();
      resolve(value);
    };
    els.importFilters.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-merge-filter]");
      if (!button) return;
      els.importFilters.querySelectorAll(".segment").forEach((entry) => entry.classList.toggle("active", entry === button));
      applyFilter(button.dataset.mergeFilter ?? "all");
    }, { signal: controller.signal });
    els.importItemList.addEventListener("change", (event) => {
      const select = (event.target as HTMLElement).closest<HTMLSelectElement>("[data-merge-key]");
      if (!select?.dataset.mergeKey) return;
      decisions.set(select.dataset.mergeKey, select.value as MergeDecision);
      renderImpact();
    }, { signal: controller.signal });
    els.importBatchGroup.addEventListener("change", syncBatchDecisions, { signal: controller.signal });
    els.importBatchApply.addEventListener("click", () => {
      const items = batchGroups.get(els.importBatchGroup.value) ?? [];
      const decision = els.importBatchDecision.value as MergeDecision;
      for (const item of items) {
        if (!item.allowedDecisions.includes(decision)) continue;
        decisions.set(item.key, decision);
        const select = els.importItemList.querySelector<HTMLSelectElement>(`[data-merge-key="${CSS.escape(item.key)}"]`);
        if (select) select.value = decision;
      }
      renderImpact();
      els.liveRegion.textContent = `已将“${decisionLabels[decision]}”应用到 ${items.length} 个同类项目。`;
    }, { signal: controller.signal });
    els.importCenterClose.addEventListener("click", () => finish(null), { signal: controller.signal });
    els.importCenterCancel.addEventListener("click", () => finish(null), { signal: controller.signal });
    els.importReplaceRestore.addEventListener("click", () => finish({ mode: "restore" }), { signal: controller.signal });
    els.importApplyMerge.addEventListener("click", () => {
      finish({ mode: "merge", decisions: Object.fromEntries(decisions) });
    }, { signal: controller.signal });
    els.importCenterDialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); }, { signal: controller.signal });
    els.importCenterDialog.showModal();
  });
}

function mergeDifference(plan: MergePlan, item: MergePlanItem): { current: string; incoming: string; fields: string[] } | null {
  if (item.status === "unchanged" || item.status === "new") return null;
  const current = mergeEntity(plan.current, item.entityType, item.matchedCurrentId ?? item.entityId);
  const incoming = item.tombstone ? null : mergeEntity(plan.incoming, item.entityType, item.entityId);
  const fieldLabels: Record<string, string> = {
    title: "名称", name: "名称", notes: "说明", descriptionMarkdown: "长期描述", priority: "优先级", dueDate: "截止日期",
    tag: "标签", status: "状态", folderId: "文件夹", parentId: "上级文件夹", order: "顺序", rescheduleHistory: "改期历史",
    statusHistory: "状态历史", contentMarkdown: "记录内容", progressPercent: "进度", taskId: "所属任务", type: "类型", size: "大小", contentHash: "内容哈希",
  };
  const currentRecord = current && typeof current === "object" ? current as Record<string, unknown> : {};
  const incomingRecord = incoming && typeof incoming === "object" ? incoming as Record<string, unknown> : {};
  const ignored = new Set(["id", "createdAt", "updatedAt", "lastModified"]);
  const fields = [...new Set([...Object.keys(currentRecord), ...Object.keys(incomingRecord)])]
    .filter((key) => !ignored.has(key) && stableValue(currentRecord[key]) !== stableValue(incomingRecord[key]))
    .map((key) => fieldLabels[key] ?? key);
  return { current: summarizeMergeEntity(item.entityType, current), incoming: item.tombstone ? "删除此项目" : summarizeMergeEntity(item.entityType, incoming), fields };
}

function mergeEntity(snapshot: WorkspaceSnapshot, entityType: MergePlanItem["entityType"], id: string): unknown {
  if (entityType === "task") return snapshot.state.tasks.find((item) => item.id === id);
  if (entityType === "folder") return snapshot.state.folders.find((item) => item.id === id);
  if (entityType === "worklog") return snapshot.workLogs.find((item) => item.id === id);
  return snapshot.attachments.find((item) => item.id === id);
}

function summarizeMergeEntity(entityType: MergePlanItem["entityType"], value: unknown): string {
  if (!value || typeof value !== "object") return "不存在";
  const item = value as Record<string, unknown>;
  if (entityType === "task") return `“${item.title ?? "未命名"}”，${item.priority === "high" ? "高" : "低"}优先级，状态 ${String(item.status ?? "-")}，截止 ${String(item.dueDate || "未设置")}，改期 ${Array.isArray(item.rescheduleHistory) ? item.rescheduleHistory.length : 0} 条，状态事件 ${Array.isArray(item.statusHistory) ? item.statusHistory.length : 0} 条`;
  if (entityType === "folder") return `“${item.name ?? "未命名"}”，上级 ${String(item.parentId ?? "根目录")}`;
  if (entityType === "worklog") return `${String(item.workDate ?? "-")}，进度 ${item.progressPercent ?? "未设置"}，内容“${compactText(String(item.contentMarkdown ?? ""), 80)}”`;
  return `“${item.name ?? "未命名"}”，${formatImportBytes(Number(item.size) || 0)}，哈希 ${compactIdentifier(String(item.contentHash ?? "无"))}`;
}

function compactText(value: string, length: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > length ? `${normalized.slice(0, length)}…` : normalized || "空";
}

function compactIdentifier(value: string): string {
  return value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function formatImportDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatImportBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function stableValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
  if (value && typeof value === "object") {
    // 与 JSON 序列化语义保持一致：值为 undefined 的键不参与比较，
    // 避免“键存在但值为 undefined”与“键不存在”被误判为不同内容。
    const entries = Object.entries(value as Record<string, unknown>).filter(([, entry]) => entry !== undefined);
    return `{${entries.sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => `${JSON.stringify(key)}:${stableValue(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function showImportProgress(els: Elements): { cancelled(): boolean; setStage(stage: string, message: string): void; lock(): void; close(): void } {
  const stages = [
    ["parse", "解析并校验备份"], ["analyze", "分析身份、修订与冲突"], ["backup", "创建合并前备份"],
    ["write", "写入临时内容"], ["publish", "发布工作区索引"], ["verify", "重新读取并校验"], ["done", "完成"],
  ] as const;
  const rows = stages.map(([key, label]) => {
    const row = document.createElement("li"); row.dataset.importStage = key; row.textContent = label; return row;
  });
  els.importProgressStages.replaceChildren(...rows);
  let wasCancelled = false;
  let locked = false;
  const cancel = () => {
    if (locked) return;
    wasCancelled = true;
    els.importProgressCancel.disabled = true;
    els.importProgressText.textContent = "正在完成当前安全步骤，随后取消。";
  };
  els.importProgressCancel.disabled = false;
  els.importProgressCancel.onclick = cancel;
  const setStage = (stage: string, message: string) => {
    const currentIndex = stages.findIndex(([key]) => key === stage);
    rows.forEach((row, index) => {
      row.classList.toggle("done", index < currentIndex || stage === "done");
      row.classList.toggle("active", index === currentIndex && stage !== "done");
    });
    els.importProgressText.textContent = message;
  };
  setStage("backup", "正在准备合并前备份。");
  els.importProgressDialog.showModal();
  return {
    cancelled: () => wasCancelled,
    setStage,
    lock() { locked = true; els.importProgressCancel.disabled = true; els.importProgressCancel.textContent = "正在完成写入"; },
    close() { els.importProgressCancel.onclick = null; els.importProgressCancel.textContent = "取消导入"; if (els.importProgressDialog.open) els.importProgressDialog.close(); },
  };
}

function affectedTaskIds(plan: MergePlan, selection: ImportCenterResult): Set<string> {
  if (selection.mode === "restore") return new Set(plan.incoming.state.tasks.map((item) => item.id));
  const result = new Set<string>();
  for (const item of plan.items) {
    const decision = selection.decisions[item.key] ?? item.defaultDecision;
    if (decision !== "use-imported" && decision !== "keep-both") continue;
    if (item.entityType === "task") { result.add(item.entityId); continue; }
    if (item.entityType === "worklog") {
      const record = plan.incoming.workLogs.find((entry) => entry.id === item.entityId); if (record) result.add(record.taskId);
    }
    if (item.entityType === "attachment") {
      const attachment = plan.incoming.attachments.find((entry) => entry.id === item.entityId); if (attachment) result.add(attachment.taskId);
    }
  }
  return result;
}

function showImportResult(els: Elements, report: Record<string, unknown>, rollback: () => Promise<boolean>, locate: () => Promise<void>, historical = false): void {
  const applied = typeof report.applied === "number" ? report.applied : undefined;
  const rolledBack = typeof report.rolledBackAt === "string";
  els.importResultText.textContent = rolledBack
    ? `最近一次导入已于 ${formatImportDate(String(report.rolledBackAt))} 回滚；报告仍保留用于核对。`
    : historical
      ? `最近一次导入已通过校验${applied === undefined ? "" : `，共应用 ${applied} 项变化`}。恢复点保存在工作区目录中。`
      : report.mode === "full-restore"
        ? "备份已完整恢复并完成写入校验。你可以下载报告，或在继续编辑前回滚。"
        : `合并已完成并通过写入校验${applied === undefined ? "" : `，共应用 ${applied} 项变化`}。`;
  const close = () => { if (els.importResultDialog.open) els.importResultDialog.close(); };
  els.importResultClose.onclick = close;
  els.importResultDone.onclick = close;
  els.importDownloadReport.onclick = () => downloadBlob(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }), `task-workbench-import-report-${toISODate()}.json`);
  els.importLocateChanges.onclick = async () => { close(); await locate(); };
  els.importRollback.disabled = rolledBack;
  els.importRollback.onclick = async () => {
    els.importRollback.disabled = true;
    try { if (await rollback()) close(); else els.importRollback.disabled = false; }
    catch { els.importRollback.disabled = false; }
  };
  els.importResultDialog.showModal();
}

async function verifyImportedWorkspace(backend: WorkspaceBackend, expected: WorkspaceSnapshot): Promise<void> {
  const actual = await backend.exportSnapshot();
  verifyEntityContent("任务", expected.state.tasks, actual.state.tasks);
  verifyEntityContent("文件夹", expected.state.folders, actual.state.folders);
  verifyEntityContent("工作记录", expected.workLogs, actual.workLogs);
  verifyEntityContent("附件", expected.attachments, actual.attachments);

  const folderIds = new Set(actual.state.folders.map((item) => item.id));
  const taskIds = new Set(actual.state.tasks.map((item) => item.id));
  for (const folder of actual.state.folders) {
    if (folder.parentId !== null && !folderIds.has(folder.parentId)) throw new Error(`文件夹“${folder.name}”引用了不存在的上级，已触发自动回滚。`);
    const depth = getFolderDepth(actual.state.folders, folder.id);
    if (!Number.isFinite(depth) || depth > 4) throw new Error(`文件夹“${folder.name}”的层级结构无效，已触发自动回滚。`);
  }
  for (const task of actual.state.tasks) if (task.folderId !== null && !folderIds.has(task.folderId)) throw new Error(`任务“${task.title}”引用了不存在的文件夹，已触发自动回滚。`);
  for (const record of actual.workLogs) if (!taskIds.has(record.taskId)) throw new Error(`工作记录 ${record.id} 引用了不存在的任务，已触发自动回滚。`);
  for (const attachment of actual.attachments) if (!taskIds.has(attachment.taskId)) throw new Error(`附件“${attachment.name}”引用了不存在的任务，已触发自动回滚。`);

  for (const expectedMeta of expected.attachments) {
    const expectedBlob = expected.attachmentBlobs.get(expectedMeta.id);
    const actualBlob = actual.attachmentBlobs.get(expectedMeta.id);
    if (!expectedBlob || !actualBlob || await hashImportBlob(expectedBlob) !== await hashImportBlob(actualBlob)) {
      throw new Error(`附件“${expectedMeta.name}”的字节内容校验失败，已触发自动回滚。`);
    }
  }
  if (expected.attachmentBlobs.size !== actual.attachmentBlobs.size) throw new Error("附件内容数量校验失败，已触发自动回滚。");

  if (Boolean(expected.metadata) !== Boolean(actual.metadata)) throw new Error("备份版本元数据校验失败，已触发自动回滚。");
  if (expected.metadata && actual.metadata) {
    const expectedMetadata = {
      workspaceId: expected.metadata.workspaceId,
      snapshotId: expected.metadata.snapshotId,
      parentSnapshotId: expected.metadata.parentSnapshotId,
      contentSummary: expected.metadata.contentSummary,
      entityRevisions: expected.metadata.entityRevisions,
      tombstones: expected.metadata.tombstones,
    };
    const actualMetadata = {
      workspaceId: actual.metadata.workspaceId,
      snapshotId: actual.metadata.snapshotId,
      parentSnapshotId: actual.metadata.parentSnapshotId,
      contentSummary: actual.metadata.contentSummary,
      entityRevisions: actual.metadata.entityRevisions,
      tombstones: actual.metadata.tombstones,
    };
    if (stableValue(expectedMetadata) !== stableValue(actualMetadata)) throw new Error("工作区修订与删除元数据校验失败，已触发自动回滚。");
  }
}

function verifyEntityContent(label: string, expected: Array<{ id: string }>, actual: Array<{ id: string }>): void {
  const expectedById = new Map(expected.map((item) => [item.id, item]));
  const actualById = new Map(actual.map((item) => [item.id, item]));
  if (expectedById.size !== expected.length || actualById.size !== actual.length || expectedById.size !== actualById.size) {
    throw new Error(`${label}标识或数量校验失败，已触发自动回滚。`);
  }
  for (const [id, expectedItem] of expectedById) {
    const actualItem = actualById.get(id);
    if (!actualItem || stableValue(expectedItem) !== stableValue(actualItem)) throw new Error(`${label} ${id} 的内容校验失败，已触发自动回滚。`);
  }
}

async function hashImportBlob(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
