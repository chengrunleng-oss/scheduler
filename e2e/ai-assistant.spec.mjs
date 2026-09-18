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
  await page.locator("#aiConfirmBeforeSend").setChecked(confirmBeforeSend);
  await page.locator("#aiSaveSettings").click();
  await expect(page.locator("#aiSettingsStatus")).toHaveText("AI 设置已保存。");
  await page.locator("#aiSection summary").click();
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
