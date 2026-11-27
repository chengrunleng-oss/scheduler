import { createApp, nextTick } from "vue";
import { withTimeout } from "./async-timeout.js";
import { loadDirectoryWorkspace } from "./workspace-loader.js";
import App from "./App.vue";
import "./styles/index.css";
import { createDefaultState, createEmptyState, hydrateState } from "./domain.js";
import { LocalDirectoryBackend, MissingWorkspaceIndexError, type WorkspaceDirectoryHandle } from "./local-directory-backend.js";
import { createStore } from "./store.js";
import type { AppState } from "./types.js";
import type { WorkspaceBackend, WorkspaceLoadResult } from "./workspace-backend.js";
import { LegacyBrowserImportReader } from "./workspace-db.js";
import { hasLegacyStateInStorage, loadPreferencesFromStorage, savePreferencesToStorage } from "./storage.js";
import { UnavailableWorkspaceBackend } from "./unavailable-workspace-backend.js";
import { clearWorkspaceDirectoryHandle, loadWorkspaceDirectoryHandle, saveWorkspaceDirectoryHandle } from "./workspace-handle-store.js";
import { createDialogs } from "./ui/dialogs.js";
import { installImageLightbox } from "./ui/lightbox.js";
import { createDragAndDrop } from "./ui/drag-drop.js";
import { bindEvents } from "./ui/events.js";
import { refreshStaticIcons } from "./ui/icons.js";
import { createRenderer } from "./ui/renderer.js";
import { queryElements } from "./ui/selectors.js";
import { createWorkspaceController } from "./ui/workspace.js";
import { refreshRecentActivity } from "./ui/recent-activity.js";
import { createDailySummaryController } from "./ui/daily-summary.js";

createApp(App).mount("#app");
await nextTick();

const els = queryElements();
refreshStaticIcons(document);
const storedPreferences = loadPreferencesFromStorage();
let backend: WorkspaceBackend = new UnavailableWorkspaceBackend();
let storedDirectoryHandle: WorkspaceDirectoryHandle | null = null;
let directoryRecovery: "none" | "permission" | "replace" | "retry" = "none";
let unavailableDirectoryName = "";
let loaded = await backend.loadWorkspace();
let candidate: LocalDirectoryBackend | null = null;
function startupStep(step: string, message: string): void {
  document.documentElement.dataset.workspaceStartupStep = step;
  const loading = els.taskList.querySelector(".board-loading");
  if (loading) loading.textContent = message;
}
try {
  startupStep("settings", "正在读取工作区目录设置…");
  storedDirectoryHandle = await loadWorkspaceDirectoryHandle();
  if (storedDirectoryHandle) {
    candidate = new LocalDirectoryBackend(storedDirectoryHandle);
    startupStep("files", `正在读取本地工作区：${candidate.workspaceName}…`);
    // Native file operations enforce permissions themselves. An advisory query can stall in Edge.
    loaded = await loadDirectoryWorkspace(candidate, (message) => startupStep("files", message));
    backend = candidate;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : "已保存的本地工作区暂时无法读取，请重试。";
  unavailableDirectoryName = storedDirectoryHandle?.name ?? "";
  directoryRecovery = isDirectoryPermissionError(error) ? "permission" : isUnavailableDirectoryHandleError(error) ? "replace" : "retry";
  document.documentElement.dataset.workspaceStartupFailure = document.documentElement.dataset.workspaceStartupStep;
  // A failed read must not retry the same storage to delete the saved handle: that can hang too.
  backend = new UnavailableWorkspaceBackend(message);
  loaded = await backend.loadWorkspace();
} finally {
  if (candidate && backend !== candidate) candidate.close();
}
startupStep("complete", "");
if (!backend.available && storedPreferences) loaded.state = { ...createEmptyState(), preferences: storedPreferences };
if (import.meta.env.DEV) {
  const testGlobals = globalThis as typeof globalThis & {
    __workspaceBackendForTests?: WorkspaceBackend;
    __localDirectoryBackendForTests?: typeof LocalDirectoryBackend;
    __createDefaultStateForTests?: typeof createDefaultState;
  };
  testGlobals.__workspaceBackendForTests = backend;
  testGlobals.__localDirectoryBackendForTests = LocalDirectoryBackend;
  testGlobals.__createDefaultStateForTests = createDefaultState;
}
const store = createStore(hydrateState(loaded.state));
const renderer = createRenderer(els);
const dialogs = createDialogs(els);
updateWorkspaceStorageStatus();
let lastStorageFailureMessage = "";
let lastScheduledState: AppState | null = store.getState();
let currentSave = Promise.resolve(true);
let pendingSaveState: AppState | null = null;
let saveLoop: Promise<boolean> | null = null;
function publishWorkspaceSaveState(state: "saved" | "saving" | "error" | "unavailable"): void {
  document.documentElement.dataset.workspaceSaveState = state;
  document.dispatchEvent(new CustomEvent("workspace-save-state"));
}

publishWorkspaceSaveState(backend.available ? "saved" : "unavailable");

function persistState(): Promise<boolean> {
  const state = store.getState();
  savePreferencesToStorage(state.preferences);
  if (!backend.available) return Promise.resolve(true);
  if (state === lastScheduledState) return currentSave;
  lastScheduledState = state;
  pendingSaveState = state;
  publishWorkspaceSaveState("saving");
  if (!saveLoop) {
    saveLoop = drainWorkspaceSaves().finally(() => { saveLoop = null; });
    currentSave = saveLoop;
  }
  return currentSave;
}

async function drainWorkspaceSaves(): Promise<boolean> {
  let latestSucceeded = true;
  while (pendingSaveState) {
    const state = pendingSaveState;
    pendingSaveState = null;
    try {
      await backend.saveWorkspaceIndex(state);
      latestSucceeded = true;
      lastStorageFailureMessage = "";
    } catch (error) {
      latestSucceeded = false;
      if (lastScheduledState === state) lastScheduledState = null;
      const message = error instanceof Error ? error.message : "本地任务存储不可用。";
      if (message !== lastStorageFailureMessage) {
        lastStorageFailureMessage = message;
        dialogs.toast(message);
      }
    }
  }
  publishWorkspaceSaveState(latestSucceeded ? "saved" : "error");
  return latestSucceeded;
}

const workspace = createWorkspaceController(
  els, store, backend, dialogs, persistState, refreshActivity,
  () => bindings.scheduleWorkspaceViewSave(),
);
const bindings = bindEvents(els, store, dialogs, workspace, backend, persistState, render, refreshActivity, loaded.workspaceId);
createDailySummaryController(els, store, backend, () => bindings.flushWorkspace(), (taskId, workDate, recordId) => bindings.openTask(taskId, "worklog", workDate, recordId));
installImageLightbox();
const dragAndDrop = createDragAndDrop(els.taskList, store, (message) => {
  els.liveRegion.textContent = message;
}, els.folderTree);
store.subscribe((state) => {
  void persistState();
  bindings.reconcileResolutionTimers();
  render();
});

function render(): void {
  bindings.reconcileSelection();
  renderer.render(store.getState(), bindings.getViewState(), store.canUndo(), store.canRedo());
  workspace.syncTaskState();
  dragAndDrop.refresh();
}

// TEST-V08-023：工作记录变化后刷新近期活跃标记。
function refreshActivity(): void {
  void refreshRecentActivity(backend).then(render);
}

bindings.reconcileResolutionTimers();
render();
await bindings.restoreWorkspaceView();
void refreshActivity();
document.documentElement.dataset.appReady = "true";

window.setInterval(() => {
  if (store.getState().tasks.some((task) => task.pendingResolution)) render();
}, 1_000);
window.addEventListener("pagehide", () => { void currentSave.finally(() => backend.close()); }, { once: true });

els.chooseWorkspaceDirectory.addEventListener("click", () => {
  void switchWorkspaceDirectory(false);
});
els.createWorkspaceDirectory.addEventListener("click", () => { void switchWorkspaceDirectory(false, "create"); });
els.openWorkspaceDirectory.addEventListener("click", () => { void switchWorkspaceDirectory(false, "open"); });

els.reauthorizeWorkspaceDirectory.addEventListener("click", () => {
  void switchWorkspaceDirectory(true);
});

// TEST-V10-007：任务区常驻提示上的操作按钮复用侧栏的同一套入口。
els.emptyStateAction.addEventListener("click", () => {
  if ((directoryRecovery === "permission" || directoryRecovery === "retry") && storedDirectoryHandle) els.reauthorizeWorkspaceDirectory.click();
  else if (directoryRecovery === "retry") window.location.reload();
  else els.chooseWorkspaceDirectory.click();
});

els.reselectWorkspaceDirectory.addEventListener("click", () => { void switchWorkspaceDirectory(false); });

async function switchWorkspaceDirectory(reauthorize: boolean, intent: "select" | "create" | "open" = "select"): Promise<void> {
  if (els.chooseWorkspaceDirectory.disabled) return;
  if (!(await flushBeforeBackendSwitch())) return;
  if (!LocalDirectoryBackend.supported()) {
    dialogs.toast("当前浏览器不支持本地目录工作区，请使用最新版 Chrome 或 Edge。");
    return;
  }
  els.chooseWorkspaceDirectory.disabled = true;
  els.createWorkspaceDirectory.disabled = true;
  els.openWorkspaceDirectory.disabled = true;
  els.reauthorizeWorkspaceDirectory.disabled = true;
  els.emptyStateAction.disabled = true;
  els.reselectWorkspaceDirectory.disabled = true;
  let switchingBackend: LocalDirectoryBackend | null = null;
  try {
    let handle: WorkspaceDirectoryHandle;
    if (reauthorize && storedDirectoryHandle) {
      handle = storedDirectoryHandle;
    } else {
      const picker = (window as typeof window & {
        showDirectoryPicker(options?: { id?: string; mode?: "read" | "readwrite" }): Promise<FileSystemDirectoryHandle>;
      }).showDirectoryPicker;
      handle = await picker.call(window, { id: "task-workbench-workspace", mode: "readwrite" }) as WorkspaceDirectoryHandle;
    }
    if (intent === "create") {
      let hasIndex = false;
      try {
        await withTimeout(handle.getFileHandle("workspace.json"), 30_000, "目录读取没有响应，请重试或选择另一个本地目录。");
        hasIndex = true;
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
      }
      if (hasIndex) {
        dialogs.toast(`“${handle.name}”已包含 workspace.json。请点击“打开已有工作区”继续使用其中的数据。`, 10_000);
        return;
      }
    }
    const directoryBackend = new LocalDirectoryBackend(handle);
    switchingBackend = directoryBackend;
    if (reauthorize && !(await withTimeout(directoryBackend.ensurePermission(true), 30_000, "目录授权尚未完成，请取消浏览器中的授权提示后重试，或重新选择原目录。"))) {
      dialogs.toast("未获得目录读写权限，请重新授权原目录或改选本地目录。");
      return;
    }

    const openDirectoryHint = `“${handle.name}”中未找到 workspace.json。已有工作区请选择直接包含该文件的目录；若原目录索引丢失，请从备份恢复。首次使用请点击“创建工作区”并选择独立的空文件夹。当前目录未改动。`;
    let existing: WorkspaceLoadResult;
    try {
      existing = await loadDirectoryWorkspace(directoryBackend, (message) => {
        els.workspaceStorageStatus.textContent = message;
        if (!backend.available) els.emptyStateText.textContent = message;
      });
    } catch (error) {
      if (!reauthorize && error instanceof MissingWorkspaceIndexError) {
        dialogs.toast(intent === "create"
          ? `“${handle.name}”不是空文件夹。请新建并选择一个独立的空文件夹（如 SchedulerData），不要选择下载代码的项目目录。当前目录未改动。`
          : openDirectoryHint, 10_000);
        return;
      }
      throw error;
    }
    if (intent === "open" && !existing.recovered) {
      dialogs.toast(openDirectoryHint, 10_000);
      return;
    }
    if (existing.recovered) {
      if (!(await dialogs.confirm("打开本地工作区", `切换到“${handle.name}”并重新加载其中的任务吗？`))) return;
    } else {
      const setup = await dialogs.chooseWorkspaceSetup(handle.name);
      if (!setup) return;
      if (setup === "import") {
        if (!hasLegacyStateInStorage()) {
          dialogs.toast("没有找到可迁移的旧浏览器任务数据，请创建空工作区。");
          return;
        }
        const legacyBackend = await LegacyBrowserImportReader.open();
        if (!legacyBackend.available) {
          legacyBackend.close();
          dialogs.toast("旧浏览器数据不可读取，请改为创建空工作区。");
          return;
        }
        try {
          const legacyLoaded = await legacyBackend.loadWorkspace();
          if (!legacyLoaded.recovered) {
            dialogs.toast("没有找到可迁移的有效旧浏览器任务数据，请创建空工作区。");
            return;
          }
          await directoryBackend.importSnapshot(await legacyBackend.exportSnapshot());
        } finally {
          legacyBackend.close();
        }
      } else {
        await directoryBackend.importSnapshot({ state: { ...createEmptyState(), preferences: store.getState().preferences }, workLogs: [], attachments: [], attachmentBlobs: new Map() });
      }
    }
    await saveWorkspaceDirectoryHandle(handle);
    window.location.reload();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    if (reauthorize && isUnavailableDirectoryHandleError(error)) {
      unavailableDirectoryName = storedDirectoryHandle?.name ?? unavailableDirectoryName;
      storedDirectoryHandle = null;
      directoryRecovery = "replace";
      await clearWorkspaceDirectoryHandle();
      updateWorkspaceStorageStatus();
      dialogs.toast("原目录已移动、删除或无法恢复，请改选本地目录。旧浏览器数据不会自动作为运行时数据加载。");
      return;
    }
    dialogs.toast(error instanceof Error ? error.message : "本地工作区切换失败，当前数据未更改。");
  } finally {
    switchingBackend?.close();
    els.chooseWorkspaceDirectory.disabled = false;
    els.createWorkspaceDirectory.disabled = false;
    els.openWorkspaceDirectory.disabled = false;
    els.reauthorizeWorkspaceDirectory.disabled = false;
    els.emptyStateAction.disabled = false;
    els.reselectWorkspaceDirectory.disabled = false;
    updateWorkspaceStorageStatus();
  }
}

function updateWorkspaceStorageStatus(): void {
  const localBackend = backend instanceof LocalDirectoryBackend ? backend : null;
  const local = Boolean(localBackend);
  const firstVisit = !local && directoryRecovery === "none";
  els.workspaceWelcome.hidden = !firstVisit;
  els.reselectWorkspaceDirectory.hidden = local || !storedDirectoryHandle || !["permission", "retry"].includes(directoryRecovery);
  const statusText = local
    ? `本地目录：${localBackend!.workspaceName}`
    : directoryRecovery === "permission" && storedDirectoryHandle
      ? `需要重新授权：${storedDirectoryHandle.name}`
      : directoryRecovery === "replace" && unavailableDirectoryName
        ? `原工作区不可用：${unavailableDirectoryName}`
      : backend.errorMessage || "尚未选择本地工作区";
  els.workspaceStorageStatus.textContent = statusText;
  // TEST-V10-007：工作区不可用时任务区给出常驻提示与操作入口，而不是只弹一次 toast。
  if (local) {
    els.emptyStateTitle.textContent = "没有匹配的任务";
    els.emptyStateText.textContent = "调整筛选条件，或新建一项任务。";
    els.emptyStateAction.hidden = true;
    els.emptyStateAction.textContent = "";
  } else {
    els.emptyStateTitle.textContent = firstVisit ? "开始使用任务工作台" : directoryRecovery === "retry" ? "暂时无法读取工作区" : directoryRecovery === "permission" ? "需要重新授权本地目录" : "本地工作区不可用";
    els.emptyStateText.textContent = statusText;
    els.emptyStateAction.hidden = false;
    els.emptyStateAction.textContent = directoryRecovery === "retry" ? (storedDirectoryHandle ? "重试打开原目录" : "重试读取工作区") : directoryRecovery === "permission" ? "重新授权原目录" : "选择本地目录";
  }
  els.workspaceStorageIndicator.classList.toggle("local", local);
  els.workspaceStorageIndicator.classList.toggle("attention", directoryRecovery !== "none");
  document.documentElement.dataset.workspaceWritable = String(local);
  const directoryAction = directoryRecovery === "replace" ? "改选本地目录" : local ? "切换本地目录" : "选择本地目录";
  els.chooseWorkspaceDirectory.querySelector("span")!.textContent = directoryAction;
  els.chooseWorkspaceDirectory.title = directoryAction;
  els.chooseWorkspaceDirectory.setAttribute("aria-label", directoryAction);
  els.reauthorizeWorkspaceDirectory.hidden = !["permission", "retry"].includes(directoryRecovery) || !storedDirectoryHandle;
  const recoverDirectoryAction = directoryRecovery === "retry" ? "重试打开原目录" : "重新授权原目录";
  els.reauthorizeWorkspaceDirectory.querySelector("span")!.textContent = recoverDirectoryAction;
  els.reauthorizeWorkspaceDirectory.title = recoverDirectoryAction;
  els.reauthorizeWorkspaceDirectory.setAttribute("aria-label", recoverDirectoryAction);
  for (const control of [els.exportData, els.importData, els.importHistory, els.undoAction, els.redoAction, els.newTaskAction, els.dailySummaryAction]) {
    control.disabled = !local;
    control.setAttribute("aria-disabled", String(!local));
  }
  [...document.querySelectorAll<HTMLButtonElement>(".create-task-action, .create-folder-action")]
    .forEach((control) => updateWorkspaceRequiredControl(control, local));
}

function updateWorkspaceRequiredControl(control: HTMLButtonElement, workspaceWritable: boolean): void {
  control.dataset.workspaceAvailableTitle ??= control.title;
  const constrained = control.dataset.workspaceConstraintDisabled === "true";
  const disabled = !workspaceWritable || constrained;
  control.disabled = disabled;
  control.setAttribute("aria-disabled", String(disabled));
  control.title = workspaceWritable ? control.dataset.workspaceAvailableTitle : "请先选择本地工作区目录";
}

async function flushBeforeBackendSwitch(): Promise<boolean> {
  if (!(await bindings.flushWorkspace()) || !(await currentSave)) {
    dialogs.toast("仍有内容未保存，工作区切换已取消。");
    return false;
  }
  return true;
}

let externalChangeNotified = false;
window.addEventListener("workspace-external-change", () => {
  if (externalChangeNotified || !(backend instanceof LocalDirectoryBackend)) return;
  externalChangeNotified = true;
  dialogs.toast("本地工作区已在另一个标签页更新，请刷新页面后继续编辑。");
});

if (loaded.message) {
  dialogs.toast(loaded.message);
} else if (backend.errorMessage) {
  dialogs.toast(backend.errorMessage);
}

function isDirectoryPermissionError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "NotAllowedError" || error.name === "SecurityError"
    : error instanceof Error && error.message.includes("重新授权");
}

function isUnavailableDirectoryHandleError(error: unknown): boolean {
  return error instanceof Error && ["NotFoundError", "InvalidStateError"].includes(error.name);
}
