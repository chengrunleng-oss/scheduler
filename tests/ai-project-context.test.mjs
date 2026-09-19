import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

// TEST-V10-033：项目级上下文装配（分层预算 + 省略可见 + 附件只给清单）。
const source = await createSourceLoader();
const context = await source.load("ai/project-context.ts");
const tools = await source.load("ai/tools.ts");
after(() => source.close());

const { AI_PROJECT_CONTEXT_CHARACTER_LIMIT, buildAiProjectContext, foldWorkLogsByWeek, isoWeekKey, workLogSummaryLine } = context;
const { createAiToolRegistry } = tools;
const registry = createAiToolRegistry();

function attachment(index, overrides = {}) {
  return {
    id: `att-${index}`,
    taskId: "task-1",
    name: `附件-${index}.md`,
    type: "text/markdown",
    size: 1024 + index,
    lastModified: Date.UTC(2026, 8, 18),
    kind: "text",
    createdAt: Date.UTC(2026, 8, 18),
    ...overrides,
  };
}

function workLog(workDate, contentMarkdown, progressPercent = null) {
  return { id: `w-${workDate}`, taskId: "task-1", workDate, contentMarkdown, progressPercent, createdAt: 0, updatedAt: 0 };
}

function snapshot(overrides = {}) {
  return {
    taskId: "task-1",
    title: "AI 项目助手",
    notes: "把 AI 接进工作台",
    descriptionMarkdown: "## 长期目标\n\n- 让 AI 读到项目资料",
    attachments: [attachment(1)],
    workLogs: [workLog("2026-09-17", "先做存储契约", 30), workLog("2026-09-18", "再做上下文装配", 60)],
    ...overrides,
  };
}

test("系统提示词带工具协议，项目资料带头部/附件清单/进度记录（TEST-V10-033）", () => {
  const built = buildAiProjectContext({ snapshot: snapshot(), registry });
  assert.match(built.system, /task-workbench-ai|只读工具/);
  assert.match(built.system, /read_attachment/);
  assert.match(built.system, /tool-call/);
  assert.match(built.contextMessage, /AI 项目助手/);
  assert.match(built.contextMessage, /把 AI 接进工作台/);
  assert.match(built.contextMessage, /让 AI 读到项目资料/);
  // 附件只给元数据：名称/类型/大小/日期/目录，绝不带正文。
  assert.match(built.contextMessage, /附件清单（1 个/);
  assert.match(built.contextMessage, /附件-1\.md/);
  assert.match(built.contextMessage, /文本 · 1\.0 KB/);
  // 记录按日期倒序
  const newer = built.contextMessage.indexOf("2026-09-18");
  const older = built.contextMessage.indexOf("2026-09-17");
  assert.ok(newer > 0 && older > newer, "较早记录必须排在后面");
  assert.equal(built.omittedRecords, 0);
  assert.equal(built.foldedRecords, 0);
  assert.equal(built.omittedAttachments, 0);
  // 默认口径下不应超上限
  assert.ok(built.characters <= AI_PROJECT_CONTEXT_CHARACTER_LIMIT, `实际 ${built.characters}`);
});

test("空项目：没有附件与记录时给出明确文案而不是空白（TEST-V10-033）", () => {
  const built = buildAiProjectContext({ snapshot: snapshot({ attachments: [], workLogs: [], descriptionMarkdown: "", notes: "" }), registry });
  assert.match(built.contextMessage, /本项目暂无附件/);
  assert.match(built.contextMessage, /还没有进度记录/);
  assert.match(built.contextMessage, /没有长期描述/);
});

test("超预算：较早记录折叠为按周摘要，且省略在文本里明确可见（TEST-V10-033）", () => {
  const logs = [];
  for (let day = 1; day <= 28; day += 1) {
    const workDate = `2026-09-${String(day).padStart(2, "0")}`;
    logs.push(workLog(workDate, `第 ${day} 天的工作内容。${"细节".repeat(300)}`, day));
  }
  const built = buildAiProjectContext({ snapshot: snapshot({ workLogs: logs }), registry, limit: 9_000 });
  assert.ok(built.omittedRecords > 0, "超预算时必须省略部分记录");
  assert.match(built.contextMessage, /省略可见：另有 \d+ 条较早记录未逐条包含/);
  assert.match(built.contextMessage, /较早记录的按周摘要/);
  assert.ok(built.foldedRecords > 0);
  assert.ok(built.characters <= 9_000 + 40, `实际 ${built.characters}`);
  // 最新的记录必须还在（预算优先给最近的）
  assert.match(built.contextMessage, /2026-09-28/);
});

test("单条记录就超预算：仍给一段并标记截断（TEST-V10-033）", () => {
  const built = buildAiProjectContext({
    snapshot: snapshot({ workLogs: [workLog("2026-09-18", "超长记录。".repeat(2_000), 10)] }),
    registry,
    limit: 4_000,
  });
  assert.match(built.contextMessage, /2026-09-18/);
  assert.match(built.contextMessage, /已截断/);
  assert.ok(built.characters <= 4_000 + 40, `实际 ${built.characters}`);
});

test("附件过多：清单按预算裁剪并给出未列出数量（TEST-V10-033）", () => {
  const attachments = Array.from({ length: 200 }, (_, index) => attachment(index + 1));
  const built = buildAiProjectContext({ snapshot: snapshot({ attachments }), registry, limit: 3_000 });
  assert.ok(built.omittedAttachments > 0);
  assert.match(built.contextMessage, /另有 \d+ 个附件未列出，可用 list_attachments 查看全部/);
  assert.match(built.contextMessage, /附件清单（200 个/);
});

test("按周折叠：ISO 周键、条数与字数统计、上限内截断（TEST-V10-033）", () => {
  assert.equal(isoWeekKey("2026-09-18"), "2026-W38");
  assert.equal(isoWeekKey("2026-09-07"), "2026-W37");
  assert.equal(isoWeekKey("不是日期"), "不是日期");
  assert.equal(workLogSummaryLine("# 标题\n正文"), "标题");
  assert.equal(workLogSummaryLine(""), "（无正文）");
  assert.ok(workLogSummaryLine("字".repeat(200)).length <= 61);

  const records = [];
  for (let day = 1; day <= 14; day += 1) records.push(workLog(`2026-09-${String(day).padStart(2, "0")}`, `内容 ${day}`, null));
  const folded = foldWorkLogsByWeek(records, 10_000);
  assert.equal(folded.count, 14);
  // 2026-09-14 是周一 → 单独一周；W37 = 09-07..09-13（7 条）；W36 = 09-01..09-06（6 条）。
  assert.match(folded.text, /2026-W38（1 条/);
  assert.match(folded.text, /2026-W37（7 条 · 32 字）/);
  assert.match(folded.text, /2026-W36（6 条 · 24 字）/);
  // 上限很小时：提前收尾并说明剩余省略数量
  const capped = foldWorkLogsByWeek(records, 60);
  assert.ok(capped.count < 14);
  assert.match(capped.text, /已省略，可用 read_worklog 按日期读取/);
});
