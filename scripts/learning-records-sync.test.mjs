import { test } from "node:test";
import assert from "node:assert/strict";
import { createLearningRecords } from "../src/reader/learning-records.mjs";

const anchor = { schemaVersion: 1, materialId: "calculus", revision: "a".repeat(64), blockId: "b".repeat(64), fingerprint: "c".repeat(64), occurrences: 1, offset: 0.2, quote: "定义" };
const session = { id: "alice", token: "token" };
const memory = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }; };
const response = (status, body) => ({ status, ok: status >= 200 && status < 300, async json() { return body; } });

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function fixture(fetchImpl, options = {}) {
  let i = 0;
  return createLearningRecords({ useApi: true, storage: memory(), getSession: () => session, idFactory: () => `local-${++i}`, fetch: fetchImpl, ...options });
}
const serverRecord = (url, options, version = 1) => ({ ...JSON.parse(options.body), id: url.split("/").at(-1), version, updatedAt: "2026-09-08T00:00:00.000Z" });

test("choosing another tab's pending version still uploads that version", async () => {
  let remote;
  const repo = fixture(async (url, options) => {
    if (!options.method) return response(200, { records: [] });
    remote = serverRecord(url, options); return response(200, { record: remote });
  });
  const a = repo.save({ materialId: "calculus", anchor, body: "A" }).record;
  repo.save({ ...a, body: "B" });
  repo.save({ ...a, expectedMutationId: a.mutationId, body: "C" });
  assert.equal(repo.get(a.id).conflict.body, "B");
  repo.resolveConflict(a.id, "remote");
  await repo.sync("calculus");
  assert.equal(remote.body, "B");
  assert.equal(repo.status().state, "synced");
});

test("an edit or deletion made during upload survives its earlier acknowledgement", async () => {
  for (const remove of [false, true]) {
    const gate = deferred(); const started = deferred(); const writes = [];
    const repo = fixture(async (url, options) => {
      if (!options.method) return response(200, { records: [] });
      writes.push(JSON.parse(options.body));
      if (writes.length === 1) { started.resolve(); await gate.promise; }
      return response(200, { record: serverRecord(url, options, writes.length) });
    });
    const original = repo.save({ materialId: "calculus", anchor, body: "初稿" }).record;
    const syncing = repo.sync("calculus"); await started.promise;
    if (remove) repo.remove(original.id); else repo.save({ ...original, body: "继续编辑" });
    gate.resolve(); await syncing;
    assert.equal(repo.get(original.id).deleted, remove);
    assert.equal(repo.get(original.id).body, remove ? "" : "继续编辑");
    assert.equal(repo.get(original.id).pending, false);
    assert.equal(writes[1].baseVersion, 1);
  }
});

test("an earlier acknowledgement preserves a conflict created during that upload", async () => {
  const started = deferred(); const gate = deferred(); let writes = 0;
  const repo = fixture(async (url, options) => {
    if (!options.method) return response(200, { records: [] });
    writes++; started.resolve(); await gate.promise;
    return response(200, { record: serverRecord(url, options) });
  });
  const a = repo.save({ materialId: "calculus", anchor, body: "A" }).record;
  const pending = repo.sync("calculus"); await started.promise;
  repo.save({ ...a, body: "B" });
  repo.save({ ...a, expectedMutationId: a.mutationId, body: "C" });
  gate.resolve(); await pending;
  assert.equal(writes, 1);
  assert.equal(repo.get(a.id).body, "C");
  assert.equal(repo.get(a.id).conflict.body, "B");
  assert.equal(repo.get(a.id).conflict.serverVersion, 1);
  assert.equal(repo.status().state, "conflict");
});

test("choosing a version before an earlier upload finishes does not ask for the same choice again", async () => {
  for (const choice of ["local", "remote"]) {
    const started = deferred(); const gate = deferred(); const writes = [];
    const repo = fixture(async (url, options) => {
      if (!options.method) return response(200, { records: [] });
      writes.push(JSON.parse(options.body).body);
      if (writes.length === 1) { started.resolve(); await gate.promise; }
      return response(200, { record: serverRecord(url, options, writes.length) });
    });
    const a = repo.save({ materialId: "calculus", anchor, body: "A" }).record;
    const pending = repo.sync("calculus"); await started.promise;
    repo.save({ ...a, body: "B" });
    repo.save({ ...a, expectedMutationId: a.mutationId, body: "C" });
    repo.resolveConflict(a.id, choice);
    gate.resolve(); await pending;
    assert.deepEqual(writes, ["A", choice === "local" ? "C" : "B"]);
    assert.equal(repo.status().state, "synced");
  }
});

test("failed uploads retain the pending record and never report synced", async () => {
  for (const status of [403, 404, 413, 429, 500]) {
    const repo = fixture(async (url, options) => options.method ? response(status, {}) : response(200, { records: [] }));
    const record = repo.save({ materialId: "calculus", anchor, body: "保留" }).record;
    assert.equal((await repo.sync("calculus")).saved, false);
    assert.equal(repo.get(record.id).pending, true);
    assert.notEqual(repo.status().state, "synced");
  }
});

test("concurrent sync calls share an upload and disposed clients ignore responses", async () => {
  const gate = deferred(); let calls = 0;
  const storage = memory();
  const repo = fixture(async () => { calls++; await gate.promise; return response(200, { records: [] }); }, { storage });
  repo.save({ materialId: "calculus", anchor, body: "保留" });
  const a = repo.sync("calculus"); const b = repo.sync("calculus");
  await Promise.resolve(); repo.dispose(); gate.resolve(); await Promise.all([a,b]);
  assert.equal(calls, 1);
  assert.deepEqual(repo.list("calculus"), []);
});

test("malformed server records cannot replace local content", async () => {
  const repo = fixture(async () => response(200, { records: [{ id: "bad", materialId: "calculus", body: "remote" }] }));
  assert.equal((await repo.sync("calculus")).saved, false);
  assert.equal(repo.get("bad"), null);
});

test("a lost response followed by another edit can safely retry after reload", async () => {
  const storage = memory(); let remote = null; let loseResponse = true; let repo;
  const fetchImpl = async (url, options) => {
    if (!options.method) return response(200, { records: remote ? [remote] : [] });
    remote = serverRecord(url, options, (remote?.version || 0) + 1);
    if (loseResponse) { loseResponse = false; throw new Error("connection lost"); }
    return response(200, { record: remote });
  };
  repo = fixture(fetchImpl, { storage });
  const first = repo.save({ materialId: "calculus", anchor, body: "初稿" }).record;
  await repo.sync("calculus");
  repo.save({ ...first, body: "最新内容" }); repo.dispose();
  repo = fixture(fetchImpl, { storage });
  await repo.sync("calculus");
  assert.equal(repo.get(first.id).conflict, null);
  assert.equal(repo.get(first.id).body, "最新内容");
  assert.equal(remote.body, "最新内容");
  assert.equal(repo.status().state, "synced");
});

test("sync acknowledges local records and uses the server version for later updates", async () => {
  const calls = [];
  let remote = [];
  const repo = createLearningRecords({ useApi: true, storage: memory(), ownerKey: "id:alice", getSession: () => session, idFactory: (() => { let i = 0; return () => `id-${++i}`; })(), fetch: async (url, options = {}) => {
    calls.push({ url, options });
    if (options.method === "PUT") {
      const body = JSON.parse(options.body);
      const record = { id: body.id || url.split("/").at(-1), kind: body.kind, materialId: body.materialId, anchor: body.anchor, body: body.body, title: body.title, version: 1, updatedAt: "2026-09-08T00:00:00.000Z", deleted: body.deleted, mutationId: body.mutationId };
      remote = [record];
      return response(200, { record });
    }
    return response(200, { records: remote });
  } });
  const local = repo.save({ kind: "annotation", materialId: "calculus", anchor, body: "本地批注" }).record;
  await repo.sync("calculus");
  assert.equal(repo.get(local.id).pending, false);
  assert.equal(repo.get(local.id).version, 1);
  assert.equal(calls.filter(call => call.options.method === "PUT").length, 1);
  assert.equal(JSON.parse(calls.at(-1).options.body).baseVersion, 0);
});

test("remote divergence becomes an explicit conflict and local resolution rebases", async () => {
  const storage = memory();
  let phase = 0;
  const repo = createLearningRecords({ useApi: true, storage, ownerKey: "id:alice", getSession: () => session, idFactory: (() => { let i = 0; return () => `id-${++i}`; })(), fetch: async (url, options = {}) => {
    if (!options.method) return response(200, { records: phase ? [{ id: "id-1", kind: "annotation", materialId: "calculus", anchor, body: "远端版本", title: "", version: 2, updatedAt: "2026-09-08T00:00:00.000Z", deleted: false, mutationId: "remote" }] : [] });
    const body = JSON.parse(options.body);
    return response(200, { record: { id: "id-1", kind: "annotation", materialId: "calculus", anchor, body: body.body, title: body.title, version: 3, updatedAt: "2026-09-08T00:00:00.000Z", deleted: false, mutationId: body.mutationId } });
  } });
  repo.save({ id: "id-1", kind: "annotation", materialId: "calculus", anchor, body: "初稿" });
  phase = 1;
  await repo.sync("calculus");
  assert.equal(repo.status().state, "conflict");
  assert.equal(repo.get("id-1").conflict.body, "远端版本");
  assert.equal(repo.resolveConflict("id-1", "local").saved, true);
  assert.equal(repo.get("id-1").pending, true);
  await repo.sync("calculus");
  assert.equal(repo.status().state, "synced");
  assert.equal(repo.get("id-1").body, "初稿");
  assert.equal(repo.get("id-1").version, 3);
});
