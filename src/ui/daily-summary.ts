import { getFolderPath, normalizeDate, STATUS_LABELS, toISODate } from "../domain.js";
import type { AppStore } from "../store.js";
import type { WorkspaceBackend } from "../workspace-backend.js";
import { collectDailySummary, dailySummaryMarkdown, type DailySummary } from "./daily-summary-data.js";
import { createElement } from "./dom.js";
import type { MarkdownRenderer } from "./markdown-render.js";
import type { Elements } from "./selectors.js";

export function createDailySummaryController(
  els: Elements,
  store: AppStore,
  backend: WorkspaceBackend,
  flushWorkspace: () => Promise<boolean>,
  openTask: (taskId: string, workDate: string, recordId?: string) => Promise<void>,
): void {
  let generation = 0;
  let summary: DailySummary | null = null;
  let renderers: MarkdownRenderer[] = [];

  const release = () => {
    for (const renderer of renderers) renderer.release();
    renderers = [];
  };

  function showState(text: string, error = false): void {
    const state = createElement("p", { className: error ? "daily-summary-error" : "daily-summary-state", text });
    state.setAttribute("role", error ? "alert" : "status");
    els.dailySummaryContent.replaceChildren(state);
  }

  async function refresh(): Promise<void> {
    const request = ++generation;
    summary = null;
    els.dailySummaryCopy.disabled = true;
    els.dailySummaryCopy.textContent = "复制 Markdown";
    release();
    const workDate = normalizeDate(els.dailySummaryDate.value);
    if (!workDate || workDate > toISODate()) {
      showState("请选择今天或更早的日期。", true);
      return;
    }
    if (!backend.available) {
      showState("请先创建或打开本地工作区。", true);
      return;
    }
    showState("正在汇总当天的工作记录…");
    const state = store.getState();
    const result = await collectDailySummary(state.tasks, backend, workDate);
    if (request !== generation || !els.dailySummaryDialog.open) return;
    summary = result;
    els.dailySummaryContent.replaceChildren();
    if (result.failedTasks.length) {
      const warning = createElement("p", {
        className: "daily-summary-error",
        text: `${result.failedTasks.length} 个任务读取失败，当前汇总可能不完整：${result.failedTasks.map((task) => task.title).join("、")}。可重新读取，或检查目录权限。`,
      });
      warning.setAttribute("role", "alert");
      els.dailySummaryContent.append(warning);
    }
    if (!result.entries.length) {
      els.dailySummaryContent.append(createElement("p", {
        className: "daily-summary-state",
        text: result.failedTasks.length ? "已读取的任务当天没有工作记录。" : "当天还没有工作记录。打开任务的“工作记录”即可记录进展。",
      }));
      return;
    }
    const recordCount = result.entries.reduce((count, entry) => count + entry.records.length, 0);
    els.dailySummaryContent.append(createElement("p", {
      className: "daily-summary-meta",
      text: `${result.entries.length} 个任务 · ${recordCount} 条记录 · 全工作区`,
    }));
    const { createMarkdownRenderer } = await import("./markdown-render.js");
    if (request !== generation || !els.dailySummaryDialog.open) return;
    for (const { task, records } of result.entries) {
      const entry = createElement("article", { className: "daily-summary-entry" });
      const head = createElement("div", { className: "daily-summary-entry-head" });
      head.append(createElement("h3", { text: task.title }));
      const open = createElement("button", { className: "button secondary daily-summary-open-button", text: "打开任务" });
      open.type = "button";
      open.addEventListener("click", async () => {
        els.dailySummaryDialog.close();
        const record = records.find((item) => !item.conflictOrigin) ?? records[0];
        await openTask(task.id, workDate, record?.id);
      });
      head.append(open);
      entry.append(head, createElement("p", {
        className: "daily-summary-meta",
        text: `${getFolderPath(state.folders, task.folderId)} · ${STATUS_LABELS[task.status]}`,
      }));
      for (const record of records) {
        const renderer = createMarkdownRenderer(backend, task.id, record);
        renderers.push(renderer);
        if (record.conflictOrigin || record.progressPercent !== null) {
          entry.append(createElement("p", {
            className: "daily-summary-meta",
            text: [record.conflictOrigin ? "导入时保留的另一版本" : "", record.progressPercent === null ? "" : `进度 ${record.progressPercent}%`].filter(Boolean).join(" · "),
          }));
        }
        const body = createElement("div", { className: "daily-summary-body rendered-markdown" });
        try {
          body.innerHTML = await renderer.render(record.contentMarkdown || "*本条记录没有正文。*");
        } catch {
          body.textContent = record.contentMarkdown || "本条记录没有正文。";
        }
        if (request !== generation || !els.dailySummaryDialog.open) { renderer.release(); return; }
        entry.append(body);
      }
      els.dailySummaryContent.append(entry);
    }
    els.dailySummaryCopy.disabled = false;
  }

  els.dailySummaryAction.addEventListener("click", async () => {
    if (!(await flushWorkspace())) return;
    els.dailySummaryDate.max = toISODate();
    els.dailySummaryDate.value = toISODate();
    els.dailySummaryDialog.showModal();
    void refresh();
  });
  els.dailySummaryDate.addEventListener("change", () => { void refresh(); });
  els.dailySummaryRetry.addEventListener("click", () => { void refresh(); });
  els.dailySummaryClose.addEventListener("click", () => els.dailySummaryDialog.close());
  els.dailySummaryDialog.addEventListener("close", () => {
    generation += 1;
    summary = null;
    release();
    els.dailySummaryContent.replaceChildren();
  });
  els.dailySummaryCopy.addEventListener("click", async () => {
    if (!summary) return;
    const captured = summary;
    try {
      await navigator.clipboard.writeText(dailySummaryMarkdown(captured));
      if (summary === captured) els.dailySummaryCopy.textContent = "已复制";
    } catch {
      if (summary === captured) els.dailySummaryCopy.textContent = "复制失败，请允许剪贴板访问";
    }
  });
}
