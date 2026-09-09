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
