import { buildDailyBuckets, buildFocusSummary, exportFocusCsv, exportFocusJson, filterFocusHistory } from "./analytics.mjs";
import { normalizeSession } from "./domain.mjs";
import { openFocusRepository } from "./repository.mjs";
import { createFocusSyncClient } from "./sync-client.mjs";
import { createFocusTimer } from "./timer.mjs";
import { createFocusView } from "./view.mjs";

const ACTIVE_MODES = new Set(["focusing", "resting", "paused", "focus-ended", "rest-ended", "recovery-required"]);

function localDay(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(timestamp);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDay(value, amount) {
  const date = new Date(`${value}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function readSession(storage) {
  try { return JSON.parse(storage.getItem("mathStudySession") || "null"); } catch (_) { return null; }
}

function hashText(value) {
  let hash = 2_166_136_261;
  for (const character of String(value || "")) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(36);
}

function safeIdentifier(value, prefix) {
  const normalized = String(value || "").trim();
  if (!normalized) return "";
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(normalized) ? normalized : `${prefix}-${hashText(normalized)}`;
}

function uniqueId(prefix) {
  return globalThis.crypto?.randomUUID?.() || `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function downloadText(contents, type, filename) {
  const blob = new Blob([contents], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function notifyOutbox(windowRef) {
  windowRef.dispatchEvent(new CustomEvent("focus:outbox"));
}

export async function mountFocusCenter({
  root = document.querySelector("#focusCenter"),
  windowRef = window,
  storage = window.localStorage,
} = {}) {
  if (!root) throw new TypeError("#focusCenter is required");
  const localQaHost = /^(?:localhost|127\.0\.0\.1)$/.test(windowRef.location.hostname);
  const qaRequested = new URLSearchParams(windowRef.location.search).get("qa-focus") === "1";
  if (localQaHost && qaRequested) storage.setItem("shuliFocusQaEnabled", "1");
  const qaEnabled = localQaHost && (qaRequested || storage.getItem("shuliFocusQaEnabled") === "1");
  let qaOffset = qaEnabled ? Number(storage.getItem("shuliFocusQaOffset") || 0) : 0;
  const now = () => Date.now() + qaOffset;
  const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  const performanceMonitor = windowRef.ShuliCore?.performance || null;
  let repository;
  let timer;
  let syncClient;
  let view;
  let selectedTaskId = "";
  let focusMinutes = 25;
  let restMinutes = 5;
  let filters = { start: "", end: "", source: "", query: "" };
  let error = "";
  let lastModel = null;

  function announce(model) {
    windowRef.dispatchEvent(new CustomEvent("shuli:focus-state", {
      detail: Object.freeze({
        selectedTaskId: model.selectedTaskId,
        timer: model.timer,
        summary: model.summary,
        sync: model.sync,
      }),
    }));
  }

  async function model() {
    const [tasks, sessions, timerSnapshot, preferences] = await Promise.all([
      repository.tasks({ includeDeleted: true }),
      repository.sessions({ includeDeleted: true }),
      Promise.resolve(timer.snapshot()),
      repository.preferences(),
    ]);
    if (!selectedTaskId) selectedTaskId = preferences.selectedTaskId || tasks.find((task) => !task.deletedAt)?.id || "";
    if (preferences.focusMinutes) focusMinutes = Number(preferences.focusMinutes);
    if (preferences.restMinutes) restMinutes = Number(preferences.restMinutes);
    const currentDate = localDay(now(), timeZone());
    const heatmap = buildDailyBuckets(sessions, { start: shiftDay(currentDate, -364), end: currentDate, timeZone: timeZone(), performance: performanceMonitor });
    const summary = buildFocusSummary(sessions, tasks, { currentDate, timeZone: timeZone(), performance: performanceMonitor });
    const history = filterFocusHistory(sessions, { ...filters, timeZone: timeZone() });
    return {
      tasks,
      sessions,
      timer: timerSnapshot,
      selectedTaskId,
      focusMinutes,
      restMinutes,
      filters,
      currentDate,
      heatmap,
      history,
      summary,
      sync: syncClient.snapshot(),
      error,
    };
  }

  async function refresh() {
    lastModel = await model();
    view.render(lastModel);
    announce(lastModel);
    updateCourierBadge(lastModel.timer);
    return lastModel;
  }

  function updateCourierBadge(timerSnapshot) {
    const badge = document.querySelector("[data-courier-timer-badge]");
    if (!badge) return;
    const active = ACTIVE_MODES.has(timerSnapshot.mode);
    badge.hidden = !active;
    const totalSeconds = Math.max(0, Math.ceil(Number(timerSnapshot.remainingMs || 0) / 1_000));
    badge.textContent = timerSnapshot.mode.endsWith("ended") ? "完成" : `${String(Math.floor(totalSeconds / 60)).padStart(2, "0")}:${String(totalSeconds % 60).padStart(2, "0")}`;
  }

  async function persistPreferences() {
    await repository.dispatch({ type: "preferences.set", value: { selectedTaskId, focusMinutes, restMinutes } });
  }

  async function run(action, dialog = null) {
    try {
      error = "";
      await action();
      dialog?.close?.();
      notifyOutbox(windowRef);
    } catch (caught) {
      error = String(caught?.message || "操作失败，请重试。");
    }
    return refresh();
  }

  async function settleTask(session) {
    if (!session?.taskId) return;
    const task = (await repository.tasks({ includeDeleted: true })).find((item) => item.id === session.taskId);
    if (!task) return;
    const at = now();
    const completedCycles = task.completedCycles + (session.valid ? 1 : 0);
    await repository.dispatch({
      type: "task.upsert",
      task: {
        ...task,
        completedCycles,
        effectiveMs: task.effectiveMs + Number(session.effectiveMs || 0),
        status: completedCycles >= Math.max(1, task.estimatedCycles) ? "completed" : "active",
        updatedAt: at,
        fieldTimes: {
          ...task.fieldTimes,
          completedCycles: at,
          effectiveMs: at,
          status: at,
        },
      },
    });
  }

  const actions = {
    onSelectTask(taskId) {
      selectedTaskId = taskId;
      void run(persistPreferences);
    },
    onPreset(nextFocus, nextRest) {
      focusMinutes = nextFocus;
      restMinutes = nextRest;
      void run(persistPreferences);
    },
    onCreateTask(values, dialog) {
      void run(async () => {
        const saved = await repository.dispatch({
          type: "task.create",
          task: {
            title: values.title,
            subjectId: safeIdentifier(values.subjectId, "subject"),
            chapterId: safeIdentifier(values.chapterId, "chapter"),
            estimatedCycles: Number(values.estimatedCycles || 1),
            plannedFor: values.plannedFor,
            status: "planned",
          },
        });
        selectedTaskId = saved.entity.id;
        await persistPreferences();
      }, dialog);
    },
    onDeleteTask(taskId) {
      void run(async () => {
        await repository.dispatch({ type: "task.delete", taskId });
        if (selectedTaskId === taskId) selectedTaskId = "";
      });
    },
    onRestoreTask(taskId) {
      void run(async () => {
        await repository.dispatch({ type: "task.restore", taskId });
        selectedTaskId = taskId;
        await persistPreferences();
      });
    },
    onDeleteSession(sessionId) {
      void run(() => repository.dispatch({ type: "session.revise", sessionId, patch: { deletedAt: now() } }));
    },
    onRestoreSession(sessionId) {
      void run(() => repository.dispatch({ type: "session.revise", sessionId, patch: { deletedAt: 0 } }));
    },
    onManualEntry(values, dialog) {
      void run(async () => {
        if (timer.snapshot().mode !== "ready") throw new Error("请先结束当前计时，再补记历史学习。");
        const endedAt = now();
        const actualMs = Math.max(1, Math.min(720, Number(values.minutes || 0))) * 60_000;
        const id = uniqueId("manual-session");
        const session = normalizeSession({
          id,
          revisionId: uniqueId("manual-revision"),
          taskId: "",
          taskSnapshot: null,
          subjectId: safeIdentifier(values.subjectId, "subject"),
          chapterId: "",
          phase: "focus",
          source: "manual",
          reason: "completed",
          plannedMs: actualMs,
          actualMs,
          effectiveMs: actualMs,
          pausedMs: 0,
          startedAt: endedAt - actualMs,
          endedAt,
          timeZone: timeZone(),
          localDay: localDay(endedAt, timeZone()),
          note: [values.title, values.note].filter(Boolean).join(" · "),
          createdAt: endedAt,
          updatedAt: endedAt,
        });
        await repository.dispatch({ type: "focus.complete", session });
      }, dialog);
    },
    onEarlyEnd(values, dialog) {
      void run(async () => {
        const result = await timer.end({ reason: values.reason, note: values.note });
        await settleTask(result.session);
      }, dialog);
    },
    onAction(action) {
      void run(async () => {
        const selectedTask = (await repository.tasks()).find((task) => task.id === selectedTaskId);
        if (action === "start") {
          if (!selectedTask) throw new Error("请先选择一个任务。");
          await timer.start({ focusMinutes, restMinutes, task: selectedTask });
        } else if (action === "pause") await timer.pause();
        else if (action === "resume") await timer.resume();
        else if (action === "extend") await timer.extend(5);
        else if (action === "complete") {
          const result = await timer.end({ reason: "completed" });
          await settleTask(result.session);
        } else if (action === "rest") {
          const result = await timer.startRest();
          await settleTask(result.session);
        } else if (action === "finish-rest" || action === "finish-rest-early") await timer.finishRest();
        else if (action === "recover-keep") await timer.resolveRecovery("keep-remaining");
        else if (action === "recover-discard") await timer.resolveRecovery("discard");
        else if (action === "retry") await syncClient.syncNow();
        else if (action === "clear-filters") filters = { start: "", end: "", source: "", query: "" };
      });
    },
    onFilters(values) {
      filters = { start: values.start || "", end: values.end || "", source: values.source || "", query: values.query || "" };
      void refresh();
    },
    onHeatDay(day) {
      filters = { ...filters, start: day, end: day };
      void refresh();
      requestAnimationFrame(() => root.querySelector("#focusHistoryTitle")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    },
    onExport(kind) {
      if (!lastModel) return;
      const stamp = new Date(now()).toISOString().slice(0, 10);
      if (kind === "json") downloadText(exportFocusJson({ tasks: lastModel.tasks, sessions: lastModel.history }), "application/json;charset=utf-8", `focus-history-${stamp}.json`);
      if (kind === "csv") downloadText(`\ufeff${exportFocusCsv({ tasks: lastModel.tasks, sessions: lastModel.history })}`, "text/csv;charset=utf-8", `focus-history-${stamp}.csv`);
    },
    onSyncConflict(action) {
      void run(async () => { await syncClient.resolveConflict(action); });
    },
  };

  view = createFocusView({ root, actions });
  view.renderLoading();
  repository = await openFocusRepository({ now });
  timer = await createFocusTimer({
    repository,
    now,
    timeZone,
    performance: performanceMonitor,
    onChange(snapshot) {
      view.updateTimer(snapshot);
      updateCourierBadge(snapshot);
      announce(lastModel ? { ...lastModel, timer: snapshot } : { selectedTaskId, timer: snapshot, summary: null, sync: syncClient?.snapshot?.() || null });
    },
    onComplete() { void refresh(); },
    onError(caught) { error = String(caught?.message || "计时状态更新失败。"); void refresh(); },
  });
  syncClient = createFocusSyncClient({
    repository,
    apiBase: windowRef.SHULI_SITE_CONFIG?.apiBase || "",
    session: () => windowRef.SHULI_SITE_CONFIG?.useApi === true ? readSession(storage) : null,
    windowTarget: windowRef,
    documentTarget: document,
    now,
    resolveTimerConflict: async ({ action, remoteTimer }) => {
      if (action === "takeover") await timer.adopt(remoteTimer);
      if (action === "discard-local") await timer.discard();
    },
  });
  syncClient.subscribe((sync) => {
    const changed = lastModel && (lastModel.sync.status !== sync.status
      || Boolean(lastModel.sync.conflict) !== Boolean(sync.conflict));
    if (changed) {
      void refresh();
      return;
    }
    const badge = root.querySelector(".focus-sync-badge");
    if (badge) {
      badge.dataset.status = sync.status;
      badge.lastChild.textContent = sync.label;
    }
  });
  syncClient.start();
  await timer.recover();
  await refresh();

  const api = {
    open({ taskId } = {}) {
      if (taskId) selectedTaskId = String(taskId);
      windowRef.location.hash = "focus";
      windowRef.dispatchEvent(new CustomEvent("shuli:focus-open", { detail: { taskId: selectedTaskId } }));
      void refresh();
    },
    activate() { void timer.recover().then(refresh); },
    snapshot: () => lastModel,
    async syncNow() { await syncClient.syncNow(); return refresh(); },
    async resolveSyncConflict(action) { await syncClient.resolveConflict(action); return refresh(); },
    destroy() { timer.destroy(); syncClient.stop(); repository.close(); },
  };
  windowRef.ShuliFocusCenter = Object.freeze(api);

  if (qaEnabled) {
    const qa = () => api.snapshot();
    qa.clock = () => ({ offset: qaOffset, now: now(), nativeNow: Date.now() });
    qa.advance = async (milliseconds) => {
      qaOffset += Math.max(0, Number(milliseconds || 0));
      storage.setItem("shuliFocusQaOffset", String(qaOffset));
      await timer.sync();
      return refresh();
    };
    qa.rewind = async (milliseconds) => {
      qaOffset -= Math.max(0, Number(milliseconds || 0));
      storage.setItem("shuliFocusQaOffset", String(qaOffset));
      await timer.sync();
      return refresh();
    };
    qa.dispatch = async (command) => {
      const result = await repository.dispatch(command);
      await refresh();
      return result;
    };
    qa.seedSessions = async (count = 1_000) => {
      const total = Math.max(0, Math.min(1_000, Math.trunc(Number(count || 0))));
      const current = now();
      const zone = timeZone();
      const rows = Array.from({ length: total }, (_, index) => {
        const endedAt = current - (index % 365) * 86_400_000 - (index % 12) * 3_600_000;
        const duration = (15 + (index % 4) * 10) * 60_000;
        return normalizeSession({
          id: `qa-session-${index}`,
          revisionId: `qa-revision-${index}`,
          taskId: "",
          taskSnapshot: null,
          subjectId: `qa-subject-${index % 6}`,
          chapterId: "",
          phase: "focus",
          source: index % 9 === 0 ? "manual" : "timer",
          reason: "completed",
          plannedMs: duration,
          actualMs: duration,
          effectiveMs: duration,
          pausedMs: 0,
          startedAt: endedAt - duration,
          endedAt,
          timeZone: zone,
          localDay: localDay(endedAt, zone),
          note: `发布验收记录 ${index + 1}`,
          valid: true,
          deletedAt: 0,
          createdAt: endedAt,
          updatedAt: endedAt,
        });
      });
      await repository.db.sessions.bulkPut(rows);
      return refresh();
    };
    qa.clear = async () => {
      await repository.db.delete();
      storage.removeItem("shuliFocusQaOffset");
      storage.removeItem("shuliFocusQaEnabled");
    };
    windowRef.__SHULI_FOCUS_QA__ = qa;
  }

  windowRef.addEventListener("shuli:focus-open", (event) => {
    if (event.detail?.taskId) selectedTaskId = String(event.detail.taskId);
    void refresh();
  });
  return api;
}

const focusRoot = document.querySelector("#focusCenter");
if (focusRoot) {
  mountFocusCenter({ root: focusRoot }).catch((caught) => {
    focusRoot.dataset.focusReady = "error";
    focusRoot.innerHTML = '<div class="focus-inline-error" role="alert"><strong>时之砂未能启动</strong><span></span></div>';
    focusRoot.querySelector("span").textContent = String(caught?.message || "初始化失败");
  });
}
