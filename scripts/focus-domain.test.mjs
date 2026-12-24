import assert from "node:assert/strict";
import test from "node:test";

let domain = {};
try {
  domain = await import("../src/focus/domain.mjs");
} catch (_) {}

const {
  FOCUS_SCHEMA_VERSION,
  completeSession,
  mergeTask,
  normalizeOperation,
  normalizeSession,
  normalizeTask,
  reduceTimer,
  timerInitialState,
} = domain;

const task = Object.freeze({
  id: "task-1",
  title: "实变函数",
  subjectId: "real-analysis",
  chapterId: "measure",
});

test("the focus domain exposes schema version two and immutable normalized tasks", () => {
  assert.equal(FOCUS_SCHEMA_VERSION, 2);
  const normalized = normalizeTask({
    ...task,
    status: "planned",
    estimatedCycles: 3,
    completedCycles: 1,
    effectiveMs: 1_500_000,
    plannedFor: "2026-08-07",
    order: 2,
    createdAt: 1_000,
    updatedAt: 2_000,
    fieldTimes: { title: 2_000 },
  });
  assert.equal(normalized.title, "实变函数");
  assert.equal(normalized.status, "planned");
  assert.equal(normalized.estimatedCycles, 3);
  assert.equal(normalized.deletedAt, 0);
  assert.equal(Object.isFrozen(normalized), true);
  assert.equal(Object.isFrozen(normalized.fieldTimes), true);
});

test("task normalization rejects empty identity, title, invalid status, and unsafe dates", () => {
  for (const input of [
    { id: "", title: "高数" },
    { id: "task-1", title: "" },
    { id: "task-1", title: "高数", status: "unknown" },
    { id: "task-1", title: "高数", plannedFor: "07/08/2026" },
  ]) {
    assert.throws(() => normalizeTask(input), (error) => error?.name === "FocusDomainError" && Boolean(error.code));
  }
});

test("timer start, pause, resume, and extension preserve timestamp truth", () => {
  let state = timerInitialState({ focusMinutes: 25, restMinutes: 5 });
  state = reduceTimer(state, { type: "focus.start", now: 1_000, task });
  assert.equal(state.mode, "focusing");
  assert.equal(state.endsAt, 1_501_000);
  assert.deepEqual(state.taskSnapshot, { id: "task-1", title: "实变函数", subjectId: "real-analysis", chapterId: "measure" });

  state = reduceTimer(state, { type: "timer.pause", now: 61_000 });
  assert.equal(state.mode, "paused");
  assert.equal(state.pausedRemainingMs, 1_440_000);

  state = reduceTimer(state, { type: "timer.resume", now: 121_000 });
  assert.equal(state.mode, "focusing");
  assert.equal(state.endsAt, 1_561_000);
  assert.equal(state.pausedTotalMs, 60_000);

  state = reduceTimer(state, { type: "timer.extend", now: 121_000, minutes: 5 });
  assert.equal(state.endsAt, 1_861_000);
});

test("elapsed focus and rest phases wait for explicit continuation", () => {
  let state = reduceTimer(timerInitialState({ focusMinutes: 1, restMinutes: 1 }), { type: "focus.start", now: 1_000, task });
  state = reduceTimer(state, { type: "timer.elapsed", now: 61_001 });
  assert.equal(state.mode, "focus-ended");
  state = reduceTimer(state, { type: "rest.start", now: 70_000 });
  assert.equal(state.mode, "resting");
  assert.equal(state.endsAt, 130_000);
  state = reduceTimer(state, { type: "timer.elapsed", now: 130_001 });
  assert.equal(state.mode, "rest-ended");
  state = reduceTimer(state, { type: "rest.finish", now: 131_000 });
  assert.equal(state.mode, "ready");
});

test("completed sessions preserve task snapshots and exclude paused time", () => {
  let state = reduceTimer(timerInitialState({ focusMinutes: 25 }), { type: "focus.start", now: 1_000, task });
  state = reduceTimer(state, { type: "timer.pause", now: 61_000 });
  state = reduceTimer(state, { type: "timer.resume", now: 121_000 });
  const session = completeSession(state, {
    id: "session-1",
    revisionId: "revision-1",
    now: 181_000,
    reason: "completed",
    timeZone: "Asia/Shanghai",
  });
  assert.equal(session.actualMs, 120_000);
  assert.equal(session.effectiveMs, 120_000);
  assert.equal(session.pausedMs, 60_000);
  assert.deepEqual(session.taskSnapshot, { id: "task-1", title: "实变函数", subjectId: "real-analysis", chapterId: "measure" });
});

test("early outcomes keep audit records but only qualifying completion counts", () => {
  const base = reduceTimer(timerInitialState({ focusMinutes: 25 }), { type: "focus.start", now: 1_000, task });
  const short = completeSession(base, { id: "s-1", revisionId: "r-1", now: 45_000, reason: "completed", timeZone: "Asia/Shanghai" });
  const interrupted = completeSession(base, { id: "s-2", revisionId: "r-2", now: 181_000, reason: "interrupted", timeZone: "Asia/Shanghai" });
  const abandoned = completeSession(base, { id: "s-3", revisionId: "r-3", now: 181_000, reason: "abandoned", timeZone: "Asia/Shanghai" });
  assert.equal(short.effectiveMs, 0);
  assert.equal(interrupted.effectiveMs, 0);
  assert.equal(abandoned.effectiveMs, 0);
  assert.deepEqual([short.valid, interrupted.valid, abandoned.valid], [false, false, false]);
});

test("manual session normalization preserves source and local day", () => {
  const session = normalizeSession({
    id: "session-manual",
    revisionId: "revision-manual",
    taskId: "task-1",
    taskSnapshot: task,
    phase: "focus",
    source: "manual",
    reason: "completed",
    plannedMs: 1_800_000,
    actualMs: 1_800_000,
    effectiveMs: 1_800_000,
    pausedMs: 0,
    startedAt: 1_775_664_000_000,
    endedAt: 1_775_665_800_000,
    timeZone: "Asia/Shanghai",
    localDay: "2026-04-10",
    createdAt: 1_775_665_800_000,
    updatedAt: 1_775_665_800_000,
  });
  assert.equal(session.source, "manual");
  assert.equal(session.localDay, "2026-04-10");
  assert.equal(session.valid, true);
});

test("task merging applies field clocks and prevents stale deletion revival", () => {
  const local = normalizeTask({ ...task, title: "本地标题", status: "active", createdAt: 1_000, updatedAt: 5_000, fieldTimes: { title: 5_000, status: 2_000 } });
  const remote = normalizeTask({ ...task, title: "远端旧标题", status: "completed", createdAt: 1_000, updatedAt: 4_000, deletedAt: 4_000, fieldTimes: { title: 4_000, status: 4_000, deletedAt: 4_000 } });
  const merged = mergeTask(local, remote);
  assert.equal(merged.title, "本地标题");
  assert.equal(merged.status, "completed");
  assert.equal(merged.deletedAt, 4_000);
  assert.equal(merged.status === "active", false);
});

test("operation normalization creates an immutable bounded sync record", () => {
  const operation = normalizeOperation({
    id: "op-1",
    deviceId: "device-1",
    entityType: "task",
    entityId: "task-1",
    action: "task.upsert",
    payload: { task },
    occurredAt: 2_000,
  });
  assert.equal(operation.entityType, "task");
  assert.equal(operation.action, "task.upsert");
  assert.equal(Object.isFrozen(operation), true);
  assert.equal(Object.isFrozen(operation.payload), true);
  assert.throws(() => normalizeOperation({ ...operation, id: "", payload: {} }), /operation/i);
});
