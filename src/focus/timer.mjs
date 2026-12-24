import { completeSession, normalizeTimerState, reduceTimer, timerInitialState } from "./domain.mjs";

const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60_000;

function finite(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function remainingFocusMs(state, now = Date.now()) {
  if (!state || typeof state !== "object") return 0;
  if (state.mode === "paused") return Math.max(0, finite(state.pausedRemainingMs));
  if (state.mode !== "focusing" && state.mode !== "resting") return 0;
  return Math.max(0, finite(state.endsAt) - finite(now));
}

export async function createFocusTimer({
  repository,
  now = Date.now,
  performanceNow = () => globalThis.performance?.now?.() || Date.now(),
  schedule = (callback) => globalThis.setInterval(callback, 1_000),
  cancelSchedule = (id) => globalThis.clearInterval(id),
  uuid = () => globalThis.crypto?.randomUUID?.() || `focus-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  performance = null,
  onChange = () => {},
  onComplete = () => {},
  onError = () => {},
} = {}) {
  if (!repository?.dispatch || !repository?.activeTimer) throw new TypeError("A focus repository is required.");
  let state = (await repository.activeTimer()) || timerInitialState();
  let scheduleId = null;
  let destroyed = false;
  let lastObservedAt = finite(now());

  function snapshot() {
    const current = finite(now());
    return Object.freeze({
      ...state,
      taskSnapshot: state.taskSnapshot ? Object.freeze({ ...state.taskSnapshot }) : null,
      recovery: state.recovery ? Object.freeze({ ...state.recovery }) : null,
      remainingMs: remainingFocusMs(state, current),
    });
  }

  function record(name, startedAt) {
    performance?.record?.(name, Math.max(0, finite(performanceNow()) - startedAt));
  }

  function stopSchedule() {
    if (scheduleId !== null) cancelSchedule(scheduleId);
    scheduleId = null;
  }

  function ensureSchedule() {
    stopSchedule();
    if (!destroyed && ["focusing", "resting"].includes(state.mode)) {
      scheduleId = schedule(() => sync().catch(onError));
    }
  }

  function emit() {
    const value = snapshot();
    onChange(value);
    return value;
  }

  async function checkpoint(next, metric = "focusAction") {
    const startedAt = finite(performanceNow());
    await repository.dispatch({ type: "timer.checkpoint", timer: next });
    state = next;
    lastObservedAt = finite(now());
    ensureSchedule();
    record(metric, startedAt);
    return emit();
  }

  async function start({ focusMinutes = state.focusMinutes, restMinutes = state.restMinutes, task = null } = {}) {
    return checkpoint(reduceTimer(state, { type: "focus.start", now: finite(now()), focusMinutes, restMinutes, task }));
  }

  async function pause() {
    return checkpoint(reduceTimer(state, { type: "timer.pause", now: finite(now()) }));
  }

  async function resume() {
    return checkpoint(reduceTimer(state, { type: "timer.resume", now: finite(now()) }));
  }

  async function adopt(remoteTimer) {
    return checkpoint(normalizeTimerState(remoteTimer), "focusAction");
  }

  async function discard() {
    const startedAt = finite(performanceNow());
    await repository.dispatch({ type: "timer.clear" });
    state = timerInitialState({ focusMinutes: state.focusMinutes, restMinutes: state.restMinutes });
    lastObservedAt = finite(now());
    ensureSchedule();
    record("focusAction", startedAt);
    return emit();
  }

  async function extend(minutes = 5) {
    return checkpoint(reduceTimer(state, { type: "timer.extend", now: finite(now()), minutes }));
  }

  async function sync() {
    const current = finite(now());
    if (["focusing", "resting"].includes(state.mode) && current < lastObservedAt - CLOCK_ROLLBACK_TOLERANCE_MS) {
      return recover();
    }
    if (!["focusing", "resting"].includes(state.mode) || remainingFocusMs(state, current) > 0) {
      lastObservedAt = current;
      return emit();
    }
    const next = reduceTimer(state, { type: "timer.elapsed", now: current });
    if (next.mode === state.mode) return emit();
    const value = await checkpoint(next);
    onComplete(value);
    return value;
  }

  async function end({ reason = "completed", note = "", source = "timer" } = {}) {
    if (state.mode === "recovery-required") throw new Error("Resolve the clock recovery before ending this focus session.");
    const current = finite(now());
    const session = completeSession(state, {
      id: uuid(),
      revisionId: uuid(),
      now: current,
      reason,
      note,
      source,
      timeZone: timeZone(),
      createdAt: current,
      updatedAt: current,
    });
    await repository.dispatch({ type: "focus.complete", session });
    state = timerInitialState({ focusMinutes: state.focusMinutes, restMinutes: state.restMinutes });
    lastObservedAt = current;
    ensureSchedule();
    return Object.freeze({ ...emit(), session });
  }

  async function startRest() {
    if (state.mode !== "focus-ended") return snapshot();
    const endedFocus = state;
    const current = finite(now());
    const session = completeSession(endedFocus, {
      id: uuid(), revisionId: uuid(), now: current, reason: "completed", source: "timer",
      timeZone: timeZone(), createdAt: current, updatedAt: current,
    });
    await repository.dispatch({ type: "focus.complete", session });
    const rest = reduceTimer(endedFocus, { type: "rest.start", now: current });
    const value = await checkpoint(rest);
    return Object.freeze({ ...value, session });
  }

  async function finishRest() {
    if (state.mode !== "rest-ended") return snapshot();
    const ready = reduceTimer(state, { type: "rest.finish", now: finite(now()) });
    const startedAt = finite(performanceNow());
    await repository.dispatch({ type: "timer.clear" });
    state = ready;
    lastObservedAt = finite(now());
    ensureSchedule();
    record("focusAction", startedAt);
    return emit();
  }

  async function recover() {
    const startedAt = finite(performanceNow());
    const current = finite(now());
    const rollback = ["focusing", "resting"].includes(state.mode)
      && (current < lastObservedAt - CLOCK_ROLLBACK_TOLERANCE_MS || current < state.startedAt - CLOCK_ROLLBACK_TOLERANCE_MS);
    if (rollback) {
      const remainingMs = Math.max(0, state.endsAt - lastObservedAt);
      const recoveryState = Object.freeze({
        ...state,
        mode: "recovery-required",
        recovery: Object.freeze({ previousMode: state.mode, detectedAt: current, remainingMs }),
      });
      const value = await checkpoint(recoveryState, "focusRecovery");
      return value;
    }
    if (["focusing", "resting"].includes(state.mode) && remainingFocusMs(state, current) <= 0) {
      const previousMode = state.mode;
      const next = reduceTimer(state, { type: "timer.elapsed", now: current });
      const value = await checkpoint(next, "focusRecovery");
      if (next.mode !== previousMode) onComplete(value);
      return value;
    }
    lastObservedAt = current;
    record("focusRecovery", startedAt);
    return emit();
  }

  async function resolveRecovery(action) {
    if (state.mode !== "recovery-required" || !state.recovery) return snapshot();
    if (action === "discard") {
      await repository.dispatch({ type: "timer.clear" });
      state = timerInitialState({ focusMinutes: state.focusMinutes, restMinutes: state.restMinutes });
      lastObservedAt = finite(now());
      ensureSchedule();
      return emit();
    }
    if (action !== "keep-remaining") throw new TypeError("Unsupported clock recovery action.");
    const current = finite(now());
    const recovery = state.recovery;
    const elapsedBeforeRollback = Math.max(0, (state.phase === "rest" ? state.restMinutes : state.focusMinutes) * 60_000 - recovery.remainingMs);
    const resumed = Object.freeze({
      ...state,
      mode: recovery.previousMode,
      startedAt: current - elapsedBeforeRollback,
      endsAt: current + recovery.remainingMs,
      recovery: null,
    });
    return checkpoint(resumed, "focusRecovery");
  }

  ensureSchedule();

  return Object.freeze({
    start,
    pause,
    resume,
    adopt,
    discard,
    extend,
    end,
    startRest,
    finishRest,
    recover,
    resolveRecovery,
    sync,
    snapshot,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopSchedule();
    },
  });
}
