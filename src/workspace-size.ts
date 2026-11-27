// 任务工作区宽度约束（TEST-V10-013）：store / renderer / 拖拽处理器的唯一事实源。
// 旧实现把 560–680 写死在四处（store、renderer、CSS clamp、拖拽处理器），范围过窄且容易漂移。
export const WORKSPACE_WIDTH_DEFAULT = 620;
/** 面板可以缩到的最小宽度。 */
export const WORKSPACE_WIDTH_MIN = 360;
/** 面板可以放到的最宽（绝对上限，store 层兜底）。 */
export const WORKSPACE_WIDTH_MAX = 1600;
/** 展开工作区时为任务列表保留的最小宽度（约等于任务行四列的最小内容宽度）。 */
export const WORKSPACE_BOARD_MIN = 420;
// TEST-V10-028：主面板里的文件夹树列宽度（≥881px 常驻；≤880px 是覆盖层，不占宽度）。
export const FOLDER_PANEL_WIDTH = 236;
/** 覆盖层的断点：≤880px 文件夹树与设置抽屉都是覆盖层。 */
export const FOLDER_OVERLAY_MAX_VIEWPORT = 880;

export interface WorkspaceSizeBounds {
  min: number;
  max: number;
}

/** 主面板里文件夹列实际占用的宽度（折叠或覆盖层模式下为 0）。 */
export function folderPanelReservation(viewportWidth: number, collapsed: boolean): number {
  return viewportWidth > FOLDER_OVERLAY_MAX_VIEWPORT && !collapsed ? FOLDER_PANEL_WIDTH : 0;
}

/** 当前视口下允许的面板宽度区间。max 至少等于 min，避免极窄窗口出现反向区间。
 *  folderPanelWidth：文件夹列占用的宽度（它和任务列表同属第一轨，必须一起预留）。 */
export function workspaceSizeBounds(viewportWidth: number, sidebarWidth: number, folderPanelWidth = 0): WorkspaceSizeBounds {
  const available = Math.round(viewportWidth - sidebarWidth - folderPanelWidth - WORKSPACE_BOARD_MIN);
  return {
    min: WORKSPACE_WIDTH_MIN,
    max: Math.max(WORKSPACE_WIDTH_MIN, Math.min(WORKSPACE_WIDTH_MAX, available)),
  };
}

export function clampWorkspaceWidth(width: number, viewportWidth: number, sidebarWidth: number, folderPanelWidth = 0): number {
  const { min, max } = workspaceSizeBounds(viewportWidth, sidebarWidth, folderPanelWidth);
  const value = Number.isFinite(width) ? width : WORKSPACE_WIDTH_DEFAULT;
  return Math.round(Math.max(min, Math.min(max, value)));
}

// TEST-V10-027：左侧导航栏宽度约束（只在 ≥1340px 的真侧栏布局里可拖拽；
// 1180–1339 是 72px 图标栏、≤880 是抽屉，都由 responsive.css 接管，不参与拖拽）。
export const SIDEBAR_WIDTH_DEFAULT = 232;
/** 侧栏可以缩到的最小宽度（图标 + 名称 + 计数仍可读）。 */
export const SIDEBAR_WIDTH_MIN = 200;
/** 侧栏可以放到的最宽（绝对上限，store 层兜底）。 */
export const SIDEBAR_WIDTH_MAX = 360;

/** 当前视口下允许的侧栏宽度区间：抽屉是覆盖层，不占布局宽度，因此上限只受视口与绝对上限约束
 *  （不再为任务列表 / 工作区让位；CSS 里另有 88vw 兜底）。 */
export function sidebarSizeBounds(viewportWidth: number): WorkspaceSizeBounds {
  const available = Math.round(viewportWidth * 0.88);
  return {
    min: SIDEBAR_WIDTH_MIN,
    max: Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, available)),
  };
}

export function clampSidebarWidth(width: number, viewportWidth: number): number {
  const { min, max } = sidebarSizeBounds(viewportWidth);
  const value = Number.isFinite(width) ? width : SIDEBAR_WIDTH_DEFAULT;
  return Math.round(Math.max(min, Math.min(max, value)));
}

// TEST-V10-017：放大视图（.zoom-overlay）里文档列的宽度，左右边界拖动、始终居中。
export const ZOOM_DOC_WIDTH_DEFAULT = 1120;
export const ZOOM_DOC_WIDTH_MIN = 560;
export const ZOOM_DOC_WIDTH_MAX = 1600;

export function clampZoomDocWidth(width: number): number {
  const value = Number.isFinite(width) ? width : ZOOM_DOC_WIDTH_DEFAULT;
  return Math.round(Math.max(ZOOM_DOC_WIDTH_MIN, Math.min(ZOOM_DOC_WIDTH_MAX, value)));
}

/** 从指针位置推导居中文档列的宽度：右边界用 clientX，左边界用 2*中心-clientX。 */
export function zoomDocWidthFromPointer(clientX: number, viewportWidth: number): number {
  const half = Math.abs(clientX - viewportWidth / 2);
  return clampZoomDocWidth(half * 2);
}
