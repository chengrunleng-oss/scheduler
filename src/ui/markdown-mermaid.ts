// TEST-V10-036：Markdown 编译层支持 Mermaid 图（```mermaid 围栏块 → 内联 SVG）。
//
// 做法：先按现有流程把 Markdown 编译 + 消毒成 HTML（mermaid 源码此时还是普通的
// `<pre><code class="language-mermaid">` 代码块），再在消毒之后把这类代码块替换成
// Mermaid 渲染出的 SVG。顺序很关键——SVG 里大量 inline style / foreignObject 标签
// 过不了 DOMPurify 的属性白名单，所以图表必须在消毒之后才注入。
//
// Mermaid 体积较大（含 dagre/cytoscape 等），因此按需动态 import：只有记录里真的出现
// mermaid 代码块时才加载对应 chunk，首屏与无图场景不受影响。
export const MERMAID_CLASS = "mermaid-diagram";
export const MERMAID_ERROR_CLASS = "mermaid-error";
const MERMAID_LANGUAGE_CLASS = "language-mermaid";

type MermaidApi = {
  initialize(config: Record<string, unknown>): void;
  render(id: string, source: string): Promise<{ svg: string }>;
};

let mermaidPromise: Promise<MermaidApi> | null = null;
let initializedSignature = "";
let sequence = 0;

export function containsMermaid(html: string): boolean {
  return html.includes(MERMAID_LANGUAGE_CLASS);
}

/** 从当前主题的 CSS 变量推导 Mermaid 调色板，保证浅色/深色下图表与文档表面一致。 */
function mermaidThemeVariables(): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string): string => {
    const value = style.getPropertyValue(name).trim();
    return value || fallback;
  };
  const surface = read("--doc-surface", "#fdfcf4");
  const text = read("--text", "#172326");
  const line = read("--line-strong", "#b7c6ca");
  const bodyFont = getComputedStyle(document.body).fontFamily || '-apple-system, "Segoe UI", sans-serif';
  return {
    background: surface,
    primaryColor: read("--note-surface", "#ffffff"),
    primaryTextColor: text,
    primaryBorderColor: line,
    lineColor: read("--muted", "#617075"),
    secondaryColor: read("--surface-muted", "#f4f7f7"),
    tertiaryColor: read("--surface-muted", "#f4f7f7"),
    clusterBkg: read("--surface-muted", "#f4f7f7"),
    clusterBorder: read("--doc-line", "#ded8c9"),
    edgeLabelBackground: surface,
    titleColor: text,
    nodeTextColor: text,
    // TEST-V10-035 起公式也用这套字体，图表沿用正文字体（含中文回退）。
    fontFamily: bodyFont,
  };
}

function signatureOf(variables: Record<string, string>): string {
  return Object.entries(variables).map(([key, value]) => `${key}:${value}`).join("|");
}

async function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((module) => (module.default ?? module) as unknown as MermaidApi);
  }
  const mermaid = await mermaidPromise;
  const variables = mermaidThemeVariables();
  const signature = signatureOf(variables);
  // 主题切换后重新 initialize（同一签名只需一次）。
  if (signature !== initializedSignature) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: variables,
      fontFamily: variables.fontFamily,
      flowchart: { htmlLabels: true, curve: "basis", useMaxWidth: true },
      sequence: { useMaxWidth: true },
      gantt: { useMaxWidth: true },
    });
    initializedSignature = signature;
  }
  return mermaid;
}

function errorMessage(error: unknown): string {
  const message = String((error as Error)?.message ?? error ?? "");
  return message.split("\n").find((line) => line.trim().length > 0)?.trim().slice(0, 160) ?? "未知错误";
}

/**
 * 把 HTML 里的 ```mermaid 代码块替换为内联 SVG。
 * 渲染失败时保留原代码块，并在其后插入一条 .mermaid-error 说明（不丢源码、不炸整段）。
 */
export async function renderMermaidDiagrams(html: string): Promise<string> {
  if (!containsMermaid(html)) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  const blocks = [...template.content.querySelectorAll<HTMLElement>(`pre > code.${MERMAID_LANGUAGE_CLASS}`)];
  if (blocks.length === 0) return html;
  let mermaid: MermaidApi;
  try {
    mermaid = await loadMermaid();
  } catch {
    // 加载失败（例如离线环境缺少 chunk）时退化为普通代码块，不影响其它内容。
    return html;
  }
  for (const code of blocks) {
    const source = code.textContent ?? "";
    const pre = code.closest("pre");
    if (!pre) continue;
    try {
      const { svg } = await mermaid.render(`mermaid-diagram-${(sequence += 1)}`, source);
      const container = document.createElement("div");
      container.className = MERMAID_CLASS;
      container.setAttribute("role", "img");
      container.setAttribute("aria-label", "Mermaid 图表");
      container.innerHTML = svg;
      pre.replaceWith(container);
    } catch (error) {
      const note = document.createElement("p");
      note.className = MERMAID_ERROR_CLASS;
      note.textContent = `图表语法有误，已保留源码：${errorMessage(error)}`;
      pre.after(note);
    }
  }
  return template.innerHTML;
}

/** 测试/调试用：清空模块级缓存，便于重复初始化。 */
export function resetMermaidState(): void {
  mermaidPromise = null;
  initializedSignature = "";
  sequence = 0;
}
