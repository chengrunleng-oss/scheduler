// AI 工具（插件）注册表（TEST-V10-033）。
//
// 借鉴 DSH 的插件/工具思想：工具是一份**声明式定义**（name / 说明 / 参数 schema / 只读标记 / 执行体），
// 统一注册到一个 registry，模型只看到「目录」，需要正文时再按需调用。这样做的三点好处：
//   1. 上下文里只放清单与摘要，附件正文由模型自己决定读多少，长项目不会一次性撑爆提示词；
//   2. 同一份定义既可用于提示词协议（默认模型 deepseek-reasoner 不支持 function calling），
//      也可直接序列化成 OpenAI tools 数组（见 toAiToolFunctionSpecs，留给后续原生通道）；
//   3. 工具是唯一的数据出口：参数校验、归属校验（附件必须属于本项目）、字数预算、只读约束
//      都收敛在 dispatch 一处，UI 只负责把调用记录展示出来。
//
// 硬约束：本期工具全部只读；写入路径只由用户在界面上显式触发（见方案 §6/§7 的写回红线）。
import type { AttachmentMeta, WorkLog } from "../types.js";
import type { WorkspaceBackend } from "../workspace-backend.js";

/** 单次工具调用返回正文的字符上限（也作为模型可请求的上限）。 */
export const AI_TOOL_PER_CALL_CHARACTERS = 6_000;
/** 一次发送内全部工具结果的字符上限。 */
export const AI_TOOL_TOTAL_CHARACTERS = 30_000;
/** 一次发送内最多执行几轮工具调用，防止模型无限自问自答。 */
export const AI_TOOL_MAX_ROUNDS = 3;
/** 附件正文读取的下限，避免模型请求 1 个字符这种无意义调用。 */
export const AI_TOOL_MIN_READ_CHARACTERS = 200;

export interface AiToolParameterSchema {
  type: "string" | "number" | "boolean";
  description: string;
  required?: boolean;
}

export interface AiToolContext {
  taskId: string;
  backend: WorkspaceBackend;
  /** 项目长期描述快照（来自任务索引，随项目上下文一起注入）。 */
  projectDescription?: string;
}

export interface AiToolLimits {
  /** 本次调用允许返回的最大字符数（由预算算出）。 */
  maxCharacters: number;
}

export interface AiToolOutcome {
  ok: boolean;
  /** 回灌给模型的内容（已按预算截断）。 */
  content: string;
  /** 界面与审计用的一行摘要，不含正文。 */
  summary: string;
}

export interface AiToolResult extends AiToolOutcome {
  characters: number;
}

export interface AiToolDefinition {
  /** 模型可见名（snake_case，稳定不改）。 */
  name: string;
  /** 界面中文名。 */
  title: string;
  /** 模型可见说明。 */
  description: string;
  parameters: Record<string, AiToolParameterSchema>;
  /** 只读工具无需确认；P1 不允许注册写工具。 */
  access: "read";
  run(input: Record<string, unknown>, context: AiToolContext, limits: AiToolLimits): Promise<AiToolOutcome>;
}

/** 一次调用的审计记录（落盘时只存这个，不含正文）。 */
export interface AiToolInvocation {
  id: string;
  tool: string;
  title: string;
  arguments: Record<string, unknown>;
  ok: boolean;
  summary: string;
  characters: number;
}

export interface AiToolRegistry {
  list(): AiToolDefinition[];
  get(name: string): AiToolDefinition | null;
  names(): string[];
}

function clampNumber(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(Math.max(Math.trunc(value), minimum), maximum);
}

/** 参数校验：必填、类型、数值范围；未知字段忽略（模型常带额外说明字段，不值得为此失败）。 */
export function validateAiToolArguments(
  definition: AiToolDefinition,
  input: unknown,
): { ok: true; value: Record<string, unknown> } | { ok: false; message: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, message: "arguments 必须是 JSON 对象。" };
  const source = input as Record<string, unknown>;
  const value: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(definition.parameters)) {
    const raw = source[name];
    if (raw === undefined || raw === null || raw === "") {
      if (schema.required) return { ok: false, message: `缺少必填参数 ${name}：${schema.description}` };
      continue;
    }
    if (schema.type === "string") {
      if (typeof raw !== "string") return { ok: false, message: `参数 ${name} 必须是字符串。` };
      value[name] = raw;
      continue;
    }
    if (schema.type === "number") {
      // 模型经常把数字写成字符串（"4000"），这里容忍一次转换。
      const numeric = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
      if (!Number.isFinite(numeric)) return { ok: false, message: `参数 ${name} 必须是数字。` };
      value[name] = numeric;
      continue;
    }
    if (typeof raw !== "boolean") return { ok: false, message: `参数 ${name} 必须是布尔值。` };
    value[name] = raw;
  }
  return { ok: true, value };
}

/** 截断并留下可见的省略说明（省略必须可见，与 omittedRecords 同一原则）。 */
export function truncateAiToolText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n…（已截断：原文 ${text.length} 字，本次只读到前 ${limit} 字；需要更多可再次调用并提高 maxChars。）`;
}

export function formatAttachmentSize(size: number): string {
  if (!Number.isFinite(size) || size < 0) return "未知大小";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatAttachmentDate(meta: AttachmentMeta): string {
  const time = meta.lastModified || meta.createdAt;
  if (!Number.isFinite(time) || time <= 0) return "日期未知";
  return new Date(time).toISOString().slice(0, 10);
}

export const ATTACHMENT_KIND_LABELS: Record<AttachmentMeta["kind"], string> = {
  image: "图片",
  video: "视频",
  pdf: "PDF",
  text: "文本",
  office: "Office 文档",
  binary: "二进制",
};

/** 附件清单的一行（模型与界面共用同一套文本，避免两处口径不一致）。 */
export function describeAttachmentLine(meta: AttachmentMeta): string {
  const folder = meta.folder?.trim() ? meta.folder.trim() : "根目录";
  return `- ${meta.name}（id ${meta.id} · ${ATTACHMENT_KIND_LABELS[meta.kind]} · ${formatAttachmentSize(meta.size)} · ${formatAttachmentDate(meta)} · ${folder}）`;
}

/** 附件清单文本；空清单给出明确文案，避免模型以为"读取失败"。 */
export function describeAttachmentManifest(list: AttachmentMeta[]): string {
  if (list.length === 0) return "（本项目暂无附件。）";
  return list.map(describeAttachmentLine).join("\n");
}

function workLogFirstLine(content: string): string {
  const line = content
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((item) => item.replace(/^[#>\-*\s]+/, "").trim())
    .find((item) => item !== "");
  if (!line) return "（无正文）";
  return line.length > 40 ? `${line.slice(0, 39)}…` : line;
}

export function describeWorkLogLine(record: WorkLog): string {
  const progress = record.progressPercent === null ? "" : ` · 进度 ${record.progressPercent}%`;
  return `- ${record.workDate}${progress} · ${record.contentMarkdown.length} 字 · ${workLogFirstLine(record.contentMarkdown)}`;
}

/** 只读工具：读取本项目附件正文（仅文本类）。 */
const readAttachmentTool: AiToolDefinition = {
  name: "read_attachment",
  title: "读取附件正文",
  description:
    "读取本项目某个文本类附件的正文（Markdown/txt/json/csv/log/html 等）。只传清单里给出的 attachmentId；图片、视频、PDF、Office、二进制无法读取正文，会返回提示。",
  parameters: {
    attachmentId: { type: "string", description: "附件 id，取自附件清单。", required: true },
    maxChars: { type: "number", description: `最多读取多少字符，默认 ${AI_TOOL_PER_CALL_CHARACTERS}。` },
  },
  access: "read",
  async run(input, context, limits) {
    const id = String(input.attachmentId ?? "");
    const list = await context.backend.listAttachments(context.taskId);
    const meta = list.find((item) => item.id === id || item.name === id);
    if (!meta) {
      return {
        ok: false,
        summary: `未找到附件 ${id}`,
        content: `找不到附件「${id}」。请先用 list_attachments 查看本项目可用附件的 id 与名称。`,
      };
    }
    if (meta.kind !== "text") {
      return {
        ok: false,
        summary: `${meta.name} 是${ATTACHMENT_KIND_LABELS[meta.kind]}，无法读取正文`,
        content: `「${meta.name}」是${ATTACHMENT_KIND_LABELS[meta.kind]}类型（${formatAttachmentSize(meta.size)}），只能看到清单信息，不能读取正文。`,
      };
    }
    const blob = await context.backend.readAttachment(meta.id);
    if (!blob) {
      return {
        ok: false,
        summary: `${meta.name} 内容缺失`,
        content: `「${meta.name}」的正文读不到（可能已被删除或移动），请让用户确认附件是否还在。`,
      };
    }
    const text = (await blob.text()).replace(/\r\n?/g, "\n");
    const requested = typeof input.maxChars === "number" ? input.maxChars : limits.maxCharacters;
    const limit = clampNumber(requested, AI_TOOL_MIN_READ_CHARACTERS, Math.max(AI_TOOL_MIN_READ_CHARACTERS, limits.maxCharacters));
    const body = truncateAiToolText(text, limit);
    return {
      ok: true,
      summary: `读取 ${meta.name}（${body.length} 字）`,
      content: `## ${meta.name}（${formatAttachmentSize(meta.size)} · ${formatAttachmentDate(meta)}）\n\n${body}`,
    };
  },
};

/** 只读工具：附件清单（上下文里已默认带有，模型可主动刷新）。 */
const listAttachmentsTool: AiToolDefinition = {
  name: "list_attachments",
  title: "列出附件清单",
  description: "列出本项目的全部附件（名称、id、类型、大小、日期、所在目录）。只给元数据，不含正文。",
  parameters: {},
  access: "read",
  async run(_input, context) {
    const list = await context.backend.listAttachments(context.taskId);
    return { ok: true, summary: `附件 ${list.length} 个`, content: `本项目附件 ${list.length} 个：\n${describeAttachmentManifest(list)}` };
  },
};

/** 只读工具：进度记录目录（默认上下文里已带最近若干条，读取更早的记录用这个）。 */
const listWorkLogsTool: AiToolDefinition = {
  name: "list_worklogs",
  title: "列出进度记录",
  description: "按日期倒序列出本项目的进度记录（日期、进度、字数、首行摘要），用于找到需要细读的日期。",
  parameters: {
    limit: { type: "number", description: "最多列出多少条，默认 30。" },
  },
  access: "read",
  async run(input, context) {
    const records = [...(await context.backend.listWorkLogs(context.taskId))].sort((a, b) => b.workDate.localeCompare(a.workDate));
    const limit = clampNumber(typeof input.limit === "number" ? input.limit : 30, 1, 200);
    const kept = records.slice(0, limit);
    const omitted = records.length - kept.length;
    const body = kept.length === 0 ? "（本项目暂无进度记录。）" : kept.map(describeWorkLogLine).join("\n");
    return {
      ok: true,
      summary: `进度记录 ${records.length} 条`,
      content: `本项目进度记录共 ${records.length} 条，按日期倒序：\n${body}${omitted > 0 ? `\n（另有 ${omitted} 条更早记录未列出，可提高 limit 或直接 read_worklog 指定日期。）` : ""}`,
    };
  },
};

/** 只读工具：读取某一天的完整进度记录（上下文预算不够时可回来细读）。 */
const readWorkLogTool: AiToolDefinition = {
  name: "read_worklog",
  title: "读取某天进度记录",
  description: "读取本项目某一天（YYYY-MM-DD）的完整进度记录正文。",
  parameters: {
    workDate: { type: "string", description: "日期，格式 YYYY-MM-DD。", required: true },
  },
  access: "read",
  async run(input, context, limits) {
    const workDate = String(input.workDate ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
      return { ok: false, summary: "日期格式错误", content: `日期「${workDate}」格式不对，请用 YYYY-MM-DD。` };
    }
    const record = await context.backend.getWorkLog(context.taskId, workDate);
    if (!record || record.contentMarkdown.trim() === "") {
      return { ok: false, summary: `${workDate} 无记录`, content: `${workDate} 没有进度记录，可用 list_worklogs 确认可用日期。` };
    }
    const progress = record.progressPercent === null ? "" : ` · 进度 ${record.progressPercent}%`;
    const body = truncateAiToolText(record.contentMarkdown, limits.maxCharacters);
    return {
      ok: true,
      summary: `读取 ${workDate}（${body.length} 字）`,
      content: `## ${workDate}${progress}\n\n${body}`,
    };
  },
};

/** 只读工具：项目的长期描述（任务说明之外的长文档）。 */
const readProjectDescriptionTool: AiToolDefinition = {
  name: "read_project_description",
  title: "读取项目长期描述",
  description: "读取本项目的长期描述文档（项目背景、约定、长期目标）。不需要参数。",
  parameters: {},
  access: "read",
  async run(_input, context, limits) {
    // 长期描述存在任务目录的 description.md 里；后端没有单独的读取方法，
    // 这里复用任务索引里的快照（由 main.ts 注入的上下文提供），拿不到就明确告知。
    const snapshot = context.projectDescription ?? "";
    if (snapshot.trim() === "") return { ok: true, summary: "项目长期描述为空", content: "（本项目没有长期描述内容。）" };
    const body = truncateAiToolText(snapshot, limits.maxCharacters);
    return { ok: true, summary: `读取长期描述（${body.length} 字）`, content: `## 项目长期描述\n\n${body}` };
  },
};

export const CORE_AI_TOOLS: AiToolDefinition[] = [
  listAttachmentsTool,
  readAttachmentTool,
  listWorkLogsTool,
  readWorkLogTool,
  readProjectDescriptionTool,
];

export function createAiToolRegistry(definitions: AiToolDefinition[] = CORE_AI_TOOLS): AiToolRegistry {
  const byName = new Map<string, AiToolDefinition>();
  for (const definition of definitions) {
    if (definition.access !== "read") throw new Error(`AI 工具 ${definition.name} 必须是只读工具（写回只允许用户手动触发）。`);
    if (byName.has(definition.name)) throw new Error(`AI 工具名重复：${definition.name}`);
    byName.set(definition.name, definition);
  }
  return {
    list: () => [...byName.values()],
    get: (name) => byName.get(name) ?? null,
    names: () => [...byName.keys()],
  };
}

export interface AiToolBatchInput {
  calls: { tool: string; arguments: Record<string, unknown> }[];
  registry: AiToolRegistry;
  context: AiToolContext;
  /** 上一轮已用掉的字符数（多轮预算累计）。 */
  usedCharacters: number;
  totalCharacters?: number;
  perCallCharacters?: number;
}

export interface AiToolBatchResult {
  invocations: AiToolInvocation[];
  /** 回灌给模型的结果文本。 */
  content: string;
  characters: number;
}

/**
 * 执行一批工具调用：参数校验 → 预算裁剪 → 只读执行。
 * 任何失败都以「结果」形式回灌（而不是抛错），这样模型能自我纠正。
 */
export async function executeAiToolCalls(input: AiToolBatchInput): Promise<AiToolBatchResult> {
  const total = input.totalCharacters ?? AI_TOOL_TOTAL_CHARACTERS;
  const perCall = input.perCallCharacters ?? AI_TOOL_PER_CALL_CHARACTERS;
  let remaining = Math.max(0, total - input.usedCharacters);
  const invocations: AiToolInvocation[] = [];
  const blocks: string[] = [];
  let characters = 0;

  for (const [index, call] of input.calls.entries()) {
    const definition = input.registry.get(call.tool);
    const invocationBase = { id: `tool-${index + 1}`, tool: call.tool, arguments: call.arguments };
    if (!definition) {
      const message = `未知工具「${call.tool}」。可用工具：${input.registry.names().join("、")}。`;
      invocations.push({ ...invocationBase, title: call.tool, ok: false, summary: "未知工具", characters: 0 });
      blocks.push(`### ${call.tool} → 失败\n${message}`);
      continue;
    }
    const validated = validateAiToolArguments(definition, call.arguments);
    if (!validated.ok) {
      invocations.push({ ...invocationBase, title: definition.title, ok: false, summary: "参数不合法", characters: 0 });
      blocks.push(`### ${definition.name} → 失败\n${validated.message}`);
      continue;
    }
    if (remaining <= 0) {
      const message = `本轮读取预算（${total} 字）已用尽，无法继续读取。请基于已有信息作答，或让用户缩小问题范围。`;
      invocations.push({ ...invocationBase, title: definition.title, ok: false, summary: "预算已用尽", characters: 0 });
      blocks.push(`### ${definition.name} → 失败\n${message}`);
      continue;
    }
    // 预算按「实际回灌给模型的整段文本」计（含标题行），避免标题行偷偷超出预算。
    const prefix = `### ${definition.name} → `;
    let outcome: AiToolOutcome;
    try {
      outcome = await definition.run(validated.value, input.context, { maxCharacters: Math.max(0, Math.min(perCall, remaining - prefix.length - 40)) });
    } catch (error) {
      outcome = {
        ok: false,
        summary: "执行失败",
        content: `工具执行失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }
    const header = `${prefix}${outcome.ok ? "成功" : "失败"}（${outcome.summary}）\n`;
    const body = truncateAiToolText(outcome.content, Math.max(0, remaining - header.length));
    const block = `${header}${body}`;
    remaining = Math.max(0, remaining - block.length);
    characters += block.length;
    invocations.push({
      ...invocationBase,
      title: definition.title,
      ok: outcome.ok,
      summary: outcome.summary,
      characters: block.length,
    });
    blocks.push(block);
  }

  return { invocations, content: blocks.join("\n\n"), characters };
}

/** 供后续原生 function calling 通道使用的工具序列化（本期走提示词协议，保留同一份定义）。 */
export function toAiToolFunctionSpecs(registry: AiToolRegistry): Record<string, unknown>[] {
  return registry.list().map((definition) => {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [name, schema] of Object.entries(definition.parameters)) {
      properties[name] = { type: schema.type, description: schema.description };
      if (schema.required) required.push(name);
    }
    return {
      type: "function",
      function: {
        name: definition.name,
        description: definition.description,
        parameters: { type: "object", properties, required, additionalProperties: false },
      },
    };
  });
}
