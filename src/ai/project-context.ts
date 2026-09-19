// 项目级上下文装配（TEST-V10-033）。
//
// 分层预算（方案 §4）：系统指令 + 工具协议 → 项目头部（标题/说明/长期描述）
// → 附件清单（只给元数据）→ 进度记录（日期倒序全量优先，超预算折叠为按周摘要）→ 附件正文（由工具按需读取）。
//
// 两条不变量：
//   1. **省略必须可见**：被裁掉的记录数、附件数都写进文本，模型与用户都能看到"还有多少没看到"；
//   2. **附件原文件不出本机**：这里只放清单（名称/类型/大小/日期/目录），正文只有模型显式调用工具才抽取。
import type { AttachmentMeta, WorkLog } from "../types.js";
import { describeAttachmentLine, type AiToolRegistry } from "./tools.js";
import { renderAiToolProtocol } from "./tool-protocol.js";

/** 一次发送里「系统指令 + 项目资料」的字符上限（附件正文另算，走工具预算）。 */
export const AI_PROJECT_CONTEXT_CHARACTER_LIMIT = 24_000;
/** 项目长期描述的字符上限（超出部分按可见省略处理）。 */
export const AI_PROJECT_DESCRIPTION_CHARACTER_LIMIT = 4_000;
/** 按周摘要的总字符上限。 */
export const AI_PROJECT_WEEKLY_DIGEST_CHARACTER_LIMIT = 2_000;

export interface AiProjectSnapshot {
  taskId: string;
  title: string;
  notes: string;
  descriptionMarkdown: string;
  attachments: AttachmentMeta[];
  workLogs: WorkLog[];
}

export interface AiProjectContext {
  /** 注入系统消息：指令 + 工具协议（内容稳定，便于提供方侧缓存）。 */
  system: string;
  /** 作为历史之前的一条 user 消息：当前项目资料。 */
  contextMessage: string;
  characters: number;
  omittedRecords: number;
  foldedRecords: number;
  omittedAttachments: number;
}

const BASE_INSTRUCTIONS = [
  "你是任务工作台里当前项目的 AI 助手。",
  "规则：只依据给定资料与用户在对话里提供的内容回答；不确定就明说，不要编造。",
  "引用资料时标注来源（例如 [记录 2026-09-18]、[附件 设计稿.md]），便于用户回查。",
  "输出用 Markdown，保持简洁；不要复述用户原话，不要重复整段资料。",
].join("\n");

/** ISO 周键（用于把超预算的较早记录折叠成按周摘要）。 */
export function isoWeekKey(workDate: string): string {
  const date = new Date(`${workDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return workDate;
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const year = date.getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** 记录首行摘要（按周摘要用）。 */
export function workLogSummaryLine(content: string, limit = 60): string {
  const line =
    content
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((item) => item.replace(/^[#>\-*\s]+/, "").trim())
      .find((item) => item !== "") ?? "";
  if (line === "") return "（无正文）";
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

function truncate(text: string, limit: number, label: string): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n（${label}已截断：原文 ${text.length} 字。）`;
}

/** 把被预算裁掉的记录折叠成按周摘要（每周一条，含条数、字数与逐条首行）。 */
export function foldWorkLogsByWeek(records: WorkLog[], limit = AI_PROJECT_WEEKLY_DIGEST_CHARACTER_LIMIT): { text: string; count: number } {
  const weeks = new Map<string, WorkLog[]>();
  for (const record of records) {
    const key = isoWeekKey(record.workDate);
    const bucket = weeks.get(key);
    if (bucket) bucket.push(record);
    else weeks.set(key, [record]);
  }
  const lines: string[] = [];
  let used = 0;
  let count = 0;
  for (const [week, bucket] of [...weeks.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
    const characters = bucket.reduce((total, record) => total + record.contentMarkdown.length, 0);
    const entries = bucket
      .sort((a, b) => b.workDate.localeCompare(a.workDate))
      .map((record) => `${record.workDate.slice(5)} ${workLogSummaryLine(record.contentMarkdown)}`);
    const line = `- ${week}（${bucket.length} 条 · ${characters} 字）：${entries.join("；")}`;
    if (used + line.length > limit) {
      lines.push(`- 更早的记录（${records.length - count} 条）已省略，可用 read_worklog 按日期读取。`);
      break;
    }
    lines.push(line);
    used += line.length;
    count += bucket.length;
  }
  return { text: lines.join("\n"), count };
}

export interface BuildAiProjectContextInput {
  snapshot: AiProjectSnapshot;
  registry: AiToolRegistry;
  limit?: number;
}

/** 组装系统提示词与项目资料消息。 */
export function buildAiProjectContext(input: BuildAiProjectContextInput): AiProjectContext {
  const limit = Math.max(2_000, input.limit ?? AI_PROJECT_CONTEXT_CHARACTER_LIMIT);
  const { snapshot } = input;
  const system = [BASE_INSTRUCTIONS, "", renderAiToolProtocol(input.registry)].join("\n");

  const headerLines = [
    `# 当前项目`,
    `- 任务：${snapshot.title.trim() || "未命名任务"}`,
    snapshot.notes.trim() === "" ? "" : `- 说明：${snapshot.notes.trim()}`,
  ].filter((line) => line !== "");

  const description = snapshot.descriptionMarkdown.trim();
  const descriptionBlock =
    description === ""
      ? "（本项目没有长期描述。）"
      : truncate(description, AI_PROJECT_DESCRIPTION_CHARACTER_LIMIT, "项目长期描述");

  const attachments = snapshot.attachments;
  const manifestCap = Math.min(6_000, Math.max(600, Math.floor(limit / 4)));
  let manifest = "";
  let omittedAttachments = 0;
  for (const meta of attachments) {
    const line = describeAttachmentLine(meta);
    if (manifest.length + line.length + 1 > manifestCap) {
      omittedAttachments += 1;
      continue;
    }
    manifest = manifest === "" ? line : `${manifest}\n${line}`;
  }
  if (attachments.length === 0) manifest = "（本项目暂无附件。）";
  else if (omittedAttachments > 0) manifest += `\n（另有 ${omittedAttachments} 个附件未列出，可用 list_attachments 查看全部。）`;

  const records = [...snapshot.workLogs].sort((a, b) => b.workDate.localeCompare(a.workDate));
  const contextBudget = Math.max(1_000, limit - system.length);
  // 先算出不含记录正文的固定开销，剩余额度才给记录（保证「省略可见」那几行一定放得下）。
  const fixedParts = [
    "## 项目资料",
    headerLines.join("\n"),
    `## 项目长期描述\n${descriptionBlock}`,
    `## 附件清单（${attachments.length} 个，只给元数据；正文请用 read_attachment 按需读取）\n${manifest}`,
    records.length === 0 ? "## 进度记录\n（本项目还没有进度记录。）" : `## 进度记录（共 ${records.length} 条，日期倒序）`,
  ];
  const fixedLength = fixedParts.join("\n\n").length + 700;
  let remaining = Math.max(0, contextBudget - fixedLength);

  const keptBlocks: string[] = [];
  const omitted: WorkLog[] = [];
  for (const record of records) {
    const body = record.contentMarkdown.trim();
    if (body === "") continue;
    const progress = record.progressPercent === null ? "" : `（进度 ${record.progressPercent}%）`;
    const block = `## ${record.workDate}${progress}\n${body}`;
    if (block.length > remaining) {
      // 最新一条就超预算时，也要给一段（否则模型会以为没有记录）。
      if (keptBlocks.length === 0 && remaining > 400) {
        keptBlocks.push(truncate(block, remaining - 200, `记录 ${record.workDate}`));
        remaining = 0;
        continue;
      }
      omitted.push(record);
      continue;
    }
    keptBlocks.push(block);
    remaining -= block.length;
  }

  const folded =
    omitted.length > 0 ? foldWorkLogsByWeek(omitted, Math.min(AI_PROJECT_WEEKLY_DIGEST_CHARACTER_LIMIT, Math.max(400, remaining))) : { text: "", count: 0 };

  const parts = [...fixedParts];
  if (records.length > 0) parts[parts.length - 1] = `${fixedParts[4]}\n${keptBlocks.length > 0 ? keptBlocks.join("\n\n") : "（见下方按周摘要。）"}`;
  if (folded.text !== "") parts.push(`## 较早记录的按周摘要\n${folded.text}`);
  if (omitted.length > 0) {
    parts.push(
      `（省略可见：另有 ${omitted.length} 条较早记录未逐条包含${folded.count > 0 ? `，其中 ${folded.count} 条已折叠为上面的按周摘要` : ""}；需要细节时用 read_worklog 读取指定日期。）`,
    );
  }
  let contextMessage = parts.filter((part) => part.trim() !== "").join("\n\n");
  // 兜底：即使上面的分层估算有偏差，也不让总长度越过上限。
  if (contextMessage.length > contextBudget) contextMessage = `${contextMessage.slice(0, contextBudget)}\n（上下文已按长度上限截断。）`;

  return {
    system,
    contextMessage,
    characters: system.length + contextMessage.length,
    omittedRecords: omitted.length,
    foldedRecords: folded.count,
    omittedAttachments,
  };
}
