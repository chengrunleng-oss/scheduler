import {
  folderComparator,
  getFolderDepth,
  getFolderDescendantIds,
  getFolderPath,
  getSelectedFolderIds,
  getTaskSortOptions,
  isBoardGroupExpanded,
  isDueOrOverdue,
  isOverdue,
  MAX_FOLDER_DEPTH,
  overdueDays,
  PRIORITY_LABELS,
  resolveDefaultDueDate,
  selectVisibleTasks,
  STATUS_LABELS,
  taskComparator,
  toISODate,
} from "../domain.js";
import type { AppState, BoardGroup, Folder, InterfaceStyle, Priority, Task, ThemeMode, WorkspaceTab } from "../types.js";
import { FOLDER_PANEL_WIDTH, SIDEBAR_WIDTH_DEFAULT, WORKSPACE_BOARD_MIN, WORKSPACE_WIDTH_DEFAULT, clampSidebarWidth, clampWorkspaceWidth, clampZoomDocWidth, folderPanelReservation, workspaceSizeBounds } from "../workspace-size.js";
import { createElement, setHidden } from "./dom.js";
import { icon, type IconName } from "./icons.js";
import { computeRecentActivitySets, setRecentWorklogDays } from "./recent-activity.js";
import type { Elements } from "./selectors.js";

export interface InlineCreateState {
  kind: "task" | "folder";
  folderId: string | null;
  draftTitle?: string;
  draftPriority?: Priority;
  draftDueDate?: string;
}

export interface ViewState {
  query: string;
  selectedTaskId: string | null;
  detailPanelOpen: boolean;
  detailDirty: boolean;
  overviewSaveState?: "saved" | "dirty" | "saving" | "error";
  quickFilter?: "all" | "today" | "unscheduled";
  tagFilter?: string;
  workspaceTab: WorkspaceTab;
  inlineCreate: InlineCreateState | null;
  flashTaskId: string | null;
}

export interface Renderer {
  render(state: AppState, view: ViewState, canUndo: boolean, canRedo: boolean): void;
}

// TEST-V08-023：每次渲染前更新，供任务节点与文件夹标题读取。
let recentActivitySets: { tasks: Set<string>; folders: Set<string> } = { tasks: new Set(), folders: new Set() };

export function createRenderer(els: Elements): Renderer {
  return {
    render(state, view, canUndo, canRedo) {
      applyTheme(state.preferences.theme);
      applyInterfaceStyle(state.preferences.interfaceStyle);
      setRecentWorklogDays(state.preferences.recentWorklogDays);
      recentActivitySets = computeRecentActivitySets(state.tasks, state.folders);
      renderControls(state, view, canUndo, canRedo);
      renderMetrics(state);
      renderFolderControls(state);
      renderTasks(state, view);
      renderDetail(state, view);
    },
  };

  function renderControls(state: AppState, view: ViewState, canUndo: boolean, canRedo: boolean): void {
    els.statusFilters.forEach((item) => {
      const active = item.dataset.filter === state.preferences.activeStatusFilter;
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    const sortOptions = getTaskSortOptions(state.preferences.viewMode);
    els.sortToggles.forEach((item) => {
      const active = item.dataset.sort === "priority" ? sortOptions.priority : sortOptions.dueDate;
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    els.sortPrecedence.value = sortOptions.first;
    setHidden(els.sortPrecedenceWrap, !sortOptions.priority || !sortOptions.dueDate);
    els.quickFilters.forEach((item) => {
      const active = item.dataset.quickFilter === (view.quickFilter ?? "all");
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    const filters = [
      view.query ? `搜索“${view.query}”` : "",
      view.quickFilter === "today" ? "今天与逾期" : view.quickFilter === "unscheduled" ? "未排期" : "",
      state.preferences.activeStatusFilter !== "all" ? STATUS_LABELS[state.preferences.activeStatusFilter] : "",
    ].filter(Boolean);
    setHidden(els.activeFilters, !view.tagFilter && filters.length === 0);
    setHidden(els.activeTagFilter, !view.tagFilter);
    els.activeTagFilter.textContent = view.tagFilter ? `#${view.tagFilter}` : "";
    els.activeFilterSummary.textContent = filters.join(" · ");
    els.newTaskAction.disabled = document.documentElement.dataset.workspaceWritable !== "true";
    els.dailySummaryAction.disabled = document.documentElement.dataset.workspaceWritable !== "true";
    els.themeSystem.checked = state.preferences.theme === "system";
    els.interfaceStyles.forEach((item) => {
      const active = item.dataset.styleValue === state.preferences.interfaceStyle;
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    els.defaultDueDate.value = state.preferences.defaultTaskDueDate;
    els.defaultPriority.value = state.preferences.defaultTaskPriority;
    els.recentWorklogDays.value = String(state.preferences.recentWorklogDays);
  els.showTaskNotesInList.checked = state.preferences.showTaskNotesInList;
    // TEST-V10-013：宽度区间由 workspaceSizeBounds 统一计算，并写入 CSS 变量供 clamp() 使用。
    // 视口变化时 renderer 会重新钳制显示宽度；用户偏好本身保留，窗口变大后自动恢复。
    // TEST-V10-027/028：侧栏宽度（设置抽屉）写进 --sidebar-user-width；抽屉是覆盖层、不占布局宽度，
    // 但主面板里的文件夹列与任务列表同属第一轨，必须一起预留，否则任务列表会被压到 420px 以下。
    const preferredSidebarWidth = Number.isFinite(state.preferences.sidebarWidth) ? state.preferences.sidebarWidth : SIDEBAR_WIDTH_DEFAULT;
    document.documentElement.style.setProperty("--sidebar-user-width", `${clampSidebarWidth(preferredSidebarWidth, window.innerWidth)}px`);
    const folderReservation = folderPanelReservation(window.innerWidth, els.workspace.classList.contains("folder-panel-collapsed"));
    document.documentElement.style.setProperty("--folder-panel-width", `${FOLDER_PANEL_WIDTH}px`);
    document.documentElement.style.setProperty("--board-min", `${WORKSPACE_BOARD_MIN + folderReservation}px`);
    const bounds = workspaceSizeBounds(window.innerWidth, 0, folderReservation);
    document.documentElement.style.setProperty("--workspace-min", `${bounds.min}px`);
    document.documentElement.style.setProperty("--workspace-max", `${bounds.max}px`);
    const preferredWorkspaceWidth = Number.isFinite(state.preferences.workspaceWidth) ? state.preferences.workspaceWidth : WORKSPACE_WIDTH_DEFAULT;
    document.documentElement.style.setProperty("--workspace-width", `${clampWorkspaceWidth(preferredWorkspaceWidth, window.innerWidth, 0, folderReservation)}px`);
    // TEST-V10-017：放大视图文档列宽度（左右边界拖动，CSS 里再用 max(26px,…) 限制不超出视口）。
    document.documentElement.style.setProperty("--zoom-doc-width", `${clampZoomDocWidth(state.preferences.zoomDocWidth)}px`);
    const workspaceOpen = view.detailPanelOpen && Boolean(view.selectedTaskId);
    els.appShell.classList.toggle("workspace-open", workspaceOpen);
    els.undoAction.disabled = !canUndo;
    els.redoAction.disabled = !canRedo;
    els.dragHint.textContent = state.preferences.viewMode !== "tree_manual" ? "可拖到文件夹；调整行顺序请关闭排序" : "拖动任务或文件夹可移动，拖到同级边缘可排序";
    els.dragHint.classList.remove("is-disabled");
    const scopeLabel = describeFolderSelection(state);
    els.workspaceTitle.textContent = scopeLabel;
    els.workspaceTitle.title = scopeLabel;
    els.searchInput.placeholder = `搜索${scopeLabel}的标题、说明、标签或状态`;
    els.searchInput.setAttribute("aria-label", `搜索${scopeLabel}的任务`);
    els.clearFolderSelection.disabled = getSelectedFolderIds(state.folders, state.preferences.folderScope).size === 0;
  }

  function renderMetrics(state: AppState): void {
    const today = toISODate();
    els.metricActive.textContent = String(state.tasks.filter((task) => task.status === "active").length);
    els.metricCompleted.textContent = String(state.tasks.filter((task) => task.status === "completed").length);
    els.metricDiscarded.textContent = String(state.tasks.filter((task) => task.status === "discarded").length);
    els.metricDue.textContent = String(state.tasks.filter((task) => isDueOrOverdue(task, today)).length);
  }

  function renderFolderControls(state: AppState): void {
    renderFolderTree(state, els.folderTree);
  }

  function renderTasks(state: AppState, view: ViewState): void {
    const visibleTasks = selectVisibleTasks(state, view.query, { quickFilter: view.quickFilter ?? "all", tagFilter: view.tagFilter ?? "" });
    els.taskList.replaceChildren();
    renderTreeView(state, visibleTasks, view, els.taskList);
    const noFoldersSelected = getSelectedFolderIds(state.folders, state.preferences.folderScope).size === 0;
    els.emptyStateTitle.textContent = noFoldersSelected ? "尚未选择文件夹" : "没有匹配的任务";
    els.emptyStateText.textContent = noFoldersSelected ? "在左侧勾选文件夹或根目录任务，再搜索和查看任务。" : "调整当前范围内的筛选条件，或新建一项任务。";
    setHidden(els.emptyState, visibleTasks.length > 0);
    requestAnimationFrame(() => {
      els.taskList.querySelector<HTMLInputElement>(".inline-create input[name='title']")?.focus();
    });
  }

  function renderDetail(state: AppState, view: ViewState): void {
    const task = state.tasks.find((item) => item.id === view.selectedTaskId);
    setHidden(els.detailEmpty, Boolean(task));
    setHidden(els.workspaceContent, !task);
    setHidden(els.workspaceTabs, !task);
    els.taskDetail.classList.toggle("is-open", Boolean(task) && view.detailPanelOpen);
    els.workspaceTabButtons.forEach((button) => {
      const active = button.dataset.workspaceTab === view.workspaceTab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });
    els.workspacePanels.forEach((panel) => {
      const active = panel.id === `${view.workspaceTab}Panel`;
      panel.classList.toggle("active", active);
      setHidden(panel, !active);
    });
    if (!task) return;
    fillFolderSelect(els.detailFolder, state.folders, view.detailDirty ? els.detailFolder.value : task.folderId ?? "", "根目录");
    els.detailStatusBadge.className = `detail-status ${task.status}${task.pendingResolution ? " pending" : ""}`;
    els.detailStatusBadge.textContent = task.pendingResolution ? `${STATUS_LABELS[task.status]} · 等待确认` : STATUS_LABELS[task.status];
    const overviewSaveState = view.overviewSaveState ?? (view.detailDirty ? "dirty" : "saved");
    els.overviewSaveStatus.textContent = ({ dirty: "未保存", saving: "保存中…", error: "保存失败，请重试", saved: "已保存到本地" })[overviewSaveState];
    els.overviewSaveStatus.className = `save-status ${overviewSaveState}`;
    setHidden(els.timelineSection, task.rescheduleHistory.length + task.statusHistory.length === 0);
    renderTimeline(task, els.rescheduleTimeline);
    // Render the local priority choice immediately, including while autosave is pending.
    const highPriority = (view.detailDirty ? els.detailPrioritySwitch.dataset.priority : task.priority) === "high";
    els.detailPrioritySwitch.dataset.priority = highPriority ? "high" : "low";
    els.detailPrioritySwitch.setAttribute("aria-checked", String(highPriority));
    els.detailPrioritySwitch.classList.toggle("is-high", highPriority);
    els.detailPrioritySwitch.querySelector(".priority-switch-text")!.textContent = highPriority ? "高优先级" : "普通优先级";
    if (view.detailDirty) return;
    // TEST-V08-018：正在编辑（聚焦中）的字段不被重绘覆盖，避免保存规范化后
    // 的值把用户刚敲入的空格/回车抹掉。
    const writeIfNotEditing = (field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
      if (document.activeElement !== field) field.value = value;
    };
    writeIfNotEditing(els.detailTitle, task.title);
    writeIfNotEditing(els.detailNotes, task.notes);
    // TEST-V10-043：标签建议来自已有标签，避免同义标签手打不一致。
    const tags = [...new Set(state.tasks.map((item) => item.tag.trim()).filter(Boolean))].slice(0, 20);
    els.detailTagOptions.replaceChildren(...tags.map((tag) => {
      const option = document.createElement("option");
      option.value = tag;
      return option;
    }));
    writeIfNotEditing(els.detailFolder, task.folderId ?? "");
    writeIfNotEditing(els.detailDueDate, task.dueDate);
    writeIfNotEditing(els.detailTag, task.tag);
    writeIfNotEditing(els.detailRescheduleReason, "");
    els.detailCreatedAt.textContent = formatDateTime(task.createdAt);
    els.detailUpdatedAt.textContent = formatDateTime(task.updatedAt);
  }
}

function renderFolderTree(state: AppState, container: HTMLElement): void {
  container.replaceChildren();
  const selectedIds = getSelectedFolderIds(state.folders, state.preferences.folderScope);
  const allIds = new Set(["root", ...state.folders.map((folder) => folder.id)]);
  container.append(
    createScopeRow("all", "全选", state.tasks.length, selectionState(allIds, selectedIds), "Folder"),
    createScopeRow("root", "根目录任务", state.tasks.filter((task) => task.folderId === null).length, selectedIds.has("root") ? "true" : "false", "ListPlus"),
  );
  const childrenByParent = groupFoldersByParent(state);
  const appendFolder = (folder: Folder, depth: number) => {
    const children = childrenByParent.get(folder.id) ?? [];
    const navCollapsed = state.preferences.navigationCollapsedFolders.includes(folder.id);
    const descendantIds = getFolderDescendantIds(state.folders, folder.id);
    const checked = selectionState(new Set([folder.id, ...descendantIds]), selectedIds);
    const count = state.tasks.filter((task) => task.folderId === folder.id || Boolean(task.folderId && descendantIds.has(task.folderId))).length;
    const row = createElement("div", { className: `folder-row${checked === "true" ? " selected" : checked === "mixed" ? " partially-selected" : ""}` });
    row.dataset.folderDropId = folder.id;
    row.style.setProperty("--depth", String(depth));
    const toggle = iconButton("toggle-navigation-folder", navCollapsed ? "ChevronRight" : "ChevronDown", navCollapsed ? "展开导航文件夹" : "折叠导航文件夹", "folder-toggle");
    toggle.dataset.folderId = folder.id;
    toggle.disabled = children.length === 0;
    const name = createElement("button", { className: "folder-name", title: `${getFolderPath(state.folders, folder.id)}（包含子文件夹）` });
    name.type = "button";
    name.dataset.action = "select-folder";
    name.dataset.folderId = folder.id;
    name.setAttribute("role", "checkbox");
    name.setAttribute("aria-checked", checked);
    name.setAttribute("aria-label", folder.name);
    const check = createElement("span", { className: "folder-check" });
    check.setAttribute("aria-hidden", "true");
    name.append(check, icon("Folder", 16), createElement("span", { className: "folder-label", text: folder.name }), createElement("span", { className: "folder-count", text: String(count) }));
    // TEST-V10-029：文件夹面板只做导航——行内只保留「折叠 + 图标/名称/计数」，
    // 新建任务 / 新建子文件夹 / 重命名 / 删除 一律回主面板的任务树标题（那里本来就有）。
    row.append(toggle, name);
    container.append(row);
    if (!navCollapsed) for (const child of children) appendFolder(child, depth + 1);
  };
  for (const folder of childrenByParent.get(null) ?? []) appendFolder(folder, 0);
}

function selectionState(ids: Set<string>, selectedIds: Set<string>): "true" | "false" | "mixed" {
  const selectedCount = [...ids].filter((id) => selectedIds.has(id)).length;
  return selectedCount === ids.size ? "true" : selectedCount === 0 ? "false" : "mixed";
}

function describeFolderSelection(state: AppState): string {
  if (state.preferences.folderScope === "all") return "全部任务";
  const selectedIds = getSelectedFolderIds(state.folders, state.preferences.folderScope);
  if (!selectedIds.size) return "未选择文件夹";
  const labels = [...selectedIds].map((id) => id === "root" ? "根目录任务" : state.folders.find((folder) => folder.id === id)?.name ?? "").filter(Boolean);
  return labels.length <= 2 ? labels.join("、") : `${labels[0]}等 ${labels.length} 个目录`;
}

function createScopeRow(scope: "all" | "root", label: string, count: number, checked: "true" | "false" | "mixed", iconName: IconName): HTMLElement {
  const row = createElement("div", { className: `folder-row root-folder-row${checked === "true" ? " selected" : checked === "mixed" ? " partially-selected" : ""}` });
  if (scope === "root") row.dataset.folderDropId = "root";
  const button = createElement("button", { className: "folder-name", title: label });
  button.type = "button";
  button.dataset.action = "select-folder";
  button.dataset.folderId = scope;
  button.setAttribute("role", "checkbox");
  button.setAttribute("aria-checked", checked);
  button.setAttribute("aria-label", label);
  const check = createElement("span", { className: "folder-check" });
  check.setAttribute("aria-hidden", "true");
  button.append(check, icon(iconName, 16), createElement("span", { className: "folder-label", text: label }), createElement("span", { className: "folder-count", text: String(count) }));
  row.append(createElement("span", { className: "folder-toggle-spacer" }), button);
  return row;
}

function renderTreeView(state: AppState, visibleTasks: Task[], view: ViewState, container: HTMLElement): void {
  const selectedIds = getSelectedFolderIds(state.folders, state.preferences.folderScope);
  if (!selectedIds.size) return;
  const childrenByParent = groupFoldersByParent(state);
  const includedIds = new Set(selectedIds);
  for (const selectedId of selectedIds) {
    let parentId = state.folders.find((folder) => folder.id === selectedId)?.parentId;
    while (parentId && !includedIds.has(parentId)) {
      includedIds.add(parentId);
      parentId = state.folders.find((folder) => folder.id === parentId)?.parentId;
    }
  }
  const hasTaskFilters = Boolean(view.query || view.tagFilter || (view.quickFilter && view.quickFilter !== "all") || state.preferences.activeStatusFilter !== "all");
  const showEmpty = !hasTaskFilters;
  const appendContainer = (folder: Folder | null, depth: number, parent: HTMLElement, includeRootFolders = false) => {
    const folderId = folder?.id ?? null;
    if (folder && !includedIds.has(folder.id)) return;
    const descendants = folder ? getFolderDescendantIds(state.folders, folder.id) : new Set<string>();
    const direct = selectedIds.has(folderId ?? "root") ? visibleTasks.filter((task) => task.folderId === folderId) : [];
    const branchCount = folder
      ? visibleTasks.filter((task) => task.folderId === folder.id || Boolean(task.folderId && descendants.has(task.folderId))).length
      : includeRootFolders ? visibleTasks.length : direct.length;
    if (!showEmpty && branchCount === 0 && view.inlineCreate?.folderId !== folderId) return;
    const sortableCount = direct.filter((task) => task.status === "active" && !isOverdue(task)).length;
    const heading = createTreeHeading(state, folder, branchCount, sortableCount, depth, true);
    const layer = folder ? Math.max(1, Math.min(4, getFolderDepth(state.folders, folder.id))) : 0;
    const branch = createElement("section", { className: `tree-container tree-depth-${layer}${folder ? " folder-container" : " root-container"}` });
    branch.dataset.treeFolderId = folderId ?? "root";
    branch.style.setProperty("--tree-depth", String(depth));
    const contents = createElement("div", { className: "tree-container-contents" });
    if (folder?.collapsed) contents.hidden = true;
    branch.append(heading, contents);
    parent.append(branch);
    if (folder && view.inlineCreate?.folderId === folderId) contents.append(createInlineForm(state, view.inlineCreate));
    // TEST-V10-038：子文件夹属于「父目录的下一层」，排在父目录内容最前面——
    // 否则它会落在「待处理」分组标题下面，看起来像待处理分组里的条目。
    if (folder) for (const child of childrenByParent.get(folder.id) ?? []) appendContainer(child, depth + 1, contents);
    else if (includeRootFolders) for (const child of childrenByParent.get(null) ?? []) appendContainer(child, depth, contents);
    renderDirectTasks(state, direct, view, folderId, depth + 1, contents);
    if (!view.query && state.preferences.activeStatusFilter === "all") renderHandledSections(state, direct, view, folderId, depth + 1, contents);
  };
  appendContainer(null, 0, container, true);
  if (view.inlineCreate?.folderId === null) container.append(createInlineForm(state, view.inlineCreate));
  if (selectedIds.has("root")) container.append(createRootCreateActions());
}

function createTreeHeading(state: AppState, folder: Folder | null, count: number, sortableCount: number, depth: number, draggable: boolean): HTMLElement {
  const folderId = folder?.id ?? null;
  const recent = folder ? recentActivitySets.folders.has(folder.id) : false;
  const heading = createElement("div", { className: `group-heading tree-group-heading${recent ? " activity-recent" : ""}` });
  heading.style.setProperty("--group-depth", String(depth));
  heading.dataset.dropFolderId = folderId ?? "root";
  if (recent) heading.title = "该文件夹内近期有工作记录";
  if (folder) {
    // TEST-V09-007：文件夹拖拽手柄（专用 GripVertical，避免与表头折叠/点击冲突）。
    const handle = iconButton("drag-folder", "GripVertical", "拖动文件夹", "folder-drag-handle");
    handle.disabled = !draggable;
    handle.dataset.folderId = folder.id;
    heading.append(handle);
    const toggle = iconButton("toggle-folder", folder.collapsed ? "ChevronRight" : "ChevronDown", folder.collapsed ? "展开文件夹" : "折叠文件夹", "folder-toggle");
    toggle.dataset.folderId = folder.id;
    heading.append(toggle);
    // TEST-V08-011：整个文件夹头部都可点击切换展开/折叠（按钮以外的区域）。
    heading.dataset.toggleFolderId = folder.id;
    heading.title = folder.collapsed ? "展开文件夹" : "折叠文件夹";
  } else heading.append(createElement("span", { className: "folder-toggle-spacer" }));
  const label = createElement("strong", { text: folder?.name ?? "根目录" });
  heading.append(icon("Folder", 16), label, createElement("span", { className: "group-count", text: String(count) }));
  const actions = createElement("span", { className: "group-actions" });
  if (folder) {
    const addTask = iconButton("start-inline-task", "ListPlus", "在此处新建任务", "group-action create-task-action");
    disableWithoutWorkspace(addTask);
    addTask.dataset.folderId = folder.id;
    const addFolder = iconButton("start-inline-folder", "FolderPlus", "新建子文件夹", "group-action create-folder-action");
    addFolder.dataset.folderId = folder.id;
    addFolder.disabled = getFolderDepth(state.folders, folder.id) >= MAX_FOLDER_DEPTH;
    disableWithoutWorkspace(addFolder);
    actions.append(addTask, addFolder, createFolderMenu(folder));
  }
  if (sortableCount >= 2 && state.preferences.viewMode === "tree_manual") {
    const suggest = iconButton("suggest-order", "CalendarPlus", "建议按截止日期整理", "group-action");
    suggest.dataset.folderId = folderId ?? "root";
    actions.append(suggest);
  }
  if (actions.childElementCount) heading.append(actions);
  return heading;
}

function createFolderMenu(folder: Folder): HTMLElement {
  const menu = createElement("details", { className: "folder-menu" });
  const trigger = createElement("summary", { className: "group-action folder-menu-trigger", title: `管理“${folder.name}”` });
  trigger.setAttribute("aria-label", `管理文件夹“${folder.name}”`);
  trigger.append(icon("MoreHorizontal"));
  const popup = createElement("div", { className: "folder-menu-popup" });
  const items = [
    ["rename-folder", "Pencil", "重命名"],
    ["move-folder", "FolderInput", "移动"],
    ["delete-folder", "Trash2", "删除"],
  ] as const;
  for (const [action, iconName, label] of items) {
    const button = createElement("button", { className: `folder-menu-item${action === "delete-folder" ? " danger" : ""}` });
    button.type = "button";
    button.dataset.action = action;
    button.dataset.folderId = folder.id;
    button.append(icon(iconName, 16), document.createTextNode(label));
    popup.append(button);
  }
  menu.append(trigger, popup);
  return menu;
}

function createRootCreateActions(): HTMLElement {
  const row = createElement("div", { className: "root-create-actions" });
  const addTask = iconButton("start-inline-task", "ListPlus", "新建根目录任务", "root-create-button create-task-action");
  disableWithoutWorkspace(addTask);
  addTask.dataset.folderId = "root";
  addTask.append(createElement("span", { text: "新建任务" }));
  const addFolder = iconButton("start-inline-folder", "FolderPlus", "新建根文件夹", "root-create-button create-folder-action");
  disableWithoutWorkspace(addFolder);
  addFolder.dataset.folderId = "root";
  addFolder.append(createElement("span", { text: "新建文件夹" }));
  row.append(addTask, addFolder);
  return row;
}

function disableWithoutWorkspace(button: HTMLButtonElement): void {
  button.dataset.workspaceAvailableTitle = button.title;
  button.dataset.workspaceConstraintDisabled = String(button.disabled);
  if (document.documentElement.dataset.workspaceWritable === "true") {
    button.setAttribute("aria-disabled", String(button.disabled));
    return;
  }
  button.disabled = true;
  button.setAttribute("aria-disabled", "true");
  button.title = "请先选择本地工作区目录";
}

function createInlineForm(state: AppState, inline: InlineCreateState): HTMLElement {
  const form = createElement("form", { className: `inline-create ${inline.kind}` });
  form.dataset.inlineKind = inline.kind;
  form.dataset.folderId = inline.folderId ?? "root";
  const input = document.createElement("input");
  input.name = "title";
  input.maxLength = inline.kind === "task" ? 180 : 48;
  input.placeholder = inline.kind === "task" ? "输入任务名称" : "输入文件夹名称";
  input.required = true;
  input.value = inline.draftTitle ?? "";
  form.append(input);
  if (inline.kind === "task") {
    const priority = document.createElement("select");
    priority.name = "priority";
    priority.append(new Option("高", "high"), new Option("低", "low"));
    priority.value = inline.draftPriority ?? state.preferences.defaultTaskPriority;
    const dueDate = document.createElement("input");
    dueDate.type = "date";
    dueDate.name = "dueDate";
    dueDate.value = inline.draftDueDate ?? resolveDefaultDueDate(state.preferences.defaultTaskDueDate);
    form.append(priority, dueDate);
  }
  const save = iconButton("save-inline", "Check", inline.kind === "task" ? "保存任务" : "保存文件夹");
  save.type = "submit";
  form.append(save, iconButton("cancel-inline", "X", "取消"));
  return form;
}

function renderDirectTasks(state: AppState, tasks: Task[], view: ViewState, folderId: string | null, depth: number, container: HTMLElement): void {
  if (view.query) {
    for (const task of [...tasks].sort(taskComparator(state.preferences.viewMode))) container.append(createTaskNode(task, state, view, depth, true, task.priority));
    return;
  }
  // TEST-V10-037：只看「已完成 / 不再需要」时保持平铺列表，但同样保留优先级配色。
  if (state.preferences.activeStatusFilter === "completed" || state.preferences.activeStatusFilter === "discarded") {
    const compare = state.preferences.viewMode === "tree_manual" ? (a: Task, b: Task) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0) : taskComparator(state.preferences.viewMode);
    for (const task of [...tasks].sort(compare)) {
      container.append(createTaskNode(task, state, view, depth, true, task.priority));
    }
    return;
  }
  renderPendingGroup(state, tasks, view, folderId, depth, container);
}

function createPriorityDivider(folderId: string | null, draggable: boolean): HTMLElement {
  const divider = createElement("div", { className: `priority-divider${draggable ? " is-draggable" : ""}` });
  divider.dataset.dividerFolderId = folderId ?? "root";
  divider.tabIndex = draggable ? 0 : -1;
  divider.setAttribute("role", "separator");
  divider.setAttribute("aria-label", "调整高优先级和低优先级分界");
  divider.title = "拖动调整优先级分界";
  const threshold = createElement("span", { className: "priority-threshold" });
  threshold.append(
    createElement("span", { className: "priority-threshold-high" }),
    createElement("span", { className: "priority-threshold-low" }),
    icon("GripHorizontal", 16),
  );
  divider.append(threshold);
  return divider;
}

// TEST-V10-037：任务树里每个文件夹的条目分成三个可折叠分组——待处理 / 已处理 / 不再需要。
// 待处理里保留原有的「逾期 / 高优先级 / 分隔条 / 低优先级」结构；已处理与不再需要各自独立折叠，
// 并且沿用待处理区的优先级配色（priority-band-high/low），不再被「已完成 / 不再需要」的状态色覆盖。
// TEST-V10-041：只有当文件夹里还存在已处理 / 不再需要分组、或待处理被折叠时，才显示「待处理」标题——
// 否则文件夹标题本身已经足够，多一行标题只是噪音。
function renderPendingGroup(state: AppState, tasks: Task[], view: ViewState, folderId: string | null, depth: number, container: HTMLElement): void {
  const today = toISODate();
  const dragEnabled = true;
  // 撤销窗口内的条目状态已是目标状态，但仍要留在待处理分组里（否则「8 秒内可撤销」的行会消失）。
  const pending = tasks.filter((task) => task.status === "active" || Boolean(task.pendingResolution));
  // 空分组不渲染，避免每个文件夹都挂一条「待处理 0」。
  if (!pending.length) return;
  const containerId = folderId ?? "root";
  const expanded = isBoardGroupExpanded(state.preferences.expandedHandledContainers, containerId, "pending");
  const siblingGroups = tasks.filter((task) => task.status !== "active" && !task.pendingResolution).length;
  // 折叠态必须有标题（否则没有展开入口）；有兄弟分组时也保留标题，让三个分组并列一致。
  if (siblingGroups > 0 || !expanded) {
    container.append(createBoardGroupHeading("待处理", pending.length, expanded, containerId, "pending"));
  }
  if (!expanded) return;
  if (state.preferences.viewMode !== "tree_manual") {
    for (const task of [...pending].sort(taskComparator(state.preferences.viewMode))) {
      container.append(createTaskNode(task, state, view, depth, dragEnabled, task.priority));
    }
    return;
  }
  const overdue = pending.filter((task) => isOverdue(task, today)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (overdue.length) {
    container.append(createSubheading("逾期", overdue.length, "overdue-heading"));
    for (const task of overdue) container.append(createTaskNode(task, state, view, depth, dragEnabled, task.priority));
  }
  const waiting = pending.filter((task) => Boolean(task.pendingResolution) && !isOverdue(task, today));
  const ordinary = pending.filter((task) => !task.pendingResolution && !isOverdue(task, today));
  const high = [...ordinary.filter((task) => task.priority === "high"), ...waiting.filter((task) => task.priority === "high")].sort(stableTaskOrder);
  const low = [...ordinary.filter((task) => task.priority === "low"), ...waiting.filter((task) => task.priority === "low")].sort(stableTaskOrder);
  for (const task of high) container.append(createTaskNode(task, state, view, depth, dragEnabled, "high"));
  if (state.preferences.activeStatusFilter !== "all" || ordinary.length || waiting.length) container.append(createPriorityDivider(folderId, isDragMode(state, view)));
  for (const task of low) container.append(createTaskNode(task, state, view, depth, dragEnabled, "low"));
}

// TEST-V08-016/037：已处理与不再需要各自一个折叠分组，折叠态完全收起（不保留预览条目）。
// TEST-V10-041：分组内先按优先级分区（高在前），同优先级内再按解决时间倒序——和待处理区的
// 「高优先级在前」保持一致，配色（priority band）也随之一致。
function renderHandledSections(state: AppState, tasks: Task[], view: ViewState, folderId: string | null, depth: number, container: HTMLElement): void {
  const byPriorityThenResolved = (a: Task, b: Task): number => {
    if (a.priority !== b.priority) return a.priority === "high" ? -1 : 1;
    return (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0);
  };
  const compare = state.preferences.viewMode === "tree_manual" ? byPriorityThenResolved : taskComparator(state.preferences.viewMode);
  const completed = tasks.filter((task) => task.status === "completed" && !task.pendingResolution).sort(compare);
  const discarded = tasks.filter((task) => task.status === "discarded" && !task.pendingResolution).sort(compare);
  const containerId = folderId ?? "root";
  for (const [group, label, members] of [
    ["completed", "已处理", completed],
    ["discarded", "不再需要", discarded],
  ] as const) {
    if (!members.length) continue;
    const expanded = isBoardGroupExpanded(state.preferences.expandedHandledContainers, containerId, group);
    container.append(createBoardGroupHeading(label, members.length, expanded, containerId, group));
    if (!expanded) continue;
    for (const task of members) container.append(createTaskNode(task, state, view, depth, true, task.priority));
  }
}

function createBoardGroupHeading(label: string, count: number, expanded: boolean, containerId: string, group: BoardGroup): HTMLElement {
  const heading = createElement("button", { className: `board-group-heading board-group-${group}` });
  heading.type = "button";
  heading.dataset.action = "toggle-board-group";
  heading.dataset.containerId = containerId;
  heading.dataset.group = group;
  heading.setAttribute("aria-expanded", String(expanded));
  heading.setAttribute("aria-label", `${expanded ? "折叠" : "展开"}${label}（${count}）`);
  heading.append(icon(expanded ? "ChevronDown" : "ChevronRight", 16), document.createTextNode(label), createElement("span", { text: String(count) }));
  return heading;
}

function createTaskNode(task: Task, state: AppState, view: ViewState, depth: number, draggable: boolean, priorityBand?: Priority): HTMLElement {
  const selected = task.id === view.selectedTaskId;
  const overdue = isOverdue(task);
  const pending = Boolean(task.pendingResolution);
  const recent = recentActivitySets.tasks.has(task.id);
  const node = createElement("article", {
    className: `task-item ${task.status}${priorityBand ? ` priority-band priority-band-${priorityBand}` : ""}${selected ? " selected" : ""}${view.query ? " search-match" : ""}${overdue ? " overdue" : ""}${pending ? " pending" : ""}${recent ? " activity-recent" : ""}${view.flashTaskId === task.id ? " locating" : ""}`,
  });
  node.dataset.id = task.id;
  node.dataset.folderId = task.folderId ?? "root";
  node.dataset.priority = task.priority;
  node.dataset.status = task.status;
  node.style.setProperty("--task-depth", String(depth));
  node.tabIndex = 0;
  // TEST-V10-006：任务行是列表项而不是 listbox 的 option（行内含按钮与可编辑文本），
  // 选中态改用 aria-current（listitem 不支持 aria-selected）。
  node.setAttribute("role", "listitem");
  if (selected) node.setAttribute("aria-current", "true");
  else node.removeAttribute("aria-current");
  node.setAttribute("aria-label", `${task.title}，${pending ? "等待确认" : STATUS_LABELS[task.status]}，${PRIORITY_LABELS[task.priority]}优先级${recent ? "，近期有工作记录" : ""}`);
  if (recent) node.title = "近期有工作记录";
  if (draggable && !task.pendingResolution) node.classList.add("is-draggable");

  const main = createElement("div", { className: "task-main" });
  const titleLine = createElement("div", { className: "task-title-line" });
  if (draggable && !task.pendingResolution) {
    const handle = iconButton("drag-task", "GripVertical", "拖动任务", "drag-handle");
    handle.dataset.taskId = task.id;
    titleLine.append(handle);
  } else titleLine.append(createElement("span", { className: "status-dot" }));
  titleLine.append(createElement("strong", { text: task.title }));
  // TEST-V10-042：不再渲染「无标签」占位（之前几乎每行都挂一句废话，还把行高撑到 68px）；
  // 标签与标题同一行（CSS .task-main flex-wrap），meta 只在有内容时出现。
  const meta = createElement("small", { className: "task-meta" });
  if (task.tag.trim()) {
    const tag = createElement("button", { className: `task-tag${view.tagFilter === task.tag ? " active" : ""}`, text: `#${task.tag}`, title: `筛选标签“${task.tag}”` });
    tag.type = "button";
    tag.dataset.action = "filter-tag";
    tag.dataset.tag = task.tag;
    tag.setAttribute("aria-label", `筛选标签 ${task.tag}`);
    meta.append(tag);
  }
  if (pending && task.pendingResolution) {
    const seconds = Math.max(0, Math.ceil((task.pendingResolution.executeAt - Date.now()) / 1_000));
    meta.append(document.createTextNode(` · ${seconds} 秒内可撤销`));
    node.style.setProperty("--pending-progress", `${Math.max(0, Math.min(100, ((task.pendingResolution.executeAt - Date.now()) / 8_000) * 100))}%`);
  }
  main.append(titleLine);
  if (meta.childNodes.length) main.append(meta);
  // TEST-V09-005：开启“列表显示说明”时，在紧凑任务行内展示说明并可就地编辑（工作区双卡布局除外）。
  if (state.preferences.showTaskNotesInList && task.notes) {
    const notes = createElement("button", { className: "task-notes", text: task.notes });
    notes.type = "button";
    notes.dataset.action = "edit-task-notes";
    notes.dataset.taskId = task.id;
    main.append(notes);
  }
  const priority = createElement("span", { className: `priority ${task.priority}`, text: PRIORITY_LABELS[task.priority] });
  const time = createElement("time", { text: formatDueDate(task) });
  time.dateTime = task.dueDate;
  node.append(main, priority, time, createTaskActions(task));
  return node;
}

function createTaskActions(task: Task): HTMLElement {
  const actions = createElement("div", { className: "task-actions" });
  if (task.pendingResolution) {
    actions.append(iconButton("cancel-resolution", "Undo2", "撤销处理"));
    return actions;
  }
  if (task.status === "active") {
    actions.append(iconButton("complete", "Check", "标记为已完成"));
    if (isOverdue(task)) actions.append(iconButton("reschedule", "CalendarPlus", "重新安排截止日期"));
    actions.append(iconButton("move-menu", "MoreHorizontal", "更多任务操作"));
  } else {
    actions.append(iconButton("restore", "Undo2", "恢复为待办"));
  }
  if (task.status !== "active") actions.append(iconButton("delete", "Trash2", "删除任务", "icon-button danger"));
  return actions;
}

function createSubheading(label: string, count: number, className: string): HTMLElement {
  const heading = createElement("div", { className: `subheading ${className}` });
  heading.append(document.createTextNode(label), createElement("span", { text: String(count) }));
  return heading;
}

function iconButton(action: string, iconName: IconName, label: string, className = "icon-button"): HTMLButtonElement {
  const button = createElement("button", { className, title: label });
  button.type = "button";
  button.dataset.action = action;
  button.setAttribute("aria-label", label);
  button.append(icon(iconName));
  return button;
}

export function fillFolderSelect(select: HTMLSelectElement, folders: Folder[], selectedValue: string, rootLabel: string): void {
  select.replaceChildren(new Option(rootLabel, ""));
  const sorted = [...folders].sort((a, b) => getFolderDepth(folders, a.id) - getFolderDepth(folders, b.id) || a.order - b.order);
  for (const folder of sorted) select.add(new Option(`${"  ".repeat(Math.max(0, getFolderDepth(folders, folder.id) - 1))}${folder.name}`, folder.id));
  select.value = Array.from(select.options).some((option) => option.value === selectedValue) ? selectedValue : "";
}

function groupFoldersByParent(state: AppState): Map<string | null, Folder[]> {
  const result = new Map<string | null, Folder[]>();
  for (const folder of state.folders) {
    const siblings = result.get(folder.parentId) ?? [];
    siblings.push(folder);
    result.set(folder.parentId, siblings);
  }
  for (const siblings of result.values()) siblings.sort(folderComparator(state));
  return result;
}

function renderTimeline(task: Task, container: HTMLOListElement): void {
  container.replaceChildren();
  const records = [
    ...task.rescheduleHistory.map((record) => ({ kind: "reschedule" as const, changedAt: record.changedAt, record })),
    ...task.statusHistory.map((record) => ({ kind: "status" as const, changedAt: record.changedAt, record })),
  ].sort((a, b) => b.changedAt - a.changedAt || a.record.eventId.localeCompare(b.record.eventId));
  for (const entry of records) {
    const item = createElement("li");
    if (entry.kind === "status") {
      const labels = { active: "待办", completed: "已完成", discarded: "不再需要" };
      item.append(
        createElement("strong", { text: `${labels[entry.record.fromStatus]} → ${labels[entry.record.toStatus]}` }),
        createElement("span", { text: `${formatDateTime(entry.record.changedAt)} · ${entry.record.source === "restore" ? "恢复任务" : entry.record.source === "migration" ? "旧数据迁移" : "状态变更"}` }),
      );
      container.append(item);
      continue;
    }
    const record = entry.record;
    const change = createElement("strong", { text: `${record.fromDate || "未设置"} → ${record.toDate}` });
    const meta = createElement("span", { text: `${formatDateTime(record.changedAt)} · ${record.source === "quick" ? "快捷改期" : "详情修改"}` });
    item.append(change, meta);
    if (record.reason) item.append(createElement("p", { text: record.reason }));
    container.append(item);
  }
}

// TEST-V10-043：界面风格（版式/密度）与明暗主题正交，挂在 html[data-style] 上。
function applyInterfaceStyle(style: InterfaceStyle): void {
  document.documentElement.dataset.style = style;
}

const systemColorScheme = window.matchMedia("(prefers-color-scheme: dark)");
systemColorScheme.addEventListener("change", () => {
  if (document.documentElement.dataset.themePreference === "system") applyTheme("system");
});

function applyTheme(theme: ThemeMode): void {
  document.documentElement.dataset.themePreference = theme;
  document.documentElement.dataset.theme = theme === "system" ? (systemColorScheme.matches ? "dark" : "light") : theme;
  const dark = document.documentElement.dataset.theme === "dark";
  document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]").forEach((toggle) => {
    toggle.setAttribute("aria-checked", String(dark));
    toggle.title = dark ? "切换为浅色主题" : "切换为深色主题";
  });
}

function formatDueDate(task: Task): string {
  if (!task.dueDate) return "无截止日期";
  const date = new Date(`${task.dueDate}T00:00:00`);
  const label = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit" }).format(date);
  if (isOverdue(task)) return `已逾期 ${overdueDays(task)} 天 · ${label}`;
  if (task.status === "active" && task.dueDate === toISODate()) return "今天截止";
  return `${label} 截止`;
}

function formatDateTime(timestamp: number): string {
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(timestamp));
}

function stableTaskOrder(a: Task, b: Task): number {
  return a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function isDragMode(state: AppState, view: ViewState): boolean {
  return state.preferences.viewMode === "tree_manual" && !view.query && !(view.quickFilter && view.quickFilter !== "all") && !view.tagFilter && !["completed", "discarded"].includes(state.preferences.activeStatusFilter);
}
