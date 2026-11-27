import type { AppState } from "../types.js";

type Positions = Map<string, DOMRect>;
type Clip = { top: number; bottom: number; left: number; right: number };
export const ORDER_MOTION_DURATION = 220;
const active = new Set<Animation>();
const selectors = ".task-item[data-id], .tree-group-heading[data-drop-folder-id], .folder-row[data-folder-drop-id]";

export function hasOrderMotion(): boolean {
  return [...active].some((animation) => animation.playState === "running");
}

export function orderChanged(previous: AppState, next: AppState): boolean {
  const tasks = new Map(previous.tasks.map((task) => [task.id, task]));
  const folders = new Map(previous.folders.map((folder) => [folder.id, folder]));
  return next.tasks.some((task) => {
    const before = tasks.get(task.id);
    return before && (before.order !== task.order || before.folderId !== task.folderId);
  }) || next.folders.some((folder) => {
    const before = folders.get(folder.id);
    return before && (before.order !== folder.order || before.parentId !== folder.parentId);
  });
}

function key(element: HTMLElement): string {
  if (element.dataset.id) return `task:${element.dataset.id}`;
  if (element.dataset.dropFolderId) return `heading:${element.dataset.dropFolderId}`;
  return `nav:${element.dataset.folderDropId}`;
}

function clipBounds(element: HTMLElement | null, clips: Map<HTMLElement, Clip>): Clip {
  if (!element) return { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
  const cached = clips.get(element);
  if (cached) return cached;
  const clip = { ...clipBounds(element.parentElement, clips) };
  const style = getComputedStyle(element);
  const clipY = /(auto|scroll|hidden|clip)/.test(style.overflowY);
  const clipX = /(auto|scroll|hidden|clip)/.test(style.overflowX);
  if (clipY || clipX) {
    const bounds = element.getBoundingClientRect();
    if (clipY) { clip.top = Math.max(clip.top, bounds.top); clip.bottom = Math.min(clip.bottom, bounds.bottom); }
    if (clipX) { clip.left = Math.max(clip.left, bounds.left); clip.right = Math.min(clip.right, bounds.right); }
  }
  clips.set(element, clip);
  return clip;
}

function visibleRect(element: HTMLElement, clips: Map<HTMLElement, Clip>): DOMRect | null {
  if (!element.getClientRects().length || element.closest("[hidden]")) return null;
  const rect = element.getBoundingClientRect();
  if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) return null;
  const { top, bottom, left, right } = clipBounds(element.parentElement, clips);
  return rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right ? rect : null;
}

export function captureOrderPositions(...roots: HTMLElement[]): Positions {
  const positions: Positions = new Map();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || roots.some((root) => root.querySelector(".task-drop-placeholder"))) return positions;
  const clips = new Map<HTMLElement, Clip>();
  // Read the current animated position before cancelling, so repeated actions remain continuous.
  for (const root of roots) for (const element of root.querySelectorAll<HTMLElement>(selectors)) {
    const rect = visibleRect(element, clips);
    if (rect) positions.set(key(element), rect);
  }
  for (const animation of active) animation.cancel();
  active.clear();
  return positions;
}

export function animateOrderPositions(positions: Positions, ...roots: HTMLElement[]): void {
  if (!positions.size || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const clips = new Map<HTMLElement, Clip>();
  const movements: { element: HTMLElement; x: number; y: number }[] = [];
  for (const root of roots) for (const element of root.querySelectorAll<HTMLElement>(selectors)) {
    const before = positions.get(key(element));
    if (!before) continue;
    const after = visibleRect(element, clips);
    if (!before || !after) continue;
    const x = before.left - after.left, y = before.top - after.top;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
    movements.push({ element, x, y });
  }
  for (const { element, x, y } of movements) {
    // Animate leaf rows/headings, never their parent containers (avoids double movement).
    const animation = element.animate([
      { transform: `translate(${x}px, ${y}px)` },
      { transform: "translate(0, 0)" },
    ], { duration: ORDER_MOTION_DURATION, easing: "cubic-bezier(.22,.8,.25,1)" });
    active.add(animation);
    void animation.finished.catch(() => {}).finally(() => active.delete(animation));
  }
}
