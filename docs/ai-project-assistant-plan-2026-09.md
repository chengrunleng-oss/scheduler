# 任务工作台 AI 项目助手方案（2026-09 · P1）

> 状态：**方案定稿**（决策见 §7），待 finding 登记后实施。
> 目标：把 AI 从「单次整理」扩成**项目级助手**——能读某个任务（项目）的全部进度记录与附件；会话与产物按项目单独存放；产物可由人**手动提升**为附件或写入工作记录；AI 起草工作记录须用户批准。
> 上位文档：`docs/ai-assistant-plan-2026-09.md`（P0 已实施：通道选择 / 配置与 key 隔离 / 云端逐次确认 / 发送记录 / 「AI 整理成日报」）。
> 发布权威仍是 `docs/feedback/registry.json`；本文件只做方案，不构成验收依据。

---

## 1. 可复用的既有能力（不重做）

| 能力 | 位置 |
|---|---|
| 多轮流式对话（`messages[]`、`reasoning` 与 `content` 分离、`AbortSignal`、错误归类） | `src/ai/provider.ts:54`、`src/ai/deepseek-provider.ts`、`src/ai/actions/summarize-day.ts:18` |
| 配置与 key 独立 IndexedDB、惰性初始化、通道强制选择 | `src/ai/config-store.ts:106`、`src/ui/ai-settings.ts:206-215` |
| 云端逐次确认（含字符数预览）、发送记录（只存元数据） | `src/ui/dialogs.ts`（`confirmAiSend`）、`src/ai/send-log.ts:1-4` |
| 结果预览 → 复制 / 写入工作记录（替换·追加）+ 冲突检测 | `src/ui/ai-summarize.ts:17-36`（`apply(markdown, mode)`） |
| 提示包构建与长度上限、省略计数 | `src/ai/context.ts:29-81`（`AI_PROMPT_CHARACTER_LIMIT = 12_000`） |

## 2. 硬约束（实施前必读，两条直接决定设计）

1. **AI 数据不能放在 `tasks/<taskId>/` 里**：`importSnapshot → replaceSnapshot` 第一步即 `cleanupWorkspaceContent()`，递归删除 `tasks/`、`trash/`、`workspace.json`（`src/local-directory-backend.ts:852`、`:1061-1064`），而自动恢复点 `previous = exportSnapshot()` **只含附件字节**（`:797`）→ 放在任务目录下的 AI 数据会在每次导入/合并/回滚时被无声抹掉且不可恢复。删除任务还会把整棵任务目录 `copyDirectory` 进 `trash/`（`:1039-1043`）。
   → **AI 数据放工作区根目录 `.task-workbench-ai/`**（与既有 `.task-workbench-import/` 同级，不在清理范围内）。
2. **附件是登记制、不是扫盘**：`listAttachments` 只读 `task.json` 的 `attachments[]`（`:434-437`），全仓递归遍历只有 `copyDirectory`（`:1592`）与 `cleanupWorkspaceContent`（`:1061`）。因此：AI 目录**天然不会被当成附件**；未登记内容**天然不进快照 / ZIP / 合并 diff**——"AI 会话与产物不进备份"是免费得到的，**不需要改 schemaVersion v5/v6、不需要动 `validateSnapshot` / `backup.ts` / `merge.ts`**。
3. **运行时没有 IndexedDB 回退后端**：`src/workspace-db.ts` 现为 `LegacyBrowserImportReader`（仅旧数据一次性迁移），无本地目录时用 `UnavailableWorkspaceBackend`（`src/main.ts:33`、`src/unavailable-workspace-backend.ts:5`）→ AI 项目能力**要求本地目录工作区**，无目录时降级为可读提示。
4. **浏览器存储纯度门禁是精确等值断言**：`localStorage` 键必须恰好 `["task-workbench-preferences-v1"]`、IndexedDB 库必须恰好 `["task-workbench-workspace-handles-v1"]`（`e2e/local-directory-backend.spec.mjs:233-234`）→ 会话正文绝不进浏览器存储；`src/ai/**` 仍保持惰性初始化（未用 AI 的会话不建库）；`workspace.ts` / `events.ts` / `backup.ts` 内不得出现 `indexedDB` / `FileSystemDirectoryHandle`（`tests/ui.test.mjs:401`）。
5. **文件名必须过 `assertSafeFileName`**（`:1470-1482`：拒绝 `\ / : * ? " < > |`、以点/空格结尾、Windows 保留名），否则任务删除/恢复/回收站复制会整体抛错。
6. **根目录守卫**：`workspace.json` 缺失时根目录有任何条目即拒绝读写（`:127-134`、`:183-185`）→ 新增根目录后需确认该守卫的"损坏工作区"语义仍然正确（这是 §10 的唯一实现期风险项，需要一条 e2e 覆盖）。
7. `estimateStorage()` 只统计附件（`:736-740`），AI 内容不计入；AI 区需要自己的用量展示（P2）。

## 3. 数据布局与后端契约

```
<workspace root>/ .task-workbench-ai/
    index.json                                  # 会话/产物/提升审计清单（按 taskId 分组，不含正文）
    tasks/<encodeURIComponent(taskId)>/
        conversations/<conversationId>.jsonl     # 逐条 append 的消息流（role/content/reasoning/时间/引用）
        artifacts/<safeName>                     # AI 产物文件；与 attachments/ 完全分离
```

- 任务重命名不换目录（`safeId = encodeURIComponent(task.id)`，`:1461-1464`）→ 任务 id 是稳定分键。
- 契约扩展（沿用 `revealTaskDirectory?` 的可选能力先例；只有 `LocalDirectoryBackend` 实现，另外两个实现类不实现 → UI 自动降级）：

```ts
listAiConversations?(taskId): Promise<AiConversationMeta[]>;
loadAiConversation?(taskId, id): Promise<AiConversation | null>;
saveAiConversation?(taskId, conversation): Promise<void>;   // 追加消息
deleteAiConversation?(taskId, id): Promise<void>;
listAiArtifacts?(taskId): Promise<AiArtifactMeta[]>;
putAiArtifact?(taskId, file: File): Promise<AiArtifactMeta>;
readAiArtifact?(id): Promise<Blob | null>;
deleteAiArtifact?(id): Promise<void>;
```

- 消息流用 `.jsonl`：中断只丢最后一条；历史只追加不重写。
- 孤儿策略（**待定，默认保留**）：任务被永久删除后 AI 数据暂不清理，也不在面板里显示；P2 再提供手动清理。

## 4. 上下文装配（项目级，**已实现**）

实现见 `src/ai/project-context.ts`（`buildAiProjectContext`）。分层预算：

1. system 指令（身份 + 引用来源规则 + 工具协议，内容稳定）；
2. 项目资料消息（历史之前的一条 user 消息）：项目头部（任务标题 / 说明 / 长期描述，长期描述上限 4000 字）；
3. **附件清单**：名称 · id · 类型 · 大小 · 日期 · 目录（只给元数据，二进制永不出本机）；清单按上限裁剪时给出"另有 N 个未列出"；
4. 工作记录：日期倒序全量优先，超出预算的较早记录**折叠为按周摘要**（`foldWorkLogsByWeek`，ISO 周为桶，含条数/字数/逐条首行）；
5. 附件正文：仅通过 §5 的工具按需读取注入；
6. 会话历史：最近 `AI_CHAT_HISTORY_LIMIT = 20` 条（工具调用轮本身不回放，结果消息里已带内容）；
7. **省略必须可见**：文本里明确"另有 X 条较早记录未逐条包含""另有 N 个附件未列出"；
8. 要求 AI 在回答中带来源标记（`[记录 2026-09-18]`、`[附件 name]`），以便"提升"时溯源。

总上限 `AI_PROJECT_CONTEXT_CHARACTER_LIMIT = 24_000`（工具读取另计 30_000）；实现末尾有一段兜底截断，
保证 `characters` 不会越过上限。单测覆盖：超预算折叠、单条即超预算、附件过多、空项目、ISO 周折叠。

## 5. 附件按需读取协议（**已实现**：插件式只读工具 + 提示词工具协议）

参考 DSH 的插件/工具思想：工具是一份**声明式定义**（`name` / 说明 / 参数 schema / 只读标记 / 执行体），
统一注册进一个 registry，模型只看到「目录」，需要正文时再按需调用。落地文件：

| 文件 | 职责 |
|---|---|
| `src/ai/tools.ts` | 工具定义与注册表（`CORE_AI_TOOLS`：`list_attachments` / `read_attachment` / `list_worklogs` / `read_worklog` / `read_project_description`）、参数校验、预算裁剪、统一派发 `executeAiToolCalls`；另含 `toAiToolFunctionSpecs` 供后续原生通道复用同一份定义 |
| `src/ai/tool-protocol.ts` | 工具目录注入系统提示词、围栏块解析 `parseAiToolCalls`、结果回灌文案 `formatAiToolResultMessage` |
| `src/ai/project-context.ts` | 分层上下文装配（见 §4） |

为什么不用 `tools` 字段：DeepSeek 默认模型 `deepseek-reasoner` **不支持 function calling**（`deepseek-chat` 才支持），
所以 P1 走**提示词工具协议**——模型需要正文时只输出一个围栏块（UI 只显示为工具卡片，不进入回答正文）：

```tool-call
{"tool":"read_attachment","arguments":{"attachmentId":"...","maxChars":4000}}
```

- 应用侧校验与执行：参数 schema 校验 → 附件必须属于本项目 → 仅 `kind === "text"` 可读（二进制返回"只能看到清单信息"）
  → 单次 `maxChars`（默认 6000）与每轮总预算 `AI_TOOL_TOTAL_CHARACTERS = 30_000` → 轮数上限 `AI_TOOL_MAX_ROUNDS = 3`。
- 解析刻意宽容：别名围栏（`tool-call` / `tool_call` / `read-request` / `tool`）、缺闭合围栏按到文末处理、
  `{calls:[]}` / `{reads:[]}` / 数组 / `read-request` 简写（只给 `attachmentId`）都能识别；实在读不懂就当普通正文，不静默丢内容。
- 结果作为下一条 user 消息回灌（`kind = "tool-result"` 落盘），刷新后模型仍看得到读过什么；纯前端直连云端不变，**附件原文件永不上传**。
- 一次发送最多 3 轮：达到上限时明确告知用户「可继续追问或缩小范围」，而不是静默截断。
- 原生 function calling 仍列为 P2：registry 与 `toAiToolFunctionSpecs` 已就位，届时只需加一条传输通道，不必重写工具。

### 5.1 上下文与工具的安全边界（已实现）

1. **只读**：`createAiToolRegistry` 拒绝任何 `access !== "read"` 的定义；AI 侧没有任何写库路径（有源码断言）。
2. **每轮留痕**：直发时每轮请求各写一条本地元数据审计；工具调用本身也在会话文件里留 `toolInvocations` 白名单字段
   （`id/tool/title/ok/summary/characters`，不含正文与参数）。
3. **透明**：面板把每次工具调用渲染成卡片（成功了什么、失败原因、多少字），工具结果可展开原文。

## 6. 三条"人为提升"接口 + 起草审批

统一为纯函数 + 控制器方法（**只由用户点击触发，永不自动写库**）：

| 接口 | 落点 | 校验 |
|---|---|---|
| `aiMessageToWorklog(taskId, messageId, { workDate, mode })` | 复用现有 `apply(markdown, "append"\|"replace")` → `saveWorkLog` | 预览 + 替换/追加选择 + `WorkspaceConflictError` 冲突检测 |
| `aiMessageToAttachment(taskId, messageId, { name, folder })` | `backend.putAttachment(taskId, new File([content], name, { type }))` | 20MB / 目录 ≤4 层 / `assertSafeFileName` / 默认 `.md`，文件名与目标目录可改 |
| `aiMessageToArtifact(taskId, messageId, { name })` | `.task-workbench-ai/tasks/<id>/artifacts/` | 同上命名规则；留在 AI 区，不污染附件区 |

- 每次提升写一条**元数据审计**（`at / taskId / conversationId / messageId / target / mode / characters`，**不存正文**），落在 AI 区 `index.json`。
- "AI 起草工作记录"= AI 产出草稿 → 用户在 AI 标签页选日期与替换/追加 → 确认后写入；AI 自身没有任何直接写库能力。

## 7. 已定稿决策

| 决策项 | 结论 |
|---|---|
| 项目粒度 | **单个任务**（一个 Task = 一个项目） |
| AI 存储位置 | 工作区根目录 `.task-workbench-ai/`，按 `taskId` 分键；与 `attachments/` 物理分离 |
| 备份 / 合并 | **会话与产物都不进 ZIP 备份、不参与导入合并**（登记制天然满足，无需 schema 变更） |
| 附件给 AI 的范围 | **先给清单，正文由 AI 通过 §5 的只读工具按需获取**（受预算约束，二进制不读） |
| "程序接口"形态 | **应用内函数 + 控制器方法**，UI 按钮触发；测试/自动化用 `window.__aiArtifactApiForTests` 注入；不做对外 API、不做 MCP 工具调用 |
| 工具/插件形态 | 声明式工具定义 + 单一 registry + 统一派发（§5）；**P1 只允许只读工具**，写工具在注册表构造时就抛错 |
| 入口位置 | 任务工作区**第 4 个标签「AI」**（与 概览 / 工作记录 / 附件 并列） |
| 写回红线 | 默认只复制；写入工作记录 / 加入附件 / 存为产物都必须**预览 + 确认**；AI 对工作区**没有任何写入路径** |
| 云端发送确认 | **默认直发**（TEST-V10-037）；面板常驻「云端直发」标记可一键恢复逐次确认，每轮各写一条本地元数据审计 |
| 孤儿 AI 数据 | 默认保留、不显示；清理策略 P2（待定） |

## 8. 分期与进度

- **P1-a（已完成，TEST-V10-032）**：第 4 标签「AI」+ 多轮会话 + 工作区根目录 AI 存储。
- **P1-b（已完成，TEST-V10-033）**：项目级上下文装配 + 插件式只读工具 + 提示词工具协议 + 附件按需读取。
- **P1-c（待做）**：三条"人为提升"接口（→工作记录 / →附件 / →产物）+ 起草审批 + `artifacts/` 与提升审计（TEST-V10-034/035）。
- **P1-d（待做）**：门禁收口与根目录守卫复验（TEST-V10-036，其中单测/存储纯度/不新增 schemaVersion 的部分已随 P1-a/P1-b 落地）。
- **P2**：AI 产物管理界面、跨任务/文件夹范围问答、PDF/图片抽取、会话导出/导入、提示词模板、**原生 function calling 通道**（registry 与 `toAiToolFunctionSpecs` 已就位）、孤儿数据清理。
- **不做**：AI 自动写库（无人工确认）、key 或会话正文进浏览器存储、把附件原文件发往云端、AI 侧写工具的自动执行。

## 9. 门禁与验收

- 先登记 finding（见 §7 决策落成的 `TEST-V10-032..036`），实施后逐条转成可执行断言。
- **e2e 必须注入 `mock-provider`，禁止真实网络**；新增用例覆盖：会话刷新后仍在、上下文装配内容与省略提示、读取请求被解析且只读文本类、三条提升路径（含工作记录冲突）、取消与错误分类、导入/合并后 AI 数据存活、无本地目录时降级。
- 单测：上下文预算与省略、读取请求解析与预算拒绝、会话 store 往返（`.jsonl` 追加）、提升纯函数与审计字段白名单。
- **不新增 schemaVersion**（AI 数据不入 AppState / 快照 / 备份）；`npm run verify` 五门全绿；视觉基线按新标签页与 AI 面板重采。
- 存储纯度：本地目录模式下断言浏览器存储无会话正文；AI 库仍惰性建立。

## 10. 风险与未决

- **根目录守卫**（§2.6）：新增 `.task-workbench-ai/` 后要确认"缺 `workspace.json` 时根目录有条目即拒写"的语义仍正确，需 e2e 覆盖。
- token 成本（全量记录 + 多轮读取 + 长会话）；`reasoner` 思考链耗时与成本高于 `chat`。
- 外部修改检测不覆盖 AI 区（无 contentHash / entityRevision）→ 跨标签页并发写同一会话时**最后写入者胜**；P1 先做"会话级乐观校验（mtime + 长度）"，完整冲突语义 P2。
- PDF/图片抽取需引入 pdfjs 或外部服务，影响构建体积与 `check:dist` → 推到 P2。
- 纯前端直连第三方 API 的 CORS 风险不变（设置页已有连通性自检）。
