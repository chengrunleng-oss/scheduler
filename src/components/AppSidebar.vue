<template>
  <aside id="sidebar" class="sidebar" aria-label="任务导航">
    <header class="brand">
      <!-- TEST-V10-030：关闭按钮就是顶栏「打开设置」按钮的位置与尺寸（第一格 40×40、左 20 / 上 12）。
           TEST-V10-031：去掉「任」方块，标题「设置」靠抽屉右上角。 -->
      <button class="icon-button sidebar-close" id="sidebarClose" type="button" title="关闭设置" aria-label="关闭设置"><i data-lucide="x"></i></button>
      <div class="brand-copy"><h1>设置</h1></div>
    </header>

    <details class="sidebar-section defaults-section">
      <summary><span><i data-lucide="settings-2"></i>新任务默认值</span></summary>
      <div class="field-grid defaults-grid">
        <label class="field"><span>截止日期</span><select id="defaultDueDate"><option value="today">今天</option><option value="tomorrow">明天</option><option value="next_workday">下个工作日</option><option value="in_3_days">3 天后</option><option value="in_7_days">7 天后</option><option value="this_friday">本周五</option><option value="next_monday">下周一</option><option value="none">不设置</option></select></label>
        <label class="field"><span>优先级</span><select id="defaultPriority"><option value="high">高</option><option value="low">低</option></select></label>
        <label class="field"><span>近期活跃标记</span><select id="recentWorklogDays" aria-label="近期活跃标记的时间窗口"><option value="7">一周内（默认）</option><option value="1">今天</option><option value="3">三天内</option><option value="14">两周内</option><option value="30">一个月内</option><option value="0">关闭标记</option></select></label>
      </div>
    </details>

    <details class="sidebar-section display-section" open>
      <summary><span><i data-lucide="settings-2"></i>显示</span></summary>
      <div class="theme-settings">
        <div class="theme-setting-row"><span>深色主题</span><button id="themeToggle" class="theme-switch" data-theme-toggle type="button" role="switch" aria-label="深色主题" aria-checked="false"><span class="theme-switch-track" aria-hidden="true"><span class="theme-switch-thumb"></span></span></button></div>
        <label class="field field-inline"><span>跟随系统</span><input id="themeSystem" type="checkbox" aria-label="主题跟随系统" /></label>
      </div>
      <!-- TEST-V10-043：界面风格（版式/密度）可选，与明暗主题正交。 -->
      <div class="field">
        <span>界面风格</span>
        <div id="interfaceStyle" class="segmented interface-segments" role="group" aria-label="界面风格">
          <button class="segment interface-style-segment active" data-style-value="default" type="button" aria-pressed="true">默认</button>
          <button class="segment interface-style-segment" data-style-value="paper" type="button" aria-pressed="false">纸感</button>
          <button class="segment interface-style-segment" data-style-value="compact" type="button" aria-pressed="false">紧凑</button>
          <button class="segment interface-style-segment" data-style-value="minimal" type="button" aria-pressed="false">极简</button>
          <button class="segment interface-style-segment" data-style-value="contrast" type="button" aria-pressed="false">高对比</button>
          <button class="segment interface-style-segment" data-style-value="card" type="button" aria-pressed="false">卡片</button>
          <button class="segment interface-style-segment" data-style-value="magazine" type="button" aria-pressed="false">杂志</button>
          <button class="segment interface-style-segment" data-style-value="swiss" type="button" aria-pressed="false">瑞士</button>
        </div>
      </div>
      <button id="shortcutHelp" class="button ghost wide" type="button" title="查看键盘快捷键（? 或 Ctrl+?）" aria-label="查看键盘快捷键"><i data-lucide="keyboard"></i><span>键盘快捷键</span></button>
    </details>

    <section class="sidebar-section workspace-storage-section">
      <div class="section-heading"><h2>工作区</h2><span id="workspaceStorageIndicator" class="workspace-storage-indicator" aria-hidden="true"></span></div>
      <p id="workspaceStorageStatus" class="workspace-storage-status">尚未选择本地工作区</p>
      <div class="workspace-storage-actions">
        <button id="chooseWorkspaceDirectory" class="button secondary wide" type="button" title="选择本地目录" aria-label="选择本地目录"><i data-lucide="folder-open"></i><span>选择本地目录</span></button>
        <button id="reauthorizeWorkspaceDirectory" class="button ghost wide" type="button" title="重新授权原目录" aria-label="重新授权原目录" hidden><i data-lucide="folder-pen"></i><span>重新授权原目录</span></button>
      </div>
    </section>

    <section class="sidebar-section overview-section">
      <div class="section-heading"><h2>任务概览</h2></div>
        <label class="field field-inline"><span>列表显示说明</span><input id="showTaskNotesInList" type="checkbox" aria-label="在任务列表显示说明" /></label>
      <div class="metric-grid">
        <div class="metric"><span id="metricActive">0</span><small>待办</small></div>
        <div class="metric"><span id="metricCompleted">0</span><small>完成</small></div>
        <div class="metric"><span id="metricDiscarded">0</span><small>不再需要</small></div>
        <div class="metric"><span id="metricDue">0</span><small>今日/逾期</small></div>
      </div>
    </section>
  </aside>
</template>

<style scoped>
.brand-copy,
.section-heading,
.defaults-grid,
.metric-grid {
  min-width: 0;
}

.brand-copy h1,
.section-heading h2 {
  letter-spacing: 0;
}

.workspace-storage-status {
  overflow: hidden;
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-storage-actions {
  display: grid;
  gap: 6px;
  margin-top: 9px;
}

.workspace-storage-actions .button {
  justify-content: flex-start;
}

.workspace-storage-indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--muted);
}

.workspace-storage-indicator.local { background: var(--completed); }
.workspace-storage-indicator.attention { background: var(--pending); }

@media (min-width: 881px) and (max-width: 1180px) {
  .workspace-storage-section {
    display: grid;
    justify-items: center;
    padding-inline: 16px;
  }

  .workspace-storage-section .section-heading {
    min-height: 8px;
    justify-content: center;
  }

  .workspace-storage-section .section-heading h2,
  .workspace-storage-status,
  .workspace-storage-actions .button span {
    display: none;
  }

  .workspace-storage-actions {
    justify-items: center;
    margin-top: 7px;
  }

  .workspace-storage-actions .button {
    width: 40px;
    min-width: 40px;
    height: 40px;
    min-height: 40px;
    justify-content: center;
    padding: 0;
  }
}
</style>
