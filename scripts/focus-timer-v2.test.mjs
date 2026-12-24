import assert from "node:assert/strict";
import test from "node:test";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import { openFocusRepository } from "../src/focus/repository.mjs";

let timerModule = {};
try {
  timerModule = await import("../src/focus/timer.mjs");
} catch (_) {}

const { createFocusTimer, remainingFocusMs } = timerModule;

function ids(prefix) {
  let count = 0;
  return () => `${prefix}-${++count}`;
}

function storage() {
  return { getItem() { return null; }, setItem() {}, removeItem() {} };
}

async function fixture(name, startNow = 1_000) {
  let now = startNow;
  let performanceNow = 0;
  const scheduled = new Map();
  const cancelled = [];
  const metrics = [];
  let scheduleId = 0;
  const repository = await openFocusRepository({ indexedDB, IDBKeyRange, dbName: name, now: () => now, uuid: ids(name), legacyStorage: storage() });
  const completions = [];
  const changes = [];
  const timer = await createFocusTimer({
    repository,
    now: () => now,
    performanceNow: () => performanceNow,
    schedule(callback) { const id = ++scheduleId; scheduled.set(id, callback); return id; },
    cancelSchedule(id) { cancelled.push(id); scheduled.delete(id); },
    uuid: ids(`${name}-session`),
    timeZone: () => "Asia/Shanghai",
    performance: { record(metric, duration) { metrics.push({ metric, duration }); } },
    onChange(snapshot) { changes.push(snapshot); },
    onComplete(snapshot) { completions.push(snapshot); },
  });
  return {
    repository, timer, scheduled, cancelled, metrics, completions, changes,
    now(value) { if (value !== undefined) now = value; return now; },
    advance(value) { now += value; return now; },
    performance(value) { performanceNow = value; },
    close() { timer.destroy(); repository.close(); },
  };
}

const task = Object.freeze({ id: "task-1", title: "实变函数", subjectId: "real-analysis" });

test("remaining time derives from endsAt and survives background suspension", async () => {
  const app = await fixture("focus-timer-suspend");
  await app.timer.start({ focusMinutes: 25, restMinutes: 5, task });
  app.advance(20 * 60_000);
  assert.equal(remainingFocusMs(app.timer.snapshot(), app.now()), 5 * 60_000);
  const recovered = await app.timer.recover();
  assert.equal(recovered.mode, "focusing");
  assert.equal(recovered.remainingMs, 5 * 60_000);
  assert.ok(app.metrics.some((item) => item.metric === "focusRecovery"));
  app.close();
});

test("recovery after the deadline announces the ended phase exactly once", async () => {
  const app = await fixture("focus-timer-expired-recovery");
  await app.timer.start({ focusMinutes: 1, restMinutes: 1, task });
  app.advance(60_001);
  const recovered = await app.timer.recover();
  assert.equal(recovered.mode, "focus-ended");
  assert.equal(app.completions.length, 1);
  await app.timer.recover();
  assert.equal(app.completions.length, 1);
  app.close();
});

test("pause, resume, and extend persist before publishing the next state", async () => {
  const app = await fixture("focus-timer-actions");
  await app.timer.start({ focusMinutes: 25, restMinutes: 5, task });
  app.advance(60_000);
  await app.timer.pause();
  assert.equal((await app.repository.activeTimer()).mode, "paused");
  app.advance(120_000);
  await app.timer.resume();
  await app.timer.extend(5);
  const persisted = await app.repository.activeTimer();
  assert.equal(persisted.mode, "focusing");
  assert.equal(persisted.endsAt, app.now() + 29 * 60_000);
  assert.ok(app.metrics.filter((item) => item.metric === "focusAction").length >= 4);
  assert.equal(app.changes.at(-1).endsAt, persisted.endsAt);
  app.close();
});

test("adopting a remote timer updates memory and persistence, while discard clears both", async () => {
  const app = await fixture("focus-timer-adopt");
  await app.timer.start({ focusMinutes: 25, restMinutes: 5, task });
  const remoteTimer = {
    mode: "focusing",
    phase: "focus",
    focusMinutes: 45,
    restMinutes: 10,
    startedAt: 2_000,
    endsAt: 2_702_000,
    taskSnapshot: { id: "remote-task", title: "泛函分析", subjectId: "functional-analysis" },
  };

  const adopted = await app.timer.adopt(remoteTimer);
  assert.equal(adopted.focusMinutes, 45);
  assert.equal(adopted.taskSnapshot.id, "remote-task");
  assert.equal((await app.repository.activeTimer()).endsAt, remoteTimer.endsAt);

  const discarded = await app.timer.discard();
  assert.equal(discarded.mode, "ready");
  assert.equal(discarded.focusMinutes, 45);
  assert.equal(await app.repository.activeTimer(), null);
  app.close();
});

test("elapsed focus announces once and creates one immutable session on confirmation", async () => {
  const app = await fixture("focus-timer-complete");
  await app.timer.start({ focusMinutes: 1, restMinutes: 1, task });
  app.advance(60_001);
  await app.timer.sync();
  await app.timer.sync();
  assert.equal(app.timer.snapshot().mode, "focus-ended");
  assert.equal(app.completions.length, 1);
  const result = await app.timer.end({ reason: "completed" });
  assert.equal(result.session.effectiveMs, 60_000);
  assert.equal((await app.repository.sessions()).length, 1);
  assert.equal(await app.repository.activeTimer(), null);
  app.close();
});

test("focus completion can continue into rest and finish with no active timer", async () => {
  const app = await fixture("focus-timer-rest");
  await app.timer.start({ focusMinutes: 1, restMinutes: 1, task });
  app.advance(60_001);
  await app.timer.sync();
  await app.timer.startRest();
  assert.equal(app.timer.snapshot().mode, "resting");
  assert.equal((await app.repository.sessions()).length, 1);
  app.advance(60_001);
  await app.timer.sync();
  assert.equal(app.timer.snapshot().mode, "rest-ended");
  await app.timer.finishRest();
  assert.equal(app.timer.snapshot().mode, "ready");
  assert.equal(await app.repository.activeTimer(), null);
  app.close();
});

test("a large clock rollback requires explicit recovery without changing elapsed truth", async () => {
  const app = await fixture("focus-timer-clock", 1_000_000);
  await app.timer.start({ focusMinutes: 25, task });
  app.now(300_000);
  const anomaly = await app.timer.recover();
  assert.equal(anomaly.mode, "recovery-required");
  assert.equal(anomaly.recovery.previousMode, "focusing");
  const resolved = await app.timer.resolveRecovery("keep-remaining");
  assert.equal(resolved.mode, "focusing");
  assert.equal(resolved.endsAt, 1_800_000);
  app.close();
});

test("a second active start is refused and destroy cancels the presentation schedule", async () => {
  const app = await fixture("focus-timer-exclusive");
  await app.timer.start({ focusMinutes: 25, task });
  await assert.rejects(app.timer.start({ focusMinutes: 45, task }), /already active/i);
  assert.equal(app.scheduled.size, 1);
  app.timer.destroy();
  assert.equal(app.scheduled.size, 0);
  assert.equal(app.cancelled.length > 0, true);
  app.repository.close();
});
