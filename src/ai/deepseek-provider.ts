// DeepSeek 提供方（TEST-V10-001）。
// 线协议对齐 DSH packages/llm/llm-deepseek 的既有结论，见 docs/ai-assistant-plan-2026-09.md §2：
//  - off 必须序列化为 thinking.type=disabled，绝不能写 reasoning_effort="off"；
//  - 流式响应里 reasoning_content 与 content 是两路，必须分开产出。
import {
  AiProviderError,
  type AiChatRequest,
  type AiModelInfo,
  type AiProvider,
  type AiReasoningEffort,
  type AiStreamDelta,
} from "./provider.js";

export const DEEPSEEK_CLOUD_BASE_URL = "https://api.deepseek.com";
export const DEEPSEEK_LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";
export const DEEPSEEK_DEFAULT_MODEL = "deepseek-reasoner";

export interface DeepSeekProviderOptions {
  baseUrl: string;
  /** 本地端点可以留空，此时不发送 Authorization 头。 */
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
}

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export function chatCompletionsUrl(baseUrl: string): string {
  return `${normalizeBaseUrl(baseUrl)}/chat/completions`;
}

export function modelsUrl(baseUrl: string): string {
  return `${normalizeBaseUrl(baseUrl)}/models`;
}

/** 组装请求体。抽成纯函数以便单测直接断言序列化结果。 */
export function buildChatBody(request: AiChatRequest, defaultModel: string): Record<string, unknown> {
  const model = request.model?.trim() || defaultModel;
  const body: Record<string, unknown> = {
    model,
    messages: request.messages.map((message) => ({ role: message.role, content: message.content })),
    stream: true,
  };
  if (typeof request.maxTokens === "number") body.max_tokens = request.maxTokens;
  if (typeof request.temperature === "number") body.temperature = request.temperature;
  const effort: AiReasoningEffort | undefined = request.reasoningEffort;
  if (effort === "off") body.thinking = { type: "disabled" };
  else if (effort !== undefined) body.reasoning_effort = effort;
  return body;
}

/** 从 SSE 缓冲区切出完整事件（空行分隔），返回事件载荷与不完整尾部。 */
export function splitSseEvents(buffer: string): { events: string[]; rest: string } {
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? "";
  const events: string[] = [];
  for (const part of parts) {
    const dataLines = part
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""));
    if (dataLines.length === 0) continue;
    events.push(dataLines.join("\n"));
  }
  return { events, rest };
}

export type SsePayload = { kind: "delta"; delta: AiStreamDelta } | { kind: "done" } | { kind: "ignore" };

/** 把一条 SSE data 载荷翻译为增量。 */
export function translateSseData(data: string): SsePayload {
  const payload = data.trim();
  if (payload === "") return { kind: "ignore" };
  if (payload === "[DONE]") return { kind: "done" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new AiProviderError("protocol", "模型返回了无法解析的流式数据。");
  }
  if (!parsed || typeof parsed !== "object") return { kind: "ignore" };
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return { kind: "ignore" };
  const delta = (choices[0] as { delta?: unknown } | undefined)?.delta;
  if (!delta || typeof delta !== "object") return { kind: "ignore" };
  const record = delta as { content?: unknown; reasoning_content?: unknown };
  const result: AiStreamDelta = {};
  if (typeof record.content === "string" && record.content !== "") result.content = record.content;
  if (typeof record.reasoning_content === "string" && record.reasoning_content !== "") result.reasoning = record.reasoning_content;
  if (result.content === undefined && result.reasoning === undefined) return { kind: "ignore" };
  return { kind: "delta", delta: result };
}

export function mapHttpStatus(status: number, detail: string): AiProviderError {
  const suffix = detail.trim() === "" ? "" : `：${detail.trim().slice(0, 200)}`;
  if (status === 401 || status === 403) return new AiProviderError("auth", `模型服务鉴权失败（HTTP ${status}）${suffix}`);
  if (status === 404) return new AiProviderError("model-not-found", `模型或端点不存在（HTTP 404）${suffix}`);
  if (status === 429) return new AiProviderError("rate-limit", `模型服务限流，请稍后重试（HTTP 429）${suffix}`);
  if (status >= 500) return new AiProviderError("server", `模型服务端错误（HTTP ${status}）${suffix}`);
  return new AiProviderError("protocol", `模型服务返回异常响应（HTTP ${status}）${suffix}`);
}

export function toProviderError(error: unknown): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (error instanceof DOMException && error.name === "AbortError") return new AiProviderError("aborted", "已取消本次 AI 请求。");
  if (error instanceof Error && error.name === "AbortError") return new AiProviderError("aborted", "已取消本次 AI 请求。");
  const message = error instanceof Error ? error.message : String(error);
  return new AiProviderError("network", `无法连接模型服务：${message}`, { cause: error });
}

export function createDeepSeekProvider(options: DeepSeekProviderOptions): AiProvider {
  const defaultModel = options.model?.trim() || DEEPSEEK_DEFAULT_MODEL;
  const doFetch = options.fetchImpl ?? fetch;

  function headers(): Record<string, string> {
    const value: Record<string, string> = { "content-type": "application/json" };
    const key = options.apiKey.trim();
    if (key !== "") value.authorization = `Bearer ${key}`;
    return value;
  }

  return {
    id: "deepseek",
    label: "DeepSeek",
    defaultModel,

    async *chat(request: AiChatRequest): AsyncIterable<AiStreamDelta> {
      if (normalizeBaseUrl(options.baseUrl) === "") {
        throw new AiProviderError("config", "尚未配置模型端点 baseURL。");
      }
      let response: Response;
      try {
        response = await doFetch(chatCompletionsUrl(options.baseUrl), {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(buildChatBody(request, defaultModel)),
          ...(request.signal ? { signal: request.signal } : {}),
        });
      } catch (error) {
        throw toProviderError(error);
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw mapHttpStatus(response.status, detail);
      }
      if (!response.body) throw new AiProviderError("protocol", "模型响应没有可读的流。");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { events, rest } = splitSseEvents(buffer);
          buffer = rest;
          for (const event of events) {
            const payload = translateSseData(event);
            if (payload.kind === "done") return;
            if (payload.kind === "delta") yield payload.delta;
          }
        }
      } catch (error) {
        throw toProviderError(error);
      } finally {
        reader.releaseLock();
      }
    },

    async listModels(signal?: AbortSignal): Promise<AiModelInfo[]> {
      if (normalizeBaseUrl(options.baseUrl) === "") return [];
      let response: Response;
      try {
        response = await doFetch(modelsUrl(options.baseUrl), {
          method: "GET",
          headers: headers(),
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        throw toProviderError(error);
      }
      if (!response.ok) {
        // 端点不支持模型发现时返回空数组，不阻塞用户手填模型 id。
        if (response.status === 404 || response.status === 405) return [];
        const detail = await response.text().catch(() => "");
        throw mapHttpStatus(response.status, detail);
      }
      const parsed = (await response.json().catch(() => null)) as { data?: unknown } | null;
      const data = parsed?.data;
      if (!Array.isArray(data)) return [];
      const models: AiModelInfo[] = [];
      for (const entry of data) {
        if (!entry || typeof entry !== "object") continue;
        const id = (entry as { id?: unknown }).id;
        if (typeof id !== "string" || id === "") continue;
        const ownedBy = (entry as { owned_by?: unknown }).owned_by;
        models.push(typeof ownedBy === "string" && ownedBy !== "" ? { id, ownedBy } : { id });
      }
      return models;
    },
  };
}
