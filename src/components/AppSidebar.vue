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
      <div class="field-grid display-grid">
        <label class="field"><span>主题</span><select id="themeSelect" aria-label="主题"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label>
      </div>
      <button id="shortcutHelp" class="button ghost wide" type="button" aria-label="查看键盘快捷键"><i data-lucide="keyboard"></i><span>键盘快捷键</span></button>
    </details>

    <details class="sidebar-section ai-section" id="aiSection">
      <summary><span><i data-lucide="sparkles"></i>AI 助手</span></summary>
      <div class="field-grid ai-grid">
        <label class="field"><span>通道</span><select id="aiChannelSelect" aria-label="AI 通道"><option value="">未选择</option><option value="local">本地模型（Ollama）</option><option value="cloud">云端 DeepSeek API</option></select></label>
        <label class="field"><span>模型</span><input id="aiModel" type="text" maxlength="80" placeholder="deepseek-reasoner" aria-label="模型 id" /></label>
        <label class="field"><span>端点 baseURL</span><input id="aiBaseUrl" type="text" maxlength="200" placeholder="https://api.deepseek.com" aria-label="模型端点 baseURL" /></label>
        <label class="field"><span>API key</span><input id="aiApiKey" type="password" autocomplete="off" maxlength="200" placeholder="仅保存在本机" aria-label="API key" /></label>
        <label class="field field-inline"><span>仅本次会话</span><input id="aiSessionOnly" type="checkbox" aria-label="API key 仅本次会话有效，不落盘" /></label>
        <label class="field field-inline"><span>发送前预览确认</span><input id="aiConfirmBeforeSend" type="checkbox" aria-label="每次云端调用前确认将发送的内容（默认关闭，直发）" /></label>
      </div>
      <p class="field-note">云端调用会把当前项目资料与对话发送到上面的端点；默认直发（不再逐次弹窗），每次发送都写一条本机元数据记录，可在 AI 面板点「云端直发」标记恢复逐次确认。附件原文件不会上传：只有 AI 明确调用读取工具时，才把文本类附件的正文抽取出来。</p>
      <div class="ai-actions">
        <button id="aiSaveSettings" class="button secondary wide" type="button" aria-label="保存 AI 设置"><i data-lucide="save"></i><span>保存 AI 设置</span></button>
        <button id="aiTestConnection" class="button ghost wide" type="button" aria-label="测试连通性"><i data-lucide="plug-zap"></i><span>测试连通性</span></button>
        <button id="aiClearSettings" class="button ghost wide" type="button" aria-label="清除 AI 设置"><i data-lucide="eraser"></i><span>清除 AI 设置</span></button>
      </div>
      <p id="aiSettingsStatus" class="field-note" role="status" aria-live="polite"></p>
      <div class="section-heading ai-log-heading"><h3>最近发送</h3><button id="aiClearSendLog" class="icon-button subtle" type="button" title="清空发送记录" aria-label="清空发送记录"><i data-lucide="trash-2"></i></button></div>
      <ul id="aiSendLog" class="ai-send-log" aria-label="最近 AI 发送记录"></ul>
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

.ai-grid {
  grid-template-columns: 1fr;
}

.ai-actions {
  display: grid;
  gap: 6px;
  margin-top: 9px;
}

.ai-log-heading {
  justify-content: space-between;
  margin-top: 10px;
}

.ai-log-heading h3 {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
}

.ai-send-log {
  display: grid;
  gap: 4px;
  max-height: 168px;
  margin: 6px 0 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.ai-send-item {
  display: grid;
  gap: 1px;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 5px 7px;
  font-size: 11px;
}

.ai-send-time {
  color: var(--muted);
}

.ai-send-empty {
  margin: 0;
  color: var(--muted);
  font-size: 11px;
}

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
