import { renderPlainMarkdown } from "./markdown-render.js";
import { icon, type IconName } from "./icons.js";
import { withShortcut } from "./shortcuts.js";
import { createMarkdownScrollSync, type MarkdownScrollState } from "./markdown-scroll-sync.js";

export interface MarkdownEditorOptions {
  host: HTMLElement;
  value: string;
  placeholder: string;
  readonly: boolean;
  onChange(value: string): void;
  onSave(): void;
  // 渲染回调：调用方可传入带 attachment: 解析的渲染器；缺省退回纯 marked 渲染。
  render?: ((markdown: string) => Promise<string>) | undefined;
  // 拖入/粘贴文件入库回调：返回要插入到光标处的 Markdown 片段；返回 null 表示无内容插入。
  uploadFiles?: ((files: File[]) => Promise<string | null>) | undefined;
  // TEST-V08-033：追加到工具栏末尾（“收起/展开编译稿”键右侧）的按钮，如区块放大按钮。
  toolbarExtras?: HTMLElement[] | undefined;
  // TEST-V10-034：两块窗格的名称（工具栏左侧标源码块，右侧切换键标编译稿块）。
  sourceLabel?: string | undefined;
  previewLabel?: string | undefined;
  // TEST-V10-015：源码 / 预览分栏比例（0.2–0.8），拖动分隔条或按方向键时回调。
  splitRatio?: number | undefined;
  onSplitRatioChange?: ((ratio: number) => void) | undefined;
}

export interface MarkdownEditorViewState extends MarkdownScrollState {
  previewExpanded: boolean;
}

export interface MarkdownEditorHandle {
  getMarkdown(): string;
  getViewState(): MarkdownEditorViewState;
  restoreViewState(state: MarkdownEditorViewState): void;
  focus(): void;
  setReadonly(value: boolean): void;
  // 输入法合成中（拼音未提交为汉字）时为 true；保存方应跳过并稍后重试。
  isComposing(): boolean;
  destroy(): Promise<void>;
}

interface ToolbarAction {
  icon: IconName;
  label: string;
  apply(): void;
}

// 源码编辑 + 实时渲染编译稿：两块常驻（TEST-V10-034），窄容器上下分栏、宽容器左右分栏。
// 拖入或粘贴文件时交给 uploadFiles 回调入库并插入 attachment: 引用。
export async function createMarkdownEditor(options: MarkdownEditorOptions): Promise<MarkdownEditorHandle> {
  options.host.replaceChildren();
  options.host.dataset.editorState = "loading";
  try {
    return buildEditor(options);
  } finally {
    options.host.dataset.editorState = "ready";
  }
}

function buildEditor(options: MarkdownEditorOptions): MarkdownEditorHandle {
  let readonly = options.readonly;
  let destroyed = false;
  let previewVersion = 0;
  let previewTimer = 0;
  let composing = false;

  const shell = document.createElement("div");
  shell.className = "markdown-shell";

  const toolbar = document.createElement("div");
  toolbar.className = "markdown-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Markdown 工具");
  // TEST-V10-034：两块窗格各有名字——工具栏左侧标源码块，右侧切换键标编译稿块。
  const sourceLabel = options.sourceLabel ?? "源码";
  const previewLabel = options.previewLabel ?? "编译稿";
  const sourceName = document.createElement("span");
  sourceName.className = "markdown-pane-label";
  sourceName.textContent = sourceLabel;
  toolbar.append(sourceName);

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "markdown-preview-toggle";
  toggle.dataset.previewToggle = "true";
  toggle.setAttribute("aria-pressed", "true");
  // TEST-V10-034：源码与编译稿两块常驻（历史记录选中哪条就显示哪条的源码与编译稿），
  // 这个按钮从「源码/预览切换」改为「专注源码：收起/展开编译稿」。
  toggle.title = `收起${previewLabel}，只看${sourceLabel}`;
  toggle.setAttribute("aria-label", toggle.title);
  toggle.append(icon("Eye", 15));
  toggle.append(document.createTextNode(previewLabel));

  const split = document.createElement("div");
  split.className = "markdown-fallback";
  const textarea = document.createElement("textarea");
  textarea.className = "markdown-source";
  textarea.value = options.value;
  textarea.placeholder = options.placeholder;
  textarea.readOnly = readonly;
  textarea.spellcheck = false;
  textarea.setAttribute("aria-label", `${sourceLabel}编辑器`);
  const preview = document.createElement("div");
  preview.className = "markdown-preview rendered-markdown";
  preview.setAttribute("aria-label", previewLabel);
  // TEST-V10-015：源码 / 编译稿之间的分隔条可拖拽（放大视图与普通工作区共用）。
  const splitter = document.createElement("div");
  splitter.className = "markdown-splitter";
  splitter.setAttribute("role", "separator");
  splitter.setAttribute("aria-label", `调整${sourceLabel}与${previewLabel}的大小`);
  splitter.tabIndex = 0;
  split.append(textarea, splitter, preview);
  shell.append(toolbar, split);
  options.host.append(shell);
  // TEST-V10-034：两块常驻，默认展开（窄容器里上下分栏、宽容器里左右分栏，由 CSS 容器查询决定）。
  split.classList.add("preview-mode");
  const scrollSync = createMarkdownScrollSync(textarea, preview, () => split.classList.contains("preview-mode"));

  const clampSplitRatio = (value: number): number => Math.max(0.2, Math.min(0.8, value));
  let splitRatio = clampSplitRatio(options.splitRatio ?? 0.5);
  function applySplitRatio(ratio: number): void {
    splitRatio = clampSplitRatio(ratio);
    split.style.setProperty("--md-source-ratio", `${(splitRatio * 100).toFixed(1)}%`);
  }
  applySplitRatio(splitRatio);

  // TEST-V10-034：分栏方向由 CSS 容器查询决定（同一容器宽度下左右/上下分栏）——
  // 这里读实际生效的 grid-template-columns 判断轴向，拖拽与方向键按轴向换算比例。
  const isSideBySide = (): boolean => getComputedStyle(split).gridTemplateColumns.split(" ").length > 1;

  splitter.addEventListener("pointerdown", (event) => {
    if (!split.classList.contains("preview-mode")) return;
    event.preventDefault();
    splitter.setPointerCapture(event.pointerId);
    splitter.classList.add("is-dragging");
    const apply = (clientX: number, clientY: number) => {
      const rect = split.getBoundingClientRect();
      const sideBySide = isSideBySide();
      const size = sideBySide ? rect.width : rect.height;
      if (size <= 0) return;
      const position = (sideBySide ? clientX - rect.left : clientY - rect.top) / size;
      applySplitRatio(position);
    };
    apply(event.clientX, event.clientY);
    const move = (moveEvent: PointerEvent) => apply(moveEvent.clientX, moveEvent.clientY);
    const end = (endEvent: PointerEvent) => {
      splitter.releasePointerCapture(endEvent.pointerId);
      splitter.removeEventListener("pointermove", move);
      splitter.removeEventListener("pointerup", end);
      splitter.classList.remove("is-dragging");
      options.onSplitRatioChange?.(splitRatio);
    };
    splitter.addEventListener("pointermove", move);
    splitter.addEventListener("pointerup", end);
  });
  splitter.addEventListener("dblclick", () => {
    if (!split.classList.contains("preview-mode")) return;
    applySplitRatio(0.5);
    options.onSplitRatioChange?.(splitRatio);
  });
  splitter.addEventListener("keydown", (event) => {
    const sideBySide = isSideBySide();
    const forward = sideBySide ? "ArrowLeft" : "ArrowUp";
    const backward = sideBySide ? "ArrowRight" : "ArrowDown";
    if (event.key !== forward && event.key !== backward) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.1 : 0.025;
    applySplitRatio(splitRatio + (event.key === forward ? step : -step));
    options.onSplitRatioChange?.(splitRatio);
  });

  // ---- 渲染预览 ----
  async function renderPreview(): Promise<void> {
    const version = ++previewVersion;
    const markdown = textarea.value;
    const html = options.render ? await options.render(markdown) : renderPlainMarkdown(markdown);
    if (destroyed || version !== previewVersion || markdown !== textarea.value) return;
    preview.innerHTML = html;
    scrollSync.refresh();
  }

  function schedulePreview(): void {
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(() => { void renderPreview(); }, 120);
  }

  // ---- 源码变更 ----
  function emitChange(): void {
    scrollSync.sourceChanged();
    schedulePreview();
    options.onChange(textarea.value);
  }

  // ---- 光标处插入 ----
  function wrapSelection(before: string, after: string, placeholder: string): void {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;
    const selected = textarea.value.slice(start, end) || placeholder;
    textarea.setRangeText(before + selected + after, start, end, "end");
    textarea.setSelectionRange(start + before.length, start + before.length + selected.length);
    emitChange();
    textarea.focus();
  }

  function insertLine(prefix: string, placeholder: string): void {
    const start = textarea.selectionStart ?? textarea.value.length;
    const atLineStart = start === 0 || textarea.value[start - 1] === "\n";
    textarea.setRangeText((atLineStart ? "" : "\n") + prefix + placeholder, start, start, "end");
    textarea.setSelectionRange(start + (atLineStart ? 0 : 1) + prefix.length, start + (atLineStart ? 0 : 1) + prefix.length + placeholder.length);
    emitChange();
    textarea.focus();
  }

  // ---- 文件入库 ----
  async function ingestFiles(files: File[]): Promise<void> {
    if (!files.length || !options.uploadFiles || readonly) return;
    try {
      const snippet = await options.uploadFiles(files);
      if (!snippet) return;
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? start;
      const needsBreak = textarea.value && !textarea.value.endsWith("\n") && !snippet.startsWith("\n");
      textarea.setRangeText((needsBreak ? "\n\n" : "\n") + snippet, start, end, "end");
      emitChange();
      textarea.focus();
    } catch (error) {
      // 入库回调自行提示错误；这里仅确保不打断编辑。
      void error;
    }
  }

  function pickFiles(accept: string): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => {
      if (input.files?.length) void ingestFiles([...input.files]);
      input.remove();
    });
    input.click();
  }

  const actions: ToolbarAction[] = [
    // TEST-V10-039：加粗/斜体带 Ctrl+B / Ctrl+I 快捷键，悬停提示里显示（编辑文档时也生效）。
    { icon: "Bold", label: withShortcut("加粗", "bold"), apply: () => wrapSelection("**", "**", "加粗文字") },
    { icon: "Italic", label: withShortcut("斜体", "italic"), apply: () => wrapSelection("*", "*", "斜体文字") },
    { icon: "Heading1", label: "标题", apply: () => insertLine("## ", "标题") },
    { icon: "Quote", label: "引用", apply: () => insertLine("> ", "引用内容") },
    { icon: "List", label: "无序列表", apply: () => insertLine("- ", "列表项") },
    { icon: "ListOrdered", label: "有序列表", apply: () => insertLine("1. ", "列表项") },
    { icon: "ListChecks", label: "待办列表", apply: () => insertLine("- [ ] ", "待办事项") },
    { icon: "Code", label: "行内代码", apply: () => wrapSelection("`", "`", "代码") },
    { icon: "Table", label: "表格", apply: () => insertLine("| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |", "表格") },
    { icon: "Link", label: "链接", apply: () => wrapSelection("[", "](https://)", "链接文字") },
    { icon: "ImagePlus", label: "插入图片附件", apply: () => pickFiles("image/*") },
    { icon: "Paperclip", label: "插入文件附件", apply: () => pickFiles("*") },
  ];
  for (const action of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "markdown-tool";
    button.title = action.label;
    button.setAttribute("aria-label", action.label);
    button.append(icon(action.icon, 15));
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => action.apply());
    toolbar.append(button);
  }
  toolbar.append(toggle);
  // TEST-V08-033：外部按钮（如区块放大）放在“收起/展开编译稿”键右侧。
  for (const extra of options.toolbarExtras ?? []) toolbar.append(extra);

  function setPreviewExpanded(expanded: boolean): void {
    split.classList.toggle("preview-mode", expanded);
    toggle.setAttribute("aria-pressed", String(expanded));
    toggle.title = expanded ? `收起${previewLabel}，只看${sourceLabel}` : `展开${previewLabel}`;
    toggle.setAttribute("aria-label", toggle.title);
    toggle.replaceChildren(icon(expanded ? "Eye" : "FilePenLine", 15), document.createTextNode(expanded ? previewLabel : `展开${previewLabel}`));
  }

  toggle.addEventListener("click", () => {
    // TEST-V10-034：不再切换源码/预览，而是收起或展开编译稿（专注写源码）。
    const expanded = !split.classList.contains("preview-mode");
    scrollSync.preparePreviewToggle();
    const sourcePosition = scrollSync.getState().source;
    setPreviewExpanded(expanded);
    if (expanded) void renderPreview();
    else {
      // Focusing a textarea can scroll its old caret into view even when the
      // user was reading a different paragraph in the synchronized preview.
      textarea.focus({ preventScroll: true });
      textarea.scrollTop = sourcePosition.top;
      textarea.scrollLeft = sourcePosition.left;
    }
    scrollSync.layoutChanged();
  });

  // ---- 事件 ----
  const onInput = () => {
    // TEST-V08-017：输入法合成中不触发保存/预览，避免拼音中间态被持久化，
    // 也不打断候选词选择；compositionend 时统一提交最终值。
    if (composing) return;
    emitChange();
  };
  const onCompositionStart = () => { composing = true; };
  const onCompositionEnd = () => {
    composing = false;
    emitChange();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "s") {
      event.preventDefault();
      options.onSave();
      return;
    }
    // TEST-V10-039：编辑文档时也可用的加粗/斜体快捷键（工具栏按钮的悬停提示里列出）。
    if (readonly || composing) return;
    if (key === "b") {
      event.preventDefault();
      wrapSelection("**", "**", "加粗文字");
      return;
    }
    if (key === "i") {
      event.preventDefault();
      wrapSelection("*", "*", "斜体文字");
    }
  };
  // 拖放/粘贴文件入库：监听绑定在编辑器宿主上，覆盖工具栏、源码与预览整块区域，
  // 而不是只覆盖 textarea；dragover 必须 preventDefault，浏览器才会把从资源管理器
  // 拖入的文件交给页面处理。
  // TEST-V09-013：编辑器拖拽支持文件夹——递归收集目录内全部文件（相对路径命名），避免把不可读的目录条目当文件入库导致 NotFoundError。
  async function collectDroppedFiles(event: DragEvent): Promise<File[]> {
    const dt = event.dataTransfer;
    if (!dt) return [];
    const items = dt.items ? Array.from(dt.items) : [];
    if (items.length) {
      const out: File[] = [];
      for (const item of items) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.() ?? null;
        // TEST-V09-013：目录一律递归收集（避免把 getAsFile 返回的、以文件夹命名的不可读伪文件当文件入库），非目录才用 getAsFile。
        if (entry?.isDirectory) out.push(...await filesFromEntry(entry));
        else if (file) out.push(file);
        else if (entry) out.push(...await filesFromEntry(entry));
      }
      if (out.length) return out;
    }
    return Array.from(dt.files ?? []);
  }
  async function filesFromEntry(entry: FileSystemEntry): Promise<File[]> {
    const out: File[] = [];
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      out.push(makePathFile(file, entry.fullPath.replace(/^\//, "")));
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      let batch = await readAllDirectoryEntries(reader);
      while (batch.length) {
        for (const child of batch) out.push(...await filesFromEntry(child));
        batch = await readAllDirectoryEntries(reader);
      }
    }
    return out;
  }
  function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
    return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  }
  function makePathFile(file: File, relativePath: string): File {
    return new File([file], relativePath || file.name, { type: file.type, lastModified: file.lastModified });
  }
  const acceptsFiles = (transfer: DataTransfer | null | undefined): boolean => {
    if (!options.uploadFiles || readonly || !transfer) return false;
    return [...transfer.items].some((item) => item.kind === "file");
  };
  let dragDepth = 0;
  const onDragEnter = (event: DragEvent) => {
    if (!acceptsFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepth += 1;
    shell.classList.add("drag-active");
  };
  const onDragOver = (event: DragEvent) => {
    if (!acceptsFiles(event.dataTransfer)) return;
    event.preventDefault();
  };
  const onDragLeave = () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) shell.classList.remove("drag-active");
  };
  const onDrop = async (event: DragEvent) => {
    dragDepth = 0;
    shell.classList.remove("drag-active");
    if (!acceptsFiles(event.dataTransfer)) return;
    event.preventDefault();
    const files = await collectDroppedFiles(event);
    if (files.length) void ingestFiles(files);
  };
  const onPaste = (event: ClipboardEvent) => {
    if (!options.uploadFiles || readonly) return;
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length) return;
    event.preventDefault();
    void ingestFiles(files);
  };
  textarea.addEventListener("input", onInput);
  textarea.addEventListener("compositionstart", onCompositionStart);
  textarea.addEventListener("compositionend", onCompositionEnd);
  textarea.addEventListener("keydown", onKeyDown);
  options.host.addEventListener("dragenter", onDragEnter);
  options.host.addEventListener("dragover", onDragOver);
  options.host.addEventListener("dragleave", onDragLeave);
  options.host.addEventListener("drop", onDrop);
  options.host.addEventListener("paste", onPaste);

  void renderPreview();

  // TEST-V10-036：主题切换时重绘编译稿——Mermaid 图的调色板取自 CSS 变量，需要按新主题重渲染。
  const themeObserver = new MutationObserver(() => {
    if (destroyed) return;
    void renderPreview();
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  return {
    getMarkdown: () => textarea.value,
    getViewState: () => ({ ...scrollSync.getState(), previewExpanded: split.classList.contains("preview-mode") }),
    restoreViewState(state) {
      if (destroyed) return;
      setPreviewExpanded(state.previewExpanded);
      scrollSync.restore({ ...state, active: state.previewExpanded ? state.active : "source" });
    },
    focus: () => textarea.focus(),
    isComposing: () => composing,
    setReadonly(value: boolean) {
      readonly = value;
      textarea.readOnly = value;
      toolbar.hidden = value;
    },
    async destroy() {
      destroyed = true;
      window.clearTimeout(previewTimer);
      scrollSync.destroy();
      themeObserver.disconnect();
      textarea.removeEventListener("input", onInput);
      textarea.removeEventListener("compositionstart", onCompositionStart);
      textarea.removeEventListener("compositionend", onCompositionEnd);
      textarea.removeEventListener("keydown", onKeyDown);
      options.host.removeEventListener("dragenter", onDragEnter);
      options.host.removeEventListener("dragover", onDragOver);
      options.host.removeEventListener("dragleave", onDragLeave);
      options.host.removeEventListener("drop", onDrop);
      options.host.removeEventListener("paste", onPaste);
      options.host.replaceChildren();
    },
  };
}
