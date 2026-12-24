import Dexie from "dexie";
import {
  FOCUS_SCHEMA_VERSION,
  mergeTask,
  normalizeOperation,
  normalizeSession,
  normalizeTask,
  timerInitialState,
} from "./domain.mjs";

export const FOCUS_DATABASE_NAME = "shuli-focus-v2";
export const LEGACY_TIMER_KEY = "shuliFocusTimerV1";

function clone(value) {
  if (value === undefined || value === null) return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function finite(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function timestamp(value) {
  return Math.max(0, finite(value));
}

function legacyTimer(input) {
  if (!input || typeof input !== "object") return null;
  const modeByLegacy = {
    ready: "ready",
    focus: "focusing",
    "focus-ended": "focus-ended",
    rest: "resting",
    "rest-ended": "rest-ended",
    paused: "paused",
  };
  const mode = modeByLegacy[input.mode];
  if (!mode || mode === "ready") return null;
  const base = timerInitialState({ focusMinutes: input.focusMinutes, restMinutes: input.restMinutes });
  return Object.freeze({
    ...base,
    mode,
    phase: input.phase === "rest" ? "rest" : "focus",
    startedAt: timestamp(input.startedAt),
    endsAt: timestamp(input.endsAt),
    pausedAt: timestamp(input.pausedAt),
    pausedRemainingMs: timestamp(input.pausedRemainingMs),
  });
}

function createTask(input, { id, now }) {
  const fieldTimes = {
    title: now,
    subjectId: now,
    chapterId: now,
    sourceId: now,
    estimatedCycles: now,
    status: now,
    plannedFor: now,
    order: now,
    ...(input.fieldTimes || {}),
  };
  return normalizeTask({
    ...input,
    id: input.id || id,
    status: input.status || "inbox",
    createdAt: input.createdAt ?? now,
    updatedAt: input.updatedAt ?? now,
    fieldTimes,
  });
}

function operationFor({ uuid, deviceId, entityType, entityId, action, payload, occurredAt }) {
  return normalizeOperation({
    id: uuid(),
    deviceId,
    entityType,
    entityId,
    action,
    payload,
    occurredAt,
  });
}

function normalizedTimerRecord(timer) {
  if (!timer || typeof timer !== "object") throw new TypeError("timer checkpoint is required");
  return Object.freeze({ ...timer, taskSnapshot: timer.taskSnapshot ? Object.freeze({ ...timer.taskSnapshot }) : null });
}

async function initializeMeta(db, uuid) {
  let meta = await db.syncMeta.get("state");
  if (meta) return meta;
  meta = { key: "state", cursor: 0, serverNow: 0, deviceId: uuid(), migration: null };
  await db.syncMeta.add(meta);
  return meta;
}

async function migrateLegacy(db, storage, now) {
  const meta = await db.syncMeta.get("state");
  if (!storage || meta?.migration) return;
  let parsed = null;
  try { parsed = JSON.parse(storage.getItem(LEGACY_TIMER_KEY) || "null"); } catch (_) {}
  if (!parsed) return;
  const timer = legacyTimer(parsed);
  const migration = {
    version: 1,
    migratedAt: now(),
    completedFocusCycles: Math.max(0, Math.trunc(finite(parsed.completedFocusCycles))),
    activeTimerMigrated: Boolean(timer),
  };
  await db.transaction("rw", db.activeTimer, db.syncMeta, async () => {
    if (timer) await db.activeTimer.put({ key: "current", timer: clone(timer), updatedAt: migration.migratedAt });
    await db.syncMeta.put({ ...meta, migration });
  });
  storage.removeItem(LEGACY_TIMER_KEY);
}

export async function openFocusRepository({
  indexedDB = globalThis.indexedDB,
  IDBKeyRange = globalThis.IDBKeyRange,
  dbName = FOCUS_DATABASE_NAME,
  now = Date.now,
  uuid = () => globalThis.crypto?.randomUUID?.() || `focus-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  legacyStorage = globalThis.localStorage,
} = {}) {
  if (!indexedDB || !IDBKeyRange) throw new TypeError("IndexedDB and IDBKeyRange are required");
  const db = new Dexie(dbName, { indexedDB, IDBKeyRange });
  db.version(FOCUS_SCHEMA_VERSION).stores({
    tasks: "&id,status,plannedFor,order,updatedAt,deletedAt",
    sessions: "&revisionId,id,taskId,subjectId,chapterId,localDay,endedAt,source,reason,deletedAt",
    activeTimer: "&key,updatedAt",
    outbox: "&id,createdAt,entityType,entityId",
    syncMeta: "&key",
    preferences: "&key",
  });
  await db.open();
  const initialMeta = await initializeMeta(db, uuid);
  await migrateLegacy(db, legacyStorage, now);

  async function currentDeviceId() {
    return (await db.syncMeta.get("state"))?.deviceId || initialMeta.deviceId;
  }

  async function dispatch(command = {}) {
    const at = timestamp(now());
    const deviceId = await currentDeviceId();

    if (command.type === "task.create") {
      const task = createTask(command.task || {}, { id: uuid(), now: at });
      const operation = operationFor({ uuid, deviceId, entityType: "task", entityId: task.id, action: "task.upsert", payload: { task }, occurredAt: at });
      await db.transaction("rw", db.tasks, db.outbox, async () => {
        await db.tasks.add(clone(task));
        await db.outbox.add({ ...clone(operation), createdAt: at });
      });
      return { entity: clone(task), operation: clone(operation) };
    }

    if (command.type === "task.upsert") {
      const incoming = createTask(command.task || {}, { id: uuid(), now: at });
      const existing = await db.tasks.get(incoming.id);
      const task = existing ? mergeTask(existing, incoming) : incoming;
      const operation = operationFor({ uuid, deviceId, entityType: "task", entityId: task.id, action: "task.upsert", payload: { task }, occurredAt: at });
      await db.transaction("rw", db.tasks, db.outbox, async () => {
        await db.tasks.put(clone(task));
        await db.outbox.add({ ...clone(operation), createdAt: at });
      });
      return { entity: clone(task), operation: clone(operation) };
    }

    if (command.type === "task.delete" || command.type === "task.restore") {
      const existing = await db.tasks.get(String(command.taskId || ""));
      if (!existing) throw new Error("Task not found.");
      const restoring = command.type === "task.restore";
      const task = normalizeTask({
        ...existing,
        deletedAt: restoring ? 0 : at,
        restoredAt: restoring ? at : existing.restoredAt,
        updatedAt: at,
        fieldTimes: { ...existing.fieldTimes, deletedAt: at, ...(restoring ? { restoredAt: at } : {}) },
      });
      const operation = operationFor({ uuid, deviceId, entityType: "task", entityId: task.id, action: "task.upsert", payload: { task }, occurredAt: at });
      await db.transaction("rw", db.tasks, db.outbox, async () => {
        await db.tasks.put(clone(task));
        await db.outbox.add({ ...clone(operation), createdAt: at });
      });
      return { entity: clone(task), operation: clone(operation) };
    }

    if (command.type === "timer.checkpoint") {
      const timer = normalizedTimerRecord(command.timer);
      const operation = operationFor({ uuid, deviceId, entityType: "timer", entityId: deviceId, action: "timer.checkpoint", payload: { timer }, occurredAt: at });
      await db.transaction("rw", db.activeTimer, db.outbox, async () => {
        await db.activeTimer.put({ key: "current", timer: clone(timer), updatedAt: at });
        await db.outbox.add({ ...clone(operation), createdAt: at });
      });
      return { entity: clone(timer), operation: clone(operation) };
    }

    if (command.type === "timer.clear") {
      const operation = operationFor({ uuid, deviceId, entityType: "timer", entityId: deviceId, action: "timer.clear", payload: {}, occurredAt: at });
      await db.transaction("rw", db.activeTimer, db.outbox, async () => {
        await db.activeTimer.delete("current");
        await db.outbox.add({ ...clone(operation), createdAt: at });
      });
      return { entity: null, operation: clone(operation) };
    }

    if (command.type === "focus.complete") {
      const session = normalizeSession(command.session);
      const operation = operationFor({ uuid, deviceId, entityType: "session", entityId: session.id, action: "session.upsert", payload: { session }, occurredAt: at });
      await db.transaction("rw", db.sessions, db.activeTimer, db.outbox, async () => {
        await db.sessions.put(clone(session));
        await db.activeTimer.delete("current");
        await db.outbox.add({ ...clone(operation), createdAt: at });
      });
      return { entity: clone(session), operation: clone(operation) };
    }

    if (command.type === "session.revise") {
      const sessionId = String(command.sessionId || "");
      const revisions = await db.sessions.where("id").equals(sessionId).toArray();
      const existing = revisions.sort((left, right) => right.updatedAt - left.updatedAt || right.revisionId.localeCompare(left.revisionId))[0];
      if (!existing) throw new Error("Session not found.");
      const session = normalizeSession({
        ...existing,
        ...(command.patch || {}),
        id: existing.id,
        revisionId: uuid(),
        previousRevisionId: existing.revisionId,
        createdAt: existing.createdAt,
        updatedAt: at,
      });
      const operation = operationFor({ uuid, deviceId, entityType: "session", entityId: session.id, action: "session.upsert", payload: { session }, occurredAt: at });
      await db.transaction("rw", db.sessions, db.outbox, async () => {
        await db.sessions.add(clone(session));
        await db.outbox.add({ ...clone(operation), createdAt: at });
      });
      return { entity: clone(session), operation: clone(operation) };
    }

    if (command.type === "preferences.set") {
      const value = command.value && typeof command.value === "object" ? clone(command.value) : {};
      await db.preferences.put({ key: "focus", value, updatedAt: at });
      return value;
    }

    throw new TypeError("Unsupported focus repository command.");
  }

  async function tasks({ includeDeleted = false } = {}) {
    const rows = await db.tasks.toArray();
    return rows
      .filter((task) => includeDeleted || !task.deletedAt)
      .sort((left, right) => left.order - right.order || right.updatedAt - left.updatedAt || left.id.localeCompare(right.id))
      .map(clone);
  }

  async function sessions({ includeDeleted = false } = {}) {
    const rows = await db.sessions.toArray();
    const latest = new Map();
    for (const session of rows) {
      const current = latest.get(session.id);
      if (!current || session.updatedAt > current.updatedAt || (session.updatedAt === current.updatedAt && session.revisionId > current.revisionId)) {
        latest.set(session.id, session);
      }
    }
    return [...latest.values()].filter((session) => includeDeleted || !session.deletedAt)
      .sort((left, right) => right.endedAt - left.endedAt || left.revisionId.localeCompare(right.revisionId))
      .map(clone);
  }

  async function sessionRevisions(sessionId) {
    return (await db.sessions.where("id").equals(String(sessionId || "")).toArray())
      .sort((left, right) => right.updatedAt - left.updatedAt || right.revisionId.localeCompare(left.revisionId))
      .map(clone);
  }

  async function activeTimer() {
    return clone((await db.activeTimer.get("current"))?.timer || null);
  }

  async function outboxBatch(limit = 100) {
    const bounded = Math.max(1, Math.min(100, Math.trunc(finite(limit, 100))));
    return (await db.outbox.orderBy("createdAt").limit(bounded).toArray())
      .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
      .map(({ createdAt: _, ...operation }) => clone(operation));
  }

  async function acknowledge(ids = []) {
    const values = [...new Set(ids.map(String).filter(Boolean))];
    if (values.length) await db.outbox.bulkDelete(values);
  }

  async function applyRemote({ acknowledgedOperationIds = [], changes = [], cursor = 0, serverNow = 0 } = {}) {
    const normalizedChanges = changes.map(normalizeOperation);
    await db.transaction("rw", db.tasks, db.sessions, db.activeTimer, db.outbox, db.syncMeta, async () => {
      if (acknowledgedOperationIds.length) await db.outbox.bulkDelete([...new Set(acknowledgedOperationIds.map(String).filter(Boolean))]);
      for (const change of normalizedChanges) {
        if (change.action === "task.upsert") {
          const incoming = normalizeTask(change.payload.task);
          const existing = await db.tasks.get(incoming.id);
          await db.tasks.put(clone(existing ? mergeTask(existing, incoming) : incoming));
        } else if (change.action === "session.upsert") {
          await db.sessions.put(clone(normalizeSession(change.payload.session)));
        } else if (change.action === "timer.checkpoint" && change.deviceId !== await currentDeviceId()) {
          await db.syncMeta.put({ key: `remoteTimer:${change.deviceId}`, timer: clone(change.payload.timer), occurredAt: change.occurredAt });
        } else if (change.action === "timer.clear" && change.deviceId !== await currentDeviceId()) {
          await db.syncMeta.delete(`remoteTimer:${change.deviceId}`);
        }
      }
      const meta = await db.syncMeta.get("state");
      await db.syncMeta.put({ ...meta, cursor: Math.max(timestamp(meta?.cursor), timestamp(cursor)), serverNow: timestamp(serverNow) });
    });
  }

  async function syncMeta() {
    const meta = await db.syncMeta.get("state");
    return clone({ cursor: meta.cursor || 0, serverNow: meta.serverNow || 0, deviceId: meta.deviceId, migration: meta.migration || null });
  }

  async function preferences() {
    return clone((await db.preferences.get("focus"))?.value || {});
  }

  return Object.freeze({
    db,
    dispatch,
    tasks,
    sessions,
    sessionRevisions,
    activeTimer,
    outboxBatch,
    acknowledge,
    applyRemote,
    syncMeta,
    preferences,
    deviceId: currentDeviceId,
    close() { db.close(); },
  });
}
