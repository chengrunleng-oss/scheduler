// AI 提供方契约（TEST-V10-001）。
// 本期只实现 DeepSeek，但按 OpenAI 兼容协议抽象，便于后续扩展其它提供方。
// 设计说明见 docs/ai-assistant-plan-2026-09.md §2/§4。

export type AiRole = "system" | "user" | "assistant";

export interface AiMessage {
  role: AiRole;
  content: string;
}

export type AiReasoningEffort = "off" | "low" | "high" | "max";

export interface AiChatRequest {
  messages: AiMessage[];
  /** 省略时使用提供方的 defaultModel。 */
  model?: string;
  /** off 会序列化为 thinking.type=disabled，而不是 reasoning_effort="off"。 */
  reasoningEffort?: AiReasoningEffort;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

/** 流式增量。content 是可见正文；reasoning 是思考链，二者必须分开呈现。 */
export interface AiStreamDelta {
  content?: string;
  reasoning?: string;
}

export interface AiModelInfo {
  id: string;
  ownedBy?: string;
}

export type AiErrorCode =
  | "auth"
  | "rate-limit"
  | "server"
  | "network"
  | "model-not-found"
  | "protocol"
  | "aborted"
  | "config";

export class AiProviderError extends Error {
  override readonly name = "AiProviderError";

  constructor(readonly code: AiErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
  }
}

export interface AiProvider {
  readonly id: string;
  readonly label: string;
  readonly defaultModel: string;
  /** 流式对话。失败一律抛 AiProviderError。 */
  chat(request: AiChatRequest): AsyncIterable<AiStreamDelta>;
  /** 模型发现。端点不支持时返回空数组，不阻塞手填模型 id。 */
  listModels(signal?: AbortSignal): Promise<AiModelInfo[]>;
}
