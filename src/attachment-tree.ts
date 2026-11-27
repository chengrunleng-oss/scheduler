// TEST-V10-019：附件文件树的纯逻辑（路径规则、目录清单、排序）。不依赖 File System Access API，可在 Node 中直接单测。
// 约定：附件目录路径是 "/" 分隔的相对路径，"" 表示根目录；根目录不需要也不能被创建。

export const ATTACHMENT_FOLDER_MAX_DEPTH = 4;
export const ATTACHMENT_FOLDER_NAME_MAX_LENGTH = 60;

const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/;
const reservedNames = new Set([
  "CON", "PRN", "AUX", "NUL",
  ...Array.from({ length: 9 }, (_, index) => `COM${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `LPT${index + 1}`),
]);

export interface AttachmentTreeEntry {
  kind: "folder" | "file";
  name: string;
}

// 归一化：去掉首尾斜杠、空段与多余空白，用于比较与落盘。
export function normalizeAttachmentFolderPath(path: string | null | undefined): string {
  return splitAttachmentFolderPath(path).join("/");
}

export function splitAttachmentFolderPath(path: string | null | undefined): string[] {
  return (path ?? "").split("/").map((part) => part.trim()).filter(Boolean);
}

export function attachmentFolderDepth(path: string | null | undefined): number {
  return splitAttachmentFolderPath(path).length;
}

export function parentAttachmentFolderPath(path: string): string {
  const parts = splitAttachmentFolderPath(path);
  parts.pop();
  return parts.join("/");
}

export function attachmentFolderName(path: string): string {
  const parts = splitAttachmentFolderPath(path);
  return parts[parts.length - 1] ?? "";
}

// 单层目录名规则：与 assertSafeFileName 保持一致的字符集，并额外限制长度与 Windows 保留名。
export function assertAttachmentFolderName(name: string): string {
  const normalized = (name ?? "").trim();
  if (!normalized) throw new Error("文件夹名称不能为空。");
  if (normalized === "." || normalized === "..") throw new Error(`文件夹名称“${name}”无效。`);
  if (ILLEGAL_NAME_CHARS.test(normalized)) throw new Error(`文件夹名称“${name}”不能包含 \\ / : * ? " < > | 等字符。`);
  if (/[. ]$/.test(normalized)) throw new Error(`文件夹名称“${name}”不能以空格或点结尾。`);
  if (normalized.length > ATTACHMENT_FOLDER_NAME_MAX_LENGTH) throw new Error(`文件夹名称不能超过 ${ATTACHMENT_FOLDER_NAME_MAX_LENGTH} 个字符。`);
  const base = normalized.split(".", 1)[0]?.toUpperCase() ?? "";
  if (reservedNames.has(base)) throw new Error(`文件夹名称“${name}”使用了 Windows 保留名称。`);
  return normalized;
}

// 整条路径规则：逐层校验名称，并限制层数与".."。
export function assertAttachmentFolderPath(path: string): string {
  const parts = splitAttachmentFolderPath(path);
  if (parts.length > ATTACHMENT_FOLDER_MAX_DEPTH) {
    throw new Error(`附件文件夹最多 ${ATTACHMENT_FOLDER_MAX_DEPTH} 层，当前为 ${parts.length} 层。`);
  }
  return parts.map(assertAttachmentFolderName).join("/");
}

export function joinAttachmentFolderPath(parent: string, name: string): string {
  const normalizedParent = assertAttachmentFolderPath(parent);
  const child = assertAttachmentFolderName(name);
  return assertAttachmentFolderPath(normalizedParent ? `${normalizedParent}/${child}` : child);
}

// 上传（选择框/拖拽/整文件夹）的文件名里可能带相对路径，例如 "报告/2026/预算.xlsx"。
// 拆成「目录 + 纯文件名」：目录必须是合法的多层路径，文件名保持原样（落盘名另有安全消毒与 <id>-- 前缀保证唯一）。
export function splitAttachmentUploadName(rawName: string): { folder: string; name: string } {
  const parts = (rawName ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  const name = (parts.pop() ?? "").trim();
  if (!name) throw new Error("附件文件名不能为空。");
  const folder = assertAttachmentFolderPath(parts.map((part) => part.trim()).filter(Boolean).join("/"));
  return { folder, name };
}

// ancestor 等于 path 或为 path 的祖先目录时返回 true（根目录 "" 是所有路径的祖先）。
export function isAttachmentFolderAncestor(ancestor: string, path: string | null | undefined): boolean {
  const normalizedAncestor = normalizeAttachmentFolderPath(ancestor);
  const normalizedPath = normalizeAttachmentFolderPath(path);
  if (!normalizedAncestor) return true;
  if (normalizedAncestor === normalizedPath) return true;
  return normalizedPath.startsWith(`${normalizedAncestor}/`);
}

// 目录改名/移动后重写其下附件的 folder 前缀。
export function replaceAttachmentFolderPrefix(path: string | null | undefined, from: string, to: string): string {
  const normalizedPath = normalizeAttachmentFolderPath(path);
  if (!normalizedPath) return "";
  const normalizedFrom = normalizeAttachmentFolderPath(from);
  const normalizedTo = normalizeAttachmentFolderPath(to);
  if (!isAttachmentFolderAncestor(normalizedFrom, normalizedPath)) return normalizedPath;
  const rest = normalizedPath.slice(normalizedFrom.length).replace(/^\//, "");
  if (!rest) return normalizedTo;
  return normalizedTo ? `${normalizedTo}/${rest}` : rest;
}

// 由目录清单与附件元数据求并集：旧数据只有 meta.folder（父级也要补出来），新数据可能有空目录。
export function listAttachmentFolderPaths(
  folders: readonly string[] | undefined,
  attachments: readonly { folder?: string | undefined }[],
): string[] {
  const all = new Set<string>();
  for (const raw of folders ?? []) {
    const parts = splitAttachmentFolderPath(raw);
    for (let index = 1; index <= parts.length; index += 1) all.add(parts.slice(0, index).join("/"));
  }
  for (const attachment of attachments) {
    const parts = splitAttachmentFolderPath(attachment.folder);
    for (let index = 1; index <= parts.length; index += 1) all.add(parts.slice(0, index).join("/"));
  }
  return [...all].sort(compareAttachmentFolderPaths);
}

// 排序锚定 zh-CN，避免结果随运行环境的默认 locale 变化（浏览器与 Node 结果一致）。
const folderCollator = new Intl.Collator("zh-CN");

// 父目录排在子目录前，同层按名称排序，与资源管理器一致。
export function compareAttachmentFolderPaths(a: string, b: string): number {
  const depthDiff = attachmentFolderDepth(a) - attachmentFolderDepth(b);
  if (depthDiff !== 0) return depthDiff;
  return folderCollator.compare(a, b);
}

// 面包屑用：把 "报告/2026" 展开成 ["报告", "报告/2026"]（根目录不在其中）。
export function attachmentFolderChain(path: string | null | undefined): string[] {
  const parts = splitAttachmentFolderPath(path);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

// 直接子目录（一层，不含更深层），按与资源管理器一致的顺序。
export function attachmentFolderChildren(folders: readonly string[], path: string | null | undefined): string[] {
  const parent = normalizeAttachmentFolderPath(path);
  return folders.filter((folder) => parentAttachmentFolderPath(folder) === parent).sort(compareAttachmentFolderPaths);
}

// 「移动到…」的目标清单：根目录 + 全部目录，排除 source 自己及其子孙（目录不能移进自己内部）。
export function attachmentMoveDestinations(folders: readonly string[], source: string | null | undefined = ""): string[] {
  const excluded = normalizeAttachmentFolderPath(source);
  return folders
    .filter((folder) => !excluded || !isAttachmentFolderAncestor(excluded, folder))
    .sort(compareAttachmentFolderPaths);
}

// 文件树排序：目录在前、文件在后，各自按名称排序。
export function compareAttachmentTreeEntries(a: AttachmentTreeEntry, b: AttachmentTreeEntry): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return folderCollator.compare(a.name, b.name);
}
