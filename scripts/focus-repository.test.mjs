import assert from "node:assert/strict";
import test from "node:test";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import { normalizeTask, reduceTimer, timerInitialState } from "../src/focus/domain.mjs";

let repositoryModule = {};
try {
  repositoryModule = await import("../src/focus/repository.mjs");
} catch (_) {}

const { FOCUS_DATABASE_NAME, openFocusRepository } = repositoryModule;

function ids(prefix = "focus") {
  let value = 0;
  return () => `${prefix}-${++value}`;
}

function memoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    values,
  };
}

async function makeRepository(name, options = {}) {
  return openFocusRepository({
    indexedDB,
    IDBKeyRange,
    dbName: name,
    now: options.now || (() => 1_000),
    uuid: options.uuid || ids(name),
    legacyStorage: options.legacyStorage || memoryStorage(),
  });
}

test("the focus repository uses an isolated version-two database", async () => {
  assert.equal(FOCUS_DATABASE_NAME, "shuli-focus-v2");
  const repository = await makeRepository("focus-schema");
  assert.deepEqual(repository.db.tables.map((table) => table.name).sort(), ["activeTimer", "outbox", "preferences", "sessions", "syncMeta", "tasks"]);
  assert.equal(repository.db.verno, 2);
  repository.close();
});

test("a task edit and its outbox operation commit atomically", async () => {
  const repository = await makeRepository("focus-atomic");
  const saved = await repository.dispatch({ type: "task.create", task: { title: "高数错题", subjectId: "calculus" } });
  assert.equal(saved.entity.title, "高数错题");
  assert.equal((await repository.tasks()).length, 1);
  const outbox = await repository.outboxBatch(100);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].entityId, saved.entity.id);
  assert.equal(outbox[0].action, "task.upsert");

  await assert.rejects(repository.dispatch({ type: "task.create", task: { title: "" } }), /required/i);
  assert.equal((await repository.tasks()).length, 1);
  assert.equal((await repository.outboxBatch(100)).length, 1);
  repository.close();
});

test("outbox entries remain until their exact server acknowledgements", async () => {
  const repository = await makeRepository("focus-ack");
  await repository.dispatch({ type: "task.create", task: { title: "线性代数" } });
  await repository.dispatch({ type: "task.create", task: { title: "概率论" } });
  const pending = await repository.outboxBatch(100);
  await repository.acknowledge([pending[0].id]);
  assert.deepEqual((await repository.outboxBatch(100)).map((item) => item.id), [pending[1].id]);
  repository.close();
});

test("remote changes, cursor, and acknowledgements apply in one transaction", async () => {
  let now = 1_000;
  const repository = await makeRepository("focus-remote", { now: () => now });
  const local = await repository.dispatch({ type: "task.create", task: { id: "task-shared", title: "本地标题", fieldTimes: { title: 1_000 } } });
  now = 2_000;
  const remoteTask = normalizeTask({ id: "task-shared", title: "远端标题", status: "planned", createdAt: 1_000, updatedAt: 2_000, fieldTimes: { title: 2_000, status: 2_000 } });
  await repository.applyRemote({
    acknowledgedOperationIds: [local.operation.id],
    cursor: 9,
    serverNow: 2_100,
    changes: [{ id: "remote-op-1", deviceId: "other-device", entityType: "task", entityId: "task-shared", action: "task.upsert", payload: { task: remoteTask }, occurredAt: 2_000 }],
  });
  assert.equal((await repository.tasks())[0].title, "远端标题");
  assert.equal((await repository.outboxBatch(100)).length, 0);
  assert.deepEqual(await repository.syncMeta(), { cursor: 9, serverNow: 2_100, deviceId: await repository.deviceId(), migration: null });

  await repository.applyRemote({ acknowledgedOperationIds: [], cursor: 9, serverNow: 2_100, changes: [{ id: "remote-op-1", deviceId: "other-device", entityType: "task", entityId: "task-shared", action: "task.upsert", payload: { task: remoteTask }, occurredAt: 2_000 }] });
  assert.equal((await repository.tasks()).length, 1);
  repository.close();
});

test("task deletion is soft, hidden by default, and explicitly restorable", async () => {
  let now = 1_000;
  const repository = await makeRepository("focus-delete", { now: () => now });
  const created = await repository.dispatch({ type: "task.create", task: { title: "数学分析" } });
  now = 2_000;
  await repository.dispatch({ type: "task.delete", taskId: created.entity.id });
  assert.equal((await repository.tasks()).length, 0);
  assert.equal((await repository.tasks({ includeDeleted: true }))[0].deletedAt, 2_000);
  now = 3_000;
  await repository.dispatch({ type: "task.restore", taskId: created.entity.id });
  assert.equal((await repository.tasks()).length, 1);
  assert.equal((await repository.tasks())[0].deletedAt, 0);
  repository.close();
});

test("focus completion stores the session and clears the timer atomically", async () => {
  const repository = await makeRepository("focus-complete");
  const taskResult = await repository.dispatch({ type: "task.create", task: { id: "task-1", title: "实变函数" } });
  const timer = reduceTimer(timerInitialState({ focusMinutes: 25 }), { type: "focus.start", now: 1_000, task: taskResult.entity });
  await repository.dispatch({ type: "timer.checkpoint", timer });
  await repository.dispatch({
    type: "focus.complete",
    session: {
      id: "session-1", revisionId: "revision-1", taskId: "task-1", taskSnapshot: taskResult.entity,
      phase: "focus", source: "timer", reason: "completed", plannedMs: 1_500_000, actualMs: 1_500_000,
      effectiveMs: 1_500_000, pausedMs: 0, startedAt: 1_000, endedAt: 1_501_000,
      timeZone: "Asia/Shanghai", localDay: "2026-08-07", createdAt: 1_501_000, updatedAt: 1_501_000,
    },
  });
  assert.equal(await repository.activeTimer(), null);
  assert.equal((await repository.sessions()).length, 1);
  assert.ok((await repository.outboxBatch(100)).some((item) => item.action === "session.upsert"));
  repository.close();
});

test("session revisions keep an audit trail while analytics sees only the latest delete or restore", async () => {
  let now = 2_000_000;
  const repository = await makeRepository("focus-session-revisions", { now: () => now });
  await repository.dispatch({
    type: "focus.complete",
    session: {
      id: "session-1", revisionId: "revision-1", taskId: "", taskSnapshot: null,
      phase: "focus", source: "manual", reason: "completed", plannedMs: 1_500_000, actualMs: 1_500_000,
      effectiveMs: 1_500_000, pausedMs: 0, startedAt: 500_000, endedAt: 2_000_000,
      timeZone: "Asia/Shanghai", localDay: "2026-08-07", note: "measure theory", createdAt: 2_000_000, updatedAt: 2_000_000,
    },
  });

  now = 3_000_000;
  const deleted = await repository.dispatch({ type: "session.revise", sessionId: "session-1", patch: { deletedAt: now } });
  assert.equal(deleted.entity.previousRevisionId, "revision-1");
  assert.equal((await repository.sessions()).length, 0);
  assert.equal((await repository.sessions({ includeDeleted: true }))[0].deletedAt, now);
  assert.equal((await repository.sessionRevisions("session-1")).length, 2);

  now = 4_000_000;
  const restored = await repository.dispatch({ type: "session.revise", sessionId: "session-1", patch: { deletedAt: 0 } });
  assert.equal(restored.entity.previousRevisionId, deleted.entity.revisionId);
  assert.equal((await repository.sessions()).length, 1);
  assert.equal((await repository.sessions())[0].deletedAt, 0);
  assert.equal((await repository.sessionRevisions("session-1")).length, 3);
  repository.close();
});

test("an explicitly cleared timer leaves no ready-state checkpoint behind", async () => {
  const repository = await makeRepository("focus-clear");
  const timer = reduceTimer(timerInitialState({ focusMinutes: 25 }), { type: "focus.start", now: 1_000, task: { id: "task-1", title: "高数" } });
  await repository.dispatch({ type: "timer.checkpoint", timer });
  await repository.dispatch({ type: "timer.clear" });
  assert.equal(await repository.activeTimer(), null);
  assert.ok((await repository.outboxBatch(100)).some((item) => item.action === "timer.clear"));
  repository.close();
});

test("legacy active timer migrates once without fabricating session history", async () => {
  const legacyStorage = memoryStorage({
    shuliFocusTimerV1: JSON.stringify({ mode: "focus", phase: "focus", focusMinutes: 25, restMinutes: 5, startedAt: 1_000, endsAt: 1_501_000, completedFocusCycles: 8 }),
  });
  const repository = await makeRepository("focus-migration", { legacyStorage, now: () => 2_000 });
  assert.equal((await repository.activeTimer()).mode, "focusing");
  assert.equal((await repository.sessions()).length, 0);
  assert.equal((await repository.syncMeta()).migration.completedFocusCycles, 8);
  assert.equal(legacyStorage.getItem("shuliFocusTimerV1"), null);
  repository.close();

  const reopened = await makeRepository("focus-migration", { legacyStorage, now: () => 3_000 });
  assert.equal((await reopened.sessions()).length, 0);
  assert.equal((await reopened.activeTimer()).startedAt, 1_000);
  reopened.close();
});
