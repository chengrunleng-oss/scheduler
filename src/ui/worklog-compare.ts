import { marked } from "marked";
import type { WorkLog } from "../types.js";
import type { WorkspaceBackend } from "../workspace-backend.js";
import { diffWorkLogLines } from "../worklog-versions.js";
import { createElement } from "./dom.js";
import { createMarkdownRenderer, extractAttachmentReferences, transformOutsideCodeFences, type MarkdownRenderer } from "./markdown-render.js";

/** Comparison reads saved snapshots only. It never saves, fixes, or forks a record. */
export async function openWorkLogComparison(backend: WorkspaceBackend, records: WorkLog[], selectedId: string, taskTitle: string): Promise<void> {
  if (records.length < 2) return;
  const selected = records.find((record) => record.id === selectedId) ?? records[0]!;
  const dialog = createElement("dialog", { className: "modal worklog-compare-dialog" });
  dialog.setAttribute("aria-label", "比较工作记录");
  const card = createElement("div", { className: "worklog-compare-card" });
  const heading = createElement("div", { className: "modal-head" });
  heading.append(createElement("h2", { text: "比较工作记录" }));
  const close = button("关闭", "button ghost compact-button");
  close.addEventListener("click", () => dialog.close());
  heading.append(close);
  const subtitle = createElement("p", { className: "worklog-compare-subtitle", text: `${taskTitle} · 只读比较已保存内容` });
  const controls = createElement("div", { className: "worklog-compare-controls" });
  const beforeSelect = selector("比较来源");
  const afterSelect = selector("比较目标");
  const swap = button("交换左右", "button secondary compact-button");
  const mode = createElement("select");
  mode.setAttribute("aria-label", "比较显示方式");
  mode.append(new Option("编译稿", "rendered"), new Option("源码", "source"));
  const changedLabel = createElement("label", { className: "worklog-compare-filter" });
  const changedOnly = createElement("input");
  changedOnly.type = "checkbox";
  changedLabel.append(changedOnly, document.createTextNode("只看变化"));
  controls.append(beforeSelect.label, swap, afterSelect.label, mode, changedLabel);
  const relation = createElement("p", { className: "worklog-compare-relation" });
  const metadata = createElement("div", { className: "worklog-compare-metadata" });
  const body = createElement("div", { className: "worklog-compare-body" });
  body.setAttribute("aria-live", "polite");
  card.append(heading, subtitle, controls, relation, metadata, body);
  dialog.append(card);
  document.body.append(dialog);
  let renderers: MarkdownRenderer[] = [];
  let generation = 0;
  function release(): void { for (const renderer of renderers) renderer.release(); renderers = []; }
  function selector(name: string): { label: HTMLLabelElement; select: HTMLSelectElement } {
    const label = createElement("label", { className: "worklog-compare-selector" });
    label.append(createElement("span", { text: name }));
    const select = createElement("select");
    select.setAttribute("aria-label", name);
    records.forEach((record, index) => {
      const summary = record.contentMarkdown.split("\n").find((line) => line.trim())?.replace(/^[#>*\s-]+/, "").slice(0, 32) || "空记录";
      select.append(new Option(`${record.workDate} · ${summary}${record.deletedAt ? "（回收站）" : ""} · #${index + 1}`, record.id));
    });
    label.append(select);
    return { label, select };
  }
  function column(record: WorkLog, side: "before" | "after"): { section: HTMLElement; content: HTMLElement } {
    const section = createElement("section", { className: `worklog-compare-column ${side}` });
    const title = createElement("h3", { text: `${side === "before" ? "来源" : "目标"} · ${record.workDate}${record.deletedAt ? "（回收站）" : ""}` });
    const content = createElement("div", { className: mode.value === "source" ? "worklog-compare-source" : "rendered-markdown worklog-compare-rendered" });
    section.append(title, content);
    return { section, content };
  }
  async function render(): Promise<void> {
    const currentGeneration = ++generation;
    release();
    const before = records.find((record) => record.id === beforeSelect.select.value)!;
    const after = records.find((record) => record.id === afterSelect.select.value)!;
    const related = (before.chainId ?? before.id) === (after.chainId ?? after.id);
    relation.textContent = before.id === after.id ? "选择了同一版本。" : after.parentId === before.id ? "目标版本直接延续自来源版本。" : related ? "同一记录链中的两个版本。" : "两条独立记录链，没有继承关系。";
    metadata.replaceChildren();
    metadata.append(createElement("span", { text: `进度：${progress(before)} → ${progress(after)}${before.progressPercent === after.progressPercent ? "（未变）" : ""}` }));
    const beforeRefs = new Set(extractAttachmentReferences(before.contentMarkdown));
    const afterRefs = new Set(extractAttachmentReferences(after.contentMarkdown));
    const added = [...afterRefs].filter((id) => !beforeRefs.has(id));
    const removed = [...beforeRefs].filter((id) => !afterRefs.has(id));
    const replaced = [...beforeRefs].filter((id) => afterRefs.has(id) && (before.attachmentRefs?.[id] ?? id) !== (after.attachmentRefs?.[id] ?? id));
    metadata.append(createElement("span", { text: `附件：新增 ${added.length} · 移除 ${removed.length} · 内容版本变化 ${replaced.length}` }));
    const beforeNames = attachmentNames(before.contentMarkdown);
    const afterNames = attachmentNames(after.contentMarkdown);
    for (const [label, ids, names] of [["新增", added, afterNames], ["移除", removed, beforeNames], ["内容版本变化", replaced, afterNames]] as const) {
      if (ids.length) metadata.append(createElement("span", { className: "worklog-compare-attachment-names", text: `${label}：${ids.map((id) => names.get(id) || id).join("、")}` }));
    }
    const diffs = diffWorkLogLines(before.contentMarkdown, after.contentMarkdown);
    const additions = diffs.filter((entry) => entry.kind === "added").length;
    const removals = diffs.filter((entry) => entry.kind === "removed").length;
    metadata.append(createElement("span", { text: `正文：新增 ${additions} 行 · 删除 ${removals} 行` }));
    const left = column(before, "before");
    const right = column(after, "after");
    body.replaceChildren(left.section, right.section);
    if (mode.value === "source") {
      for (const entry of diffs) {
        if (changedOnly.checked && entry.kind === "equal") continue;
        const oldLine = createElement("div", { className: `worklog-diff-line ${entry.kind === "removed" ? "removed" : entry.kind === "added" ? "placeholder" : "equal"}` });
        const newLine = createElement("div", { className: `worklog-diff-line ${entry.kind === "added" ? "added" : entry.kind === "removed" ? "placeholder" : "equal"}` });
        oldLine.textContent = entry.kind === "added" ? " " : `${entry.kind === "removed" ? "− " : "  "}${entry.text || " "}`;
        newLine.textContent = entry.kind === "removed" ? " " : `${entry.kind === "added" ? "+ " : "  "}${entry.text || " "}`;
        left.content.append(oldLine); right.content.append(newLine);
      }
      if (!additions && !removals && changedOnly.checked) left.content.textContent = right.content.textContent = "正文没有变化。";
      return;
    }
    const beforeRenderer = createMarkdownRenderer(backend, before.taskId, before);
    const afterRenderer = createMarkdownRenderer(backend, after.taskId, after);
    renderers = [beforeRenderer, afterRenderer];
    try {
      const html = await Promise.all([beforeRenderer.render(before.contentMarkdown), afterRenderer.render(after.contentMarkdown)]);
      if (generation !== currentGeneration || !dialog.open) return;
      left.content.innerHTML = html[0]!;
      right.content.innerHTML = html[1]!;
      const oldChanges = diffs.filter((entry) => entry.kind !== "added").map((entry) => entry.kind === "removed");
      const newChanges = diffs.filter((entry) => entry.kind !== "removed").map((entry) => entry.kind === "added");
      annotateBlocks(left.content, before.contentMarkdown, oldChanges, "removed", changedOnly.checked);
      annotateBlocks(right.content, after.contentMarkdown, newChanges, "added", changedOnly.checked);
    } catch (error) {
      if (generation === currentGeneration) body.replaceChildren(createElement("p", { text: error instanceof Error ? error.message : "比较内容读取失败，请重试。" }));
    }
  }
  beforeSelect.select.value = selected.parentId && records.some((record) => record.id === selected.parentId) ? selected.parentId : records.find((record) => record.id !== selected.id)!.id;
  afterSelect.select.value = selected.id;
  for (const select of [beforeSelect.select, afterSelect.select, mode]) select.addEventListener("change", () => { void render(); });
  changedOnly.addEventListener("change", () => { void render(); });
  swap.addEventListener("click", () => {
    const previous = beforeSelect.select.value;
    beforeSelect.select.value = afterSelect.select.value;
    afterSelect.select.value = previous;
    void render();
  });
  dialog.addEventListener("close", () => { generation++; release(); dialog.remove(); }, { once: true });
  dialog.showModal();
  await render();
}

function button(text: string, className: string): HTMLButtonElement {
  const result = createElement("button", { text, className });
  result.type = "button";
  return result;
}

function progress(record: WorkLog): string { return record.progressPercent === null ? "未设置" : `${record.progressPercent}%`; }

function attachmentNames(markdown: string): Map<string, string> {
  const names = new Map<string, string>();
  transformOutsideCodeFences(markdown, (text) => {
    for (const match of text.matchAll(/!?\[([^\]]*)\]\(attachment:([^)\s]+)\)/g)) {
      const reference = match[2]!;
      let id = reference;
      try { id = decodeURIComponent(reference); } catch { /* Keep malformed legacy identifiers readable. */ }
      names.set(id, match[1]?.trim() || id);
    }
    return text;
  });
  return names;
}

function annotateBlocks(host: HTMLElement, markdown: string, changes: boolean[], kind: "added" | "removed", onlyChanges: boolean): void {
  const tokens = marked.lexer(markdown.replace(/\r\n?/g, "\n"));
  let line = 0;
  let elementIndex = 0;
  const elements = [...host.children] as HTMLElement[];
  for (const token of tokens) {
    const raw = token.raw ?? "";
    const newlineCount = raw.match(/\n/g)?.length ?? 0;
    const lineCount = newlineCount + (raw.endsWith("\n") ? 0 : 1);
    const changed = changes.slice(line, line + lineCount).some(Boolean);
    line += newlineCount;
    if (token.type === "space" || token.type === "def") continue;
    const element = elements[elementIndex++];
    if (!element) continue;
    if (changed) {
      element.classList.add("worklog-diff-block", kind);
      element.setAttribute("data-change", kind === "added" ? "新增／修改" : "删除／修改");
    } else if (onlyChanges) element.hidden = true;
  }
  if (onlyChanges && !elements.some((element) => !element.hidden)) host.append(createElement("p", { className: "workspace-empty", text: "这一侧没有正文变化。" }));
}
