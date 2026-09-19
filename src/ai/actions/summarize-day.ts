// 「AI 整理成日报」运行器（TEST-V10-003）：流式产出，正文与思考链分开累计。
import type { AiMessage, AiProvider, AiReasoningEffort, AiStreamDelta } from "../provider.js";

export interface SummarizeRunRequest {
  provider: AiProvider;
  messages: AiMessage[];
  model?: string;
  reasoningEffort?: AiReasoningEffort;
  signal?: AbortSignal;
  onDelta?(delta: AiStreamDelta): void;
}

export interface SummarizeRunResult {
  content: string;
  reasoning: string;
}

export async function runSummarize(request: SummarizeRunRequest): Promise<SummarizeRunResult> {
  let content = "";
  let reasoning = "";

  for await (const delta of request.provider.chat({
    messages: request.messages,
    ...(request.model ? { model: request.model } : {}),
    ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  })) {
    if (delta.reasoning) reasoning += delta.reasoning;
    if (delta.content) content += delta.content;
    request.onDelta?.(delta);
  }

  return { content: content.trim(), reasoning: reasoning.trim() };
}
