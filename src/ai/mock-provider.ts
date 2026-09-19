// 进程内模拟提供方（TEST-V10-004）：单测与 e2e 专用，永不联网。
import { AiProviderError, type AiChatRequest, type AiModelInfo, type AiProvider, type AiStreamDelta } from "./provider.js";

export interface MockProviderOptions {
  id?: string;
  label?: string;
  defaultModel?: string;
  /** 依次产出的增量；默认一段正文。 */
  deltas?: AiStreamDelta[];
  models?: string[];
  /** 第 N 次 chat 调用抛错，用于失败路径与「零请求」断言。 */
  failOnCall?: { call: number; code: AiProviderError["code"]; message?: string };
}

export interface MockProvider extends AiProvider {
  /** 已发生的调用，供测试断言（例如确认取消时不发请求）。 */
  readonly calls: AiChatRequest[];
}

export function createMockProvider(options: MockProviderOptions = {}): MockProvider {
  const defaultModel = options.defaultModel ?? "mock-model";
  const deltas = options.deltas ?? [{ content: "（模拟输出）" }];
  const calls: AiChatRequest[] = [];
  let count = 0;

  return {
    id: options.id ?? "mock",
    label: options.label ?? "模拟提供方",
    defaultModel,
    calls,

    async *chat(request: AiChatRequest): AsyncIterable<AiStreamDelta> {
      calls.push(request);
      count += 1;
      const fail = options.failOnCall;
      if (fail && fail.call === count) {
        throw new AiProviderError(fail.code, fail.message ?? "模拟失败");
      }
      for (const delta of deltas) {
        if (request.signal?.aborted) throw new AiProviderError("aborted", "已取消本次 AI 请求。");
        yield delta;
      }
    },

    async listModels(_signal?: AbortSignal): Promise<AiModelInfo[]> {
      const ids = options.models ?? [defaultModel];
      return ids.map((id) => ({ id }));
    },
  };
}
