// AI 项目会话面板控制器（TEST-V10-032/033）。
// 流程：打开「AI」标签 → 列出本任务的会话 → 选中或新建 → 发送 →（可选）确认发送内容 →
// 装配项目资料（标题/说明/长期描述 + 附件清单 + 全部进度记录）→ 流式生成
// → 模型若请求读取资料，则执行只读工具并把结果回灌，最多 AI_TOOL_MAX_ROUNDS 轮 →
// 用户与助手消息都落盘到
//   <工作区根>/.task-workbench-ai/tasks/<safeId(taskId)>/conversations/<id>.jsonl
//
// 存储只走 WorkspaceBackend 的可选 AI 能力（浏览器存储不参与，见存储纯度门禁）；
// 附件原文件不出本机：只有模型显式调用工具时，才把文本类附件的正文抽取出来作为一轮消息发送。
import { runSummarize } from "../ai/actions/summarize-day.js";
import { isAiConfigured, type AiConfig } from "../ai/config-store.js";
import { createDeepSeekProvider } from "../ai/deepseek-provider.js";
import { describeAiError } from "../ai/error-text.js";
import { buildAiProjectContext, type AiProjectSnapshot } from "../ai/project-context.js";
import {
  appendAiMessage,
  createAiConversation,
  normalizeAiMessageContent,
  type AiConversation,
  type AiConversationMeta,
  type AiStoredMessageKind,
  type AiStoredToolInvocation,
} from "../ai/project-store.js";
import type { AiMessage, AiProvider } from "../ai/provider.js";
import type { AiSendLog } from "../ai/send-log.js";
import { formatAiToolResultMessage, parseAiToolCalls } from "../ai/tool-protocol.js";
import { AI_TOOL_MAX_ROUNDS, AI_TOOL_TOTAL_CHARACTERS, createAiToolRegistry, executeAiToolCalls, type AiToolRegistry } from "../ai/tools.js";
import type { WorkspaceBackend } from "../workspace-backend.js";
import type { AiSettingsController } from "./ai-settings.js";
import type { Dialogs } from "./dialogs.js";
import { renderPlainMarkdown } from "./markdown-render.js";
import type { Elements } from "./selectors.js";

/** 送入模型的历史消息上限（更早的轮次留在文件里、不参与本次请求）。 */
const AI_CHAT_HISTORY_LIMIT = 20;

export interface AiChatDeps {
  els: Elements;
  settings: AiSettingsController;
  sendLog: AiSendLog;
  backend: WorkspaceBackend;
  dialogs: Pick<Dialogs, "confirm" | "confirmAiSend" | "toast">;
  /** 载入当前项目的资料快照（任务 + 附件清单 + 全部进度记录）；读不到返回 null。 */
  loadProject(taskId: string): Promise<AiProjectSnapshot | null>;
  /** 便于测试注入；默认使用内置只读工具注册表。 */
  registry?: AiToolRegistry;
  /** 便于测试注入；默认按当前配置创建 DeepSeek provider。 */
  createProvider?(config: AiConfig, apiKey: string): AiProvider;
}

export interface AiChatController {
  /** 打开（或切回）某个任务的 AI 会话面板；taskId 为 null 时清空。 */
  mount(taskId: string | null): Promise<void>;
  /** 离开面板：中止在途请求，状态保留给下次 mount。 */
  close(): void;
}

export function createAiChatController(deps: AiChatDeps): AiChatController {
  const { els } = deps;
  const registry = deps.registry ?? createAiToolRegistry();
  const createProvider =
    deps.createProvider ??
    ((config: AiConfig, apiKey: string) => createDeepSeekProvider({ baseUrl: config.baseUrl, apiKey, model: config.model }));

  let taskId: string | null = null;
  let conversation: AiConversation | null = null;
  let active: AbortController | null = null;
  let sending = false;
  let transient: HTMLElement | null = null;
  let directSend = false;

  /** 只有实现了 AI 会话能力的后端（本地目录）才可用；其余降级为提示。 */
  function aiStorage(): WorkspaceBackend | null {
    const ready =
      typeof deps.backend.listAiConversations === "function" &&
      typeof deps.backend.loadAiConversation === "function" &&
      typeof deps.backend.saveAiConversation === "function" &&
      typeof deps.backend.deleteAiConversation === "function";
    return ready && deps.backend.available ? deps.backend : null;
  }

  function setStatus(message: string, kind: "info" | "ok" | "error" = "info"): void {
    els.aiChatStatus.textContent = message;
    els.aiChatStatus.dataset.kind = kind;
  }

  /** 云端直发时给一个常驻标记（可一键恢复逐次确认），避免"静默出数据"。 */
  function syncBadge(): void {
    els.aiChatDirectBadge.hidden = !directSend;
  }

  function syncControls(): void {
    const ready = Boolean(taskId) && Boolean(aiStorage()) && !sending;
    els.aiChatInput.disabled = !ready;
    els.aiChatSend.disabled = !ready;
    els.aiConversationNew.disabled = !ready;
    els.aiConversationDelete.disabled = !ready || !conversation;
    els.aiChatStop.hidden = !sending;
    syncBadge();
  }

  function removeTransient(): void {
    transient?.remove();
    transient = null;
  }

  function messageMeta(message: { role: string; at: number; model: string; kind: AiStoredMessageKind }): string {
    const time = new Date(message.at).toLocaleTimeString("zh-CN", { hour12: false });
    const who = message.role === "user" ? "我" : "AI";
    if (message.kind === "tool-result") return `工具结果 · ${time}`;
    return `${who} · ${time}${message.model ? ` · ${message.model}` : ""}`;
  }

  function appendReasoning(item: HTMLElement, reasoning: string, open = false): void {
    if (reasoning === "") return;
    const details = document.createElement("details");
    details.className = "ai-reasoning";
    details.open = open;
    const summary = document.createElement("summary");
    summary.textContent = "思考过程";
    const pre = document.createElement("pre");
    pre.className = "ai-reasoning-text";
    pre.textContent = reasoning;
    details.append(summary, pre);
    item.append(details);
  }

  /** 工具调用卡片：让人一眼看到 AI 读了什么（透明性优先于好看）。 */
  function renderToolInvocations(item: HTMLElement, invocations: AiStoredToolInvocation[]): void {
    if (invocations.length === 0) return;
    const list = document.createElement("div");
    list.className = "ai-tool-calls";
    for (const invocation of invocations) {
      const card = document.createElement("div");
      card.className = `ai-tool-card${invocation.ok ? "" : " failed"}`;
      card.dataset.tool = invocation.tool;
      card.dataset.ok = invocation.ok ? "true" : "false";
      const title = document.createElement("strong");
      title.textContent = invocation.title;
      const summary = document.createElement("span");
      summary.textContent = `${invocation.ok ? "" : "失败 · "}${invocation.summary} · ${invocation.characters} 字`;
      card.append(title, summary);
      list.append(card);
    }
    item.append(list);
  }

  function renderMessages(): void {
    removeTransient();
    els.aiMessageList.replaceChildren();
    for (const message of conversation?.messages ?? []) {
      if (message.kind === "tool-result") {
        const item = document.createElement("li");
        item.className = "ai-message tool-result";
        item.dataset.messageId = message.id;
        const details = document.createElement("details");
        details.className = "ai-tool-result";
        const summary = document.createElement("summary");
        summary.textContent = `${messageMeta(message)} · ${message.content.length} 字`;
        const pre = document.createElement("pre");
        pre.className = "ai-tool-result-text";
        pre.textContent = message.content;
        details.append(summary, pre);
        item.append(details);
        els.aiMessageList.append(item);
        continue;
      }
      const item = document.createElement("li");
      item.className = `ai-message ${message.role}${message.error ? " error" : ""}${message.kind === "tool-call" ? " tool-call" : ""}`;
      item.dataset.messageId = message.id;
      const meta = document.createElement("p");
      meta.className = "ai-message-meta";
      meta.textContent = messageMeta(message);
      item.append(meta);
      appendReasoning(item, message.reasoning);
      renderToolInvocations(item, message.toolInvocations);
      // 工具调用轮里的正文是模型的分析片段；解析后剩下的部分才展示，避免把 JSON 当答案。
      const parsed = message.kind === "tool-call" ? parseAiToolCalls(message.content) : null;
      const bodyText = parsed ? parsed.prose : message.content;
      if (parsed && bodyText === "" && message.toolInvocations.length > 0) {
        els.aiMessageList.append(item);
        continue;
      }
      const body = document.createElement("div");
      body.className = "ai-message-body";
      if (message.error) body.textContent = message.error;
      else if (message.role === "assistant") {
        body.classList.add("rendered-markdown");
        body.innerHTML = renderPlainMarkdown(bodyText);
      } else body.textContent = bodyText;
      item.append(body);
      els.aiMessageList.append(item);
    }
    els.aiMessageList.scrollTop = els.aiMessageList.scrollHeight;
  }

  function renderConversationOptions(metas: AiConversationMeta[], selectedId: string): void {
    const options = metas.map((meta) => new Option(`${meta.title}（${meta.messageCount} 条）`, meta.id));
    if (!selectedId && conversation) options.unshift(new Option(`${conversation.title}（新会话）`, conversation.id));
    els.aiConversationSelect.replaceChildren(...options);
    els.aiConversationSelect.value = selectedId || conversation?.id || "";
  }

  async function refreshConversations(preferredId?: string): Promise<void> {
    const storage = aiStorage();
    if (!storage || !taskId) return;
    const metas = await storage.listAiConversations!(taskId);
    const selectedId = preferredId ?? conversation?.id ?? metas[0]?.id ?? "";
    if (selectedId) conversation = await storage.loadAiConversation!(taskId, selectedId);
    else conversation = null;
    renderConversationOptions(metas, selectedId);
    renderMessages();
    syncControls();
  }

  async function persist(): Promise<void> {
    const storage = aiStorage();
    if (!storage || !taskId || !conversation) return;
    await storage.saveAiConversation!(taskId, conversation);
  }

  function showTransient(content: string, reasoning: string): void {
    if (!transient) {
      transient = document.createElement("li");
      transient.className = "ai-message assistant streaming";
      transient.setAttribute("aria-live", "polite");
      const meta = document.createElement("p");
      meta.className = "ai-message-meta";
      meta.textContent = "AI · 正在生成…";
      transient.append(meta);
      transient.append(document.createElement("div"));
      els.aiMessageList.append(transient);
    }
    const body = transient.lastElementChild as HTMLElement;
    body.className = "ai-message-body";
    const reasoningBlock = transient.querySelector<HTMLPreElement>(".ai-reasoning-text");
    if (reasoning !== "" && !reasoningBlock) {
      const details = document.createElement("details");
      details.className = "ai-reasoning";
      details.open = true;
      const summary = document.createElement("summary");
      summary.textContent = "思考过程";
      const pre = document.createElement("pre");
      pre.className = "ai-reasoning-text";
      details.append(summary, pre);
      transient.insertBefore(details, body);
      els.aiMessageList.scrollTop = els.aiMessageList.scrollHeight;
    }
    transient.querySelector<HTMLPreElement>(".ai-reasoning-text")?.replaceChildren(document.createTextNode(reasoning));
    if (content !== "") body.textContent = content;
    els.aiMessageList.scrollTop = els.aiMessageList.scrollHeight;
  }

  /** 历史 → provider 消息：工具调用轮本身不回放（结果消息里已经带了内容）。 */
  function historyMessages(): AiMessage[] {
    const messages: AiMessage[] = [];
    for (const message of conversation?.messages ?? []) {
      if (message.error !== "" || message.content === "") continue;
      if (message.kind === "tool-call") continue;
      messages.push({ role: message.role, content: message.content });
    }
    return messages.slice(-AI_CHAT_HISTORY_LIMIT);
  }

  async function confirmIfNeeded(config: AiConfig, messages: AiMessage[]): Promise<boolean> {
    if (config.channel !== "cloud" || !config.confirmBeforeSend) return true;
    const visible = messages
      .filter((message) => message.role !== "system")
      .map((message) => `${message.role === "user" ? "我" : "AI"}：${message.content}`)
      .join("\n\n");
    const characters = messages.reduce((total, message) => total + message.content.length, 0);
    return deps.dialogs.confirmAiSend({ preview: visible, characters, baseUrl: config.baseUrl });
  }

  async function ensureConversation(): Promise<AiConversation> {
    if (!conversation) conversation = createAiConversation(taskId ?? "");
    return conversation;
  }

  async function appendAndPersist(input: Parameters<typeof appendAiMessage>[1]): Promise<void> {
    conversation = appendAiMessage(await ensureConversation(), input);
    try {
      await persist();
      await refreshConversations(conversation.id);
    } catch (error) {
      deps.dialogs.toast(error instanceof Error ? error.message : "会话保存失败。");
    }
  }

  async function send(): Promise<void> {
    if (sending) return;
    const storage = aiStorage();
    if (!taskId || !storage) {
      deps.dialogs.toast("请先选择本地工作区目录，再使用 AI 会话。");
      return;
    }
    const text = normalizeAiMessageContent(els.aiChatInput.value, 8000);
    if (text === "") return;

    const config = await deps.settings.ensureChannel();
    if (!config || config.channel === null) return;
    const apiKey = deps.settings.current()?.apiKey ?? "";
    if (!isAiConfigured(config, apiKey)) {
      deps.dialogs.toast("请先在设置抽屉的「AI 助手」里补齐端点与 API key。");
      return;
    }
    directSend = config.channel === "cloud" && !config.confirmBeforeSend;
    syncBadge();

    setStatus("正在读取项目资料…");
    let snapshot: AiProjectSnapshot | null = null;
    try {
      snapshot = await deps.loadProject(taskId);
    } catch (error) {
      snapshot = null;
      deps.dialogs.toast(error instanceof Error ? error.message : "项目资料读取失败。");
    }
    if (!snapshot) {
      setStatus("项目资料读取失败，请确认工作区目录仍然可用。", "error");
      return;
    }
    const projectContext = buildAiProjectContext({ snapshot, registry });

    const pending: AiMessage[] = [
      { role: "system", content: projectContext.system },
      { role: "user", content: projectContext.contextMessage },
      ...historyMessages(),
      { role: "user", content: text },
    ];

    if (!(await confirmIfNeeded(config, pending))) return;

    await appendAndPersist({ role: "user", content: text });
    els.aiChatInput.value = "";
    sending = true;
    syncControls();

    const controller = new AbortController();
    active = controller;
    let usedToolCharacters = 0;
    let round = 0;
    let finished = false;

    try {
      // 最多 AI_TOOL_MAX_ROUNDS 轮工具读取，之后再多给一次「只作答」的机会：
      // 否则模型恰好在最后一轮还在请求工具时，用户会拿不到任何回答。
      for (round = 1; round <= AI_TOOL_MAX_ROUNDS + 1; round += 1) {
        const toolRound = round <= AI_TOOL_MAX_ROUNDS;
        setStatus(round === 1 ? "正在生成…" : toolRound ? `正在生成（第 ${round} 轮）…` : "正在整理回答…");
        // 第 1 轮在上面确认过；工具轮要各自确认——附件正文正是在这些轮里才被发送出去的。
        if (round > 1 && !(await confirmIfNeeded(config, pending))) {
          setStatus("已取消：本轮读取到的资料没有发送。", "info");
          finished = true;
          break;
        }
        const characters = pending.reduce((total, message) => total + message.content.length, 0);
        void deps.sendLog
          .append({ channel: config.channel, model: config.model, baseUrl: config.baseUrl, characters, taskId, workDate: new Date().toISOString().slice(0, 10) })
          .then(() => deps.settings.refreshSendLog())
          .catch(() => undefined);

        let content = "";
        let reasoning = "";
        let failure = "";
        try {
          const result = await runSummarize({
            provider: createProvider(config, apiKey),
            messages: pending,
            ...(config.model ? { model: config.model } : {}),
            signal: controller.signal,
            onDelta: (delta) => {
              if (delta.reasoning) reasoning += delta.reasoning;
              if (delta.content) content += delta.content;
              showTransient(content, reasoning);
            },
          });
          content = result.content;
          reasoning = result.reasoning;
        } catch (error) {
          if (controller.signal.aborted) setStatus("已停止。", "info");
          else {
            failure = describeAiError(error);
            deps.dialogs.toast(failure);
            setStatus(failure, "error");
          }
        } finally {
          removeTransient();
        }

        if (failure !== "" || controller.signal.aborted) {
          await appendAndPersist({ role: "assistant", content, reasoning, error: failure, channel: config.channel, model: config.model });
          finished = true;
          break;
        }

        const parsed = toolRound ? parseAiToolCalls(content) : { calls: [], prose: content, errors: [] };
        if (parsed.calls.length === 0) {
          await appendAndPersist({ role: "assistant", content, reasoning, channel: config.channel, model: config.model });
          setStatus("已完成。", "ok");
          finished = true;
          break;
        }

        // 工具轮：先把模型的请求与执行结果都落盘（刷新后仍能看到 AI 读了什么）。
        const batch = await executeAiToolCalls({
          calls: parsed.calls,
          registry,
          context: { taskId, backend: deps.backend, projectDescription: snapshot.descriptionMarkdown },
          usedCharacters: usedToolCharacters,
          totalCharacters: AI_TOOL_TOTAL_CHARACTERS,
        });
        usedToolCharacters += batch.characters;
        await appendAndPersist({
          role: "assistant",
          content,
          reasoning,
          channel: config.channel,
          model: config.model,
          kind: "tool-call",
          toolInvocations: batch.invocations,
        });
        setStatus(`已读取 ${batch.invocations.filter((item) => item.ok).length} 项资料，正在整理…`);
        const remaining = AI_TOOL_MAX_ROUNDS - round;
        const resultMessage = formatAiToolResultMessage({
          round,
          content: batch.content,
          errors: parsed.errors,
          remainingRounds: remaining,
        });
        await appendAndPersist({ role: "user", content: resultMessage, kind: "tool-result" });
        pending.push({ role: "assistant", content }, { role: "user", content: resultMessage });
      }
      if (!finished) setStatus(`已达到 ${AI_TOOL_MAX_ROUNDS} 轮工具读取上限；可以继续追问，或缩小问题范围。`, "info");    } finally {
      active = null;
      sending = false;
      removeTransient();
      syncControls();
    }
  }

  async function mount(nextTaskId: string | null): Promise<void> {
    close();
    taskId = nextTaskId;
    conversation = null;
    els.aiMessageList.replaceChildren();
    els.aiConversationSelect.replaceChildren();
    if (!nextTaskId) {
      setStatus("请选择一个任务。");
      syncControls();
      return;
    }
    if (!aiStorage()) {
      setStatus("AI 会话需要本地工作区目录（与任务、附件同一份数据）。");
      syncControls();
      return;
    }
    try {
      const loaded = await deps.settings.load();
      directSend = loaded.channel === "cloud" && !loaded.confirmBeforeSend;
    } catch {
      directSend = false;
    }
    try {
      await refreshConversations();
      setStatus(conversation ? "已载入最近会话。" : "开始新的对话。", "info");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "会话读取失败。", "error");
    }
    syncControls();
  }

  function close(): void {
    active?.abort();
    active = null;
    sending = false;
    removeTransient();
  }

  els.aiChatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void send();
  });
  els.aiChatInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void send();
  });
  els.aiChatStop.addEventListener("click", () => {
    active?.abort();
  });
  els.aiChatDirectBadge.addEventListener("click", () => {
    void (async () => {
      await deps.settings.setConfirmBeforeSend(true);
      directSend = false;
      syncBadge();
      setStatus("已恢复「云端发送前确认」。", "ok");
    })();
  });
  els.aiConversationNew.addEventListener("click", () => {
    if (!taskId) return;
    conversation = createAiConversation(taskId);
    renderConversationOptions([], "");
    renderMessages();
    setStatus("已新建会话，发送第一条消息后保存。");
    syncControls();
    els.aiChatInput.focus();
  });
  els.aiConversationDelete.addEventListener("click", async () => {
    const storage = aiStorage();
    if (!storage || !taskId || !conversation) return;
    const target = conversation;
    if (!(await deps.dialogs.confirm("删除会话", `确认删除会话「${target.title}」吗？该操作只影响 AI 会话文件，不动任务、工作记录与附件。`))) return;
    try {
      await storage.deleteAiConversation!(taskId, target.id);
      conversation = null;
      await refreshConversations();
      setStatus("会话已删除。", "ok");
    } catch (error) {
      deps.dialogs.toast(error instanceof Error ? error.message : "会话删除失败。");
    }
  });
  els.aiConversationSelect.addEventListener("change", () => {
    void (async () => {
      const storage = aiStorage();
      if (!storage || !taskId) return;
      const id = els.aiConversationSelect.value;
      conversation = id ? await storage.loadAiConversation!(taskId, id) : null;
      renderMessages();
      syncControls();
    })();
  });

  syncControls();
  return { mount, close };
}
