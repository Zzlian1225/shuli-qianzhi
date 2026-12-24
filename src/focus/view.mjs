import { renderTimeSand, timeSandModel } from "./time-sand.mjs";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function formatDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil(Number(milliseconds || 0) / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatMinutes(value) {
  const minutes = Math.max(0, Number(value || 0));
  return Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1);
}

function timerCopy(timer) {
  const copies = {
    ready: ["静候一念", "选择任务，让第一粒时之砂落下"],
    focusing: ["凝神 · 流沙", "当前专注由真实目标时间驱动"],
    "focus-ended": ["本轮已抵达", "完成记录、进入休息，或再延长五分钟"],
    resting: ["松弦 · 回息", "让眼睛离开屏幕，让记忆完成沉淀"],
    "rest-ended": ["休息完成", "状态已经保存，可以开始下一轮"],
    paused: ["时砂悬停", timer?.phase === "rest" ? "休息计时已暂停" : "专注计时已暂停"],
    "recovery-required": ["需要校准", "设备时间发生较大变化，请选择恢复方式"],
  };
  return copies[timer?.mode] || copies.ready;
}

function timerActions(timer, hasTask) {
  if (timer.mode === "ready") return `<button class="focus-button is-primary" type="button" data-motion-effect="press" data-focus-action="start" ${hasTask ? "" : "disabled"}>开始专注</button>`;
  if (["focusing", "resting"].includes(timer.mode)) return `
    <button class="focus-button is-primary" type="button" data-motion-effect="press" data-focus-action="pause">暂停</button>
    <button class="focus-button" type="button" data-motion-effect="press" data-focus-action="extend">+ 5 分钟</button>
    ${timer.phase === "focus" ? '<button class="focus-button is-quiet" type="button" data-motion-effect="press" data-focus-dialog="early">提前结束</button>' : '<button class="focus-button is-quiet" type="button" data-motion-effect="press" data-focus-action="finish-rest-early">结束休息</button>'}`;
  if (timer.mode === "paused") return `
    <button class="focus-button is-primary" type="button" data-motion-effect="press" data-focus-action="resume">继续</button>
    <button class="focus-button" type="button" data-motion-effect="press" data-focus-action="extend">+ 5 分钟</button>
    ${timer.phase === "focus" ? '<button class="focus-button is-quiet" type="button" data-motion-effect="press" data-focus-dialog="early">提前结束</button>' : '<button class="focus-button is-quiet" type="button" data-motion-effect="press" data-focus-action="finish-rest-early">结束休息</button>'}`;
  if (timer.mode === "focus-ended") return `
    <button class="focus-button is-primary" type="button" data-motion-effect="complete-burst" data-focus-action="complete">完成本轮</button>
    <button class="focus-button" type="button" data-motion-effect="press" data-focus-action="rest">开始休息</button>
    <button class="focus-button is-quiet" type="button" data-motion-effect="press" data-focus-action="extend">再专注 5 分钟</button>`;
  if (timer.mode === "rest-ended") return '<button class="focus-button is-primary" type="button" data-motion-effect="complete-burst" data-focus-action="finish-rest">完成休息</button>';
  if (timer.mode === "recovery-required") return `
    <button class="focus-button is-primary" type="button" data-motion-effect="press" data-focus-action="recover-keep">保留剩余时间</button>
    <button class="focus-button is-quiet" type="button" data-motion-effect="press" data-focus-action="recover-discard">放弃本轮</button>`;
  return "";
}

function taskRail(model) {
  const tasks = model.tasks.filter((task) => !task.deletedAt);
  if (!tasks.length) return `
    <div class="focus-empty is-composed">
      <span aria-hidden="true">◇</span>
      <strong>还没有今日任务</strong>
      <p>先写下一件明确的小事，时之砂才知道为谁流动。</p>
      <button class="focus-button is-primary" type="button" data-focus-dialog="task">创建第一个任务</button>
    </div>`;
  return tasks.map((task) => {
    const selected = task.id === model.selectedTaskId;
    const cycles = `${task.completedCycles}/${Math.max(1, task.estimatedCycles)}`;
    return `<article class="focus-task-card ${selected ? "is-selected" : ""}">
      <button type="button" class="focus-task-card__select" data-motion-effect="select-trace" data-focus-task="${escapeHtml(task.id)}" aria-pressed="${selected}" aria-label="${escapeHtml(task.title)}，${cycles} 轮">
        <span class="focus-task-card__status" aria-hidden="true"></span>
        <span><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(task.subjectId || "未分类")} · ${cycles} 轮</small></span>
      </button>
      <button type="button" class="focus-icon-button" data-focus-delete-task="${escapeHtml(task.id)}" aria-label="归档 ${escapeHtml(task.title)}">×</button>
    </article>`;
  }).join("");
}

function archivedTasks(tasks) {
  const archived = tasks.filter((task) => task.deletedAt);
  if (!archived.length) return "";
  return `<details class="focus-archived-tasks"><summary>已归档任务（${archived.length}）</summary><div>${archived.map((task) => `
    <span><strong>${escapeHtml(task.title)}</strong><button type="button" class="focus-text-button" data-focus-restore-task="${escapeHtml(task.id)}">恢复</button></span>`).join("")}</div></details>`;
}

function heatmap(model) {
  const cells = (days) => days.map((day) => `<button
    class="focus-heat-cell"
    type="button"
    role="gridcell"
    data-focus-heat-cell="${escapeHtml(day.date)}"
    data-level="${day.level}"
    aria-label="${escapeHtml(day.date)}，${formatMinutes(day.effectiveMinutes)} 分钟，${day.completedSessions} 次有效专注"
    title="${escapeHtml(day.date)} · ${formatMinutes(day.effectiveMinutes)} 分钟"
  ></button>`).join("");
  return Array.from({ length: 7 }, (_, row) => `<div class="focus-heat-row" role="row">${cells(model.heatmap.filter((_, index) => index % 7 === row))}</div>`).join("");
}

function historyRows(history) {
  if (!history.length) return '<tr class="focus-history-empty"><td colspan="6">当前筛选下没有真实学习记录。</td></tr>';
  return history.map((session) => `<tr data-focus-history-row>
    <td><time datetime="${escapeHtml(session.localDay)}">${escapeHtml(session.localDay)}</time></td>
    <td><strong>${escapeHtml(session.taskSnapshot?.title || session.note || "未命名学习")}</strong><small>${escapeHtml(session.subjectId || "未分类")}</small></td>
    <td>${formatMinutes(session.actualMs / 60_000)} 分钟</td>
    <td><span class="focus-provenance" data-source="${escapeHtml(session.source)}">${session.source === "manual" ? "手动补记" : "计时器"}</span></td>
    <td>${session.reason === "completed" ? "完成" : session.reason === "interrupted" ? "中断" : "放弃"}</td>
    <td><button type="button" class="focus-text-button" data-focus-delete-session="${escapeHtml(session.id)}" aria-label="删除 ${escapeHtml(session.taskSnapshot?.title || session.note || "学习记录")}">删除</button></td>
  </tr>`).join("");
}

function deletedSessions(records) {
  const deleted = records.filter((session) => session.deletedAt);
  if (!deleted.length) return "";
  return `<details class="focus-deleted-records"><summary>已删除记录（${deleted.length}）</summary><div>${deleted.map((session) => `
    <span><strong>${escapeHtml(session.taskSnapshot?.title || session.note || "学习记录")}</strong><small>${escapeHtml(session.localDay)}</small><button type="button" class="focus-text-button" data-focus-restore-session="${escapeHtml(session.id)}">恢复</button></span>`).join("")}</div></details>`;
}

function distributionRows(summary) {
  const rows = Object.entries(summary.subjectMinutes || {});
  if (!rows.length) return '<tr><td colspan="2">暂无学科分布</td></tr>';
  return rows.map(([subject, minutes]) => `<tr><th scope="row">${escapeHtml(subject)}</th><td>${formatMinutes(minutes)} 分钟</td></tr>`).join("");
}

function syncConflict(sync) {
  if (sync?.status !== "conflict" || !sync.conflict) return "";
  return `<section class="focus-sync-conflict" role="alert" aria-labelledby="focusSyncConflictTitle">
    <div><p class="eyebrow">CROSS-DEVICE TIMER</p><h2 id="focusSyncConflictTitle">另一台设备也在计时</h2><p>系统没有自动覆盖本机进度。请选择保留本机、接管另一设备，或放弃本机计时。</p></div>
    <div class="focus-sync-conflict__actions">
      <button class="focus-button is-primary" type="button" data-focus-conflict="takeover">接管另一设备计时</button>
      <button class="focus-button" type="button" data-focus-conflict="keep-both">保留本机计时</button>
      <button class="focus-button is-quiet" type="button" data-focus-conflict="discard-local">放弃本机计时</button>
    </div>
  </section>`;
}

function content(model) {
  const [timerTitle, timerDescription] = timerCopy(model.timer);
  const selectedTask = model.tasks.find((task) => task.id === model.selectedTaskId && !task.deletedAt);
  const timerTotalMs = (model.timer.phase === "rest" ? model.timer.restMinutes : model.timer.focusMinutes) * 60_000;
  const sand = timeSandModel({ ...model.timer, durationMs: timerTotalMs });
  const visibleHistory = model.history.slice(0, 200);
  return `
    <header class="focus-center__header">
      <div><p class="eyebrow">TIME SAND · 时之砂</p><h1 id="focusTitle">把今天交给一粒一粒的时间</h1><p>任务、专注、休息与复盘都在同一条真实时间线上。</p></div>
      <div class="focus-sync-badge" data-status="${escapeHtml(model.sync.status)}" role="status" aria-live="polite"><i aria-hidden="true"></i>${escapeHtml(model.sync.label)}</div>
    </header>

    ${model.error ? `<div class="focus-inline-error" role="alert"><strong>暂时无法完成操作</strong><span>${escapeHtml(model.error)}</span><button type="button" data-focus-action="retry">重试</button></div>` : ""}
    ${syncConflict(model.sync)}

    <div class="focus-center__workspace">
      <aside class="focus-task-rail" aria-labelledby="focusTasksTitle">
        <header><div><p class="eyebrow">TODAY'S ORBIT</p><h2 id="focusTasksTitle">今日任务</h2></div><button class="focus-icon-button is-add" type="button" data-focus-dialog="task" aria-label="新建任务">+</button></header>
        <div class="focus-task-list">${taskRail(model)}</div>
        ${archivedTasks(model.tasks)}
      </aside>

      <main class="focus-timer-stage" data-focus-timer-stage data-mode="${escapeHtml(model.timer.mode)}" data-sand-palette="${sand.palette}">
        <div class="focus-timer-stage__copy"><p class="eyebrow">ACTIVE RITUAL</p><h2>${escapeHtml(timerTitle)}</h2><p>${escapeHtml(timerDescription)}</p></div>
        ${renderTimeSand(sand)}
        <div class="focus-timer-readout" role="timer" aria-live="off">
          <span data-focus-current-task>${escapeHtml(selectedTask?.title || "尚未选择任务")}</span>
          <strong data-focus-time>${formatDuration(model.timer.mode === "ready" ? model.timer.focusMinutes * 60_000 : model.timer.remainingMs)}</strong>
          <small data-focus-timer-label>${escapeHtml(timerTitle)}</small>
        </div>
        <div class="focus-presets" aria-label="专注时长预设">
          ${[[25, 5], [45, 10], [50, 10]].map(([focus, rest]) => `<button type="button" data-motion-effect="select-trace" data-focus-preset="${focus},${rest}" aria-pressed="${model.focusMinutes === focus && model.restMinutes === rest}">${focus} / ${rest}</button>`).join("")}
        </div>
        <div class="focus-timer-actions" data-focus-timer-actions>${timerActions(model.timer, Boolean(selectedTask))}</div>
      </main>

      <aside class="focus-today" aria-labelledby="focusTodayTitle">
        <header><p class="eyebrow">TODAY</p><h2 id="focusTodayTitle">今日结算</h2></header>
        <dl class="focus-metrics">
          <div><dt>今日有效专注</dt><dd><strong>${formatMinutes(model.summary.todayEffectiveMinutes)}</strong><span>分钟</span></dd></div>
          <div><dt>完成轮次</dt><dd><strong>${model.summary.todayCompletedSessions}</strong><span>轮</span></dd></div>
          <div><dt>连续学习</dt><dd><strong>${model.summary.currentStreakDays}</strong><span>天</span></dd></div>
          <div><dt>本周累计</dt><dd><strong>${formatMinutes(model.summary.thisWeekEffectiveMinutes)}</strong><span>分钟</span></dd></div>
        </dl>
        <button class="focus-button is-secondary" type="button" data-focus-dialog="manual">补记学习</button>
        <p class="focus-data-note">仅完成且不少于 1 分钟的专注计入热力图；中断与放弃保留在历史中。</p>
      </aside>
    </div>

    <section class="focus-heatmap-panel" aria-labelledby="focusHeatmapTitle">
      <header><div><p class="eyebrow">365-DAY CONSTELLATION</p><h2 id="focusHeatmapTitle">学习热力图</h2></div><p>颜色只代表有效专注分钟，不制造虚假活跃。</p></header>
      <div class="focus-heat-scroll"><div class="focus-heat-grid" role="grid" aria-label="过去 365 天学习热力图">${heatmap(model)}</div></div>
      <div class="focus-heat-legend" aria-label="热力等级"><span>少</span>${[0, 1, 2, 3, 4, 5].map((level) => `<i data-level="${level}" aria-hidden="true"></i>`).join("")}<span>多</span></div>
    </section>

    <section class="focus-history-panel" aria-labelledby="focusHistoryTitle">
      <header class="focus-history-heading"><div><p class="eyebrow">TIME LEDGER</p><h2 id="focusHistoryTitle">时间记录</h2></div><div class="focus-export-actions"><button class="focus-button is-quiet" type="button" data-focus-export="json">导出 JSON</button><button class="focus-button is-quiet" type="button" data-focus-export="csv">导出 CSV</button></div></header>
      <form class="focus-history-filters" data-focus-filters>
        <label>开始日期<input type="date" name="start" value="${escapeHtml(model.filters.start || "")}"></label>
        <label>结束日期<input type="date" name="end" value="${escapeHtml(model.filters.end || "")}"></label>
        <label>记录来源<select name="source"><option value="">全部来源</option><option value="timer" ${model.filters.source === "timer" ? "selected" : ""}>计时器</option><option value="manual" ${model.filters.source === "manual" ? "selected" : ""}>手动补记</option></select></label>
        <label>搜索记录<input type="search" name="query" value="${escapeHtml(model.filters.query || "")}" placeholder="任务、学科或备注"></label>
        <button class="focus-button is-secondary" type="submit">筛选</button>
        <button class="focus-text-button" type="button" data-focus-action="clear-filters">清除</button>
      </form>
      <p class="focus-history-count">显示最近 ${visibleHistory.length} 条，共 ${model.history.length} 条；筛选与导出仍覆盖全部匹配记录。</p>
      <div class="focus-history-layout">
        <div class="focus-table-scroll" tabindex="0" role="region" aria-label="时间记录表，可横向滚动"><table class="focus-history-table"><thead><tr><th>日期</th><th>学习内容</th><th>时长</th><th>来源</th><th>结果</th><th><span class="sr-only">操作</span></th></tr></thead><tbody>${historyRows(visibleHistory)}</tbody></table></div>
        <aside class="focus-distribution"><h3>学科时间分布</h3><table><caption class="sr-only">各学科有效专注分钟</caption><tbody>${distributionRows(model.summary)}</tbody></table></aside>
      </div>
      ${deletedSessions(model.sessions)}
    </section>

    <dialog class="focus-dialog" data-focus-task-dialog aria-labelledby="focusTaskDialogTitle">
      <form method="dialog" data-focus-task-form><header><p class="eyebrow">NEW ORBIT</p><h2 id="focusTaskDialogTitle">新建任务</h2></header>
        <label>任务标题<input name="title" maxlength="160" required autocomplete="off"></label>
        <div class="focus-form-pair"><label>学科<input name="subjectId" maxlength="120" autocomplete="off"></label><label>章节<input name="chapterId" maxlength="120" autocomplete="off"></label></div>
        <div class="focus-form-pair"><label>预计轮次<input name="estimatedCycles" type="number" min="1" max="99" value="1"></label><label>计划日期<input name="plannedFor" type="date" value="${escapeHtml(model.currentDate)}"></label></div>
        <footer><button class="focus-button is-quiet" type="button" data-focus-close>取消</button><button class="focus-button is-primary" type="submit" value="default">保存任务</button></footer>
      </form>
    </dialog>

    <dialog class="focus-dialog" data-focus-manual-dialog aria-labelledby="focusManualDialogTitle">
      <form method="dialog" data-focus-manual-form><header><p class="eyebrow">MANUAL LEDGER</p><h2 id="focusManualDialogTitle">补记学习</h2></header>
        <label>学习内容<input name="title" maxlength="160" required autocomplete="off"></label>
        <div class="focus-form-pair"><label>补记分钟<input name="minutes" type="number" min="1" max="720" value="25" required></label><label>补记学科<input name="subjectId" maxlength="120" autocomplete="off"></label></div>
        <label>复盘备注<textarea name="note" maxlength="500" rows="3"></textarea></label>
        <footer><button class="focus-button is-quiet" type="button" data-focus-close>取消</button><button class="focus-button is-primary" type="submit" value="default">保存补记</button></footer>
      </form>
    </dialog>

    <dialog class="focus-dialog" data-focus-early-dialog aria-labelledby="focusEarlyDialogTitle">
      <form method="dialog" data-focus-early-form><header><p class="eyebrow">END WITH CONTEXT</p><h2 id="focusEarlyDialogTitle">提前结束本轮</h2></header>
        <label>结束原因<select name="reason"><option value="interrupted">被打断，稍后继续</option><option value="abandoned">主动放弃本轮</option></select></label>
        <label>复盘备注<textarea name="note" maxlength="500" rows="3"></textarea></label>
        <footer><button class="focus-button is-quiet" type="button" data-focus-close>返回计时</button><button class="focus-button is-primary" type="submit" value="default">确认结束</button></footer>
      </form>
    </dialog>
  `;
}

export function createFocusView({ root, actions = {} } = {}) {
  if (!root) throw new TypeError("focus root is required");
  let model = null;

  root.addEventListener("click", (event) => {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.hasAttribute("data-focus-close")) {
      target.closest("dialog")?.close?.();
      return;
    }
    if (target.dataset.focusDialog) {
      const dialog = root.querySelector(`[data-focus-${target.dataset.focusDialog}-dialog]`);
      dialog?.showModal?.();
      return;
    }
    if (target.dataset.focusAction) actions.onAction?.(target.dataset.focusAction);
    if (target.dataset.focusTask) actions.onSelectTask?.(target.dataset.focusTask);
    if (target.dataset.focusDeleteTask) actions.onDeleteTask?.(target.dataset.focusDeleteTask);
    if (target.dataset.focusRestoreTask) actions.onRestoreTask?.(target.dataset.focusRestoreTask);
    if (target.dataset.focusDeleteSession) actions.onDeleteSession?.(target.dataset.focusDeleteSession);
    if (target.dataset.focusRestoreSession) actions.onRestoreSession?.(target.dataset.focusRestoreSession);
    if (target.dataset.focusPreset) actions.onPreset?.(...target.dataset.focusPreset.split(",").map(Number));
    if (target.dataset.focusHeatCell) actions.onHeatDay?.(target.dataset.focusHeatCell);
    if (target.dataset.focusExport) actions.onExport?.(target.dataset.focusExport);
    if (target.dataset.focusConflict) actions.onSyncConflict?.(target.dataset.focusConflict);
  });

  root.addEventListener("submit", (event) => {
    const form = event.target;
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    if (form.matches("[data-focus-task-form]")) actions.onCreateTask?.(values, form.closest("dialog"));
    if (form.matches("[data-focus-manual-form]")) actions.onManualEntry?.(values, form.closest("dialog"));
    if (form.matches("[data-focus-early-form]")) actions.onEarlyEnd?.(values, form.closest("dialog"));
    if (form.matches("[data-focus-filters]")) actions.onFilters?.(values);
  });

  root.addEventListener("change", (event) => {
    const form = event.target.closest("[data-focus-filters]");
    if (form) actions.onFilters?.(Object.fromEntries(new FormData(form)));
  });

  function render(nextModel) {
    model = nextModel;
    root.dataset.focusReady = "false";
    root.innerHTML = content(model);
    root.dataset.focusReady = "true";
  }

  function renderLoading() {
    root.dataset.focusReady = "false";
    root.innerHTML = '<div class="focus-loading" role="status" data-motion-effect="loading-flow" data-motion-state="loading"><i></i><i></i><i></i><span>正在整理时之砂……</span></div>';
  }

  function updateTimer(timer) {
    if (!model) return;
    model = { ...model, timer };
    const time = root.querySelector("[data-focus-time]");
    const label = root.querySelector("[data-focus-timer-label]");
    const stage = root.querySelector("[data-focus-timer-stage]");
    const [title] = timerCopy(timer);
    if (time) time.textContent = formatDuration(timer.mode === "ready" ? timer.focusMinutes * 60_000 : timer.remainingMs);
    if (label) label.textContent = title;
    if (stage) {
      stage.dataset.mode = timer.mode;
      const total = (timer.phase === "rest" ? timer.restMinutes : timer.focusMinutes) * 60_000;
      const sand = timeSandModel({ ...timer, durationMs: total });
      const vessel = stage.querySelector(".time-sand");
      stage.dataset.sandPalette = sand.palette;
      if (vessel) {
        vessel.dataset.timeSandState = sand.state;
        vessel.dataset.timeSandPalette = sand.palette;
        vessel.style.setProperty("--sand-progress", String(sand.progress));
        vessel.style.setProperty("--sand-flow", sand.flowing ? "1" : "0");
        vessel.style.setProperty("--sand-palette", sand.palette);
      }
    }
  }

  return Object.freeze({ render, renderLoading, updateTimer });
}
