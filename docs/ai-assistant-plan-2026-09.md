# 任务工作台 AI 助手接入方案（2026-09）

> 状态：P0 已实施并提交（TEST-V10-001..004 状态 `fixed`，见 `docs/feedback/registry.json`）；待人工验收与合并。
> 目标：在本地优先的任务工作台内引入 AI，承担「软件内的发布类工作」——把工作记录整理成日报/周报与发布说明、附件要点摘要、任务描述补全——**不破坏「本地目录是运行时唯一业务数据源」这一产品承诺**。
> 分支：`feature/ai-assistant-deepseek`（基于 `deepseek/test-feedback-fixes` @ `69fe2db`）。
> 发布权威仍是 `docs/feedback/registry.json`；本文件只做方案，不构成验收依据。

---

## 1. 现状与约束（已核对）

- 纯前端应用（Vue 3 + Vite），**没有后端**；`package.json` 中无任何 AI/网络 SDK；`index.html` 未设置 CSP。
- 全部业务读写走 `WorkspaceBackend`（`src/workspace-backend.ts:82`），实体为任务、长期描述、工作记录、附件。
- **关键约束**：`AppState.preferences`（`src/types.ts:83`）会被写进 `workspace.json`，并随 `exportSnapshot()` 进入 ZIP 备份（`src/backup.ts`）。→ **API key / 模型配置绝不能放进 `AppState` 或 `Preferences`**。
- 已有可用扩展点：
  - `MarkdownEditorOptions.toolbarExtras`（`src/ui/markdown-editor.ts:16`）：可在「源码/预览」键右侧追加按钮。
  - `WorkspaceController`（`src/ui/workspace.ts:17`）：工作记录与描述的保存、冲突处理都在这里，是 AI 写回的唯一合理入口。
  - `workspace-handle-store.ts:5`（IndexedDB，`STORE_NAME = "settings"`）：可参考的本地配置存储写法。
- `README.md` 明确「本地目录是运行时唯一业务数据源」→ 把内容发到云端必须是**显式授权**。

## 2. 本期范围：只做 DeepSeek 兼容

本期**只实现 DeepSeek 一个通道**，但按 OpenAI 兼容协议实现，未来加其它模型只需扩配置、不动调用代码。

### 线协议（对齐 DSH `packages/llm/llm-deepseek`）

| 项 | 取值 |
|---|---|
| 云端 baseURL | `https://api.deepseek.com`（允许带或不带 `/v1`，读取时归一化） |
| 本地 baseURL | `http://127.0.0.1:11434/v1`（Ollama 跑 DeepSeek 模型） |
| 请求路径 | `POST {baseURL}/chat/completions` |
| 模型发现 | `GET {baseURL}/models`（Bearer 鉴权，失败不阻塞手填模型 id） |
| 默认模型 | **`deepseek-reasoner`**（用户已选定）；可选 `deepseek-chat`（更便宜、无思考链） |
| 流式 | SSE，逐 `data:` 行解析 `choices[0].delta.content`；`reasoner` 额外有 `delta.reasoning_content`，单独折叠展示、不混进正文 |
| 思考控制 | `reasoning_effort` 取 `low`/`high`/`max`；`off` 序列化为 `thinking: { type: "disabled" }` 并**省略** `reasoning_effort`（对拒绝未知取值的网关保持协议拼写有效） |
| 默认思考策略 | `reasoner` 自带思考链：`reasoning_content` 单独折叠展示、**绝不进入日报正文**；UI 需提示其成本与耗时高于 `chat` |
| 错误归类 | 401/403 鉴权、429 限流、5xx 服务端、网络/CORS、模型不存在（各自独立文案） |

引用 DSH 的现成经验可以省掉一轮踩坑：`reasoning_effort: "off"` 这种写法会被部分网关拒绝，必须换成 `thinking.type: disabled`；SSE 分帧用 `eventsource-parser` 而不是手写 `split("\n\n")`。

## 3. 通道选择与云端授权

### 通道

本地与云端**两条都实现，首次使用时强制用户显式选择**（不预选、不默认放行云端）。首次点击 AI 按钮弹出选择：

- `本地模型`：数据不出机器；检测不到端点时给出 `OLLAMA_ORIGINS` 等可操作提示。
- `云端 API`：先展示「数据将发送到 `<baseURL>`」确认文案，再进入配置。

选择结果记入本地配置，之后可在设置中更改。

### 云端确认开关（本次新增）

配置项 `confirmBeforeSend`（仅对云端通道生效；默认值见下）：

| 状态 | 行为 |
|---|---|
| 开 | 每次云端调用前弹出「将要发送的内容」预览（含字符数），可取消 |
| **关（TEST-V10-037 起的默认）** | 直接发送，不逐次拦截 |

> **默认值变更（TEST-V10-037）**：P0 落地时默认「逐次确认」，实际使用中它把多轮对话打断成"每说一句点一次"，
> 用户会习惯性确认，审阅反而失去意义 → 默认改为直发。三条防"静默出数据"的约束一条不减，只是从"关闭时要求"变成"直发时常驻"：

1. ~~二次确认对话框~~ → 面板常驻「云端直发」标记，一点即恢复逐次确认（设置区开关也保留，用户可自行打开）；
2. 界面常驻「云端直发已开启」标记，可一键恢复为逐次确认；
3. 保留本地**最近发送记录**（时间 + 通道 + 模型 + 端点 + 字符数，不含正文与 key），供事后审计；多轮工具读取时**每轮各记一条**。

本地通道默认不拦截，但复用同一个开关（默认关）。

## 4. 模块设计（新增 `src/ai/`）

- `src/ai/provider.ts`：`AiProvider` 契约——`chat(messages, { signal, stream })`、`listModels()`。纯接口，便于 e2e 注入 mock。
- `src/ai/deepseek-provider.ts`：唯一实现，`fetch` + SSE；超时、`AbortSignal` 取消、错误归类。
- `src/ai/config-store.ts`：AI 配置存**独立 IndexedDB 库**（参考 `workspace-handle-store.ts:5`），key 只存本地；提供「仅本次会话」模式；导出与备份**绝不包含**。
- `src/ai/send-log.ts`：最近发送记录（本地、可清空、默认只存摘要）。
- `src/ai/context.ts`：上下文构建。输入 `Task` / `WorkLog` / 附件抽取文本，产出受 token 上限约束的提示包；默认只带「当前任务 + 当前日期」，跨任务或跨日期需用户显式勾选。
- `src/ai/actions/`：一个 AI 工作 = 一个纯函数，输出 **Markdown 建议 + 引用来源**：
  - `summarize-day.ts`：当天工作记录 → 日报 / 发布说明
  - `summarize-range.ts`：区间工作记录 → 周报
  - `digest-attachment.ts`：文本 / PDF 附件要点（PDF 需先抽文本，注意 `MAX_ATTACHMENT_BYTES = 20MB`）
  - `polish-notes.ts`：任务说明 / 描述补全
- `src/ai/ui/`：AI 面板——触发按钮 → 参数（范围 / 模型）→ 流式预览 → 差异对比 → 复制或写入。
- `src/ai/mock-provider.ts`：单测与 e2e 用，确定性输出，**永不联网**。

## 5. 三个落地触点（带锚点）

### 触点 1：工作记录区「AI 整理成日报」
- 入口：`src/ui/workspace.ts:223` / `:265` 创建 `worklogEditor` 时传入 `toolbarExtras`（`markdown-editor.ts:16`），加一个「AI 整理」按钮。
- 数据：`backend.listWorkLogs(taskId)`（`workspace-backend.ts:94`）取当天或区间记录。
- 写回：一律走既有保存路径 `backend.saveWorkLog(...)`（`workspace.ts:159`、`:418`），沿用冲突检测 `WorkspaceConflictError`（`workspace-backend.ts:74`）。
- 交互：流式生成 → 面板内预览（**不直接覆盖编辑器**）→ 默认「复制到剪贴板」；点「写入工作记录」时再选「替换 / 追加」，确认后才落盘。

### 触点 2：附件要点摘要
- `backend.listAttachments` / `readAttachment`（`workspace-backend.ts:101-103`）；文本类直接读，PDF 需抽文本（如需引入 pdfjs，注意构建体积与 `check:dist`）。
- 输出写入工作记录或复制到剪贴板；**默认不上传附件原文件**，只发送用户勾选后抽取的文本。

### 触点 3：任务描述 / 说明补全
- 落点：`Task.notes` / `descriptionMarkdown`（`src/types.ts:41-43`）。
- 写回：`store.dispatch({ type: "set-task-description" })` 或 `set-task-notes`（`types.ts:136`、`:155`），同样先预览后确认。

## 6. 隐私与安全红线

1. key 不进 `AppState` / `Preferences` / `workspace.json` / ZIP 备份 / `dist`（`backup.ts` 的全量快照会带 preferences，必须隔离）。
2. 默认关闭；首次配置时明确提示「数据将发送到 `<baseURL>`」。
3. 云端默认逐次确认（§3 开关），关闭需二次确认 + 常驻标记 + 发送记录。**（TEST-V10-037 起：默认改为直发，改为常驻标记 + 一键恢复 + 逐轮元数据记录）**
4. 不自动上传附件原文件；文本抽取结果同样要在预览中可见。
5. 错误与日志不得回显 key；key 输入框 `type=password`，提供「清除」。
6. 纯前端直连第三方 API 有 CORS 风险（Ollama 需设置 `OLLAMA_ORIGINS`；云厂商不保证）→ 设置页必须做**连通性自检**并给出可读报错文案。

## 7. 与 DSH 的关系（结论）

| 关系 | 可行性 | 结论 |
|---|---|---|
| 前端直接调用 DSH `/api` 当模型网关 | **不可行** | DSH 的浏览器信任栅栏要求 `Host` 为 loopback 或命中 `trustedHosts`，若带 `Origin` 必须等于该 Host，且 `sec-fetch-site: cross-site` 一律拒绝。工作台在 `127.0.0.1:5173`、DSH 在 `127.0.0.1:3080` 属跨域，会被 403。这是设计使然，不是配置问题 |
| 借鉴 `llm-deepseek` 的线协议与踩坑结论 | **推荐** | 本期只做 DeepSeek，正好对齐；`reasoning_effort`/`thinking.type`、SSE 分帧、模型发现等细节直接复用结论（见 §2） |
| 用 `test-support/llm-mock-server` 做故障测试 | **推荐（仅开发期）** | 脚本化 OpenAI 兼容 SSE：stall / 畸形分片 / 429 / 5xx / 正常补全，带种子可复现。只作为开发工具，不进产品依赖；产品 e2e 仍用进程内 mock provider（不联网） |
| 开发流程上用 DSH 编排 | **推荐** | 本次开发可用 DSH 的 goal / subagent 跑「实现 + 独立验收」，正好对应 registry 的"开发与验收分离"规则。属流程关系，不写进产品 |
| 让 DSH 当产品级模型网关 | 可选，属 P2 之后 | 正确形态不是浏览器跨域调 `/api`，而是给 DSH 写插件注册受信任的精确 Fetch 路由，或让工作台同源部署。需要单独评估，不进入 P0 |

## 8. 与现有发布流程对齐（必须）

- 按 `docs/feedback/README.md`：本功能先登记 finding（如 `TEST-V10-0xx`）与验收标准，再实现。
- `npm run verify` 五道门全绿；**e2e 必须注入 `mock-provider`，禁止真实网络请求**。
- 视觉基线 `output/playwright/` 重新采集（新增工具栏按钮与 AI 面板会改变布局）。
- `schemaVersion` 不需要变更（AI 配置不入 `AppState`）。若坚持入档，则需 v6 迁移 + 备份兼容，代价大，**不建议**。

## 9. 分阶段落地

- **P0（一轮）**：
  1. `src/ai/provider.ts` 契约 + `deepseek-provider.ts` 实现 + `mock-provider.ts`。
  2. `src/ai/config-store.ts`（独立 IndexedDB，不入 `AppState` / 备份）+ 首次使用通道选择对话框（`src/components/AppDialogs.vue` 新增一个 `<dialog>`）。
  3. 设置区：`baseURL` / `model` / `key` /「仅本次会话」/「清除」/ 连通性自检 / `confirmBeforeSend` 开关。
  4. `summarize-day.ts` + 工作记录工具栏入口（`toolbarExtras`）+ 流式预览 +「复制」（默认）/「写入工作记录」。
  5. e2e（注入 mock provider）+ 视觉基线重采集 + 登记 finding。
- **P1**：区间周报、附件文本摘要、描述补全、发送记录界面。
- **P2**：多模型/多提供方切换、提示词模板可编辑、可选的跨记录检索问答、DSH 网关插件评估。

## 10. 风险与未决

- CORS 与本地模型可达性；token 成本；大附件文本抽取体积；模型输出质量不稳定 → **一律「预览 + 确认」，永不静默写入**。
- 待确认：
  1. 是否需要本地请求历史（P1 项）。
  2. PDF 文本抽取是否引入 `pdfjs`（构建体积与 `check:dist` 影响）。

## 11. 已定稿决策（评审记录）

| 决策项 | 结论 |
|---|---|
| 开发分支 | `feature/ai-assistant-deepseek`，基于 `deepseek/test-feedback-fixes` @ `69fe2db` |
| 模型范围 | 本期只做 DeepSeek 兼容（云端官方 API + 本地 Ollama），按 OpenAI 兼容协议实现 |
| 默认模型 | **`deepseek-reasoner`** |
| 通道 | 本地与云端都实现，**首次使用强制用户显式选择**，不预选 |
| 云端授权 | `confirmBeforeSend` 开关，~~默认逐次确认~~ **（TEST-V10-037 起默认直发）**；直发时面板常驻标记可一键恢复 + 本地发送记录 |
| AI 结果写回 | **默认只复制到剪贴板**；「写入工作记录」需预览 + 确认 |
| 配置存放 | 独立 IndexedDB，**不进入 `AppState` / `workspace.json` / ZIP 备份** |
| 发送记录 | 只存元数据（时间/通道/模型/端点/字符数/任务标识），**不存正文与 key**（浏览器存储纯度门禁是硬约束） |
| 初始化时机 | 侧栏「AI 助手」展开时才建立 AI 数据库（惰性），不使用 AI 的会话不留痕 |
| e2e | 必须注入 mock provider，禁止真实网络请求 |
| 与 DSH | 前端不直连 DSH `/api`（跨域被 403）；借鉴其 DeepSeek 线协议、用其 mock server 做开发期故障测试、开发流程用 DSH 编排 |

## 12. 验收标准（对应 registry finding）

登记位置：`docs/feedback/registry.json`（发布门槛唯一权威）。本表是规划期验收目标，实施后须逐条转成可执行断言（单测 / e2e / 视觉基线）。

### TEST-V10-001 · 通道配置与凭据隔离（P0，enhancement）
1. 首次点击 AI 按钮必须出现通道选择（本地 / 云端）；**未选择前不发起任何网络请求**。
2. 选择云端时展示「数据将发送到 `<baseURL>`」确认；选择本地且端点不可达时给出可操作排查提示（含 `OLLAMA_ORIGINS`）。
3. 配置（含 key）写入独立 IndexedDB；`workspace.json`、`exportSnapshot()` 产出的 ZIP、`dist/` 中**均不含** key 或模型配置（单测 + 文本扫描断言）。
4. key 输入框为 `type=password`，可清除；错误信息与日志不回显 key。
5. 单测覆盖 config-store 读写、「仅本次会话」模式、清除。
6. **惰性初始化**：未展开侧栏「AI 助手」时不得创建任何 AI 浏览器数据库（保持存储纯度门禁通过）。

### TEST-V10-002 · 云端发送确认开关（P0，enhancement）

> 默认值已被 TEST-V10-037 改为「直发」；以下保留为开关**打开时**的验收标准。

1. 开关打开时（默认为关）：云端每次调用前弹出内容预览（含字符数）；取消时用 mock provider 断言**零请求**。
2. 处于直发状态时，AI 面板常驻「云端直发」标记，点击即恢复逐次确认。
3. 如实说明：P0 计划里写的「关闭开关时二次确认对话框」在实现中**未落地**，防"静默出数据"由常驻标记 + 每轮本地元数据记录（时间/通道/模型/端点/字符数/任务标识，不含正文与 key）承担；TEST-V10-037 已把这条口径写进 registry。
3. 关闭状态下每次云端调用写入本地发送记录（时间、通道、模型、端点、字符数与任务标识，**不含正文与 key**），可查看、可清空。
   - 原因：仓库契约要求浏览器存储不含业务数据（e2e「local workspace writes keep browser storage free of business data」是硬门禁），发送记录不得保存工作记录正文的任何片段。
4. 本地通道默认不拦截，但复用同一开关。

### TEST-V10-003 · 工作记录「AI 整理成日报」（P1，enhancement）
1. 工作记录工具栏出现「AI 整理」按钮；点击后按当前任务与日期取记录并流式生成。
2. 流式解析 `delta.content` 与 `delta.reasoning_content` **分离**；思考链折叠展示，不进入正文。
3. 默认「复制到剪贴板」；「写入工作记录」需选择替换 / 追加并确认后才调用 `saveWorkLog`，沿用既有 `WorkspaceConflictError` 冲突检测。
4. 生成期间可取消（`AbortSignal`）；失败按鉴权 / 限流 / 网络 / 模型不存在分类给出可读文案。
5. e2e 用 mock provider 覆盖：正常流式、取消、写入确认、复制。

### TEST-V10-004 · 测试隔离与门禁（P1，process）
1. e2e 全流程不发起真实网络请求（注入 mock provider + 拦截断言）。
2. `npm run verify` 五道门全绿；视觉基线按新 UI 重采集。
3. 单测不依赖 DSH 或任何外部进程。

## 13. 真实端点验收

自动化门禁全部走 mock，真实线协议需要单独跑一次：

```powershell
$env:DEEPSEEK_API_KEY="sk-xxx"; npm.cmd run ai:smoke
```

`scripts/ai-smoke.mjs` 复用产品同一套 `src/ai/*` 代码，依次检查：模型发现、真实流式生成（正文与思考链计数）、思考链未混入正文、`AbortSignal` 取消归类为 `aborted`、错误 key 归类为 `auth`。它**不进入 `npm run verify`**（CI 无密钥，且验证流程不应发起真实网络请求）。

已用 DSH 的 `packages/test-support/llm-mock-server`（脚本化 OpenAI 兼容端点，`reasoning_success` + `stall`）在本机验证过该脚本的 HTTP/SSE 路径：5/5 通过。

界面侧人工验收清单：

1. 侧栏展开「AI 助手」→ 通道选「云端 DeepSeek API」→ 填 key → 保存 → 点「测试连通性」，应显示发现的模型数或可读错误。
2. 打开任一待办任务 → 工作记录 → 点工具栏「AI 整理」：默认应弹出「确认发送内容」预览（含字符数），取消则**不发起任何请求**。
3. 确认后观察流式输出；`deepseek-reasoner` 的思考过程应折叠在「思考过程」里，不出现在正文。
4. 点「复制」应写入剪贴板；点「写入工作记录」应把结果追加/替换到当前记录，且保存状态回到「已保存」。
5. 回侧栏关掉「云端逐次确认」，再整理一次：应直接生成不再询问，且「最近发送」只出现一条元数据记录（无正文、无 key）。
