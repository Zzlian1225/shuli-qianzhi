import { test } from "node:test";
import assert from "node:assert/strict";
import { createReadingHistory, readingOwnerKey } from "../src/reader/reading-history.mjs";

const anchor = (id) => ({ schemaVersion: 1, materialId: id, revision: "a".repeat(64), blockId: "block", fingerprint: "b".repeat(64), occurrences: 1, offset: 0, quote: "原文" });
const memory = () => { const rows = new Map(); return { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) }; };
test("reading history isolates accounts and material IDs, including simultaneous writers", () => {
  const storage = memory();
  const a = createReadingHistory({ storage, ownerKey: "id:a" });
  const b = createReadingHistory({ storage, ownerKey: "id:b" });
  const anotherTab = createReadingHistory({ storage, ownerKey: "id:a" });
  assert.equal(a.save({ anchor: anchor("one"), title: "一" }).saved, true);
  assert.equal(b.get("one"), null);
  anotherTab.save({ anchor: anchor("two"), title: "二" });
  a.save({ anchor: anchor("three"), title: "三" });
  assert.equal(a.list().length, 3);
  assert.equal(a.get("two").title, "二");
  a.remove("one");
  assert.equal(anotherTab.get("one"), null);
  assert.equal(readingOwnerKey({ id: " a ", token: "secret" }), "id:a");
  assert.equal(readingOwnerKey({ email: " A@EXAMPLE.TEST " }), "email:a@example.test");
  assert.equal(readingOwnerKey({ token: "secret" }), "");
});
test("unavailable storage, corrupt data and absent identity do not interrupt reading", () => {
  const broken = { getItem() { throw Error("denied"); }, setItem() { throw Error("quota"); } };
  const history = createReadingHistory({ storage: broken, ownerKey: "id:a" });
  assert.deepEqual(history.list(), []);
  assert.equal(history.save({ anchor: anchor("one") }).saved, false);
  assert.equal(createReadingHistory({ storage: memory(), ownerKey: "" }).save({ anchor: anchor("one") }).saved, false);
  const corrupt = { getItem: () => '{"not":"rows"}', setItem() {} };
  assert.deepEqual(createReadingHistory({ storage: corrupt, ownerKey: "id:a" }).list(), []);
});
test("history bounds retained records and rejects invalid positions", () => {
  let time = 0;
  const history = createReadingHistory({ storage: memory(), ownerKey: "id:a", limit: 2, clock: () => new Date(++time * 1000) });
  for (const id of ["one", "two", "three"]) history.save({ anchor: anchor(id) });
  assert.deepEqual(history.list().map(row => row.anchor.materialId), ["three", "two"]);
  assert.equal(history.save({ anchor: { ...anchor("four"), offset: NaN } }).saved, false);
});
