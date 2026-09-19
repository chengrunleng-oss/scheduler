import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { buildSummarizePrompt, AI_PROMPT_CHARACTER_LIMIT } = await source.load("ai/context.ts");
const { runSummarize } = await source.load("ai/actions/summarize-day.ts");
const { createMockProvider } = await source.load("ai/mock-provider.ts");
const { AiProviderError } = await source.load("ai/provider.ts");
after(() => source.close());

function context(overrides = {}) {
  return {
    taskTitle: "任务工作台 AI 接入",
    taskNotes: "只做 DeepSeek 兼容",
    focusDate: "2026-09-09",
    records: [
      { workDate: "2026-09-09", contentMarkdown: "完成 provider 契约", progressPercent: 60 },
      { workDate: "2026-09-08", contentMarkdown: "接入配置存储", progressPercent: null },
    ],
    ...overrides,
  };
}

test("buildSummarizePrompt 按日期倒序组织记录，并带上任务标题与目标日期", () => {
  const pkg = buildSummarizePrompt(context());
  assert.equal(pkg.messages.length, 2);
  assert.equal(pkg.messages[0].role, "system");
  assert.equal(pkg.messages[1].role, "user");
  assert.match(pkg.preview, /任务：任务工作台 AI 接入/);
  assert.match(pkg.preview, /说明：只做 DeepSeek 兼容/);
  assert.match(pkg.preview, /目标日期：2026-09-09/);
  assert.match(pkg.preview, /## 2026-09-09（进度 60%）/);
  assert.match(pkg.preview, /完成 provider 契约/);
  assert.ok(pkg.preview.indexOf("## 2026-09-09") < pkg.preview.indexOf("## 2026-09-08"), "较新日期应排在前面");
  assert.equal(pkg.omittedRecords, 0);
  assert.equal(pkg.characters, pkg.messages[0].content.length + pkg.messages[1].content.length);
  // 确认预览不应包含 system 提示词。
  assert.doesNotMatch(pkg.preview, /记录整理助手/);
});

test("buildSummarizePrompt 跳过空记录，并在超长时省略较早记录", () => {
  const empty = buildSummarizePrompt(context({ records: [{ workDate: "2026-09-09", contentMarkdown: "   ", progressPercent: null }] }));
  assert.match(empty.preview, /没有工作记录内容/);

  const many = buildSummarizePrompt(
    context({
      records: [
        { workDate: "2026-09-09", contentMarkdown: "a".repeat(100), progressPercent: null },
        { workDate: "2026-09-08", contentMarkdown: "b".repeat(100), progressPercent: null },
        { workDate: "2026-09-07", contentMarkdown: "c".repeat(100), progressPercent: null },
        { workDate: "2026-09-06", contentMarkdown: "d".repeat(100), progressPercent: null },
      ],
    }),
    1_000,
  );
  assert.ok(many.omittedRecords >= 1, "应省略至少一条较早记录");
  assert.ok(many.characters <= 1_000, `发送字符数 ${many.characters} 不应超过上限`);
  assert.match(many.preview, /2026-09-09/);
  assert.doesNotMatch(many.preview, /2026-09-06/);
  assert.match(many.preview, /因长度限制未包含/);
});

test("默认上限是 12000 字符，正常内容不会被省略", () => {
  assert.equal(AI_PROMPT_CHARACTER_LIMIT, 12_000);
  assert.equal(buildSummarizePrompt(context()).omittedRecords, 0);
});

test("runSummarize 分开累计正文与思考链，并按顺序回调 onDelta", async () => {
  const seen = [];
  const provider = createMockProvider({
    deltas: [{ reasoning: "先" }, { content: "日" }, { reasoning: "再" }, { content: "报" }],
  });
  const result = await runSummarize({
    provider,
    messages: [{ role: "user", content: "整理" }],
    onDelta: (delta) => seen.push(delta),
  });
  assert.deepEqual(result, { content: "日报", reasoning: "先再" });
  assert.deepEqual(seen, [{ reasoning: "先" }, { content: "日" }, { reasoning: "再" }, { content: "报" }]);
  assert.equal(provider.calls.length, 1);
});

test("runSummarize 透传模型、思考强度与取消信号", async () => {
  const provider = createMockProvider({ deltas: [{ content: "ok" }] });
  await runSummarize({
    provider,
    messages: [{ role: "user", content: "x" }],
    model: "deepseek-chat",
    reasoningEffort: "off",
  });
  assert.equal(provider.calls[0].model, "deepseek-chat");
  assert.equal(provider.calls[0].reasoningEffort, "off");

  await assert.rejects(
    () => runSummarize({ provider, messages: [{ role: "user", content: "x" }], signal: AbortSignal.abort() }),
    (error) => error instanceof AiProviderError && error.code === "aborted",
  );
});
