// AI 发送记录（TEST-V10-002）：关闭逐次确认后仍要可审计。
// 只记录时间、通道、模型、端点、字符数与任务标识；**不记录正文、不记录 API key**。
// 原因：仓库契约要求浏览器存储不含业务数据（e2e「local workspace writes keep browser storage free of
// business data」是硬门禁），因此发送记录不能保存工作记录内容的任何片段。
import type { AiChannel } from "./config-store.js";
import { createIndexedDbKeyValue } from "./indexed-db.js";

export interface AiSendRecord {
  at: number;
  channel: AiChannel;
  model: string;
  baseUrl: string;
  characters: number;
  /** 关联任务与日期标识（不含正文），用于定位是哪一次整理。 */
  taskId: string;
  workDate: string;
}

export const AI_SEND_LOG_LIMIT = 20;

/** 容错解析：未知字段（例如误写入的 key 或正文）一律丢弃。 */
export function sanitizeSendRecord(input: unknown): AiSendRecord | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  if (record.channel !== "local" && record.channel !== "cloud") return null;
  const at = typeof record.at === "number" && Number.isFinite(record.at) ? record.at : 0;
  const characters = typeof record.characters === "number" && Number.isFinite(record.characters) ? Math.max(0, Math.round(record.characters)) : 0;
  return {
    at,
    channel: record.channel,
    model: typeof record.model === "string" ? record.model.slice(0, 80) : "",
    baseUrl: typeof record.baseUrl === "string" ? record.baseUrl.slice(0, 200) : "",
    characters,
    taskId: typeof record.taskId === "string" ? record.taskId.slice(0, 80) : "",
    workDate: typeof record.workDate === "string" ? record.workDate.slice(0, 10) : "",
  };
}

export interface AiSendLogStorage {
  read(): Promise<unknown>;
  write(records: AiSendRecord[]): Promise<void>;
}

export interface AiSendLog {
  list(): Promise<AiSendRecord[]>;
  append(input: Omit<AiSendRecord, "at"> & { at?: number }): Promise<AiSendRecord>;
  clear(): Promise<void>;
}

export function createMemorySendLogStorage(initial: unknown = []): AiSendLogStorage {
  let value: unknown = initial;
  return {
    async read() {
      return value;
    },
    async write(records) {
      value = records;
    },
  };
}

const DATABASE_NAME = "task-workbench-ai-send-log-v1";
const STORE_NAME = "records";
const LOG_KEY = "recent";

export function createIndexedDbSendLogStorage(): AiSendLogStorage {
  const store = createIndexedDbKeyValue(DATABASE_NAME, STORE_NAME);
  return {
    read: () => store.read<AiSendRecord[]>(LOG_KEY),
    write: (records) => store.write(LOG_KEY, records),
  };
}

export function createAiSendLog(storage: AiSendLogStorage, limit = AI_SEND_LOG_LIMIT): AiSendLog {
  async function readAll(): Promise<AiSendRecord[]> {
    const raw = await storage.read();
    if (!Array.isArray(raw)) return [];
    const records: AiSendRecord[] = [];
    for (const item of raw) {
      const record = sanitizeSendRecord(item);
      if (record) records.push(record);
    }
    return records.sort((a, b) => b.at - a.at).slice(0, limit);
  }

  return {
    list: readAll,

    async append(input) {
      const record: AiSendRecord = {
        at: input.at ?? Date.now(),
        channel: input.channel,
        model: input.model.slice(0, 80),
        baseUrl: input.baseUrl.slice(0, 200),
        characters: Math.max(0, Math.round(input.characters)),
        taskId: input.taskId.slice(0, 80),
        workDate: input.workDate.slice(0, 10),
      };
      const next = [record, ...(await readAll())].slice(0, limit);
      await storage.write(next);
      return record;
    },

    async clear() {
      await storage.write([]);
    },
  };
}
