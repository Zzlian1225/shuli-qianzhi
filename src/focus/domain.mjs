export const FOCUS_SCHEMA_VERSION = 2;

const TASK_STATUSES = new Set(["inbox", "planned", "active", "completed", "archived"]);
const TIMER_MODES = new Set(["ready", "focusing", "focus-ended", "resting", "rest-ended", "paused", "recovery-required"]);
const SESSION_PHASES = new Set(["focus", "rest"]);
const SESSION_SOURCES = new Set(["timer", "manual", "migration"]);
const SESSION_REASONS = new Set(["completed", "interrupted", "abandoned"]);
const ENTITY_TYPES = new Set(["task", "session", "timer", "tombstone", "preferences"]);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TEXT = 240;
const MAX_OPERATION_BYTES = 256 * 1024;

export class FocusDomainError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "FocusDomainError";
    this.code = code;
  }
}

function finite(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nonNegative(value, fallback = 0) {
  return Math.max(0, finite(value, fallback));
}

function integer(value, fallback = 0) {
  return Math.max(0, Math.trunc(nonNegative(value, fallback)));
}

function text(value, { field, required = false, max = MAX_TEXT } = {}) {
  const normalized = String(value ?? "").trim();
  if (required && !normalized) throw new FocusDomainError(`${field || "text"}.required`, `${field || "Text"} is required.`);
  if (normalized.length > max) throw new FocusDomainError(`${field || "text"}.too-long`, `${field || "Text"} is too long.`);
  return normalized;
}

function identifier(value, field = "id") {
  const normalized = text(value, { field, required: true, max: 120 });
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(normalized)) {
    throw new FocusDomainError(`${field}.invalid`, `${field} is invalid.`);
  }
  return normalized;
}

function optionalIdentifier(value, field) {
  return value === undefined || value === null || String(value).trim() === "" ? "" : identifier(value, field);
}

function validDate(value, field = "date") {
  const normalized = text(value, { field, max: 10 });
  if (normalized && (!DATE_PATTERN.test(normalized) || Number.isNaN(Date.parse(`${normalized}T00:00:00Z`)))) {
    throw new FocusDomainError(`${field}.invalid`, `${field} must use YYYY-MM-DD.`);
  }
  return normalized;
}

function validTimeZone(value) {
  const normalized = text(value || "UTC", { field: "timeZone", required: true, max: 80 });
  try {
    new Intl.DateTimeFormat("en", { timeZone: normalized }).format(0);
  } catch (_) {
    throw new FocusDomainError("timeZone.invalid", "timeZone must be an IANA zone.");
  }
  return normalized;
}

function frozenRecord(input = {}) {
  return Object.freeze({ ...input });
}

function normalizeFieldTimes(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return Object.freeze({});
  return Object.freeze(Object.fromEntries(Object.entries(input)
    .filter(([key]) => typeof key === "string" && key.length <= 80)
    .map(([key, value]) => [key, nonNegative(value)])));
}

function clampMinutes(value, fallback, maximum) {
  const parsed = Math.round(finite(value, fallback));
  return Math.max(1, Math.min(maximum, parsed));
}

function normalizeTaskSnapshot(input) {
  if (!input) return null;
  return Object.freeze({
    id: identifier(input.id, "taskId"),
    title: text(input.title, { field: "taskTitle", required: true, max: 160 }),
    subjectId: optionalIdentifier(input.subjectId, "subjectId"),
    chapterId: optionalIdentifier(input.chapterId, "chapterId"),
  });
}

export function normalizeTask(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new FocusDomainError("task.invalid", "Task must be an object.");
  }
  const status = text(input.status || "inbox", { field: "taskStatus", required: true, max: 20 });
  if (!TASK_STATUSES.has(status)) throw new FocusDomainError("task.status.invalid", "Task status is invalid.");
  const createdAt = nonNegative(input.createdAt);
  const updatedAt = Math.max(createdAt, nonNegative(input.updatedAt, createdAt));
  return Object.freeze({
    id: identifier(input.id, "taskId"),
    title: text(input.title, { field: "taskTitle", required: true, max: 160 }),
    subjectId: optionalIdentifier(input.subjectId, "subjectId"),
    chapterId: optionalIdentifier(input.chapterId, "chapterId"),
    sourceId: optionalIdentifier(input.sourceId, "sourceId"),
    estimatedCycles: integer(input.estimatedCycles),
    completedCycles: integer(input.completedCycles),
    effectiveMs: nonNegative(input.effectiveMs),
    status,
    plannedFor: validDate(input.plannedFor, "plannedFor"),
    order: integer(input.order),
    createdAt,
    updatedAt,
    archivedAt: nonNegative(input.archivedAt),
    deletedAt: nonNegative(input.deletedAt),
    restoredAt: nonNegative(input.restoredAt),
    fieldTimes: normalizeFieldTimes(input.fieldTimes),
  });
}

function sessionValidity({ phase, reason, actualMs, effectiveMs }) {
  return phase === "focus" && reason === "completed" && actualMs >= 60_000 && effectiveMs >= 60_000;
}

export function normalizeSession(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new FocusDomainError("session.invalid", "Session must be an object.");
  }
  const phase = text(input.phase || "focus", { field: "sessionPhase", required: true, max: 20 });
  const source = text(input.source || "timer", { field: "sessionSource", required: true, max: 20 });
  const reason = text(input.reason || "completed", { field: "sessionReason", required: true, max: 20 });
  if (!SESSION_PHASES.has(phase)) throw new FocusDomainError("session.phase.invalid", "Session phase is invalid.");
  if (!SESSION_SOURCES.has(source)) throw new FocusDomainError("session.source.invalid", "Session source is invalid.");
  if (!SESSION_REASONS.has(reason)) throw new FocusDomainError("session.reason.invalid", "Session reason is invalid.");
  const startedAt = nonNegative(input.startedAt);
  const endedAt = nonNegative(input.endedAt);
  if (endedAt < startedAt) throw new FocusDomainError("session.time.invalid", "Session end cannot precede its start.");
  const actualMs = nonNegative(input.actualMs);
  const effectiveMs = nonNegative(input.effectiveMs);
  const valid = sessionValidity({ phase, reason, actualMs, effectiveMs });
  return Object.freeze({
    id: identifier(input.id, "sessionId"),
    revisionId: identifier(input.revisionId, "revisionId"),
    previousRevisionId: optionalIdentifier(input.previousRevisionId, "previousRevisionId"),
    taskId: optionalIdentifier(input.taskId, "taskId"),
    taskSnapshot: normalizeTaskSnapshot(input.taskSnapshot),
    subjectId: optionalIdentifier(input.subjectId || input.taskSnapshot?.subjectId, "subjectId"),
    chapterId: optionalIdentifier(input.chapterId || input.taskSnapshot?.chapterId, "chapterId"),
    phase,
    source,
    reason,
    plannedMs: nonNegative(input.plannedMs),
    actualMs,
    effectiveMs: valid ? effectiveMs : 0,
    pausedMs: nonNegative(input.pausedMs),
    startedAt,
    endedAt,
    timeZone: validTimeZone(input.timeZone),
    localDay: validDate(input.localDay, "localDay"),
    note: text(input.note, { field: "note", max: 500 }),
    valid,
    deletedAt: nonNegative(input.deletedAt),
    createdAt: nonNegative(input.createdAt, endedAt),
    updatedAt: nonNegative(input.updatedAt, endedAt),
  });
}

export function timerInitialState({ focusMinutes = 25, restMinutes = 5 } = {}) {
  return Object.freeze({
    mode: "ready",
    phase: "focus",
    focusMinutes: clampMinutes(focusMinutes, 25, 180),
    restMinutes: clampMinutes(restMinutes, 5, 60),
    startedAt: 0,
    endsAt: 0,
    completedAt: 0,
    pausedAt: 0,
    pausedTotalMs: 0,
    pausedRemainingMs: 0,
    taskSnapshot: null,
  });
}

export function normalizeTimerState(input = {}) {
  const base = timerInitialState(input);
  const mode = TIMER_MODES.has(input.mode) ? input.mode : base.mode;
  return Object.freeze({
    ...base,
    ...input,
    mode,
    phase: input.phase === "rest" ? "rest" : "focus",
    focusMinutes: clampMinutes(input.focusMinutes, base.focusMinutes, 180),
    restMinutes: clampMinutes(input.restMinutes, base.restMinutes, 60),
    startedAt: nonNegative(input.startedAt),
    endsAt: nonNegative(input.endsAt),
    completedAt: nonNegative(input.completedAt),
    pausedAt: nonNegative(input.pausedAt),
    pausedTotalMs: nonNegative(input.pausedTotalMs),
    pausedRemainingMs: nonNegative(input.pausedRemainingMs),
    taskSnapshot: normalizeTaskSnapshot(input.taskSnapshot),
  });
}

export function reduceTimer(current, event = {}) {
  const state = normalizeTimerState(current);
  const now = nonNegative(event.now);
  switch (event.type) {
    case "focus.start": {
      if (state.mode !== "ready" && state.mode !== "rest-ended") throw new FocusDomainError("timer.active", "A timer is already active.");
      const focusMinutes = clampMinutes(event.focusMinutes, state.focusMinutes, 180);
      const restMinutes = clampMinutes(event.restMinutes, state.restMinutes, 60);
      return normalizeTimerState({ ...timerInitialState({ focusMinutes, restMinutes }), mode: "focusing", startedAt: now, endsAt: now + focusMinutes * 60_000, taskSnapshot: event.task });
    }
    case "timer.pause":
      if (!["focusing", "resting"].includes(state.mode)) return state;
      return normalizeTimerState({ ...state, mode: "paused", pausedAt: now, pausedRemainingMs: Math.max(0, state.endsAt - now), endsAt: 0 });
    case "timer.resume":
      if (state.mode !== "paused") return state;
      return normalizeTimerState({ ...state, mode: state.phase === "rest" ? "resting" : "focusing", endsAt: now + state.pausedRemainingMs, pausedTotalMs: state.pausedTotalMs + Math.max(0, now - state.pausedAt), pausedAt: 0, pausedRemainingMs: 0 });
    case "timer.extend": {
      const extension = clampMinutes(event.minutes, 5, 180) * 60_000;
      if (state.mode === "paused") return normalizeTimerState({ ...state, pausedRemainingMs: state.pausedRemainingMs + extension });
      if (["focusing", "resting"].includes(state.mode)) return normalizeTimerState({ ...state, endsAt: state.endsAt + extension });
      if (state.mode === "focus-ended") return normalizeTimerState({ ...state, mode: "focusing", completedAt: 0, endsAt: now + extension });
      return state;
    }
    case "timer.elapsed":
      if (state.mode === "focusing" && now >= state.endsAt) return normalizeTimerState({ ...state, mode: "focus-ended", completedAt: state.endsAt, endsAt: 0 });
      if (state.mode === "resting" && now >= state.endsAt) return normalizeTimerState({ ...state, mode: "rest-ended", completedAt: state.endsAt, endsAt: 0 });
      return state;
    case "rest.start":
      if (state.mode !== "focus-ended") return state;
      return normalizeTimerState({ ...state, mode: "resting", phase: "rest", startedAt: now, endsAt: now + state.restMinutes * 60_000, completedAt: 0, pausedAt: 0, pausedTotalMs: 0, pausedRemainingMs: 0 });
    case "rest.finish":
      if (state.mode !== "rest-ended") return state;
      return timerInitialState({ focusMinutes: state.focusMinutes, restMinutes: state.restMinutes });
    case "timer.reset":
      return timerInitialState({ focusMinutes: state.focusMinutes, restMinutes: state.restMinutes });
    default:
      throw new FocusDomainError("timer.event.invalid", "Timer event is invalid.");
  }
}

export function completeSession(current, input = {}) {
  const state = normalizeTimerState(current);
  if (state.phase !== "focus" || !["focusing", "paused", "focus-ended"].includes(state.mode)) {
    throw new FocusDomainError("session.state.invalid", "A focus session can only complete from an active or ended focus timer.");
  }
  const requestedEnd = nonNegative(input.now);
  const endedAt = state.completedAt || requestedEnd;
  const openPauseMs = state.mode === "paused" ? Math.max(0, requestedEnd - state.pausedAt) : 0;
  const pausedMs = state.pausedTotalMs + openPauseMs;
  const actualMs = Math.max(0, endedAt - state.startedAt - pausedMs);
  const reason = SESSION_REASONS.has(input.reason) ? input.reason : "completed";
  const effectiveMs = reason === "completed" && actualMs >= 60_000 ? actualMs : 0;
  const taskSnapshot = state.taskSnapshot;
  return normalizeSession({
    id: input.id,
    revisionId: input.revisionId,
    taskId: taskSnapshot?.id,
    taskSnapshot,
    phase: "focus",
    source: input.source || "timer",
    reason,
    plannedMs: state.focusMinutes * 60_000,
    actualMs,
    effectiveMs,
    pausedMs,
    startedAt: state.startedAt,
    endedAt,
    timeZone: input.timeZone,
    localDay: input.localDay || localDayFor(endedAt, input.timeZone),
    note: input.note,
    createdAt: input.createdAt || requestedEnd,
    updatedAt: input.updatedAt || requestedEnd,
  });
}

function localDayFor(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: validTimeZone(timeZone), year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(timestamp);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function mergeTask(localInput, remoteInput) {
  const local = normalizeTask(localInput);
  const remote = normalizeTask(remoteInput);
  if (local.id !== remote.id) throw new FocusDomainError("task.merge.id", "Cannot merge different tasks.");
  const fields = ["title", "subjectId", "chapterId", "sourceId", "estimatedCycles", "completedCycles", "effectiveMs", "status", "plannedFor", "order", "archivedAt", "deletedAt", "restoredAt"];
  const merged = { ...local, fieldTimes: { ...local.fieldTimes } };
  for (const field of fields) {
    const localTime = nonNegative(local.fieldTimes[field]);
    const remoteTime = nonNegative(remote.fieldTimes[field]);
    if (remoteTime > localTime || (remoteTime === localTime && remote.updatedAt > local.updatedAt)) merged[field] = remote[field];
    merged.fieldTimes[field] = Math.max(localTime, remoteTime);
  }
  merged.createdAt = Math.min(local.createdAt || remote.createdAt, remote.createdAt || local.createdAt);
  merged.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
  if (merged.deletedAt && merged.restoredAt > merged.deletedAt) merged.deletedAt = 0;
  return normalizeTask(merged);
}

export function normalizeOperation(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new FocusDomainError("operation.invalid", "Operation must be an object.");
  }
  const entityType = text(input.entityType, { field: "operationEntityType", required: true, max: 20 });
  if (!ENTITY_TYPES.has(entityType)) throw new FocusDomainError("operation.entity.invalid", "Operation entity is invalid.");
  const action = text(input.action, { field: "operationAction", required: true, max: 80 });
  if (!/^[a-z]+\.[a-z-]+$/.test(action)) throw new FocusDomainError("operation.action.invalid", "Operation action is invalid.");
  const payload = input.payload && typeof input.payload === "object" && !Array.isArray(input.payload) ? { ...input.payload } : {};
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > MAX_OPERATION_BYTES) {
    throw new FocusDomainError("operation.payload.too-large", "Operation payload is too large.");
  }
  return Object.freeze({
    id: identifier(input.id, "operationId"),
    deviceId: identifier(input.deviceId, "deviceId"),
    entityType,
    entityId: identifier(input.entityId, "entityId"),
    action,
    payload: frozenRecord(payload),
    occurredAt: nonNegative(input.occurredAt),
  });
}
