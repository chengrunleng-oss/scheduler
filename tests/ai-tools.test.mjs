import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

// TEST-V10-033：AI 只读工具（插件）注册表 + 提示词工具协议的纯逻辑验收。
const source = await createSourceLoader();
const tools = await source.load("ai/tools.ts");
const protocol = await source.load("ai/tool-protocol.ts");
after(() => source.close());

const {
  AI_TOOL_PER_CALL_CHARACTERS,
  AI_TOOL_TOTAL_CHARACTERS,
  AI_TOOL_MAX_ROUNDS,
  createAiToolRegistry,
  validateAiToolArguments,
  executeAiToolCalls,
  describeAttachmentManifest,
  describeAttachmentLine,
  toAiToolFunctionSpecs,
  truncateAiToolText,
  formatAttachmentSize,
} = tools;
const { renderAiToolCatalog, renderAiToolProtocol, parseAiToolCalls, formatAiToolResultMessage, AI_TOOL_CALLS_PER_ROUND } = protocol;

function attachment(overrides = {}) {
  return {
    id: "att-1",
    taskId: "task-1",
    name: "设计稿.md",
    type: "text/markdown",
    size: 2048,
    lastModified: Date.UTC(2026, 8, 18),
    kind: "text",
    createdAt: Date.UTC(2026, 8, 18),
    folder: "hbdds",
    ...overrides,
  };
}

function workLog(workDate, contentMarkdown, progressPercent = null) {
  return { id: `w-${workDate}`, taskId: "task-1", workDate, contentMarkdown, progressPercent, createdAt: 0, updatedAt: 0 };
}

function fakeBackend(overrides = {}) {
  return {
    available: true,
    errorMessage: "",
    async listAttachments() {
      return [attachment()];
    },
    async readAttachment() {
      return new Blob(["# 设计稿\n\n正文内容"]);
    },
    async listWorkLogs() {
      return [];
    },
    async getWorkLog() {
      return null;
    },
    ...overrides,
  };
}

const registry = createAiToolRegistry();
const context = (backend) => ({ taskId: "task-1", backend, projectDescription: "长期描述正文" });

test("工具注册表：只读约束、重名拒绝、目录可注入系统提示词（TEST-V10-033）", () => {
  assert.deepEqual(registry.names(), ["list_attachments", "read_attachment", "list_worklogs", "read_worklog", "read_project_description"]);
  assert.equal(registry.get("read_attachment").access, "read");
  assert.equal(registry.get("不存在的工具"), null);
  // 写工具一律不允许注册：写回只能由用户手动触发。
  assert.throws(() => createAiToolRegistry([{ name: "write_thing", title: "x", description: "x", parameters: {}, access: "write", run: async () => ({ ok: true, content: "", summary: "" }) }]), /只读/);
  assert.throws(() => createAiToolRegistry([registry.get("read_attachment"), registry.get("read_attachment")]), /重复/);

  const catalog = renderAiToolCatalog(registry);
  assert.match(catalog, /read_attachment/);
  assert.match(catalog, /attachmentId（字符串，必填）/);
  const system = renderAiToolProtocol(registry);
  assert.match(system, /tool-call/);
  assert.match(system, new RegExp(`一次最多 ${AI_TOOL_CALLS_PER_ROUND} 个调用`));
  // 同一份定义也能序列化成原生 function calling 的 tools 数组（后续通道复用）。
  const specs = toAiToolFunctionSpecs(registry);
  assert.equal(specs.length, registry.names().length);
  assert.deepEqual(specs[1].function.parameters.required, ["attachmentId"]);
});

test("参数校验：必填、类型、数字容忍字符串（TEST-V10-033）", () => {
  const definition = registry.get("read_attachment");
  assert.deepEqual(validateAiToolArguments(definition, { attachmentId: "a" }), { ok: true, value: { attachmentId: "a" } });
  assert.equal(validateAiToolArguments(definition, {}).ok, false);
  assert.match(validateAiToolArguments(definition, {}).message, /缺少必填参数 attachmentId/);
  assert.equal(validateAiToolArguments(definition, { attachmentId: 7 }).ok, false);
  assert.equal(validateAiToolArguments(definition, "x").ok, false);
  // 模型常把数字写成字符串，允许一次转换。
  assert.deepEqual(validateAiToolArguments(definition, { attachmentId: "a", maxChars: "1200" }).value, { attachmentId: "a", maxChars: 1200 });
  assert.equal(validateAiToolArguments(definition, { attachmentId: "a", maxChars: "很多" }).ok, false);
});

test("附件清单与摘要文案：类型、大小、日期、目录（TEST-V10-033）", () => {
  assert.equal(formatAttachmentSize(2048), "2.0 KB");
  assert.equal(formatAttachmentSize(512), "512 B");
  assert.equal(formatAttachmentSize(3 * 1024 * 1024), "3.0 MB");
  const line = describeAttachmentLine(attachment());
  assert.match(line, /设计稿\.md/);
  assert.match(line, /文本/);
  assert.match(line, /2026-09-18/);
  assert.match(line, /hbdds/);
  assert.match(describeAttachmentLine(attachment({ folder: undefined })), /根目录/);
  assert.equal(describeAttachmentManifest([]), "（本项目暂无附件。）");
  assert.match(truncateAiToolText("一二三四五", 3), /已截断：原文 5 字/);
  assert.equal(truncateAiToolText("abc", 10), "abc");
});

test("read_attachment：文本类可读、二进制拒绝、缺正文与未知 id 都有可读结果（TEST-V10-033）", async () => {
  const ok = await executeAiToolCalls({
    calls: [{ tool: "read_attachment", arguments: { attachmentId: "att-1", maxChars: 4000 } }],
    registry,
    context: context(fakeBackend()),
    usedCharacters: 0,
  });
  assert.equal(ok.invocations[0].ok, true);
  assert.match(ok.content, /设计稿\.md/);
  assert.match(ok.content, /正文内容/);
  // 字符数按实际回灌给模型的整段文本计（含 ### 标题行）。
  assert.equal(ok.characters, ok.content.length);
  assert.equal(ok.invocations[0].characters, ok.content.length);

  const binary = await executeAiToolCalls({
    calls: [{ tool: "read_attachment", arguments: { attachmentId: "att-1" } }],
    registry,
    context: context(fakeBackend({ listAttachments: async () => [attachment({ kind: "pdf", name: "方案.pdf" })] })),
    usedCharacters: 0,
  });
  assert.equal(binary.invocations[0].ok, false);
  assert.match(binary.content, /只能看到清单信息，不能读取正文/);

  const missing = await executeAiToolCalls({
    calls: [{ tool: "read_attachment", arguments: { attachmentId: "att-9" } }],
    registry,
    context: context(fakeBackend()),
    usedCharacters: 0,
  });
  assert.equal(missing.invocations[0].ok, false);
  assert.match(missing.content, /list_attachments/);

  const empty = await executeAiToolCalls({
    calls: [{ tool: "read_attachment", arguments: { attachmentId: "att-1" } }],
    registry,
    context: context(fakeBackend({ readAttachment: async () => null })),
    usedCharacters: 0,
  });
  assert.equal(empty.invocations[0].ok, false);
  assert.match(empty.content, /读不到/);
});

test("工具派发：未知工具、参数错误、预算用尽都不抛错而是回灌（TEST-V10-033）", async () => {
  const result = await executeAiToolCalls({
    calls: [
      { tool: "nope", arguments: {} },
      { tool: "read_attachment", arguments: {} },
      { tool: "read_attachment", arguments: { attachmentId: "att-1" } },
    ],
    registry,
    context: context(fakeBackend()),
    usedCharacters: 0,
  });
  assert.equal(result.invocations.length, 3);
  assert.equal(result.invocations[0].ok, false);
  assert.match(result.content, /未知工具/);
  assert.match(result.content, /可用工具：list_attachments/);
  assert.match(result.content, /缺少必填参数/);
  assert.equal(result.invocations[2].ok, true);

  const exhausted = await executeAiToolCalls({
    calls: [{ tool: "read_attachment", arguments: { attachmentId: "att-1" } }],
    registry,
    context: context(fakeBackend()),
    usedCharacters: AI_TOOL_TOTAL_CHARACTERS,
  });
  assert.equal(exhausted.invocations[0].ok, false);
  assert.match(exhausted.content, /预算/);
  assert.equal(exhausted.characters, 0);
});

test("工具派发：单次读取按 maxChars 截断且不超预算（TEST-V10-033）", async () => {
  const long = "字".repeat(30_000);
  const result = await executeAiToolCalls({
    calls: [{ tool: "read_attachment", arguments: { attachmentId: "att-1", maxChars: 5000 } }],
    registry,
    context: context(fakeBackend({ readAttachment: async () => new Blob([long]) })),
    usedCharacters: 0,
    totalCharacters: AI_TOOL_TOTAL_CHARACTERS,
  });
  assert.equal(result.invocations[0].ok, true);
  assert.ok(result.invocations[0].characters <= AI_TOOL_PER_CALL_CHARACTERS + 400, `实际 ${result.invocations[0].characters}`);
  assert.match(result.content, /已截断/);
  assert.ok(result.characters <= AI_TOOL_TOTAL_CHARACTERS);
});

test("list_worklogs 与 read_worklog：日期倒序、无记录有可读文案（TEST-V10-033）", async () => {
  const records = [workLog("2026-09-17", "做 A", 40), workLog("2026-09-18", "# 做 B\n细节", 60)];
  const backend = fakeBackend({ listWorkLogs: async () => records, getWorkLog: async (_taskId, date) => records.find((item) => item.workDate === date) ?? null });

  const list = await executeAiToolCalls({ calls: [{ tool: "list_worklogs", arguments: { limit: 1 } }], registry, context: context(backend), usedCharacters: 0 });
  assert.match(list.content, /共 2 条/);
  assert.match(list.content, /2026-09-18 · 进度 60%/);
  assert.doesNotMatch(list.content, /2026-09-17/);
  assert.match(list.content, /另有 1 条更早记录未列出/);

  const day = await executeAiToolCalls({ calls: [{ tool: "read_worklog", arguments: { workDate: "2026-09-18" } }], registry, context: context(backend), usedCharacters: 0 });
  assert.equal(day.invocations[0].ok, true);
  assert.match(day.content, /做 B/);

  const bad = await executeAiToolCalls({ calls: [{ tool: "read_worklog", arguments: { workDate: "18/09" } }], registry, context: context(backend), usedCharacters: 0 });
  assert.equal(bad.invocations[0].ok, false);
  assert.match(bad.content, /YYYY-MM-DD/);

  const none = await executeAiToolCalls({ calls: [{ tool: "read_worklog", arguments: { workDate: "2026-01-01" } }], registry, context: context(backend), usedCharacters: 0 });
  assert.equal(none.invocations[0].ok, false);
});

test("工具协议解析：正常围栏、别名、缺闭合围栏、数组/reads 简写与正文分离（TEST-V10-033）", () => {
  const normal = parseAiToolCalls('我先看看附件。\n\n```tool-call\n{"tool":"read_attachment","arguments":{"attachmentId":"att-1"}}\n```');
  assert.deepEqual(normal.calls, [{ tool: "read_attachment", arguments: { attachmentId: "att-1" } }]);
  assert.equal(normal.prose, "我先看看附件。");
  assert.deepEqual(normal.errors, []);

  const alias = parseAiToolCalls("```read-request\n{\"reads\":[{\"attachmentId\":\"att-2\",\"maxChars\":\"800\",\"reason\":\"需要细节\"}]}\n```");
  assert.deepEqual(alias.calls, [{ tool: "read_attachment", arguments: { attachmentId: "att-2", maxChars: 800 } }]);

  // 缺闭合围栏：按"到文末"处理，绝不把请求当成答案显示。
  const unclosed = parseAiToolCalls('```tool-call\n{"tool":"list_worklogs","arguments":{"limit":5}}');
  assert.equal(unclosed.calls.length, 1);
  assert.equal(unclosed.prose, "");

  const array = parseAiToolCalls('```tool-call\n[{"tool":"list_attachments","arguments":{"x":1,"y":2}},{"name":"list_worklogs"}]\n```');
  assert.deepEqual(array.calls, [{ tool: "list_attachments", arguments: { x: 1, y: 2 } }, { tool: "list_worklogs", arguments: {} }]);

  const broken = parseAiToolCalls("```tool-call\n这不是 JSON\n```");
  assert.equal(broken.calls.length, 0);
  assert.match(broken.errors[0], /不是合法 JSON/);

  const tooMany = parseAiToolCalls(`\`\`\`tool-call\n${JSON.stringify({ calls: Array.from({ length: 6 }, (_, index) => ({ tool: `t${index}`, arguments: {} })) })}\n\`\`\``);
  assert.equal(tooMany.calls.length, AI_TOOL_CALLS_PER_ROUND);
  assert.match(tooMany.errors[0], /一次最多调用/);

  // 普通代码块不能被误当成工具调用。
  const code = parseAiToolCalls("```js\nconsole.log(1)\n```");
  assert.equal(code.calls.length, 0);
  assert.match(code.prose, /console\.log/);
});

test("工具结果回灌文案：带轮次、解析提示与剩余轮数（TEST-V10-033）", () => {
  const text = formatAiToolResultMessage({ round: 1, content: "结果正文", errors: ["解析提示"], remainingRounds: AI_TOOL_MAX_ROUNDS - 1 });
  assert.match(text, /工具结果 · 第 1 轮/);
  assert.match(text, /解析提示/);
  assert.match(text, /还可调用 2 轮/);
  assert.match(formatAiToolResultMessage({ round: 3, content: "", remainingRounds: 0 }), /轮数已用完/);
  assert.match(formatAiToolResultMessage({ round: 3, content: "", remainingRounds: 0 }), /没有可用结果/);
});
