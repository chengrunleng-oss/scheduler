import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const {
  DEFAULT_AI_CONFIG,
  channelDefaults,
  sanitizeAiConfig,
  isAiConfigured,
  createMemoryConfigStorage,
  createAiConfigStore,
} = await source.load("ai/config-store.ts");
after(() => source.close());

test("默认配置：未选通道、默认 deepseek-reasoner、默认直发（TEST-V10-037）", () => {
  assert.deepEqual(DEFAULT_AI_CONFIG, {
    channel: null,
    baseUrl: "",
    model: "deepseek-reasoner",
    sessionOnly: false,
    confirmBeforeSend: false,
  });
});

test("通道默认端点：本地指向 Ollama，云端指向 DeepSeek 官方", () => {
  assert.equal(channelDefaults("local").baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(channelDefaults("cloud").baseUrl, "https://api.deepseek.com");
  assert.equal(channelDefaults("cloud").model, "deepseek-reasoner");
});

test("sanitizeAiConfig 对非法输入退回安全默认值", () => {
  const sanitized = sanitizeAiConfig({
    channel: "evil",
    baseUrl: 5,
    model: "   ",
    sessionOnly: "yes",
    confirmBeforeSend: null,
    apiKey: 42,
  });
  assert.equal(sanitized.channel, null);
  assert.equal(sanitized.baseUrl, "");
  assert.equal(sanitized.model, "deepseek-reasoner");
  assert.equal(sanitized.sessionOnly, false);
  // TEST-V10-037：非法/缺省一律按直发（false）；只有显式 true 才是逐次确认。
  assert.equal(sanitized.confirmBeforeSend, false);
  assert.equal(sanitized.apiKey, "");
  assert.equal(sanitizeAiConfig(null).channel, null);
  assert.equal(sanitizeAiConfig({ confirmBeforeSend: false }).confirmBeforeSend, false);
  assert.equal(sanitizeAiConfig({ confirmBeforeSend: true }).confirmBeforeSend, true);
  assert.equal(sanitizeAiConfig({ confirmBeforeSend: "yes" }).confirmBeforeSend, false);
});

test("sessionOnly 模式下 key 不落盘，但同一会话内仍可读回", async () => {
  const storage = createMemoryConfigStorage();
  const store = createAiConfigStore(storage);
  const config = { ...DEFAULT_AI_CONFIG, channel: "cloud", baseUrl: "https://api.deepseek.com", sessionOnly: true };

  await store.save(config, "sk-secret");
  const persisted = await storage.read();
  assert.equal(persisted.apiKey, "");
  assert.equal((await store.load()).apiKey, "sk-secret");
  // 新会话（新的 store 实例）不应读得到仅本次会话的 key。
  assert.equal((await createAiConfigStore(storage).load()).apiKey, "");
});

test("常规模式把 key 落盘，且只写 AI 配置字段（不含工作区数据）", async () => {
  const storage = createMemoryConfigStorage();
  const store = createAiConfigStore(storage);
  const config = { ...DEFAULT_AI_CONFIG, channel: "cloud", baseUrl: "https://api.deepseek.com" };

  await store.save(config, "sk-persist");
  const persisted = await storage.read();
  assert.equal(persisted.apiKey, "sk-persist");
  assert.deepEqual(Object.keys(persisted).sort(), ["apiKey", "baseUrl", "channel", "confirmBeforeSend", "model", "sessionOnly"]);
  assert.equal("tasks" in persisted, false);
  assert.equal("preferences" in persisted, false);

  const loaded = await store.load();
  assert.equal(loaded.apiKey, "sk-persist");
  assert.deepEqual(loaded.config, config);
});

test("clear 同时清空落盘配置与内存 key", async () => {
  const storage = createMemoryConfigStorage();
  const store = createAiConfigStore(storage);
  await store.save({ ...DEFAULT_AI_CONFIG, channel: "local", baseUrl: "http://127.0.0.1:11434/v1" }, "sk");

  await store.clear();
  assert.equal(await storage.read(), null);
  const loaded = await store.load();
  assert.deepEqual(loaded.config, DEFAULT_AI_CONFIG);
  assert.equal(loaded.apiKey, "");
});

test("isAiConfigured 要求已选通道与端点，云端还必须有 key", () => {
  const cloud = { ...DEFAULT_AI_CONFIG, channel: "cloud", baseUrl: "https://api.deepseek.com" };
  assert.equal(isAiConfigured(DEFAULT_AI_CONFIG, ""), false);
  assert.equal(isAiConfigured({ ...cloud, channel: null }, "sk"), false);
  assert.equal(isAiConfigured({ ...cloud, baseUrl: "  " }, "sk"), false);
  assert.equal(isAiConfigured(cloud, ""), false);
  assert.equal(isAiConfigured(cloud, "sk"), true);
  assert.equal(isAiConfigured({ ...DEFAULT_AI_CONFIG, channel: "local", baseUrl: "http://127.0.0.1:11434/v1" }, ""), true);
});
