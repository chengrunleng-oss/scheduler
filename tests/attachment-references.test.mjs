// TEST-V10-021：重命名附件时的 Markdown 引用文字同步（纯逻辑，不需要浏览器）。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { countAttachmentReferences, replaceAttachmentReferenceText } = await source.load("ui/attachment-references.ts");
after(() => source.close());

const ID = "attachment-1a2b3c";

test("统计与替换只改链接文字，附件标识不动", () => {
  const markdown = `见 ![旧名.png](attachment:${ID}) 和 [旧名.png](attachment:${ID})。`;
  assert.equal(countAttachmentReferences(markdown, ID), 2);
  const result = replaceAttachmentReferenceText(markdown, ID, "新名.png");
  assert.equal(result.replaced, 2);
  assert.equal(result.text, `见 ![新名.png](attachment:${ID}) 和 [新名.png](attachment:${ID})。`);
  // id 完全没变，引用不会断。
  assert.equal(countAttachmentReferences(result.text, ID), 2);
});

test("围栏代码块内的示例保持原样（TEST-V10-021）", () => {
  const markdown = [
    `正文 [旧名.png](attachment:${ID})`,
    "",
    "```md",
    `![旧名.png](attachment:${ID})`,
    "```",
    "",
    `尾部 [旧名.png](attachment:${ID})`,
  ].join("\n");
  assert.equal(countAttachmentReferences(markdown, ID), 2);
  const result = replaceAttachmentReferenceText(markdown, ID, "新名.png");
  assert.equal(result.replaced, 2);
  assert.match(result.text, /```md\n!\[旧名\.png\]\(attachment:attachment-1a2b3c\)\n```/);
  assert.equal((result.text.match(/新名\.png/g) ?? []).length, 2);
  assert.equal((result.text.match(/旧名\.png/g) ?? []).length, 1);
});

test("其它附件与普通链接不受影响", () => {
  const other = "attachment-other";
  const markdown = `[甲](attachment:${ID}) [乙](attachment:${other}) [外链](https://example.com/a.png)`;
  const result = replaceAttachmentReferenceText(markdown, ID, "新甲.png");
  assert.equal(result.replaced, 1);
  assert.equal(result.text, `[新甲.png](attachment:${ID}) [乙](attachment:${other}) [外链](https://example.com/a.png)`);
  assert.equal(countAttachmentReferences(markdown, other), 1);
});

test("标识里的正则特殊字符按字面匹配", () => {
  const weird = "attachment-1.2+3";
  const markdown = `[文字](attachment:${weird}) 以及 [其它](attachment:attachment-1x2y3)`;
  assert.equal(countAttachmentReferences(markdown, weird), 1);
  const result = replaceAttachmentReferenceText(markdown, weird, "改名.png");
  assert.equal(result.replaced, 1);
  assert.equal(result.text, `[改名.png](attachment:${weird}) 以及 [其它](attachment:attachment-1x2y3)`);
});

test("链接文字里的方括号会转义，不破坏语法", () => {
  const markdown = `[旧名.png](attachment:${ID})`;
  const result = replaceAttachmentReferenceText(markdown, ID, "报告[2026].png");
  assert.equal(result.text, `[报告\\[2026\\].png](attachment:${ID})`);
  assert.equal(countAttachmentReferences(result.text, ID), 1);
});

test("没有引用时返回原文并计数为 0", () => {
  const markdown = "没有任何引用。";
  const result = replaceAttachmentReferenceText(markdown, ID, "新名.png");
  assert.equal(result.replaced, 0);
  assert.equal(result.text, markdown);
});
