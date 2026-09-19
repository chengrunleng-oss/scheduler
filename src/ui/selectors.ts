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
  aiSection: HTMLDetailsElement;
  aiChannelSelect: HTMLSelectElement;
  aiModel: HTMLInputElement;
  aiBaseUrl: HTMLInputElement;
  aiApiKey: HTMLInputElement;
  aiSessionOnly: HTMLInputElement;
  aiConfirmBeforeSend: HTMLInputElement;
  aiSaveSettings: HTMLButtonElement;
  aiTestConnection: HTMLButtonElement;
  aiClearSettings: HTMLButtonElement;
  aiSettingsStatus: HTMLElement;
  aiSendLog: HTMLElement;
  aiClearSendLog: HTMLButtonElement;
  aiConfirmSendDialog: HTMLDialogElement;
  aiConfirmSendMeta: HTMLElement;
  aiConfirmSendPreview: HTMLElement;
  aiConfirmSendOk: HTMLButtonElement;
  aiConfirmSendCancel: HTMLButtonElement;
  aiConfirmSendCancelBottom: HTMLButtonElement;
  aiResultDialog: HTMLDialogElement;
  aiResultTitle: HTMLElement;
  aiResultClose: HTMLButtonElement;
  aiResultStatus: HTMLElement;
  aiReasoningWrap: HTMLDetailsElement;
  aiReasoning: HTMLElement;
  aiResultContent: HTMLElement;
  aiWriteMode: HTMLSelectElement;
  aiStop: HTMLButtonElement;
  aiCopyResult: HTMLButtonElement;
  aiWriteResult: HTMLButtonElement;
  folderTree: HTMLElement;
  workspaceTitle: HTMLElement;
  taskList: HTMLElement;
  emptyState: HTMLElement;
  emptyStateTitle: HTMLElement;
  emptyStateText: HTMLElement;
  emptyStateAction: HTMLButtonElement;
  dataMenu: HTMLDetailsElement;
  shortcutHelp: HTMLButtonElement;
  shortcutDialog: HTMLDialogElement;
  dragHint: HTMLElement;
  searchInput: HTMLInputElement;
  statusFilters: NodeListOf<HTMLButtonElement>;
  viewModes: NodeListOf<HTMLButtonElement>;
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
  themeSelect: HTMLSelectElement;
  taskDetail: HTMLElement;
  detailResizer: HTMLElement;
  // TEST-V10-027：左侧导航栏分隔条。
  sidebarResizer: HTMLElement;
  zoomEdgeLeft: HTMLElement;
  zoomEdgeRight: HTMLElement;
  detailClose: HTMLButtonElement;
  detailEmpty: HTMLElement;
  zoomDescription: HTMLButtonElement;
  zoomDaily: HTMLButtonElement;
  zoomHistory: HTMLButtonElement;
  collapseDescription: HTMLButtonElement;
  collapseDaily: HTMLButtonElement;
  collapseHistory: HTMLButtonElement;
  historyExpandAll: HTMLButtonElement;
  historyZoomToc: HTMLElement;
  exportDescriptionPdf: HTMLButtonElement;
  exportWorklogPdf: HTMLButtonElement;
  descriptionSection: HTMLElement;
  dailySection: HTMLElement;
  worklogHistorySection: HTMLElement;
  worklogDateDialog: HTMLDialogElement;
  worklogDateForm: HTMLFormElement;
  worklogDatePrompt: HTMLElement;
  worklogNewDate: HTMLInputElement;
  workspaceTabs: HTMLElement;
  workspaceTabButtons: NodeListOf<HTMLButtonElement>;
  workspaceContent: HTMLElement;
  workspacePanels: NodeListOf<HTMLElement>;
  detailForm: HTMLFormElement;
  detailStatusBadge: HTMLElement;
  detailTitle: HTMLTextAreaElement;
  detailNotes: HTMLTextAreaElement;
  detailPriority: HTMLSelectElement;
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
  descriptionSaveStatus: HTMLElement;
  descriptionRetry: HTMLButtonElement;
  descriptionEditor: HTMLElement;
  worklogDate: HTMLInputElement;
  worklogProgress: HTMLInputElement;
  worklogSaveStatus: HTMLElement;
  worklogRetry: HTMLButtonElement;
  worklogEditor: HTMLElement;
  worklogHistory: HTMLElement;
  newWorklog: HTMLButtonElement;
  worklogUndo: HTMLElement;
  worklogUndoText: HTMLElement;
  undoWorklogDelete: HTMLButtonElement;
  attachmentFile: HTMLInputElement;
  descriptionImportFile: HTMLInputElement;
  worklogImportFile: HTMLInputElement;
  addAttachment: HTMLButtonElement;
  uploadFolder: HTMLButtonElement;
  newAttachmentFolder: HTMLButtonElement;
  deleteSelectedAttachments: HTMLButtonElement;
  attachmentLoading: HTMLElement;
  attachmentFolder: HTMLInputElement;
  openTaskFolder: HTMLButtonElement;
  attachmentsPanel: HTMLElement;
  // TEST-V10-032：任务工作区第 4 个标签「AI」（项目级会话）。
  aiPanel: HTMLElement;
  aiConversationSelect: HTMLSelectElement;
  aiConversationNew: HTMLButtonElement;
  aiConversationDelete: HTMLButtonElement;
  aiChatStatus: HTMLElement;
  aiMessageList: HTMLOListElement;
  aiChatForm: HTMLFormElement;
  aiChatInput: HTMLTextAreaElement;
  aiChatSend: HTMLButtonElement;
  aiChatStop: HTMLButtonElement;
  aiChatDirectBadge: HTMLButtonElement;
  attachmentDropHint: HTMLElement;
  attachmentBreadcrumb: HTMLElement;
  attachmentUp: HTMLButtonElement;
  importDescription: HTMLButtonElement;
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
  aiChannelDialog: HTMLDialogElement;
  aiChannelLocal: HTMLButtonElement;
  aiChannelCloud: HTMLButtonElement;
  aiChannelCancel: HTMLButtonElement;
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
    aiSection: requiredElement("#aiSection"), aiChannelSelect: requiredElement("#aiChannelSelect"), aiModel: requiredElement("#aiModel"), aiBaseUrl: requiredElement("#aiBaseUrl"), aiApiKey: requiredElement("#aiApiKey"), aiSessionOnly: requiredElement("#aiSessionOnly"), aiConfirmBeforeSend: requiredElement("#aiConfirmBeforeSend"),
    aiSaveSettings: requiredElement("#aiSaveSettings"), aiTestConnection: requiredElement("#aiTestConnection"), aiClearSettings: requiredElement("#aiClearSettings"), aiSettingsStatus: requiredElement("#aiSettingsStatus"), aiSendLog: requiredElement("#aiSendLog"), aiClearSendLog: requiredElement("#aiClearSendLog"),
    aiConfirmSendDialog: requiredElement("#aiConfirmSendDialog"), aiConfirmSendMeta: requiredElement("#aiConfirmSendMeta"), aiConfirmSendPreview: requiredElement("#aiConfirmSendPreview"), aiConfirmSendOk: requiredElement("#aiConfirmSendOk"), aiConfirmSendCancel: requiredElement("#aiConfirmSendCancel"), aiConfirmSendCancelBottom: requiredElement("#aiConfirmSendCancelBottom"),
    aiResultDialog: requiredElement("#aiResultDialog"), aiResultTitle: requiredElement("#aiResultTitle"), aiResultClose: requiredElement("#aiResultClose"), aiResultStatus: requiredElement("#aiResultStatus"), aiReasoningWrap: requiredElement("#aiReasoningWrap"), aiReasoning: requiredElement("#aiReasoning"), aiResultContent: requiredElement("#aiResultContent"), aiWriteMode: requiredElement("#aiWriteMode"), aiStop: requiredElement("#aiStop"), aiCopyResult: requiredElement("#aiCopyResult"), aiWriteResult: requiredElement("#aiWriteResult"),
    folderTree: requiredElement("#folderTree"), workspaceTitle: requiredElement("#workspaceTitle"),
    taskList: requiredElement("#taskList"), emptyState: requiredElement("#emptyState"), emptyStateTitle: requiredElement("#emptyStateTitle"), emptyStateText: requiredElement("#emptyStateText"), emptyStateAction: requiredElement("#emptyStateAction"), dataMenu: requiredElement("#dataMenu"), shortcutHelp: requiredElement("#shortcutHelp"), shortcutDialog: requiredElement("#shortcutDialog"), dragHint: requiredElement("#dragHint"), searchInput: requiredElement("#searchInput"),
    statusFilters: document.querySelectorAll(".status-segment"), viewModes: document.querySelectorAll(".view-segment"),
    metricActive: requiredElement("#metricActive"), metricCompleted: requiredElement("#metricCompleted"), metricDiscarded: requiredElement("#metricDiscarded"), metricDue: requiredElement("#metricDue"),
    exportData: requiredElement("#exportData"), importData: requiredElement("#importData"), importHistory: requiredElement("#importHistory"), importFile: requiredElement("#importFile"),
    workspaceStorageStatus: requiredElement("#workspaceStorageStatus"), workspaceStorageIndicator: requiredElement("#workspaceStorageIndicator"), chooseWorkspaceDirectory: requiredElement("#chooseWorkspaceDirectory"), reauthorizeWorkspaceDirectory: requiredElement("#reauthorizeWorkspaceDirectory"),
    undoAction: requiredElement("#undoAction"), redoAction: requiredElement("#redoAction"), themeSelect: requiredElement("#themeSelect"),
    taskDetail: requiredElement("#taskDetail"), detailResizer: requiredElement("#detailResizer"), sidebarResizer: requiredElement("#sidebarResizer"), zoomEdgeLeft: requiredElement("#zoomEdgeLeft"), zoomEdgeRight: requiredElement("#zoomEdgeRight"), detailClose: requiredElement("#detailClose"), detailEmpty: requiredElement("#detailEmpty"),
    zoomDescription: requiredElement("#zoomDescription"), zoomDaily: requiredElement("#zoomDaily"), zoomHistory: requiredElement("#zoomHistory"), collapseDescription: requiredElement("#collapseDescription"), collapseDaily: requiredElement("#collapseDaily"), collapseHistory: requiredElement("#collapseHistory"), historyExpandAll: requiredElement("#historyExpandAll"), historyZoomToc: requiredElement("#historyZoomToc"),
    exportDescriptionPdf: requiredElement("#exportDescriptionPdf"), exportWorklogPdf: requiredElement("#exportWorklogPdf"),
    descriptionSection: requiredElement("#descriptionSection"), dailySection: requiredElement("#dailySection"), worklogHistorySection: requiredElement("#worklogHistorySection"),
    worklogDateDialog: requiredElement("#worklogDateDialog"), worklogDateForm: requiredElement("#worklogDateForm"), worklogDatePrompt: requiredElement("#worklogDatePrompt"), worklogNewDate: requiredElement("#worklogNewDate"),
    workspaceTabs: requiredElement("#workspaceTabs"), workspaceTabButtons: document.querySelectorAll(".workspace-tab"), workspaceContent: requiredElement("#workspaceContent"), workspacePanels: document.querySelectorAll(".workspace-panel"), detailForm: requiredElement("#detailForm"),
    detailStatusBadge: requiredElement("#detailStatusBadge"), detailTitle: requiredElement("#detailTitle"), detailNotes: requiredElement("#detailNotes"),
    detailPriority: requiredElement("#detailPriority"), detailFolder: requiredElement("#detailFolder"), detailDueDate: requiredElement("#detailDueDate"),
    detailTag: requiredElement("#detailTag"), detailRescheduleReason: requiredElement("#detailRescheduleReason"), detailCreatedAt: requiredElement("#detailCreatedAt"),
    detailUpdatedAt: requiredElement("#detailUpdatedAt"), timelineSection: requiredElement("#timelineSection"), rescheduleTimeline: requiredElement("#rescheduleTimeline"), cancelDetail: requiredElement("#cancelDetail"),
    overviewSaveStatus: requiredElement("#overviewSaveStatus"), descriptionSaveStatus: requiredElement("#descriptionSaveStatus"), descriptionRetry: requiredElement("#descriptionRetry"), descriptionEditor: requiredElement("#descriptionEditor"),
    worklogDate: requiredElement("#worklogDate"), worklogProgress: requiredElement("#worklogProgress"), worklogSaveStatus: requiredElement("#worklogSaveStatus"), worklogRetry: requiredElement("#worklogRetry"), worklogEditor: requiredElement("#worklogEditor"), worklogHistory: requiredElement("#worklogHistory"),
    newWorklog: requiredElement("#newWorklog"), worklogUndo: requiredElement("#worklogUndo"), worklogUndoText: requiredElement("#worklogUndoText"), undoWorklogDelete: requiredElement("#undoWorklogDelete"),
    attachmentFile: requiredElement("#attachmentFile"), attachmentFolder: requiredElement("#attachmentFolder"), descriptionImportFile: requiredElement("#descriptionImportFile"), worklogImportFile: requiredElement("#worklogImportFile"), addAttachment: requiredElement("#addAttachment"), uploadFolder: requiredElement("#uploadFolder"), newAttachmentFolder: requiredElement("#newAttachmentFolder"), deleteSelectedAttachments: requiredElement("#deleteSelectedAttachments"), attachmentLoading: requiredElement("#attachmentLoading"), openTaskFolder: requiredElement("#openTaskFolder"), attachmentsPanel: requiredElement("#attachmentsPanel"), attachmentDropHint: requiredElement("#attachmentDropHint"), attachmentBreadcrumb: requiredElement("#attachmentBreadcrumb"), attachmentUp: requiredElement("#attachmentUp"), importDescription: requiredElement("#importDescription"), importWorklog: requiredElement("#importWorklog"), migrateEmbeddedImages: requiredElement("#migrateEmbeddedImages"),
    storageUsage: requiredElement("#storageUsage"), storageProgress: requiredElement("#storageProgress"), attachmentList: requiredElement("#attachmentList"), attachmentPreview: requiredElement("#attachmentPreview"),
    aiPanel: requiredElement("#aiPanel"), aiConversationSelect: requiredElement("#aiConversationSelect"), aiConversationNew: requiredElement("#aiConversationNew"), aiConversationDelete: requiredElement("#aiConversationDelete"), aiChatStatus: requiredElement("#aiChatStatus"), aiMessageList: requiredElement("#aiMessageList"), aiChatForm: requiredElement("#aiChatForm"), aiChatInput: requiredElement("#aiChatInput"), aiChatSend: requiredElement("#aiChatSend"), aiChatStop: requiredElement("#aiChatStop"), aiChatDirectBadge: requiredElement("#aiChatDirectBadge"),
    textPromptDialog: requiredElement("#textPromptDialog"), textPromptForm: requiredElement("#textPromptForm"), textPromptTitle: requiredElement("#textPromptTitle"), textPromptLabel: requiredElement("#textPromptLabel"), textPromptInput: requiredElement("#textPromptInput"), textPromptToggleField: requiredElement("#textPromptToggleField"), textPromptToggle: requiredElement("#textPromptToggle"), textPromptToggleLabel: requiredElement("#textPromptToggleLabel"), textPromptHint: requiredElement("#textPromptHint"), textPromptError: requiredElement("#textPromptError"), textPromptConfirm: requiredElement("#textPromptConfirm"),
    choiceDialog: requiredElement("#choiceDialog"), choiceForm: requiredElement("#choiceForm"), choiceTitle: requiredElement("#choiceTitle"), choiceLabel: requiredElement("#choiceLabel"), choiceSelect: requiredElement("#choiceSelect"),
    folderDialog: requiredElement("#folderDialog"), folderDialogForm: requiredElement("#folderDialogForm"), folderDialogTitle: requiredElement("#folderDialogTitle"),
    folderName: requiredElement("#folderName"), folderParent: requiredElement("#folderParent"), folderMoveDialog: requiredElement("#folderMoveDialog"), folderMoveForm: requiredElement("#folderMoveForm"), folderMoveName: requiredElement("#folderMoveName"), folderMoveParent: requiredElement("#folderMoveParent"), folderMovePosition: requiredElement("#folderMovePosition"), folderDeleteDialog: requiredElement("#folderDeleteDialog"),
    folderDeleteText: requiredElement("#folderDeleteText"), folderDeleteMove: requiredElement("#folderDeleteMove"), folderDeleteBranch: requiredElement("#folderDeleteBranch"),
    folderDeleteCancel: requiredElement("#folderDeleteCancel"), folderDeleteClose: requiredElement("#folderDeleteClose"), confirmDialog: requiredElement("#confirmDialog"),
    confirmTitle: requiredElement("#confirmTitle"), confirmText: requiredElement("#confirmText"), confirmClose: requiredElement("#confirmClose"),
    confirmCancel: requiredElement("#confirmCancel"), confirmOk: requiredElement("#confirmOk"), aiChannelDialog: requiredElement("#aiChannelDialog"), aiChannelLocal: requiredElement("#aiChannelLocal"), aiChannelCloud: requiredElement("#aiChannelCloud"), aiChannelCancel: requiredElement("#aiChannelCancel"), workspaceSetupDialog: requiredElement("#workspaceSetupDialog"), workspaceSetupImport: requiredElement("#workspaceSetupImport"), workspaceSetupEmpty: requiredElement("#workspaceSetupEmpty"), workspaceSetupCancel: requiredElement("#workspaceSetupCancel"), conflictDialog: requiredElement("#conflictDialog"), conflictText: requiredElement("#conflictText"),
    conflictClose: requiredElement("#conflictClose"), conflictReload: requiredElement("#conflictReload"), conflictCopy: requiredElement("#conflictCopy"), conflictCancel: requiredElement("#conflictCancel"),
    importCenterDialog: requiredElement("#importCenterDialog"), importCenterClose: requiredElement("#importCenterClose"), importCenterCancel: requiredElement("#importCenterCancel"), importSourceName: requiredElement("#importSourceName"), importSourceMeta: requiredElement("#importSourceMeta"), importCompatibilityNote: requiredElement("#importCompatibilityNote"), importSummary: requiredElement("#importSummary"), importFilters: requiredElement("#importFilters"), importBatchActions: requiredElement("#importBatchActions"), importBatchGroup: requiredElement("#importBatchGroup"), importBatchDecision: requiredElement("#importBatchDecision"), importBatchApply: requiredElement("#importBatchApply"), importVisibleCount: requiredElement("#importVisibleCount"), importItemList: requiredElement("#importItemList"), importReplaceRestore: requiredElement("#importReplaceRestore"), importApplyMerge: requiredElement("#importApplyMerge"),
    importProgressDialog: requiredElement("#importProgressDialog"), importProgressStages: requiredElement("#importProgressStages"), importProgressText: requiredElement("#importProgressText"), importProgressCancel: requiredElement("#importProgressCancel"), importResultDialog: requiredElement("#importResultDialog"), importResultClose: requiredElement("#importResultClose"), importResultText: requiredElement("#importResultText"), importDownloadReport: requiredElement("#importDownloadReport"), importLocateChanges: requiredElement("#importLocateChanges"), importRollback: requiredElement("#importRollback"), importResultDone: requiredElement("#importResultDone"), moveDialog: requiredElement("#moveDialog"),
    moveDialogForm: requiredElement("#moveDialogForm"), moveFolder: requiredElement("#moveFolder"), movePriority: requiredElement("#movePriority"),
    movePrevious: requiredElement("#movePrevious"), moveNext: requiredElement("#moveNext"), moveRestriction: requiredElement("#moveRestriction"),
    moveSubmit: requiredElement("#moveSubmit"), moveDelete: requiredElement("#moveDelete"), rescheduleDialog: requiredElement("#rescheduleDialog"),
    rescheduleForm: requiredElement("#rescheduleForm"), rescheduleDate: requiredElement("#rescheduleDate"), rescheduleReason: requiredElement("#rescheduleReason"),
    toast: requiredElement("#toast"), liveRegion: requiredElement("#liveRegion"),
  };
}
