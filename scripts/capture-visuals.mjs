import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { preview } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = fileURLToPath(new URL("../docs/visual-baselines/", import.meta.url));
const host = "127.0.0.1";
const port = 4180;
const primaryTask = "确定今天最重要的一件事";

function createVisualFixture(includeHierarchy = false) {
  const now = Date.now();
  const fixture = {
    schemaVersion: 5,
    preferences: {
      activeStatusFilter: "all",
      theme: "system",
      viewMode: "tree_manual",
      folderScope: "all",
      defaultTaskDueDate: "none",
      defaultTaskPriority: "low",
      expandedHandledContainers: [],
      navigationCollapsedFolders: [],
      workspaceWidth: 620,
    },
    folders: [
      { id: "folder-work", name: "工作", parentId: null, order: 0, collapsed: false, createdAt: now - 2_000, updatedAt: now - 2_000 },
      { id: "folder-personal", name: "个人", parentId: null, order: 1, collapsed: false, createdAt: now - 1_000, updatedAt: now - 1_000 },
    ],
    tasks: [
      { id: "task-1", title: primaryTask, notes: "写下明确结果，并安排第一个可执行步骤。", descriptionMarkdown: "", priority: "high", dueDate: new Date(now).toISOString().slice(0, 10), tag: "重点", status: "active", folderId: "folder-work", order: 0, resolvedAt: null, pendingResolution: null, rescheduleHistory: [], createdAt: now - 7_200_000, updatedAt: now - 7_200_000 },
      { id: "task-2", title: "安排一段不被打扰的专注时间", notes: "", descriptionMarkdown: "", priority: "low", dueDate: "", tag: "日常", status: "active", folderId: "folder-personal", order: 0, resolvedAt: null, pendingResolution: null, rescheduleHistory: [], createdAt: now - 3_600_000, updatedAt: now - 3_600_000 },
    ],
  };
  if (includeHierarchy) {
    fixture.folders.push({ id: "folder-iteration", name: "本轮迭代", parentId: "folder-work", order: 0, collapsed: false, createdAt: now, updatedAt: now });
    fixture.tasks.push({ ...fixture.tasks[0], id: "task-iteration", title: "检查文件夹多选与树形排序", notes: "", dueDate: "", tag: "体验优化", folderId: "folder-iteration", order: 0 });
  }
  return fixture;
}

await mkdir(output, { recursive: true });
const server = await preview({ root, logLevel: "silent", preview: { host, port, strictPort: true } });
const browser = await chromium.launch();

async function capture(name, viewport, { openWorkspace = false, openImportCenter = false, fullscreen = false, theme = "light", seedWorkspace = true, combinedSort = false } = {}) {
  const page = await browser.newPage({ viewport });
  const directoryName = `visual-${name}`;
  await page.addInitScript((workspaceName) => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      try { await root.removeEntry(workspaceName, { recursive: true }); } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      }
      return root.getDirectoryHandle(workspaceName, { create: true });
    };
  }, directoryName);
  await page.goto(`http://${host}:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  if (seedWorkspace) {
    await page.evaluate((fixture) => localStorage.setItem("task-workbench-state-v5", JSON.stringify(fixture)), createVisualFixture(combinedSort));
    await page.locator("#chooseWorkspaceDirectory").evaluate((button) => button.click());
    await page.locator("#workspaceSetupImport").click();
    await page.waitForFunction(() => document.documentElement.dataset.appReady === "true" && document.querySelector("#workspaceStorageStatus")?.textContent?.includes("本地目录"));
  }
  await page.locator("#themeQuickToggle").evaluate((toggle, value) => {
    if (toggle.getAttribute("aria-checked") !== String(value === "dark")) toggle.click();
  }, theme);
  if (combinedSort) {
    await page.locator('.sort-action[data-sort="priority"]').click();
    await page.locator('.sort-action[data-sort="dueDate"]').click();
    await page.waitForFunction(() => document.querySelector("#taskList")?.getAttribute("aria-busy") === "false");
    await page.waitForFunction(() => !document.getAnimations().some((animation) => animation.effect?.getTiming().duration === 220));
  }
  if (openWorkspace) {
    await page.getByRole("listitem", { name: new RegExp(primaryTask) }).locator(".task-main").click();
  }
  await page.locator(seedWorkspace && openWorkspace ? "#taskDetail.is-open" : seedWorkspace ? ".task-item" : "#workspaceWelcome:not([hidden])").first().waitFor();
  // TEST-V08-012：宽屏打开工作区时等待网格轨道过渡（190ms）结束，避免截图落在动画中间帧。
  if (openWorkspace) await page.waitForTimeout(240);
  // TEST-V10-032：任务工作区全屏（面板铺满视口、侧栏与任务区让位）。
  if (fullscreen) {
    await page.locator("#detailFullscreen").click();
    await page.waitForTimeout(220);
  }
  if (openImportCenter) {
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#dataMenu summary").click();
    await page.locator("#exportData").click();
    const download = await downloadPromise;
    await page.locator("#importFile").setInputFiles(await download.path());
    await page.locator("#importCenterDialog").waitFor({ state: "visible" });
  }

  const geometry = await page.evaluate(() => {
    const importDialog = document.querySelector("#importCenterDialog");
    const importRect = importDialog?.open ? importDialog.getBoundingClientRect() : null;
    const sourceName = document.querySelector("#importSourceName");
    return ({
    documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    bodyOverflow: document.body.scrollWidth - document.body.clientWidth,
    rowOverflow: Math.max(0, ...Array.from(document.querySelectorAll(".task-item"), (row) => row.scrollWidth - row.clientWidth)),
    maxTaskHeight: Math.max(0, ...Array.from(document.querySelectorAll(".task-item"), (row) => row.getBoundingClientRect().height)),
    stackedTaskRows: Array.from(document.querySelectorAll(".task-item"), (row) => {
      const style = getComputedStyle(row);
      if (style.visibility === "hidden" || !style.gridTemplateAreas.includes("main main main")) return null;
      const rect = row.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const main = row.querySelector(".task-main").getBoundingClientRect();
      const title = row.querySelector(".task-title-line").getBoundingClientRect();
      const priority = row.querySelector(".priority").getBoundingClientRect();
      const date = row.querySelector("time").getBoundingClientRect();
      const actions = row.querySelector(".task-actions").getBoundingClientRect();
      const contentWidth = rect.width - Number.parseFloat(style.borderLeftWidth) - Number.parseFloat(style.borderRightWidth) - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      return { contentWidth, mainWidth: main.width, titleWidth: title.width, titleBottom: title.bottom, metadataTop: Math.min(priority.top, date.top, actions.top), height: rect.height };
    }).filter(Boolean),
    sidebarWidth: document.querySelector("#sidebar").getBoundingClientRect().width,
    // TEST-V10-028：抽屉默认关闭（右缘应在视口外），文件夹树在主面板里可见（覆盖层/折叠态为 false）。
    sidebarOnScreen: (() => { const rect = document.querySelector("#sidebar").getBoundingClientRect(); return rect.right > 1 && rect.left < window.innerWidth; })(),
    folderPanelVisible: (() => {
      const panel = document.querySelector("#folderPanel");
      if (!panel || getComputedStyle(panel).display === "none") return false;
      const rect = panel.getBoundingClientRect();
      return rect.width > 1 && rect.right > 1;
    })(),
    workspaceOpen: document.querySelector("#appShell").classList.contains("workspace-open"),
    // TEST-V10-032：全屏态下面板是否真的铺满视口、侧栏与任务区是否让位（非全屏为 null）。
    fullscreen: (() => {
      const shell = document.querySelector("#appShell");
      if (!shell.classList.contains("workspace-full")) return null;
      const panelElement = document.querySelector("#taskDetail");
      const panel = panelElement.getBoundingClientRect();
      return {
        coversViewport: Math.abs(panel.x) <= 1 && Math.abs(panel.y) <= 1 && Math.abs(panel.width - window.innerWidth) <= 1 && Math.abs(panel.height - window.innerHeight) <= 1,
        panelPosition: getComputedStyle(panelElement).position,
        sidebarVisibility: getComputedStyle(document.querySelector("#sidebar")).visibility,
        boardVisibility: getComputedStyle(document.querySelector("main.workspace")).visibility,
        resizerDisplay: getComputedStyle(document.querySelector("#detailResizer")).display,
        buttonPressed: document.querySelector("#detailFullscreen").getAttribute("aria-pressed"),
      };
    })(),
    importDialogOverflow: importRect ? Math.max(0, -importRect.left, importRect.right - window.innerWidth) : 0,
    importSourceName: sourceName ? {
      text: sourceName.textContent?.trim() ?? "",
      width: sourceName.getBoundingClientRect().width,
      visible: getComputedStyle(sourceName).display !== "none" && getComputedStyle(sourceName).visibility !== "hidden",
      clipped: sourceName.scrollWidth > sourceName.clientWidth + 1,
    } : null,
    storageButtonSizes: Array.from(document.querySelectorAll(".workspace-storage-actions .button:not([hidden])"), (button) => ({
      width: button.getBoundingClientRect().width,
      height: button.getBoundingClientRect().height,
    })),
    storageTextVisible: Array.from(document.querySelectorAll(".workspace-storage-status, .workspace-storage-actions .button span"), (node) => getComputedStyle(node).display !== "none"),
    // TEST-V10-025：任务行右侧三列按内容收敛 + 列间距随条目宽度弹性伸缩（表头与首行共用同一套列模板）。
    taskRow: (() => {
      const row = document.querySelector(".task-item");
      const head = document.querySelector(".list-head");
      if (!row || !head || getComputedStyle(head).display === "none") return null;
      const round = (value) => Math.round(value * 100) / 100;
      const rect = (element) => element.getBoundingClientRect();
      const main = row.querySelector(".task-main");
      const priority = row.querySelector(".priority");
      const time = row.querySelector("time");
      const actions = row.querySelector(".task-actions");
      const headLabels = Array.from(head.querySelectorAll("span"), rect);
      const actionButtons = Array.from(actions.querySelectorAll("button"), rect);
      const headStyle = getComputedStyle(head);
      const rowStyle = getComputedStyle(row);
      return {
        gutter: round(rect(priority).left - rect(main).right),
        priorityWidth: round(rect(priority).width),
        dateWidth: round(rect(time).width),
        actionsWidth: round(rect(actions).width),
        // 两个常驻按钮为 85px，逾期任务增加改期按钮为 130px。
        actionButtonsWidth: round(actionButtons.reduce((total, button) => total + button.width, 0) + Math.max(0, actionButtons.length - 1) * 5),
        rightColumnsWidth: round(rect(priority).width + rect(time).width + rect(actions).width),
        headRowOffset: round(Math.max(
          Math.abs(headLabels[1].left - rect(priority).left),
          Math.abs(headLabels[2].left - rect(time).left),
          Math.abs(headLabels[3].right - rect(actions).right),
        )),
        contentBoxOffset: round(Math.max(
          Math.abs((rect(head).left + Number.parseFloat(headStyle.paddingLeft)) - (rect(row).left + Number.parseFloat(rowStyle.borderLeftWidth) + Number.parseFloat(rowStyle.paddingLeft))),
          Math.abs((rect(head).right - Number.parseFloat(headStyle.paddingRight)) - (rect(row).right - Number.parseFloat(rowStyle.paddingRight))),
        )),
        // 只有顶层行（未被文件夹缩进）才和表头是同一套横向基线，缩进行只校验列宽与间隙。
        flush: row.parentElement === document.querySelector("#taskList"),
      };
    })(),
  });
  });
  if (geometry.documentOverflow > 1 || geometry.bodyOverflow > 1 || geometry.rowOverflow > 1) {
    throw new Error(`${name} has horizontal overflow: ${JSON.stringify(geometry)}`);
  }
  if (geometry.importDialogOverflow > 1) throw new Error(`${name} import dialog overflows horizontally: ${geometry.importDialogOverflow}px`);
  if (openImportCenter) {
    const source = geometry.importSourceName;
    if (!source) throw new Error(`${name} is missing #importSourceName`);
    if (!source.text) throw new Error(`${name} import source name is empty`);
    if (!source.visible) throw new Error(`${name} import source name is not visible`);
    if (source.width < 80) throw new Error(`${name} import source name is too narrow: ${source.width}px`);
    if (viewport.width < 720 && source.clipped) throw new Error(`${name} import source name text is clipped on mobile`);
  }
  // Two title lines, a tag, and 44px touch actions need up to 144px in stacked rows.
  const taskHeightLimit = viewport.width <= 620 || geometry.stackedTaskRows.length ? 144 : 132;
  if (geometry.maxTaskHeight > taskHeightLimit) {
    throw new Error(`${name} task row exceeds ${taskHeightLimit}px: ${geometry.maxTaskHeight}px`);
  }
  for (const row of geometry.stackedTaskRows) {
    if (row.mainWidth < row.contentWidth - 1 || row.titleWidth < row.contentWidth - 1) throw new Error(`${name} stacked title does not use the row width: ${JSON.stringify(row)}`);
    if (row.metadataTop < row.titleBottom - 1) throw new Error(`${name} stacked task metadata overlaps its title: ${JSON.stringify(row)}`);
  }
  // TEST-V10-028：侧栏是覆盖式抽屉（截图时默认关闭，不应出现在画面里）；
  // 文件夹树已搬到主面板：≥881px 为常驻左列。
  if (geometry.sidebarOnScreen) throw new Error(`${name} shows the settings drawer while it should stay closed.`);
  if (viewport.width >= 881 && !geometry.folderPanelVisible) throw new Error(`${name} hides the folder panel on a desktop viewport.`);
  // TEST-V10-025/026：宽列表共享列模板，操作列贴合两个常驻按钮，逾期时再增加改期；
  // 列间距随宽度伸缩（8–22px），表头与行内控件对齐。
  if (geometry.taskRow) {
    const row = geometry.taskRow;
    if (row.gutter < 8 || row.gutter > 22) throw new Error(`${name} task row gutter is out of range: ${JSON.stringify(row)}`);
    if (row.priorityWidth !== 40) throw new Error(`${name} priority column is not content-tight: ${JSON.stringify(row)}`);
    if (row.actionsWidth !== Math.max(85, row.actionButtonsWidth)) throw new Error(`${name} actions column does not match its buttons: ${JSON.stringify(row)}`);
    if (row.actionsWidth > 130) throw new Error(`${name} actions column reserves unused button space: ${JSON.stringify(row)}`);
    if (row.dateWidth < 64 || row.dateWidth > 112) throw new Error(`${name} date column is out of range: ${JSON.stringify(row)}`);
    if (row.rightColumnsWidth > 282) throw new Error(`${name} right-hand columns still waste width: ${JSON.stringify(row)}`);
    if (row.flush && row.headRowOffset > 1.5) throw new Error(`${name} list header does not line up with the row columns: ${JSON.stringify(row)}`);
    if (row.flush && row.contentBoxOffset > 1) throw new Error(`${name} list header content box is offset from the row content box: ${JSON.stringify(row)}`);
  }
  // TEST-V10-032：全屏态下面板必须铺满视口、侧栏与任务区让位、分隔条隐藏、按钮进入按下态。
  if (fullscreen) {
    const state = geometry.fullscreen;
    if (!state) throw new Error(`${name} did not enter workspace full screen.`);
    if (!state.coversViewport || state.panelPosition !== "fixed") throw new Error(`${name} full-screen panel does not cover the viewport: ${JSON.stringify(state)}`);
    if (state.sidebarVisibility !== "hidden" || state.boardVisibility !== "hidden") throw new Error(`${name} keeps the sidebar/board visible in full screen: ${JSON.stringify(state)}`);
    if (state.resizerDisplay !== "none") throw new Error(`${name} keeps the workspace resizer in full screen: ${JSON.stringify(state)}`);
    if (state.buttonPressed !== "true") throw new Error(`${name} full-screen button is not pressed: ${JSON.stringify(state)}`);
  } else if (geometry.fullscreen) {
    throw new Error(`${name} entered full screen unexpectedly: ${JSON.stringify(geometry.fullscreen)}`);
  }
  await page.screenshot({ path: `${output}${name}.png`, fullPage: true });
  await page.close();
  return { name, viewport, ...geometry };
}

try {
  const results = [];
  results.push(await capture("workspace-empty", { width: 1440, height: 900 }, { seedWorkspace: false }));
  results.push(await capture("workspace-overview", { width: 1440, height: 900 }, { openWorkspace: true, theme: "dark" }));
  // TEST-V10-032：任务工作区全屏（浅色，面板铺满 1440×900）。
  results.push(await capture("workspace-fullscreen", { width: 1440, height: 900 }, { openWorkspace: true, fullscreen: true }));
  results.push(await capture("workspace-standard", { width: 1024, height: 768 }));
  results.push(await capture("workspace-combined-sort", { width: 1440, height: 900 }, { combinedSort: true }));
  results.push(await capture("workspace-sort-mobile", { width: 390, height: 844 }, { combinedSort: true }));
  results.push(await capture("workspace-tablet", { width: 768, height: 1024 }));
  results.push(await capture("workspace-mobile", { width: 390, height: 844 }, { openWorkspace: true }));
  results.push(await capture("import-center", { width: 1440, height: 900 }, { openImportCenter: true }));
  results.push(await capture("import-center-mobile", { width: 390, height: 844 }, { openImportCenter: true }));
  console.table(results);
} finally {
  await browser.close();
  await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
}
