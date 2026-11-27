import { requiredElement } from "./dom.js";

export interface Elements {
  appShell: HTMLElement;
  workspace: HTMLElement;
  sidebar: HTMLElement;
  sidebarClose: HTMLButtonElement;
  navToggle: HTMLButtonElement;
  // TEST-V10-028：主面板里的文件夹树面板与折叠开关。
  folderPanel: HTMLElement;
  folderPanelToggle: HTMLButtonElement;
  defaultDueDate: HTMLSelectElement;
  defaultPriority: HTMLSelectElement;
  recentWorklogDays: HTMLSelectElement;
  showTaskNotesInList: HTMLInputElement;
  folderTree: HTMLElement;
  clearFolderSelection: HTMLButtonElement;
  workspaceTitle: HTMLElement;
  taskList: HTMLElement;
  newTaskAction: HTMLButtonElement;
  quickFilters: NodeListOf<HTMLButtonElement>;
  activeFilters: HTMLElement;
  activeTagFilter: HTMLElement;
  activeFilterSummary: HTMLElement;
  clearTaskFilters: HTMLButtonElement;
  workspaceWelcome: HTMLElement;
  createWorkspaceDirectory: HTMLButtonElement;
  openWorkspaceDirectory: HTMLButtonElement;
  dailySummaryAction: HTMLButtonElement;
  dailySummaryDialog: HTMLDialogElement;
  dailySummaryDate: HTMLInputElement;
  dailySummaryContent: HTMLElement;
  dailySummaryClose: HTMLButtonElement;
  dailySummaryCopy: HTMLButtonElement;
  dailySummaryRetry: HTMLButtonElement;
  emptyState: HTMLElement;
  emptyStateTitle: HTMLElement;
  emptyStateText: HTMLElement;
  emptyStateAction: HTMLButtonElement;
  reselectWorkspaceDirectory: HTMLButtonElement;
  dataMenu: HTMLDetailsElement;
  shortcutHelp: HTMLButtonElement;
  shortcutDialog: HTMLDialogElement;
  // TEST-V10-039：快捷键帮助列表由 shortcuts.ts 的注册表动态渲染。
  shortcutList: HTMLElement;
  dragHint: HTMLElement;
  searchInput: HTMLInputElement;
  statusFilters: NodeListOf<HTMLButtonElement>;
  sortActions: NodeListOf<HTMLButtonElement>;
  metricActive: HTMLElement;
  metricCompleted: HTMLElement;
  metricDiscarded: HTMLElement;
  metricDue: HTMLElement;
  exportData: HTMLButtonElement;
  importData: HTMLButtonElement;
  importHistory: HTMLButtonElement;
  importFile: HTMLInputElement;
  workspaceStorageStatus: HTMLElement;
  workspaceStorageIndicator: HTMLElement;
  chooseWorkspaceDirectory: HTMLButtonElement;
  reauthorizeWorkspaceDirectory: HTMLButtonElement;
  undoAction: HTMLButtonElement;
  redoAction: HTMLButtonElement;
  themeToggles: NodeListOf<HTMLButtonElement>;
  themeSystem: HTMLInputElement;
  // TEST-V10-043：界面风格（版式/密度）分段按钮。
  interfaceStyles: NodeListOf<HTMLButtonElement>;
  taskDetail: HTMLElement;
  detailResizer: HTMLElement;
  // TEST-V10-027：左侧导航栏分隔条。
  sidebarResizer: HTMLElement;
  zoomEdgeLeft: HTMLElement;
  zoomEdgeRight: HTMLElement;
  detailClose: HTMLButtonElement;
  // TEST-V10-032：任务工作区全屏开关。
  detailFullscreen: HTMLButtonElement;
  detailEmpty: HTMLElement;
  zoomDaily: HTMLButtonElement;
  zoomHistory: HTMLButtonElement;
  collapseDaily: HTMLButtonElement;
  collapseHistory: HTMLButtonElement;
  historyZoomToc: HTMLElement;
  exportWorklogPdf: HTMLButtonElement;
  dailySection: HTMLElement;
  worklogHistorySection: HTMLElement;
  worklogDateDialog: HTMLDialogElement;
  worklogDateForm: HTMLFormElement;
  worklogDatePrompt: HTMLElement;
  worklogNewDate: HTMLInputElement;
  openTaskTabs: HTMLElement;
  workspaceTabs: HTMLElement;
  workspaceTabButtons: NodeListOf<HTMLButtonElement>;
  workspaceContent: HTMLElement;
  workspacePanels: NodeListOf<HTMLElement>;
  detailForm: HTMLFormElement;
  detailStatusBadge: HTMLElement;
  detailTitle: HTMLTextAreaElement;
  detailNotes: HTMLTextAreaElement;
  detailPrioritySwitch: HTMLButtonElement;
  dateChips: NodeListOf<HTMLButtonElement>;
  detailTagOptions: HTMLDataListElement;
  detailFolder: HTMLSelectElement;
  detailDueDate: HTMLInputElement;
  detailTag: HTMLInputElement;
  detailRescheduleReason: HTMLInputElement;
  detailCreatedAt: HTMLElement;
  detailUpdatedAt: HTMLElement;
  timelineSection: HTMLElement;
  rescheduleTimeline: HTMLOListElement;
  cancelDetail: HTMLButtonElement;
  overviewSaveStatus: HTMLElement;
  worklogDate: HTMLInputElement;
  worklogProgress: HTMLInputElement;
  // TEST-V10-034：右侧记录头显示当前选中的日期。
  worklogRecordDate: HTMLTimeElement;
  worklogSaveStatus: HTMLElement;
  worklogRetry: HTMLButtonElement;
  worklogEditor: HTMLElement;
  worklogHistory: HTMLElement;
  newWorklog: HTMLButtonElement;
  worklogTrashToggle: HTMLButtonElement;
  worklogVersionInfo: HTMLElement;
  worklogToggleFixed: HTMLButtonElement;
  worklogCompare: HTMLButtonElement;
  worklogUndo: HTMLElement;
  worklogUndoText: HTMLElement;
  undoWorklogDelete: HTMLButtonElement;
  attachmentFile: HTMLInputElement;
  worklogImportFile: HTMLInputElement;
  addAttachment: HTMLButtonElement;
  uploadFolder: HTMLButtonElement;
  newAttachmentFolder: HTMLButtonElement;
  deleteSelectedAttachments: HTMLButtonElement;
  attachmentLoading: HTMLElement;
  attachmentFolder: HTMLInputElement;
  openTaskFolder: HTMLButtonElement;
  attachmentsPanel: HTMLElement;
  attachmentDropHint: HTMLElement;
  attachmentBreadcrumb: HTMLElement;
  attachmentUp: HTMLButtonElement;
  importWorklog: HTMLButtonElement;
  migrateEmbeddedImages: HTMLButtonElement;
  storageUsage: HTMLElement;
  storageProgress: HTMLProgressElement;
  attachmentList: HTMLElement;
  attachmentPreview: HTMLElement;
  textPromptDialog: HTMLDialogElement;
  textPromptForm: HTMLFormElement;
  textPromptTitle: HTMLElement;
  textPromptLabel: HTMLElement;
  textPromptInput: HTMLInputElement;
  textPromptToggleField: HTMLElement;
  textPromptToggle: HTMLInputElement;
  textPromptToggleLabel: HTMLElement;
  textPromptHint: HTMLElement;
  textPromptError: HTMLElement;
  textPromptConfirm: HTMLButtonElement;
  choiceDialog: HTMLDialogElement;
  choiceForm: HTMLFormElement;
  choiceTitle: HTMLElement;
  choiceLabel: HTMLElement;
  choiceSelect: HTMLSelectElement;
  folderDialog: HTMLDialogElement;
  folderDialogForm: HTMLFormElement;
  folderDialogTitle: HTMLElement;
  folderName: HTMLInputElement;
  folderParent: HTMLSelectElement;
  folderMoveDialog: HTMLDialogElement;
  folderMoveForm: HTMLFormElement;
  folderMoveName: HTMLElement;
  folderMoveParent: HTMLSelectElement;
  folderMovePosition: HTMLSelectElement;
  folderDeleteDialog: HTMLDialogElement;
  folderDeleteText: HTMLElement;
  folderDeleteMove: HTMLButtonElement;
  folderDeleteBranch: HTMLButtonElement;
  folderDeleteCancel: HTMLButtonElement;
  folderDeleteClose: HTMLButtonElement;
  confirmDialog: HTMLDialogElement;
  confirmTitle: HTMLElement;
  confirmText: HTMLElement;
  confirmClose: HTMLButtonElement;
  confirmCancel: HTMLButtonElement;
  confirmOk: HTMLButtonElement;
  workspaceSetupDialog: HTMLDialogElement;
  workspaceSetupImport: HTMLButtonElement;
  workspaceSetupEmpty: HTMLButtonElement;
  workspaceSetupCancel: HTMLButtonElement;
  conflictDialog: HTMLDialogElement;
  conflictText: HTMLElement;
  conflictClose: HTMLButtonElement;
  conflictReload: HTMLButtonElement;
  conflictCopy: HTMLButtonElement;
  conflictCancel: HTMLButtonElement;
  importCenterDialog: HTMLDialogElement;
  importCenterClose: HTMLButtonElement;
  importCenterCancel: HTMLButtonElement;
  importSourceName: HTMLElement;
  importSourceMeta: HTMLElement;
  importCompatibilityNote: HTMLElement;
  importSummary: HTMLElement;
  importFilters: HTMLElement;
  importBatchActions: HTMLElement;
  importBatchGroup: HTMLSelectElement;
  importBatchDecision: HTMLSelectElement;
  importBatchApply: HTMLButtonElement;
  importVisibleCount: HTMLElement;
  importItemList: HTMLElement;
  importReplaceRestore: HTMLButtonElement;
  importApplyMerge: HTMLButtonElement;
  importProgressDialog: HTMLDialogElement;
  importProgressStages: HTMLOListElement;
  importProgressText: HTMLElement;
  importProgressCancel: HTMLButtonElement;
  importResultDialog: HTMLDialogElement;
  importResultClose: HTMLButtonElement;
  importResultText: HTMLElement;
  importDownloadReport: HTMLButtonElement;
  importLocateChanges: HTMLButtonElement;
  importRollback: HTMLButtonElement;
  importResultDone: HTMLButtonElement;
  moveDialog: HTMLDialogElement;
  moveDialogForm: HTMLFormElement;
  moveFolder: HTMLSelectElement;
  movePriority: HTMLSelectElement;
  movePrevious: HTMLButtonElement;
  moveNext: HTMLButtonElement;
  moveRestriction: HTMLElement;
  moveSubmit: HTMLButtonElement;
  moveDelete: HTMLButtonElement;
  moveDiscard: HTMLButtonElement;
  rescheduleDialog: HTMLDialogElement;
  rescheduleForm: HTMLFormElement;
  rescheduleDate: HTMLInputElement;
  rescheduleReason: HTMLInputElement;
  toast: HTMLElement;
  liveRegion: HTMLElement;
}

export function queryElements(): Elements {
  return {
    appShell: requiredElement("#appShell"),
    workspace: requiredElement(".workspace"),
    sidebar: requiredElement("#sidebar"), sidebarClose: requiredElement("#sidebarClose"), navToggle: requiredElement("#navToggle"),
    folderPanel: requiredElement("#folderPanel"), folderPanelToggle: requiredElement("#folderPanelToggle"),
    defaultDueDate: requiredElement("#defaultDueDate"), defaultPriority: requiredElement("#defaultPriority"), recentWorklogDays: requiredElement("#recentWorklogDays"), showTaskNotesInList: requiredElement("#showTaskNotesInList"),
    folderTree: requiredElement("#folderTree"), clearFolderSelection: requiredElement("#clearFolderSelection"), workspaceTitle: requiredElement("#workspaceTitle"),
    newTaskAction: requiredElement("#newTaskAction"), quickFilters: document.querySelectorAll(".quick-filter"),
    activeFilters: requiredElement("#activeFilters"), activeTagFilter: requiredElement("#activeTagFilter"), activeFilterSummary: requiredElement("#activeFilterSummary"), clearTaskFilters: requiredElement("#clearTaskFilters"),
    workspaceWelcome: requiredElement("#workspaceWelcome"), createWorkspaceDirectory: requiredElement("#createWorkspaceDirectory"), openWorkspaceDirectory: requiredElement("#openWorkspaceDirectory"),
    dailySummaryAction: requiredElement("#dailySummaryAction"), dailySummaryDialog: requiredElement("#dailySummaryDialog"), dailySummaryDate: requiredElement("#dailySummaryDate"), dailySummaryContent: requiredElement("#dailySummaryContent"), dailySummaryClose: requiredElement("#dailySummaryClose"), dailySummaryCopy: requiredElement("#dailySummaryCopy"), dailySummaryRetry: requiredElement("#dailySummaryRetry"),
    taskList: requiredElement("#taskList"), emptyState: requiredElement("#emptyState"), emptyStateTitle: requiredElement("#emptyStateTitle"), emptyStateText: requiredElement("#emptyStateText"), emptyStateAction: requiredElement("#emptyStateAction"), reselectWorkspaceDirectory: requiredElement("#reselectWorkspaceDirectory"), dataMenu: requiredElement("#dataMenu"), shortcutHelp: requiredElement("#shortcutHelp"), shortcutDialog: requiredElement("#shortcutDialog"), shortcutList: requiredElement("#shortcutList"), dragHint: requiredElement("#dragHint"), searchInput: requiredElement("#searchInput"),
    statusFilters: document.querySelectorAll(".status-segment"), sortActions: document.querySelectorAll(".sort-action"),
    interfaceStyles: document.querySelectorAll(".interface-style-segment"),
    metricActive: requiredElement("#metricActive"), metricCompleted: requiredElement("#metricCompleted"), metricDiscarded: requiredElement("#metricDiscarded"), metricDue: requiredElement("#metricDue"),
    exportData: requiredElement("#exportData"), importData: requiredElement("#importData"), importHistory: requiredElement("#importHistory"), importFile: requiredElement("#importFile"),
    workspaceStorageStatus: requiredElement("#workspaceStorageStatus"), workspaceStorageIndicator: requiredElement("#workspaceStorageIndicator"), chooseWorkspaceDirectory: requiredElement("#chooseWorkspaceDirectory"), reauthorizeWorkspaceDirectory: requiredElement("#reauthorizeWorkspaceDirectory"),
    undoAction: requiredElement("#undoAction"), redoAction: requiredElement("#redoAction"), themeToggles: document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]"), themeSystem: requiredElement("#themeSystem"),
    taskDetail: requiredElement("#taskDetail"), detailResizer: requiredElement("#detailResizer"), sidebarResizer: requiredElement("#sidebarResizer"), zoomEdgeLeft: requiredElement("#zoomEdgeLeft"), zoomEdgeRight: requiredElement("#zoomEdgeRight"), detailClose: requiredElement("#detailClose"), detailFullscreen: requiredElement("#detailFullscreen"), detailEmpty: requiredElement("#detailEmpty"),
    zoomDaily: requiredElement("#zoomDaily"), zoomHistory: requiredElement("#zoomHistory"), collapseDaily: requiredElement("#collapseDaily"), collapseHistory: requiredElement("#collapseHistory"), historyZoomToc: requiredElement("#historyZoomToc"),
    exportWorklogPdf: requiredElement("#exportWorklogPdf"),
    dailySection: requiredElement("#dailySection"), worklogHistorySection: requiredElement("#worklogHistorySection"),
    worklogDateDialog: requiredElement("#worklogDateDialog"), worklogDateForm: requiredElement("#worklogDateForm"), worklogDatePrompt: requiredElement("#worklogDatePrompt"), worklogNewDate: requiredElement("#worklogNewDate"),
    openTaskTabs: requiredElement("#openTaskTabs"), workspaceTabs: requiredElement("#workspaceTabs"), workspaceTabButtons: document.querySelectorAll(".workspace-tab"), workspaceContent: requiredElement("#workspaceContent"), workspacePanels: document.querySelectorAll(".workspace-panel"), detailForm: requiredElement("#detailForm"),
    detailStatusBadge: requiredElement("#detailStatusBadge"), detailTitle: requiredElement("#detailTitle"), detailNotes: requiredElement("#detailNotes"),
    detailPrioritySwitch: requiredElement("#detailPrioritySwitch"), dateChips: document.querySelectorAll(".date-chip"), detailTagOptions: requiredElement("#detailTagOptions"), detailFolder: requiredElement("#detailFolder"), detailDueDate: requiredElement("#detailDueDate"),
    detailTag: requiredElement("#detailTag"), detailRescheduleReason: requiredElement("#detailRescheduleReason"), detailCreatedAt: requiredElement("#detailCreatedAt"),
    detailUpdatedAt: requiredElement("#detailUpdatedAt"), timelineSection: requiredElement("#timelineSection"), rescheduleTimeline: requiredElement("#rescheduleTimeline"), cancelDetail: requiredElement("#cancelDetail"),
    overviewSaveStatus: requiredElement("#overviewSaveStatus"),
    worklogDate: requiredElement("#worklogDate"), worklogProgress: requiredElement("#worklogProgress"), worklogRecordDate: requiredElement("#worklogRecordDate"), worklogSaveStatus: requiredElement("#worklogSaveStatus"), worklogRetry: requiredElement("#worklogRetry"), worklogEditor: requiredElement("#worklogEditor"), worklogHistory: requiredElement("#worklogHistory"),
    newWorklog: requiredElement("#newWorklog"), worklogTrashToggle: requiredElement("#worklogTrashToggle"), worklogVersionInfo: requiredElement("#worklogVersionInfo"), worklogToggleFixed: requiredElement("#worklogToggleFixed"), worklogCompare: requiredElement("#worklogCompare"), worklogUndo: requiredElement("#worklogUndo"), worklogUndoText: requiredElement("#worklogUndoText"), undoWorklogDelete: requiredElement("#undoWorklogDelete"),
    attachmentFile: requiredElement("#attachmentFile"), attachmentFolder: requiredElement("#attachmentFolder"), worklogImportFile: requiredElement("#worklogImportFile"), addAttachment: requiredElement("#addAttachment"), uploadFolder: requiredElement("#uploadFolder"), newAttachmentFolder: requiredElement("#newAttachmentFolder"), deleteSelectedAttachments: requiredElement("#deleteSelectedAttachments"), attachmentLoading: requiredElement("#attachmentLoading"), openTaskFolder: requiredElement("#openTaskFolder"), attachmentsPanel: requiredElement("#attachmentsPanel"), attachmentDropHint: requiredElement("#attachmentDropHint"), attachmentBreadcrumb: requiredElement("#attachmentBreadcrumb"), attachmentUp: requiredElement("#attachmentUp"), importWorklog: requiredElement("#importWorklog"), migrateEmbeddedImages: requiredElement("#migrateEmbeddedImages"),
    storageUsage: requiredElement("#storageUsage"), storageProgress: requiredElement("#storageProgress"), attachmentList: requiredElement("#attachmentList"), attachmentPreview: requiredElement("#attachmentPreview"),
    textPromptDialog: requiredElement("#textPromptDialog"), textPromptForm: requiredElement("#textPromptForm"), textPromptTitle: requiredElement("#textPromptTitle"), textPromptLabel: requiredElement("#textPromptLabel"), textPromptInput: requiredElement("#textPromptInput"), textPromptToggleField: requiredElement("#textPromptToggleField"), textPromptToggle: requiredElement("#textPromptToggle"), textPromptToggleLabel: requiredElement("#textPromptToggleLabel"), textPromptHint: requiredElement("#textPromptHint"), textPromptError: requiredElement("#textPromptError"), textPromptConfirm: requiredElement("#textPromptConfirm"),
    choiceDialog: requiredElement("#choiceDialog"), choiceForm: requiredElement("#choiceForm"), choiceTitle: requiredElement("#choiceTitle"), choiceLabel: requiredElement("#choiceLabel"), choiceSelect: requiredElement("#choiceSelect"),
    folderDialog: requiredElement("#folderDialog"), folderDialogForm: requiredElement("#folderDialogForm"), folderDialogTitle: requiredElement("#folderDialogTitle"),
    folderName: requiredElement("#folderName"), folderParent: requiredElement("#folderParent"), folderMoveDialog: requiredElement("#folderMoveDialog"), folderMoveForm: requiredElement("#folderMoveForm"), folderMoveName: requiredElement("#folderMoveName"), folderMoveParent: requiredElement("#folderMoveParent"), folderMovePosition: requiredElement("#folderMovePosition"), folderDeleteDialog: requiredElement("#folderDeleteDialog"),
    folderDeleteText: requiredElement("#folderDeleteText"), folderDeleteMove: requiredElement("#folderDeleteMove"), folderDeleteBranch: requiredElement("#folderDeleteBranch"),
    folderDeleteCancel: requiredElement("#folderDeleteCancel"), folderDeleteClose: requiredElement("#folderDeleteClose"), confirmDialog: requiredElement("#confirmDialog"),
    confirmTitle: requiredElement("#confirmTitle"), confirmText: requiredElement("#confirmText"), confirmClose: requiredElement("#confirmClose"),
    confirmCancel: requiredElement("#confirmCancel"), confirmOk: requiredElement("#confirmOk"), workspaceSetupDialog: requiredElement("#workspaceSetupDialog"), workspaceSetupImport: requiredElement("#workspaceSetupImport"), workspaceSetupEmpty: requiredElement("#workspaceSetupEmpty"), workspaceSetupCancel: requiredElement("#workspaceSetupCancel"), conflictDialog: requiredElement("#conflictDialog"), conflictText: requiredElement("#conflictText"),
    conflictClose: requiredElement("#conflictClose"), conflictReload: requiredElement("#conflictReload"), conflictCopy: requiredElement("#conflictCopy"), conflictCancel: requiredElement("#conflictCancel"),
    importCenterDialog: requiredElement("#importCenterDialog"), importCenterClose: requiredElement("#importCenterClose"), importCenterCancel: requiredElement("#importCenterCancel"), importSourceName: requiredElement("#importSourceName"), importSourceMeta: requiredElement("#importSourceMeta"), importCompatibilityNote: requiredElement("#importCompatibilityNote"), importSummary: requiredElement("#importSummary"), importFilters: requiredElement("#importFilters"), importBatchActions: requiredElement("#importBatchActions"), importBatchGroup: requiredElement("#importBatchGroup"), importBatchDecision: requiredElement("#importBatchDecision"), importBatchApply: requiredElement("#importBatchApply"), importVisibleCount: requiredElement("#importVisibleCount"), importItemList: requiredElement("#importItemList"), importReplaceRestore: requiredElement("#importReplaceRestore"), importApplyMerge: requiredElement("#importApplyMerge"),
    importProgressDialog: requiredElement("#importProgressDialog"), importProgressStages: requiredElement("#importProgressStages"), importProgressText: requiredElement("#importProgressText"), importProgressCancel: requiredElement("#importProgressCancel"), importResultDialog: requiredElement("#importResultDialog"), importResultClose: requiredElement("#importResultClose"), importResultText: requiredElement("#importResultText"), importDownloadReport: requiredElement("#importDownloadReport"), importLocateChanges: requiredElement("#importLocateChanges"), importRollback: requiredElement("#importRollback"), importResultDone: requiredElement("#importResultDone"), moveDialog: requiredElement("#moveDialog"),
    moveDialogForm: requiredElement("#moveDialogForm"), moveFolder: requiredElement("#moveFolder"), movePriority: requiredElement("#movePriority"),
    movePrevious: requiredElement("#movePrevious"), moveNext: requiredElement("#moveNext"), moveRestriction: requiredElement("#moveRestriction"),
    moveSubmit: requiredElement("#moveSubmit"), moveDelete: requiredElement("#moveDelete"), moveDiscard: requiredElement("#moveDiscard"), rescheduleDialog: requiredElement("#rescheduleDialog"),
    rescheduleForm: requiredElement("#rescheduleForm"), rescheduleDate: requiredElement("#rescheduleDate"), rescheduleReason: requiredElement("#rescheduleReason"),
    toast: requiredElement("#toast"), liveRegion: requiredElement("#liveRegion"),
  };
}
