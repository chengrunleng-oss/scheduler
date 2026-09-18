# DSH 持久化插件与外部应用集成：只读源码调研报告

调研对象：`C:\Users\GS\Desktop\workspace\agent\deepseek-harness\`（下称 checkout 根）。所有路径均相对 checkout 根。仅阅读，未修改任何 checkout 文件，未运行构建/测试。

一句话结论：DSH 是"全插件 Cordis harness"，一切能力都是 `cordis.yml` 里的一行插件；**持久化插件 = 一个声明了 `dsh.bundle` 的 npm 包 + profile 的 `dsh.profile.bundles` 列表**；**外部应用驱动对话的现成入口是 `packages/sdk`（stdio JSON-RPC）、`packages/acp`（自动化 ACP）、`--profile headless`（一次性任务）三选一**，而不是 HTTP API（`/api` 被浏览器会话 cookie 与 Host/Origin 信任栅栏锁住）。

---

## 1. 插件体系总览

**要点结论**

1. DSH 没有特权内核：模型适配器、工具注册表、会话日志、agent loop 本身都是插件，全部可从配置替换（`docs/architecture.md:11-13`）。
2. 最基础的"插件"就是一个导出 `apply(ctx)` 的 TypeScript/JavaScript 模块；三种形态：函数式、对象式、`extends Service` 的类式（`docs/user/develop/basic/index.md:17-27,105-138`）。
3. 面向"分发/安装"的形态有两层：**bundle**（提供一层 `cordis.patch.yml` 配置的 npm 包）与 **profile**（`$DSH_HOME/profiles/<name>` 下的组合目录，声明它叠加哪些 bundle）（`docs/user/develop/basic/publish.md:11-16`）。
4. **Plugin Manager**（`packages/boot/plugin-manager`）是"持久化"的执行者：不手改配置即可启停 profile 插件行、安装/移除外部 bundle；改动对这一 profile 的**所有 session** 生效并跨 session 持久（`packages/boot/plugin-manager/README.md:14,31-40`）。
5. **Creator mode** 不是另一种插件运行时，而是一个 agent preset（`cordis` preset），它给 agent 装上 `plugin_manager` 工具 + `cordis_inspect_*` 只读运行时检查工具 + 技能，让 agent 自己写并安装持久 bundle（`packages/preset/agent-presets/presets/cordis/agent.cordis.yml:1-4,260-283`）。
6. **Cordis 生成式插件**（dynamic package）是另一条路：`ctx.dynamicCordisRunner` 在 `node:vm` 里跑 host 半、在浏览器页里跑 client 半；定义是 session 级、进程内、重启即消失，**不持久**（`packages/extensions/cordis-host-runner/README.md:12,46-50`）。
7. 其余各族是"能力接缝"而非插件形态：`packages/hooks`（复用 Claude Code/Codex hooks.json）、`packages/webhook`（认证外部事件 → 建 Session）、`packages/mcp`（外部 MCP server 工具 → `ctx.tools.register`）、`packages/sdk`（跨进程驱动）、`packages/api`（浏览器↔Host Remote 层）、`packages/attachment`、`packages/deliverables`、`packages/workspace`、`packages/session`。
8. `packages/extensions` 组本身只提供"运行时自省 + 进程内 runner + 历史卡片"，持久安装交回 Plugin Manager（`packages/extensions/README.md:12`）。

**证据**

插件最小形态与三种形态：

```ts
// docs/user/develop/basic/index.md:17-27
export const name = 'my-plugin'

export function apply(ctx: Context) {
  // Register capabilities here.
}
```

```ts
// docs/user/develop/framework/service.md:41-49
export default class MetricsService extends Service {
  static inject = ['llm']  // A service may depend on other services.
  constructor(ctx: Context) {
    super(ctx, 'metrics')  // 'metrics' is the service name.
  }
```

bundle 与 profile 是两个不同的 manifest（`docs/user/develop/basic/publish.md:13-16`）：

```
13: - A **bundle** is an npm package that ships a configuration layer. Its manifest declares `dsh.bundle`...
14: - A **profile** is a directory under `$DSH_HOME/profiles/<name>` describing one runnable composition...
16: A bundle is what you author and distribute; a profile is what a user boots with `dsh --profile <name>`. Nothing is both.
```

各族定位（摘要式引用）：

| 形态 | 定位 | 面向谁 | 证据 |
|---|---|---|---|
| Cordis 函数/类插件 | 一切能力的原子 | 所有插件作者 | `docs/user/develop/basic/index.md:17-27` |
| bundle + profile | 分发与组合 | 部署者/插件作者 | `docs/user/develop/basic/publish.md:11-16` |
| Plugin Manager | 持久启停/安装 bundle | 用户 + Creator agent | `packages/boot/plugin-manager/README.md:14,31` |
| Creator mode（`cordis` preset） | 让 agent 自写自装持久插件 | agent | `packages/preset/agent-presets/presets/cordis/agent.cordis.yml:260-283` |
| dynamic Cordis（生成式） | vm/浏览器内的临时包 | agent、浏览器面板 | `packages/extensions/cordis-host-runner/README.md:12,48-50` |
| `packages/hooks` | Claude Code/Codex hook 桥 | 已有 hook 配置的用户 | `packages/hooks/README.md:12,27-29` |
| `packages/webhook` | 认证外部事件 → 普通 Session | 程序化规则作者 | `packages/webhook/README.md:12,27-28` |
| `packages/mcp` | 外部 MCP server 工具 | 部署者 | `packages/mcp/README.md:12` |
| `packages/sdk` | 跨进程驱动整个 runtime | 外部应用 | `packages/sdk/README.md:12` |
| `packages/api` | Client→Host 类型化 Remote 层 | GUI/前端 | `packages/api/README.md:12,29-35` |
| `packages/attachment` | 不可变二进制附件 | 任何注入二进制的调用方 | `docs/subsystems/attachment.md:5` |
| `packages/deliverables` | 一轮交付物（present + 变更） | 客户端展示 | `packages/deliverables/README.md:12,27-28` |
| `packages/workspace` | 目录实体注册表（可选、对模型不可见） | GUI | `docs/subsystems/workspace.md:5` |
| `packages/session` | append-only 事件日志 | 全部 | `AGENTS.md:50`；`docs/architecture.md:119-127` |

`packages/extensions` 组内分工：

```
packages/extensions/README.md:25-30
25: | Package | Role | ctx key |
27: | [`tool-cordis`](tool-cordis/README.md) | Two read-only tools for runtime API discovery | registers on `ctx.tools` |
28: | [`cordis-host-runner`](cordis-host-runner/README.md) | Host half ... | provides `ctx.dynamicCordisRunner` and `ctx.cordisInspect` |
29: | [`cordis-client-runner`](cordis-client-runner/README.md) | Browser half ... | client face; provides browser `ctx.dynamicCordisRunner` |
30: | [`ui-cordis`](ui-cordis/README.md) | Browser panel and historical lifecycle tool cards | client face; registers slots |
```

---

## 2. 写一个持久插件的完整流程

**要点结论**

1. 插件源码位置无强制要求：`--patch` overlay 里 `insert` 一行、`name` 写**绝对路径**（指向 `.ts` 源文件）即可在 `dsh web` 里加载（`docs/user/develop/basic/index.md:48-64`）。但**要"持久"就必须成为 bundle 并装进 profile**。
2. 清单格式由 `package.json` 的 `dsh` 字段承载，共三类角色可并存：`dsh.bundle.patch`、`dsh.profile.bundles`、`dsh.client`（`packages/util/package-manifest/src/types.ts:27-77`）。
3. 声明"我提供的服务"用 `extends Service` + `super(ctx, 'name')` + `declare module '@deepseek-ai/cordis' { interface Context { name: X } }`；消费服务用 `inject = ['name']`（`docs/user/develop/framework/service.md:32,41-53,72-76`）。
4. 注册工具用 `ctx.tools.register(defineTool({...}))`，并 `inject = ['tools']`；schema 自动进入 prompt 装配（`docs/user/develop/basic/tool.md:12-33`；`docs/cookbook/extension-cookbook.md:115`）。
5. 注册客户端 UI 需要两件事：`package.json.exports["./client"]` 指向浏览器 bundle、`dsh.client` 声明 `platform: "web"` + `inject`（包名依赖，非 Cordis 注入）；浏览器半在 `apply(ctx)` 里用 `ctx.slots.register(...)` 落位（`packages/client/ui-goal/package.json:16-41`；`packages/client/ui-goal/src/client/index.ts:52-66`）。
6. 安装/启用：`dsh plugin --profile <name> add <pkg>`（把余下参数原样转发给 profile 目录下的 pnpm），包声明了 `dsh.bundle` 时 dsh 会把 bundle 追加进 `dsh.profile.bundles`；`remove` 同时删依赖与层（`docs/user/develop/basic/publish.md:77-110`；`apps/cli/src/args.ts:171-183`；`apps/cli/src/plugin.ts:12-19`）。
7. `dsh web` 加载链：profile 的 bundle 层（`dsh-base` → `dsh-web-app`）→ profile 自己的 `cordis.patch.yml` → `$DSH_HOME/cordis.patch.yml` → 各 `--patch`；后者按行覆盖，**patch 是整块替换 `config`，不是深合并**（`docs/architecture.md:27`；`docs/user/develop/basic/publish.md:112-126`）。
8. **Creator mode 与手写包的区别**：Creator mode 只是把"写包 + 用 `plugin_manager` 装包"的能力交给 agent；产物仍是一个普通 bundle，走同一条 profile 安装路径。区别在权限与启动方式，不在插件格式。dynamic Cordis 包才是真不同的东西——它不落盘、不持久。

**最小可用骨架（综合上述已引用示例得出，非 checkout 内现成文件）**

Host-only 最小持久插件（纯 JS，无需构建，对应 `docs/user/develop/basic/publish.md:26-62`）：

```
dsh-hello-plugin/
├── package.json
├── cordis.patch.yml
└── index.js
```

```json
// package.json —— 对照 docs/user/develop/basic/publish.md:35-43
{
  "name": "dsh-hello-plugin",
  "version": "0.1.0",
  "type": "module",
  "main": "index.js",
  "files": ["index.js", "cordis.patch.yml"],
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

```yaml
# cordis.patch.yml —— 对照 packages/bundle/acp-app/cordis.patch.yml:12-21
- insert:
    - id: hello
      name: dsh-hello-plugin
```

```js
// index.js —— 工具插件骨架，defineTool 用法见 docs/user/develop/basic/tool.md:18-33
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'hello-plugin'
export const inject = ['tools']

export function apply(ctx) {
  ctx.tools.register(defineTool({ /* name/description/parameters/output/execute */ }))
}
```

带浏览器半的最小骨架（对照 `packages/client/ui-goal`）：Host 半可以是空 `apply()`，只是为了让插件出现在 host 的 `cordis.yml`/Loader 里；浏览器半经 `exports["./client"]` 交付。

```json
// package.json —— 对照 packages/client/ui-goal/package.json:16-41
"exports": {
  ".":        { "types": "./lib/types/index.d.ts", "default": "./lib/index.js" },
  "./client": { "types": "./lib/types/client/index.d.ts", "default": "./lib/client.js" }
},
"dsh": {
  "client": {
    "inject": ["@deepseek-ai/dsh-api-remotes", "@deepseek-ai/dsh-client-ui-conversation", "..."],
    "platform": "web"
  }
}
```

```ts
// src/index.ts —— 对照 packages/client/ui-goal/src/index.ts:1-9
/** Host plugin body — no host-side behavior for this surface plugin. */
export function apply(): void {}
```

```ts
// src/client/index.ts —— 对照 packages/client/ui-goal/src/client/index.ts:52-66
export const inject = ['slots', 'remote', 'remote.goals', 'locale']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register('goal', { zh, en }), 'ui-goal: dictionaries')
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'goal',
    order: 10,
    locale: 'NS',
    inject: (sessionId) => ({ /* callbacks closing over ctx.remote.* */ }),
  }, GoalDock))
}
```

清单权威类型：

```ts
// packages/util/package-manifest/src/types.ts:51-61
export interface DshBundleManifest {
  /** Patch file path relative to the declaring package root. */
  patch: string
}
export interface DshProfileManifest {
  /** Ordered bundle layer list, using installed package names. */
  bundles?: string[]
}
```

```ts
// packages/util/package-manifest/src/types.ts:63-70
export interface DshClientManifest {
  /** Client platform identifier; the Web consumer selects `web`. */
  platform: string
  /** Informational package-name dependencies, not Cordis service injection. */
  inject?: string[]
  /** Boot phase-one registration barrier; absent means the shared application batch. */
  immediately?: boolean
```

web bundle 的实际声明：

```json
// packages/bundle/web-app/package.json:36-40
"dsh": {
  "bundle": {
    "patch": "./cordis.patch.yml"
  }
},
```

Creator mode 装载的正是持久管理工具：

```
packages/preset/agent-presets/presets/cordis/agent.cordis.yml:260-283
260: - id: tool-cordis
261:   name: '@deepseek-ai/dsh-tool-cordis'
...
282: - id: tool-plugin-manager
283:   name: '@deepseek-ai/dsh-plugin-manager/tools'
```

dynamic 包不持久：

```
packages/extensions/cordis-host-runner/README.md:48-50
48: ### What happens to definitions
50: Definitions are session-scoped and process-local: other sessions read them as absent, and restart clears them.
```

---

## 3. 双半结构：host 半与 client 半

**要点结论**

1. **host 半**是一个普通的 Node 侧插件行（`cordis.yml` 里的一行，Loader 加载）；**client 半**是浏览器 bundle，通过 `package.json` 的 `dsh.client` 声明被扫描进 `window.__DSH_BOOT__` 启动图，由浏览器侧 Cordis 加载（`docs/subsystems/client-modules.md:5,58-70,77`）。
2. 两者**不共享内存**，通信只有两条：Typert Remote（一元调用，`POST /api/<namespace>/<method>`）与 Remote stream（`/api/remote.mux` WebSocket）；另有被 allowlist 的宿主事件转发到浏览器（`ctx.remote.$on()`）（`docs/api-gateway.md:121`；`packages/client/connection/README.md:30`；`docs/subsystems/web-client.md:32`）。
3. 浏览器侧调用宿主能力用生成的具体方法 `ctx.remote.<namespace>.<method>`（普通对象函数，不是 Proxy），会话级作用域用 `agentCtx.remote.<namespace>`（`docs/api-gateway.md:58`）。
4. 宿主侧暴露能力只需给方法加 `@Remote`/`@RemoteScope` 装饰器，并让服务 `extends TypertRemoteService`；未标注的方法不进客户端类型、也不能被调用（`docs/api-gateway.md:9,15,30-53`）。
5. UI 落位靠 **slot**：`ctx.slots.register({name, id|key, order, locale, inject}, Component)`；往别人拥有的 slot 里贡献必须先 `ctx.slots.inject(key, cb)`（`docs/subsystems/slots.md:17,19-42`）。
6. 组件**拿不到 `ctx`**：可用的输入是 owner props、注册时的 `inject` 工厂返回值、声明的 store、locale `t`（`docs/subsystems/slots.md:60-75,99-105`）。
7. 一个"在 GUI 显示面板 + 访问宿主能力"的插件需要 4 部分：① host 行（可空 `apply`）；② `dsh.client` + `exports["./client"]` 的浏览器 bundle；③ 往某个已声明 slot 注册组件；④ 提供 `@Remote` 方法的宿主服务 + 该 Remote 被 `api-remotes` 选中装配。
8. 若要"新开一个面板区域"，只有**拥有该渲染位置的组件**才能 `declare` 新的子 slot；第三方包只能等待 + 注册（`docs/subsystems/slots.md:185`）。

**证据**

浏览器启动：宿主把启动图写进 `window.__DSH_BOOT__`，浏览器侧 Cordis 建立每个 graph entry：

```
docs/subsystems/web-client.md:22-24
22: The Host writes the composed `WebBootGraph` to `window.__DSH_BOOT__` and installs the browser module-loader facade before parser-preloaded scripts execute.
24: The Web boot kernel creates the module system, prefetches `immediately` entries, mounts the vendored Cordis Loader, and creates every graph entry.
```

扫描规则：

```
docs/subsystems/client-modules.md:77
77: A package joins the table by declaring `dsh.client` (`platform: 'web'`, optional `inject` edges, optional `immediately`) in its package.json and exporting its built bundle at `exports["./client"]`.
```

一元调用落地为 HTTP：

```
docs/api-gateway.md:121
121: Remote calls use the Connection's `/api` route. The Client Remote calls `connection.rpc.call('/api', '<namespace>/<method>', { args }, signal)`; the HTTP carrier maps this to `POST /api/<namespace>/<method>`, with a payload containing only a named `args` object.
```

浏览器半调用宿主方法的真实代码：

```ts
// packages/client/ui-goal/src/client/index.ts:88-99
      inject: (sessionId): GoalBarInjected => {
        const binding = sessions.binding(sessionId)
        if (binding === undefined) throw new Error(`ui-goal: session "${sessionId}" is unavailable`)
        const goalActivation = createGoalActivationSource({
          projection: binding.session.projections.faceOf('goal') as HostObservable<...>,
          session: binding.session,
          getGoal: () => ctx.remote.goals.get(sessionId),
          subscribeActivation: listener => ctx.remote.$on('goal/activation-changed', (event) => {
```

slot 注册与 inject 面：

```ts
// docs/subsystems/slots.md:32-41
export const inject = ['slots']

export function apply(ctx: Context): void {
  ctx.slots.inject('conversation.session.header.actions', () =>
    ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'review',
      order: 100,
    }, HeaderAction))
}
```

浏览器侧 Cordis 上下文注入（`inject` 含 `slots`/`remote`/`remote.goals`/`locale`）：

```
packages/client/ui-goal/src/client/index.ts:52
52: export const inject = ['slots', 'sessions', 'remote', 'remote.goals', 'locale', 'uiConversation']
```

---

## 4. 与外部应用集成的机制

**要点结论**

1. **可编程入口共四类**：① `packages/sdk`——外部进程 spawn `dsh --profile sdk`，走 stdio JSON-RPC；② `packages/acp`——`dsh --profile acp`，标准 ACP over stdio；③ `--profile headless`——一次性任务 + `--json` 事件流；④ 插件化集成——自己写 Cordis 插件监听事件、调 `ctx.agents`。
2. **(a) 喂上下文**：SDK 的 `session/prompt` 接受文本 + durable content + 内联图片块（服务端先落成 attachment 引用）；ACP 的 `session/prompt` 接受 text / resource link / 图片；插件内用 `agent.inject()` 或 `followup(createUserMessage(...))`。
3. **(b) 在指定目录工作**：`sessionController.create({ cwd })` 接受绝对 `cwd`（或 `workspaceId`，二者互斥），空则退回 `process.cwd()`；SDK 的 `initialize` 携带 workspace cwd；ACP `session/new` 要求绝对 workspace 并在发布前校验；webhook 规则要求绝对 `workspacePath`。
4. **(c) 拿回产出**：durable 事件流（SDK `session.event` / ACP `session/update` / Remote `follow`+`page`）；结构性产出有两类专用事件——`present` 工具写的 log-only `deliverables/presented`，与 turn 结束写的 `workspace/changes`（+ Host 侧 `workspaceChanges.summary/diff`）；文件本体可经 `workspaceFiles.read/readAll`、`GET /api/file?path=`、或 session 日志 ZIP 导出取回。
5. **(d) 发起一轮对话**：**有现成的外部驱动 API**——SDK `DeepSeekHarness.run()`（queued prompt → 等到 whole-agent idle → 返回 `finalResponse`）与低层 `HarnessClient.prompt()`；ACP `session/prompt`；headless 一次性运行；插件内 `agent.followup()/steer()`；webhook 规则可直接建 Session 并投递初始消息。
6. **不要指望用 HTTP 驱动**：`/api` 的每个方法都要求一个浏览器会话（launch token 只在 `GET /?token=...` 上被接受并换取签名 cookie），且先过 Host/Origin 信任检查；文档没有给非浏览器程序化认证路径。
7. SDK 的缺口是明确的：无 per-session close、无 prompt-cancel、无 per-prompt 结果；创建出来的 agent 活到进程退出。要中途放弃只能关闭 runtime 进程。
8. 事件订阅点（外部应用最关心的）：`session/event`（durable 事实）、`agent/status`、`agent/assistant-stream`（瞬时 token 帧）、`tools/*`、`agent/pre-step`/`agent/request`/`agent/turn-stopping`。

**证据**

SDK 高层 API（推荐的"外部驱动一轮对话"）：

```ts
// packages/sdk/client/README.md:36-45
await using harness = new DeepSeekHarness({
  profile: 'sdk',
  patches: ['./automation.cordis.yml'],
  provider: 'deepseek-official',
  model: 'deepseek-v4-flash',
  reasoningEffort: ReasoningEffortId('max'),
  maxTokens: 49_152,
})
const result = await harness.run('say hi')
console.log(result.finalResponse)
```

```
packages/sdk/client/README.md:48
48: ... `start()` memoizes the bounded `initialize` handshake, which carries the workspace cwd, provider/model route, ... `run(input, { sessionId?, onNotification? })` accepts text or `SdkPromptContentBlock[]`; an inline raster block carries canonical base64 plus `mimeType` and becomes a durable attachment inside the runtime. The call owns one activity interval: it queues the prompt, waits until its message id appears in a durable inbox receipt, then collects through the next whole-agent `idle`. It returns `RunResult { sessionId, finalResponse, events, notifications }` ...
```

SDK 线协议方法表：

```
packages/sdk/protocol/README.md:40-46
40: | client→server | `initialize` | `InitializeParams` → `InitializeResult` |
41: | client→server | `session/prompt` | `SessionPromptParams` → `SessionPromptResult` (durable enqueue receipt) |
42: | client→server | `shutdown` | no params → `{}` |
43: | server→client | `session.event` | `SessionEventNotification` (every session in the runtime, unfiltered) |
44: | server→client | `session.status` | `SessionStatusNotification` (whole-agent `running`/`idle` transition) |
45: | server→client | `subagent.started` | `SubagentStartedNotification` |
46: | server→client | `subagent.finished` | `SubagentFinishedNotification` (in-process runs only) |
```

ACP 自动化入口：

```
packages/acp/acp/README.md:64-71
64: | `initialize` | Stable ACP v1 plus `session/list`, `session/resume`, `session/close`, and Streamable HTTP MCP support ... |
66: | `session/new` | A fresh persistent agent whose absolute workspace and stdio or HTTP MCP servers are validated before publication ... |
68: | `session/resume` | A persisted inactive session whose canonical workspace is verified before composition ... |
71: | `session/prompt` | Ordered text, resource links, and supported images, one prompt at a time per session; settlement follows Agent idle and ordered update delivery. |
```

headless 一次性：

```
packages/bundle/headless/README.md:32-36
32: ```sh
33: dsh --profile headless "run the tests"
34: ```
36: The agent works through the task, streams each non-empty provider reasoning delta to stderr ... then prints the final answer on stdout and exits.
```

cwd 的创建入口：

```ts
// packages/api/session-controller/src/commands.ts:87-101
  async create(request: SessionCreateRequest): Promise<SessionCreateValue> {
    if (request.workspaceId !== undefined && request.cwd !== undefined) {
      throw new RemoteError('gateway/bad-request', 'session.create accepts workspaceId or cwd, not both', {})
    }
    const sessionId = request.sessionId ?? brandString<SessionId>(`session-${randomUUID()}`)
    ...
    const cwd = workspace?.path ?? request.cwd ?? this.defaultCwd
```

默认 cwd 就是进程 cwd：

```ts
// packages/api/session-controller/src/index.ts:124
    this.commands = new SessionCommandController(ctx, this.agents, process.cwd())
```

Remote 层可用的会话动词（含流）：

```ts
// packages/api/session-controller/src/index.ts:244-247, 346-350, 388-403
  @Remote('create')
  create(request: SessionCreateRequest): Promise<SessionCreateValue> { return this.commands.create(request) }
  @Remote('prompt')
  prompt(request: SessionPromptRequest, signal: AbortSignal): Promise<SessionPromptValue> { ... }
  @Remote('page')
  page(request: SessionPageRequest, signal: AbortSignal): Promise<SessionPage> { ... }
  @Remote({ mode: 'stream' })
  follow(request: SessionFollowRequest, signal: AbortSignal): AsyncIterable<SessionFollowFrame> { ... }
```

`/api` 的信任栅栏（外部 HTTP 客户端的硬门槛）：

```
packages/client/connection/README.md:37
37: Every Host RPC method and WebSocket stream requires one browser session; there is no method-specific loopback tier. Each process mints a random launch token. `dsh-web-app` prints and opens the ordinary root URL with `?token=...`; `frontend-static` delegates root and index requests to `ctx.connection.authorizeIndex`, which accepts that token only on `GET /`, writes an authority-bound signed cookie, and redirects to clean `/`.
```

```
packages/client/connection/README.md:41
41: Before authentication, every request still passes `src/api-request-trust.ts`. Its `Host` must be loopback or match a `trustedHosts` entry ... A failed Host/Origin check returns 403, while a trusted but unauthenticated request returns 401.
```

webhook 是"外部事件 → 由 DSH 建会话"的现成机制：

```
docs/subsystems/webhook.md:27-29
27: A non-null result is snapshotted before asynchronous preflight. The runtime validates permission and agent presets, resolves or creates the canonical Workspace, creates an Agent whose Session cwd equals the Workspace path, mounts the selected agent preset before publication, and durably attaches the Session before applying permission, title, and the initial follow-up.
29: The follow-up is a normal durable user-role message with `source.kind: "webhook"` and the provider, source, delivery, and rule identifiers.
```

插件内驱动 agent 的写法：

```ts
// docs/cookbook/extension-cookbook.md:57-60
  onUserInput(text => ctx.agents.get(brandString<SessionId>('client-session'))?.followup(createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  })))
```

特征 → 机制映射（含事件订阅点）：

```
docs/cookbook/extension-cookbook.md:106
106: | Hook system (user + project level) | listeners on `agent/created`, `agent/pre-step`, `agent/request`, `tools/pre-execute`, `tools/post-execute`, and `agent/turn-stopping`; ...
docs/cookbook/extension-cookbook.md:128
128: | UI (GUI; CLI emits JSONL) | listen to `agent/assistant-stream` for live chunks and `session/event` for durable settlements, boundaries, and tool activity; input → `followup()` |
```

SDK 的明确缺口：

```
packages/sdk/server/README.md:125-126
125: - **The wire has no per-session close or prompt-cancel method** — SDK-created agents remain live until process shutdown.
126: - **There is no per-prompt result** — `MessageId` identifies inbox admission only; clients that own an automation interval must define and observe that interval themselves.
```

---

## 5. "附件"（attachment）与"交付物"（deliverables）语义

**要点结论**

1. **attachment 是二进制对象的不可变、内容寻址存储**，与 session 日志分离：生产者把字节交给 `ctx.attachments`，服务在对象持久化**之后**才发布引用；session 事件里只放引用与元数据，绝不放 base64、临时路径或 URL（`docs/subsystems/attachment.md:5`）。
2. 本地后端落盘在 `$DSH_HOME/attachments/v1`，请求态缓存另在 `$DSH_HOME/cache/attachments/...`（`packages/attachment/attachment-local/src/index.ts:175-177`）。
3. 引用类型是 `ImageAttachmentRef`（仅光栅 PNG/JPEG/WebP/GIF）与 `FileAttachmentRef`（逐字节原样、无准入限制）；`AttachmentId` 是不透明 branded string，消费者不得解析或据此拼路径（`docs/subsystems/attachment.md:13,20-44,261-270`）。
4. 外部内容成为会话附件有三条现成入口：RPC `fileUploads.upload`（base64 → staged receipt → prompt 绑定）、`ctx.attachments.admitEncodedFile/saveFile/saveFileStream`、以及 SDK/ACP 内联图片块（由协议适配器调用同一 admission）。
5. **deliverables 是"一轮结束时交给用户什么"的记录，只给客户端读，不进模型上下文**：一类是 `present` 工具声明的文件（log-only 事件 `deliverables/presented`），另一类是 `workspace-changes` 记录的 turn 内改动（log-only 事件 `workspace/changes` + Host 内存态汇总服务）。
6. `present` **不复制内容**：只记 `path` + 可选 `description`；文件必须已存在且是**当前源文件**，用户打开的是源路径；工具要求会话有 workspace 且 turn 处于打开状态。
7. 外部读取路径：`present` 声明从 session 日志事件读；turn 改动从 `workspaceChanges.summary(sessionId, seq)` / `.diff(...)` 读（Host 内存，Session 释放后消失，重启后历史 turn 无卡片）；文件字节走 `workspaceFiles` 或 `GET /api/file?path=`；整会话可 ZIP 导出。
8. 附件不会被自动删除（引用感知 GC 被明确推迟），所以外部应用不能假设"会话删了附件就没了"。

**证据**

attachment 的定位与"先落盘再发引用"：

```
docs/subsystems/attachment.md:5
5: The attachment seam separates binary image and generic-file ownership from the session log. A producer gives bytes to [`ctx.attachments`](#ctxattachments--attachmentstore-abstract-seam); the service publishes an immutable content-addressed reference only after the object is durable. Session events and model-visible attachment blocks contain that reference and metadata, never a browser object URL, host temporary path, provider URL, or base64 payload.
```

落盘位置：

```ts
// packages/attachment/attachment-local/src/index.ts:173-177
  constructor(ctx: Context, config: Config) {
    super(ctx)
    const dshHome = resolveDshHome(config.dshHome)
    this.root = join(dshHome, 'attachments', 'v1')
    this.cacheRoot = dshCachePath({ dshHome }, 'attachments')
```

读取服务方法：

```
docs/subsystems/attachment.md:234-243  (saveImage / readImage)
243: abstract readImage(ref: ImageAttachmentRef, signal?: AbortSignal): Promise<StoredImageAttachment>
docs/subsystems/attachment.md:261-270  (saveFile / saveFileStream)
280: async *readFileStream( ref: FileAttachmentRef, signal?: AbortSignal, ): AsyncIterable<Uint8Array>
288: fileHostPath(ref: FileAttachmentRef): string | undefined
```

外部上传路径（Remote）：

```
docs/subsystems/attachment.md:323
323: @Remote('upload') upload(agent: Agent, request: EncodedFileUploadRequest, signal: AbortSignal): Promise<FileUploadValue>
```

deliverables 的语义：

```
docs/subsystems/deliverables.md:5
5: What a turn hands to the user, owned by the [deliverables package group]...: the files the model declared through the `present` tool, recorded in a log-only Session event, and the files the turn changed, summarized from git working-tree snapshots taken at turn start and turn end ... Only clients read them; the Web [deliverables plugin] renders both at the end of the turn.
```

```
docs/subsystems/deliverables.md:138
138: `tool-present` declaration-merges `deliverables/presented: { turn; callId; files: PresentedFile[] }` into `SessionEventMap`, appended once per successful final `present` result. `workspace-changes` merges `workspace/changes: { turn }`, appended when a top-level turn stops; the summary that event announced is not in the log but is returned by `workspaceChanges.summary(sessionId, seq)` ... so a conversation reopened after a Host restart has no changed-files card for its earlier turns.
```

事件声明的源码位置：

```ts
// packages/deliverables/tool-present/src/types.ts:13-15
  interface SessionEventMap {
    /** ... */
    'deliverables/presented': { turn: number; callId: ToolCallId; files: PresentedFile[] }
```

```ts
// packages/deliverables/tool-present/src/index.ts:104
    session.append('deliverables/presented', {
```

`present` 的边界条件：

```
packages/deliverables/tool-present/README.md:28
28: ... Call `present` with `files: [{ path, description? }]` after creating the files. Files must be regular files accessible through the Session filesystem. Relative paths resolve against the Session working directory; absolute paths may name files outside it ... Missing files, directories, final symbolic links, and provider-denied paths fail the call.
packages/deliverables/tool-present/README.md:42
42: The tool requires an agent Session with a workspace and an open turn. Delivery belongs to the calling Session; a parent must call `present` itself to declare files created by a subagent.
packages/deliverables/tool-present/README.md:91
91: - Edits change what opens. Deleted or moved source files cannot be opened from their declarations.
```

文件读回：

```
docs/subsystems/workspace.md:387
387: @Remote async readAll(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<WorkspaceFileBytes>
packages/api/session-controller/README.md:57
57: `SessionMediaReferences` mounts `GET|HEAD /api/file?path=<absolute path>` on the authenticated `connection.fetch` channel when `connection`, `fs`, and `attachments` are composed.
packages/session-query/session-log-export/README.md:53
53: | `/export` | Records a human-command lifecycle; the submitting browser downloads `GET /api/session.export?sessionId=<id>&includeDescendants=true` |
```

附件不做引用感知 GC：

```
docs/subsystems/attachment.md:170
170: ... The service is retention-neutral: resumed and forked sessions may share objects, so reference-aware garbage collection is deferred rather than tied to one session's deletion.
```

---

## 6. 插件与工作区目录的关系

**要点结论**

1. **cwd 不是 registry 决定的，而是"谁创建 session 谁给"**：它写进不可变的 `SessionHeader.cwd`（`docs/subsystems/workspace.md:122`）。
2. 现成的编程入口就是 `sessionController.create({ cwd })`：接受绝对路径的 `cwd`，或 `workspaceId`（二者互斥），都没有时用 `process.cwd()`（`packages/api/session-controller/src/commands.ts:88-101`；`packages/api/session-controller/src/index.ts:124`）。
3. **sandbox 的 workspace 根就是该 session 的 cwd**：`ctx.sandboxPolicy.resolve()` 每次调用解析，session 的不可变 cwd 成为 `workspace-write` 边界；agentless 调用才退回配置的 `workspaceRoot`（`docs/subsystems/sandbox.md:43,196-208`）。
4. 部署级默认值是 `mode: process.env.DSH_PERMISSION_MODE ?? 'workspace-write'` + `workspaceRoot: process.cwd()`（`packages/bundle/base/cordis.patch.yml:215-219`）。
5. **会话历史与产出文件的位置是独立的**：session 日志根由持久化后端的 `root` 配置决定（base 层是 `dshHomePath('sessions')`），附件根由 attachment 后端的 `dshHome` 配置决定（→ `<DSH_HOME>/attachments/v1`），KV 存储在 `<DSH_HOME>/storages`。
6. 但日志目录**在 root 之下仍按 cwd 分组**：`<root>/<projectKey(cwd)>/<sessionId>/session.vN.jsonl`——cwd 决定分组目录名，不决定根。
7. 结论：**可以让会话在任意指定目录下工作，同时把历史/附件写到另一个目录**——两者本就是不同的配置点（`session-persistence-jsonl.config.root` 与 `attachment-local.config.dshHome` / `DSH_HOME`），但要把"cwd"与"日志根"完全解耦，只能靠改这两个配置行，而不是靠单个 session 参数。
8. `ctx.workspaceRegistry` 是**可选**的 host 能力，对模型不可见、不参与 agent loop；session 归属 workspace 需要"id 在账户里"且"header.cwd 的 canonical 路径等于 workspace.path"（`docs/subsystems/workspace.md:5,116,122`）。

**证据**

cwd 由创建者给：

```
docs/subsystems/workspace.md:122
122: Sessions get their cwd at create time from whoever creates them, not from this registry — the API gateway resolves a new session's cwd from the chosen workspace's `path` (falling back to an explicit or default cwd), creates the session so the cwd lands in its immutable [`SessionHeader`](persistence.md#sessionheader--metadata-beside-the-log), then calls `attachSession` ...
```

SessionHeader 的 cwd 字段（可选）：

```ts
// packages/session/session-format/src/types.ts:16-26
export interface SessionFormatHeader extends SessionFormatJsonObject {
  readonly version: number
  readonly id: string
  readonly createdAt: number
  readonly cwd?: string
  readonly parentSession?: string
  readonly isSeeded: boolean
  readonly origin?: 'subagent'
  readonly delegationDepth: number
  readonly agentPreset?: string
}
```

sandbox 的 workspace 根 = session cwd：

```
docs/subsystems/sandbox.md:43
43: ... Normal tool calls derive `workspaceRoot` from the calling session's immutable cwd; deployment configuration is the agentless fallback. The resolver preserves absolute execution-world spelling.
```

```
docs/subsystems/sandbox.md:199-208
199:  * Resolve the complete policy for one capability call. An approved explicit
200:  * mode outranks the session's last `sandbox/mode` event, which outranks the
201:  * deployment default. A session cwd is its workspace-write boundary; the
202:  * configured root is the fallback for agentless calls and sessions without a
203:  * cwd.
```

```yaml
# packages/bundle/base/cordis.patch.yml:212-219
    - id: sandbox
      name: '@deepseek-ai/dsh-sandbox-local'

    - id: sandbox-policy
      name: '@deepseek-ai/dsh-sandbox-policy'
      config:
        mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'
        workspaceRoot: !!js process.cwd()
```

会话日志根（可配置，独立于 cwd）：

```yaml
# packages/bundle/base/cordis.patch.yml:117-120
    - id: session-persistence-jsonl
      name: '@deepseek-ai/dsh-session-persistence-jsonl'
      config:
        root: !!js dshHomePath('sessions')
```

```yaml
# packages/bundle/base/cordis.patch.yml:155-158
    - id: storage-json
      name: '@deepseek-ai/dsh-storage-json'
      config:
        root: !!js dshHomePath('storages')
```

但 root 之下按 cwd 分组：

```ts
// packages/session/session-persistence-jsonl/src/format.ts:253-268
export function projectDir(root: string, cwd: string | undefined): string {
  if (cwd === undefined) return join(root, '_no-cwd')
  return join(root, projectKey(cwd))
}
...
export function sessionDir(root: string, cwd: string | undefined, id: SessionId): string {
  return join(projectDir(root, cwd), encodeSegment(id))
}
```

```ts
// packages/session/session-persistence-jsonl/src/format.ts:279-287
export function generationLogPath(
  root: string, cwd: string | undefined, id: SessionId,
  version: number, compression: JsonlCompression,
): string {
  return join(sessionDir(root, cwd, id), generationLogFilename(version, compression))
}
```

`DSH_HOME` 解析优先级：

```ts
// packages/util/home-paths/src/index.ts:87-91
export function resolveDshHome(configured?: string, env: Record<string, string | undefined> = process.env): string {
  const fromEnv = env[DSH_HOME_ENV]
  const selected = configured ?? (fromEnv !== undefined && fromEnv.trim().length > 0 ? fromEnv : defaultDshHome())
  return resolve(expandHomePath(selected))
}
```

外部入口侧的 cwd 传递：

```
packages/sdk/client/README.md:48   ... the bounded `initialize` handshake, which carries the workspace cwd ...
packages/acp/acp/README.md:66      | `session/new` | A fresh persistent agent whose absolute workspace and stdio or HTTP MCP servers are validated before publication ...
packages/bundle/headless/README.md:54  The working directory is resolved through the mounted filesystem provider (`fs.resolve('.')` and `fs.processPath()`), or the process cwd when no filesystem service is mounted; new Sessions record that directory.
docs/subsystems/webhook.md:17      `WebhookSessionRequest` requires an absolute `workspacePath`, title, text prompt, agent preset, and permission preset.
```

workspace registry 是可选能力：

```
docs/subsystems/workspace.md:5
5: A workspace is the persistent record of a directory the user works in ... The subsystem is one package ([dsh-workspace]...), an optional host-side capability, not part of the agent-loop spine, and invisible to models (no tools, no prompt text, no session events).
```

---

## 7. 风险与限制

**要点结论**

1. **持久插件安装＝把代码装进 Host 进程，跑在 workspace 沙箱之外**；`plugin_manager` 的每个工具动作都需要 `danger-full-access` 或单次审批，且授权一次不会改变 session 的 permission mode。
2. **dynamic Cordis 的 vm 不是安全边界**：host 半拿到的是没有 framework 内部的 façade，但它声明的服务能触到活的 runtime；`vmTimeoutMs` 只约束同步求值，async 主体能逃脱——文档明确说"当作 bash 权限对待"。
3. **沙箱只管文件效果**：`read-only` / `workspace-write` / `danger-full-access` 三档；网络与进程可见性不在词汇表内；`danger-full-access` 消费者根本不调 `ctx.sandbox`；Windows ACL 后端报告 `partial` 强制力。
4. **公共 API 是 pre-stable**：没有兼容承诺；Session 持久化格式有独立的版本/迁移纪律，任何"面向外部应用"的集成都要接受格式演进。
5. **存在仅内部使用的扩展点**：`internal/plugin`、`internal/update` 这类事件，以及 Connection 的 `$events` 逻辑流，都是内部机制而非公开 API。
6. **写插件的常见坑**（都有明确证据）：插件导出形态混用会被 Loader 丢弃 namespace；可选服务必须 `ctx.get()` 而非 `ctx.x`；`cordis.yml` 里的裸包名必须出现在 resolver manifest 的 `dependencies` 里；客户端 UI 文案必须走 locale 字典；往未声明的 slot 注册、或声明别人已拥有的子 slot，会在插件激活期直接失败；`dsh.client` 声明错误/缺 bundle 时首次扫描会 fail loud。
7. **运行时/生命周期限制**：HMR 只热更配置，替换包需要重启进程；browser 半的 dynamic 包在没有连接页面时会一直挂起且无超时；SDK 无 cancel/close；SDK profile 的 stdout 属于协议，任何往 stdout 打印的插件都会破坏它。
8. **从 git 安装插件＝安装期在你机器上执行该包的代码**（`prepare` 脚本），pnpm 会先拦住并要求 `allowBuilds` 显式放行；这属于 sandbox 之外。

**证据**

Plugin Manager 的信任声明：

```
packages/boot/plugin-manager/README.md:31
31: ... The `plugin_manager` tool exposes the same operations and is enabled in Creator mode. ... Every tool action requires `danger-full-access` or approval for that call. Under lower sandbox modes, `ask` requests approval; `never`, rejection, cancellation, or an unavailable approval channel prevents execution. An approval leaves the session permission mode unchanged. Profile changes persist across sessions, and installed Host code executes in-process outside the workspace sandbox. Dependency build-script approval remains separate.
```

dynamic 包不是安全边界：

```
packages/extensions/cordis-host-runner/README.md:54
54: The sandbox isolates globals but is not a security boundary: Node globals are absent or redirect to Cordis services (`ctx.fs`, `ctx.web`, `ctx.bash`, the timer helpers), and a host half receives a façade without framework internals, yet the services it declares reach the live runtime. Treat a dynamic package like bash access ...
packages/extensions/cordis-host-runner/README.md:131
131: - **`vmTimeoutMs` bounds only synchronous evaluation** — an async host-half body escapes it, matching the toolset's cooperative trust stance.
```

沙箱模式与强制力：

```
docs/subsystems/sandbox.md:11
11: `SandboxMode` governs filesystem effects only. `read-only` asks the backend to deny writes ... `workspace-write` permits writes under the workspace root and the backend's promised temp area; `danger-full-access` bypasses confinement. Network and process visibility are outside this vocabulary.
docs/subsystems/sandbox.md:30
30: Enforcement is a reported fact. `full` means the backend governs every file effect promised by the mode; `partial` means an active backend or older kernel ABI governs only a subset ... Older Landlock ABIs and the Windows ACL runner's Everyone/hard-link boundaries are current partial cases.
```

预发布状态：

```
AGENTS.md:5-7
5: ## Pre-stable APIs and released Session data
7: Public APIs are pre-stable; update every consumer. Follow [version/status](docs/session-format-status.md) and [type acknowledgements](docs/cookbook/reviewing-persistence-type-changes.md).
```

内部扩展点：

```
docs/subsystems/client-modules.md:79
79: ... Every cordis `internal/plugin` emission (fiber construction or disposal) marks the fiber's entry name dirty, and a microtask flush reconciles each dirty name against the live loader entries.
packages/boot/app-boot/README.md:119
119: - **Update completion.** App boot observes restart failures through the `internal/update` waterfall. ...
docs/subsystems/web-client.md:32
32: The internal `$events` logical stream is the Connection generation source. ...
```

导出形态坑（有 postmortem 支撑）：

```
packages/AGENTS.md:5-6
5: - **Plugin exports:** service packages default-export their service class; function plugins named-export `name` / `inject` / `Config` / `apply` and have no default export. Mixing the forms makes the Loader discard the function plugin's namespace ([postmortem](docs/postmortem/0001-acp-default-export-drops-inject.md)).
6: - **Optional services use `ctx.get(name)`.** Reserve `ctx.<name>` for declared injections; the property proxy is topology-sensitive, while strict `ctx.get` reads the global service store
```

裸包名必须在依赖里：

```
AGENTS.md:128
128: ... Raw/Web `cordis.yml` bare plugins must appear in their resolver manifest's `dependencies`; `verify-cordis-config` enforces it.
```

客户端文案必须走 locale：

```
AGENTS.md:151
151: - **Client UI copy is locale-owned.** Route product text through typed dictionaries and `t` or localized primitive props; `verify-client-ui-i18n` rejects hardcoded copy
```

slot 失败模式：

```
docs/subsystems/slots.md:13
13: ... One live entry owns each declaration. Registering into an undeclared slot or declaring a child already owned elsewhere fails during plugin activation.
docs/subsystems/slots.md:189
189: - Treat `single` and an occupied keyed cell as replacement points. Use list ids or an unoccupied key for additive extensions.
```

`dsh.client` 扫描 fail loud + HMR/重启限制：

```
docs/subsystems/client-modules.md:79
79: ... At activation, a malformed declaration or missing bundle among the already-loaded entries aggregates into one loud `AggregateError` listing every broken package: the fiber FAILS and the boot's fail-loud sweep reports it.
packages/boot/plugin-manager/README.md:103-104
103: - Package replacements require restarting the process to load a fresh JavaScript module generation.
104: - Startup-only profiles cannot remove packages used to start the current process; stop it and use `dsh plugin`.
```

无页面时的挂起：

```
packages/extensions/cordis-host-runner/README.md:129-130
129: - **A browser-half package suspends where no page is connected** — headless and ACP deployments hold the run until the asking turn is cancelled; host-only packages are unaffected.
130: - **A suspended run request has no timeout** — it waits for a person until the asking turn is cancelled, so unattended automation cannot use packages with a browser half.
```

stdout 纯净性：

```
packages/sdk/server/README.md:44
44: Stdout carries only JSON-RPC frames, so clients can parse every byte; diagnostics belong on stderr. Keep stdout loggers out of the composed tree.
packages/bundle/sdk-app/README.md:60
60: - **User plugins can violate stdout purity** — profile and per-launch patches are trusted application composition. ...
```

git 安装的构建脚本批准：

```
docs/user/develop/basic/publish.md:173
173: Treat that allowance as **permission to execute the package's code on your machine at install time**, outside any sandbox the agent runs under. Only allow packages whose source you trust, and pin a commit (`github:you/hello-plugin#<sha>`) so a later push cannot silently change what runs.
```

---

## 不确定／未能确认

1. **外部非浏览器进程能否认证 `/api`**：launch token 只在 `GET /` 上被接受并换取签名 cookie（`packages/client/connection/README.md:37`），文档没有描述任何程序化的 token 交换或 API key 通道。我没有确认存在这样的路径。`dsh web` 会把带 token 的 URL 打到 stdout（`packages/bundle/web-app/src/index.ts:271`），但"外部应用抓 stdout 拿 token 再换 cookie"没有任何文档或测试支持。
2. **非 pnpm workspace 的绝对路径插件能否被 `dsh plugin add` 持久安装**：`--patch` overlay 支持绝对路径（`docs/user/develop/basic/index.md:48-62`），持久安装路径只演示了 `add ./hello-plugin` / registry / tarball（`docs/user/develop/basic/publish.md:79-83,177-178`）。没有找到"在 workspace 之外、不经 npm 解析"的持久加载机制。
3. **attachment 根能否按 session 而非按插件实例配置**：`dshHome` 是 attachment-local 插件的 `Config` 字段（`packages/attachment/attachment-local/src/index.ts:173-177`），按 profile 行配置可行；未找到 per-session 覆盖点。
4. **第三方插件能否新增一个顶层面板区域**：slot 规则是"只有拥有该渲染位置的组件才能 `declare` 子 slot"（`docs/subsystems/slots.md:185`），而 shipped 层级（`docs/subsystems/slots.md:111-178`）里可用的容器键（`rightbar.session`、`sidebar.panellist`、`shell.overlay` 等）我没有逐个核对其 cardinality/scope 与"是否预留 additive 入口"。因此"新面板"能否纯靠第三方注册实现，未确认。
5. **`present` 在 SDK/ACP 创建的会话里是否总能满足"open turn"**：`tool-present` 要求"有 workspace 且 turn 打开"（`packages/deliverables/tool-present/README.md:42`）。我没有读该 guard 的实现，也未验证 SDK/ACP 的 turn 生命周期是否满足它。
6. **`session.prompt` Remote 的完整请求字段**（`SessionPromptRequest`/`SessionPromptValue` 的确切成员）我只读到签名与 JSDoc，没有读 `packages/api/session-controller/src/types.ts`，因此"外部一次性把项目数据塞成一条 prompt"时具体能带哪些 content part，只按 `docs/subsystems/attachment.md:63-95` 的 `PromptContentPart`/`AdmittedPromptContentPart` 推断。
7. **未做任何动态验证**：本报告全部来自静态阅读，没有启动 `dsh`、没有跑测试或构建，因此上述"能工作"的判断都是文档与源码声明的复述，不是实测结论。
