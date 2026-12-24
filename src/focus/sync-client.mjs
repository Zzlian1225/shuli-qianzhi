export const FOCUS_SYNC_LABELS = Object.freeze({
  local: "仅保存在此设备",
  syncing: "正在同步",
  synced: "已同步",
  queued: "已本地保存，等待同步",
  conflict: "需要处理跨设备计时",
});

const ACTIVE_TIMER_MODES = new Set(["focusing", "resting", "paused", "focus-ended", "rest-ended", "recovery-required"]);
const CONFLICT_ACTIONS = Object.freeze(["takeover", "keep-both", "discard-local"]);
const MAX_SYNC_PAGES = 20;

function readSession(storage = globalThis.localStorage) {
  try { return JSON.parse(storage?.getItem("mathStudySession") || "null"); } catch (_) { return null; }
}

function safeNow(now) {
  const value = Number(now());
  return Number.isFinite(value) ? value : Date.now();
}

function copy(value) {
  if (value === null || value === undefined) return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function endpoint(base) {
  return `${String(base || "").replace(/\/$/, "")}/api/focus/sync`;
}

function errorMessage(error) {
  return String(error?.message || "同步暂时不可用");
}

export function createFocusSyncClient({
  repository,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  storage = globalThis.localStorage,
  session = () => readSession(storage),
  apiBase = "",
  isOnline = () => globalThis.navigator?.onLine !== false,
  windowTarget = globalThis.window,
  documentTarget = globalThis.document,
  now = Date.now,
  setTimer = globalThis.setTimeout?.bind(globalThis),
  clearTimer = globalThis.clearTimeout?.bind(globalThis),
  resolveTimerConflict = null,
} = {}) {
  if (!repository?.outboxBatch || !repository?.syncMeta || !repository?.applyRemote) {
    throw new TypeError("focus repository is required");
  }
  if (typeof fetchImpl !== "function") throw new TypeError("fetch is required");

  let state = {
    status: "local",
    label: FOCUS_SYNC_LABELS.local,
    lastSyncedAt: 0,
    serverOffsetMs: 0,
    retryAttempt: 0,
    error: "",
    conflict: null,
  };
  let started = false;
  let stopped = false;
  let inFlight = null;
  let retryTimer = null;
  const listeners = new Set();

  function emit(patch) {
    state = { ...state, ...patch };
    state.label = FOCUS_SYNC_LABELS[state.status] || FOCUS_SYNC_LABELS.local;
    const value = snapshot();
    for (const listener of listeners) listener(value);
  }

  function snapshot() {
    return Object.freeze(copy(state));
  }

  function authenticatedSession() {
    const value = session?.();
    return value?.token ? value : null;
  }

  function cancelRetry() {
    if (retryTimer !== null && typeof clearTimer === "function") clearTimer(retryTimer);
    retryTimer = null;
  }

  function scheduleRetry() {
    if (stopped || !authenticatedSession() || !isOnline() || typeof setTimer !== "function" || retryTimer !== null) return;
    const delay = Math.min(60_000, 1_000 * (2 ** Math.min(state.retryAttempt, 6)));
    emit({ retryAttempt: state.retryAttempt + 1 });
    retryTimer = setTimer(async () => {
      retryTimer = null;
      await syncNow();
    }, delay);
  }

  async function conflictFrom(changes) {
    const meta = await repository.syncMeta();
    const localTimer = await repository.activeTimer?.();
    if (!localTimer || !ACTIVE_TIMER_MODES.has(localTimer.mode)) return null;
    const foreign = [...changes].reverse().find((change) =>
      change?.action === "timer.checkpoint"
      && change.deviceId !== meta.deviceId
      && ACTIVE_TIMER_MODES.has(change.payload?.timer?.mode));
    if (!foreign) return null;
    return Object.freeze({
      remoteDeviceId: foreign.deviceId,
      localTimer: copy(localTimer),
      remoteTimer: copy(foreign.payload.timer),
      occurredAt: Number(foreign.occurredAt || 0),
      actions: [...CONFLICT_ACTIONS],
    });
  }

  async function requestPage(token, body) {
    const response = await fetchImpl(endpoint(apiBase), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload?.error || `同步请求失败（${response.status}）`);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  async function runSync() {
    const credentials = authenticatedSession();
    const pendingBefore = await repository.outboxBatch(100);
    if (!credentials) {
      cancelRetry();
      emit({ status: "local", retryAttempt: 0, error: "" });
      return snapshot();
    }
    if (!isOnline()) {
      emit({ status: pendingBefore.length ? "queued" : "local", error: "" });
      return snapshot();
    }

    emit({ status: "syncing", error: "" });
    try {
      let cursor = Number((await repository.syncMeta()).cursor || 0);
      let operations = pendingBefore.slice(0, 100);
      let conflict = null;
      let serverNow = 0;
      for (let page = 0; page < MAX_SYNC_PAGES; page += 1) {
        const payload = await requestPage(credentials.token, { cursor, operations });
        const changes = Array.isArray(payload.changes) ? payload.changes : [];
        conflict ||= await conflictFrom(changes);
        await repository.applyRemote({
          acknowledgedOperationIds: Array.isArray(payload.acknowledgedOperationIds) ? payload.acknowledgedOperationIds : [],
          changes,
          cursor: Number(payload.cursor || cursor),
          serverNow: Number(payload.serverNow || 0),
        });
        cursor = Math.max(cursor, Number(payload.cursor || 0));
        serverNow = Number(payload.serverNow || serverNow);
        operations = [];
        if (!payload.hasMore) break;
        if (page === MAX_SYNC_PAGES - 1) throw new Error("同步变更过多，请稍后继续。");
      }

      cancelRetry();
      const completedAt = safeNow(now);
      const remaining = await repository.outboxBatch(100);
      emit({
        status: conflict ? "conflict" : remaining.length ? "queued" : "synced",
        lastSyncedAt: completedAt,
        serverOffsetMs: serverNow ? serverNow - completedAt : state.serverOffsetMs,
        retryAttempt: 0,
        error: "",
        conflict,
      });
      return snapshot();
    } catch (error) {
      if (Number(error?.status) === 401) {
        cancelRetry();
        emit({ status: "local", retryAttempt: 0, error: "登录状态已失效，请重新登录。" });
      } else if (Number(error?.status) === 409) {
        cancelRetry();
        emit({ status: "conflict", error: errorMessage(error) });
      } else if (!authenticatedSession()) {
        cancelRetry();
        emit({ status: "local", retryAttempt: 0, error: "" });
      } else {
        emit({ status: "queued", error: errorMessage(error) });
        scheduleRetry();
      }
      return snapshot();
    }
  }

  function syncNow() {
    if (stopped) return Promise.resolve(snapshot());
    if (inFlight) return inFlight;
    inFlight = runSync().finally(() => { inFlight = null; });
    return inFlight;
  }

  const onOnline = () => { void syncNow(); };
  const onVisible = () => {
    if (!documentTarget || documentTarget.visibilityState === undefined || documentTarget.visibilityState === "visible") void syncNow();
  };
  const onOutbox = () => { void syncNow(); };

  function start() {
    if (started) return snapshot();
    started = true;
    stopped = false;
    windowTarget?.addEventListener?.("online", onOnline);
    windowTarget?.addEventListener?.("focus:outbox", onOutbox);
    documentTarget?.addEventListener?.("visibilitychange", onVisible);
    void syncNow();
    return snapshot();
  }

  function stop() {
    stopped = true;
    started = false;
    cancelRetry();
    windowTarget?.removeEventListener?.("online", onOnline);
    windowTarget?.removeEventListener?.("focus:outbox", onOutbox);
    documentTarget?.removeEventListener?.("visibilitychange", onVisible);
  }

  async function resolveConflict(action) {
    if (!CONFLICT_ACTIONS.includes(action)) throw new TypeError("Unsupported focus timer conflict action.");
    const conflict = state.conflict;
    if (!conflict) return snapshot();
    if (typeof resolveTimerConflict === "function" && action !== "keep-both") {
      await resolveTimerConflict({ action, localTimer: conflict.localTimer, remoteTimer: conflict.remoteTimer });
    } else {
      if (action === "takeover") await repository.dispatch?.({ type: "timer.checkpoint", timer: conflict.remoteTimer });
      if (action === "discard-local") await repository.dispatch?.({ type: "timer.clear" });
    }
    emit({ status: "queued", conflict: null, error: "" });
    if (action !== "keep-both") return syncNow();
    return snapshot();
  }

  function subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be a function");
    listeners.add(listener);
    listener(snapshot());
    return () => listeners.delete(listener);
  }

  return Object.freeze({ start, syncNow, stop, snapshot, subscribe, resolveConflict });
}
