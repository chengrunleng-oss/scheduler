import { transformOutsideCodeFences } from "./markdown-fences.js";

// TEST-V10-021：重命名附件时同步 Markdown 里 attachment: 引用的链接文字。
// 只改方括号里的文字，`attachment:<id>` 本身不动，所以引用永远不会断；
// 围栏代码块内的同名字符串保持原样（与渲染层共用同一套切分逻辑）。

const ESCAPE_PATTERN = /[.*+?^${}()|[\]\\]/g;

// 链接文字允许出现转义的方括号（我们写回时就会转义），因此标签部分要接受 "\x" 形式的转义序列，
// 否则改名成「报告[2026].png」之后再统计/同步就会漏掉这条引用。
function referencePattern(attachmentId: string): RegExp {
  return new RegExp(`(!?)\\[((?:[^\\[\\]\\\\]|\\\\.)*)\\]\\(attachment:${attachmentId.replace(ESCAPE_PATTERN, "\\$&")}\\)`, "g");
}

// 链接文字里的方括号需要转义，否则会破坏 Markdown 语法。
function escapeLabel(label: string): string {
  return label.replace(/[[\]]/g, (character) => `\\${character}`);
}

export function countAttachmentReferences(markdown: string, attachmentId: string): number {
  let count = 0;
  transformOutsideCodeFences(markdown, (segment) => {
    count += [...segment.matchAll(referencePattern(attachmentId))].length;
    return segment;
  });
  return count;
}

export function replaceAttachmentReferenceText(markdown: string, attachmentId: string, nextLabel: string): { text: string; replaced: number } {
  let replaced = 0;
  const label = escapeLabel(nextLabel);
  const text = transformOutsideCodeFences(markdown, (segment) =>
    segment.replace(referencePattern(attachmentId), (_match, image: string) => {
      replaced += 1;
      return `${image}[${label}](attachment:${attachmentId})`;
    }));
  return { text, replaced };
}
