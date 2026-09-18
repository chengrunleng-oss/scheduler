import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const {
  WORKSPACE_WIDTH_DEFAULT,
  WORKSPACE_WIDTH_MIN,
  WORKSPACE_WIDTH_MAX,
  WORKSPACE_BOARD_MIN,
  workspaceSizeBounds,
  clampWorkspaceWidth,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MIN,
  SIDEBAR_WIDTH_MAX,
  sidebarSizeBounds,
  clampSidebarWidth,
  FOLDER_PANEL_WIDTH,
  FOLDER_OVERLAY_MAX_VIEWPORT,
  folderPanelReservation,
  ZOOM_DOC_WIDTH_DEFAULT,
  clampZoomDocWidth,
  zoomDocWidthFromPointer,
} = await source.load("workspace-size.ts");
after(() => source.close());

test("宽度区间随视口放大：1440 上限 788，1920 上限 1268", () => {
  assert.deepEqual(workspaceSizeBounds(1440, 232), { min: 360, max: 788 });
  assert.deepEqual(workspaceSizeBounds(1920, 232), { min: 360, max: 1268 });
  assert.deepEqual(workspaceSizeBounds(1280, 72), { min: 360, max: 788 });
  assert.deepEqual(workspaceSizeBounds(1180, 72), { min: 360, max: 688 });
});

test("绝对上限 1600 兜底，窄视口下上限回落到最小值", () => {
  assert.equal(workspaceSizeBounds(2560, 232).max, WORKSPACE_WIDTH_MAX);
  assert.deepEqual(workspaceSizeBounds(900, 232), { min: WORKSPACE_WIDTH_MIN, max: WORKSPACE_WIDTH_MIN });
});

test("clampWorkspaceWidth 钳制到区间并保留默认值", () => {
  assert.equal(clampWorkspaceWidth(200, 1440, 232), 360);
  assert.equal(clampWorkspaceWidth(2000, 1440, 232), 788);
  assert.equal(clampWorkspaceWidth(620, 1440, 232), 620);
  assert.equal(clampWorkspaceWidth(Number.NaN, 1440, 232), WORKSPACE_WIDTH_DEFAULT);
  assert.equal(clampWorkspaceWidth(700.4, 1440, 232), 700);
});

test("常量契约：默认 620、最小 360、任务列表至少 420", () => {
  assert.equal(WORKSPACE_WIDTH_DEFAULT, 620);
  assert.equal(WORKSPACE_WIDTH_MIN, 360);
  assert.equal(WORKSPACE_BOARD_MIN, 420);
  assert.ok(WORKSPACE_WIDTH_MAX > 1000);
});

test("侧栏宽度：默认 232、区间 200–360（抽屉是覆盖层，不再为其它面板让位）（TEST-V10-027）", () => {
  assert.equal(SIDEBAR_WIDTH_DEFAULT, 232);
  assert.equal(SIDEBAR_WIDTH_MIN, 200);
  assert.equal(SIDEBAR_WIDTH_MAX, 360);
  assert.deepEqual(sidebarSizeBounds(1440), { min: 200, max: 360 });
  assert.deepEqual(sidebarSizeBounds(1340), { min: 200, max: 360 });
  assert.deepEqual(sidebarSizeBounds(900), { min: 200, max: 360 });
  // 极窄视口：上限按 88vw 回落（CSS 里也是这个兜底），不会低于最小值。
  assert.deepEqual(sidebarSizeBounds(300), { min: 200, max: 264 });
  assert.deepEqual(sidebarSizeBounds(100), { min: 200, max: 200 });
});

test("clampSidebarWidth 钳制到区间、保留默认值并取整（TEST-V10-027）", () => {
  assert.equal(clampSidebarWidth(120, 1440), 200);
  assert.equal(clampSidebarWidth(999, 1440), 360);
  assert.equal(clampSidebarWidth(280, 1440), 280);
  assert.equal(clampSidebarWidth(268.6, 1440), 269);
  assert.equal(clampSidebarWidth(Number.NaN, 1440), SIDEBAR_WIDTH_DEFAULT);
  assert.equal(clampSidebarWidth(360, 900), 360);
  assert.equal(clampSidebarWidth(360, 300), 264);
});

test("文件夹列预留：≥881px 常驻占宽，折叠或覆盖层模式为 0（TEST-V10-028）", () => {
  assert.equal(FOLDER_PANEL_WIDTH, 236);
  assert.equal(FOLDER_OVERLAY_MAX_VIEWPORT, 880);
  assert.equal(folderPanelReservation(1440, false), FOLDER_PANEL_WIDTH);
  assert.equal(folderPanelReservation(881, false), FOLDER_PANEL_WIDTH);
  assert.equal(folderPanelReservation(880, false), 0);
  assert.equal(folderPanelReservation(1440, true), 0);
  // 预留后工作区上限同步收窄，任务列表仍保有 WORKSPACE_BOARD_MIN(420)。
  assert.deepEqual(workspaceSizeBounds(1280, 0, FOLDER_PANEL_WIDTH), { min: 360, max: 624 });
  assert.deepEqual(workspaceSizeBounds(1280, 0, 0), { min: 360, max: 860 });
  assert.equal(clampWorkspaceWidth(900, 1280, 0, FOLDER_PANEL_WIDTH), 624);
  assert.equal(clampWorkspaceWidth(900, 1280, 0, 0), 860);
});

test("放大文档宽度：钳制与左右边界指针换算（TEST-V10-017）", () => {
  assert.equal(ZOOM_DOC_WIDTH_DEFAULT, 1120);
  assert.equal(clampZoomDocWidth(Number.NaN), 1120);
  assert.equal(clampZoomDocWidth(100), 560);
  assert.equal(clampZoomDocWidth(5000), 1600);
  assert.equal(clampZoomDocWidth(900), 900);
  // 1920 宽视口中心 960：右边界 x=1360 → 宽度 800；左边界 x=560 对称得到同一宽度。
  assert.equal(zoomDocWidthFromPointer(1360, 1920), 800);
  assert.equal(zoomDocWidthFromPointer(560, 1920), 800);
  assert.equal(zoomDocWidthFromPointer(100, 1920), 1600);
});
