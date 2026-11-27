// 围栏代码块内外的切分：渲染（attachment: 占位改写、旧 blob 链接清理）与重命名引用同步共用。
// 单独成模块，避免纯字符串逻辑被迫带上 marked/DOMPurify 依赖。
export function transformOutsideCodeFences(markdown: string, transform: (text: string) => string): string {
  const segments = markdown.split(/^```/gm);
  return segments.map((segment, index) => (index % 2 === 1 ? segment : transform(segment))).join("```");
}
