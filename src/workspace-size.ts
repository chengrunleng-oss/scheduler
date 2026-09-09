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
