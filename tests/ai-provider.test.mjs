import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { AiProviderError } = await source.load("ai/provider.ts");
const deepseek = await source.load("ai/deepseek-provider.ts");
const { createMockProvider } = await source.load("ai/mock-provider.ts");
after(() => source.close());

const encoder = new TextEncoder();

function sseResponse(chunks, status = 200) {
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { "content-type": "text/event-stream" } });
}

async function collect(iterable) {
  const items = [];
  for await (const item of iterable) items.push(item);
  return items;
}

test("buildChatBody 把 off 序列化为 thinking.type=disabled，而不是 reasoning_effort", () => {
  const body = deepseek.buildChatBody({ messages: [{ role: "user", content: "hi" }], reasoningEffort: "off" }, "deepseek-reasoner");
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.equal("reasoning_effort" in body, false);
  assert.equal(body.model, "deepseek-reasoner");
  assert.equal(body.stream, true);
  assert.deepEqual(body.messages, [{ role: "user", content: "hi" }]);
});

test("buildChatBody 对 low/high/max 使用 reasoning_effort，并允许显式 model 覆盖默认", () => {
  const low = deepseek.buildChatBody({ messages: [], reasoningEffort: "low" }, "deepseek-reasoner");
  assert.equal(low.reasoning_effort, "low");
  assert.equal("thinking" in low, false);
  const custom = deepseek.buildChatBody({ messages: [], model: "deepseek-chat", maxTokens: 512, temperature: 0.2 }, "deepseek-reasoner");
  assert.equal(custom.model, "deepseek-chat");
  assert.equal(custom.max_tokens, 512);
  assert.equal(custom.temperature, 0.2);
  assert.equal("reasoning_effort" in custom, false);
});

test("端点归一化兼容尾斜杠与 /v1 两种写法", () => {
  assert.equal(deepseek.chatCompletionsUrl("https://api.deepseek.com/"), "https://api.deepseek.com/chat/completions");
  assert.equal(deepseek.chatCompletionsUrl("http://127.0.0.1:11434/v1"), "http://127.0.0.1:11434/v1/chat/completions");
  assert.equal(deepseek.modelsUrl(" https://api.deepseek.com/v1/ "), "https://api.deepseek.com/v1/models");
});

test("splitSseEvents 能跨分片拼接不完整事件", () => {
  const first = deepseek.splitSseEvents('data: {"a":1}\n\ndata: {"b"');
  assert.deepEqual(first.events, ['{"a":1}']);
  assert.equal(first.rest, 'data: {"b"');
  const second = deepseek.splitSseEvents(`${first.rest}:2}\n\n`);
  assert.deepEqual(second.events, ['{"b":2}']);
  assert.equal(second.rest, "");
});

test("translateSseData 把 reasoning_content 与 content 分开，[DONE] 表示结束", () => {
  assert.deepEqual(
    deepseek.translateSseData(JSON.stringify({ choices: [{ delta: { reasoning_content: "先想" } }] })),
    { kind: "delta", delta: { reasoning: "先想" } },
  );
  assert.deepEqual(
    deepseek.translateSseData(JSON.stringify({ choices: [{ delta: { content: "答", reasoning_content: "再想" } }] })),
    { kind: "delta", delta: { content: "答", reasoning: "再想" } },
  );
  assert.deepEqual(deepseek.translateSseData("[DONE]"), { kind: "done" });
  assert.deepEqual(deepseek.translateSseData("   "), { kind: "ignore" });
  assert.deepEqual(deepseek.translateSseData(JSON.stringify({ choices: [{ delta: {} }] })), { kind: "ignore" });
});

test("chat 流式产出正文与思考链，请求地址、鉴权头与请求体正确", async () => {
  const calls = [];
  const provider = deepseek.createDeepSeekProvider({
    baseUrl: "https://api.deepseek.com",
    apiKey: "sk-test",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"先想"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"日报"}}]}\n\ndata: {"choices":[{"delta":{"content":"正文"}}]}\n\n',
        "data: [DONE]\n\n",
      ]);
    },
  });

  const deltas = await collect(provider.chat({ messages: [{ role: "user", content: "整理工作记录" }] }));
  assert.deepEqual(deltas, [{ reasoning: "先想" }, { content: "日报" }, { content: "正文" }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.deepseek.com/chat/completions");
  assert.equal(calls[0].init.headers.authorization, "Bearer sk-test");
  assert.equal(calls[0].init.method, "POST");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, "deepseek-reasoner");
  assert.equal(body.messages[0].content, "整理工作记录");
});

test("本地端点未配置 key 时不发送 Authorization 头", async () => {
  let headers = null;
  const provider = deepseek.createDeepSeekProvider({
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKey: "   ",
    fetchImpl: async (_url, init) => {
      headers = init.headers;
      return sseResponse(["data: [DONE]\n\n"]);
    },
  });
  assert.deepEqual(await collect(provider.chat({ messages: [{ role: "user", content: "x" }] })), []);
  assert.equal("authorization" in headers, false);
});

test("HTTP 错误按状态分类，网络异常归为 network", async () => {
  const cases = [
    [401, "auth"],
    [403, "auth"],
    [404, "model-not-found"],
    [429, "rate-limit"],
    [500, "server"],
    [418, "protocol"],
  ];
  for (const [status, code] of cases) {
    const provider = deepseek.createDeepSeekProvider({
      baseUrl: "https://api.deepseek.com",
      apiKey: "k",
      fetchImpl: async () => new Response("nope", { status }),
    });
    await assert.rejects(
      () => collect(provider.chat({ messages: [] })),
      (error) => error instanceof AiProviderError && error.code === code,
      `HTTP ${status} 应映射为 ${code}`,
    );
  }

  const offline = deepseek.createDeepSeekProvider({
    baseUrl: "https://api.deepseek.com",
    apiKey: "k",
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(
    () => collect(offline.chat({ messages: [] })),
    (error) => error.code === "network",
  );
});

test("未配置 baseURL 时抛 config 错误且不发起任何请求", async () => {
  let called = 0;
  const provider = deepseek.createDeepSeekProvider({
    baseUrl: "   ",
    apiKey: "k",
    fetchImpl: async () => {
      called += 1;
      return sseResponse([]);
    },
  });
  await assert.rejects(
    () => collect(provider.chat({ messages: [] })),
    (error) => error.code === "config",
  );
  assert.equal(called, 0);
});

test("中止的请求归类为 aborted", async () => {
  const provider = deepseek.createDeepSeekProvider({
    baseUrl: "https://api.deepseek.com",
    apiKey: "k",
    fetchImpl: async () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    },
  });
  await assert.rejects(
    () => collect(provider.chat({ messages: [], signal: AbortSignal.abort() })),
    (error) => error.code === "aborted",
  );
});

test("listModels 解析 data 数组，端点不支持时返回空数组", async () => {
  const provider = deepseek.createDeepSeekProvider({
    baseUrl: "https://api.deepseek.com",
    apiKey: "k",
    fetchImpl: async () =>
      new Response(JSON.stringify({ data: [{ id: "deepseek-reasoner", owned_by: "deepseek" }, { id: "" }, { nope: 1 }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });
  assert.deepEqual(await provider.listModels(), [{ id: "deepseek-reasoner", ownedBy: "deepseek" }]);

  const unsupported = deepseek.createDeepSeekProvider({
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKey: "",
    fetchImpl: async () => new Response("no", { status: 404 }),
  });
  assert.deepEqual(await unsupported.listModels(), []);
});

test("mock provider 记录调用、按脚本产出并支持失败注入（永不联网）", async () => {
  const provider = createMockProvider({ deltas: [{ reasoning: "r" }, { content: "c" }], models: ["m1", "m2"] });
  assert.deepEqual(await collect(provider.chat({ messages: [{ role: "user", content: "hi" }] })), [{ reasoning: "r" }, { content: "c" }]);
  assert.equal(provider.calls.length, 1);
  assert.deepEqual(await provider.listModels(), [{ id: "m1" }, { id: "m2" }]);

  const failing = createMockProvider({ failOnCall: { call: 1, code: "rate-limit" } });
  await assert.rejects(
    () => collect(failing.chat({ messages: [] })),
    (error) => error instanceof AiProviderError && error.code === "rate-limit",
  );
});
