import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, main, app, sidebar, board, taskWorkspace, dialogs, styleIndex, tokensCss, baseCss, layoutCss, statesCss, motionCss, responsiveCss, renderer, events, dragDrop, types, workspace, workspaceBackend, workspaceDb, localDirectoryBackend, backup, markdownEditor, markdownRender, lightbox, icons, selectors, pdfExport, shortcutsTs, stylesCss] = await Promise.all([
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/App.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/AppSidebar.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/TaskBoard.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/TaskWorkspace.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/AppDialogs.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/index.css", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/tokens.css", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/base.css", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/layout.css", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/states.css", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/motion.css", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/responsive.css", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/renderer.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/events.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/drag-drop.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/types.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/workspace.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/workspace-backend.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/workspace-db.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/local-directory-backend.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/backup.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/markdown-editor.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/markdown-render.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/lightbox.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/icons.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/selectors.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/pdf-export.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/shortcuts.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/styles.css", import.meta.url), "utf8"),
]);
const uiMarkup = [app, sidebar, board, taskWorkspace, dialogs].join("\n");
const uxCss = await readFile(new URL("../src/styles/ux-iteration.css", import.meta.url), "utf8");
const css = [tokensCss, baseCss, layoutCss, statesCss, motionCss, responsiveCss, uxCss].join("\n");
const merge = await readFile(new URL("../src/merge.ts", import.meta.url), "utf8");

test("v0.6 styles are Vite-managed modules with component-local scoped rules", () => {
  for (const file of ["tokens", "base", "layout", "states", "motion", "responsive"]) {
    assert.match(styleIndex, new RegExp(`@import "\\./${file}\\.css"`));
  }
  assert.match(main, /import "\.\/styles\/index\.css"/);
  assert.doesNotMatch(html, /href="\/styles\.css"/);
  for (const component of [app, sidebar, board, taskWorkspace, dialogs]) assert.match(component, /<style scoped>/);
});

test("hidden elements cannot be revealed by component display rules", () => {
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
});

test("task header and rows share a stable four-column layout contract", () => {
  assert.match(css, /--task-columns:/);
  assert.match(css, /\.list-head,\s*\.task-item\s*\{[^}]*grid-template-columns:\s*var\(--task-columns\)/s);
  assert.match(css, /\.task-title-line strong\s*\{[^}]*overflow-wrap:\s*break-word[^}]*word-break:\s*normal/s);
  assert.match(uiMarkup, /<div class="list-head"[^>]*><span>任务<\/span><span>优先级<\/span><span>截止日期<\/span><span>操作<\/span>/);
  // TEST-V10-025：右侧三列按内容真实宽度收敛（优先级 40 = 药丸宽、截止日期下限 64 起随文案自增，
  // TEST-V10-026：操作列下限为两个常驻按钮的 85px，逾期行增加改期按钮后为 130px），
  // 列内不再留死白；列间距改为随任务条目宽度弹性伸缩的 --task-gap（8–22px），与标题一起参与排版。
  assert.match(tokensCss, /--task-columns:\s*minmax\(0,\s*1fr\)\s*40px\s*minmax\(64px,\s*max-content\)\s*minmax\(85px,\s*max-content\)/);
  assert.match(tokensCss, /--task-gap:\s*clamp\(8px,\s*1\.5%,\s*22px\)/);
  assert.match(layoutCss, /\.list-head,\s*\.task-item\s*\{[^}]*column-gap:\s*var\(--task-gap/s);
  // 表头内容盒与任务行内容盒对齐：行是 4px 左边框 + 10px 内边距，表头必须是 padding: 0 10px 0 14px。
  assert.match(layoutCss, /\.list-head\s*\{[^}]*padding:\s*0 10px 0 14px/s);
  // 断点里不再硬改宽高：旧的 64/112/176、56/92/136 会把操作列压到小于四个按钮。
  assert.doesNotMatch(responsiveCss, /--task-columns:/);
  // TEST-V10-026：任务区自身是容器，内容宽度 ≤620px 时提前切换两行排版：
  // 标题独占第一行，第二行「优先级 + 截止日期 + 操作按钮」。
  assert.match(layoutCss, /\.board\s*\{[^}]*container-type:\s*inline-size[^}]*container-name:\s*task-board/s);
  assert.match(uxCss, /@container task-board \(max-width: 620px\)\s*\{\s*\.list-head\s*\{\s*display:\s*none;\s*\}\s*\.task-item,\s*\.app-shell\.workspace-open \.task-item\s*\{[^}]*grid-template-areas:\s*"main main main"\s*"priority date actions"/s);
  // 基础窄容器与手机端保留同一套兜底排版。
  const stackedBlocks = [...css.matchAll(/grid-template-columns:\s*40px minmax\(0, 1fr\) auto;\s*grid-template-areas:\s*"main main main"\s*"priority date actions";\s*gap:\s*8px 10px;/g)];
  assert.equal(stackedBlocks.length, 2);
});

test("schema v5 exposes two priority levels and composable tree sorting controls", () => {
  assert.match(types, /export type Priority = "high" \| "low";/);
  assert.doesNotMatch(uiMarkup, /value="medium"/);
  assert.doesNotMatch(uiMarkup, /id="sortMode"/);
  assert.doesNotMatch(board, /data-view=|view-segment/);
  assert.match(board, /role="group" aria-label="任务排序"/);
  for (const sort of ["priority", "dueDate"]) assert.match(board, new RegExp(`class="segment sort-toggle" data-sort="${sort}"[^>]*aria-pressed="false"`));
  assert.match(board, /id="sortPrecedenceWrap"[^>]*hidden/);
  assert.match(board, /id="sortPrecedence"[^>]*aria-label="组合排序顺序"/);
  assert.match(renderer, /getTaskSortOptions\(state\.preferences\.viewMode\)/);
  assert.match(renderer, /setHidden\(els\.sortPrecedenceWrap, !sortOptions\.priority \|\| !sortOptions\.dueDate\)/);
});

test("tree inline creation uses distinct folder and task icon actions", () => {
  assert.match(renderer, /start-inline-task/);
  assert.match(renderer, /start-inline-folder/);
  assert.match(renderer, /"ListPlus"/);
  assert.match(renderer, /"FolderPlus"/);
  assert.match(events, /Escape/);
  assert.match(events, /form\.inline-create/);
  assert.match(renderer, /save\.type = "submit"/);
  assert.match(renderer, /root-create-actions/);
  assert.match(css, /\.create-task-action/);
  assert.match(css, /\.create-folder-action/);
  // TEST-V10-028：新建任务改由主面板的根级新建动作承担（见上方 root-create-actions 断言），侧栏不再有该按钮。
  assert.doesNotMatch(uiMarkup, /id="globalNewTask"/);
  assert.doesNotMatch(uiMarkup, /id="taskForm"/);
});

test("drag and drop uses Pragmatic DnD, explicit handles, auto-scroll, and gated activation", () => {
  assert.match(dragDrop, /pragmatic-drag-and-drop\/element\/adapter/);
  assert.match(dragDrop, /pragmatic-drag-and-drop-auto-scroll\/element/);
  assert.match(dragDrop, /dragHandle:\s*handle/);
  assert.match(dragDrop, /querySelector<HTMLElement>\("\.task-main"\)/);
  assert.match(dragDrop, /consumeSuppressedTaskClick/);
  assert.match(dragDrop, /autoScrollForElements/);
  assert.match(dragDrop, /setTimeout\([^]*600/s);
  assert.match(dragDrop, /viewMode === "tree_manual"/);
  assert.match(dragDrop, /\["completed", "discarded"\]/);
});

test("drag preview uses a transient placeholder, FLIP motion, and reduced-motion fallback", () => {
  assert.match(dragDrop, /task-drop-placeholder/);
  assert.match(dragDrop, /onDropTargetChange/);
  assert.match(dragDrop, /captureTaskPositions/);
  assert.match(dragDrop, /element\.animate/);
  assert.match(dragDrop, /prefers-reduced-motion:\s*reduce/);
  assert.match(dragDrop, /finishTaskPreview\(\)/);
  assert.match(dragDrop, /store\.dispatch\(\{ type: "move-task"/);
});

test("priority-aware selection and whole-row click targeting are explicit", () => {
  assert.match(css, /--priority-high-selected:/);
  assert.match(css, /--priority-low-selected:/);
  assert.match(css, /\[data-priority="high"\]\.selected/);
  assert.match(css, /\[data-priority="low"\]\.selected/);
  assert.match(events, /button, input, select, textarea, summary, a/);
  assert.match(events, /if \(!interactive\) \{ await selectTask\(task\.id\); return; \}/);
});

test("compact priority bands, overdue region, pending resolution, and handled container render explicitly", () => {
  assert.match(renderer, /priority-divider/);
  assert.match(renderer, /move-priority-divider|dividerFolderId/);
  assert.match(renderer, /priority-band-/);
  assert.doesNotMatch(renderer, /createSubheading\("高优先级"/);
  assert.doesNotMatch(renderer, /createSubheading\("低优先级"/);
  assert.match(css, /\.task-item\.priority-band-high/);
  assert.match(css, /\.task-item\.priority-band-low/);
  assert.doesNotMatch(css, /\.priority-divider::before/);
  assert.match(renderer, /overdueDays/);
  assert.match(renderer, /8_000/);
  assert.match(renderer, /toggle-board-group/);
  assert.match(css, /\.task-item\.pending/);
  assert.match(css, /--pending-progress/);
  assert.match(css, /\.task-item\.overdue/);
  assert.match(renderer, /priority-threshold-high/);
  assert.match(renderer, /"GripHorizontal"/);
  assert.doesNotMatch(renderer, /text: "高 \/ 低"/);
  assert.match(css, /\.tree-group-heading\s*\{[^}]*border-bottom:\s*0/s);
});

test("每个文件夹的条目分成待处理 / 已处理 / 不再需要三个可折叠分组（TEST-V10-037）", async () => {
  const domain = await readFile(new URL("../src/domain.ts", import.meta.url), "utf8");
  const store = await readFile(new URL("../src/store.ts", import.meta.url), "utf8");
  // 分组常量与「待处理默认展开、其余默认折叠」的键语义（同一数组：completed/discarded 出现即展开，
  // pending 用 `<id>:pending-collapsed` 记录折叠）。
  assert.match(domain, /export const BOARD_GROUPS = \["pending", "completed", "discarded"\] as const/);
  assert.match(domain, /export function isBoardGroupExpanded\(/);
  assert.match(domain, /if \(group === "pending"\) return !keys\.includes\(boardPendingCollapsedKey\(containerId\)\);/);
  assert.match(domain, /return keys\.includes\(boardGroupKey\(containerId, group\)\);/);
  assert.match(domain, /export function toggleBoardGroup\(/);
  // 旧数据迁移：裸容器 id（整块已处理展开）→ `<id>:completed`。
  assert.match(domain, /if \(!suffix\) keys\.add\(boardGroupKey\(containerId, "completed"\)\)/);
  assert.match(domain, /expandedHandledContainers: normalizeBoardGroupKeys\(source\.expandedHandledContainers, folderIds\)/);
  // store：新动作 + 不进入撤销历史。
  assert.match(store, /case "toggle-board-group":/);
  assert.match(store, /expandedHandledContainers: toggleBoardGroup\(state\.preferences\.expandedHandledContainers, action\.containerId, action\.group\)/);
  assert.match(store, /"toggle-board-group",/);
  // 渲染层：三个分组标题按钮（含计数、aria-expanded、容器与分组标记），已处理 / 不再需要各自独立折叠，
  // 且其中的任务行沿用优先级配色（priority-band-*）。
  assert.match(renderer, /function renderPendingGroup\(/);
  assert.match(renderer, /function renderHandledSections\(/);
  assert.match(renderer, /function createBoardGroupHeading\(/);
  assert.match(renderer, /heading\.dataset\.action = "toggle-board-group"/);
  assert.match(renderer, /heading\.dataset\.group = group/);
  assert.match(renderer, /\["completed", "已处理", completed\],\s*\["discarded", "不再需要", discarded\],/);
  assert.match(renderer, /createTaskNode\(task, state, view, depth, isDragMode\(state, view\), task\.priority\)/);
  assert.doesNotMatch(renderer, /createGroupHeading\("已完成"/);
  assert.doesNotMatch(renderer, /handled-heading/);
  // 样式：分组标题 + 已完成/不再需要行保留优先级色条与底色。
  assert.match(layoutCss, /\.board-group-heading \{ display: flex; width: calc\(100% - 16px\);/);
  assert.match(layoutCss, /\.board-group-heading\.board-group-pending \{ margin-top: 4px; border-top: 0; color: var\(--text\); \}/);
  assert.match(css, /\.task-item\.completed:not\(\.priority-band\) \{ border-left-color: var\(--completed\); \}/);
  assert.match(css, /\.task-item\.completed\.priority-band-high, \.task-item\.discarded\.priority-band-high \{ border-left-color: var\(--priority-high-line\);/);
  assert.match(css, /\.task-item\.completed\.priority-band-low, \.task-item\.discarded\.priority-band-low \{ border-left-color: var\(--priority-low-line\);/);
  // TEST-V10-038：子文件夹排到父目录内容最前面，拖拽落点不再插到子文件夹之前——没有已处理分组时直接落到内容末尾。
  assert.match(renderer, /if \(folder\) for \(const child of childrenByParent\.get\(folder\.id\) \?\? \[\]\) appendContainer\(child, depth \+ 1, contents\);\s*else if \(includeRootFolders\)[\s\S]*?renderDirectTasks\(state, direct, view, folderId, depth \+ 1, contents\);/);
  assert.match(dragDrop, /child\.classList\.contains\("root-create-actions"\)/);
  assert.doesNotMatch(dragDrop, /\.tree-container, \.board-group-heading, \.root-create-actions/);
});

test("按钮悬停提示带快捷键，且编辑文档时有 Ctrl 变体（TEST-V10-039）", () => {
  // 单一事实来源：plain（裸键）+ safe（输入态也能用的 Ctrl 组合）。
  assert.match(shortcutsTs, /export const SHORTCUTS: Record<ShortcutId, ShortcutSpec> = \{/);
  assert.match(shortcutsTs, /export function shortcutHint\(id: ShortcutId\): string \{/);
  assert.match(shortcutsTs, /export function withShortcut\(label: string, id: ShortcutId\): string \{/);
  assert.match(shortcutsTs, /return `\$\{label\}（\$\{shortcutHint\(id\)\}）`/);
  assert.match(shortcutsTs, /export function renderShortcutHelp\(host: HTMLElement\): void \{/);
  // 搜索保留裸键和输入态组合键；全屏只用组合键，避免与查找和输入冲突。
  for (const [id, plain, safe] of [["help", "?", "Ctrl+?"], ["search", "/", "Ctrl+F"]]) {
    assert.match(shortcutsTs, new RegExp(`${id}: \\{ plain: "${plain.replace(/[.?+/]/g, "\\$&")}", safe: "${safe.replace(/[.?+/]/g, "\\$&")}"`), `${id} 缺少 Ctrl 变体`);
  }
  assert.match(shortcutsTs, /fullscreen: \{ plain: null, safe: "Ctrl\+Shift\+Enter",/);
  assert.match(shortcutsTs, /undo: \{ plain: "Ctrl\+Z", safe: null,/);
  assert.match(shortcutsTs, /redo: \{ plain: "Ctrl\+Shift\+Z", safe: null,/);
  // 按钮 hover 提示：title 带键位，aria-label 保持纯动作名（不影响读屏与 getByRole）。
  assert.match(board, /id="undoAction" type="button" title="撤销（Ctrl\+Z）" aria-label="撤销"/);
  assert.match(board, /id="redoAction" type="button" title="重做（Ctrl\+Shift\+Z）" aria-label="重做"/);
  assert.match(board, /id="searchInput" type="search" title="聚焦搜索框（\/ 或 Ctrl\+F）"/);
  assert.match(sidebar, /id="shortcutHelp"[^>]*title="查看键盘快捷键（\? 或 Ctrl\+\?）"[^>]*aria-label="查看键盘快捷键"/);
  assert.match(taskWorkspace, /id="detailFullscreen" type="button" title="全屏显示任务工作区（Ctrl\+Shift\+Enter）" aria-label="全屏显示任务工作区"/);
  assert.match(taskWorkspace, /id="detailClose" type="button" title="关闭任务工作区（Esc）" aria-label="关闭任务工作区"/);
  // 全屏按钮在运行时会改写 title（退出全屏），同样要带键位。
  assert.match(events, /els\.detailFullscreen\.title = withShortcut\(label, "fullscreen"\)/);
  // 编辑器工具栏：加粗/斜体带 Ctrl+B / Ctrl+I，并在输入框 keydown 里实现（编辑文档时生效）。
  assert.match(markdownEditor, /withShortcut\("加粗", "bold"\)/);
  assert.match(markdownEditor, /withShortcut\("斜体", "italic"\)/);
  assert.match(markdownEditor, /if \(key === "b"\) \{/);
  assert.match(markdownEditor, /if \(key === "i"\) \{/);
  // 帮助弹窗改为注册表渲染。
  assert.match(dialogs, /<dl class="shortcut-list" id="shortcutList"><\/dl>/);
  assert.match(events, /renderShortcutHelp\(els\.shortcutList\)/);
});

test("界面风格可选，概览用开关和快捷 chips 替代下拉（TEST-V10-043）", async () => {
  const domain = await readFile(new URL("../src/domain.ts", import.meta.url), "utf8");
  const store = await readFile(new URL("../src/store.ts", import.meta.url), "utf8");
  // 偏好：风格与明暗主题正交，落在 preferences.interfaceStyle 里。
  assert.match(types, /export type InterfaceStyle =\n  \| "default"\n  \| "paper"\n  \| "compact"\n  \| "minimal"\n  \| "contrast"\n  \| "card"\n  \| "magazine"\n  \| "swiss";/);
  assert.match(domain, /export function coerceInterfaceStyle\(value: unknown\): InterfaceStyle \{/);
  assert.match(domain, /return value === "paper" \|\| value === "compact" \|\| value === "minimal" \|\| value === "contrast" \|\| value === "card"/);
  assert.match(domain, /interfaceStyle: coerceInterfaceStyle\(sourcePreferences\.interfaceStyle\)/);
  assert.match(domain, /interfaceStyle: coerceInterfaceStyle\(source\.interfaceStyle\)/);
  assert.match(store, /case "set-interface-style":/);
  assert.match(store, /"set-interface-style",/);
  // 渲染：html[data-style] + 当前风格高亮。
  assert.match(renderer, /function applyInterfaceStyle\(style: InterfaceStyle\): void \{/);
  assert.match(renderer, /document\.documentElement\.dataset\.style = style;/);
  assert.match(renderer, /els\.interfaceStyles\.forEach/);
  // 设置抽屉里的三档风格。
  assert.match(sidebar, /id="interfaceStyle"/);
  assert.match(sidebar, /data-style-value="default"/);
  assert.match(sidebar, /data-style-value="paper"/);
  assert.match(sidebar, /data-style-value="compact"/);
  assert.match(sidebar, /data-style-value="minimal"/);
  assert.match(sidebar, /data-style-value="contrast"/);
  assert.match(sidebar, /data-style-value="card"/);
  assert.match(sidebar, /data-style-value="magazine"/);
  assert.match(sidebar, /data-style-value="swiss"/);
  assert.match(events, /els\.interfaceStyles\.forEach/);
  assert.match(events, /type: "set-interface-style"/);
  // 风格样式：paper 弱化描边 / compact 收紧行高。
  assert.match(stylesCss, /:root\[data-style="paper"\] \{/);
  assert.match(stylesCss, /:root\[data-style="compact"\] \{/);
  assert.match(stylesCss, /:root\[data-style="minimal"\] \{/);
  assert.match(stylesCss, /:root\[data-style="contrast"\] \{/);
  assert.match(stylesCss, /:root\[data-style="card"\] \{/);
  assert.match(stylesCss, /:root\[data-style="magazine"\] \{/);
  assert.match(stylesCss, /:root\[data-style="swiss"\] \{/);
  // 瑞士风格：白底黑字单一红点、标题前红方块、大写 H/L 优先级、仅高优先级有红色侧标。
  assert.match(stylesCss, /:root\[data-style="swiss"\] \.tree-group-heading strong::before \{ content: ""; display: inline-block; width: 9px; height: 9px;/);
  assert.match(stylesCss, /:root\[data-style="swiss"\] \.priority\.high::after \{ content: "H"; color: #ffffff; \}/);
  assert.match(stylesCss, /:root\[data-style="swiss"\] \.priority\.low::after \{ content: "L"; color: var\(--text\); \}/);
  assert.match(stylesCss, /:root\[data-style="swiss"\] \.task-item\.priority-band-high \{ background: transparent; border-left: 0; box-shadow: inset 4px 0 0 var\(--priority-high-line\); padding-left: 14px; \}/);
  // TEST-V10-045：每档风格都要有「浅色 + 深色 + 结构性版式」三部分，且颜色/排版确实不同。
  for (const style of ["paper", "compact", "minimal", "contrast", "card", "magazine", "swiss"]) {
    assert.match(stylesCss, new RegExp(`:root\\[data-style="${style}"\\]\\[data-theme="dark"\\] \\{`), `${style} 缺少深色 palette`);
  }
  assert.match(stylesCss, /:root\[data-style="paper"\] \.board::before/);
  assert.match(stylesCss, /:root\[data-style="compact"\] \.task-item:nth-of-type\(even\)/);
  assert.match(stylesCss, /:root\[data-style="minimal"\] \.tree-group-heading strong \{ font-size: 12px; font-weight: 700; letter-spacing: 0\.14em; text-transform: uppercase; \}/);
  assert.match(stylesCss, /:root\[data-style="contrast"\] \.task-item\.selected \{ background: var\(--text\); color: var\(--surface\); \}/);
  assert.match(stylesCss, /:root\[data-style="card"\] \.tree-group-heading \{[^}]*border-radius: 999px;/s);
  assert.match(stylesCss, /:root\[data-style="magazine"\] \.tree-group-heading strong \{[^}]*font-family: "SimSun"/s);
  // TEST-V10-046：优先级在每档风格里换视觉语言（不只换颜色）。
  assert.match(stylesCss, /:root\[data-style="paper"\] \.priority \{ background: transparent; border: 0; border-bottom: 1px dashed currentcolor;/);
  assert.match(stylesCss, /:root\[data-style="compact"\] \.priority \{ width: 18px; min-width: 18px; height: 18px;/);
  assert.match(stylesCss, /:root\[data-style="minimal"\] \.priority\.high::after \{ content: "●"; \}/);
  assert.match(stylesCss, /:root\[data-style="minimal"\] \.priority\.low::after \{ content: "○"; color: var\(--muted\); \}/);
  assert.match(stylesCss, /:root\[data-style="contrast"\] \.priority\.high::after \{ content: "H"; \}/);
  assert.match(stylesCss, /:root\[data-style="card"\] \.priority::before \{ content: ""; width: 6px; height: 6px; border-radius: 50%;/);
  assert.match(stylesCss, /:root\[data-style="magazine"\] \.priority \{[^}]*font-family: "SimSun"/s);
  // TEST-V10-047：所有风格都要能看出父子层级（子文件夹缩进 + 竖向引导线），窄屏收窄。
  assert.match(stylesCss, /:root\[data-style\] \.tree-container\.folder-container \{ margin-left: 18px; \}/);
  assert.match(stylesCss, /:root\[data-style\] \.tree-container\.folder-container::before \{/);
  assert.match(stylesCss, /:root\[data-style="contrast"\] \.tree-container\.folder-container::before \{ width: 3px; background: var\(--text\); border-radius: 0; \}/);
  assert.match(stylesCss, /:root\[data-style="paper"\] \.tree-container\.folder-container::before \{[^}]*border-left: 1px dashed/s);
  assert.match(stylesCss, /@media \(max-width: 560px\) \{[^}]*\.tree-container\.folder-container \{ margin-left: 10px; \}/s);
  // 主题预设覆盖 tokens.css，体验调整再覆盖各风格共用的布局。
  assert.match(styleIndex, /@import "\.\/styles\.css";\s*@import "\.\/ux-iteration\.css";\s*$/);
  assert.match(stylesCss, /:root\[data-style="paper"\] \.task-item/);
  assert.match(stylesCss, /:root\[data-style="compact"\] \.task-item \{ min-height: 40px;/);
  // 概览：优先级只有两个值 → 开关（文字随状态变），不再是下拉。
  assert.match(taskWorkspace, /id="detailPrioritySwitch" class="priority-switch" type="button" role="switch"/);
  assert.doesNotMatch(taskWorkspace, /id="detailPriority"/);
  assert.match(renderer, /els\.detailPrioritySwitch\.setAttribute\("aria-checked", String\(highPriority\)\)/);
  assert.match(renderer, /textContent = highPriority \? "高优先级" : "普通优先级"/);
  assert.match(events, /els\.detailPrioritySwitch\.addEventListener\("click"/);
  assert.match(events, /els\.detailPrioritySwitch\.dataset\.priority = next;/);
  assert.match(layoutCss, /\.priority-switch\.is-high/);
  // 截止日期快捷 chips + 标签建议。
  assert.match(taskWorkspace, /class="date-chip" data-due-offset="0">今天</);
  assert.match(taskWorkspace, /data-due-offset="1">明天</);
  assert.match(taskWorkspace, /data-due-offset="7">下周</);
  assert.match(taskWorkspace, /data-due-clear="true">清除</);
  assert.match(events, /els\.dateChips\.forEach/);
  assert.match(taskWorkspace, /id="detailTagOptions"/);
  assert.match(renderer, /els\.detailTagOptions\.replaceChildren/);
  assert.match(layoutCss, /\.date-chip:hover/);
  // TEST-V10-044：内容模块——标题单行 input、说明无框自适应，两块合成「内容卡」，计划字段单独一张卡。
  assert.match(taskWorkspace, /<section class="detail-section detail-content-section" aria-label="任务内容">/);
  assert.match(taskWorkspace, /<input id="detailTitle" type="text" maxlength="180" required placeholder="任务名称" \/>/);
  assert.doesNotMatch(taskWorkspace, /<textarea id="detailTitle"/);
  assert.match(taskWorkspace, /<textarea id="detailNotes" rows="2" maxlength="2000"/);
  assert.match(taskWorkspace, /<section class="detail-section detail-plan-section" aria-label="任务计划">/);
  assert.match(layoutCss, /\.detail-title-field input \{[^}]*font-size: 18px;/s);
  assert.match(layoutCss, /\.detail-notes-field textarea \{[^}]*field-sizing: content;/s);
});

test("reschedule workflow and detail timeline are present", () => {
  assert.match(uiMarkup, /id="rescheduleDialog"/);
  assert.match(uiMarkup, /data-reschedule-days="1"/);
  assert.match(uiMarkup, /data-reschedule-days="3"/);
  assert.match(uiMarkup, /data-reschedule-days="7"/);
  assert.match(uiMarkup, /id="rescheduleTimeline"/);
  assert.match(events, /source:\s*"quick"/);
  assert.match(renderer, /rescheduleHistory/);
  assert.match(uiMarkup, /id="timelineSection"[^>]*hidden/);
  assert.match(renderer, /setHidden\(els\.timelineSection/);
});

test("folder selection exposes mixed states and sorting preserves the selected tree", () => {
  assert.match(board, /id="clearFolderSelection"/);
  assert.match(renderer, /setAttribute\("role", "checkbox"\)/);
  assert.match(renderer, /setAttribute\("aria-checked", checked\)/);
  assert.match(renderer, /selectionState\(new Set\(\[folder\.id, \.\.\.descendantIds\]\), selectedIds\)/);
  assert.match(renderer, /renderTreeView\(state, visibleTasks, view, els\.taskList\)/);
  assert.doesNotMatch(renderer, /renderGlobalView/);
  assert.match(renderer, /const includedIds = new Set\(selectedIds\)/);
  assert.match(renderer, /selectedIds\.has\(folderId \?\? "root"\) \? visibleTasks\.filter/);
  assert.match(renderer, /siblings\.sort\(folderComparator\(state\)\)/);
  assert.match(renderer, /尚未选择文件夹/);
});

test("Lucide icons, tooltips, aria labels, live announcements, and touch targets are wired", () => {
  assert.match(uiMarkup, /data-lucide="folder-plus"/);
  assert.match(renderer, /setAttribute\("aria-label", label\)/);
  assert.match(uiMarkup, /id="liveRegion"[^>]*aria-live="assertive"/);
  assert.match(tokensCss, /--hit-target:\s*40px/);
  assert.match(baseCss, /\.icon-button, \.group-action, \.drag-handle, \.folder-toggle[^}]*min-height:\s*var\(--hit-target\)/s);
  assert.match(responsiveCss, /@media \(max-width:\s*560px\)[^]*--hit-target:\s*44px/s);
});

test("task workspace has tabs, resizable desktop width, and full-screen mobile layout", () => {
  for (const id of ["overviewTab", "worklogTab", "attachmentsTab", "detailResizer"]) assert.match(uiMarkup, new RegExp(`id="${id}"`));
  assert.match(types, /export type WorkspaceTab = "overview" \| "worklog" \| "attachments"/);
  assert.match(css, /--workspace-width/);
  assert.match(css, /width:\s*100vw/);
  assert.match(events, /set-workspace-width/);
  assert.doesNotMatch(renderer, /style\.gridTemplateColumns/);
  // TEST-V10-013：宽度区间来自共享模块，不再在 renderer 里写死 480/560/680。
  assert.match(renderer, /workspaceSizeBounds\(window\.innerWidth/);
  assert.match(renderer, /clampWorkspaceWidth\(preferredWorkspaceWidth/);
  assert.match(css, /@media \(min-width:\s*1340px\)[^]*\.app-shell\.workspace-open/s);
  assert.match(css, /@media \(min-width:\s*881px\) and \(max-width:\s*1179px\)[^]*\.workspace\s*\{\s*display:\s*none/s);
  // TEST-V08-017：1180-1339 同样提供三轨布局与可拖拽的工作区分界。
  assert.match(css, /@media \(min-width:\s*1180px\) and \(max-width:\s*1339px\)[^]*minmax\(var\(--board-min, 420px\),\s*1fr\)[^]*clamp\(var\(--workspace-min, 360px\),\s*var\(--workspace-width, 620px\),\s*var\(--workspace-max, 680px\)\)/s);
});

test("侧栏是覆盖式抽屉，宽度可拖拽并持久化（TEST-V10-027）", () => {
  assert.match(uiMarkup, /id="sidebarResizer"[^>]*role="separator"[^>]*aria-orientation="vertical"/);
  // 所有宽度下都是覆盖式抽屉：fixed + 视口外初始位移，打开态由 .is-open 控制，宽度取偏好变量。
  assert.match(layoutCss, /\.sidebar\s*\{[^}]*position:\s*fixed[^}]*width:\s*min\(var\(--sidebar-user-width, 232px\),\s*88vw\)[^}]*translateX\(-102%\)/s);
  assert.match(layoutCss, /\.sidebar\.is-open\s*\{\s*transform:\s*translateX\(0\)/);
  // 分隔条挂在抽屉之外（抽屉带 transform，会成为 fixed 后代的包含块），且只在打开时显示。
  assert.match(layoutCss, /\.sidebar-resizer\s*\{[^}]*position:\s*fixed[^}]*left:\s*calc\(min\(var\(--sidebar-user-width, 232px\),\s*88vw\)\s*-\s*6px\)[^}]*display:\s*none/s);
  assert.match(layoutCss, /\.app-shell\.sidebar-open \.sidebar-resizer\s*\{\s*display:\s*block/);
  // 拖拽 / 键盘 / 双击与持久化接线。
  assert.match(events, /set-sidebar-width/);
  assert.match(events, /applySidebarWidth\(event\.clientX \+ SIDEBAR_RESIZER_INSET\)/);
  assert.match(events, /clampSidebarWidth\(width, window\.innerWidth\)/);
  assert.match(events, /set-sidebar-width", width: SIDEBAR_WIDTH_DEFAULT/);
  assert.match(renderer, /clampSidebarWidth\(preferredSidebarWidth/);
  assert.match(types, /sidebarWidth: number/);
  // 抽屉不占布局宽度：工作区可用宽度按 0 计算（文件夹列另按预留处理）。
  assert.match(renderer, /workspaceSizeBounds\(window\.innerWidth, 0, folderReservation\)/);
});

test("任务工作区全屏开关与会话内复位（TEST-V10-032）", () => {
  assert.match(taskWorkspace, /id="detailFullscreen"[^>]*aria-pressed="false"/);
  assert.match(taskWorkspace, /class="icon-button detail-fullscreen" id="detailFullscreen"/);
  assert.match(selectors, /detailFullscreen: requiredElement\("#detailFullscreen"\)/);
  assert.match(events, /els\.detailFullscreen\.addEventListener\("click"/);
  assert.match(events, /classList\.toggle\("workspace-full", on\)/);
  // 图标与标签随状态切换（与区块放大按钮同一套做法）。
  assert.match(events, /icon\(on \? "Minimize2" : "Maximize2", 24\)/);
  assert.match(events, /on \? "退出全屏" : "全屏显示任务工作区"/);
  // Esc 分层：区块放大之后、关闭工作区之前退出全屏——一次只退一层。
  assert.match(events, /if \(isWorkspaceFullscreen\(\)\) \{ event\.preventDefault\(\); setWorkspaceFullscreen\(false\); return; \}/);
  // 关闭工作区与切换任务都复位（全屏是「当前任务」的临时视图状态）。
  assert.match(events, /setWorkspaceFullscreen\(false\);\s*\n\s*requestRender\(\);\s*\n\s*await workspace\.activateTask\(null, workspaceTab\);/);
  // 面板铺满视口、侧栏与任务区让位、分隔条隐藏（宽度偏好保留，退出后原样）。
  assert.match(responsiveCss, /\.app-shell\.workspace-full \.detail-panel \{\s*position:\s*fixed;\s*z-index:\s*30;\s*inset:\s*0;\s*width:\s*100vw;[^}]*height:\s*100dvh;/s);
  assert.match(responsiveCss, /\.app-shell\.workspace-full \.sidebar,\s*\n\.app-shell\.workspace-full \.workspace \{ visibility: hidden; \}/);
  assert.match(responsiveCss, /\.app-shell\.workspace-full \.detail-resizer \{ display: none; \}/);
  // ≤560px 面板本来就是整屏浮层：全屏按钮隐藏。
  assert.match(responsiveCss, /\.detail-fullscreen \{ display: none; \}/);
  // TEST-V10-039：帮助列表由 shortcuts.ts 注册表渲染，全屏组合键也只由注册表提供。
  assert.match(shortcutsTs, /fullscreen: \{ plain: null, safe: "Ctrl\+Shift\+Enter", label: "全屏显示 \/ 退出任务工作区"/);
});

test("文件夹树常驻主面板，Esc 优先收起抽屉（TEST-V10-028）", () => {
  // 文件夹树与新建文件夹入口从侧栏搬到主面板。
  assert.match(board, /id="folderPanel"/);
  assert.match(board, /id="folderTree"/);
  assert.match(board, /id="folderPanelToggle"[^>]*aria-expanded="true"/);
  // TEST-V10-029：文件夹面板只做导航——行内只有折叠 + 名称/计数，管理动作（新建任务/新建子文件夹/
  // 重命名/删除）与新建根文件夹都回主面板的任务树（那里本来就有）。
  assert.match(renderer, /row\.append\(toggle, name\)/);
  assert.doesNotMatch(renderer, /folder-actions/);
  assert.doesNotMatch(board, /id="newFolder"/);
  assert.doesNotMatch(sidebar, /id="folderTree"/);
  assert.doesNotMatch(sidebar, /folder-section/);
  // 主面板两列：文件夹列 + 任务列，顶栏横跨两列；折叠态列宽归零。
  assert.match(layoutCss, /\.workspace\s*\{[^}]*grid-template-columns:\s*var\(--folder-panel-width, 236px\)\s*minmax\(0,\s*1fr\)[^}]*grid-template-areas:\s*"topbar topbar"\s*"folders board"/s);
  assert.match(layoutCss, /\.workspace\.folder-panel-collapsed\s*\{\s*grid-template-columns:\s*0\s*minmax\(0,\s*1fr\)/);
  // ≤880px 文件夹树改为从左侧滑出的覆盖层（折叠态在覆盖层模式下仍然可打开）。
  assert.match(responsiveCss, /@media \(max-width:\s*880px\)[^]*?\.folder-panel, \.workspace\.folder-panel-collapsed \.folder-panel\s*\{[^}]*position:\s*fixed[^}]*translateX\(-102%\)/s);
  // 接线：点击开关 + 覆盖层开关函数。
  assert.match(events, /folderPanelToggle\.addEventListener\("click"/);
  assert.match(events, /setFolderOverlayOpen\(/);
  // TEST-V10-030：抽屉只承担设置，标题是「设置」；关闭按钮排在头部第一格，位置/尺寸与顶栏
  // 「打开设置」按钮一致（左 20 / 上 12、40×40、头部 min-height 64）。
  // TEST-V10-031：去掉「任」方块，标题靠右。
  assert.match(sidebar, /<h1>设置<\/h1>/);
  assert.doesNotMatch(sidebar, /任务工作台/);
  assert.doesNotMatch(sidebar, /brand-mark/);
  assert.doesNotMatch(layoutCss, /\.brand-mark \{/);
  assert.match(layoutCss, /\.brand \{[^}]*grid-template-columns: 40px minmax\(0, 1fr\)[^}]*min-height: 56px[^}]*padding: 8px 20px/s);
  assert.match(layoutCss, /\.brand-copy \{[^}]*justify-self: end/s);
  assert.match(sidebar, /id="sidebarClose"[\s\S]*?class="brand-copy"/);
  // TEST-V10-030：没有其它层时，Esc 也能收起文件夹列。
  assert.match(events, /setFolderColumnCollapsed\(true\)/);
  assert.match(events, /window\.innerWidth > FOLDER_OVERLAY_MAX_VIEWPORT && !els\.workspace\.classList\.contains\("folder-panel-collapsed"\)/);
  // Esc 分层退出顺序：先收起设置抽屉，再收文件夹覆盖层，最后才轮到弹窗 / 任务工作区。
  const escFrom = events.indexOf('event.key !== "Escape"');
  assert.ok(escFrom > 0, "Esc 分层退出处理器应存在");
  const drawerAt = events.indexOf("setSidebarOpen(false)", escFrom);
  const overlayAt = events.indexOf("setFolderOverlayOpen(false)", escFrom);
  const dialogAt = events.indexOf('dialog[open]', escFrom);
  assert.ok(drawerAt > 0 && overlayAt > drawerAt && dialogAt > overlayAt, "Esc 必须先收抽屉、再收文件夹覆盖层，之后才处理弹窗");
});

test("folder headings toggle on the whole row while inner actions stay independent", () => {
  assert.match(renderer, /heading\.dataset\.toggleFolderId = folder\.id/);
  assert.match(events, /\.tree-group-heading\[data-toggle-folder-id\]/);
  assert.match(events, /target\.closest\("button, summary, input, select, a"\)/);
  assert.match(events, /type:\s*"toggle-folder",\s*id:\s*heading\.dataset\.toggleFolderId/);
  assert.match(css, /\.tree-group-heading\[data-toggle-folder-id\]\s*\{\s*cursor:\s*pointer/s);
});

test("workspace-open keeps a mirrored header and animates the wide layout in", () => {
  // TEST-V10-028：侧栏是覆盖层，app-shell 只剩「主面板 + 工作区」两轨。
  assert.match(css, /\.app-shell\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.app-shell\.workspace-open\s*\{\s*grid-template-columns:\s*minmax\(var\(--board-min, 420px\),\s*1fr\)\s*clamp\(var\(--workspace-min, 360px\),\s*var\(--workspace-width, 620px\),\s*var\(--workspace-max, 680px\)\)/);
  // TEST-V10-025：工作区打开时表头与任务行共用同一套列模板与弹性列间距——原来表头是
  // minmax(0,1fr) auto auto auto、行也是 auto auto auto，两侧内容不同（表头文字 24/36/48px、
  // 行控件宽度）就会各自算列宽，行内两侧与行与行之间都会左右跳；宽列表仍共用
  // var(--task-columns)，窄容器由 ux-iteration.css 切换标题优先排版。
  assert.doesNotMatch(responsiveCss, /\.app-shell\.workspace-open \.task-item\s*\{[^}]*grid-template-columns/s);
  assert.match(css, /\.app-shell\.workspace-open \.list-head,\s*\.app-shell\.workspace-open \.task-item\s*\{\s*gap:\s*5px var\(--task-gap/);
  assert.match(css, /\.list-head,\s*\.task-item\s*\{[^}]*grid-template-columns:\s*var\(--task-columns\)[^}]*column-gap:\s*var\(--task-gap/s);
  assert.match(css, /\.app-shell\.workspace-open \.detail-panel\s*\{[^}]*animation:\s*workspace-panel-in/s);
  assert.doesNotMatch(css, /\.app-shell\.workspace-open \.list-head\s*\{\s*display:\s*none/);
});

test("work logs edit Markdown source with rendered history, attachment insertion, and ZIP backup", () => {
  assert.match(workspaceDb, /indexedDB\.open/);
  for (const store of ["workLogs", "attachments", "attachmentBlobs"]) assert.match(workspaceDb, new RegExp(`"${store}"`));
  // TEST-V10-033：长期描述区块下线后只剩每日记录（当前记录）一个编辑器，防抖保存只针对它。
  assert.match(workspace, /setTimeout\(\(\) => \{ void saveWorklog\(\); \}, 700\)/);
  // 编辑器/状态变量必须消失；backend.saveDescription 是数据层（老数据仍要能被引用同步与内嵌图片整理写回），保留。
  assert.doesNotMatch(workspace, /descriptionEditor|descriptionDirty|descriptionTimer|savedDescriptionMarkdown|els\.description/);
  assert.doesNotMatch(taskWorkspace, /descriptionSection|descriptionEditor|zoomDescription|collapseDescription|exportDescriptionPdf/);
  assert.match(workspace, /workDate/);
  // 源码 + 预览编辑器取代 Crepe：textarea 源码、渲染预览、拖放/粘贴入库回调与工具栏。
  assert.match(markdownEditor, /markdown-source/);
  assert.match(markdownEditor, /textarea/);
  assert.match(markdownEditor, /uploadFiles/);
  assert.match(markdownEditor, /markdown-fallback/);
  assert.match(markdownEditor, /renderPlainMarkdown/);
  assert.doesNotMatch(markdownEditor, /@milkdown|prosemirror|Crepe/);
  // TEST-V08-017：输入法合成保护、保存守卫、预览手动开关与默认纯源码。
  assert.match(markdownEditor, /compositionstart/);
  assert.match(markdownEditor, /compositionend/);
  assert.match(markdownEditor, /isComposing/);
  assert.match(markdownEditor, /preview-mode/);
  assert.match(workspace, /isComposing\(\)/);
  assert.match(main, /installImageLightbox/);
  assert.match(lightbox, /markdown-lightbox/);
  assert.match(lightbox, /Escape/);
  assert.match(layoutCss, /cursor: zoom-in/);
  // TEST-V08-025：放大视图填满可用空间、独立放大/缩小图标与关闭按钮；分区放大图标随状态切换。
  assert.match(lightbox, /markdown-lightbox-stage/);
  assert.match(lightbox, /ZoomIn/);
  assert.match(lightbox, /ZoomOut/);
  assert.match(layoutCss, /object-fit: contain/);
  assert.match(layoutCss, /markdown-lightbox-close/);
  assert.match(workspace, /Minimize2/);
  // TEST-V10-034：记录行不再就地展开渲染 md，放大视图的展开覆盖规则作废；编译稿由右侧窗格承载。
  assert.doesNotMatch(responsiveCss, /history-content-wrap/);
  assert.doesNotMatch(taskWorkspace, /historyExpandAll/);
  assert.match(layoutCss, /\.markdown-fallback\.preview-mode \.markdown-source \{ background: var\(--surface-muted\); \}/);
  // TEST-V08-026：每日记录折叠、历史放大左侧日期目录与丝滑跳转、折叠不残留空白（长期描述区块已按 TEST-V10-033 下线）。
  assert.doesNotMatch(taskWorkspace, /collapseDescription/);
  assert.match(taskWorkspace, /id="collapseDaily"/);
  assert.match(taskWorkspace, /id="historyZoomToc"/);
  assert.match(workspace, /section-collapsed/);
  assert.match(workspace, /populateHistoryZoomToc/);
  assert.match(workspace, /scrollIntoView\(\{ behavior: "smooth"/);
  assert.match(responsiveCss, /\.worklog-history-section\.zoom-overlay[^}]*grid-template-columns:\s*minmax\(220px,\s*260px\)/s);
  assert.match(layoutCss, /\.history-zoom-toc-entry/);
  assert.match(layoutCss, /\.editor-section\.section-collapsed/);
  // TEST-V08-039：历史记录区总折叠按钮及其接线。
  assert.match(taskWorkspace, /section-collapse-toggle" id="collapseHistory"/);
  assert.match(workspace, /\[els\.collapseHistory, els\.worklogHistorySection\]/);
  assert.match(layoutCss, /\.worklog-history-section\.section-collapsed > :not\(\.workspace-section-heading\)/);
  // TEST-V08-040：标题头折叠按钮统一排在 h3 之前（靠左对齐）；TEST-V10-034：两个区块改名「记录」与「当前记录」。
  assert.doesNotMatch(taskWorkspace, /collapseDescription/);
  assert.match(taskWorkspace, /section-collapse-toggle" id="collapseHistory"[^]*?<\/button><h3 id="worklogHistoryTitle">记录<\/h3>/);
  assert.match(taskWorkspace, /section-collapse-toggle" id="collapseDaily"[^]*?<\/button><h3>当前记录<\/h3>/);
  assert.match(layoutCss, /\.workspace-section-heading > h3 \{ margin: 0 auto 0 0; \}/);
  // TEST-V08-041：放大视图 TOC 不吸顶，日期条目不会被吸顶标题头遮挡。
  assert.doesNotMatch(responsiveCss, /\.worklog-history-section\.zoom-overlay \.history-zoom-toc[^{]*\{[^}]*position:\s*sticky/s);
  // TEST-V08-042/034：附件面板仍常驻滚动条空间；工作记录改为两栏工作台（面板不再整页滚动）。
  assert.match(layoutCss, /\.worklog-panel, \.attachments-panel \{ overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable;/);
  assert.match(layoutCss, /\.worklog-panel \{ display: grid; grid-template-rows: minmax\(0, 1fr\); min-height: 0; overflow: hidden;/);
  assert.match(layoutCss, /\.worklog-workbench \{ min-width: 0; min-height: 0; display: grid; grid-template-columns: minmax\(150px, 190px\) minmax\(0, 1fr\); gap: 12px; \}/);
  // TEST-V10-040：折叠后的区块收成一条标题栏（小标签），不撑满网格轨道；窄面板把剩余高度交还记录列表。
  assert.match(layoutCss, /\.worklog-workbench > \.section-collapsed \{ align-self: start; \}/);
  assert.match(responsiveCss, /\.worklog-workbench:has\(> \.record-section\.section-collapsed\) \{ grid-template-rows: minmax\(0, 1fr\) auto; \}/);
  assert.match(layoutCss, /\.record-section\.section-collapsed \.record-heading > :not\(\.section-collapse-toggle, h3, time\) \{ display: none; \}/);
  // TEST-V10-041：待处理标题按需显示（有兄弟分组或已折叠时才出现），已处理 / 不再需要内部按优先级分区。
  assert.match(renderer, /const siblingGroups = tasks\.filter\(\(task\) => task\.status !== "active" && !task\.pendingResolution\)\.length;/);
  assert.match(renderer, /if \(siblingGroups > 0 \|\| !expanded\) \{/);
  assert.match(renderer, /const byPriorityThenResolved = \(a: Task, b: Task\): number => \{/);
  assert.match(renderer, /if \(a\.priority !== b\.priority\) return a\.priority === "high" \? -1 : 1;/);
  assert.match(layoutCss, /\.record-heading \{ flex-wrap: wrap; gap: 4px; \}/);
  assert.match(layoutCss, /\.compact-field input \{ width: 112px;/);
  assert.match(layoutCss, /\.progress-field input \{ width: 56px;/);
  assert.match(layoutCss, /\.worklog-records \.compact-field input \{ width: 122px; \}/);
  // TEST-V08-043：放大视图历史列表条目行按内容排列、不拉伸分摊剩余空间。
  assert.match(responsiveCss, /\.worklog-history-section\.zoom-overlay \.worklog-history[^{]*\{[^}]*align-content:\s*start/s);
  // TEST-V08-044：主题定制的文档表面令牌（浅色暖纸白、深色提亮冷灰）与 md 显示区应用。
  assert.match(tokensCss, /--doc-surface: #fdfcf4;/);
  assert.match(tokensCss, /--doc-line: #ded8c9;/);
  assert.match(tokensCss, /--doc-surface: #242a2f;/);
  assert.match(tokensCss, /--doc-line: #39424a;/);
  assert.match(layoutCss, /\.markdown-editor \{[^}]*border: 1px solid var\(--doc-line\);[^}]*background: var\(--doc-surface\)/);
  assert.match(layoutCss, /\.markdown-shell \{[^}]*background: var\(--doc-surface\)/);
  assert.match(layoutCss, /\.markdown-source \{[^}]*background: var\(--doc-surface\)/);
  // TEST-V10-034：记录行不再就地渲染 md（原 .history-content 子便利贴表面作废），改用选中态描边表达层次。
  assert.doesNotMatch(responsiveCss, /history-content-wrap/);
  assert.match(layoutCss, /\.worklog-history-item\.active \{ border-color: var\(--teal\)/);
  // TEST-V08-045：目录高亮滚动同步（scroll-spy 与点击即时高亮）。
  assert.match(workspace, /refreshHistoryTocActive/);
  assert.match(workspace, /els\.worklogHistory\.addEventListener\("scroll"/);
  assert.match(workspace, /tocEntry\.classList\.toggle\("active", tocEntry\.dataset\.tocTarget === targetId\)/);
  // TEST-V08-046：工作记录区便利贴化——区块为父便利贴、历史记录条目为嵌套子便利贴。
  assert.match(tokensCss, /--note-surface: #ffffff;/);
  assert.match(tokensCss, /--note-surface: #1b2024;/);
  assert.match(layoutCss, /\.editor-section, \.worklog-history-section \{/);
  assert.match(layoutCss, /\.editor-section, \.worklog-history-section[^{]*\{[^}]*border-radius:\s*10px;[^}]*background: var\(--doc-surface\)/s);
  assert.match(layoutCss, /\.worklog-history-item \{ border: 1px solid var\(--doc-line\); border-radius: 8px; background: var\(--note-surface\);/);
  // TEST-V10-034：记录列是窄滚动列表，条目紧凑；行不再有展开态。
  assert.match(layoutCss, /\.worklog-history \{ display: grid; gap: 6px; min-height: 0; overflow-y: auto;/);
  assert.doesNotMatch(layoutCss, /worklog-history-item:not\(\.expanded\)/);
  assert.doesNotMatch(responsiveCss, /worklog-history-item\.expanded/);
  assert.match(responsiveCss, /\.worklog-panel \.workspace-section-heading \{ background: var\(--doc-surface\); \}/);
  // TEST-V08-017：1180px 起即可拖拽调节工作区宽度。
  assert.match(responsiveCss, /min-width: 1180px/);
  assert.match(events, /window\.innerWidth < 1180/);
  // TEST-V08-018：概览字段保留用户空白，重绘不覆盖聚焦字段。
  assert.match(events, /normalizeMultilineKeep/);
  assert.match(renderer, /writeIfNotEditing/);
  // attachment: 引用解析层：消毒渲染、占位改写、对象 URL 解析与失效占位。
  assert.match(markdownRender, /DOMPurify\.sanitize/);
  assert.match(markdownRender, /marked\.parse/);
  assert.match(markdownRender, /prepareAttachmentReferences/);
  assert.match(markdownRender, /attachment-missing/);
  assert.match(markdownRender, /createObjectURL|resolveAttachment/);
  // 编辑器内入库、历史渲染与内嵌图片迁移。
  assert.match(workspace, /uploadEditorFiles/);
  assert.match(workspace, /putAttachment/);
  assert.match(workspace, /attachmentImageMarkdown/);
  assert.match(workspace, /createMarkdownRenderer/);
  // TEST-V10-034：编译稿渲染容器在 markdown 编辑器里（.markdown-preview.rendered-markdown），不再由记录行渲染。
  assert.match(markdownEditor, /markdown-preview rendered-markdown/);
  assert.match(workspace, /migrateEmbeddedImages/);
  assert.match(taskWorkspace, /id="migrateEmbeddedImages"/);
  assert.match(workspaceDb, /deleteWorkLog/);
  assert.match(workspaceDb, /restoreWorkLog/);
  assert.match(uiMarkup, /id="newWorklog"/);
  assert.match(uiMarkup, /id="undoWorklogDelete"/);
  assert.match(backup, /manifest\.json/);
  assert.match(backup, /JSZip/);
});

test("数学公式在编译层渲染为原生 MathML（TEST-V10-035）", async () => {
  const markdownMath = await readFile(new URL("../src/ui/markdown-math.ts", import.meta.url), "utf8");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  // 渲染器：Temml（原生 MathML，零字体依赖，离线可用）。
  assert.match(markdownMath, /import temml from "temml"/);
  assert.equal(pkg.dependencies.temml, "^0.14.0");
  assert.match(markdownMath, /temml\.renderToString\(expression, \{ displayMode, throwOnError: true/);
  // 行内 \$...\$ 与块级 \$\$...\$\$ 两个 marked 扩展，以及各自的容器类名。
  assert.match(markdownMath, /name: "mathBlock",\s*level: "block"/);
  assert.match(markdownMath, /name: "mathInline",\s*level: "inline"/);
  assert.match(markdownMath, /MATH_BLOCK_CLASS = "math-block"/);
  assert.match(markdownMath, /MATH_INLINE_CLASS = "math-inline"/);
  assert.match(markdownMath, /MATH_ERROR_CLASS = "math-error"/);
  // 不误伤：行内要求 $ 后非空白、收尾 $ 前非空白且后面不跟数字；转义与代码块交给 marked 既有规则。
  assert.ok(markdownMath.includes("^\\$(?![\\s$])"), "行内公式起点：$ 后不能是空白或第二个 $");
  assert.ok(markdownMath.includes("(?<!\\s)\\$(?!\\d)"), "收尾 $ 前不能是空白、后面不能跟数字（避免把金额当公式）");
  // 公式写错时保留原文并标红，而不是抛错让整段渲染失败。
  assert.match(markdownMath, /title="公式解析失败"/);
  // 渲染层：解析前注册扩展，消毒时保留 MathML 运算符间距属性 form。
  assert.match(markdownRender, /import \{ registerMarkdownMath \} from "\.\/markdown-math\.js"/);
  assert.match(markdownRender, /^registerMarkdownMath\(\);$/m);
  assert.match(markdownRender, /ADD_ATTR: \["form"\]/);
  // 样式：行内跟随正文、块级居中可横向滚动、错误标红；打印文档同样居中且不跨页断开。
  assert.match(layoutCss, /\.rendered-markdown \.math-block \{ display: block; margin: 0\.7em 0; overflow-x: auto;/);
  assert.match(layoutCss, /\.rendered-markdown math \{ font-size: 1\.06em; line-height: normal; \}/);
  assert.match(layoutCss, /\.rendered-markdown \.math-error \{ color: var\(--danger\)/);
  assert.match(pdfExport, /\.rendered-markdown \.math-block \{ display: block; margin: 0\.6em 0; text-align: center; break-inside: avoid; \}/);
});

test("Mermaid 图在消毒之后注入编译稿（TEST-V10-036）", async () => {
  const markdownMermaid = await readFile(new URL("../src/ui/markdown-mermaid.ts", import.meta.url), "utf8");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies.mermaid, "^12.2.0");
  // 体积大 → 按需动态 import，不能在模块顶层静态引入。
  assert.match(markdownMermaid, /import\("mermaid"\)/);
  assert.doesNotMatch(markdownMermaid, /^import .* from "mermaid"/m);
  // 安全与配色：strict + base 主题，调色板取自当前主题的 CSS 变量；主题切换后重新 initialize。
  assert.match(markdownMermaid, /securityLevel: "strict"/);
  assert.match(markdownMermaid, /theme: "base"/);
  assert.match(markdownMermaid, /style\.getPropertyValue\(name\)/);
  assert.match(markdownMermaid, /read\("--doc-surface", "#fdfcf4"\)/);
  assert.match(markdownMermaid, /read\("--surface-muted", "#f4f7f7"\)/);
  assert.match(markdownMermaid, /if \(signature !== initializedSignature\)/);
  // 渲染失败保留源码并提示，不抛给上层。
  assert.match(markdownMermaid, /MERMAID_ERROR_CLASS = "mermaid-error"/);
  assert.match(markdownMermaid, /图表语法有误，已保留源码：/);
  assert.match(markdownMermaid, /pre\.after\(note\)/);
  // 顺序：先消毒成 HTML，再在消毒之后替换成 SVG（SVG 的 inline style / foreignObject 过不了 DOMPurify）。
  assert.match(markdownRender, /const html = await applyMermaid\(renderPlainMarkdown\(markdown\)\)/);
  assert.match(markdownRender, /return applyMermaid\(template\.innerHTML\)/);
  assert.match(markdownRender, /DOMPurify\.sanitize\(/);
  // 样式：屏幕与打印两处都居中、宽度自适应。
  assert.match(layoutCss, /\.rendered-markdown \.mermaid-diagram \{ margin: 0\.8em 0; padding: 4px 0; overflow-x: auto; text-align: center; \}/);
  assert.match(layoutCss, /\.rendered-markdown \.mermaid-diagram svg \{ max-width: 100%; height: auto; \}/);
  assert.match(pdfExport, /\.rendered-markdown \.mermaid-diagram \{ margin: 0\.7em 0; text-align: center; break-inside: avoid; \}/);
  // 主题切换（documentElement 上的 data-theme）后重绘编译稿，图表跟着换调色板。
  assert.match(markdownEditor, /new MutationObserver/);
  assert.match(markdownEditor, /attributeFilter: \["data-theme"\]/);
  assert.match(markdownEditor, /themeObserver\.disconnect\(\)/);
});

test("v0.7 storage callers depend on WorkspaceBackend instead of IndexedDB details", () => {
  for (const operation of ["loadWorkspace", "saveWorkspaceIndex", "saveTask", "deleteTask", "restoreTask", "saveDescription", "listWorkLogs", "saveWorkLog", "deleteWorkLog", "listAttachments", "putAttachment", "readAttachment", "saveAttachment", "renameAttachment", "deleteAttachment", "exportSnapshot", "importSnapshot"]) {
    assert.match(workspaceBackend, new RegExp(`${operation}\\(`));
  }
  assert.match(workspaceDb, /class LegacyBrowserImportReader implements WorkspaceBackend/);
  assert.match(main, /new UnavailableWorkspaceBackend\(\)/);
  assert.match(main, /chooseWorkspaceSetup/);
  assert.doesNotMatch(main, /browserBackend/);
  assert.match(workspace, /type WorkspaceBackend/);
  assert.match(events, /type \{ WorkspaceBackend \}/);
  assert.match(backup, /type \{ WorkspaceBackend, WorkspaceSnapshot \}/);
  assert.doesNotMatch([workspace, events, backup].join("\n"), /indexedDB|FileSystemDirectoryHandle|WorkspaceRepository/);
});

test("LocalDirectoryBackend follows the stable task directory layout", () => {
  assert.match(localDirectoryBackend, /class LocalDirectoryBackend implements WorkspaceBackend/);
  for (const entry of ["workspace.json", "tasks", "trash", "task.json", "description.md", "worklogs", "attachments"]) {
    assert.match(localDirectoryBackend, new RegExp(`"${entry.replace(".", "\\.")}"`));
  }
  assert.match(localDirectoryBackend, /showDirectoryPicker/);
  assert.match(localDirectoryBackend, /queryPermission/);
  assert.match(localDirectoryBackend, /requestPermission/);
  assert.match(localDirectoryBackend, /tmp-\$\{crypto\.randomUUID\(\)\}/);
});

test("v0.7 recovery separates permission renewal from directory replacement and protects missing indexes", () => {
  assert.match(uiMarkup, /id="reauthorizeWorkspaceDirectory"/);
  assert.match(uiMarkup, /重新授权原目录/);
  assert.match(main, /改选本地目录/);
  assert.match(main, /clearWorkspaceDirectoryHandle\(\)/);
  assert.match(localDirectoryBackend, /directoryHasEntries\(this\.root\)/);
  assert.match(localDirectoryBackend, /缺少 workspace\.json，已阻止写入/);
  assert.match(localDirectoryBackend, /assertSafeFileName\(name\)/);
});

test("v0.8 imports use a previewed merge plan with explicit recovery and rollback", () => {
  assert.match(backup, /interface BackupManifestV6/);
  for (const field of ["workspaceId", "snapshotId", "parentSnapshotId", "contentSummary", "entityRevisions", "tombstones"]) assert.match(backup + workspaceBackend, new RegExp(field));
  for (const id of ["importCenterDialog", "importSummary", "importItemList", "importApplyMerge", "importReplaceRestore", "importResultDialog", "importDownloadReport", "importRollback"]) assert.match(dialogs, new RegExp(`id="${id}"`));
  assert.match(board, /导入或合并备份/);
  assert.match(events, /analyzeMerge/);
  assert.match(events, /applyMergePlan/);
  assert.match(events, /task-workbench-before-import/);
  assert.match(events, /verifyImportedWorkspace/);
  assert.match(merge, /incoming\.parentRevisionId === current\.revisionId/);
  assert.match(merge, /preferences: plan\.current\.state\.preferences/);
  assert.match(main, /dataset\.workspaceWritable/);
  assert.match(renderer, /disableWithoutWorkspace/);
  assert.match(app, /workspace-open ~ \.toast/);
});

test("sticky-note folder layers and discoverable folder management are wired", () => {
  for (const depth of [0, 1, 2, 3, 4]) assert.match(css, new RegExp(`\\.tree-container\\.tree-depth-${depth}`));
  assert.match(renderer, /createFolderMenu/);
  for (const action of ["rename-folder", "move-folder", "delete-folder"]) assert.match(renderer, new RegExp(`"${action}"`));
  assert.match(uiMarkup, /id="folderMoveDialog"/);
  assert.match(events, /type:\s*"move-folder"/);
  assert.match(types, /type: "move-folder"/);
});

test("attachments accept drag-and-drop upload and can reveal the task folder (TEST-V08-019/020)", () => {
  assert.match(taskWorkspace, /id="openTaskFolder"/);
  assert.match(taskWorkspace, /id="attachmentDropHint"/);
  assert.match(taskWorkspace, /folder-open/);
  assert.match(workspace, /wireAttachmentDropZone/);
  assert.match(workspace, /dragover/);
  assert.match(workspace, /dragenter/);
  assert.match(workspace, /dragleave/);
  assert.match(workspace, /"drop"/);
  assert.match(workspace, /collectDroppedFiles/); // TEST-V09-012：拖拽文件/文件夹统一经此收集
  assert.match(workspace, /dropEffect = "copy"/);
  assert.match(workspace, /drag-over/);
  assert.match(workspace, /uploadAttachments/);
  assert.match(workspace, /MAX_ATTACHMENT_BYTES/);
  assert.match(workspace, /putAttachment\(activeTaskId, upload\.file\)/);
  // TEST-V10-020：上传目标跟随当前目录，文件名里的相对路径由后端拆成真实目录（不再打包 zip）。
  assert.match(workspace, /toUploadFile/);
  assert.match(workspace, /splitAttachmentUploadName/);
  assert.doesNotMatch(workspace, /collapseFolderFiles/);
  assert.match(workspace, /revealTaskDirectory/);
  assert.match(workspace, /backend\.revealTaskDirectory/);
  assert.match(workspaceBackend, /revealTaskDirectory\?\(taskId: string\): Promise<boolean>/);
  assert.match(localDirectoryBackend, /async revealTaskDirectory\(taskId: string\): Promise<boolean>/);
  assert.match(localDirectoryBackend, /showOpenFilePicker/);
  assert.match(localDirectoryBackend, /startIn: handle/);
  assert.match(localDirectoryBackend, /getTaskDirectory\(taskId\)/);
  assert.match(workspace, /wireGlobalFileDropGuard/);
  assert.match(workspace, /先选中一个任务，再把文件拖进来上传为附件/);
  assert.match(workspace, /handledElsewhere/);
  assert.match(workspace, /dropEffect = handledElsewhere \|\| activeTaskId \? "copy" : "none"/);
});

test("component zoom overlays and recent-activity ribbons are wired (TEST-V08-022/023)", () => {
  // TEST-V10-033：长期描述区块下线，放大开关只剩每日记录与历史记录两个区块。
  for (const id of ["zoomDaily", "zoomHistory", "dailySection", "worklogHistorySection"]) assert.match(taskWorkspace, new RegExp(`id="${id}"`));
  assert.doesNotMatch(taskWorkspace, /zoomDescription|descriptionSection/);
  assert.doesNotMatch(taskWorkspace, /workspaceZoomToggle|reading-mode/);
  assert.match(icons, /Maximize2/);
  assert.match(icons, /Minimize2/);
  assert.match(workspace, /setSectionZoom/);
  assert.match(workspace, /zoom-overlay/);
  assert.match(workspace, /refreshZoomButtons/);
  assert.match(workspace, /event\.key === "Escape" && zoomedButton/);
  assert.match(responsiveCss, /\.editor-section\.zoom-overlay/);
  assert.match(responsiveCss, /\.worklog-history-section\.zoom-overlay/);
  assert.match(responsiveCss, /\.section-zoom\[aria-pressed="true"\]/);
  assert.doesNotMatch(responsiveCss, /\.detail-panel\.reading-mode/);
  assert.match(responsiveCss, /\.zoom-overlay \.markdown-editor \{\s*flex:\s*1 1 auto;\s*min-height:\s*0;\s*display:\s*flex;\s*flex-direction:\s*column/);
  assert.match(responsiveCss, /\.zoom-overlay \.markdown-editor \.markdown-shell \{\s*flex:\s*1 1 auto;\s*min-height:\s*0/);
  assert.match(responsiveCss, /\.zoom-overlay \.markdown-fallback \{\s*min-height:\s*0/);
  assert.match(responsiveCss, /\.zoom-overlay \.markdown-source \{\s*min-height:\s*0/);
  assert.match(sidebar, /id="recentWorklogDays"/);
  assert.match(sidebar, /一周内（默认）/);
  assert.match(types, /recentWorklogDays: number/);
  assert.match(types, /set-recent-worklog-days/);
  assert.match(renderer, /computeRecentActivitySets/);
  assert.match(renderer, /activity-recent/);
  assert.match(css, /\.task-item\.activity-recent::before/);
  assert.match(css, /\.tree-group-heading\.activity-recent::before/);
  assert.match(css, /border-color: #8b5cf6 transparent transparent transparent/);
  assert.match(css, /drop-shadow\(1px 1px 0 rgb\(255 255 255 \/ 55%\)\)/);
  assert.match(workspaceBackend, /listLatestWorklogDates\?\(taskIds\?: string\[\]\): Promise<Map<string, string \| null>>/);
  assert.match(localDirectoryBackend, /async listLatestWorklogDates\(taskIds\?: string\[\]\)/);
  assert.match(events, /set-recent-worklog-days/);
  assert.match(workspace, /onActivityChanged/);
});

test("worklog records select and move dates (TEST-V08-024/034)", () => {
  assert.match(dialogs, /id="worklogDateDialog"/);
  assert.match(dialogs, /id="worklogNewDate"/);
  assert.match(workspace, /moveWorklogDate/);
  assert.match(workspace, /changeWorkLogDate/);
  // TEST-V10-034：点击记录行 = 选中（源码与编译稿随之切换）；行内保留改日期/导出/删除，不再就地展开渲染 md。
  assert.match(workspace, /dataset\.worklogAction = "open"/);
  assert.match(workspace, /dataset\.worklogAction = "move-date"/);
  assert.match(workspace, /CalendarClock/);
  assert.doesNotMatch(workspace, /expandedWorklogIds|history-content-wrap|worklogAction = "toggle"/);
  assert.doesNotMatch(css, /history-content-wrap/);
  assert.match(css, /\.worklog-history-item\.active \.history-actions \{ display: flex; \}/);
  assert.match(workspace, /classList\.toggle\("active", active\)/);
  assert.match(workspace, /recordSummary/);
  assert.match(workspaceBackend, /changeWorkLogDate\(id: string, workDate: string, now\?: number\): Promise<WorkLog>/);
  assert.match(localDirectoryBackend, /async changeWorkLogDate\(id: string, workDate: string, now = Date\.now\(\)\)/);
  assert.match(workspaceDb, /async changeWorkLogDate/);
});

test("workspace layout retains internal scrolling and a persistent overview action area", () => {
  assert.match(uiMarkup, /class="detail-fields"/);
  assert.match(css, /\.detail-panel\s*\{[^}]*height:\s*100dvh/s);
  assert.match(css, /\.detail-fields\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.detail-actions\s*\{[^}]*flex:\s*0 0 auto/s);
});

test("Vite uses the TypeScript source entry without manual asset versions", () => {
  assert.match(html, /src="\/src\/main\.ts"/);
  assert.doesNotMatch(html, /href="\/styles\.css"/);
  assert.match(main, /styles\/index\.css/);
  assert.doesNotMatch(html, /(?:styles\.css|main\.ts)\?v=/);
  assert.doesNotMatch(html, /src="dist\//);
});

test("markdown documents export to PDF through native print with embedded images (TEST-V08-027)", () => {
  assert.match(taskWorkspace, /id="exportWorklogPdf"/);
  // TEST-V10-033：长期描述的导出随区块下线，记录本身的导出（区块按钮 + 每条记录行）保留。
  assert.doesNotMatch(taskWorkspace, /exportDescriptionPdf/);
  assert.match(workspace, /exportHtmlAsPdf/);
  assert.match(workspace, /exportWorklogAsPdf/);
  assert.doesNotMatch(workspace, /exportDescriptionAsPdf/);
  assert.match(workspace, /dataset\.worklogAction = "export-pdf"/);
  assert.match(workspace, /markdownRenderer\?\.render/);
  assert.match(pdfExport, /iframe/);
  assert.match(pdfExport, /srcdoc/);
  assert.match(pdfExport, /@page \{ size: A4/);
  assert.match(pdfExport, /img \{ max-width: 100%/);
  assert.match(pdfExport, /break-inside: avoid/);
  assert.match(pdfExport, /contentWindow\?\.print/);
  assert.match(pdfExport, /waitForImages/);
  assert.match(pdfExport, /escapeHtml/);
  assert.match(pdfExport, /printImpl/);
});

test("feedback round improvements are wired (TEST-V08-029/030/031/032/033/034/035)", () => {
  // 029：Esc 分层退出。
  assert.match(lightbox, /isLightboxOpen/);
  assert.match(lightbox, /lightboxOpen = true/);
  assert.match(lightbox, /lightboxOpen = false/);
  assert.match(workspace, /!isLightboxOpen\(\)/);
  // 030：折叠热区扩展到整个表头。
  assert.match(workspace, /setSectionCollapsed/);
  assert.match(workspace, /section-heading-toggleable/);
  assert.match(workspace, /composedPath\(\)\.some\(\(entry\) => entry instanceof Element && entry\.matches\("button, input, select, label, a"\)\)/);
  assert.match(responsiveCss, /\.section-heading-toggleable \{\s*cursor:\s*pointer/);
  // 031：截止日期默认值扩展。
  assert.match(types, /"in_3_days" \| "in_7_days" \| "this_friday" \| "next_monday"/);
  assert.match(sidebar, /value="in_3_days"/);
  assert.match(sidebar, /value="this_friday"/);
  assert.match(sidebar, /value="next_monday"/);
  // 032：视频附件预览与内嵌播放。
  assert.match(types, /"image" \| "video" \| "pdf"/);
  assert.match(workspaceDb, /return "video"/);
  assert.match(workspace, /meta\.kind === "video"/);
  assert.match(workspace, /document\.createElement\("video"\)/);
  assert.match(markdownRender, /attachment-video/);
  assert.match(css, /\.rendered-markdown video\.attachment-video/);
  assert.match(css, /\.attachment-preview video/);
  assert.match(icons, /Film/);
  // 033（TEST-V10-034 重写）：放大按钮移到「当前记录」标题头，编辑器工具栏只剩 md 工具与「收起/展开编译稿」。
  assert.match(markdownEditor, /toolbarExtras/);
  assert.match(markdownEditor, /toolbar\.append\(toggle\)/);
  assert.match(workspace, /toolbarExtras: \[\]/);
  assert.match(taskWorkspace, /class="workspace-section-heading record-heading"[^]*?id="zoomDaily"/);
  assert.doesNotMatch(workspace, /toolbarExtras: \[els\.zoomDaily\]/);
  assert.doesNotMatch(workspace, /toolbarExtras: \[els\.zoomDescription\]/);
  // 034：两块窗格更名「记录源码 / 编译稿」（工具栏左侧块名 + 预览 aria-label）。
  assert.match(markdownEditor, /className = "markdown-pane-label"/);
  assert.match(markdownEditor, /previewLabel \?\? "编译稿"/);
  assert.match(workspace, /sourceLabel: "记录源码"/);
  assert.match(workspace, /previewLabel: "编译稿"/);
  assert.match(layoutCss, /\.markdown-pane-label \{ margin-right: 6px;/);
  // 034：放大后源码区铺展到底并禁用 resize。
  assert.match(responsiveCss, /\.zoom-overlay \.markdown-source \{\s*min-height:\s*0;\s*resize:\s*none;\s*height:\s*auto !important/);
  // 035：区块标题栏吸顶（TEST-V10-034：工作记录改成两栏工作台后不再整页滚动，只剩放大视图/附件面板仍吸顶）。
  assert.match(responsiveCss, /\.worklog-panel \.workspace-section-heading,\s*\.zoom-overlay \.workspace-section-heading \{\s*position:\s*sticky/);
  // 036：折叠后按钮切换为展开图标（不再旋转）。
  assert.match(workspace, /ChevronRight" : "ChevronDown"/);
  assert.match(workspace, /collapseGlyph/);
  assert.doesNotMatch(css, /section-collapse-toggle\[aria-pressed="true"\]/);
  // 037：吸顶高度变量仍在（放大视图的历史目录用），但记录行不再吸顶（TEST-V10-034）。
  assert.match(responsiveCss, /--sticky-heading-height/);
  assert.doesNotMatch(responsiveCss, /\.worklog-history-item\.expanded \.worklog-history-head/);
});
