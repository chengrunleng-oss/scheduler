// AI 项目空间的数据形状与纯函数（TEST-V10-032）。
// 位置与不变量见 docs/ai-project-assistant-plan-2026-09.md §3：
//   <工作区根>/.task-workbench-ai/tasks/<safeId(taskId)>/conversations/<conversationId>.jsonl
//
// 本模块只做「纯数据 / 命名 / 序列化」；真正的文件读写由 LocalDirectoryBackend 负责，
// 因为只有后端能接触目录句柄（tests/ui.test.mjs 有门禁：workspace.ts / events.ts / backup.ts
// 内不得出现 indexedDB 或 FileSystemDirectoryHandle 细节）。
//
// 存储位置的两条硬理由（方案 §2）：
//   1. 不能放 tasks/<id>/：importSnapshot → cleanupWorkspaceContent 会整树删除 tasks/、trash/、workspace.json，
//      而自动恢复点只含附件字节 → 放在任务目录里的 AI 数据会被无声抹掉且不可恢复。
//   2. 未登记内容天然不进快照 / ZIP / 合并 diff（附件是 task.json 登记制），
//      因此「AI 会话不进备份」不需要改 schemaVersion / backup / merge。

/** 工作区根目录下的 AI 数据目录（与 .task-workbench-import/ 同级，不在清理范围内）。 */
export const AI_DIRECTORY = ".task-workbench-ai";
export const AI_TASKS_DIRECTORY = "tasks";
export const AI_CONVERSATIONS_DIRECTORY = "conversations";
export const AI_CONVERSATION_FILE_EXTENSION = ".jsonl";
/** 会话标题上限（取首条用户消息首行）。 */
export const AI_CONVERSATION_TITLE_LIMIT = 60;
/** 单条消息的字符上限，避免粘贴超大文本把会话文件撑爆。 */
export const AI_MESSAGE_CHARACTER_LIMIT = 20_000;

export type AiStoredRole = "user" | "assistant";

/**
 * 消息种类（TEST-V10-033）：
 *  - text：普通对话；
 *  - tool-call：模型请求读取资料的那一轮（内容仍是原文，界面渲染成工具卡片）；
 *  - tool-result：回灌给模型的工具结果（存下来，刷新后模型仍能看到读过的内容）。
 */
export type AiStoredMessageKind = "text" | "tool-call" | "tool-result";

/** 工具调用的审计记录：只留元数据（工具名/成败/一行摘要/字符数），不存正文。 */
export interface AiStoredToolInvocation {
  id: string;
  tool: string;
  title: string;
  ok: boolean;
  summary: string;
  characters: number;
}

/** 落盘的一条消息。思考链单独存，绝不混进 content（与 provider 的 content/reasoning 分离一致）。 */
export interface AiStoredMessage {
  id: string;
  role: AiStoredRole;
  content: string;
  reasoning: string;
  at: number;
  /** 生成该消息时的通道与模型（元数据，便于回看）。 */
  channel: string;
  model: string;
  /** 失败时留下可读文案（失败也留痕，便于回看与重试）。 */
  error: string;
  /** 缺省为 text（旧会话文件里没有这个字段）。 */
  kind: AiStoredMessageKind;
  toolInvocations: AiStoredToolInvocation[];
}

export interface AiConversation {
  id: string;
  taskId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: AiStoredMessage[];
}

export interface AiConversationMeta {
  id: string;
  taskId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export interface AiMessageInput {
  role: AiStoredRole;
  content: string;
  reasoning?: string;
  error?: string;
  channel?: string;
  model?: string;
  kind?: AiStoredMessageKind;
  toolInvocations?: AiStoredToolInvocation[];
}

interface ConversationHeaderLine {
  kind: "conversation";
  id: string;
  taskId: string;
  title: string;
  createdAt: number;
}

/**
 * 落盘的行格式。行级判别字段仍是 `kind: "message"`（旧会话文件即如此），
 * 消息自身的种类另存 `messageKind`，避免与行级判别字段撞名。
 */
interface ConversationMessageLine {
  kind: "message";
  messageKind: AiStoredMessageKind;
  id: string;
  role: AiStoredRole;
  content: string;
  reasoning: string;
  at: number;
  channel: string;
  model: string;
  error: string;
  toolInvocations: AiStoredToolInvocation[];
}

/** 任务 id → AI 目录名（与工作区任务目录同一套编码，任务重命名不影响）。 */
export function aiTaskDirectoryName(taskId: string): string {
  if (!taskId) throw new Error("缺少任务标识。");
  return encodeURIComponent(taskId);
}

/** 会话文件名：id 只允许安全字符，避免触碰 Windows 命名规则（assertSafeFileName）。 */
export function aiConversationFileName(conversationId: string): string {
  const safe = conversationId.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "").slice(0, 80);
  if (!safe) throw new Error("会话标识不能为空。");
  return `${safe}${AI_CONVERSATION_FILE_EXTENSION}`;
}

/** 新会话 id：不依赖 crypto（单测可直接注入）。 */
export function createAiConversationId(now = Date.now(), random: () => number = Math.random): string {
  return `conv-${now.toString(36)}-${Math.floor(random() * 0xffffff).toString(36).padStart(5, "0")}`;
}

/** 新消息 id：同上。 */
export function createAiMessageId(now = Date.now(), random: () => number = Math.random): string {
  return `msg-${now.toString(36)}-${Math.floor(random() * 0xffffff).toString(36).padStart(5, "0")}`;
}

/** 消息正文归一化：统一换行、去首尾空白、按上限截断。 */
export function normalizeAiMessageContent(value: string, limit = AI_MESSAGE_CHARACTER_LIMIT): string {
  return value.replace(/\r\n?/g, "\n").trim().slice(0, Math.max(1, limit));
}

/** 会话标题：取首条消息首行，超长截断；空则回落到「新会话」。 */
export function conversationTitleFromContent(content: string, limit = AI_CONVERSATION_TITLE_LIMIT): string {
  const firstLine = content.replace(/\r\n?/g, "\n").split("\n").find((line) => line.trim() !== "") ?? "";
  const trimmed = firstLine.trim();
  if (trimmed === "") return "新会话";
  return trimmed.length > limit ? `${trimmed.slice(0, Math.max(1, limit - 1))}…` : trimmed;
}

export function createAiConversation(taskId: string, input: {
  id?: string;
  title?: string;
  now?: number;
  random?: () => number;
} = {}): AiConversation {
  const now = input.now ?? Date.now();
  return {
    id: input.id ?? createAiConversationId(now, input.random),
    taskId,
    title: input.title?.trim() || "新会话",
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

/** 追加一条消息（返回新对象，便于 store/测试断言不可变）。 */
export function appendAiMessage(conversation: AiConversation, input: AiMessageInput, options: {
  id?: string;
  now?: number;
  random?: () => number;
} = {}): AiConversation {
  const now = options.now ?? Date.now();
  const content = normalizeAiMessageContent(input.content);
  const message: AiStoredMessage = {
    id: options.id ?? createAiMessageId(now, options.random),
    role: input.role,
    content,
    reasoning: input.reasoning ?? "",
    at: now,
    channel: input.channel ?? "",
    model: input.model ?? "",
    error: input.error ?? "",
    kind: input.kind ?? "text",
    toolInvocations: input.toolInvocations?.slice(0, 20) ?? [],
  };
  const needsTitle = conversation.title === "新会话" && input.role === "user" && content !== "";
  return {
    ...conversation,
    title: needsTitle ? conversationTitleFromContent(content) : conversation.title,
    updatedAt: now,
    messages: [...conversation.messages, message],
  };
}

export function toAiConversationMeta(conversation: AiConversation): AiConversationMeta {
  return {
    id: conversation.id,
    taskId: conversation.taskId,
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    messageCount: conversation.messages.length,
  };
}

/** 落盘格式：第一行会话头，之后每行一条消息（追加友好、崩溃最多丢最后一行）。 */
export function serializeAiConversation(conversation: AiConversation): string {
  const header: ConversationHeaderLine = {
    kind: "conversation",
    id: conversation.id,
    taskId: conversation.taskId,
    title: conversation.title,
    createdAt: conversation.createdAt,
  };
  const lines = [JSON.stringify(header)];
  for (const message of conversation.messages) {
    const line: ConversationMessageLine = {
      kind: "message",
      messageKind: message.kind ?? "text",
      id: message.id,
      role: message.role,
      content: message.content,
      reasoning: message.reasoning,
      at: message.at,
      channel: message.channel,
      model: message.model,
      error: message.error,
      toolInvocations: message.toolInvocations ?? [],
    };
    lines.push(JSON.stringify(line));
  }
  return `${lines.join("\n")}\n`;
}

function parseStoredToolInvocations(value: unknown): AiStoredToolInvocation[] {
  if (!Array.isArray(value)) return [];
  const invocations: AiStoredToolInvocation[] = [];
  for (const entry of value.slice(0, 20)) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const tool = typeof record.tool === "string" ? record.tool : "";
    if (tool === "") continue;
    invocations.push({
      id: typeof record.id === "string" && record.id !== "" ? record.id : createAiMessageId(),
      tool,
      title: typeof record.title === "string" && record.title !== "" ? record.title : tool,
      ok: record.ok !== false,
      summary: typeof record.summary === "string" ? record.summary : "",
      characters: typeof record.characters === "number" && Number.isFinite(record.characters) ? record.characters : 0,
    });
  }
  return invocations;
}

/** 容错解析：跳过坏行；缺少合法会话头时返回 null。 */
export function parseAiConversation(text: string, expectedTaskId?: string): AiConversation | null {
  let header: ConversationHeaderLine | null = null;
  const messages: AiStoredMessage[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (!value || typeof value !== "object") continue;
    const record = value as Record<string, unknown>;
    if (record.kind === "conversation" && header === null) {
      const id = typeof record.id === "string" ? record.id : "";
      const taskId = typeof record.taskId === "string" ? record.taskId : "";
      if (!id || !taskId) continue;
      header = {
        kind: "conversation",
        id,
        taskId,
        title: typeof record.title === "string" && record.title.trim() !== "" ? record.title : "新会话",
        createdAt: typeof record.createdAt === "number" ? record.createdAt : Date.now(),
      };
      continue;
    }
    if (record.kind !== "message" || header === null) continue;
    const role = record.role === "assistant" ? "assistant" : record.role === "user" ? "user" : null;
    if (!role) continue;
    const kind: AiStoredMessageKind =
      record.messageKind === "tool-call" || record.messageKind === "tool-result" ? record.messageKind : "text";
    messages.push({
      id: typeof record.id === "string" && record.id !== "" ? record.id : createAiMessageId(),
      role,
      content: typeof record.content === "string" ? normalizeAiMessageContent(record.content) : "",
      reasoning: typeof record.reasoning === "string" ? record.reasoning : "",
      at: typeof record.at === "number" ? record.at : header.createdAt,
      channel: typeof record.channel === "string" ? record.channel : "",
      model: typeof record.model === "string" ? record.model : "",
      error: typeof record.error === "string" ? record.error : "",
      kind,
      toolInvocations: parseStoredToolInvocations(record.toolInvocations),
    });
  }
  if (!header) return null;
  if (expectedTaskId && header.taskId !== expectedTaskId) return null;
  const updatedAt = messages.reduce((latest, message) => Math.max(latest, message.at), header.createdAt);
  return { id: header.id, taskId: header.taskId, title: header.title, createdAt: header.createdAt, updatedAt, messages };
}
