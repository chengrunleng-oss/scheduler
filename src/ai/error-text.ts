// AI 错误文案（TEST-V10-002/003）：把 AiProviderError 的错误码翻译成可读、可操作的中文提示。
import type { AiErrorCode } from "./provider.js";
import { AiProviderError } from "./provider.js";

const MESSAGES: Record<AiErrorCode, string> = {
  auth: "鉴权失败：请检查 API key 是否正确，以及账号是否有该模型的权限。",
  "rate-limit": "请求过于频繁：模型服务限流，请稍后重试。",
  server: "模型服务暂时不可用：请稍后重试。",
  network: "无法连接模型服务：请检查网络、端点地址与跨域设置（本地 Ollama 需设置 OLLAMA_ORIGINS）。",
  "model-not-found": "模型或端点不存在：请检查模型 id 与 baseURL。",
  protocol: "模型返回了异常响应：请确认端点提供的是 OpenAI 兼容接口。",
  aborted: "已取消本次 AI 请求。",
  config: "尚未完成 AI 配置：请先选择通道并填写端点。",
};

export function describeAiError(error: unknown): string {
  if (error instanceof AiProviderError) return MESSAGES[error.code];
  if (error instanceof Error) return `AI 请求失败：${error.message}`;
  return "AI 请求失败：未知错误。";
}
