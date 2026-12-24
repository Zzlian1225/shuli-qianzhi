(function initFocusTimer(globalScope) {
  "use strict";

  const TIMER_STORAGE_KEY = "shuliFocusTimerV1";
  const MODES = new Set(["ready", "focus", "focus-ended", "rest", "rest-ended", "paused"]);

  function number(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function clampMinutes(value, fallback) {
    return Math.max(1, Math.min(180, Math.round(number(value, fallback))));
  }

  function readyState() {
    return {
      mode: "ready",
      phase: "focus",
      focusMinutes: 25,
      restMinutes: 5,
      startedAt: 0,
      endsAt: 0,
      pausedAt: 0,
      pausedRemainingMs: 0,
      completedFocusCycles: 0,
    };
  }

  function normalizeTimerState(input) {
    if (!input || typeof input !== "object" || !MODES.has(input.mode)) return readyState();
    const mode = input.mode;
    const phase = input.phase === "rest" ? "rest" : "focus";
    return {
      mode,
      phase,
      focusMinutes: clampMinutes(input.focusMinutes, 25),
      restMinutes: clampMinutes(input.restMinutes, 5),
      startedAt: Math.max(0, number(input.startedAt)),
      endsAt: Math.max(0, number(input.endsAt)),
      pausedAt: Math.max(0, number(input.pausedAt)),
      pausedRemainingMs: Math.max(0, number(input.pausedRemainingMs)),
      completedFocusCycles: Math.max(0, Math.trunc(number(input.completedFocusCycles))),
    };
  }

  function remainingMs(state, now = Date.now()) {
    const normalized = normalizeTimerState(state);
    if (normalized.mode === "paused") return normalized.pausedRemainingMs;
    if (normalized.mode !== "focus" && normalized.mode !== "rest") return 0;
    return Math.max(0, normalized.endsAt - number(now));
  }

  function createTimer(options = {}) {
    const now = typeof options.now === "function" ? options.now : Date.now;
    const storage = options.storage || globalScope?.localStorage;
    const schedule = options.schedule || ((callback) => globalScope.setInterval(callback, 1_000));
    const cancelSchedule = options.cancelSchedule || ((id) => globalScope.clearInterval(id));
    const onTick = typeof options.onTick === "function" ? options.onTick : () => {};
    const onComplete = typeof options.onComplete === "function" ? options.onComplete : () => {};
    let scheduleId = null;
    let state = readyState();

    try {
      state = normalizeTimerState(JSON.parse(storage?.getItem(TIMER_STORAGE_KEY) || "null"));
    } catch (_) {
      state = readyState();
    }

    function persist() {
      storage?.setItem(TIMER_STORAGE_KEY, JSON.stringify(state));
    }

    function snapshot() {
      return { ...state, remainingMs: remainingMs(state, now()) };
    }

    function emit() {
      onTick(snapshot());
    }

    function stopSchedule() {
      if (scheduleId !== null) cancelSchedule(scheduleId);
      scheduleId = null;
    }

    function ensureSchedule() {
      stopSchedule();
      if (state.mode === "focus" || state.mode === "rest") {
        scheduleId = schedule(sync);
      }
    }

    function update(next, { complete = false } = {}) {
      state = normalizeTimerState(next);
      persist();
      ensureSchedule();
      emit();
      if (complete) onComplete(snapshot());
      return snapshot();
    }

    function sync() {
      if ((state.mode === "focus" || state.mode === "rest") && remainingMs(state, now()) <= 0) {
        const endedMode = state.mode === "focus" ? "focus-ended" : "rest-ended";
        return update({
          ...state,
          mode: endedMode,
          endsAt: 0,
          completedFocusCycles: state.completedFocusCycles + (endedMode === "rest-ended" ? 1 : 0),
        }, { complete: true });
      }
      emit();
      return snapshot();
    }

    function start({ focusMinutes = 25, restMinutes = 5 } = {}) {
      const startedAt = now();
      const focus = clampMinutes(focusMinutes, 25);
      return update({
        ...readyState(),
        mode: "focus",
        phase: "focus",
        focusMinutes: focus,
        restMinutes: clampMinutes(restMinutes, 5),
        startedAt,
        endsAt: startedAt + focus * 60_000,
        completedFocusCycles: state.completedFocusCycles,
      });
    }

    function pause() {
      if (state.mode !== "focus" && state.mode !== "rest") return snapshot();
      const pausedAt = now();
      return update({
        ...state,
        mode: "paused",
        phase: state.mode,
        pausedAt,
        pausedRemainingMs: remainingMs(state, pausedAt),
        endsAt: 0,
      });
    }

    function resume() {
      if (state.mode !== "paused") return snapshot();
      const resumedAt = now();
      return update({
        ...state,
        mode: state.phase,
        startedAt: resumedAt,
        endsAt: resumedAt + state.pausedRemainingMs,
        pausedAt: 0,
        pausedRemainingMs: 0,
      });
    }

    function extend(minutes = 5) {
      const extension = clampMinutes(minutes, 5) * 60_000;
      if (state.mode === "paused") {
        return update({ ...state, pausedRemainingMs: state.pausedRemainingMs + extension });
      }
      if (state.mode === "focus" || state.mode === "rest") {
        return update({ ...state, endsAt: state.endsAt + extension });
      }
      if (state.mode === "focus-ended") {
        const startedAt = now();
        return update({ ...state, mode: "focus", phase: "focus", startedAt, endsAt: startedAt + extension });
      }
      return snapshot();
    }

    function startRest() {
      if (state.mode !== "focus-ended" && !(state.mode === "paused" && state.phase === "focus")) return snapshot();
      const startedAt = now();
      return update({
        ...state,
        mode: "rest",
        phase: "rest",
        startedAt,
        endsAt: startedAt + state.restMinutes * 60_000,
        pausedAt: 0,
        pausedRemainingMs: 0,
      });
    }

    function finish() {
      return update({ ...readyState(), completedFocusCycles: state.completedFocusCycles });
    }

    ensureSchedule();
    sync();

    return {
      start,
      pause,
      resume,
      extend,
      startRest,
      finish,
      sync,
      getState: snapshot,
      destroy: stopSchedule,
    };
  }

  async function createV2Timer(options = {}) {
    const load = typeof options.load === "function"
      ? options.load
      : () => import("./src/focus/timer.mjs");
    const module = await load();
    if (typeof module?.createFocusTimer !== "function") throw new TypeError("Version-two focus timer is unavailable.");
    const { load: _load, ...timerOptions } = options;
    return module.createFocusTimer(timerOptions);
  }

  const api = { TIMER_STORAGE_KEY, createTimer, createV2Timer, normalizeTimerState, remainingMs };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.ShuliTimer = api;
})(typeof window !== "undefined" ? window : globalThis);
