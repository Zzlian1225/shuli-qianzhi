import { test } from "node:test";
import assert from "node:assert/strict";
import { createLearningRecords } from "../src/reader/learning-records.mjs";

const sourceAnchor = (materialId = "calculus", offset = 0.25) => ({ schemaVersion: 1, materialId, revision: "a".repeat(64), blockId: "b".repeat(64), fingerprint: "c".repeat(64), occurrences: 1, offset, quote: "原文段落" });
const note = (overrides = {}) => ({ kind: "annotation", materialId: "calculus", anchor: sourceAnchor(), title: "推导", body: "私人批注", ...overrides });
function memory() {
  const values = new Map();
  return { values, blocked: false, getItem(key) { return values.get(key) ?? null; }, setItem(key, value) { if (this.blocked) throw new Error("quota"); values.set(key, value); } };
}
function device(options = {}) {
  let session = { id: "alice", email: "alice@example.test", token: "token-alice" };
  let sequence = 0;
  const storage = options.storage || memory();
  const repo = createLearningRecords({ storage, ownerKey: "id:alice", getSession: () => session, clock: () => new Date("2026-09-08T10:00:00.000Z"), idFactory: () => `${options.name || "device"}-${++sequence}`, ...options });
  return { repo, storage, setSession(value) { session = value; } };
}
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test("private records and drafts survive reopening while accounts and legacy clips stay separate", () => {
  const storage = memory();
  storage.setItem("shuliLearningClips", JSON.stringify([{ body: "unscoped legacy content" }]));
  const a = device({ storage });
  const created = a.repo.save(note());
  assert.equal(created.saved, true);
  assert.equal(created.record.version, 0);
  assert.equal(created.record.pending, true);
  assert.equal(a.repo.saveDraft("calculus", { anchor: sourceAnchor(), body: "未提交草稿", editId: created.record.id }).saved, true);
  const reopened = device({ storage }).repo;
  assert.equal(reopened.list("calculus")[0].body, "私人批注");
  assert.deepEqual(reopened.getDraft("calculus"), { anchor: sourceAnchor(), body: "未提交草稿", editId: created.record.id });
  assert.equal(reopened.status().state, "local");
  const b = createLearningRecords({ storage, ownerKey: "id:bob", getSession: () => ({ id: "bob" }) });
  assert.deepEqual(b.list("calculus"), []);
  assert.equal(b.getDraft("calculus"), null);
  a.setSession({ id: "bob", token: "token-bob" });
  assert.deepEqual(a.repo.list("calculus"), []);
  assert.equal(a.repo.get(created.record.id), null);
  assert.equal(a.repo.getDraft("calculus"), null);
  assert.equal(a.repo.save(note()).saved, false);
  assert.equal(a.repo.remove(created.record.id).saved, false);
  assert.equal(a.repo.clearDraft("calculus").saved, false);
  assert.equal(reopened.list("calculus")[0].body, "私人批注");
  assert.equal(JSON.stringify([...storage.values]).includes("token-alice"), false);
});

test("local edits preserve identity, return detached records and deletion retains a private tombstone", () => {
  const { repo, storage } = device();
  const first = repo.save(note()).record;
  const edited = repo.save(note({ id: first.id, body: "修改后" })).record;
  assert.equal(edited.id, first.id);
  assert.notEqual(edited.mutationId, first.mutationId);
  edited.body = "outside mutation";
  assert.equal(repo.get(first.id).body, "修改后");
  assert.equal(repo.save(note({ id: first.id, materialId: "other", anchor: sourceAnchor("other") })).saved, false);
  assert.equal(repo.remove(first.id).saved, true);
  assert.deepEqual(repo.list("calculus"), []);
  assert.equal(repo.get(first.id).deleted, true);
  assert.equal(repo.get(first.id).pending, true);
  assert.equal(repo.get(first.id).body, "");
  assert.equal(repo.get(first.id).title, "");
  assert.equal(JSON.stringify([...storage.values]).includes("修改后"), false);
});

test("missing identity, invalid anchors and oversized text cannot replace existing stored data", () => {
  const { repo, storage } = device();
  repo.save(note());
  const before = JSON.stringify([...storage.values]);
  for (const input of [note({ id: "bad/id" }), note({ id: "x".repeat(129) }), note({ body: "x".repeat(5001) }), note({ title: "x".repeat(301) }), note({ anchor: sourceAnchor("different") }), note({ kind: "public" }), note({ body: {} }), note({ anchor: { ...sourceAnchor(), offset: NaN } })]) {
    assert.equal(repo.save(input).saved, false);
  }
  assert.equal(repo.saveDraft("calculus", { anchor: null, body: "draft" }).saved, false);
  assert.equal(JSON.stringify([...storage.values]), before);
  const anonymous = createLearningRecords({ storage, getSession: () => null });
  assert.equal(anonymous.save(note()).saved, false);
  assert.equal(anonymous.saveDraft("calculus", { anchor: sourceAnchor(), body: "" }).saved, false);
});

test("quota failures and corrupt documents leave previous persisted bytes untouched", () => {
  const { repo, storage } = device();
  const first = repo.save(note()).record;
  repo.saveDraft("calculus", { anchor: sourceAnchor(), body: "kept draft" });
  const before = JSON.stringify([...storage.values]);
  storage.blocked = true;
  assert.equal(repo.save(note({ id: first.id, body: "unsaved" })).saved, false);
  assert.equal(repo.remove(first.id).saved, false);
  assert.equal(repo.clearDraft("calculus").saved, false);
  assert.equal(repo.get(first.id).body, "私人批注");
  assert.equal(repo.getDraft("calculus").body, "kept draft");
  assert.equal(JSON.stringify([...storage.values]), before);
  storage.blocked = false;
  const key = [...storage.values.keys()][0];
  storage.values.set(key, "{broken");
  assert.deepEqual(repo.list("calculus"), []);
  assert.equal(repo.save(note()).saved, false);
  assert.equal(storage.values.get(key), "{broken");
});

test("empty drafts are durable, explicit clearing works and another tab's records survive edits", () => {
  const { repo, storage } = device();
  repo.saveDraft("calculus", { anchor: sourceAnchor(), body: "" });
  assert.equal(device({ storage }).repo.getDraft("calculus").body, "");
  const other = device({ storage, name: "other" }).repo;
  other.save(note({ materialId: "algebra", anchor: sourceAnchor("algebra") }));
  repo.save(note());
  assert.equal(repo.list("algebra").length, 1);
  assert.equal(repo.clearDraft("calculus").saved, true);
  assert.equal(other.getDraft("calculus"), null);
});

test("per-material quota counts tombstones but permits editing existing records", () => {
  const { repo } = device();
  for (let i = 0; i < 500; i++) assert.equal(repo.save(note({ id: `note-${i}` })).saved, true);
  assert.equal(repo.remove("note-0").saved, true);
  assert.equal(repo.save(note({ id: "overflow" })).saved, false);
  assert.equal(repo.save(note({ id: "note-1", body: "still editable" })).saved, true);
  assert.equal(repo.list("calculus").length, 499);
});
