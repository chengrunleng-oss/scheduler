// 真实 DeepSeek 端点冒烟验收（TEST-V10-003）。
// 复用的是产品同一套 provider 代码（src/ai/*），因此能验证真实线协议，而不是 mock。
//
// 用法（PowerShell）：
//   $env:DEEPSEEK_API_KEY="sk-xxx"; npm.cmd run ai:smoke
// 用法（bash / CI）：
//   DEEPSEEK_API_KEY=sk-xxx npm run ai:smoke
// 可选环境变量：
//   DEEPSEEK_BASE_URL  默认 https://api.deepseek.com（也可指向本地 Ollama：http://127.0.0.1:11434/v1）
//   DEEPSEEK_MODEL     默认 deepseek-reasoner
// 参数：
//   --skip-auth        跳过「错误 key 应映射为 auth」这一项（会消耗一次 401 请求）
//
// 注意：本脚本刻意不进入 npm run verify —— CI 没有密钥，且验证流程不应发起真实网络请求。
import { createSourceLoader } from "../tests/vite-source-loader.mjs";

const apiKey = process.env.DEEPSEEK_API_KEY ?? "";
const baseUrl = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com";
const model = process.env.DEEPSEEK_MODEL ?? "deepseek-reasoner";

if (apiKey.trim() === "" && !/127\.0\.0\.1|localhost/.test(baseUrl)) {
  console.error("缺少 DEEPSEEK_API_KEY。\n  PowerShell：$env:DEEPSEEK_API_KEY=\"sk-xxx\"; npm.cmd run ai:smoke\n  bash：      DEEPSEEK_API_KEY=sk-xxx npm run ai:smoke");
  process.exit(2);
}

const source = await createSourceLoader();
const { createDeepSeekProvider } = await source.load("ai/deepseek-provider.ts");
const { AiProviderError } = await source.load("ai/provider.ts");
const { buildSummarizePrompt } = await source.load("ai/context.ts");
const { runSummarize } = await source.load("ai/actions/summarize-day.ts");

const provider = createDeepSeekProvider({ baseUrl, apiKey, model });
const results = [];

function describe(error) {
  if (error instanceof AiProviderError) return `${error.code}：${error.message}`;
  return error instanceof Error ? `${error.name}：${error.message}` : String(error);
}

function report(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

console.log(`端点：${baseUrl}\n模型：${model}\n密钥：${apiKey ? `已提供（${apiKey.length} 字符，不打印内容）` : "未提供（本地端点）"}\n`);

// 1. 模型发现（失败不阻塞，很多兼容端点不提供 /models）
try {
  const models = await provider.listModels();
  report("模型发现 GET /models", true, models.length > 0 ? `${models.length} 个：${models.slice(0, 5).map((item) => item.id).join(", ")}` : "端点未返回模型列表（可手动填写模型 id）");
} catch (error) {
  report("模型发现 GET /models", false, describe(error));
}

// 2. 真实流式生成 + 思考链分离
const today = new Date().toISOString().slice(0, 10);
const prompt = buildSummarizePrompt({
  taskTitle: "AI 冒烟验收",
  taskNotes: "验证真实 DeepSeek 流式输出与思考链分离",
  focusDate: today,
  records: [{ workDate: today, contentMarkdown: "完成 provider 契约与配置存储；跑通 AI e2e 与全量 verify。", progressPercent: 80 }],
});

let deltaCount = 0;
let contentDeltas = 0;
let reasoningDeltas = 0;
let firstDeltaAt = 0;
const startedAt = Date.now();

try {
  const result = await runSummarize({
    provider,
    messages: prompt.messages,
    model,
    onDelta: (delta) => {
      deltaCount += 1;
      if (!firstDeltaAt) firstDeltaAt = Date.now() - startedAt;
      if (delta.content) contentDeltas += 1;
      if (delta.reasoning) reasoningDeltas += 1;
    },
  });
  const elapsed = Date.now() - startedAt;
  report(
    "真实流式生成",
    result.content.length > 0 && contentDeltas > 0,
    `${deltaCount} 个增量（正文 ${contentDeltas} / 思考 ${reasoningDeltas}），首包 ${firstDeltaAt}ms，总耗时 ${elapsed}ms，正文 ${result.content.length} 字，思考链 ${result.reasoning.length} 字`,
  );
  console.log(`\n--- 正文预览（前 600 字）---\n${result.content.slice(0, 600)}\n`);
  if (result.reasoning) console.log(`--- 思考链预览（前 300 字）---\n${result.reasoning.slice(0, 300)}\n`);

  const leaked = result.reasoning.length > 0 && result.content.includes(result.reasoning.slice(0, 40));
  report("思考链与正文分离", !leaked, result.reasoning.length === 0 ? "该模型未返回 reasoning_content" : leaked ? "思考链混入正文" : "reasoning_content 独立累计，未混入正文");
} catch (error) {
  report("真实流式生成", false, describe(error));
}

// 3. 取消（AbortSignal）
try {
  const controller = new AbortController();
  const pending = runSummarize({ provider, messages: prompt.messages, model, signal: controller.signal });
  setTimeout(() => controller.abort(), 400);
  await pending;
  report("中止请求", false, "请求未被中止");
} catch (error) {
  report("中止请求", error instanceof AiProviderError && error.code === "aborted", describe(error));
}

// 4. 错误码映射：错误 key 必须归类为 auth（无密钥的本地端点不适用）
const isLocalEndpoint = /127\.0\.0\.1|localhost/.test(baseUrl);
if (!process.argv.includes("--skip-auth") && (!isLocalEndpoint || apiKey.trim() !== "")) {
  const invalid = createDeepSeekProvider({ baseUrl, apiKey: "sk-invalid-for-acceptance-only", model });
  try {
    await runSummarize({ provider: invalid, messages: prompt.messages, model });
    report("错误码映射（错误 key → auth）", false, "错误 key 竟然调用成功");
  } catch (error) {
    report("错误码映射（错误 key → auth）", error instanceof AiProviderError && error.code === "auth", describe(error));
  }
}

await source.close();

const failed = results.filter((item) => !item.ok);
console.log(`\n共 ${results.length} 项，失败 ${failed.length} 项。`);
process.exit(failed.length === 0 ? 0 : 1);
