import type { AppState } from "../types.js";

type Positions = Map<string, DOMRect>;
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

function visibleRect(element: HTMLElement): DOMRect | null {
  if (!element.getClientRects().length || element.closest("[hidden]")) return null;
  const rect = element.getBoundingClientRect();
  let top = 0, bottom = window.innerHeight, left = 0, right = window.innerWidth;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
      const bounds = parent.getBoundingClientRect();
      top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom);
    }
    if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
      const bounds = parent.getBoundingClientRect();
      left = Math.max(left, bounds.left); right = Math.min(right, bounds.right);
    }
  }
  return rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right ? rect : null;
}

export function captureOrderPositions(...roots: HTMLElement[]): Positions {
  const positions: Positions = new Map();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || roots.some((root) => root.querySelector(".task-drop-placeholder"))) return positions;
  // Read the current animated position before cancelling, so repeated actions remain continuous.
  for (const root of roots) for (const element of root.querySelectorAll<HTMLElement>(selectors)) {
    const rect = visibleRect(element);
    if (rect) positions.set(key(element), rect);
  }
  for (const animation of active) animation.cancel();
  active.clear();
  return positions;
}

export function animateOrderPositions(positions: Positions, ...roots: HTMLElement[]): void {
  if (!positions.size || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const root of roots) for (const element of root.querySelectorAll<HTMLElement>(selectors)) {
    const before = positions.get(key(element));
    const after = visibleRect(element);
    if (!before || !after) continue;
    const x = before.left - after.left, y = before.top - after.top;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
    // Animate leaf rows/headings, never their parent containers (avoids double movement).
    const animation = element.animate([
      { transform: `translate(${x}px, ${y}px)` },
      { transform: "translate(0, 0)" },
    ], { duration: 380, easing: "cubic-bezier(.22,.8,.25,1)" });
    active.add(animation);
    void animation.finished.catch(() => {}).finally(() => active.delete(animation));
  }
}
