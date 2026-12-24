import assert from "node:assert/strict";
import test from "node:test";

let syncModule = {};
try { syncModule = await import("../src/focus/sync-client.mjs"); } catch (_) {}
const { createFocusSyncClient, FOCUS_SYNC_LABELS } = syncModule;

function operation(id = "op-1") {
  return { id, deviceId: "device-local", entityType: "task", entityId: "task-1", action: "task.upsert", payload: { task: { id: "task-1" } }, occurredAt: 1_000 };
}

function response(body, { ok = true, status = 200 } = {}) {
  return { ok, status, async json() { return body; } };
}

function repositoryFixture({ outbox = [operation()], cursor = 0, activeTimer = null } = {}) {
  let queue = [...outbox];
  const applied = [];
  const dispatched = [];
  const repository = {
    async outboxBatch(limit) { return queue.slice(0, limit); },
    async syncMeta() { return { cursor, serverNow: 0, deviceId: "device-local", migration: null }; },
    async activeTimer() { return activeTimer; },
    async applyRemote(payload) {
      applied.push(payload);
      const acknowledgements = new Set(payload.acknowledgedOperationIds || []);
      queue = queue.filter((item) => !acknowledgements.has(item.id));
      cursor = Math.max(cursor, Number(payload.cursor || 0));
    },
    async dispatch(command) { dispatched.push(command); },
  };
  return { repository, applied, dispatched, queue: () => [...queue] };
}

function eventTarget() {
  const listeners = new Map();
  return {
    visibilityState: "visible",
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    emit(type) { for (const listener of listeners.get(type) || []) listener({ type }); },
    count(type) { return listeners.get(type)?.size || 0; },
  };
}

function clientFixture(options = {}) {
  const fixture = options.fixture || repositoryFixture(options.repository);
  const windowTarget = options.windowTarget || eventTarget();
  const documentTarget = options.documentTarget || eventTarget();
  const calls = [];
  const client = createFocusSyncClient({
    repository: fixture.repository,
    fetchImpl: options.fetchImpl || (async (url, request) => {
      calls.push({ url, request });
      return response({ acknowledgedOperationIds: ["op-1"], changes: [], cursor: 1, hasMore: false, serverNow: 2_000 });
    }),
    session: options.session || (() => ({ token: "token-1" })),
    isOnline: options.isOnline || (() => true),
    windowTarget,
    documentTarget,
    now: options.now || (() => 1_500),
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
    resolveTimerConflict: options.resolveTimerConflict,
  });
  return { ...fixture, client, calls, windowTarget, documentTarget };
}

test("sync labels tell the truth about local, queued, active, and completed states", () => {
  assert.deepEqual(FOCUS_SYNC_LABELS, {
    local: "仅保存在此设备",
    syncing: "正在同步",
    synced: "已同步",
    queued: "已本地保存，等待同步",
    conflict: "需要处理跨设备计时",
  });
});

test("operations remain queued until an authenticated acknowledgement", async () => {
  let release;
  const pendingResponse = new Promise((resolve) => { release = resolve; });
  const fixture = clientFixture({ fetchImpl: async () => pendingResponse });
  const pending = fixture.client.syncNow();
  await Promise.resolve();
  assert.equal(fixture.queue().length, 1);
  assert.equal(fixture.client.snapshot().status, "syncing");
  release(response({ acknowledgedOperationIds: ["op-1"], changes: [], cursor: 1, hasMore: false, serverNow: 2_000 }));
  await pending;
  assert.equal(fixture.queue().length, 0);
  assert.equal(fixture.client.snapshot().status, "synced");
});

test("logged-out and offline clients never send, and retain truthful queued state", async () => {
  let fetches = 0;
  const loggedOut = clientFixture({ session: () => null, fetchImpl: async () => { fetches += 1; } });
  await loggedOut.client.syncNow();
  assert.equal(fetches, 0);
  assert.equal(loggedOut.client.snapshot().status, "local");

  const offline = clientFixture({ isOnline: () => false, fetchImpl: async () => { fetches += 1; } });
  await offline.client.syncNow();
  assert.equal(fetches, 0);
  assert.equal(offline.client.snapshot().status, "queued");
});

test("sync uploads at most 100 operations, preserves partial acknowledgements, and pulls by cursor", async () => {
  const outbox = Array.from({ length: 101 }, (_, index) => operation(`op-${index + 1}`));
  const fixture = repositoryFixture({ outbox, cursor: 7 });
  const requests = [];
  const client = createFocusSyncClient({
    repository: fixture.repository,
    session: () => ({ token: "token-1" }),
    isOnline: () => true,
    now: () => 10_000,
    fetchImpl: async (_, request) => {
      const body = JSON.parse(request.body);
      requests.push(body);
      if (requests.length === 1) return response({ acknowledgedOperationIds: ["op-1"], changes: [], cursor: 8, hasMore: true, serverNow: 9_900 });
      return response({ acknowledgedOperationIds: [], changes: [], cursor: 9, hasMore: false, serverNow: 9_950 });
    },
  });
  await client.syncNow();
  assert.equal(requests[0].operations.length, 100);
  assert.equal(requests[0].cursor, 7);
  assert.deepEqual(requests[1], { cursor: 8, operations: [] });
  assert.equal(fixture.queue().length, 100);
  assert.equal(fixture.queue().some((item) => item.id === "op-1"), false);
});

test("concurrent sync requests share one network flight", async () => {
  let release;
  let fetches = 0;
  const fixture = clientFixture({ fetchImpl: async () => {
    fetches += 1;
    return new Promise((resolve) => { release = resolve; });
  } });
  const first = fixture.client.syncNow();
  const second = fixture.client.syncNow();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(fetches, 1);
  release(response({ acknowledgedOperationIds: ["op-1"], changes: [], cursor: 1, hasMore: false, serverNow: 2_000 }));
  await Promise.all([first, second]);
  assert.equal(fetches, 1);
});

test("online, visible-page, and new-outbox events trigger recovery and stop removes listeners", async () => {
  const fixture = clientFixture();
  fixture.client.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const initial = fixture.calls.length;
  fixture.windowTarget.emit("online");
  fixture.documentTarget.emit("visibilitychange");
  fixture.windowTarget.emit("focus:outbox");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(fixture.calls.length >= initial + 1, true);
  assert.equal(fixture.windowTarget.count("online"), 1);
  fixture.client.stop();
  assert.equal(fixture.windowTarget.count("online"), 0);
  assert.equal(fixture.documentTarget.count("visibilitychange"), 0);
});

test("network failures use bounded exponential retry and do not retry after logout", async () => {
  const timers = [];
  let loggedIn = true;
  const fixture = clientFixture({
    session: () => loggedIn ? { token: "token-1" } : null,
    fetchImpl: async () => { throw new Error("offline"); },
    setTimer(callback, delay) { timers.push({ callback, delay }); return timers.length; },
    clearTimer() {},
  });
  await fixture.client.syncNow();
  assert.equal(timers[0].delay, 1_000);
  await timers[0].callback();
  assert.equal(timers[1].delay, 2_000);
  loggedIn = false;
  await timers[1].callback();
  assert.equal(timers.length, 2);
  assert.equal(fixture.client.snapshot().status, "local");
});

test("server time metadata is exposed and a foreign active timer emits explicit conflict actions", async () => {
  const fixture = repositoryFixture({ activeTimer: { mode: "focusing", startedAt: 1_000, endsAt: 10_000 } });
  const foreignTimer = { mode: "focusing", startedAt: 2_000, endsAt: 11_000 };
  const client = createFocusSyncClient({
    repository: fixture.repository,
    session: () => ({ token: "token-1" }),
    isOnline: () => true,
    now: () => 5_000,
    fetchImpl: async () => response({
      acknowledgedOperationIds: [], cursor: 2, hasMore: false, serverNow: 5_120,
      changes: [{ id: "remote-timer", deviceId: "device-remote", entityType: "timer", entityId: "device-remote", action: "timer.checkpoint", payload: { timer: foreignTimer }, occurredAt: 4_900 }],
    }),
  });
  await client.syncNow();
  const snapshot = client.snapshot();
  assert.equal(snapshot.status, "conflict");
  assert.equal(snapshot.serverOffsetMs, 120);
  assert.deepEqual(snapshot.conflict.actions, ["takeover", "keep-both", "discard-local"]);
  assert.equal(snapshot.conflict.remoteDeviceId, "device-remote");
});

test("takeover and discard delegate timer conflict resolution to the live controller", async () => {
  const localTimer = { mode: "focusing", startedAt: 1_000, endsAt: 10_000 };
  const remoteTimer = { mode: "focusing", startedAt: 2_000, endsAt: 11_000 };
  const resolved = [];
  const fixture = clientFixture({
    repository: { activeTimer: localTimer },
    resolveTimerConflict: async (resolution) => { resolved.push(resolution); },
    fetchImpl: async () => response({
      acknowledgedOperationIds: ["op-1"], cursor: 2, hasMore: false, serverNow: 5_120,
      changes: [{ id: "remote-timer", deviceId: "device-remote", entityType: "timer", entityId: "device-remote", action: "timer.checkpoint", payload: { timer: remoteTimer }, occurredAt: 4_900 }],
    }),
  });

  await fixture.client.syncNow();
  await fixture.client.resolveConflict("takeover");
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].action, "takeover");
  assert.deepEqual(resolved[0].remoteTimer, remoteTimer);

  const second = clientFixture({
    repository: { activeTimer: localTimer },
    resolveTimerConflict: async (resolution) => { resolved.push(resolution); },
    fetchImpl: async () => response({
      acknowledgedOperationIds: ["op-1"], cursor: 3, hasMore: false, serverNow: 5_220,
      changes: [{ id: "remote-timer-2", deviceId: "device-remote", entityType: "timer", entityId: "device-remote", action: "timer.checkpoint", payload: { timer: remoteTimer }, occurredAt: 5_000 }],
    }),
  });
  await second.client.syncNow();
  await second.client.resolveConflict("discard-local");
  assert.equal(resolved.at(-1).action, "discard-local");
});
