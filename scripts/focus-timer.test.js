const assert = require("node:assert/strict");
const test = require("node:test");

const {
  TIMER_STORAGE_KEY,
  createTimer,
  createV2Timer,
  normalizeTimerState,
  remainingMs,
} = require("../focus-timer");

test("legacy focus entry can delegate to the version-two coordinator", async () => {
  const expected = { version: 2 };
  const actual = await createV2Timer({
    load: async () => ({ createFocusTimer: async () => expected }),
  });
  assert.equal(actual, expected);
});

function createMemoryStorage(saved = {}) {
  const values = new Map(Object.entries(saved));
  return {
    getItem(key) { return values.get(key) || null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
    values,
  };
}

test("timer normalization rejects impossible persisted values", () => {
  assert.deepEqual(normalizeTimerState({ mode: "broken", focusMinutes: -2 }), {
    mode: "ready",
    phase: "focus",
    focusMinutes: 25,
    restMinutes: 5,
    startedAt: 0,
    endsAt: 0,
    pausedAt: 0,
    pausedRemainingMs: 0,
    completedFocusCycles: 0,
  });
});
test("focus timer derives remaining time from the target timestamp", () => {
  const state = normalizeTimerState({
    mode: "focus",
    phase: "focus",
    focusMinutes: 25,
    restMinutes: 5,
    startedAt: 1_000,
    endsAt: 61_000,
  });
  assert.equal(remainingMs(state, 31_000), 30_000);
  assert.equal(remainingMs(state, 70_000), 0);
});

test("timer pauses, resumes, extends, and survives reconstruction", () => {
  let now = 10_000;
  const storage = createMemoryStorage();
  const timer = createTimer({ now: () => now, storage, schedule: () => 1, cancelSchedule() {} });
  timer.start({ focusMinutes: 25, restMinutes: 5 });
  now += 60_000;
  timer.pause();
  assert.equal(timer.getState().mode, "paused");
  assert.equal(timer.getState().pausedRemainingMs, 24 * 60_000);

  now += 120_000;
  timer.resume();
  assert.equal(timer.getState().endsAt, now + 24 * 60_000);
  timer.extend(5);
  assert.equal(timer.getState().endsAt, now + 29 * 60_000);

  const restored = createTimer({ now: () => now, storage, schedule: () => 1, cancelSchedule() {} });
  assert.equal(restored.getState().mode, "focus");
  assert.equal(restored.getState().endsAt, now + 29 * 60_000);
  assert.ok(storage.values.get(TIMER_STORAGE_KEY));
});

test("timer completes focus and rest without depending on animation frames", () => {
  let now = 1_000;
  const completions = [];
  const timer = createTimer({
    now: () => now,
    storage: createMemoryStorage(),
    schedule: () => 1,
    cancelSchedule() {},
    onComplete: (state) => completions.push(state.mode),
  });
  timer.start({ focusMinutes: 1, restMinutes: 1 });
  now = 61_001;
  timer.sync();
  assert.equal(timer.getState().mode, "focus-ended");
  assert.deepEqual(completions, ["focus-ended"]);

  timer.startRest();
  now += 60_001;
  timer.sync();
  assert.equal(timer.getState().mode, "rest-ended");
  assert.equal(timer.getState().completedFocusCycles, 1);
});
