import { Marked, marked, type Tokens } from "marked";
import temml from "temml";

// TEST-V10-035：Markdown 编译层识别数学公式——行内 `$...$`、块级 `$$...$$`，
// 用 Temml 编译为原生 MathML（零字体/零 CSS 依赖，离线可用；DOMPurify 消毒后语义仍在）。
//
// 识别规则沿用 CommonMark 数学扩展的通行做法，重点是「不误伤普通文本里的美元符号」：
//   - 行内：`$` 后不能是空白，收尾 `$` 前不能是空白，收尾 `$` 后不能紧跟数字（避免把 "$5 和 $10" 当公式），
//     且内容不能跨行；反斜杠转义的 `\$` 不算公式起点。
//   - 块级：单独成行的 `$$` 为界，也支持单行 `$$...$$`；跨行内容原样交给 TeX。
//   - 围栏代码块与行内代码由 marked 内置规则先消费，其中的 `$` 不会被识别为公式。
export const MATH_BLOCK_CLASS = "math-block";
export const MATH_INLINE_CLASS = "math-inline";
export const MATH_ERROR_CLASS = "math-error";

interface MathToken extends Tokens.Generic {
  type: "mathBlock" | "mathInline";
  text: string;
  raw: string;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function renderMath(source: string, displayMode: boolean): string {
  const expression = source.trim();
  if (!expression) return "";
  try {
    return temml.renderToString(expression, { displayMode, throwOnError: true, strict: false });
  } catch {
    // 公式写错时保留原文并标红，而不是让整段 Markdown 渲染失败。
    const tag = displayMode ? "div" : "span";
    const fence = displayMode ? "$$" : "$";
    return `<${tag} class="${MATH_ERROR_CLASS}" title="公式解析失败">${fence}${escapeHtml(expression)}${fence}</${tag}>`;
  }
}

const blockExtension = {
  name: "mathBlock",
  level: "block" as const,
  start(source: string) {
    const index = source.indexOf("$$");
    return index < 0 ? undefined : index;
  },
  tokenizer(source: string): MathToken | undefined {
    // 单行写法：$$ ... $$
    const single = /^\$\$[ \t]*([^\n$]+?)[ \t]*\$\$[ \t]*(?:\n+|$)/.exec(source);
    if (single) return { type: "mathBlock", raw: single[0], text: single[1] ?? "" };
    // 跨行写法：$$ 开头独占一行，直到下一个 $$ 行
    const multi = /^\$\$[ \t]*\n([\s\S]*?)\n[ \t]*\$\$[ \t]*(?:\n+|$)/.exec(source);
    if (!multi) return undefined;
    return { type: "mathBlock", raw: multi[0], text: multi[1] ?? "" };
  },
  renderer(token: MathToken): string {
    return `<div class="${MATH_BLOCK_CLASS}">${renderMath(token.text, true)}</div>`;
  },
};

const inlineExtension = {
  name: "mathInline",
  level: "inline" as const,
  start(source: string) {
    const index = source.indexOf("$");
    return index < 0 ? undefined : index;
  },
  tokenizer(source: string): MathToken | undefined {
    if (!source.startsWith("$")) return undefined;
    const match = /^\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(source);
    if (!match) return undefined;
    return { type: "mathInline", raw: match[0], text: match[1] ?? "" };
  },
  renderer(token: MathToken): string {
    return `<span class="${MATH_INLINE_CLASS}">${renderMath(token.text, false)}</span>`;
  },
};

const mathExtensions = [blockExtension, inlineExtension];

let registered = false;

/** 把数学扩展注册到 marked 的全局实例（渲染层走既有的 marked.parse 调用路径，只需注册一次）。 */
export function registerMarkdownMath(): void {
  if (registered) return;
  registered = true;
  marked.use({ extensions: mathExtensions });
}

/** 独立的 Marked 实例（测试与调试用，不影响全局注册状态）。 */
export function createMathMarked(): Marked {
  const instance = new Marked();
  instance.use({ extensions: mathExtensions });
  return instance;
}
