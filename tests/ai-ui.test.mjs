// 源文件级接线断言（TEST-V10-001/002）：不需要 Vite，可在受限环境直接运行。
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [appDialogs, appSidebar, dialogsTs, selectorsTs, aiSettingsTs, mainTs, typesTs, storageTs, backupTs, configStoreTs, aiSummarizeTs, workspaceTs, markdownEditorTs, taskWorkspaceVue, aiChatTs, aiToolsTs, aiProjectContextTs, aiToolProtocolTs] = await Promise.all([
  readFile(new URL("../src/components/AppDialogs.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/components/AppSidebar.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/dialogs.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/selectors.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/ai-settings.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/types.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/storage.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/backup.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ai/config-store.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/ai-summarize.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/workspace.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/markdown-editor.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/components/TaskWorkspace.vue", import.meta.url), "utf8"),
  readFile(new URL("../src/ui/ai-chat.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ai/tools.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ai/project-context.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/ai/tool-protocol.ts", import.meta.url), "utf8"),
]);

const SETTINGS_IDS = [
  "aiChannelSelect",
  "aiModel",
  "aiBaseUrl",
  "aiApiKey",
  "aiSessionOnly",
  "aiConfirmBeforeSend",
  "aiSaveSettings",
  "aiTestConnection",
  "aiClearSettings",
  "aiSettingsStatus",
  "aiSendLog",
  "aiClearSendLog",
];

test("首次使用 AI 必须显式选择通道，且对话框、契约与选择器已接线（TEST-V10-001）", () => {
  assert.match(appDialogs, /id="aiChannelDialog"/);
  assert.match(appDialogs, /id="aiChannelLocal"/);
  assert.match(appDialogs, /id="aiChannelCloud"/);
  assert.match(appDialogs, /id="aiChannelCancel"/);
  assert.match(dialogsTs, /chooseAiChannel\(\): Promise<AiChannel \| null>/);
  assert.match(dialogsTs, /chooseAiChannel\(\) \{/);
  assert.match(selectorsTs, /aiChannelDialog: requiredElement\("#aiChannelDialog"\)/);
  assert.match(selectorsTs, /aiChannelLocal: requiredElement\("#aiChannelLocal"\)/);
  assert.match(selectorsTs, /aiChannelCloud: requiredElement\("#aiChannelCloud"\)/);
  assert.match(selectorsTs, /aiChannelCancel: requiredElement\("#aiChannelCancel"\)/);
});

test("侧栏 AI 设置区包含全部控件，且 key 使用 password 输入（TEST-V10-001/002）", () => {
  for (const id of SETTINGS_IDS) {
    assert.match(appSidebar, new RegExp(`id="${id}"`), `侧栏缺少 #${id}`);
    assert.match(selectorsTs, new RegExp(`${id}: requiredElement\\("#${id}"\\)`), `选择器缺少 ${id}`);
  }
  assert.match(appSidebar, /id="aiApiKey" type="password"/);
  assert.match(appSidebar, /id="aiConfirmBeforeSend"/);
  assert.match(appSidebar, /<details class="sidebar-section ai-section" id="aiSection">/);
  assert.match(selectorsTs, /aiSection: requiredElement\("#aiSection"\)/);
});

test("AI 设置控制器绑定保存、连通性自检、清除与发送记录（TEST-V10-002）", () => {
  assert.match(aiSettingsTs, /aiSaveSettings\.addEventListener\("click"/);
  assert.match(aiSettingsTs, /aiTestConnection\.addEventListener\("click"/);
  assert.match(aiSettingsTs, /aiClearSettings\.addEventListener\("click"/);
  assert.match(aiSettingsTs, /aiClearSendLog\.addEventListener\("click"/);
  assert.match(aiSettingsTs, /listModels\(\)/);
  assert.match(aiSettingsTs, /ensureChannel\(\)/);
});

test("main.ts 以独立存储装配 AI 设置，并使用通道选择与确认对话框", () => {
  assert.match(mainTs, /createAiConfigStore\(createIndexedDbConfigStorage\(\)\)/);
  assert.match(mainTs, /createAiSendLog\(createIndexedDbSendLogStorage\(\)\)/);
  assert.match(mainTs, /section: els\.aiSection/);
  assert.match(mainTs, /chooseChannel: \(\) => dialogs\.chooseAiChannel\(\)/);
  assert.match(mainTs, /confirm: \(title, message\) => dialogs\.confirm\(title, message\)/);
  // 惰性初始化：不得在启动时直接 mount，否则会无谓创建 AI 数据库（存储纯度门禁）。
  assert.doesNotMatch(mainTs, /void aiSettings\.mount\(\)/);
  assert.match(aiSettingsTs, /section\.addEventListener\("toggle"/);
});

test("AI 配置与 key 不进入 AppState、偏好存储或工作区备份（TEST-V10-001）", () => {
  assert.doesNotMatch(typesTs, /apiKey|aiChannel|aiConfig/i);
  assert.doesNotMatch(storageTs, /apiKey|aiChannel|aiConfig/i);
  assert.doesNotMatch(backupTs, /apiKey|aiChannel|aiConfig/i);
  // 配置存储必须是独立数据库，不能复用工作区句柄库。
  assert.match(configStoreTs, /task-workbench-ai-config-v1/);
  assert.doesNotMatch(configStoreTs, /task-workbench-workspace-handles-v1/);
});

test("AI 整理结果弹窗、发送确认对话框与选择器已接线（TEST-V10-002/003）", () => {
  for (const id of ["aiResultDialog", "aiResultTitle", "aiResultStatus", "aiReasoningWrap", "aiReasoning", "aiResultContent", "aiWriteMode", "aiStop", "aiCopyResult", "aiWriteResult", "aiResultClose"]) {
    assert.match(appDialogs, new RegExp(`id="${id}"`), `弹窗缺少 #${id}`);
    assert.match(selectorsTs, new RegExp(`${id}: requiredElement\\("#${id}"\\)`), `选择器缺少 ${id}`);
  }
  for (const id of ["aiConfirmSendDialog", "aiConfirmSendMeta", "aiConfirmSendPreview", "aiConfirmSendOk", "aiConfirmSendCancel"]) {
    assert.match(appDialogs, new RegExp(`id="${id}"`), `确认弹窗缺少 #${id}`);
    assert.match(selectorsTs, new RegExp(`${id}: requiredElement\\("#${id}"\\)`), `选择器缺少 ${id}`);
  }
  assert.match(dialogsTs, /confirmAiSend\(input\)/);
  assert.match(selectorsTs, /aiWriteMode: requiredElement\("#aiWriteMode"\)/);
});

test("AI 整理流程：云端默认逐次确认、默认只复制、写入走工作区编辑器（TEST-V10-002/003）", () => {
  // 只有云端且开关打开时才确认发送内容。
  assert.match(aiSummarizeTs, /config\.channel === "cloud" && config\.confirmBeforeSend/);
  assert.match(aiSummarizeTs, /deps\.dialogs\.confirmAiSend\(/);
  assert.match(aiSummarizeTs, /buildSummarizePrompt\(/);
  assert.match(aiSummarizeTs, /runSummarize\(/);
  // 默认动作是复制；写入必须由用户点击触发。
  assert.match(aiSummarizeTs, /navigator\.clipboard\.writeText\(result\)/);
  assert.match(aiSummarizeTs, /els\.aiWriteResult\.addEventListener\("click"/);
  assert.match(aiSummarizeTs, /target\.apply\(result, mode\)/);
  assert.match(aiSummarizeTs, /sendLog\s*\.\s*append\(/s);
  // 结果写入工作区必须经编辑器 setMarkdown 与既有保存路径。
  assert.match(workspaceTs, /aiSummarize = "worklog"|dataset\.aiSummarize = "worklog"/);
  assert.match(workspaceTs, /worklogEditor\.setMarkdown\(/);
  assert.match(workspaceTs, /onAiSummarize\(\{/);
  assert.match(markdownEditorTs, /setMarkdown\(value: string\)/);
  assert.match(mainTs, /createAiSummarizeController\(/);
});

test("AI 项目会话接线：项目快照装载、只读工具与工具协议全部接上（TEST-V10-033）", () => {
  // main.ts 装配项目快照（任务头部 + 附件清单 + 全部进度记录），不再只传标题与说明。
  assert.match(mainTs, /loadProject: async \(taskId\) =>/);
  assert.match(mainTs, /backend\.listAttachments\(taskId\)/);
  assert.match(mainTs, /backend\.listWorkLogs\(taskId\)/);
  assert.doesNotMatch(mainTs, /taskContext: \(taskId\) =>/);

  // ai-chat 走「上下文装配 → 工具循环 → 结果回灌」的路径。
  assert.match(aiChatTs, /buildAiProjectContext\(\{ snapshot, registry \}\)/);
  assert.match(aiChatTs, /parseAiToolCalls\(content\)/);
  assert.match(aiChatTs, /executeAiToolCalls\(\{/);
  assert.match(aiChatTs, /formatAiToolResultMessage\(\{/);
  assert.match(aiChatTs, /AI_TOOL_MAX_ROUNDS/);
  assert.match(aiChatTs, /kind: "tool-call"/);
  assert.match(aiChatTs, /kind: "tool-result"/);
  // 附件正文只能经工具读取：面板自己不做附件正文请求。
  assert.doesNotMatch(aiChatTs, /readAttachment\(/);
  // AI 模块不得直接写工作区业务数据（写回只允许用户手动触发）。
  assert.doesNotMatch(aiChatTs, /saveWorkLog|putAttachment|saveTask\(/);

  // 工具定义是声明式的，并带参数 schema。
  assert.match(aiToolsTs, /export const CORE_AI_TOOLS/);
  assert.match(aiToolsTs, /name: "read_attachment"/);
  assert.match(aiToolsTs, /name: "list_worklogs"/);
  assert.match(aiToolsTs, /name: "read_worklog"/);
  assert.match(aiToolsTs, /export function validateAiToolArguments/);
  assert.match(aiToolsTs, /export function toAiToolFunctionSpecs/);
  assert.match(aiToolsTs, /AI_TOOL_TOTAL_CHARACTERS/);

  // 提示词协议：与注册表同源的工具目录 + 围栏解析。
  assert.match(aiToolProtocolTs, /export function renderAiToolCatalog/);
  assert.match(aiToolProtocolTs, /export function parseAiToolCalls/);
  assert.match(aiToolProtocolTs, /AI_TOOL_FENCE_ALIASES/);

  // 上下文装配：附件只给清单、省略必须可见、按周折叠。
  assert.match(aiProjectContextTs, /export function buildAiProjectContext/);
  assert.match(aiProjectContextTs, /export function foldWorkLogsByWeek/);
  assert.match(aiProjectContextTs, /省略可见/);
  assert.match(aiProjectContextTs, /按周摘要/);
});

test("默认直发：不再每次都弹确认框，但保留开关与常驻标记（TEST-V10-037）", () => {
  // 默认值改为直发（false），只有显式打开才逐次确认。
  assert.match(configStoreTs, /confirmBeforeSend: false,/);
  assert.match(configStoreTs, /confirmBeforeSend: record\.confirmBeforeSend === true/);
  // 设置区仍保留开关（用户可自行打开）。
  assert.match(appSidebar, /id="aiConfirmBeforeSend"/);
  // 面板常驻标记 + 一键恢复。
  assert.match(taskWorkspaceVue, /id="aiChatDirectBadge"/);
  assert.match(selectorsTs, /aiChatDirectBadge: requiredElement\("#aiChatDirectBadge"\)/);
  assert.match(aiChatTs, /aiChatDirectBadge\.addEventListener\("click"/);
  assert.match(aiChatTs, /setConfirmBeforeSend\(true\)/);
  assert.match(aiSettingsTs, /setConfirmBeforeSend\(value: boolean\): Promise<void>/);
  // 直发也要留痕：每轮发送仍写元数据审计。
  assert.match(aiChatTs, /sendLog\s*\.\s*append\(/s);
});
