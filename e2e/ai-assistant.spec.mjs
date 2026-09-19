import { expect, test } from "@playwright/test";
import { openSettingsDrawer } from "./sidebar-helpers.mjs";

// TEST-V10-002/003/004：AI 助手端到端验收。
// 全部请求都由进程内 mock provider 承接（main.ts 的 __aiProviderFactoryForTests 钩子），不发起真实网络请求。

const WORKSPACE_DIRECTORY = "ai-assistant-workspace";
const WORKLOG_TEXT = "完成 provider 契约与配置存储。";

async function prepareWorkspace(page) {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try {
        await root.removeEntry("ai-assistant-workspace", { recursive: true });
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
      return root.getDirectoryHandle("ai-assistant-workspace", { create: true });
    };
  });
  await page.goto("/");
  await openSettingsDrawer(page);
  await page.locator("#chooseWorkspaceDirectory").click();
  await page.locator("#workspaceSetupEmpty").click();
  await expect(page.locator("#workspaceStorageStatus")).toHaveText(`本地目录：${WORKSPACE_DIRECTORY}`);

  await page.locator(".root-create-actions .create-task-action").click();
  const form = page.locator('form.inline-create[data-inline-kind="task"][data-folder-id="root"]');
  await form.locator('input[name="title"]').fill("AI 整理验收任务");
  await form.locator('input[name="title"]').press("Enter");
  // TEST-V10-006 起任务列表使用 list/listitem 语义（本用例随合并后的 UI 同步）。
  await page.getByRole("listitem", { name: /AI 整理验收任务/ }).locator(".task-main").click();
  await page.locator("#worklogTab").click();
  await expect(page.locator("#worklogEditor")).toHaveAttribute("data-editor-state", /ready|fallback/, { timeout: 20_000 });
  await page.locator("#newWorklog").click();
  await page.locator("#worklogEditor .markdown-source").fill(WORKLOG_TEXT);
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });
}

async function configureCloudChannel(page, { confirmBeforeSend }) {
  await openSettingsDrawer(page);
  await page.locator("#aiSection summary").click();
  await page.locator("#aiChannelSelect").selectOption("cloud");
  await page.locator("#aiApiKey").fill("sk-e2e-secret");
  if (typeof confirmBeforeSend === "boolean") await page.locator("#aiConfirmBeforeSend").setChecked(confirmBeforeSend);
  await page.locator("#aiSaveSettings").click();
  await expect(page.locator("#aiSettingsStatus")).toHaveText("AI 设置已保存。");
  await page.locator("#aiSection summary").click();
}

// TEST-V10-033：让模拟提供方先请求读取附件，再基于工具结果作答。
async function installToolCallingProvider(page) {
  await page.evaluate(() => {
    globalThis.__aiCalls = [];
    globalThis.__aiProviderFactoryForTests = (_config, apiKey) => ({
      id: "mock",
      label: "模拟提供方",
      defaultModel: "mock-model",
      async *chat(request) {
        // 必须快照消息数组：调用方会在多轮工具循环里继续往后追加，引用共享会让"第一轮请求"看到第二轮内容。
        globalThis.__aiCalls.push({ model: request.model, apiKey, messages: request.messages.map((message) => ({ ...message })) });
        if (globalThis.__aiCalls.length === 1) {
          yield { reasoning: "先看附件清单，再决定读哪个。" };
          yield { content: '先读一下验收说明。\n\n```tool-call\n{"tool":"read_attachment","arguments":{"attachmentId":"验收说明.md","maxChars":4000}}\n```' };
          return;
        }
        yield { content: "附件里写了三步验收流程，见 [附件 验收说明.md]。" };
      },
      async listModels() {
        return [{ id: "mock-model" }];
      },
    });
  });
}

async function installMockProvider(page) {
  await page.evaluate(() => {
    globalThis.__aiCalls = [];
    globalThis.__aiProviderFactoryForTests = (_config, apiKey) => ({
      id: "mock",
      label: "模拟提供方",
      defaultModel: "mock-model",
      async *chat(request) {
        globalThis.__aiCalls.push({ model: request.model, apiKey, messages: request.messages });
        yield { reasoning: "先看记录，再写日报。" };
        yield { content: "# 日报\n\n- 完成 provider 契约与配置存储。" };
      },
      async listModels() {
        return [{ id: "mock-model" }];
      },
    });
  });
}

test("云端默认逐次确认，结果默认不落盘，写入工作记录走既有保存路径（TEST-V10-002/003）", async ({ page }) => {
  await prepareWorkspace(page);
  await configureCloudChannel(page, { confirmBeforeSend: true });
  await installMockProvider(page);

  await page.locator('#worklogEditor [data-ai-summarize="worklog"]').click();
  await expect(page.locator("#aiConfirmSendDialog")).toBeVisible();
  await expect(page.locator("#aiConfirmSendMeta")).toContainText("https://api.deepseek.com");
  await expect(page.locator("#aiConfirmSendPreview")).toContainText("完成 provider 契约与配置存储");
  await page.locator("#aiConfirmSendOk").click();

  await expect(page.locator("#aiResultDialog")).toBeVisible();
  await expect(page.locator("#aiResultStatus")).toHaveText("生成完成。", { timeout: 20_000 });
  await expect(page.locator("#aiResultContent")).toContainText("完成 provider 契约与配置存储");
  await expect(page.locator("#aiReasoningWrap")).toBeVisible();
  await expect(page.locator("#aiReasoning")).toContainText("先看记录");

  // 默认只复制：生成结束前不得改动工作记录。
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(WORKLOG_TEXT);

  await page.locator("#aiWriteResult").click();
  await expect(page.locator("#aiResultDialog")).not.toBeVisible();
  await expect(page.locator("#worklogEditor .markdown-source")).toHaveValue(`${WORKLOG_TEXT}\n\n# 日报\n\n- 完成 provider 契约与配置存储。`);
  await expect(page.locator("#worklogSaveStatus")).toHaveText("已保存", { timeout: 5_000 });

  const calls = await page.evaluate(() => globalThis.__aiCalls);
  expect(calls).toHaveLength(1);
  expect(calls[0].apiKey).toBe("sk-e2e-secret");
  expect(calls[0].messages[0].role).toBe("system");
  expect(calls[0].messages[1].content).toContain("完成 provider 契约与配置存储");
});

test("取消云端确认后不发起任何请求（TEST-V10-002）", async ({ page }) => {
  await prepareWorkspace(page);
  await configureCloudChannel(page, { confirmBeforeSend: true });
  await installMockProvider(page);

  await page.locator('#worklogEditor [data-ai-summarize="worklog"]').click();
  await expect(page.locator("#aiConfirmSendDialog")).toBeVisible();
  await page.locator("#aiConfirmSendCancelBottom").click();
  await expect(page.locator("#aiConfirmSendDialog")).not.toBeVisible();
  await expect(page.locator("#aiResultDialog")).not.toBeVisible();
  expect(await page.evaluate(() => globalThis.__aiCalls)).toHaveLength(0);
});

test("关闭逐次确认后直接生成，发送记录只留元数据（TEST-V10-002）", async ({ page }) => {
  await prepareWorkspace(page);
  await configureCloudChannel(page, { confirmBeforeSend: false });
  await installMockProvider(page);

  await page.locator('#worklogEditor [data-ai-summarize="worklog"]').click();
  await expect(page.locator("#aiResultDialog")).toBeVisible();
  await expect(page.locator("#aiConfirmSendDialog")).not.toBeVisible();
  await expect(page.locator("#aiResultStatus")).toHaveText("生成完成。", { timeout: 20_000 });
  await page.locator("#aiResultClose").click();

  await openSettingsDrawer(page);
  await page.locator("#aiSection summary").click();
  await expect(page.locator("#aiSendLog .ai-send-item")).toHaveCount(1);
  const sendLog = page.locator("#aiSendLog");
  await expect(sendLog).toContainText("云端");
  await expect(sendLog).not.toContainText("sk-e2e-secret");
  await expect(sendLog).not.toContainText("完成 provider");
});

test("项目级 AI 会话：多轮对话、单独存放、刷新后仍在（TEST-V10-032）", async ({ page }) => {
  await prepareWorkspace(page);
  await configureCloudChannel(page, { confirmBeforeSend: false });
  await installMockProvider(page);

  // 打开任务工作区的第 4 个标签「AI」
  await page.getByRole("listitem", { name: /AI 整理验收任务/ }).locator(".task-main").click();
  await page.locator("#aiTab").click();
  await expect(page.locator("#aiPanel")).toBeVisible();
  await expect(page.locator("#aiMessageList .ai-message")).toHaveCount(0);

  // 发送第一条消息（已关闭逐次确认 → 直接生成）
  await page.locator("#aiChatInput").fill("帮我看一下当前任务");
  await page.locator("#aiChatSend").click();
  await expect(page.locator("#aiMessageList .ai-message.user")).toContainText("帮我看一下当前任务");
  await expect(page.locator("#aiMessageList .ai-message.assistant .ai-message-body")).toContainText("完成 provider 契约与配置存储", { timeout: 20_000 });
  // 思考链单独展示，不混进正文
  await expect(page.locator("#aiMessageList .ai-reasoning-text")).toContainText("先看记录");
  await expect(page.locator("#aiChatStatus")).toHaveText("已完成。");
  // 系统提示词 + 项目资料消息带上当前任务与工具目录（TEST-V10-033 起项目头部在资料消息里）。
  const calls = await page.evaluate(() => globalThis.__aiCalls);
  expect(calls).toHaveLength(1);
  expect(calls[0].messages[0].role).toBe("system");
  expect(calls[0].messages[0].content).toContain("read_attachment");
  expect(calls[0].messages[1].role).toBe("user");
  expect(calls[0].messages[1].content).toContain("AI 整理验收任务");
  expect(calls[0].messages[1].content).toContain("附件清单");
  expect(calls[0].messages[1].content).toContain("完成 provider 契约与配置存储");

  // 落盘位置：工作区根目录 .task-workbench-ai/（与 tasks/ 同级，与 tasks/<id>/attachments 分离）
  const layout = await page.evaluate(async () => {
    const opfs = await navigator.storage.getDirectory();
    const root = await opfs.getDirectoryHandle("ai-assistant-workspace");
    const rootNames = [];
    for await (const [name] of root.entries()) rootNames.push(name);
    const aiRoot = await root.getDirectoryHandle(".task-workbench-ai");
    const tasks = await aiRoot.getDirectoryHandle("tasks");
    const taskNames = [];
    for await (const [name] of tasks.entries()) taskNames.push(name);
    const taskDir = await tasks.getDirectoryHandle(taskNames[0]);
    const conversations = await taskDir.getDirectoryHandle("conversations");
    const files = [];
    for await (const [name, handle] of conversations.entries()) files.push({ name, kind: handle.kind });
    const firstFile = files.find((file) => file.kind === "file");
    const text = await (await (await conversations.getFileHandle(firstFile.name)).getFile()).text();
    return { rootNames, taskNames, files, text };
  });
  expect(layout.rootNames).toContain(".task-workbench-ai");
  expect(layout.rootNames).toContain("tasks");
  expect(layout.taskNames).toHaveLength(1);
  expect(layout.files.some((file) => file.name.endsWith(".jsonl"))).toBe(true);
  expect(layout.text).toContain("帮我看一下当前任务");
  expect(layout.text).toContain("完成 provider 契约与配置存储");
  expect(layout.text).toContain("先看记录");

  // 会话不进快照 / 备份（未登记内容天然不进）
  const snapshotMentionsAi = await page.evaluate(async () => {
    const snapshot = await globalThis.__workspaceBackendForTests.exportSnapshot();
    return JSON.stringify(snapshot).includes("task-workbench-ai");
  });
  expect(snapshotMentionsAi).toBe(false);

  // 会话不属于附件：列表与空间统计里都看不到 AI 内容
  const attachments = await page.evaluate(async () => {
    const snapshot = await globalThis.__workspaceBackendForTests.exportSnapshot();
    const taskId = snapshot.state.tasks[0].id;
    const list = await globalThis.__workspaceBackendForTests.listAttachments(taskId);
    return { names: list.map((item) => item.name), taskId };
  });
  expect(attachments.names).toEqual([]);

  // 导入/回滚会整树删除 tasks/ 与 trash/，但 AI 数据在根目录 → 必须存活
  const survived = await page.evaluate(async (taskId) => {
    const backend = globalThis.__workspaceBackendForTests;
    const snapshot = await backend.exportSnapshot();
    await backend.importSnapshot(snapshot);
    const metas = await backend.listAiConversations(taskId);
    return metas.length;
  }, attachments.taskId);
  expect(survived).toBeGreaterThan(0);

  // 浏览器存储里不得出现会话正文（本地目录模式下的纯度门禁）
  const browserStorage = await page.evaluate(async () => {
    const open = await new Promise((resolve) => {
      const request = indexedDB.open("task-workbench-ai-send-log-v1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
    let raw = "";
    if (open) {
      const all = await new Promise((resolve) => {
        const request = open.transaction("records").objectStore("records").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve([]);
      });
      raw = JSON.stringify(all);
    }
    return { localStorageKeys: Object.keys(localStorage), sendLog: raw };
  });
  expect(browserStorage.localStorageKeys).toEqual(["task-workbench-preferences-v1"]);
  expect(browserStorage.sendLog).not.toContain("帮我看一下当前任务");
  expect(browserStorage.sendLog).not.toContain("完成 provider 契约与配置存储");

  // 刷新后会话仍在（持久化在磁盘，不在浏览器存储）
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.getByRole("listitem", { name: /AI 整理验收任务/ }).locator(".task-main").click();
  await page.locator("#aiTab").click();
  await expect(page.locator("#aiConversationSelect")).toContainText("帮我看一下当前任务");
  await expect(page.locator("#aiMessageList .ai-message.assistant .ai-message-body")).toContainText("完成 provider 契约与配置存储");
  await expect(page.locator("#aiMessageList .ai-message.user")).toContainText("帮我看一下当前任务");
});

test("默认直发：不弹确认框，但保留常驻标记与一键恢复（TEST-V10-037）", async ({ page }) => {
  await prepareWorkspace(page);
  // 不碰「发送前预览确认」开关，用默认值（直发）。
  await configureCloudChannel(page, {});
  await installMockProvider(page);

  await page.getByRole("listitem", { name: /AI 整理验收任务/ }).locator(".task-main").click();
  await page.locator("#aiTab").click();
  // 常驻标记：直发状态一眼可见，并可一键恢复逐次确认。
  await expect(page.locator("#aiChatDirectBadge")).toBeVisible();

  await page.locator("#aiChatInput").fill("第一条");
  await page.locator("#aiChatSend").click();
  await expect(page.locator("#aiConfirmSendDialog")).not.toBeVisible();
  await expect(page.locator("#aiMessageList .ai-message.assistant .ai-message-body")).toContainText("完成 provider 契约与配置存储", { timeout: 20_000 });

  // 一键恢复：标记消失，下一轮开始逐次确认。
  await page.locator("#aiChatDirectBadge").click();
  await expect(page.locator("#aiChatDirectBadge")).toBeHidden();
  await page.locator("#aiChatInput").fill("第二条");
  await page.locator("#aiChatSend").click();
  await expect(page.locator("#aiConfirmSendDialog")).toBeVisible();
  await page.locator("#aiConfirmSendCancelBottom").click();
  expect(await page.evaluate(() => globalThis.__aiCalls)).toHaveLength(1);

  // 设置区开关与内存状态同步（恢复后再打开设置应看到已勾选）。
  await openSettingsDrawer(page);
  await page.locator("#aiSection summary").click();
  await expect(page.locator("#aiConfirmBeforeSend")).toBeChecked();
});

test("AI 按需读取附件：清单先行、工具调用可见、结果回灌后作答并落盘（TEST-V10-033）", async ({ page }) => {
  await prepareWorkspace(page);
  await configureCloudChannel(page, {});
  await installToolCallingProvider(page);

  // 上传一个文本附件（走真实后端登记路径）。
  await page.getByRole("listitem", { name: /AI 整理验收任务/ }).locator(".task-main").click();
  const attachment = await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const snapshot = await backend.exportSnapshot();
    const taskId = snapshot.state.tasks[0].id;
    const file = new File(["# 验收说明\n\n第一步：打开工作区。\n第二步：切换四个标签。\n第三步：确认数据不出本机。"], "验收说明.md", { type: "text/markdown" });
    const meta = await backend.putAttachment(taskId, file);
    return { taskId, id: meta.id, name: meta.name, kind: meta.kind };
  });
  expect(attachment.kind).toBe("text");

  await page.locator("#aiTab").click();
  await page.locator("#aiChatInput").fill("这个项目的验收流程是什么？");
  await page.locator("#aiChatSend").click();

  // 工具调用卡片：AI 读了什么、成败与字数都可见。
  await expect(page.locator('#aiMessageList .ai-tool-card[data-tool="read_attachment"]')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('#aiMessageList .ai-tool-card[data-tool="read_attachment"]')).toHaveAttribute("data-ok", "true");
  // 工具结果与最终回答都在同一条会话里。
  await expect(page.locator("#aiMessageList .ai-message.tool-result")).toHaveCount(1);
  await expect(page.locator("#aiMessageList .ai-message.assistant .ai-message-body").last()).toContainText("三步验收流程", { timeout: 20_000 });
  await expect(page.locator("#aiChatStatus")).toHaveText("已完成。");

  const calls = await page.evaluate(() => globalThis.__aiCalls);
  expect(calls).toHaveLength(2);
  // 第一轮：系统提示词 + 附件清单（元数据），不含附件正文。
  const first = calls[0].messages.map((message) => message.content).join("\n");
  expect(first).toContain("验收说明.md");
  expect(first).toContain("附件清单");
  expect(first).not.toContain("第二步：切换四个标签");
  expect(first).toContain("read_attachment");
  // 第二轮：附件正文作为工具结果回灌，AI 才看得到内容。
  const second = calls[1].messages.map((message) => message.content).join("\n");
  expect(second).toContain("第二步：切换四个标签");
  expect(second).toContain("工具结果 · 第 1 轮");
  // 附件原文件没有上传：请求体里只有抽取出来的文本，没有 File/Blob 结构。
  expect(JSON.stringify(calls[1].messages)).not.toContain("lastModified");

  // 每轮发送都留下元数据审计（两轮 → 两条），且不含正文与 key。
  await openSettingsDrawer(page);
  await page.locator("#aiSection summary").click();
  await expect(page.locator("#aiSendLog .ai-send-item")).toHaveCount(2);
  const sendLog = await page.locator("#aiSendLog").innerText();
  expect(sendLog).not.toContain("sk-e2e-secret");
  expect(sendLog).not.toContain("第二步：切换四个标签");
  await page.locator("#aiSection summary").click();

  // 刷新后工具调用与结果仍在（会话文件里带 messageKind 与审计字段）。
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.__workspaceBackendForTests?.available));
  await page.getByRole("listitem", { name: /AI 整理验收任务/ }).locator(".task-main").click();
  await page.locator("#aiTab").click();
  await expect(page.locator('#aiMessageList .ai-tool-card[data-tool="read_attachment"]')).toHaveCount(1);
  await expect(page.locator("#aiMessageList .ai-message.tool-result")).toHaveCount(1);
  await expect(page.locator("#aiMessageList .ai-message.tool-result .ai-tool-result-text")).toContainText("第二步：切换四个标签");

  // 附件会话仍不属于附件，也不进快照。
  const audit = await page.evaluate(async (taskId) => {
    const backend = globalThis.__workspaceBackendForTests;
    const snapshot = await backend.exportSnapshot();
    const list = await backend.listAttachments(taskId);
    return { names: list.map((item) => item.name), mentionsAi: JSON.stringify(snapshot).includes("task-workbench-ai") };
  }, attachment.taskId);
  expect(audit.names).toEqual([attachment.name]);
  expect(audit.mentionsAi).toBe(false);
});

test("开关打开时每个工具轮各自确认，附件正文在预览里可见（TEST-V10-033/037）", async ({ page }) => {
  await prepareWorkspace(page);
  await configureCloudChannel(page, { confirmBeforeSend: true });
  await installToolCallingProvider(page);

  await page.getByRole("listitem", { name: /AI 整理验收任务/ }).locator(".task-main").click();
  await page.evaluate(async () => {
    const backend = globalThis.__workspaceBackendForTests;
    const snapshot = await backend.exportSnapshot();
    await backend.putAttachment(snapshot.state.tasks[0].id, new File(["# 验收说明\n\n第二步：切换四个标签。"], "验收说明.md", { type: "text/markdown" }));
  });

  await page.locator("#aiTab").click();
  await page.locator("#aiChatInput").fill("这个项目的验收流程是什么？");
  await page.locator("#aiChatSend").click();

  // 第 1 轮：确认后才发请求。
  await expect(page.locator("#aiConfirmSendDialog")).toBeVisible();
  await expect(page.locator("#aiConfirmSendPreview")).toContainText("这个项目的验收流程是什么");
  await expect(page.locator("#aiConfirmSendPreview")).not.toContainText("第二步：切换四个标签");
  await page.locator("#aiConfirmSendOk").click();

  // 工具轮：再次确认，并且这次预览里能看到被抽取出来的附件正文（这是它真正离开本机的那一刻）。
  await expect(page.locator("#aiConfirmSendPreview")).toContainText("第二步：切换四个标签", { timeout: 20_000 });
  await expect(page.locator("#aiConfirmSendPreview")).toContainText("工具结果 · 第 1 轮");
  await page.locator("#aiConfirmSendOk").click();

  await expect(page.locator("#aiMessageList .ai-message.assistant .ai-message-body").last()).toContainText("三步验收流程", { timeout: 20_000 });
  expect(await page.evaluate(() => globalThis.__aiCalls.length)).toBe(2);
});
