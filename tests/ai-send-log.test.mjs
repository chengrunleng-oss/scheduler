import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { AiProviderError } = await source.load("ai/provider.ts");
const { createAiSendLog, createMemorySendLogStorage, sanitizeSendRecord, AI_SEND_LOG_LIMIT } = await source.load("ai/send-log.ts");
const { describeAiError } = await source.load("ai/error-text.ts");
after(() => source.close());

function record(overrides = {}) {
  return {
    channel: "cloud",
    model: "deepseek-reasoner",
    baseUrl: "https://api.deepseek.com",
    characters: 120,
    taskId: "task-1",
    workDate: "2026-09-09",
    ...overrides,
  };
}

test("发送记录按时间倒序，最多保留 20 条", async () => {
  const log = createAiSendLog(createMemorySendLogStorage());
  for (let index = 0; index < 25; index += 1) {
    await log.append(record({ characters: index, at: 1_000 + index }));
  }
  const records = await log.list();
  assert.equal(records.length, AI_SEND_LOG_LIMIT);
  assert.equal(records[0].at, 1_024);
  assert.equal(records[records.length - 1].at, 1_005);
});

test("发送记录只保存元数据：不含正文、摘要、API key 或未登记字段", async () => {
  const storage = createMemorySendLogStorage();
  const log = createAiSendLog(storage);
  await log.append(
    record({
      apiKey: "sk-should-not-persist",
      summary: "这是工作记录正文片段",
      contentMarkdown: "完整正文",
    }),
  );
  const persisted = await storage.read();
  const raw = JSON.stringify(persisted);
  assert.doesNotMatch(raw, /sk-should-not-persist/);
  assert.doesNotMatch(raw, /正文/);
  assert.doesNotMatch(raw, /apiKey|summary|contentMarkdown/);
  assert.deepEqual(Object.keys(persisted[0]).sort(), ["at", "baseUrl", "channel", "characters", "model", "taskId", "workDate"]);
});

test("sanitizeSendRecord 拒绝非法通道并规范化字段", () => {
  assert.equal(sanitizeSendRecord({ channel: "evil" }), null);
  assert.equal(sanitizeSendRecord(null), null);
  const normalized = sanitizeSendRecord({
    channel: "local",
    at: "x",
    characters: -5,
    model: "m".repeat(200),
    baseUrl: "u".repeat(400),
    taskId: "t".repeat(200),
    workDate: "2026-09-09-extra",
    summary: "正文不应保留",
  });
  assert.equal(normalized.at, 0);
  assert.equal(normalized.characters, 0);
  assert.equal(normalized.model.length, 80);
  assert.equal(normalized.baseUrl.length, 200);
  assert.equal(normalized.taskId.length, 80);
  assert.equal(normalized.workDate, "2026-09-09");
  assert.equal("summary" in normalized, false);
});

test("清空发送记录后 list 为空", async () => {
  const log = createAiSendLog(createMemorySendLogStorage());
  await log.append(record({ channel: "local", baseUrl: "http://127.0.0.1:11434/v1", characters: 1 }));
  await log.clear();
  assert.deepEqual(await log.list(), []);
});

test("describeAiError 把错误码翻译成可操作提示", () => {
  const cases = [
    ["auth", /API key/],
    ["rate-limit", /限流/],
    ["server", /暂时不可用/],
    ["network", /OLLAMA_ORIGINS/],
    ["model-not-found", /模型/],
    ["protocol", /OpenAI 兼容/],
    ["aborted", /已取消/],
    ["config", /尚未完成/],
  ];
  for (const [code, pattern] of cases) {
    assert.match(describeAiError(new AiProviderError(code, "boom")), pattern);
  }
  assert.match(describeAiError(new Error("自定义失败")), /自定义失败/);
  assert.match(describeAiError("x"), /未知错误/);
});
