// 任务工作区宽度约束（TEST-V10-013）：store / renderer / 拖拽处理器的唯一事实源。
// 旧实现把 560–680 写死在四处（store、renderer、CSS clamp、拖拽处理器），范围过窄且容易漂移。
export const WORKSPACE_WIDTH_DEFAULT = 620;
/** 面板可以缩到的最小宽度。 */
export const WORKSPACE_WIDTH_MIN = 360;
/** 面板可以放到的最宽（绝对上限，store 层兜底）。 */
export const WORKSPACE_WIDTH_MAX = 1600;
/** 展开工作区时为任务列表保留的最小宽度（约等于任务行四列的最小内容宽度）。 */
export const WORKSPACE_BOARD_MIN = 420;

export interface WorkspaceSizeBounds {
  min: number;
  max: number;
}

/** 当前视口下允许的面板宽度区间。max 至少等于 min，避免极窄窗口出现反向区间。 */
export function workspaceSizeBounds(viewportWidth: number, sidebarWidth: number): WorkspaceSizeBounds {
  const available = Math.round(viewportWidth - sidebarWidth - WORKSPACE_BOARD_MIN);
  return {
    min: WORKSPACE_WIDTH_MIN,
    max: Math.max(WORKSPACE_WIDTH_MIN, Math.min(WORKSPACE_WIDTH_MAX, available)),
  };
}

export function clampWorkspaceWidth(width: number, viewportWidth: number, sidebarWidth: number): number {
  const { min, max } = workspaceSizeBounds(viewportWidth, sidebarWidth);
  const value = Number.isFinite(width) ? width : WORKSPACE_WIDTH_DEFAULT;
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
