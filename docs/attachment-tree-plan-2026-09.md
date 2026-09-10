# 附件文件树管理方案（2026-09）

> 状态：**阶段 0–5 全部完成**（af8a1eb、a5d1802、021e886、e72768d、c41f6e2、a519b77、7e98a72）——后端能力、文件树界面与交互、Markdown 引用文字同步、备份/合并适配均已落地并纳入 `npm run verify`。人工复核清单见 `LOCAL_WORKSPACE_ACCEPTANCE.md`「附件文件树」一节。已确认五项决策（见 §1）。
> 目标：像 Windows 资源管理器一样管理任务附件——新建/删除文件夹、拖拽移动、重命名，Markdown 引用自动跟随，附件面板展示文件树。
> 发布权威仍是 `docs/feedback/registry.json`。

---

## 0. 背景与历史（已核对源码）

- **做过又回退**：`3dcff4a` 实现过「上传文件夹按原层级嵌套存储 + 附件面板树状展示」，同日被 `2893968` 回退为「文件夹打包成 zip」。回退提交只写了改为 zip 方案，**未记录原因**；本方案是把嵌套树重新做回来，但语义不同（那时是"保留上传结构"，现在是"可管理的文件树"）。
- **当前存储模型**：
  - 元数据在 `tasks/<taskId>/task.json` 的 `attachments: AttachmentMeta[]`（`AttachmentMeta.folder?: string` 已存在，为兼容旧嵌套数据）。
  - 文件在 `tasks/<taskId>/attachments/<encodeURIComponent(id)>--<safeName>`（默认扁平）。
  - `attachmentDirectory(base, folder)` 已能按 `folder` 递归定位/创建目录；`listAttachments` **读元数据**而非扫盘。
  - `renameAttachment(id, name)` 已实现（复制 + 删旧 + 改元数据）。
- **Markdown 引用是 id 制**：`[文字](attachment:<id>)`。移动/重命名**不会断引用**；会过期的只是链接文字（插入时捕获的旧文件名）。附件缺失时渲染器已显示「附件"xx"已失效」占位。
- **相关 finding 已收口**（af8a1eb）：`TEST-V09-011/012/013/016/017/018` 按实现提交与 e2e 覆盖标记 fixed；**`TEST-V09-015`「上传文件夹应自动打包成 zip」与本方案直接冲突**，已按 superseded 关闭（`closed`）。新登记 `TEST-V10-019`（后端能力，已完成）/ `020`（文件树界面）/ `021`（md 引用同步）/ `022`（备份合并指纹）。

---

## 1. 已定稿决策

| 决策项 | 结论 |
|---|---|
| 磁盘结构 | **真目录 + 保留 id 前缀**：`attachments/<子目录>/<id>--<名字>`（界面只显示纯文件名） |
| Markdown 链接文字 | **重命名后自动同步**（引用本身按 id 永不断） |
| 删除非空文件夹 | **二次确认后递归删除**（保留删除墓碑，可从备份恢复） |
| 外部改动 | **不处理**：元数据是唯一事实源；在资源管理器里改名/移动会让附件显示为缺失，界面需明确提示 |
| 落地顺序 | **先做后端能力**（纯逻辑 + 单测，零 UI 风险），再决定是否投 UI |

---

## 2. 磁盘与元数据模型

```
tasks/<taskId>/
  attachments/
    报告.pdf                        ← <id>--报告.pdf
    2026-Q3/                        ← 子目录
      预算表.xlsx                   ← <id>--预算表.xlsx
      Q3-截图/                      ← 最多 4 层
        截图1.png
```

- `AttachmentMeta.folder`：相对路径，`""`/`undefined` = 根目录。
- **新增 `TaskFile.attachmentFolders?: string[]`**：空目录清单。附件列表来自元数据而非扫盘，磁盘上的空目录没有任何附件引用它，不记录就会「新建后刷新即消失」。
- `TaskFile.schemaVersion` 由 `1 | 2` 升到 `3`；读取时缺省字段按空数组处理（向后兼容）。
- **ZIP 备份 manifest**：附件条目沿用 `folder`；另需携带 `attachmentFolders`（否则导入后空目录丢失）。

---

## 3. 后端能力（阶段 1，扩展 `WorkspaceBackend`）

| 方法 | 说明 |
|---|---|
| `listAttachmentFolders(taskId)` | 返回相对路径清单（含空目录） |
| `createAttachmentFolder(taskId, path)` | 校验层数 ≤4、路径合法（禁止 `..`、保留名、非法字符） |
| `renameAttachmentFolder(taskId, path, name)` | 改目录名并批量更新其下所有 `meta.folder` 前缀 |
| `moveAttachment(id, targetFolder)` | 只改位置（不改名） |
| `deleteAttachmentFolder(taskId, path)` | 递归：删文件 + 清 attachments/attachmentFolders + 写墓碑 |
| `renameAttachment(id, name)` | 已存在，保持不变（只改名） |

**安全写入协议（所有移动/重命名/删除都必须遵守）**：

1. 读取源 Blob（`readAttachment`，已带哈希校验）。
2. `writeVerifiedBlob(目标目录, <id>--<新名>, blob)` 写新文件并校验。
3. 校验 SHA-256 == `meta.contentHash`（`expectedContentHashes` 同步更新）。
4. `removeIfExists(原目录, <id>--<原名>)`。
5. 改元数据（`taskFile.revision += 1`，走 `assertTaskRevision` 冲突检测）。
6. 任一步失败：删除已写的新文件、元数据不动、抛出可读错误。

**为什么必须这样**：File System Access API **没有 move/rename**，只有"新建写 + 删除"。中间失败若不做补偿，会出现重复文件或数据丢失。

**无重名冲突**：`<id>--` 前缀保证文件系统内唯一，不需要 Windows 的 `(2)` 消歧——这是选方案 A 的核心收益。

**实施补充（阶段 1 踩到的坑）**：File System Access API 的 `File` 是**活引用**——源文件被删除后再读 `arrayBuffer()` 会抛 `NotFoundError`。因此移动附件时必须在删除旧位置**之前**算完 SHA-256，否则失败点会出现在看似无关的哈希步骤上。

---

## 4. Markdown 引用同步（阶段 4）

- 语法：`[文字](attachment:<id>)` / `![替代文字](attachment:<id>)`，**只改括号前的文字，id 不动**。
- 复用 `markdown-render.ts` 的 `transformOutsideCodeFences`，**不动代码块内的同名字符串**；正则参考 `prepareAttachmentReferences`。
- 扫描范围：该任务的 `descriptionMarkdown` + 全部 `workLogs`（界面只允许引用本任务附件；`findAttachment` 虽为全局解析，但不扩大范围）。
- **并发顺序（关键）**：`flush 编辑器 → 改文件名/位置 → 扫描并回写引用 → 重载编辑器缓冲`。否则编辑器 700ms 的自动保存会用旧文字覆盖同步结果，表现为"有时同步成功、有时没有"。
- 冲突：回写走 `saveDescription` / `saveWorkLog`，自带 `WorkspaceConflictError` 检测；冲突时报告"文件名已改，N 处引用未同步"并提供重试。
- UI：重命名对话框内默认勾选「同时更新 Markdown 引用（N 处）」并预览 diff。

---

## 5. UI（阶段 2/3）

- 附件面板改为文件树：根目录 + 子目录行 + 文件行；显示纯文件名（隐藏 `<id>--` 前缀）。
- 空目录也要显示（数据来自 `attachmentFolders`）。
- 拖拽：文件行 → 目录行 = 移动；目录行 → 其他目录/面包屑 = 移动子目录；行内控件不触发拖拽（阶段 3 已完成）。
- 工具条：在当前目录新建文件夹、重命名、删除、上传到这里（已实现）；批量删除、扫描缓存、打开任务文件夹保留。「上传文件夹」不再打包 zip，而是按原层级落成真实目录。
- 面包屑 + 返回上级；层数/非法名提示。
- 移动/复制期间显示进度（20MB 文件 = 一次完整读写，移动大文件夹是 N 次）。

---

## 6. 必须一并处理的兼容点

1. ✅ **合并会把移动/改名当"无变化"**：已改为「内容哈希 + 位置/名称指纹」，内容相同但位置/名称不同 → `safe-update`（默认采用导入版本）；内容真的不同仍是 `conflict`。
2. ✅ **备份 schema**：manifest（schema 6）附件条目带 `folder`，并新增 `attachmentFolders`；旧备份缺该字段按空处理，结构损坏的清单按无效备份拒绝。
3. ✅ `README.md` 的目录布局说明已改为 `attachments/[<子目录>/]<attachment-id>--<safe-name>`。
4. ✅ `LOCAL_WORKSPACE_ACCEPTANCE.md` 新增「附件文件树」人工复核清单（新建/上传/拖拽/改名同步/递归删除/备份往返/外部改动）。

---

## 7. 阶段与验收

| 阶段 | 内容 | 验收 |
|---|---|---|
| 0 ✅ | 清理 open finding（实际 7 条，含 `TEST-V09-011`；`TEST-V09-015` 标 superseded）→ 登记新 finding + 验收标准 | `validate:feedback` 通过（af8a1eb） |
| 1 ✅ | 后端能力 + 安全写入协议 | 已完成（a5d1802）：`tests/attachment-tree.test.mjs` 9 项 + `e2e/local-directory-backend.spec.mjs` 5 项覆盖目录层数/非法名/移动后哈希一致/失败回滚/递归删除/空目录持久化；`npm run verify` 104/104 通过。遗留：备份 manifest 尚未携带 `attachmentFolders`（阶段 5）。 |
| 2 ✅ | 附件面板文件树 | 已完成（c41f6e2）：`e2e/workbench.spec.mjs`「attachment folders render as a navigable tree with empty folders」覆盖嵌套成树、空目录、面包屑导航与刷新保持；视觉基线重采。 |
| 3 ✅ | 拖拽 + 新建/删除/重命名 + 递归删除确认 | 已完成（c41f6e2）：e2e 覆盖真实鼠标拖拽到目录行、目录行/文件行「移动到…」、弹窗内非法名与重名校验、递归删除二次确认，以及删除后 Markdown 引用渲染「已失效」占位。 |
| 4 ✅ | Markdown 链接文字同步 | 已完成（a519b77）：`src/ui/attachment-references.ts` + e2e「renaming an attachment syncs markdown link text without touching code fences」覆盖长期描述与工作记录同步、代码块内不动、脏编辑器 flush 后缓冲重载不覆盖。 |
| 5 ✅ | 备份/合并/迁移适配 | 已完成（7e98a72）：附件指纹加入位置/名称（移动改名 = safe-update 而非无变化）、`WorkspaceSnapshot` 与 ZIP manifest 携带 `attachmentFolders`、导入时建真实目录并校验；单测 + e2e「importing a snapshot restores empty attachment folders」。 |

---

## 8. 未决 / 建议

- **文件夹内排序**：目录行已按名称排序（同层拼音序）；文件行仍沿用 `listAttachments` 的创建时间倒序（最新在前）。是否改成「文件也按名称」需要产品决定，未改。
- **手动排序**：本方案不做（Windows 也没有），如需要另开。
- **跨任务移动**：不做（会牵动 backup/merge 与引用归属）。
- **层数上限**：4 层，与任务文件夹一致。
