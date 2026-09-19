// AI 设置控制器（TEST-V10-001/002）：侧栏「AI 助手」区的读写、连通性自检与发送记录。
// 所有配置与 key 只走 config-store（独立 IndexedDB），不触碰 AppState 与工作区文件。
import { DEFAULT_AI_CONFIG, channelDefaults, isAiConfigured, type AiChannel, type AiConfig, type AiConfigStore } from "../ai/config-store.js";
import { createDeepSeekProvider } from "../ai/deepseek-provider.js";
import { describeAiError } from "../ai/error-text.js";
import type { AiProvider } from "../ai/provider.js";
import type { AiSendLog } from "../ai/send-log.js";
import type { Elements } from "./selectors.js";

export interface AiSettingsDeps {
  els: Elements;
  /** 侧栏「AI 助手」区块：只有展开时才初始化存储，避免在不使用 AI 时创建浏览器数据库。 */
  section: HTMLDetailsElement;
  configStore: AiConfigStore;
  sendLog: AiSendLog;
  chooseChannel(): Promise<AiChannel | null>;
  confirm(title: string, message: string): Promise<boolean>;
  toast(message: string): void;
  /** 便于测试注入；默认按当前配置创建 DeepSeek provider。 */
  createProvider?(config: AiConfig, apiKey: string): AiProvider;
}

export interface AiSettingsController {
  mount(): Promise<void>;
  /** 重新渲染发送记录（新增发送后或每次展开区块时调用）。 */
  refreshSendLog(): Promise<void>;
  /** 首次使用或通道未选时弹出通道选择；返回最终配置，null 表示用户取消。 */
  ensureChannel(): Promise<AiConfig | null>;
  /** 只读取当前配置（不弹通道选择）；面板需要据此显示「云端直发」标记。 */
  load(): Promise<AiConfig>;
  /** 直接改写「发送前预览确认」开关并落盘（面板上的一键恢复用）。 */
  setConfirmBeforeSend(value: boolean): Promise<void>;
  current(): { config: AiConfig; apiKey: string } | null;
}

export function createAiSettingsController(deps: AiSettingsDeps): AiSettingsController {
  const { els } = deps;
  let config: AiConfig | null = null;
  let apiKey = "";
  const createProvider =
    deps.createProvider ??
    ((current: AiConfig, key: string) => createDeepSeekProvider({ baseUrl: current.baseUrl, apiKey: key, model: current.model }));

  function setStatus(message: string, kind: "info" | "ok" | "error" = "info"): void {
    els.aiSettingsStatus.textContent = message;
    els.aiSettingsStatus.dataset.kind = kind;
  }

  function fill(next: AiConfig | null, key: string): void {
    const value = next ?? DEFAULT_AI_CONFIG;
    els.aiChannelSelect.value = value.channel ?? "";
    els.aiModel.value = value.model;
    els.aiBaseUrl.value = value.baseUrl;
    els.aiApiKey.value = key;
    els.aiSessionOnly.checked = value.sessionOnly;
    els.aiConfirmBeforeSend.checked = value.confirmBeforeSend;
  }

  // 惰性加载是异步的：若用户已在表单里输入，晚到的读盘结果不得覆盖用户输入。
  let formTouched = false;
  for (const element of [els.aiChannelSelect, els.aiModel, els.aiBaseUrl, els.aiApiKey]) {
    element.addEventListener("input", () => { formTouched = true; });
    element.addEventListener("change", () => { formTouched = true; });
  }
  for (const element of [els.aiSessionOnly, els.aiConfirmBeforeSend]) {
    element.addEventListener("change", () => { formTouched = true; });
  }

  function readFields(): { config: AiConfig; apiKey: string } {
    const selected = els.aiChannelSelect.value;
    const channel: AiChannel | null = selected === "local" || selected === "cloud" ? selected : null;
    const baseUrl = els.aiBaseUrl.value.trim();
    const fallback = channel ? channelDefaults(channel) : null;
    return {
      config: {
        channel,
        baseUrl: baseUrl !== "" ? baseUrl : fallback?.baseUrl ?? "",
        model: els.aiModel.value.trim() !== "" ? els.aiModel.value.trim() : DEFAULT_AI_CONFIG.model,
        sessionOnly: els.aiSessionOnly.checked,
        confirmBeforeSend: els.aiConfirmBeforeSend.checked,
      },
      apiKey: els.aiApiKey.value,
    };
  }

  async function renderSendLog(): Promise<void> {
    const records = await deps.sendLog.list();
    els.aiSendLog.replaceChildren();
    if (records.length === 0) {
      const empty = document.createElement("li");
      empty.className = "ai-send-empty";
      empty.textContent = "暂无发送记录";
      els.aiSendLog.append(empty);
      return;
    }
    for (const record of records) {
      const item = document.createElement("li");
      item.className = "ai-send-item";
      item.title = `${record.workDate || "未记录日期"} · ${record.taskId || "未关联任务"}`;
      const time = document.createElement("span");
      time.className = "ai-send-time";
      time.textContent = new Date(record.at).toLocaleString("zh-CN");
      const meta = document.createElement("span");
      meta.textContent = `${record.channel === "local" ? "本地" : "云端"} · ${record.model || "未命名模型"} · ${record.characters.toLocaleString("zh-CN")} 字`;
      item.append(time, meta);
      els.aiSendLog.append(item);
    }
  }

  async function save(): Promise<void> {
    const next = readFields();
    config = next.config;
    apiKey = next.apiKey;
    try {
      await deps.configStore.save(next.config, next.apiKey);
      formTouched = false;
      setStatus("AI 设置已保存。", "ok");
      deps.toast("AI 设置已保存。");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "AI 设置保存失败。", "error");
    }
  }

  async function testConnection(): Promise<void> {
    const next = readFields();
    if (next.config.channel === null) {
      setStatus("请先选择 AI 通道。", "error");
      return;
    }
    if (!isAiConfigured(next.config, next.apiKey)) {
      setStatus("端点或 API key 尚未填写完整。", "error");
      return;
    }
    setStatus("正在测试连通性…");
    try {
      const models = await createProvider(next.config, next.apiKey).listModels();
      setStatus(models.length > 0 ? `连通正常，发现 ${models.length} 个模型。` : "端点可访问，但未返回模型列表（可手动填写模型 id）。", "ok");
    } catch (error) {
      setStatus(describeAiError(error), "error");
    }
  }

  async function clearSettings(): Promise<void> {
    const ok = await deps.confirm("清除 AI 设置", "将删除本机保存的 AI 通道配置与 API key，并清空发送记录；工作区数据不受影响。");
    if (!ok) return;
    await deps.configStore.clear();
    await deps.sendLog.clear();
    config = null;
    apiKey = "";
    fill(null, "");
    formTouched = false;
    await renderSendLog();
    setStatus("已清除 AI 设置与发送记录。", "ok");
  }

  async function clearSendLog(): Promise<void> {
    await deps.sendLog.clear();
    await renderSendLog();
    setStatus("已清空发送记录。", "ok");
  }

  els.aiSaveSettings.addEventListener("click", () => {
    void save();
  });
  els.aiTestConnection.addEventListener("click", () => {
    void testConnection();
  });
  els.aiClearSettings.addEventListener("click", () => {
    void clearSettings();
  });
  els.aiClearSendLog.addEventListener("click", () => {
    void clearSendLog();
  });
  // 切换通道时把仍是另一通道默认值（或为空）的端点替换成新通道默认值。
  els.aiChannelSelect.addEventListener("change", () => {
    const selected = els.aiChannelSelect.value;
    if (selected !== "local" && selected !== "cloud") return;
    const defaults = channelDefaults(selected);
    const known = [channelDefaults("local").baseUrl, channelDefaults("cloud").baseUrl];
    if (els.aiBaseUrl.value.trim() === "" || known.includes(els.aiBaseUrl.value.trim())) els.aiBaseUrl.value = defaults.baseUrl;
    if (els.aiModel.value.trim() === "") els.aiModel.value = defaults.model;
  });

  let mounted = false;

  /** 只读取配置（不弹通道选择、不建库以外无副作用）：供 AI 面板判断是否处于云端直发。 */
  async function loadConfig(): Promise<AiConfig> {
    if (config) return config;
    const loaded = await deps.configStore.load();
    config = loaded.config;
    apiKey = loaded.apiKey;
    if (!formTouched) fill(config, apiKey);
    return config;
  }

  async function mount(): Promise<void> {
    if (mounted) return;
    mounted = true;
    const loaded = await deps.configStore.load();
    // 惰性加载与用户保存之间存在竞态：若在读盘期间用户已保存设置，
    // 则不能再用更旧的读结果覆盖内存状态与输入框。
    if (config) {
      await renderSendLog();
      return;
    }
    config = loaded.config;
    apiKey = loaded.apiKey;
    if (formTouched) {
      // 用户已开始编辑：保留其输入，也不覆盖其状态提示。
      await renderSendLog();
      return;
    }
    fill(config, apiKey);
    await renderSendLog();
    if (config.channel === null) setStatus("尚未选择通道：首次使用 AI 时会要求选择。");
    else if (!isAiConfigured(config, apiKey)) setStatus("配置不完整：请补齐端点与 API key 后保存。");
    else setStatus("已就绪。", "ok");
  }

  // 惰性初始化：只有用户真正展开「AI 助手」时才建立 IndexedDB，
  // 使完全不使用 AI 的会话不在浏览器存储里留下任何数据库（e2e 存储纯度门禁）。
  // 每次展开都刷新发送记录，这样新产生的发送能立即看到。
  deps.section.addEventListener("toggle", () => {
    if (!deps.section.open) return;
    void (async () => {
      await mount();
      await renderSendLog();
    })();
  });

  return {
    mount,
    refreshSendLog: renderSendLog,

    current() {
      return config ? { config, apiKey } : null;
    },

    // 只加载配置，不弹通道选择：AI 面板挂载时用它决定是否显示「云端直发」标记。
    load: loadConfig,

    async setConfirmBeforeSend(value) {
      const current = await loadConfig();
      const next: AiConfig = { ...current, confirmBeforeSend: value };
      config = next;
      els.aiConfirmBeforeSend.checked = value;
      await deps.configStore.save(next, apiKey);
    },

    async ensureChannel() {
      const loaded = config ? { config, apiKey } : await deps.configStore.load();
      config = loaded.config;
      apiKey = loaded.apiKey;
      if (config.channel !== null) return config;
      const channel = await deps.chooseChannel();
      if (channel === null) return null;
      const defaults = channelDefaults(channel);
      const next: AiConfig = {
        ...config,
        channel,
        baseUrl: config.baseUrl.trim() !== "" ? config.baseUrl : defaults.baseUrl,
        model: config.model.trim() !== "" ? config.model : defaults.model,
      };
      config = next;
      await deps.configStore.save(next, apiKey);
      fill(next, apiKey);
      formTouched = false;
      setStatus(channel === "local" ? "已选择本地模型通道，请确认端点后保存。" : "已选择云端通道，请填写 API key 后保存。");
      return next;
    },
  };
}
