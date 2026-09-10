// TEST-V10-019：附件文件树的路径规则、目录清单与排序（纯逻辑单测，不需要浏览器文件系统）。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const {
  ATTACHMENT_FOLDER_MAX_DEPTH,
  ATTACHMENT_FOLDER_NAME_MAX_LENGTH,
  normalizeAttachmentFolderPath,
  splitAttachmentFolderPath,
  attachmentFolderDepth,
  parentAttachmentFolderPath,
  assertAttachmentFolderName,
  assertAttachmentFolderPath,
  joinAttachmentFolderPath,
  isAttachmentFolderAncestor,
  replaceAttachmentFolderPrefix,
  listAttachmentFolderPaths,
  compareAttachmentFolderPaths,
  compareAttachmentTreeEntries,
  splitAttachmentUploadName,
  attachmentFolderChain,
  attachmentFolderChildren,
  attachmentMoveDestinations,
} = await source.load("attachment-tree.ts");
after(() => source.close());

test("路径归一化：去掉首尾斜杠、空段与空白", () => {
  assert.equal(normalizeAttachmentFolderPath("  Q3 / 预算 "), "Q3/预算");
  assert.equal(normalizeAttachmentFolderPath("/Q3//截图/"), "Q3/截图");
  assert.equal(normalizeAttachmentFolderPath(""), "");
  assert.equal(normalizeAttachmentFolderPath(undefined), "");
  assert.deepEqual(splitAttachmentFolderPath("a/b/c"), ["a", "b", "c"]);
  assert.equal(attachmentFolderDepth("a/b/c"), 3);
  assert.equal(attachmentFolderDepth(""), 0);
});

test("上级路径：逐层剥离，根目录没有上级", () => {
  assert.equal(parentAttachmentFolderPath("a/b/c"), "a/b");
  assert.equal(parentAttachmentFolderPath("a"), "");
  assert.equal(parentAttachmentFolderPath(""), "");
});

test("文件夹名规则：拒绝空、点、非法字符、结尾空格与 Windows 保留名（TEST-V10-019）", () => {
  assert.equal(assertAttachmentFolderName("  2026-Q3  "), "2026-Q3");
  assert.equal(assertAttachmentFolderName("预算表.v2"), "预算表.v2");
  for (const invalid of ["", "   ", ".", "..", "a/b", "a\\b", "a:b", "a*b", "a?b", "a<b", 'a"b', "a|b", "报告.", "CON", "com1", "LPT9"]) {
    assert.throws(() => assertAttachmentFolderName(invalid), Error, `应拒绝文件夹名 ${JSON.stringify(invalid)}`);
  }
  // 首尾空白是先归一化再校验，不算非法。
  assert.equal(assertAttachmentFolderName(" 报告 "), "报告");
  assert.throws(() => assertAttachmentFolderName("x".repeat(ATTACHMENT_FOLDER_NAME_MAX_LENGTH + 1)), /不能超过/);
  assert.doesNotThrow(() => assertAttachmentFolderName("x".repeat(ATTACHMENT_FOLDER_NAME_MAX_LENGTH)));
});

test("路径规则：最多 4 层，逐层校验名称", () => {
  assert.equal(ATTACHMENT_FOLDER_MAX_DEPTH, 4);
  assert.equal(assertAttachmentFolderPath("a/b/c/d"), "a/b/c/d");
  assert.throws(() => assertAttachmentFolderPath("a/b/c/d/e"), /最多 4 层/);
  assert.throws(() => assertAttachmentFolderPath("a/../b"), Error);
  assert.equal(assertAttachmentFolderPath(""), "");
});

test("joinAttachmentFolderPath 追加一层并校验层数", () => {
  assert.equal(joinAttachmentFolderPath("a/b", "c"), "a/b/c");
  assert.equal(joinAttachmentFolderPath("", "a"), "a");
  assert.throws(() => joinAttachmentFolderPath("a/b/c/d", "e"), /最多 4 层/);
  assert.throws(() => joinAttachmentFolderPath("a", "b/c"), Error);
});

test("祖先判定：自身与子目录为真，同级与父级为假", () => {
  assert.equal(isAttachmentFolderAncestor("a", "a"), true);
  assert.equal(isAttachmentFolderAncestor("a", "a/b"), true);
  assert.equal(isAttachmentFolderAncestor("a", "ab"), false);
  assert.equal(isAttachmentFolderAncestor("", "a/b"), true);
  assert.equal(isAttachmentFolderAncestor("a/b", "a"), false);
  assert.equal(isAttachmentFolderAncestor("a", undefined), false);
});

test("前缀重写：改名/移动后同步其下附件的 folder", () => {
  assert.equal(replaceAttachmentFolderPrefix("a/b/c.txt", "a", "x"), "x/b/c.txt");
  assert.equal(replaceAttachmentFolderPrefix("a", "a", "x/y"), "x/y");
  assert.equal(replaceAttachmentFolderPrefix("a", "a", ""), "");
  assert.equal(replaceAttachmentFolderPrefix("a/b", "a/b", ""), "");
  assert.equal(replaceAttachmentFolderPrefix("a", "a/b", "z"), "a");
  assert.equal(replaceAttachmentFolderPrefix("", "a", "z"), "");
  assert.equal(replaceAttachmentFolderPrefix("b/c", "a", "z"), "b/c");
});

test("目录清单：并集补全父级、保留空目录、按层数与名称排序", () => {
  const folders = listAttachmentFolderPaths(
    ["Q3", "Q3/截图", "空目录"],
    [
      { folder: "Q3/截图/深层" },
      { folder: undefined },
      { folder: "报告/2026" },
    ],
  );
  assert.deepEqual(folders, ["报告", "空目录", "Q3", "报告/2026", "Q3/截图", "Q3/截图/深层"]);
  assert.deepEqual(listAttachmentFolderPaths(undefined, []), []);
  assert.deepEqual(listAttachmentFolderPaths(["   "], []), []);
});

test("排序：目录在前文件在后，各自按名称；父目录在子目录之前", () => {
  assert.deepEqual(
    [
      { kind: "file", name: "b.png" },
      { kind: "folder", name: "B" },
      { kind: "file", name: "a.png" },
      { kind: "folder", name: "A" },
    ].sort(compareAttachmentTreeEntries),
    [
      { kind: "folder", name: "A" },
      { kind: "folder", name: "B" },
      { kind: "file", name: "a.png" },
      { kind: "file", name: "b.png" },
    ],
  );
  assert.deepEqual(
    ["a/b", "a", "b", "a/b/c"].sort(compareAttachmentFolderPaths),
    ["a", "b", "a/b", "a/b/c"],
  );
});

test("面包屑、直接子目录与移动目标（TEST-V10-020）", () => {
  assert.deepEqual(attachmentFolderChain("报告/2026"), ["报告", "报告/2026"]);
  assert.deepEqual(attachmentFolderChain(""), []);
  const folders = ["报告", "报告/2026", "报告/2026/图表", "归档", "归档/旧"];
  assert.deepEqual(attachmentFolderChildren(folders, ""), ["报告", "归档"]);
  assert.deepEqual(attachmentFolderChildren(folders, "报告"), ["报告/2026"]);
  assert.deepEqual(attachmentFolderChildren(folders, "报告/2026"), ["报告/2026/图表"]);
  assert.deepEqual(attachmentFolderChildren(folders, "归档/旧"), []);
  // 文件移动到任意目录都合法（source 为空 = 不排除任何目录）；顺序为父目录在前。
  assert.deepEqual(attachmentMoveDestinations(folders, ""), ["报告", "归档", "报告/2026", "归档/旧", "报告/2026/图表"]);
  // 目录不能移动到自己或自己的子孙里。
  assert.deepEqual(attachmentMoveDestinations(folders, "报告"), ["归档", "归档/旧"]);
  assert.deepEqual(attachmentMoveDestinations(folders, "报告/2026"), ["报告", "归档", "归档/旧"]);
});

test("上传文件名拆分：相对路径变目录，纯文件名保持原样（TEST-V10-020）", () => {
  assert.deepEqual(splitAttachmentUploadName("报告.pdf"), { folder: "", name: "报告.pdf" });
  assert.deepEqual(splitAttachmentUploadName("报告/2026/预算.xlsx"), { folder: "报告/2026", name: "预算.xlsx" });
  assert.deepEqual(splitAttachmentUploadName("报告\\2026\\预算.xlsx"), { folder: "报告/2026", name: "预算.xlsx" });
  assert.deepEqual(splitAttachmentUploadName("/根目录起步/a.txt"), { folder: "根目录起步", name: "a.txt" });
  assert.deepEqual(splitAttachmentUploadName("a//b///c.png"), { folder: "a/b", name: "c.png" });
  // 文件名里的非法字符不在这里拒绝：落盘名另有 safeName 消毒，显示名保持用户原样。
  assert.deepEqual(splitAttachmentUploadName("归档/报价:最终版.xlsx"), { folder: "归档", name: "报价:最终版.xlsx" });
  assert.throws(() => splitAttachmentUploadName(""), /不能为空/);
  // 结尾斜杠只当空段忽略（真实浏览器的相对路径不会以斜杠结尾），此时按纯文件名处理。
  assert.deepEqual(splitAttachmentUploadName("归档/"), { folder: "", name: "归档" });
  assert.throws(() => splitAttachmentUploadName("a/b/c/d/e/f.txt"), /最多 4 层/);
  assert.throws(() => splitAttachmentUploadName("归 档?/a.txt"), /不能包含/);
  assert.throws(() => splitAttachmentUploadName("归档/..:x/a.txt"), /不能包含/);
});
