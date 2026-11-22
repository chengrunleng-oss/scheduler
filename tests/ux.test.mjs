// 源文件级接线断言（TEST-V10-005..009）：不需要 Vite，可在受限环境直接运行。
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [taskBoard, appSidebar, taskWorkspace, appDialogs, rendererTs, mainTs, eventsTs, dialogsTs, selectorsTs, layoutCss, responsiveCss, workspaceSizeTs, storeTs, markdownEditorTs, workspaceTs, typesTs, dragDropTs, statesCss, shortcutsTs] = await Promise.all([
  readFile(new URL("../src/components/TaskBoard.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/AppSidebar.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/TaskWorkspace.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/AppDialogs.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/renderer.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/events.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/dialogs.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/selectors.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/layout.css", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/responsive.css", import.meta.url), "utf8"),
  readFile(new URL("../src/workspace-size.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/store.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/markdown-editor.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/workspace.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/types.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/drag-drop.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/states.css", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/shortcuts.ts", import.meta.url), "utf8"),
]);

test("主题开关同时出现在顶栏和显示设置，支持跟随系统（TEST-V10-005）", () => {
  assert.match(appSidebar, /class="sidebar-section display-section"/);
  assert.match(appSidebar, /id="themeToggle"/);
  assert.match(appSidebar, /id="themeSystem"/);
  assert.match(taskBoard, /id="themeQuickToggle"/);
  assert.doesNotMatch(responsiveCss, /\.theme-control \{ display: none; \}/);
});

test("任务列表使用 list/listitem 语义，选中态用 aria-current（TEST-V10-006）", () => {
  assert.match(taskBoard, /id="taskList" class="task-list" role="list"/);
  assert.doesNotMatch(taskBoard, /role="listbox"/);
  assert.match(rendererTs, /node\.setAttribute\("role", "listitem"\)/);
  assert.match(rendererTs, /node\.setAttribute\("aria-current", "true"\)/);
  assert.doesNotMatch(rendererTs, /node\.setAttribute\("aria-selected"/);
});

test("任务区提供骨架与不可用提示，且提示可操作（TEST-V10-007）", () => {
  assert.match(taskBoard, /class="task-skeleton"/);
  assert.match(taskBoard, /正在读取本地工作区/);
  assert.match(taskBoard, /id="emptyStateAction"/);
  assert.match(selectorsTs, /emptyStateAction: requiredElement\("#emptyStateAction"\)/);
  assert.match(mainTs, /els\.emptyStateAction\.addEventListener\("click"/);
  assert.match(layoutCss, /\.skeleton-row/);
  assert.match(layoutCss, /prefers-reduced-motion/);
});

test("快捷键帮助弹窗、侧栏入口与按键绑定一致（TEST-V10-008/039）", () => {
  assert.match(appDialogs, /id="shortcutDialog"/);
  // TEST-V10-039：帮助列表由 shortcuts.ts 的注册表动态渲染（含 Ctrl 变体），模板里只留容器。
  assert.match(appDialogs, /<article class="shortcut-document markdown-preview" id="shortcutList"[^>]*><\/article>/);
  assert.match(shortcutsTs, /renderPlainMarkdown\(shortcutHelpMarkdown\(\)\)/);
  assert.match(shortcutsTs, /newTask: \{ plain: null, safe: "Ctrl\+N",/);
  assert.match(shortcutsTs, /help: \{ plain: "\?", safe: "Ctrl\+\?", label: "打开 \/ 关闭快捷键帮助" \}/);
  assert.match(shortcutsTs, /search: \{ plain: "\/", safe: "Ctrl\+F", label: "聚焦搜索框"/);
  assert.match(shortcutsTs, /fullscreen: \{ plain: null, safe: "Ctrl\+Shift\+Enter", label: "全屏显示 \/ 退出任务工作区"/);
  assert.match(shortcutsTs, /undo: \{ plain: "Ctrl\+Z", safe: null, label: "撤销"/);
  assert.match(shortcutsTs, /redo: \{ plain: "Ctrl\+Shift\+Z", safe: null, label: "重做"/);
  assert.match(shortcutsTs, /bold: \{ plain: "Ctrl\+B", safe: "Ctrl\+B", label: "加粗" \}/);
  assert.match(shortcutsTs, /italic: \{ plain: "Ctrl\+I", safe: "Ctrl\+I", label: "斜体" \}/);
  assert.match(shortcutsTs, /\["↑ \/ ↓", "在任务列表中移动选择"\]/);
  assert.match(eventsTs, /renderShortcutHelp\(els\.shortcutList\)/);
  assert.match(appSidebar, /id="shortcutHelp"/);
  assert.match(selectorsTs, /shortcutHelp: requiredElement\("#shortcutHelp"\)/);
  assert.match(selectorsTs, /shortcutDialog: requiredElement\("#shortcutDialog"\)/);
  assert.match(selectorsTs, /shortcutList: requiredElement\("#shortcutList"\)/);
  assert.match(dialogsTs, /showShortcuts\(\): void/);
  assert.match(eventsTs, /els\.shortcutHelp\.addEventListener\("click"/);
  assert.match(eventsTs, /key === "\?" && !typing/);
  assert.match(eventsTs, /key === "\/" && !typing/);
  assert.match(eventsTs, /els\.searchInput\.focus\(\)/);
  // 帮助里承诺的按键必须与实现对应。
  assert.match(eventsTs, /event\.key === "ArrowDown"/);
  assert.match(eventsTs, /event\.key === "Enter" \|\| event\.key === " "/);
  assert.match(eventsTs, /event\.altKey && \(event\.key === "1" \|\| event\.key === "2"\)/);
  assert.match(eventsTs, /event\.key === "ArrowRight"/);
  // 全屏改为 Ctrl+Shift+Enter；裸 F 不再绑定，Ctrl+F 聚焦当前任务范围的搜索。
  assert.doesNotMatch(eventsTs, /key === "f" \|\| key === "F"/);
  assert.match(eventsTs, /key === "Enter" && event\.shiftKey && detailPanelOpen/);
  // TEST-V10-039：编辑文档（输入控件）里也能用的 Ctrl 变体。
  assert.match(eventsTs, /if \(modified && !event\.altKey\) \{/);
  assert.match(eventsTs, /\(letter === "f" \|\| letter === "\/"\) && !event\.shiftKey/);
  assert.match(eventsTs, /void focusTaskSearch\(\)/);
  assert.match(eventsTs, /if \(key === "\?" \|\| \(event\.shiftKey && letter === "\/"\)\) \{/);
  assert.match(eventsTs, /if \(!typing && !event\.altKey && letter === "z"\) \{/);
  assert.match(eventsTs, /void runHistoryOperation\(event\.shiftKey \? "redo" : "undo"\)/);
  assert.match(markdownEditorTs, /if \(key === "b"\)/);
  assert.match(markdownEditorTs, /if \(key === "i"\)/);
  assert.match(markdownEditorTs, /withShortcut\("加粗", "bold"\)/);
  assert.match(markdownEditorTs, /withShortcut\("斜体", "italic"\)/);
  assert.match(shortcutsTs, /fullscreen: \{ plain: null, safe: "Ctrl\+Shift\+Enter", label: "全屏显示 \/ 退出任务工作区"/);
  assert.match(shortcutsTs, /label: "逐层退出：弹窗 → 图片灯箱 → 区块放大 → 全屏 → 任务工作区" \}/);
});

test("顶栏数据动作与附件一次性动作收进菜单（TEST-V10-009）", () => {
  assert.match(taskBoard, /id="dataMenu"/);
  for (const id of ["importData", "importHistory", "exportData"]) {
    assert.match(taskBoard, new RegExp(`id="${id}"`), `数据菜单缺少 ${id}`);
  }
  assert.match(taskWorkspace, /class="attachment-more"/);
  // TEST-V10-033：「导入长期描述」随长期描述区块下线，只剩「导入到当前记录」与「整理内嵌图片」。
  for (const id of ["importWorklog", "migrateEmbeddedImages"]) {
    assert.match(taskWorkspace, new RegExp(`id="${id}"`), `更多菜单缺少 ${id}`);
  }
  assert.doesNotMatch(taskWorkspace, /importDescription/);
  assert.match(taskWorkspace, /导入到当前记录/);
  assert.match(selectorsTs, /dataMenu: requiredElement\("#dataMenu"\)/);
  assert.match(eventsTs, /els\.dataMenu\.addEventListener\("click"/);
  assert.match(layoutCss, /\.topbar-menu-popup/);
  assert.match(layoutCss, /\.attachment-more-popup/);
});

test("Esc 分层退出，最后关闭任务工作区（TEST-V10-011）", () => {
  assert.match(eventsTs, /event\.key !== "Escape" \|\| event\.defaultPrevented/);
  assert.match(eventsTs, /document\.querySelector\("dialog\[open\]"\)/);
  assert.match(eventsTs, /isLightboxOpen\(\)/);
  assert.match(eventsTs, /document\.querySelector\("\.zoom-overlay"\)/);
  assert.match(eventsTs, /void closeDetail\(\)/);
  // TEST-V10-032/039：区块放大之后、关闭工作区之前退出全屏——文案在快捷键注册表里。
  assert.match(eventsTs, /if \(isWorkspaceFullscreen\(\)\) \{ event\.preventDefault\(\); setWorkspaceFullscreen\(false\); return; \}/);
  assert.match(shortcutsTs, /closeLayers: \{ plain: "Esc", safe: "Esc", label: "逐层退出：弹窗 → 图片灯箱 → 区块放大 → 全屏 → 任务工作区" \}/);
});

test("任务工作区分隔条贴在面板左缘且热区达标（TEST-V10-012）", () => {
  // 面板在网格里必须是相对定位，否则绝对定位的分隔条会锚到视口左侧。
  // TEST-V10-028：侧栏改为覆盖层后 app-shell 只剩两轨，工作区面板落在第 2 轨。
  assert.match(responsiveCss, /\.app-shell\.workspace-open \.detail-panel \{ position: relative; z-index: auto; grid-column: 2;/);
  assert.doesNotMatch(responsiveCss, /\.app-shell\.workspace-open \.detail-panel \{ position: static; z-index: auto; grid-column: 2;/);
  assert.match(layoutCss, /\.detail-resizer \{[^}]*left: 0; width: 14px;/);
  assert.match(layoutCss, /\.detail-resizer:hover, \.detail-resizer:focus-visible \{ background:/);
});

test("工作区宽度范围由共享模块统一计算（TEST-V10-013）", () => {
  assert.match(workspaceSizeTs, /export const WORKSPACE_WIDTH_MIN = 360/);
  assert.match(workspaceSizeTs, /export const WORKSPACE_BOARD_MIN = 420/);
  assert.match(workspaceSizeTs, /export function workspaceSizeBounds/);
  // store 只做绝对兜底，不再写死 560–680。
  assert.match(storeTs, /WORKSPACE_WIDTH_MIN, Math\.min\(WORKSPACE_WIDTH_MAX/);
  assert.doesNotMatch(storeTs, /Math\.max\(560, Math\.min\(680/);
  assert.match(rendererTs, /documentElement\.style\.setProperty\("--workspace-min"/);
  assert.match(rendererTs, /documentElement\.style\.setProperty\("--workspace-max"/);
  // TEST-V10-028：设置抽屉是覆盖层不占宽度，但主面板里的文件夹列（≥881px）要与任务列表一起预留。
  assert.match(eventsTs, /clampWorkspaceWidth\(width, window\.innerWidth, 0, folderReservation\)/);
  assert.match(rendererTs, /workspaceSizeBounds\(window\.innerWidth, 0, folderReservation\)/);
  assert.match(rendererTs, /setProperty\("--board-min", `\$\{WORKSPACE_BOARD_MIN \+ folderReservation\}px`\)/);
  assert.match(eventsTs, /addEventListener\("dblclick"/);
  assert.match(eventsTs, /event\.shiftKey \? 64 : 16/);
  assert.match(layoutCss, /\.detail-resizer\.is-dragging::before/);
});

test("源码 / 编译稿分隔条可拖拽并持久化比例（TEST-V10-015/034）", () => {
  assert.match(markdownEditorTs, /className = "markdown-splitter"/);
  assert.match(markdownEditorTs, /setAttribute\("role", "separator"\)/);
  assert.match(markdownEditorTs, /--md-source-ratio/);
  assert.match(markdownEditorTs, /onSplitRatioChange/);
  assert.match(workspaceTs, /set-markdown-split-ratio/);
  assert.match(storeTs, /case "set-markdown-split-ratio"/);
  assert.match(typesTs, /markdownSplitRatio: number/);
  // TEST-V10-034：两块常驻——窄容器上下分栏（默认），宽容器由容器查询切成左右分栏；沿用同一个比例。
  assert.match(layoutCss, /\.markdown-fallback \{ display: grid; grid-template-columns: minmax\(0, 1fr\); grid-template-rows: minmax\(0, var\(--md-source-ratio, 50%\)\) 12px minmax\(0, 1fr\);/);
  assert.match(layoutCss, /@container markdown-editor \(min-width: 900px\) \{\s*\.markdown-fallback \{ grid-template-columns: minmax\(0, var\(--md-source-ratio, 50%\)\) 12px minmax\(0, 1fr\);/);
  assert.match(markdownEditorTs, /split\.classList\.add\("preview-mode"\)/);
  // 按钮文案由块名拼出（工作记录里即「收起编译稿，只看记录源码」）。
  assert.match(markdownEditorTs, /toggle\.title = `收起\$\{previewLabel\}，只看\$\{sourceLabel\}`/);
  assert.match(markdownEditorTs, /className = "markdown-pane-label"/);
  assert.match(layoutCss, /\.markdown-splitter:hover, \.markdown-splitter:focus-visible \{ background:/);
});

test("放大视图左右边界可拖拽调宽并保持居中（TEST-V10-017）", () => {
  assert.match(taskWorkspace, /id="zoomEdgeLeft"/);
  assert.match(taskWorkspace, /id="zoomEdgeRight"/);
  assert.match(selectorsTs, /zoomEdgeLeft: requiredElement\("#zoomEdgeLeft"\)/);
  assert.match(workspaceTs, /zoomDocWidthFromPointer\(clientX, window\.innerWidth\)/);
  assert.match(workspaceTs, /dataset\.zoomActive/);
  assert.match(workspaceTs, /set-zoom-doc-width/);
  assert.match(storeTs, /case "set-zoom-doc-width"/);
  assert.match(rendererTs, /--zoom-doc-width/);
  assert.match(responsiveCss, /:root\[data-zoom-active="true"\] \.zoom-edge-handle \{ display: block; \}/);
  assert.match(responsiveCss, /\.zoom-edge-handle\.left \{ left: calc\(max\(26px, \(100vw - var\(--zoom-doc-width, 1120px\)\) \/ 2\) - 7px\); \}/);
  assert.match(responsiveCss, /\.zoom-edge-handle\.right \{ left: calc\(100vw - max\(26px, \(100vw - var\(--zoom-doc-width, 1120px\)\) \/ 2\) - 7px\); \}/);
});

test("文件夹整行可拖，同级可重排且有落点高亮（TEST-V10-018）", () => {
  assert.match(dragDropTs, /dragHandle: heading/);
  assert.match(dragDropTs, /function folderDropEdge/);
  assert.match(dragDropTs, /function folderDragGuard/);
  assert.match(dragDropTs, /"drop-before"|drop-before/);
  assert.match(dragDropTs, /"drop-after"|drop-after/);
  // 落点提示要醒目：6px 实心间隙条 + 虚线描边，且放在通用 drop-target 之后。
  assert.match(statesCss, /\.tree-group-heading\.drop-before \{ box-shadow: inset 0 6px 0 var\(--teal\); \}/);
  assert.match(statesCss, /\.tree-group-heading\.drop-after \{ box-shadow: inset 0 -6px 0 var\(--teal\); \}/);
  assert.match(statesCss, /\.tree-group-heading\.drop-before, \.tree-group-heading\.drop-after \{[^}]*outline: 3px dashed var\(--teal\)/);
  // 拖拽手柄融入行背景，不再画方框。
  assert.match(layoutCss, /\.folder-drag-handle \{[^}]*border-color: transparent; background: transparent/);
});
