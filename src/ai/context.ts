// 上下文构建（TEST-V10-003）：把任务与工作记录整理成受长度约束的提示包。
// 默认只带当前任务、指定日期的记录；预览文本用于云端发送前的确认。
import type { AiMessage } from "./provider.js";

export interface SummarizeSourceRecord {
  workDate: string;
  contentMarkdown: string;
  progressPercent: number | null;
}

export interface SummarizeContextInput {
  taskTitle: string;
  taskNotes: string;
  /** 生成日报的目标日期（当天记录优先）。 */
  focusDate: string;
  records: SummarizeSourceRecord[];
}

export interface AiPromptPackage {
  messages: AiMessage[];
  /** 实际发送的字符数（用于确认预览与发送记录）。 */
  characters: number;
  /** 需要用户确认时展示的纯文本预览（不含 system 提示词）。 */
  preview: string;
  /** 因长度上限被省略的较早记录数。 */
  omittedRecords: number;
}

export const AI_PROMPT_CHARACTER_LIMIT = 12_000;

const SYSTEM_PROMPT = [
  "你是任务工作台的记录整理助手。",
  "根据用户提供的工作记录，写一份简洁的 Markdown 日报：",
  "1. 只使用给定内容，不编造未出现的事实；",
  "2. 先给一句话结论，再按「完成 / 进行中 / 待办 / 风险」分组，没有内容的分组省略；",
  "3. 保留关键数字、文件名与日期；",
  "4. 不要输出思考过程，不要重复原文，不要用代码块包裹整篇内容。",
].join("\n");

export function buildSummarizePrompt(input: SummarizeContextInput, maxCharacters = AI_PROMPT_CHARACTER_LIMIT): AiPromptPackage {
  const header = [
    `任务：${input.taskTitle.trim() || "未命名任务"}`,
    input.taskNotes.trim() === "" ? "" : `说明：${input.taskNotes.trim()}`,
    `目标日期：${input.focusDate}`,
  ]
    .filter((line) => line !== "")
    .join("\n");

  const records = [...input.records].sort((a, b) => b.workDate.localeCompare(a.workDate));
  // 预留 system 提示词、标题与收尾说明的空间，避免拼出的请求超出上限。
  const budget = Math.max(0, maxCharacters - SYSTEM_PROMPT.length - header.length - 400);
  const kept: string[] = [];
  let used = 0;
  let omittedRecords = 0;

  for (const record of records) {
    const body = record.contentMarkdown.trim();
    if (body === "") continue;
    const progress = record.progressPercent === null ? "" : `（进度 ${record.progressPercent}%）`;
    const block = `## ${record.workDate}${progress}\n${body}`;
    if (used + block.length > budget) {
      omittedRecords += 1;
      continue;
    }
    kept.push(block);
    used += block.length;
  }

  const parts = [header, kept.length > 0 ? kept.join("\n\n") : "（该日期没有工作记录内容）"];
  if (omittedRecords > 0) parts.push(`（另有 ${omittedRecords} 条较早记录因长度限制未包含。）`);
  const userText = parts.join("\n\n");

  return {
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userText },
    ],
    characters: SYSTEM_PROMPT.length + userText.length,
    preview: userText,
    omittedRecords,
  };
}
