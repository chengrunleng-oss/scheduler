import { marked } from "marked";

type Pane = "source" | "preview";
interface Anchor { source: number; preview: number; }
interface ScrollPoint { top: number; left: number; }

export interface MarkdownScrollState {
  source: ScrollPoint;
  preview: ScrollPoint;
  active: Pane;
}

// Scroll positions use content coordinates, with matching top-level headings as landmarks.
export function createMarkdownScrollSync(
  source: HTMLTextAreaElement,
  preview: HTMLElement,
  isEnabled: () => boolean,
): { refresh(): void; layoutChanged(): void; sourceChanged(): void; getState(): MarkdownScrollState; restore(state: MarkdownScrollState): void; preparePreviewToggle(): void; destroy(): void } {
  let active: Pane = "source";
  let frame = 0;
  let destroyed = false;
  let previewReady = false;
  let anchors: Anchor[] | null = null;
  const expected = new Map<HTMLElement, ScrollPoint>();
  let restoration: MarkdownScrollState | null = null;
  let settledRestoreFrames = 0;
  const panes = { source, preview };
  const positions: Record<Pane, ScrollPoint> = { source: { top: 0, left: 0 }, preview: { top: 0, left: 0 } };
  const maxScroll = (element: HTMLElement): number => Math.max(0, element.scrollHeight - element.clientHeight);
  const point = (element: HTMLElement): ScrollPoint => ({ top: element.scrollTop, left: element.scrollLeft });
  const copyState = (state: MarkdownScrollState): MarkdownScrollState => ({ source: { ...state.source }, preview: { ...state.preview }, active: state.active });

  function rememberVisiblePositions(): void {
    for (const pane of ["source", "preview"] as const) {
      if (panes[pane].clientHeight) positions[pane] = point(panes[pane]);
    }
  }

  function restorePane(element: HTMLElement, position: ScrollPoint): void {
    if (element.scrollTop === position.top && element.scrollLeft === position.left) return;
    element.scrollTop = position.top;
    element.scrollLeft = position.left;
    expected.set(element, point(element));
  }

  function restorePosition(): void {
    const saved = restoration;
    if (!saved || !source.clientHeight) return;
    restorePane(source, saved.source);
    // The preview can finish rendering after the editor handle is returned, and
    // attachment images can make its scroll range grow later still.
    if (!previewReady || !preview.clientHeight) return;
    restorePane(preview, saved.preview);
    if (Array.from(preview.querySelectorAll("img")).some((image) => !image.complete)) {
      settledRestoreFrames = 0;
      return;
    }
    settledRestoreFrames += 1;
    if (settledRestoreFrames < 2) schedule();
    else restoration = null;
  }

  function measureAnchors(): Anchor[] {
    const fallback = [{ source: 0, preview: 0 }, { source: maxScroll(source), preview: maxScroll(preview) }];
    if (!previewReady) return fallback;
    const markdown = source.value;
    const headings: { offset: number; depth: number }[] = [];
    let offset = 0;
    // Lexer tokens retain raw source and exclude heading-like text inside fenced code.
    for (const token of marked.lexer(markdown)) {
      const start = markdown.indexOf(token.raw, offset);
      if (start < 0) return fallback;
      if (token.type === "heading") headings.push({ offset: start, depth: token.depth });
      offset = start + token.raw.length;
    }
    const rendered = Array.from(preview.children).filter((element) => /^H[1-6]$/.test(element.tagName));
    if (!headings.length || headings.length !== rendered.length || headings.some((heading, index) => rendered[index]!.tagName !== `H${heading.depth}`)) return fallback;

    const mirror = document.createElement("div");
    const style = getComputedStyle(source);
    Object.assign(mirror.style, {
      position: "fixed", top: "0", left: "0", visibility: "hidden", pointerEvents: "none",
      width: `${source.clientWidth}px`, height: "auto", minHeight: "0", margin: "0", border: "0",
      boxSizing: "border-box", whiteSpace: "pre-wrap", overflowWrap: "break-word",
      padding: style.padding, fontFamily: style.fontFamily, fontSize: style.fontSize,
      fontWeight: style.fontWeight, fontStyle: style.fontStyle, lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing, wordSpacing: style.wordSpacing, tabSize: style.tabSize,
      textIndent: style.textIndent, textAlign: style.textAlign, direction: style.direction,
      wordBreak: style.wordBreak, textTransform: style.textTransform,
    });
    mirror.setAttribute("aria-hidden", "true");
    const markers: HTMLElement[] = [];
    let previous = 0;
    for (const heading of headings) {
      mirror.append(document.createTextNode(markdown.slice(previous, heading.offset)));
      const marker = document.createElement("span");
      marker.textContent = "\u200b";
      mirror.append(marker);
      markers.push(marker);
      previous = heading.offset;
    }
    mirror.append(document.createTextNode(markdown.slice(previous)));
    document.body.append(mirror);
    try {
      const result: Anchor[] = [fallback[0]!];
      const mirrorTop = mirror.getBoundingClientRect().top;
      const previewTop = preview.getBoundingClientRect().top + preview.clientTop;
      for (let index = 0; index < headings.length; index += 1) {
        const point = {
          source: markers[index]!.getBoundingClientRect().top - mirrorTop,
          preview: rendered[index]!.getBoundingClientRect().top - previewTop + preview.scrollTop,
        };
        const last = result[result.length - 1]!;
        if (point.source > last.source && point.preview > last.preview && point.source < fallback[1]!.source && point.preview < fallback[1]!.preview) result.push(point);
      }
      result.push(fallback[1]!);
      return result;
    } finally { mirror.remove(); }
  }

  function sync(): void {
    frame = 0;
    if (destroyed) return;
    if (restoration) { restorePosition(); return; }
    if (!isEnabled() || !source.clientHeight || !preview.clientHeight) return;
    // A short/hidden pane has no useful scroll position; it must not reset a longer pane.
    if (maxScroll(source) <= 1 || maxScroll(preview) <= 1) return;
    const from = panes[active];
    const other: Pane = active === "source" ? "preview" : "source";
    const target = panes[other];
    anchors ??= measureAnchors();
    let next = maxScroll(target);
    for (let index = 1; index < anchors.length; index += 1) {
      const end = anchors[index]!;
      if (from.scrollTop > end[active]) continue;
      const start = anchors[index - 1]!;
      const portion = Math.max(0, Math.min(1, (from.scrollTop - start[active]) / (end[active] - start[active])));
      next = start[other] + portion * (end[other] - start[other]);
      break;
    }
    if (Math.abs(target.scrollTop - next) < 1) return;
    target.scrollTop = next;
    positions[other] = point(target);
    // Native scroll events arrive later, after the assignment's call stack has finished.
    expected.set(target, point(target));
  }

  function schedule(): void {
    if (!destroyed && !frame) frame = requestAnimationFrame(sync);
  }
  function invalidate(): void { anchors = null; schedule(); }
  function onScroll(event: Event): void {
    const element = event.currentTarget as HTMLElement;
    const programmed = expected.get(element);
    expected.delete(element);
    // display:none reports zero offsets, although the pane's reading position
    // should survive collapsing the preview or hiding the entire editor page.
    if (!element.clientHeight) return;
    positions[element === source ? "source" : "preview"] = point(element);
    if (programmed && Math.abs(element.scrollTop - programmed.top) < 1 && Math.abs(element.scrollLeft - programmed.left) < 1) return;
    // Layout and native scroll anchoring can move a pane while its images load.
    // Actual user input cancels restoration in onIntent before scrolling begins.
    if (restoration) { schedule(); return; }
    active = element === source ? "source" : "preview";
    schedule();
  }
  function onIntent(event: Event): void {
    const element = event.currentTarget as HTMLElement;
    active = element === source ? "source" : "preview";
    restoration = null;
    expected.delete(element);
  }
  const intentEvents = ["wheel", "pointerdown", "touchstart", "keydown"] as const;
  for (const element of [source, preview]) {
    element.addEventListener("scroll", onScroll, { passive: true });
    for (const name of intentEvents) element.addEventListener(name, onIntent, { passive: true });
  }
  preview.addEventListener("load", invalidate, true);
  preview.addEventListener("error", invalidate, true);
  preview.addEventListener("loadedmetadata", invalidate, true);
  const observer = new ResizeObserver(invalidate);
  function observeLayout(): void {
    observer.disconnect();
    observer.observe(source);
    observer.observe(preview);
    for (const element of preview.children) observer.observe(element);
  }
  observeLayout();

  return {
    refresh() {
      if (destroyed) return;
      previewReady = true;
      observeLayout();
      invalidate();
    },
    layoutChanged: invalidate,
    sourceChanged() {
      restoration = null;
      previewReady = false;
      active = "source";
      invalidate();
    },
    getState() {
      if (restoration) return copyState(restoration);
      rememberVisiblePositions();
      return copyState({ ...positions, active });
    },
    restore(state) {
      if (destroyed) return;
      restoration = copyState(state);
      positions.source = { ...state.source };
      positions.preview = { ...state.preview };
      active = state.active;
      settledRestoreFrames = 0;
      expected.clear();
      anchors = null;
      schedule();
    },
    preparePreviewToggle() {
      if (destroyed) return;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (restoration) {
        // A toggle may happen while the initial preview is still compiling.
        // Keep its target until real content is ready, and preserve the visible
        // source position as the layout changes around it.
        if (source.clientHeight) {
          restorePane(source, restoration.source);
          restoration.source = point(source);
        }
        restoration.active = "source";
      } else {
        // Complete the current pane's scroll sync before changing its layout.
        sync();
      }
      rememberVisiblePositions();
      // While the preview is collapsed, the source is the reading reference.
      // Expanding must follow its current position instead of a hidden zero or
      // a stale preview snapshot from before the source was scrolled.
      active = "source";
      anchors = null;
    },
    destroy() {
      destroyed = true;
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      for (const element of [source, preview]) {
        element.removeEventListener("scroll", onScroll);
        for (const name of intentEvents) element.removeEventListener(name, onIntent);
      }
      preview.removeEventListener("load", invalidate, true);
      preview.removeEventListener("error", invalidate, true);
      preview.removeEventListener("loadedmetadata", invalidate, true);
      expected.clear();
      anchors = null;
      restoration = null;
    },
  };
}
