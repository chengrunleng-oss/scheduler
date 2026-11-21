// TEST-V10-039：键盘快捷键的单一事实来源。
//
// 三处共用这份定义，避免「按钮提示 / 帮助弹窗 / 实际按键」互相漂移：
//   1. ui/events.ts 的全局 keydown（以及编辑器工具栏的 Ctrl+B / Ctrl+I）；
//   2. 按钮的 hover 提示（title 里带 `（键）`，aria-label 保持纯动作名，不影响读屏与选择器）；
//   3. 快捷键帮助弹窗的列表。
//
// `plain` 是「焦点不在输入控件里」时的裸键；`safe` 是**在编辑文档（输入框/文本域/可编辑区）里也生效**的
// Ctrl 组合——单键快捷键在编辑器里会被当成正文输入，所以这些动作额外提供 Ctrl 版本。
export type ShortcutId =
  | "help"
  | "newTask"
  | "search"
  | "fullscreen"
  | "closeLayers"
  | "undo"
  | "redo"
  | "saveWorklog"
  | "bold"
  | "italic";

interface ShortcutSpec {
  /** 非输入态可用的键；null 表示只有 Ctrl 组合。 */
  plain: string | null;
  /** 输入态也可用（Ctrl 组合）；null 表示不支持在输入态触发。 */
  safe: string | null;
  label: string;
  /** 帮助弹窗里的补充说明（可选）。 */
  note?: string;
}

export const SHORTCUTS: Record<ShortcutId, ShortcutSpec> = {
  help: { plain: "?", safe: "Ctrl+?", label: "打开 / 关闭快捷键帮助" },
  newTask: { plain: "N", safe: null, label: "新建任务", note: "单一分支沿用当前文件夹，多选时新建到根目录" },
  search: { plain: "/", safe: "Ctrl+F", label: "聚焦搜索框", note: "搜索所选文件夹中的任务，也可按 Ctrl+/" },
  fullscreen: { plain: null, safe: "Ctrl+Shift+Enter", label: "全屏显示 / 退出任务工作区", note: "工作区没打开时不拦截" },
  closeLayers: { plain: "Esc", safe: "Esc", label: "逐层退出：弹窗 → 图片灯箱 → 区块放大 → 全屏 → 任务工作区" },
  undo: { plain: "Ctrl+Z", safe: null, label: "撤销", note: "在编辑框里保留浏览器的文本撤销" },
  redo: { plain: "Ctrl+Shift+Z", safe: null, label: "重做", note: "在编辑框里保留浏览器的文本重做" },
  saveWorklog: { plain: "Ctrl+S", safe: "Ctrl+S", label: "立即保存当前记录" },
  bold: { plain: "Ctrl+B", safe: "Ctrl+B", label: "加粗" },
  italic: { plain: "Ctrl+I", safe: "Ctrl+I", label: "斜体" },
};

/** 悬停提示里显示的键位，例如 `Ctrl+Shift+Enter`、`Ctrl+S`。 */
export function shortcutHint(id: ShortcutId): string {
  const spec = SHORTCUTS[id];
  const keys = [spec.plain, spec.safe].filter((key, index, all): key is string => Boolean(key) && all.indexOf(key) === index);
  return keys.join(" / ");
}

/** 给按钮/输入框的 title 追加键位提示（aria-label 不变）。 */
export function withShortcut(label: string, id: ShortcutId): string {
  return `${label}（${shortcutHint(id)}）`;
}

/** 帮助弹窗的行：`[键位, 说明]`。 */
export function shortcutHelpRows(): Array<[string, string]> {
  const rows = (Object.keys(SHORTCUTS) as ShortcutId[]).map((id): [string, string] => {
    const spec = SHORTCUTS[id];
    return [shortcutHint(id), spec.note ? `${spec.label}——${spec.note}` : spec.label];
  });
  return [...rows, ...CONTEXTUAL_ROWS];
}

// 只在特定焦点/上下文里有意义的键（列表、标签页），不挂在任何按钮上，但帮助弹窗要列出来。
const CONTEXTUAL_ROWS: Array<[string, string]> = [
  ["↑ / ↓", "在任务列表中移动选择"],
  ["Enter / Space", "打开选中任务的工作区"],
  ["Alt + ↑ / ↓", "在当前文件夹内上移 / 下移任务"],
  ["Alt + 1 / 2", "将选中任务设为高 / 低优先级"],
  ["← / →", "在任务工作区标签之间切换"],
];

/** 把快捷键帮助渲染进容器（`<dl class="shortcut-list">`），键帽逐个包 `<kbd>`。 */
export function renderShortcutHelp(host: HTMLElement): void {
  host.replaceChildren();
  for (const [keys, description] of shortcutHelpRows()) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const tokens = keys.split(/\s*([+/])\s*/).filter((token) => token.trim().length > 0);
    for (const token of tokens) {
      if (token === "/" || token === "+") {
        term.append(document.createTextNode(` ${token} `));
        continue;
      }
      const kbd = document.createElement("kbd");
      kbd.textContent = token.trim();
      term.append(kbd);
    }
    const detail = document.createElement("dd");
    detail.textContent = description;
    row.append(term, detail);
    host.append(row);
  }
}
