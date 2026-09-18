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
        <button class="icon-button" id="undoAction" type="button" title="撤销" aria-label="撤销"><i data-lucide="undo-2"></i></button>
        <button class="icon-button" id="redoAction" type="button" title="重做" aria-label="重做"><i data-lucide="redo-2"></i></button>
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

    <!-- TEST-V10-028：文件夹树从侧栏搬到主面板（侧栏只承担设置）。 -->
    <aside id="folderPanel" class="folder-panel" aria-label="文件夹">
      <div class="section-heading">
        <h2>文件夹</h2>
        <button class="icon-button subtle" id="newFolder" type="button" title="新建根文件夹" aria-label="新建根文件夹"><i data-lucide="folder-plus"></i></button>
      </div>
      <nav id="folderTree" class="folder-tree" aria-label="文件夹树"></nav>
    </aside>

    <section class="board" aria-label="任务列表">
      <div class="board-toolbar">
        <label class="search-wrap"><i data-lucide="search"></i><span class="sr-only">搜索任务</span><input id="searchInput" type="search" placeholder="搜索标题、说明、标签或状态" /></label>
        <div class="segmented view-segments" role="group" aria-label="任务视图">
          <button class="segment view-segment active" data-view="tree_manual" type="button">任务树</button>
          <button class="segment view-segment" data-view="global_priority" type="button">全局优先级</button>
          <button class="segment view-segment" data-view="global_due_date" type="button">全局日期</button>
          <button class="segment view-segment" data-view="priority_then_due_date" type="button">优先级＋日期</button>
        </div>
      </div>
      <div class="filterbar">
        <div class="segmented status-segments" role="group" aria-label="任务状态筛选">
          <button class="segment status-segment active" data-filter="all" type="button">全部</button>
          <button class="segment status-segment" data-filter="active" type="button">待办</button>
          <button class="segment status-segment" data-filter="completed" type="button">已完成</button>
          <button class="segment status-segment" data-filter="discarded" type="button">不再需要</button>
        </div>
        <p id="dragHint" class="mode-hint">任务树中可拖动待办任务和优先级分界线</p>
      </div>
      <div class="list-head" aria-hidden="true"><span>任务</span><span>优先级</span><span>截止日期</span><span>操作</span></div>
      <div id="taskList" class="task-list" role="list" aria-label="任务">
        <div class="task-skeleton" aria-hidden="true"><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div></div>
        <p class="board-loading" role="status">正在读取本地工作区…</p>
      </div>
      <div id="emptyState" class="empty-state" hidden><strong id="emptyStateTitle">没有匹配的任务</strong><span id="emptyStateText">调整筛选条件，或新建一项任务。</span><button id="emptyStateAction" class="button secondary" type="button" hidden></button></div>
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
