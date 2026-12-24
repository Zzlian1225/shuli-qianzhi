import assert from "node:assert/strict";
import test from "node:test";

let analytics = {};
try {
  analytics = await import("../src/focus/analytics.mjs");
} catch (_) {}

const {
  buildDailyBuckets,
  buildFocusSummary,
  exportFocusCsv,
  exportFocusJson,
  filterFocusHistory,
  heatLevel,
} = analytics;

function session(overrides = {}) {
  return Object.freeze({
    id: overrides.id || "session-1",
    revisionId: overrides.revisionId || `${overrides.id || "session-1"}-r1`,
    taskId: "task-1",
    taskSnapshot: { id: "task-1", title: "实变函数", subjectId: "real-analysis", chapterId: "measure" },
    subjectId: "real-analysis",
    chapterId: "measure",
    phase: "focus",
    source: "timer",
    reason: "completed",
    plannedMs: 1_500_000,
    actualMs: 1_500_000,
    effectiveMs: 1_500_000,
    pausedMs: 0,
    startedAt: 1_000,
    endedAt: 1_501_000,
    timeZone: "Asia/Shanghai",
    localDay: "2026-08-07",
    note: "",
    valid: true,
    deletedAt: 0,
    ...overrides,
  });
}

test("heatmap uses effective minutes and preserves manual provenance", () => {
  const records = [
    session({ id: "completed-25", revisionId: "completed-25-r1" }),
    session({ id: "interrupted-10", revisionId: "interrupted-10-r1", reason: "interrupted", actualMs: 600_000, effectiveMs: 0, valid: false }),
    session({ id: "manual-30", revisionId: "manual-30-r1", source: "manual", plannedMs: 1_800_000, actualMs: 1_800_000, effectiveMs: 1_800_000 }),
  ];
  const [day] = buildDailyBuckets(records, { start: "2026-08-07", end: "2026-08-07", timeZone: "Asia/Shanghai" });
  assert.equal(day.effectiveMinutes, 55);
  assert.equal(day.completedSessions, 2);
  assert.equal(day.interruptedSessions, 1);
  assert.equal(day.manualSessions, 1);
  assert.equal(day.level, 2);
  assert.equal(day.label, "2026年8月7日，55 分钟，2 次有效专注，其中 1 次手动补记");
});

test("heat thresholds match the approved minute bands", () => {
  assert.deepEqual([0, 1, 24, 25, 59, 60, 119, 120, 239, 240].map(heatLevel), [0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
});

test("daily buckets include empty days and use the session time-zone snapshot", () => {
  const newYorkSession = session({
    id: "ny-session",
    revisionId: "ny-session-r1",
    endedAt: Date.parse("2026-03-08T04:30:00Z"),
    localDay: "",
    timeZone: "America/New_York",
  });
  const days = buildDailyBuckets([newYorkSession], { start: "2026-03-06", end: "2026-03-08", timeZone: "Asia/Shanghai" });
  assert.deepEqual(days.map((day) => day.date), ["2026-03-06", "2026-03-07", "2026-03-08"]);
  assert.deepEqual(days.map((day) => day.effectiveMinutes), [0, 25, 0]);
});

test("focus summary derives streaks, week comparison, distribution, and interruption rate", () => {
  const records = [
    session({ id: "d1", revisionId: "d1-r1", localDay: "2026-08-01", effectiveMs: 60_000, actualMs: 60_000 }),
    session({ id: "d2", revisionId: "d2-r1", localDay: "2026-08-02", effectiveMs: 120_000, actualMs: 120_000 }),
    session({ id: "d3", revisionId: "d3-r1", localDay: "2026-08-03", effectiveMs: 180_000, actualMs: 180_000 }),
    session({ id: "d4", revisionId: "d4-r1", localDay: "2026-08-05", effectiveMs: 600_000, actualMs: 600_000 }),
    session({ id: "d5", revisionId: "d5-r1", localDay: "2026-08-06", subjectId: "linear-algebra", effectiveMs: 1_200_000, actualMs: 1_200_000 }),
    session({ id: "d6", revisionId: "d6-r1", localDay: "2026-08-07", source: "manual", effectiveMs: 1_800_000, actualMs: 1_800_000 }),
    session({ id: "interrupt", revisionId: "interrupt-r1", localDay: "2026-08-07", reason: "interrupted", effectiveMs: 0, actualMs: 300_000, valid: false }),
  ];
  const tasks = [
    { id: "task-1", status: "completed", estimatedCycles: 5, completedCycles: 4, fieldTimes: { status: Date.parse("2026-08-07T08:00:00Z") } },
    { id: "task-2", status: "planned", estimatedCycles: 3, completedCycles: 1, fieldTimes: {} },
  ];
  const summary = buildFocusSummary(records, tasks, { currentDate: "2026-08-07", timeZone: "Asia/Shanghai", weekStartsOn: 1 });
  assert.equal(summary.todayEffectiveMinutes, 30);
  assert.equal(summary.todayCompletedSessions, 1);
  assert.equal(summary.todayManualSessions, 1);
  assert.equal(summary.currentStreakDays, 3);
  assert.equal(summary.longestStreakDays, 3);
  assert.equal(summary.thisWeekEffectiveMinutes, 63);
  assert.equal(summary.previousWeekEffectiveMinutes, 3);
  assert.deepEqual(summary.subjectMinutes, { "linear-algebra": 20, "real-analysis": 46 });
  assert.equal(summary.interruptionRate, 14.3);
  assert.equal(summary.plannedCycleCompletionRate, 62.5);
});

test("history filtering combines dates, subject, task, source, and text", () => {
  const records = [
    session({ id: "a", revisionId: "a-r1", localDay: "2026-08-06", note: "证明复盘" }),
    session({ id: "b", revisionId: "b-r1", localDay: "2026-08-07", source: "manual", note: "矩阵计算", subjectId: "linear-algebra", taskId: "task-2", taskSnapshot: { id: "task-2", title: "矩阵专题", subjectId: "linear-algebra", chapterId: "matrix" } }),
  ];
  const result = filterFocusHistory(records, { start: "2026-08-07", end: "2026-08-07", subjectId: "linear-algebra", taskId: "task-2", source: "manual", query: "矩阵" });
  assert.deepEqual(result.map((item) => item.id), ["b"]);
});

test("JSON export is faithful and CSV export prevents spreadsheet formulas", () => {
  const data = { exportedAt: "2026-08-07T10:00:00.000Z", tasks: [{ id: "task-1", title: "=HYPERLINK(\"bad\")" }], sessions: [session()] };
  const json = JSON.parse(exportFocusJson(data));
  assert.equal(json.schemaVersion, 2);
  assert.equal(json.tasks[0].title, "=HYPERLINK(\"bad\")");
  const csv = exportFocusCsv(data);
  assert.match(csv, /^session_id,revision_id,/);
  assert.match(csv, /'\=HYPERLINK/);
  assert.doesNotMatch(csv, /,"=HYPERLINK/);
});

test("analytics records bounded work without mutating one thousand sessions", () => {
  const records = Object.freeze(Array.from({ length: 1_000 }, (_, index) => session({
    id: `bulk-${index}`,
    revisionId: `bulk-${index}-r1`,
    localDay: `2026-07-${String((index % 28) + 1).padStart(2, "0")}`,
  })));
  const samples = [];
  let clock = 0;
  const performance = { record(name, duration) { samples.push({ name, duration }); } };
  const now = () => (clock += 10);
  buildDailyBuckets(records, { start: "2025-08-08", end: "2026-08-07", timeZone: "Asia/Shanghai", performance, now });
  buildFocusSummary(records, [], { currentDate: "2026-08-07", timeZone: "Asia/Shanghai", performance, now });
  assert.equal(records.length, 1_000);
  assert.deepEqual(samples, [{ name: "focusHeatmap", duration: 10 }, { name: "focusHistory", duration: 10 }]);
});
