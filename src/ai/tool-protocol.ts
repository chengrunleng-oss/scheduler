// 提示词工具协议（TEST-V10-033）。
//
// 默认模型 deepseek-reasoner 不支持 function calling（deepseek-chat 才支持），
// 所以「AI 按需读取附件」不能依赖 tools 字段。这里用一份与工具注册表同源的文本协议：
//   1. 系统提示词里给出工具目录（名称 / 说明 / 参数）；
//   2. 模型需要资料时只输出一个围栏代码块：
//
//      ```tool-call
//      {"tool":"read_attachment","arguments":{"attachmentId":"abc","maxChars":4000}}
//      ```
//
//   3. 应用解析、执行、把结果作为下一条消息回灌，模型继续作答。
//
// 解析刻意做得宽容（别名围栏、缺闭合围栏、{calls:[]}/{reads:[]}/数组形式、数字写成字符串），
// 因为这些都是真实模型会输出的形状；但一旦形状实在读不懂，就把它当普通正文，不静默丢内容。
import type { AiToolRegistry } from "./tools.js";

/** 一次回答里最多执行的工具调用数（防止模型一口气要读几十个附件）。 */
export const AI_TOOL_CALLS_PER_ROUND = 4;
/** 围栏信息串的别名。 */
export const AI_TOOL_FENCE_ALIASES = ["tool-call", "tool_call", "toolcall", "read-request", "tool"] as const;

/** 工具目录文本（注入系统提示词）。 */
export function renderAiToolCatalog(registry: AiToolRegistry): string {
  const lines = registry.list().map((definition) => {
    const parameters = Object.entries(definition.parameters).map(([name, schema]) => {
      const required = schema.required ? "必填" : "可选";
      const kind = schema.type === "number" ? "数字" : schema.type === "boolean" ? "布尔" : "字符串";
      return `    - ${name}（${kind}，${required}）：${schema.description}`;
    });
    return [`  ${definition.name}：${definition.description}`, ...parameters].join("\n");
  });
  return lines.join("\n");
}

/** 协议说明（注入系统提示词）。 */
export function renderAiToolProtocol(registry: AiToolRegistry): string {
  return [
    "你可以调用下列只读工具获取项目资料（附件原文件不会离开本机，只有你明确读取的文本会被抽取出来）：",
    renderAiToolCatalog(registry),
    "",
    "当已有信息不足时，只输出一个围栏代码块，不要输出其它内容：",
    "```tool-call",
    '{"tool":"read_attachment","arguments":{"attachmentId":"附件 id","maxChars":4000}}',
    "```",
    `规则：一次最多 ${AI_TOOL_CALLS_PER_ROUND} 个调用；工具名与参数必须取自上面的目录；`,
    "二进制附件（图片/视频/PDF/Office）读不到正文，不要反复尝试；",
    "拿到结果后，直接用 Markdown 给出最终回答，并在引用处标注来源，例如 [记录 2026-09-18]、[附件 设计稿.md]。",
  ].join("\n");
}

export interface AiParsedToolCall {
  tool: string;
  arguments: Record<string, unknown>;
}

export interface AiToolCallParseResult {
  calls: AiParsedToolCall[];
  /** 去掉工具块之后剩下的正文（模型可能先写一段分析再请求读取）。 */
  prose: string;
  /** 解析失败的原因（回灌给模型，便于它自我纠正）。 */
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toNumberOrUndefined(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

/** 把一条 JSON 条目归一化成工具调用；支持 {tool,arguments} 与 read-request 的 {attachmentId} 简写。 */
function normalizeToolEntry(entry: unknown): AiParsedToolCall | null {
  if (!isRecord(entry)) return null;
  const named = typeof entry.tool === "string" ? entry.tool : typeof entry.name === "string" ? entry.name : "";
  if (named) {
    const rawArguments = entry.arguments ?? entry.args;
    if (isRecord(rawArguments)) return { tool: named, arguments: rawArguments };
    // 参数直接平铺在同一层（{"tool":"read_worklog","workDate":"2026-09-18"}）。
    const inline: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(entry)) {
      if (key === "tool" || key === "name" || key === "arguments" || key === "args" || key === "reason") continue;
      inline[key] = value;
    }
    return { tool: named, arguments: inline };
  }
  // read-request 简写：{"attachmentId":"...","maxChars":4000,"reason":"..."}
  const attachmentId = typeof entry.attachmentId === "string" ? entry.attachmentId : "";
  if (attachmentId) {
    const maxChars = toNumberOrUndefined(entry.maxChars);
    return { tool: "read_attachment", arguments: maxChars === undefined ? { attachmentId } : { attachmentId, maxChars } };
  }
  return null;
}

function collectCalls(payload: unknown, calls: AiParsedToolCall[], errors: string[]): void {
  if (Array.isArray(payload)) {
    for (const entry of payload) {
      const call = normalizeToolEntry(entry);
      if (call) calls.push(call);
      else errors.push(`无法识别的调用条目：${JSON.stringify(entry)?.slice(0, 120) ?? ""}`);
    }
    return;
  }
  if (!isRecord(payload)) {
    errors.push("工具块的 JSON 必须是对象或数组。");
    return;
  }
  const list = payload.calls ?? payload.reads ?? payload.tools;
  if (Array.isArray(list)) {
    collectCalls(list, calls, errors);
    return;
  }
  const single = normalizeToolEntry(payload);
  if (single) calls.push(single);
  else errors.push("工具块里缺少 tool 名称（或 attachmentId）。");
}

function parseBlockBody(body: string, calls: AiParsedToolCall[], errors: string[]): void {
  const trimmed = body.trim();
  if (trimmed === "") {
    errors.push("工具块是空的。");
    return;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    // 模型常在 JSON 外面裹一层说明文字，退一步取第一个 { 到最后一个 }。
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) {
      errors.push(`工具块不是合法 JSON：${trimmed.slice(0, 120)}`);
      return;
    }
    try {
      payload = JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      errors.push(`工具块不是合法 JSON：${trimmed.slice(0, 120)}`);
      return;
    }
  }
  collectCalls(payload, calls, errors);
}

/**
 * 从模型输出里解析工具调用。
 * 围栏内的内容不进正文；缺闭合围栏时按「到文末」处理（宁可读多了，也不要把请求当答案显示）。
 */
export function parseAiToolCalls(text: string, maxCalls = AI_TOOL_CALLS_PER_ROUND): AiToolCallParseResult {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const proseLines: string[] = [];
  const rawCalls: AiParsedToolCall[] = [];
  const errors: string[] = [];
  let fenceBody: string[] | null = null;

  for (const line of lines) {
    const fenceMatch = /^\s*```+\s*([A-Za-z_-]*)\s*$/.exec(line);
    if (fenceBody === null) {
      if (fenceMatch && (AI_TOOL_FENCE_ALIASES as readonly string[]).includes(fenceMatch[1]!.toLowerCase())) {
        fenceBody = [];
        continue;
      }
      proseLines.push(line);
      continue;
    }
    if (fenceMatch) {
      parseBlockBody(fenceBody.join("\n"), rawCalls, errors);
      fenceBody = null;
      continue;
    }
    fenceBody.push(line);
  }
  if (fenceBody) parseBlockBody(fenceBody.join("\n"), rawCalls, errors);

  const kept = rawCalls.slice(0, Math.max(1, maxCalls));
  if (rawCalls.length > kept.length) errors.push(`一次最多调用 ${maxCalls} 个工具，已忽略其余 ${rawCalls.length - kept.length} 个。`);

  return { calls: kept, prose: proseLines.join("\n").trim(), errors };
}

/** 回灌给模型的工具结果消息。 */
export function formatAiToolResultMessage(input: {
  round: number;
  content: string;
  errors?: string[];
  remainingRounds: number;
}): string {
  const parts = [`（工具结果 · 第 ${input.round} 轮）`];
  if (input.errors && input.errors.length > 0) parts.push(`解析提示：${input.errors.join(" ")}`);
  parts.push(input.content.trim() === "" ? "（本轮没有可用结果。）" : input.content);
  parts.push(
    input.remainingRounds > 0
      ? `如仍需资料，可再输出一个 tool-call 代码块（还可调用 ${input.remainingRounds} 轮）；否则直接给最终回答，并标注来源。`
      : "工具调用轮数已用完，请基于以上内容直接给出最终回答，并标注来源。",
  );
  return parts.join("\n\n");
}

/** 界面上的工具调用卡片标题。 */
export function describeAiToolInvocation(invocation: { title: string; ok: boolean; summary: string; characters: number }): string {
  return `${invocation.title}${invocation.ok ? "" : "（失败）"} · ${invocation.summary} · ${invocation.characters} 字`;
}
