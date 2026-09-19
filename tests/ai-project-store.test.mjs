import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

// TEST-V10-032：AI 项目空间的纯数据层（布局 / 命名 / 序列化 / 容错解析）。
const source = await createSourceLoader();
const {
  AI_DIRECTORY,
  AI_TASKS_DIRECTORY,
  AI_CONVERSATIONS_DIRECTORY,
  AI_CONVERSATION_FILE_EXTENSION,
  AI_CONVERSATION_TITLE_LIMIT,
  AI_MESSAGE_CHARACTER_LIMIT,
  aiTaskDirectoryName,
  aiConversationFileName,
  createAiConversation,
  appendAiMessage,
  normalizeAiMessageContent,
  conversationTitleFromContent,
  serializeAiConversation,
  parseAiConversation,
  toAiConversationMeta,
} = await source.load("ai/project-store.ts");
after(() => source.close());

test("AI 目录常量与工作区根目录布局（TEST-V10-032）", () => {
  assert.equal(AI_DIRECTORY, ".task-workbench-ai");
  assert.equal(AI_TASKS_DIRECTORY, "tasks");
  assert.equal(AI_CONVERSATIONS_DIRECTORY, "conversations");
  assert.equal(AI_CONVERSATION_FILE_EXTENSION, ".jsonl");
  // 与 .task-workbench-import/ 同级：不在 cleanupWorkspaceContent 的清理范围内（tasks/、trash/、workspace.json）。
  assert.ok(AI_DIRECTORY.startsWith("."));
});

test("任务与会话的目录/文件名安全（TEST-V10-032）", () => {
  assert.equal(aiTaskDirectoryName("task-1"), "task-1");
  assert.equal(aiTaskDirectoryName("task/1 二"), encodeURIComponent("task/1 二"));
  assert.throws(() => aiTaskDirectoryName(""), /缺少任务标识/);
  assert.equal(aiConversationFileName("conv-abc_1.2"), `conv-abc_1.2${AI_CONVERSATION_FILE_EXTENSION}`);
  // 非法字符被替换，且不触碰 Windows 命名规则（assertSafeFileName）
  const unsafe = aiConversationFileName("../CON:x*y?");
  assert.match(unsafe, /^[A-Za-z0-9._-]+$/);
  assert.ok(!unsafe.includes("/") && !unsafe.includes(":") && unsafe.endsWith(".jsonl"));
  assert.throws(() => aiConversationFileName("///"), /会话标识不能为空/);
});

test("会话 JSONL 往返：内容、思考链、错误与元数据都保真（TEST-V10-032）", () => {
  let conversation = createAiConversation("task-1", { id: "conv-1", now: 1_700_000_000_000, title: "新会话" });
  conversation = appendAiMessage(conversation, { role: "user", content: "第一行标题\r\n第二行内容" }, { id: "msg-1", now: 1_700_000_000_100 });
  conversation = appendAiMessage(conversation, { role: "assistant", content: "回答正文", reasoning: "思考链", channel: "cloud", model: "deepseek-reasoner" }, { id: "msg-2", now: 1_700_000_000_200 });
  conversation = appendAiMessage(conversation, { role: "assistant", content: "", error: "网络错误" }, { id: "msg-3", now: 1_700_000_000_300 });

  // 首条用户消息定标题，并把 CRLF 归一化为 LF
  assert.equal(conversation.title, "第一行标题");
  assert.equal(conversation.messages[0].content, "第一行标题\n第二行内容");
  assert.equal(conversation.updatedAt, 1_700_000_000_300);

  const text = serializeAiConversation(conversation);
  const lines = text.trimEnd().split("\n");
  assert.equal(lines.length, 4, "首行会话头 + 每行一条消息");
  assert.match(lines[0], /"kind":"conversation"/);
  assert.match(lines[1], /"kind":"message"/);

  const parsed = parseAiConversation(text, "task-1");
  assert.deepEqual(parsed, conversation);
  // 任务不匹配时拒绝（避免串项目）
  assert.equal(parseAiConversation(text, "task-2"), null);
});

test("解析容错：坏行跳过、缺会话头返回 null、未知 role 跳过（TEST-V10-032）", () => {
  const header = JSON.stringify({ kind: "conversation", id: "conv-9", taskId: "task-9", title: "标题", createdAt: 5 });
  const good = JSON.stringify({ kind: "message", id: "m1", role: "user", content: "你好", at: 6 });
  const badJson = "{ not json";
  const unknownRole = JSON.stringify({ kind: "message", id: "m2", role: "system", content: "系统", at: 7 });
  const parsed = parseAiConversation([header, badJson, unknownRole, good].join("\n"), "task-9");
  assert.equal(parsed.messages.length, 1);
  assert.equal(parsed.messages[0].content, "你好");
  assert.equal(parsed.title, "标题");
  assert.equal(parseAiConversation(badJson), null);
  // 缺 taskId 的会话头不算合法头
  assert.equal(parseAiConversation(JSON.stringify({ kind: "conversation", id: "x" })), null);
});

test("标题与正文归一化：首行、截断、上限（TEST-V10-032）", () => {
  assert.equal(conversationTitleFromContent("\n\n  实际标题  \n后面"), "实际标题");
  assert.equal(conversationTitleFromContent("   "), "新会话");
  const long = "甲".repeat(AI_CONVERSATION_TITLE_LIMIT + 20);
  const title = conversationTitleFromContent(long);
  assert.equal(title.length, AI_CONVERSATION_TITLE_LIMIT);
  assert.ok(title.endsWith("…"));
  assert.equal(normalizeAiMessageContent("  a\r\nb  "), "a\nb");
  assert.equal(normalizeAiMessageContent("x".repeat(AI_MESSAGE_CHARACTER_LIMIT + 50)).length, AI_MESSAGE_CHARACTER_LIMIT);
});

test("会话元数据：条数与最后更新时间（TEST-V10-032）", () => {
  let conversation = createAiConversation("task-1", { id: "conv-2", now: 10 });
  conversation = appendAiMessage(conversation, { role: "user", content: "问题" }, { id: "m1", now: 11 });
  conversation = appendAiMessage(conversation, { role: "assistant", content: "回答" }, { id: "m2", now: 12 });
  assert.deepEqual(toAiConversationMeta(conversation), {
    id: "conv-2",
    taskId: "task-1",
    title: "问题",
    createdAt: 10,
    updatedAt: 12,
    messageCount: 2,
  });
});

test("工具轮消息：kind 与调用记录可往返，旧文件缺字段按 text 处理（TEST-V10-033）", () => {
  let conversation = createAiConversation("task-1", { id: "conv-3", now: 10 });
  conversation = appendAiMessage(
    conversation,
    {
      role: "assistant",
      content: '```tool-call\n{"tool":"read_attachment","arguments":{"attachmentId":"att-1"}}\n```',
      kind: "tool-call",
      toolInvocations: [{ id: "tool-1", tool: "read_attachment", title: "读取附件正文", ok: true, summary: "读取 设计稿.md（43 字）", characters: 85 }],
    },
    { id: "m1", now: 11 },
  );
  conversation = appendAiMessage(conversation, { role: "user", content: "（工具结果 · 第 1 轮）…", kind: "tool-result" }, { id: "m2", now: 12 });
  conversation = appendAiMessage(conversation, { role: "assistant", content: "最终回答" }, { id: "m3", now: 13 });

  const text = serializeAiConversation(conversation);
  // 行级判别字段仍是 kind=message，消息种类另存 messageKind（避免撞名破坏旧文件格式）。
  assert.match(text, /"kind":"message","messageKind":"tool-call"/);
  assert.match(text, /"messageKind":"tool-result"/);
  assert.match(text, /"toolInvocations":\[\{"id":"tool-1"/);
  // 审计字段白名单：只有元数据，没有正文/参数/端点等可能泄漏的字段。
  const firstMessage = JSON.parse(text.split("\n")[1]);
  assert.deepEqual(Object.keys(firstMessage.toolInvocations[0]).sort(), ["characters", "id", "ok", "summary", "title", "tool"]);
  assert.doesNotMatch(JSON.stringify(firstMessage.toolInvocations), /附件正文内容/);

  const parsed = parseAiConversation(text, "task-1");
  assert.deepEqual(parsed, conversation);

  // 旧文件（没有 messageKind / toolInvocations）必须仍然可读。
  const legacy = JSON.stringify({ kind: "message", id: "m1", role: "user", content: "旧消息", at: 6 });
  const header = JSON.stringify({ kind: "conversation", id: "conv-9", taskId: "task-9", title: "标题", createdAt: 5 });
  const legacyParsed = parseAiConversation([header, legacy].join("\n"), "task-9");
  assert.equal(legacyParsed.messages[0].kind, "text");
  assert.deepEqual(legacyParsed.messages[0].toolInvocations, []);
  // 非法的 messageKind 与调用记录按 text / 丢弃处理，不炸解析。
  const weird = JSON.stringify({ kind: "message", id: "m2", role: "user", content: "x", messageKind: "evil", toolInvocations: [{ nope: 1 }, null, { tool: "t", ok: false }] });
  const weirdParsed = parseAiConversation([header, weird].join("\n"), "task-9");
  assert.equal(weirdParsed.messages[0].kind, "text");
  assert.deepEqual(weirdParsed.messages[0].toolInvocations, [{ id: weirdParsed.messages[0].toolInvocations[0].id, tool: "t", title: "t", ok: false, summary: "", characters: 0 }]);
});
