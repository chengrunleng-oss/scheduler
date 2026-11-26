<template>
  <aside id="taskDetail" class="detail-panel" aria-label="任务工作区">
    <div id="detailResizer" class="detail-resizer" role="separator" aria-label="调整任务工作区宽度" aria-orientation="vertical" tabindex="0"></div>
    <!-- TEST-V10-017：放大视图的左右边界，拖动可调文档列宽度（始终居中）。 -->
    <div id="zoomEdgeLeft" class="zoom-edge-handle left" role="separator" aria-orientation="vertical" aria-label="调整放大文档左边界" tabindex="0"></div>
    <div id="zoomEdgeRight" class="zoom-edge-handle right" role="separator" aria-orientation="vertical" aria-label="调整放大文档右边界" tabindex="0"></div>
    <header class="detail-header"><div><p class="eyebrow">当前选择</p><h2>任务工作区</h2></div><div class="detail-header-actions"><button class="icon-button detail-fullscreen" id="detailFullscreen" type="button" title="全屏显示任务工作区（Ctrl+Shift+Enter）" aria-label="全屏显示任务工作区" aria-pressed="false"><i data-lucide="maximize-2"></i></button><button class="icon-button detail-close" id="detailClose" type="button" title="关闭任务工作区（Esc）" aria-label="关闭任务工作区"><i data-lucide="x"></i></button></div></header>
    <div id="openTaskTabs" class="open-task-tabs" role="tablist" aria-label="已打开的任务" hidden></div>
    <div id="workspaceTabs" class="workspace-tabs" role="tablist" aria-label="任务工作区页面">
      <button id="overviewTab" class="workspace-tab active" type="button" role="tab" data-workspace-tab="overview" aria-controls="overviewPanel" aria-selected="true">概览</button>
      <button id="worklogTab" class="workspace-tab" type="button" role="tab" data-workspace-tab="worklog" aria-controls="worklogPanel" aria-selected="false">工作记录</button>
      <button id="attachmentsTab" class="workspace-tab" type="button" role="tab" data-workspace-tab="attachments" aria-controls="attachmentsPanel" aria-selected="false">附件</button>
    </div>
    <div id="detailEmpty" class="detail-empty"><strong>选择任务以查看详情</strong></div>
    <div id="workspaceContent" class="workspace-content" hidden>
      <section id="overviewPanel" class="workspace-panel active" role="tabpanel" aria-labelledby="overviewTab">
        <form id="detailForm" class="detail-form" autocomplete="off">
          <div class="detail-fields">
            <div class="status-line"><div id="detailStatusBadge" class="detail-status"></div><span id="overviewSaveStatus" class="save-status" aria-live="polite">已保存</span></div>
            <!-- TEST-V10-044：内容模块——标题是单行大标题（不是 3 行文本域），说明是无框自适应文本，
                 两块合成一张「内容卡」，与下面的「计划」卡在视觉上分开。 -->
            <section class="detail-section detail-content-section" aria-label="任务内容">
              <label class="detail-title-field">
                <span class="sr-only">任务名称</span>
                <input id="detailTitle" type="text" maxlength="180" required placeholder="任务名称" />
              </label>
              <label class="detail-notes-field">
                <span class="sr-only">说明</span>
                <textarea id="detailNotes" rows="2" maxlength="2000" placeholder="补充背景、步骤或结果"></textarea>
              </label>
            </section>
            <section class="detail-section detail-plan-section" aria-label="任务计划">
            <div class="field-grid">
              <!-- TEST-V10-043：优先级只有两个值，用开关而不是下拉；开关文字随状态变化，配色与列表色条一致。 -->
              <div class="field"><span>优先级</span>
                <button id="detailPrioritySwitch" class="priority-switch" type="button" role="switch" aria-checked="false" aria-label="高优先级">
                  <span class="priority-switch-track"><span class="priority-switch-thumb"></span></span>
                  <span class="priority-switch-text">普通优先级</span>
                  <span class="priority-switch-hint">Alt+1 / Alt+2</span>
                </button>
              </div>
              <label class="field"><span>文件夹</span><select id="detailFolder"></select></label>
            </div>
            <div class="field-grid">
              <div class="field"><span>截止日期</span>
                <input id="detailDueDate" type="date" />
                <!-- TEST-V10-043：日期快捷 chips，不必打开日历就能设今天/明天/下周/清除。 -->
                <div class="date-chips" role="group" aria-label="截止日期快捷设置">
                  <button type="button" class="date-chip" data-due-offset="0">今天</button>
                  <button type="button" class="date-chip" data-due-offset="1">明天</button>
                  <button type="button" class="date-chip" data-due-offset="7">下周</button>
                  <button type="button" class="date-chip date-chip-clear" data-due-clear="true">清除</button>
                </div>
              </div>
              <label class="field"><span>标签</span><input id="detailTag" type="text" maxlength="24" list="detailTagOptions" /><datalist id="detailTagOptions"></datalist></label>
            </div>
            <label class="field"><span>改期原因</span><input id="detailRescheduleReason" type="text" maxlength="120" placeholder="延期时可选填" /></label>
            </section>
            <dl class="timestamps"><div><dt>创建时间</dt><dd id="detailCreatedAt">-</dd></div><div><dt>更新时间</dt><dd id="detailUpdatedAt">-</dd></div></dl>
            <section id="timelineSection" class="timeline-section" aria-labelledby="timelineTitle" hidden><h3 id="timelineTitle">变更记录</h3><ol id="rescheduleTimeline" class="timeline"></ol></section>
          </div>
          <div class="detail-actions"><span class="autosave-hint">编辑后自动保存到本地目录</span><button class="button ghost" id="cancelDetail" type="button">保存并关闭</button><button class="button secondary" type="submit">立即保存</button></div>
        </form>
      </section>
      <section id="worklogPanel" class="workspace-panel worklog-panel" role="tabpanel" aria-labelledby="worklogTab" hidden>
        <!-- TEST-V10-034：左「记录列表」（新建记录与补记日期在这里），右「当前记录」（源码 / 编译稿两块常驻）。
             容器查询挂在面板上（.worklog-panel），因此两栏/单栏排版由 .worklog-workbench 承担。 -->
        <div class="worklog-workbench">
        <section class="worklog-history-section worklog-records" id="worklogHistorySection" aria-labelledby="worklogHistoryTitle"><div class="workspace-section-heading"><button class="icon-button subtle section-collapse-toggle" id="collapseHistory" type="button" title="折叠记录列表" aria-label="折叠记录列表" aria-pressed="false"><i data-lucide="chevron-down"></i></button><h3 id="worklogHistoryTitle">记录</h3><button class="icon-button subtle section-zoom" id="zoomHistory" type="button" title="放大记录列表" aria-label="放大记录列表" aria-pressed="false"></button></div>
          <div class="records-create"><button id="newWorklog" class="button secondary compact-button" type="button"><i data-lucide="circle-plus"></i><span>新建记录</span></button><button id="worklogTrashToggle" class="button ghost compact-button" type="button" aria-pressed="false">回收站</button><label class="compact-field"><span class="sr-only">查看日期</span><input id="worklogDate" type="date" /></label></div>
          <nav id="historyZoomToc" class="history-zoom-toc" aria-label="记录日期目录" hidden></nav>
          <div id="worklogUndo" class="worklog-undo" role="status" hidden><span id="worklogUndoText"></span><button id="undoWorklogDelete" class="button text-button" type="button">撤销删除</button></div>
          <div id="worklogHistory" class="worklog-history"></div>
        </section>
        <section class="editor-section daily-section record-section" id="dailySection" aria-label="当前记录">
          <div class="workspace-section-heading record-heading"><button class="icon-button subtle section-collapse-toggle" id="collapseDaily" type="button" title="折叠当前记录" aria-label="折叠当前记录" aria-pressed="false"><i data-lucide="chevron-down"></i></button><h3>当前记录</h3><time id="worklogRecordDate"></time><span class="record-spacer"></span><label class="progress-field"><span>进度</span><input id="worklogProgress" type="number" min="0" max="100" step="1" inputmode="numeric" /><span>%</span></label><button class="icon-button subtle" id="exportWorklogPdf" type="button" title="导出当前记录为 PDF" aria-label="导出当前记录为 PDF"><i data-lucide="download"></i></button><button class="icon-button subtle section-zoom" id="zoomDaily" type="button" title="放大当前记录" aria-label="放大当前记录" aria-pressed="false"></button></div>
          <div class="workspace-section-body record-body"><div class="record-version-toolbar"><div id="worklogVersionInfo" class="record-version-info" aria-live="polite"></div><div class="record-version-actions">
            <button id="worklogToggleFixed" class="worklog-fixed-switch" type="button" role="switch" aria-label="固定记录" aria-checked="false" aria-disabled="false" hidden><span>固定</span><span class="worklog-fixed-track" aria-hidden="true"><span class="worklog-fixed-thumb"></span></span></button>
            <button id="worklogCompare" class="button ghost compact-button" type="button" hidden>比较记录</button>
          </div></div><div class="editor-save-line"><span id="worklogSaveStatus" class="save-status" aria-live="polite">已保存</span><button id="worklogRetry" class="button text-button" type="button" hidden>重试</button></div>
          <div id="worklogEditor" class="markdown-editor" aria-label="记录源码与编译稿"></div></div>
        </section>
        </div>
      </section>
      <section id="attachmentsPanel" class="workspace-panel attachments-panel" role="tabpanel" aria-labelledby="attachmentsTab" hidden>
        <input id="attachmentFile" class="file-input" type="file" multiple />
        <input id="worklogImportFile" class="file-input" type="file" accept="text/markdown,text/plain,application/json,text/csv,.md,.markdown,.txt,.json,.csv,.log" />
        <input id="attachmentFolder" class="file-input" type="file" webkitdirectory multiple />
        <div class="attachment-toolbar">
          <button id="addAttachment" class="button primary" type="button"><i data-lucide="paperclip"></i><span>添加附件</span></button><button id="uploadFolder" class="button secondary" type="button"><i data-lucide="folder-plus"></i><span>上传文件夹</span></button><button id="newAttachmentFolder" class="button secondary" type="button"><i data-lucide="folder-pen"></i><span>新建文件夹</span></button><button id="deleteSelectedAttachments" class="button secondary" type="button" disabled><i data-lucide="trash-2"></i><span>删除选中</span></button>
          <button id="openTaskFolder" class="button secondary" type="button"><i data-lucide="folder-open"></i><span>打开任务文件夹</span></button>
          <details class="attachment-more">
            <summary class="button secondary" aria-label="更多附件操作"><i data-lucide="more-horizontal"></i><span>更多</span></summary>
            <div class="attachment-more-popup">
              <button id="importWorklog" class="button ghost wide" type="button"><i data-lucide="notebook-tabs"></i><span>导入到当前记录</span></button>
              <button id="migrateEmbeddedImages" class="button ghost wide" type="button"><i data-lucide="images"></i><span>整理内嵌图片</span></button>
            </div>
          </details>
        </div>
        <nav class="attachment-breadcrumb" aria-label="附件目录位置">
          <button id="attachmentUp" class="icon-button subtle" type="button" title="返回上级目录" aria-label="返回上级目录"><i data-lucide="corner-left-up"></i></button>
          <ol id="attachmentBreadcrumb" class="breadcrumb-list"></ol>
        </nav>
        <div id="attachmentLoading" class="attachment-loading" role="status" hidden><span class="spinner" aria-hidden="true"></span><span>正在扫描附件…</span></div>
        <p id="attachmentDropHint" class="attachment-drop-hint">也可以把文件或文件夹直接拖到下方区域上传（文件夹按原层级建目录），单个文件不超过 20 MB；拖动已有附件到文件夹行或面包屑即可移动。</p>
        <div class="storage-meter"><div class="storage-copy"><span>本地附件空间</span><strong id="storageUsage">0 B</strong></div><progress id="storageProgress" max="100" value="0"></progress></div>
        <div id="attachmentList" class="attachment-list"></div>
        <div id="attachmentPreview" class="attachment-preview" hidden></div>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.detail-panel,
.workspace-content,
.workspace-panel {
  min-width: 0;
}

.workspace-tabs {
  isolation: isolate;
}

.detail-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.attachment-drop-hint {
  margin: -6px 0 4px;
  color: var(--muted);
  font-size: 12px;
}

.attachments-panel.drag-over {
  border-radius: 8px;
  background: var(--teal-soft);
  outline: 2px dashed var(--teal);
  outline-offset: -8px;
}
</style>
