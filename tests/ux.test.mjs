// 源文件级接线断言（TEST-V10-005/006/007）：不需要 Vite，可在受限环境直接运行。
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [taskBoard, appSidebar, rendererTs, mainTs, selectorsTs, layoutCss, responsiveCss] = await Promise.all([
  readFile(new URL("../src/components/TaskBoard.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/AppSidebar.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/renderer.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/selectors.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/layout.css", import.meta.url), "utf8"),
  readFile(new URL("../src/styles/responsive.css", import.meta.url), "utf8"),
]);

test("主题入口移入侧栏「显示」区块，移动端不再隐藏（TEST-V10-005）", () => {
  assert.match(appSidebar, /class="sidebar-section display-section"/);
  assert.match(appSidebar, /id="themeSelect"/);
  assert.doesNotMatch(taskBoard, /id="themeSelect"/);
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
