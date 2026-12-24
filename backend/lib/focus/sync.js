const { runFocusTransaction } = require("./database");

const MAX_OPERATIONS = 100;
const MAX_OPERATION_BYTES = 256 * 1024;
const DEFAULT_PAGE_SIZE = 200;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const TASK_STATUSES = new Set(["inbox", "planned", "active", "completed", "archived"]);
const TASK_FIELDS = [
  "title", "subjectId", "chapterId", "sourceId", "estimatedCycles", "completedCycles",
  "effectiveMs", "status", "plannedFor", "order", "archivedAt", "deletedAt", "restoredAt",
];
const ACTIONS = new Map([
  ["task", new Set(["task.upsert"])],
  ["session", new Set(["session.upsert"])],
  ["timer", new Set(["timer.checkpoint", "timer.clear"])],
  ["preferences", new Set(["preferences.upsert"])],
  ["tombstone", new Set(["tombstone.upsert"])],
]);

function syncError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function object(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw syncError(400, `${field}.invalid`, `${field} must be an object.`);
  }
  return value;
}

function id(value, field) {
  const normalized = String(value ?? "").trim();
  if (!IDENTIFIER.test(normalized)) throw syncError(400, `${field}.invalid`, `${field} is invalid.`);
  return normalized;
}

function optionalId(value, field) {
  return value === undefined || value === null || String(value).trim() === "" ? "" : id(value, field);
}

function number(value, field, fallback = 0) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw syncError(400, `${field}.invalid`, `${field} must be non-negative.`);
  return parsed;
}

function integer(value, field, fallback = 0) {
  return Math.trunc(number(value, field, fallback));
}

function text(value, field, maximum, required = false) {
  const normalized = String(value ?? "").trim();
  if (required && !normalized) throw syncError(400, `${field}.required`, `${field} is required.`);
  if (normalized.length > maximum) throw syncError(400, `${field}.too-long`, `${field} is too long.`);
  return normalized;
}

function fieldTimes(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const normalized = {};
  for (const [key, time] of Object.entries(value)) {
    if (key.length <= 80) normalized[key] = number(time, `fieldTimes.${key}`);
  }
  return normalized;
}

function normalizeTask(value) {
  const task = object(value, "task");
  const status = text(task.status || "inbox", "task.status", 20, true);
  if (!TASK_STATUSES.has(status)) throw syncError(400, "task.status.invalid", "task.status is invalid.");
  const plannedFor = text(task.plannedFor, "task.plannedFor", 10);
  if (plannedFor && !/^\d{4}-\d{2}-\d{2}$/.test(plannedFor)) {
    throw syncError(400, "task.plannedFor.invalid", "task.plannedFor must use YYYY-MM-DD.");
  }
  const createdAt = number(task.createdAt, "task.createdAt");
  return {
    id: id(task.id, "task.id"),
    title: text(task.title, "task.title", 160, true),
    subjectId: optionalId(task.subjectId, "task.subjectId"),
    chapterId: optionalId(task.chapterId, "task.chapterId"),
    sourceId: optionalId(task.sourceId, "task.sourceId"),
    estimatedCycles: integer(task.estimatedCycles, "task.estimatedCycles"),
    completedCycles: integer(task.completedCycles, "task.completedCycles"),
    effectiveMs: number(task.effectiveMs, "task.effectiveMs"),
    status,
    plannedFor,
    order: integer(task.order, "task.order"),
    createdAt,
    updatedAt: Math.max(createdAt, number(task.updatedAt, "task.updatedAt", createdAt)),
    archivedAt: number(task.archivedAt, "task.archivedAt"),
    deletedAt: number(task.deletedAt, "task.deletedAt"),
    restoredAt: number(task.restoredAt, "task.restoredAt"),
    fieldTimes: fieldTimes(task.fieldTimes),
  };
}

function mergeTasks(local, remote) {
  const merged = { ...local, fieldTimes: { ...local.fieldTimes } };
  for (const field of TASK_FIELDS) {
    const localTime = Number(local.fieldTimes[field] || 0);
    const remoteTime = Number(remote.fieldTimes[field] || 0);
    if (remoteTime > localTime || (remoteTime === localTime && remote.updatedAt > local.updatedAt)) {
      merged[field] = remote[field];
    }
    merged.fieldTimes[field] = Math.max(localTime, remoteTime);
  }
  merged.createdAt = Math.min(local.createdAt || remote.createdAt, remote.createdAt || local.createdAt);
  merged.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
  if (merged.deletedAt && merged.restoredAt >= merged.deletedAt) merged.deletedAt = 0;
  return normalizeTask(merged);
}

function normalizeTaskSnapshot(value) {
  if (value === null || value === undefined) return null;
  const snapshot = object(value, "session.taskSnapshot");
  return {
    id: id(snapshot.id, "session.taskSnapshot.id"),
    title: text(snapshot.title, "session.taskSnapshot.title", 160, true),
    subjectId: optionalId(snapshot.subjectId, "session.taskSnapshot.subjectId"),
    chapterId: optionalId(snapshot.chapterId, "session.taskSnapshot.chapterId"),
  };
}

function normalizeSession(value) {
  const session = object(value, "session");
  const phase = text(session.phase || "focus", "session.phase", 20, true);
  const source = text(session.source || "timer", "session.source", 20, true);
  const reason = text(session.reason || "completed", "session.reason", 20, true);
  if (!["focus", "rest"].includes(phase)) throw syncError(400, "session.phase.invalid", "session.phase is invalid.");
  if (!["timer", "manual", "migration"].includes(source)) throw syncError(400, "session.source.invalid", "session.source is invalid.");
  if (!["completed", "interrupted", "abandoned"].includes(reason)) throw syncError(400, "session.reason.invalid", "session.reason is invalid.");
  const startedAt = number(session.startedAt, "session.startedAt");
  const endedAt = number(session.endedAt, "session.endedAt");
  if (endedAt < startedAt) throw syncError(400, "session.time.invalid", "session.endedAt cannot precede session.startedAt.");
  const localDay = text(session.localDay, "session.localDay", 10);
  if (localDay && !/^\d{4}-\d{2}-\d{2}$/.test(localDay)) throw syncError(400, "session.localDay.invalid", "session.localDay must use YYYY-MM-DD.");
  return {
    id: id(session.id, "session.id"),
    revisionId: id(session.revisionId, "session.revisionId"),
    previousRevisionId: optionalId(session.previousRevisionId, "session.previousRevisionId"),
    taskId: optionalId(session.taskId, "session.taskId"),
    taskSnapshot: normalizeTaskSnapshot(session.taskSnapshot),
    subjectId: optionalId(session.subjectId, "session.subjectId"),
    chapterId: optionalId(session.chapterId, "session.chapterId"),
    phase,
    source,
    reason,
    plannedMs: number(session.plannedMs, "session.plannedMs"),
    actualMs: number(session.actualMs, "session.actualMs"),
    effectiveMs: number(session.effectiveMs, "session.effectiveMs"),
    pausedMs: number(session.pausedMs, "session.pausedMs"),
    startedAt,
    endedAt,
    timeZone: text(session.timeZone || "UTC", "session.timeZone", 80, true),
    localDay,
    note: text(session.note, "session.note", 500),
    valid: Boolean(session.valid),
    deletedAt: number(session.deletedAt, "session.deletedAt"),
    createdAt: number(session.createdAt, "session.createdAt", endedAt),
    updatedAt: number(session.updatedAt, "session.updatedAt", endedAt),
  };
}

function normalizeOperation(value) {
  const operation = object(value, "operation");
  const entityType = text(operation.entityType, "operation.entityType", 20, true);
  const action = text(operation.action, "operation.action", 80, true);
  if (!ACTIONS.get(entityType)?.has(action)) {
    throw syncError(400, "operation.action.invalid", "operation action is not supported.");
  }
  const payload = object(operation.payload || {}, "operation.payload");
  const payloadJson = JSON.stringify(payload);
  if (Buffer.byteLength(payloadJson, "utf8") > MAX_OPERATION_BYTES) {
    throw syncError(413, "operation.payload.too-large", "operation payload is too large.");
  }
  return {
    id: id(operation.id, "operation.id"),
    deviceId: id(operation.deviceId, "operation.deviceId"),
    entityType,
    entityId: id(operation.entityId, "operation.entityId"),
    action,
    payload,
    payloadJson,
    occurredAt: number(operation.occurredAt, "operation.occurredAt"),
  };
}

function sameStoredOperation(stored, operation) {
  return stored.device_id === operation.deviceId
    && stored.entity_type === operation.entityType
    && stored.entity_id === operation.entityId
    && stored.action === operation.action
    && stored.payload_json === operation.payloadJson
    && Number(stored.occurred_at) === operation.occurredAt;
}

function applyTask(database, userEmail, operation) {
  const remote = normalizeTask(operation.payload.task);
  if (remote.id !== operation.entityId) throw syncError(400, "task.entity.mismatch", "task.id must match operation.entityId.");
  const row = database.prepare("SELECT payload_json FROM focus_tasks WHERE user_email = ? AND task_id = ?").get(userEmail, remote.id);
  const merged = row ? mergeTasks(JSON.parse(row.payload_json), remote) : remote;
  const payloadJson = JSON.stringify(merged);
  database.prepare(`
    INSERT INTO focus_tasks(user_email, task_id, payload_json, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_email, task_id) DO UPDATE SET
      payload_json = excluded.payload_json,
      updated_at = excluded.updated_at,
      deleted_at = excluded.deleted_at
  `).run(userEmail, merged.id, payloadJson, merged.updatedAt, merged.deletedAt);

  if (merged.deletedAt > merged.restoredAt) {
    database.prepare(`
      INSERT INTO focus_tombstones(user_email, entity_type, entity_id, deleted_at, restored_at)
      VALUES (?, 'task', ?, ?, ?)
      ON CONFLICT(user_email, entity_type, entity_id) DO UPDATE SET
        deleted_at = excluded.deleted_at,
        restored_at = excluded.restored_at
    `).run(userEmail, merged.id, merged.deletedAt, merged.restoredAt);
  } else {
    database.prepare("DELETE FROM focus_tombstones WHERE user_email = ? AND entity_type = 'task' AND entity_id = ?")
      .run(userEmail, merged.id);
  }
}

function applySession(database, userEmail, operation) {
  const session = normalizeSession(operation.payload.session);
  if (session.id !== operation.entityId) throw syncError(400, "session.entity.mismatch", "session.id must match operation.entityId.");
  const payloadJson = JSON.stringify(session);
  const existing = database.prepare("SELECT payload_json FROM focus_sessions WHERE user_email = ? AND revision_id = ?")
    .get(userEmail, session.revisionId);
  if (existing) {
    if (existing.payload_json !== payloadJson) {
      throw syncError(409, "session.revision.conflict", "A session revision cannot be changed after it is saved.");
    }
    return;
  }
  database.prepare(`
    INSERT INTO focus_sessions(
      user_email, session_id, revision_id, previous_revision_id, payload_json, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userEmail, session.id, session.revisionId, session.previousRevisionId, payloadJson, session.updatedAt, session.deletedAt);
}

function applyProjection(database, userEmail, operation) {
  if (operation.action === "task.upsert") applyTask(database, userEmail, operation);
  if (operation.action === "session.upsert") applySession(database, userEmail, operation);
}

function publicOperation(row) {
  return {
    id: row.operation_id,
    deviceId: row.device_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    payload: JSON.parse(row.payload_json),
    occurredAt: Number(row.occurred_at),
  };
}

function applyFocusSync(database, owner, input = {}, { now = Date.now, pageSize = DEFAULT_PAGE_SIZE } = {}) {
  if (!database) throw new TypeError("database is required");
  const userEmail = String(owner ?? "").trim().toLowerCase();
  if (!userEmail || userEmail.length > 320) throw syncError(401, "focus.owner.invalid", "A valid account is required.");
  const request = object(input, "sync request");
  const cursor = integer(request.cursor, "cursor");
  const rawOperations = request.operations === undefined ? [] : request.operations;
  if (!Array.isArray(rawOperations)) throw syncError(400, "operations.invalid", "operations must be an array.");
  if (rawOperations.length > MAX_OPERATIONS) throw syncError(400, "operations.too-many", `A sync batch can contain at most ${MAX_OPERATIONS} operations.`);
  const operations = rawOperations.map(normalizeOperation);
  const timestamp = number(now(), "serverNow");
  const limit = Math.max(1, Math.min(500, integer(pageSize, "pageSize", DEFAULT_PAGE_SIZE)));

  return runFocusTransaction(database, () => {
    const acknowledgedOperationIds = [];
    const acknowledged = new Set();
    for (const operation of operations) {
      const existing = database.prepare(`
        SELECT device_id, entity_type, entity_id, action, payload_json, occurred_at
        FROM focus_operations WHERE user_email = ? AND operation_id = ?
      `).get(userEmail, operation.id);
      if (existing) {
        if (!sameStoredOperation(existing, operation)) {
          throw syncError(409, "operation.id.conflict", "An operation id was reused with different content.");
        }
      } else {
        database.prepare(`
          INSERT INTO focus_operations(
            user_email, operation_id, device_id, entity_type, entity_id, action, payload_json, occurred_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          userEmail, operation.id, operation.deviceId, operation.entityType, operation.entityId,
          operation.action, operation.payloadJson, operation.occurredAt,
        );
        applyProjection(database, userEmail, operation);
      }
      if (!acknowledged.has(operation.id)) {
        acknowledged.add(operation.id);
        acknowledgedOperationIds.push(operation.id);
      }
    }

    const rows = database.prepare(`
      SELECT sequence, operation_id, device_id, entity_type, entity_id, action, payload_json, occurred_at
      FROM focus_operations
      WHERE user_email = ? AND sequence > ?
      ORDER BY sequence ASC
      LIMIT ?
    `).all(userEmail, cursor, limit + 1);
    const visibleRows = rows.slice(0, limit);
    const nextCursor = visibleRows.length ? Number(visibleRows[visibleRows.length - 1].sequence) : cursor;
    database.prepare(`
      INSERT INTO focus_user_cursors(user_email, last_cursor, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(user_email) DO UPDATE SET
        last_cursor = MAX(focus_user_cursors.last_cursor, excluded.last_cursor),
        updated_at = excluded.updated_at
    `).run(userEmail, nextCursor, timestamp);

    return {
      acknowledgedOperationIds,
      changes: visibleRows.map(publicOperation),
      cursor: nextCursor,
      hasMore: rows.length > limit,
      serverNow: timestamp,
    };
  });
}

module.exports = { applyFocusSync };
