// AI 配置存储（TEST-V10-001）。
// 关键约束：配置与 key 绝不进入 AppState / Preferences / workspace.json / ZIP 备份，
// 因此这里使用独立的 IndexedDB 库，而不是 AppStore 或 storage.ts。
// 设计说明见 docs/ai-assistant-plan-2026-09.md §3/§4/§6。
import { createIndexedDbKeyValue } from "./indexed-db.js";
import { DEEPSEEK_CLOUD_BASE_URL, DEEPSEEK_DEFAULT_MODEL, DEEPSEEK_LOCAL_BASE_URL } from "./deepseek-provider.js";

export type AiChannel = "local" | "cloud";

export interface AiConfig {
  /** null 表示首次使用尚未选择通道，此时不得发起任何 AI 请求。 */
  channel: AiChannel | null;
  baseUrl: string;
  model: string;
  /** 仅本次会话：key 只留在内存，不落盘。 */
  sessionOnly: boolean;
  /**
   * 云端调用是否逐次确认。
   * TEST-V10-037 起默认 **false（直发）**：逐次弹窗会把多轮对话打断成"每句都要点一次"，
   * 实际使用中用户会习惯性确认，反而失去审阅意义。直发时仍然：
   *   ① 面板常驻「云端直发」标记，一点即恢复逐次确认；
   *   ② 每轮发送都写一条本地元数据审计（时间/通道/模型/端点/字符数/任务标识，不含正文与 key）。
   */
  confirmBeforeSend: boolean;
}

export interface AiStoredConfig extends AiConfig {
  apiKey: string;
}

export interface AiSessionConfig {
  config: AiConfig;
  apiKey: string;
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  channel: null,
  baseUrl: "",
  model: DEEPSEEK_DEFAULT_MODEL,
  sessionOnly: false,
  // TEST-V10-037：默认直发，避免每次发送都要点一次确认；仍可用设置里的开关或面板标记恢复。
  confirmBeforeSend: false,
};

export function channelDefaults(channel: AiChannel): { baseUrl: string; model: string } {
  return {
    baseUrl: channel === "local" ? DEEPSEEK_LOCAL_BASE_URL : DEEPSEEK_CLOUD_BASE_URL,
    model: DEEPSEEK_DEFAULT_MODEL,
  };
}

/** 容错解析：任何非法输入都退回安全默认值，绝不抛错。 */
export function sanitizeAiConfig(input: unknown): AiStoredConfig {
  const record = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const channel: AiChannel | null = record.channel === "local" || record.channel === "cloud" ? record.channel : null;
  const model = typeof record.model === "string" && record.model.trim() !== "" ? record.model : DEEPSEEK_DEFAULT_MODEL;
  return {
    channel,
    baseUrl: typeof record.baseUrl === "string" ? record.baseUrl : "",
    model,
    sessionOnly: record.sessionOnly === true,
    // 缺省与旧值都按「直发」处理：只有显式 true 才逐次确认（TEST-V10-037）。
    confirmBeforeSend: record.confirmBeforeSend === true,
    apiKey: typeof record.apiKey === "string" ? record.apiKey : "",
  };
}

export function toAiConfig(stored: AiStoredConfig): AiConfig {
  return {
    channel: stored.channel,
    baseUrl: stored.baseUrl,
    model: stored.model,
    sessionOnly: stored.sessionOnly,
    confirmBeforeSend: stored.confirmBeforeSend,
  };
}

/** 是否已具备发起请求的条件：通道已选、端点非空；云端还必须有 key。 */
export function isAiConfigured(config: AiConfig, apiKey: string): boolean {
  if (config.channel === null) return false;
  if (config.baseUrl.trim() === "") return false;
  if (config.channel === "cloud" && apiKey.trim() === "") return false;
  return true;
}

/** 存储后端契约：便于用内存实现做单测，浏览器实现走独立 IndexedDB。 */
export interface AiConfigStorage {
  read(): Promise<unknown>;
  write(value: AiStoredConfig): Promise<void>;
  remove(): Promise<void>;
}

export interface AiConfigStore {
  load(): Promise<AiSessionConfig>;
  save(config: AiConfig, apiKey: string): Promise<void>;
  clear(): Promise<void>;
}

export function createMemoryConfigStorage(initial: unknown = null): AiConfigStorage {
  let value: unknown = initial;
  return {
    async read() {
      return value;
    },
    async write(next) {
      value = next;
    },
    async remove() {
      value = null;
    },
  };
}

const DATABASE_NAME = "task-workbench-ai-config-v1";
const STORE_NAME = "config";
const CONFIG_KEY = "ai-provider";

export function createIndexedDbConfigStorage(): AiConfigStorage {
  const store = createIndexedDbKeyValue(DATABASE_NAME, STORE_NAME);
  return {
    read: () => store.read<AiStoredConfig>(CONFIG_KEY),
    write: (value) => store.write(CONFIG_KEY, value),
    remove: () => store.remove(CONFIG_KEY),
  };
}

/**
 * 组合策略层：负责 sessionOnly 的 key 处理与容错，存储后端只管读写。
 * 仅在 sessionOnly 为 false 时才把 key 交给后端落盘。
 */
export function createAiConfigStore(storage: AiConfigStorage): AiConfigStore {
  let sessionKey: string | null = null;

  return {
    async load() {
      const stored = sanitizeAiConfig(await storage.read());
      const apiKey = stored.sessionOnly ? sessionKey ?? "" : stored.apiKey;
      return { config: toAiConfig(stored), apiKey };
    },

    async save(config, apiKey) {
      sessionKey = config.sessionOnly ? apiKey : null;
      await storage.write(sanitizeAiConfig({ ...config, apiKey: config.sessionOnly ? "" : apiKey }));
    },

    async clear() {
      sessionKey = null;
      await storage.remove();
    },
  };
}
