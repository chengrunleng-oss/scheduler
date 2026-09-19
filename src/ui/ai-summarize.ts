// 「AI 整理成日报」UI 控制器（TEST-V10-003）。
// 流程：确保已选通道 → 构建提示包 →（云端默认）确认发送内容 → 流式生成 →
// 思考链折叠展示 → 默认复制到剪贴板，写入工作记录需用户显式点击。
import { runSummarize } from "../ai/actions/summarize-day.js";
import { isAiConfigured, type AiConfig } from "../ai/config-store.js";
import { buildSummarizePrompt, type SummarizeSourceRecord } from "../ai/context.js";
import { createDeepSeekProvider } from "../ai/deepseek-provider.js";
import { describeAiError } from "../ai/error-text.js";
import type { AiProvider } from "../ai/provider.js";
import type { AiSendLog } from "../ai/send-log.js";
import type { Task } from "../types.js";
import type { AiSettingsController } from "./ai-settings.js";
import type { Dialogs } from "./dialogs.js";
import { renderPlainMarkdown } from "./markdown-render.js";
import type { Elements } from "./selectors.js";

export interface AiSummarizeRequest {
  task: Task;
  workDate: string;
  records: SummarizeSourceRecord[];
  /** 由工作区控制器提供：把结果写入当前工作记录（replace/append）。 */
  apply(markdown: string, mode: "append" | "replace"): Promise<void>;
}

export interface AiSummarizeDeps {
  els: Elements;
  settings: AiSettingsController;
  sendLog: AiSendLog;
  dialogs: Pick<Dialogs, "confirmAiSend" | "toast">;
  /** 便于测试注入；默认按当前配置创建 DeepSeek provider。 */
  createProvider?(config: AiConfig, apiKey: string): AiProvider;
}

export interface AiSummarizeController {
  open(request: AiSummarizeRequest): Promise<void>;
}

export function createAiSummarizeController(deps: AiSummarizeDeps): AiSummarizeController {
  const { els } = deps;
  const createProvider =
    deps.createProvider ??
    ((config: AiConfig, apiKey: string) => createDeepSeekProvider({ baseUrl: config.baseUrl, apiKey, model: config.model }));

  let active: AbortController | null = null;
  let current: AiSummarizeRequest | null = null;
  let result = "";

  function setStatus(message: string, kind: "info" | "ok" | "error" = "info"): void {
    els.aiResultStatus.textContent = message;
    els.aiResultStatus.dataset.kind = kind;
  }

  function closeResult(): void {
    active?.abort();
    active = null;
    current = null;
    if (els.aiResultDialog.open) els.aiResultDialog.close();
  }

  async function open(request: AiSummarizeRequest): Promise<void> {
    if (active) {
      deps.dialogs.toast("已有一次 AI 整理正在进行。");
      return;
    }

    const config = await deps.settings.ensureChannel();
    if (!config || config.channel === null) return;
    const apiKey = deps.settings.current()?.apiKey ?? "";
    if (!isAiConfigured(config, apiKey)) {
      deps.dialogs.toast("请先在侧栏「AI 助手」补齐端点与 API key。");
      return;
    }

    const prompt = buildSummarizePrompt({
      taskTitle: request.task.title,
      taskNotes: request.task.notes,
      focusDate: request.workDate,
      records: request.records,
    });

    if (config.channel === "cloud" && config.confirmBeforeSend) {
      const confirmed = await deps.dialogs.confirmAiSend({ preview: prompt.preview, characters: prompt.characters, baseUrl: config.baseUrl });
      if (!confirmed) return;
    }

    current = request;
    result = "";
    let reasoning = "";
    els.aiResultTitle.textContent = `整理「${request.task.title}」${request.workDate}`;
    els.aiResultContent.textContent = "";
    els.aiReasoning.textContent = "";
    els.aiReasoningWrap.hidden = true;
    els.aiReasoningWrap.open = false;
    els.aiWriteMode.value = "append";
    els.aiWriteResult.disabled = true;
    els.aiCopyResult.disabled = true;
    els.aiStop.hidden = false;
    setStatus("正在生成…");
    els.aiResultDialog.showModal();

    const controller = new AbortController();
    active = controller;

    // 审计记录在发起请求时写入（不等待结果），且只含元数据。
    void deps.sendLog
      .append({
        channel: config.channel,
        model: config.model,
        baseUrl: config.baseUrl,
        characters: prompt.characters,
        taskId: request.task.id,
        workDate: request.workDate,
      })
      .then(() => deps.settings.refreshSendLog())
      .catch(() => undefined);

    try {
      await runSummarize({
        provider: createProvider(config, apiKey),
        messages: prompt.messages,
        ...(config.model ? { model: config.model } : {}),
        signal: controller.signal,
        onDelta: (delta) => {
          if (delta.reasoning) {
            reasoning += delta.reasoning;
            els.aiReasoningWrap.hidden = false;
            els.aiReasoning.textContent = reasoning;
          }
          if (delta.content) {
            result += delta.content;
            // 流式期间用纯文本渲染，结束后再编译 Markdown，避免每个分片都跑一遍解析。
            els.aiResultContent.textContent = result;
          }
        },
      });
      els.aiResultContent.innerHTML = renderPlainMarkdown(result);
      setStatus(prompt.omittedRecords > 0 ? `生成完成（有 ${prompt.omittedRecords} 条较早记录未发送）。` : "生成完成。", "ok");
    } catch (error) {
      setStatus(describeAiError(error), "error");
      if (result.trim() !== "") els.aiResultContent.innerHTML = renderPlainMarkdown(result);
    } finally {
      active = null;
      els.aiStop.hidden = true;
      const usable = result.trim() !== "";
      els.aiWriteResult.disabled = !usable;
      els.aiCopyResult.disabled = !usable;
    }
  }

  async function copyResult(): Promise<void> {
    if (result.trim() === "") return;
    try {
      await navigator.clipboard.writeText(result);
      deps.dialogs.toast("AI 结果已复制到剪贴板。");
    } catch {
      deps.dialogs.toast("复制失败：请手动选中结果文本。");
    }
  }

  async function writeResult(): Promise<void> {
    if (!current || result.trim() === "") return;
    const mode = els.aiWriteMode.value === "replace" ? "replace" : "append";
    const target = current;
    try {
      await target.apply(result, mode);
      deps.dialogs.toast(mode === "replace" ? "已替换当前工作记录。" : "已追加到当前工作记录。");
      closeResult();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "写入工作记录失败。", "error");
    }
  }

  els.aiStop.addEventListener("click", () => {
    active?.abort();
    setStatus("正在停止…");
  });
  els.aiCopyResult.addEventListener("click", () => {
    void copyResult();
  });
  els.aiWriteResult.addEventListener("click", () => {
    void writeResult();
  });
  els.aiResultClose.addEventListener("click", closeResult);
  els.aiResultDialog.addEventListener("close", () => {
    active?.abort();
    active = null;
    current = null;
  });

  return { open };
}
