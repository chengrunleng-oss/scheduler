<template>
  <main class="workspace">
    <!-- TEST-V10-027：左侧导航栏分隔条。热区落在主面板左缘（而不是导航栏右缘），避免压住导航栏的滚动条。 -->
    <div id="sidebarResizer" class="sidebar-resizer" role="separator" aria-label="调整导航栏宽度" aria-orientation="vertical" tabindex="0"></div>
    <header class="topbar">
      <div class="workspace-title">
        <button class="icon-button nav-toggle" id="navToggle" type="button" title="打开设置" aria-label="打开设置"><i data-lucide="panel-left"></i></button>
        <!-- TEST-V10-028：文件夹树常驻主面板。≥881px 折叠该列，≤880px 以覆盖层打开/收起。 -->
        <button class="icon-button" id="folderPanelToggle" type="button" title="折叠文件夹面板" aria-label="折叠文件夹面板" aria-expanded="true"><i data-lucide="folder-tree"></i></button>
        <h2 id="workspaceTitle">全部任务</h2>
      </div>
      <div class="topbar-actions">
        <button id="themeQuickToggle" class="theme-switch" data-theme-toggle type="button" role="switch" aria-label="深色主题" aria-checked="false" title="切换为深色主题"><span class="theme-switch-track" aria-hidden="true"><span class="theme-switch-thumb"></span></span></button>
        <button class="icon-button" id="undoAction" type="button" title="撤销（Ctrl+Z）" aria-label="撤销"><i data-lucide="undo-2"></i></button>
        <button class="icon-button" id="redoAction" type="button" title="重做（Ctrl+Shift+Z）" aria-label="重做"><i data-lucide="redo-2"></i></button>
        <input id="importFile" class="file-input" type="file" accept="application/zip,application/json,.zip,.json" />
        <details id="dataMenu" class="topbar-menu">
          <summary class="icon-button" title="数据" aria-label="数据"><i data-lucide="database"></i></summary>
          <div class="topbar-menu-popup">
            <button class="button ghost wide" id="importData" type="button" title="导入或合并备份" aria-label="导入或合并备份"><i data-lucide="upload"></i><span>导入或合并备份</span></button>
            <button class="button ghost wide" id="importHistory" type="button" title="最近一次导入" aria-label="最近一次导入"><i data-lucide="history"></i><span>最近一次导入</span></button>
            <button class="button ghost wide" id="exportData" type="button" title="导出备份" aria-label="导出备份"><i data-lucide="download"></i><span>导出备份</span></button>
          </div>
        </details>
      </div>
    </header>

    <!-- TEST-V10-028：文件夹树从侧栏搬到主面板（侧栏只承担设置）。
         TEST-V10-029：面板只做导航——新建文件夹走任务树尾部的根级动作。 -->
    <aside id="folderPanel" class="folder-panel" aria-label="文件夹">
      <div class="section-heading">
        <h2>文件夹</h2>
        <button id="clearFolderSelection" class="button text-button clear-folder-selection" type="button">取消全选</button>
      </div>
      <nav id="folderTree" class="folder-tree" aria-label="文件夹树"></nav>
    </aside>

    <section class="board" aria-label="任务列表">
      <section id="workspaceWelcome" class="workspace-welcome" aria-labelledby="workspaceWelcomeTitle" hidden>
        <span class="welcome-icon" aria-hidden="true"><i data-lucide="folder-open"></i></span>
        <p class="eyebrow">你的本地任务工作台</p>
        <h2 id="workspaceWelcomeTitle">从一个工作区开始</h2>
        <p>选择一个本地文件夹，任务、工作记录和附件都会保存在其中。以后打开这个目录，就能接着工作。</p>
        <div class="welcome-actions">
          <button id="createWorkspaceDirectory" class="button primary" type="button"><i data-lucide="folder-plus"></i><span>创建工作区</span></button>
          <button id="openWorkspaceDirectory" class="button secondary" type="button"><i data-lucide="folder-open"></i><span>打开已有工作区</span></button>
        </div>
        <small>首次使用请新建独立的空文件夹（如 SchedulerData），不要选择下载代码的项目目录。已有工作区请选择直接包含 workspace.json 的文件夹。</small>
      </section>
      <div class="board-toolbar">
        <div class="board-search-row">
          <label class="search-wrap"><i data-lucide="search"></i><span class="sr-only">搜索所选文件夹的任务</span><input id="searchInput" type="search" title="聚焦搜索框（/ 或 Ctrl+F）" placeholder="搜索全部任务的标题、说明、标签或状态" /></label>
          <button id="newTaskAction" class="button primary new-task-button" type="button" title="新建任务（Ctrl+N）"><i data-lucide="circle-plus"></i><span>新建任务</span></button>
        </div>
        <div class="quick-filter-row">
          <div class="quick-filters" role="group" aria-label="任务快捷筛选">
            <button class="quick-filter active" data-quick-filter="all" type="button" aria-pressed="true">所有日期</button>
            <button class="quick-filter" data-quick-filter="today" type="button" aria-pressed="false"><i data-lucide="calendar-clock"></i><span>今天与逾期</span></button>
            <button class="quick-filter" data-quick-filter="unscheduled" type="button" aria-pressed="false">未排期</button>
          </div>
          <button id="dailySummaryAction" class="button ghost compact-button" type="button" title="查看跨任务的每日工作记录"><i data-lucide="notebook-tabs"></i><span>每日汇总</span></button>
        </div>
        <div class="task-sort-controls" role="group" aria-label="任务排序" aria-describedby="dragHint">
          <div class="sort-actions">
            <button class="button sort-action" data-sort="priority" type="button" title="各目录内按优先级排列；文件夹按所选分支内待办的最高优先级排列；相同项保留当前顺序"><i data-lucide="arrow-down-wide-narrow"></i>优先级排序</button>
            <button class="button sort-action" data-sort="dueDate" type="button" title="各目录内按截止日期排列；文件夹按所选分支内待办的最早截止日期排列；相同项保留当前顺序"><i data-lucide="calendar-arrow-down"></i>日期排序</button>
          </div>
        </div>
        <!-- TEST-V10-042：状态筛选并入同一行，窄屏由 CSS 折行，省掉一整行工具条。 -->
        <div class="segmented status-segments" role="group" aria-label="任务状态筛选">
          <button class="segment status-segment active" data-filter="all" type="button">全部</button>
          <button class="segment status-segment" data-filter="active" type="button">待办</button>
          <button class="segment status-segment" data-filter="completed" type="button">已完成</button>
          <button class="segment status-segment" data-filter="discarded" type="button">不再需要</button>
        </div>
        <p id="dragHint" class="mode-hint">点击排序整理当前顺序，也可随时拖动调整</p>
        <div id="activeFilters" class="active-filters" role="group" aria-label="当前筛选" hidden><span id="activeTagFilter" class="filter-chip" hidden></span><span id="activeFilterSummary" class="filter-summary"></span><button id="clearTaskFilters" class="button text-button" type="button">清除筛选</button></div>
      </div>
      <div class="list-head" aria-hidden="true"><span>任务</span><span>优先级</span><span>截止日期</span><span>操作</span></div>
      <div id="taskList" class="task-list" role="list" aria-label="任务">
        <div class="task-skeleton" aria-hidden="true"><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div></div>
        <p class="board-loading" role="status">正在读取本地工作区…</p>
      </div>
      <div id="emptyState" class="empty-state" hidden>
        <strong id="emptyStateTitle">没有匹配的任务</strong>
        <span id="emptyStateText">调整筛选条件，或新建一项任务。</span>
        <div class="empty-state-actions">
          <button id="emptyStateAction" class="button secondary" type="button" hidden></button>
          <button id="reselectWorkspaceDirectory" class="button secondary" type="button" hidden>重新选择原目录</button>
        </div>
      </div>
    </section>
  </main>
</template>

<style scoped>
.workspace,
.board,
.board-toolbar,
.filterbar {
  min-width: 0;
}

.topbar-actions {
  flex-wrap: nowrap;
}
</style>
