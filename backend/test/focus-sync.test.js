const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

let databaseModule = {};
let syncModule = {};
try { databaseModule = require("../lib/focus/database"); } catch (_) {}
try { syncModule = require("../lib/focus/sync"); } catch (_) {}
const { createApp } = require("../lib/app");

function taskOperation({ id = "op-task-1", deviceId = "device-a", taskId = "task-1", title = "实变函数", status = "planned", occurredAt = 1_000, fieldTimes = { title: 1_000, status: 1_000 }, deletedAt = 0, restoredAt = 0 } = {}) {
  return {
    id, deviceId, entityType: "task", entityId: taskId, action: "task.upsert", occurredAt,
    payload: { task: { id: taskId, title, subjectId: "real-analysis", chapterId: "measure", sourceId: "", estimatedCycles: 3, completedCycles: 0, effectiveMs: 0, status, plannedFor: "2026-08-07", order: 1, createdAt: 1_000, updatedAt: occurredAt, archivedAt: 0, deletedAt, restoredAt, fieldTimes } },
  };
}

function sessionOperation({ id = "op-session-1", sessionId = "session-1", revisionId = "revision-1", previousRevisionId = "", note = "" } = {}) {
  return {
    id, deviceId: "device-a", entityType: "session", entityId: sessionId, action: "session.upsert", occurredAt: 2_000,
    payload: { session: { id: sessionId, revisionId, previousRevisionId, taskId: "task-1", taskSnapshot: { id: "task-1", title: "实变函数", subjectId: "real-analysis", chapterId: "measure" }, subjectId: "real-analysis", chapterId: "measure", phase: "focus", source: "timer", reason: "completed", plannedMs: 1_500_000, actualMs: 1_500_000, effectiveMs: 1_500_000, pausedMs: 0, startedAt: 1_000, endedAt: 1_501_000, timeZone: "Asia/Shanghai", localDay: "2026-08-07", note, valid: true, deletedAt: 0, createdAt: 1_501_000, updatedAt: 1_501_000 } },
  };
}

function withDatabase(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-focus-sync-"));
  let database;
  try {
    database = databaseModule.openFocusDatabase({ dataDir: directory });
    run(database);
  } finally {
    if (database) databaseModule.closeFocusDatabase(database);
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test("sync acknowledges duplicate operation ids once and returns cursor changes", () => {
  withDatabase((database) => {
    const operation = taskOperation();
    const first = syncModule.applyFocusSync(database, "student@example.com", { cursor: 0, operations: [operation] }, { now: () => 5_000 });
    const second = syncModule.applyFocusSync(database, "student@example.com", { cursor: first.cursor, operations: [operation] }, { now: () => 6_000 });
    assert.deepEqual(first.acknowledgedOperationIds, [operation.id]);
    assert.equal(first.changes.length, 1);
    assert.equal(first.cursor > 0, true);
    assert.deepEqual(second.acknowledgedOperationIds, [operation.id]);
    assert.equal(second.changes.length, 0);
    assert.equal(database.prepare("SELECT count(*) count FROM focus_operations").get().count, 1);
  });
});

test("task fields merge independently and a newer explicit restore clears its tombstone", () => {
  withDatabase((database) => {
    syncModule.applyFocusSync(database, "student@example.com", { cursor: 0, operations: [taskOperation({ id: "op-local", title: "本地标题", status: "active", occurredAt: 5_000, fieldTimes: { title: 5_000, status: 2_000 } })] });
    syncModule.applyFocusSync(database, "student@example.com", { cursor: 0, operations: [taskOperation({ id: "op-remote", title: "远端旧标题", status: "completed", occurredAt: 4_000, fieldTimes: { title: 4_000, status: 4_000, deletedAt: 4_000 }, deletedAt: 4_000 })] });
    let task = JSON.parse(database.prepare("SELECT payload_json FROM focus_tasks WHERE user_email = ? AND task_id = ?").get("student@example.com", "task-1").payload_json);
    assert.equal(task.title, "本地标题");
    assert.equal(task.status, "completed");
    assert.equal(task.deletedAt, 4_000);
    assert.equal(database.prepare("SELECT count(*) count FROM focus_tombstones WHERE user_email = ?").get("student@example.com").count, 1);

    syncModule.applyFocusSync(database, "student@example.com", { cursor: 0, operations: [taskOperation({ id: "op-restore", title: "本地标题", status: "completed", occurredAt: 6_000, fieldTimes: { deletedAt: 6_000, restoredAt: 6_000 }, deletedAt: 0, restoredAt: 6_000 })] });
    task = JSON.parse(database.prepare("SELECT payload_json FROM focus_tasks WHERE user_email = ? AND task_id = ?").get("student@example.com", "task-1").payload_json);
    assert.equal(task.deletedAt, 0);
    assert.equal(task.restoredAt, 6_000);
    assert.equal(database.prepare("SELECT count(*) count FROM focus_tombstones WHERE user_email = ?").get("student@example.com").count, 0);
  });
});

test("session revisions are immutable and user operation streams are isolated", () => {
  withDatabase((database) => {
    syncModule.applyFocusSync(database, "first@example.com", { cursor: 0, operations: [sessionOperation()] });
    syncModule.applyFocusSync(database, "first@example.com", { cursor: 0, operations: [sessionOperation({ id: "op-session-2", revisionId: "revision-2", previousRevisionId: "revision-1", note: "复盘" })] });
    assert.equal(database.prepare("SELECT count(*) count FROM focus_sessions WHERE user_email = ?").get("first@example.com").count, 2);
    assert.throws(() => syncModule.applyFocusSync(database, "first@example.com", { cursor: 0, operations: [sessionOperation({ id: "op-session-conflict", note: "篡改" })] }), (error) => error?.status === 409);

    const second = syncModule.applyFocusSync(database, "second@example.com", { cursor: 0, operations: [] });
    assert.equal(second.changes.length, 0);
    assert.equal(database.prepare("SELECT count(*) count FROM focus_sessions WHERE user_email = ?").get("second@example.com").count, 0);
  });
});

async function request(baseUrl, pathname, { method = "GET", token, body } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { response, body: text ? JSON.parse(text) : null };
}

async function account(baseUrl, email) {
  const admin = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: "admin@example.com", password: "admin-demo" } });
  await request(baseUrl, "/api/admin/accounts/batch", { method: "POST", token: admin.body.token, body: { accounts: [{ email, password: "123456" }] } });
  return (await request(baseUrl, "/api/auth/login", { method: "POST", body: { email, password: "123456" } })).body.token;
}

async function withServer(run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-focus-api-"));
  const contentDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-focus-content-"));
  fs.writeFileSync(path.join(contentDir, "questions.json"), '{"questions":[]}', "utf8");
  const app = createApp({ dataDir, contentDir, sessionSecret: "focus-test-secret-with-enough-length", adminEmail: "admin@example.com", adminPassword: "admin-demo" });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`, app); }
  finally {
    await new Promise((resolve) => server.close(resolve));
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(contentDir, { recursive: true, force: true });
  }
}

test("focus sync API requires auth, enforces batch bounds, and reports health without paths", async () => {
  await withServer(async (baseUrl) => {
    assert.equal((await request(baseUrl, "/api/focus/sync", { method: "POST", body: { cursor: 0, operations: [] } })).response.status, 401);
    const token = await account(baseUrl, "focus@example.com");
    const synced = await request(baseUrl, "/api/focus/sync", { method: "POST", token, body: { cursor: 0, operations: [taskOperation()] } });
    assert.equal(synced.response.status, 200);
    assert.deepEqual(synced.body.acknowledgedOperationIds, ["op-task-1"]);
    const oversized = await request(baseUrl, "/api/focus/sync", { method: "POST", token, body: { cursor: 0, operations: Array.from({ length: 101 }, (_, index) => taskOperation({ id: `op-${index}` })) } });
    assert.equal(oversized.response.status, 400);
    const health = await request(baseUrl, "/api/health");
    assert.equal(health.body.focus.ok, true);
    assert.equal(JSON.stringify(health.body).includes("focus.sqlite"), false);
  });
});
