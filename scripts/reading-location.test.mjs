import { test } from "node:test";
import assert from "node:assert/strict";
import { createStudyDocument } from "../src/reader/document-model.mjs";
import { createReadingDocument, createSourceAnchor, resolveSourceAnchor, normalizeSourceAnchor, sourceAnchorHref, sourceAnchorFromUrl } from "../src/reader/reading-location.mjs";

const doc = (source, id = "material-a") => createReadingDocument(id, source, createStudyDocument(source).blocks);
test("source positions round trip without putting excerpts or account data in links", async () => {
  const document = await doc("# 标题\n\n私人的学习内容。\n\n$$\na_n\n$$");
  const anchor = createSourceAnchor(document, document.blocks[1].id, 0.35);
  assert.equal(resolveSourceAnchor(document, anchor).status, "exact");
  const href = sourceAnchorHref(anchor);
  assert.equal(href.includes(encodeURIComponent("学习")), false);
  assert.equal(sourceAnchorFromUrl(href).quote, "");
  assert.equal(resolveSourceAnchor(document, sourceAnchorFromUrl(href)).offset, 0.35);
  assert.equal(resolveSourceAnchor(await doc("# 标题\n\n新增。\n\n私人的学习内容。"), anchor).status, "relocated");
  assert.equal(resolveSourceAnchor(await doc("私人的学习内容。", "other"), anchor).status, "invalid");
});
test("edited formulas, deletions and duplicate blocks never silently resolve to a different meaning", async () => {
  const original = await doc("$$\na_n\n$$");
  const anchor = createSourceAnchor(original, original.blocks[0].id);
  assert.equal(resolveSourceAnchor(await doc("$$\nan\n$$"), anchor).status, "missing");
  const duplicates = await doc("相同内容。\n\n相同内容。");
  const duplicate = createSourceAnchor(duplicates, duplicates.blocks[1].id);
  assert.equal(resolveSourceAnchor(duplicates, duplicate).blockId, duplicates.blocks[1].id);
  assert.equal(resolveSourceAnchor(await doc("新增。\n\n相同内容。"), duplicate).status, "ambiguous");
  const single = await doc("相同内容。");
  assert.equal(resolveSourceAnchor(duplicates, createSourceAnchor(single, single.blocks[0].id)).status, "ambiguous");
});
test("revision is deterministic and malformed locations are rejected", async () => {
  const a = await doc("标题\r\n\r\n正文");
  assert.equal(a.revision, (await doc("标题\n\n正文")).revision);
  const anchor = createSourceAnchor(a, a.blocks[0].id);
  assert.equal(normalizeSourceAnchor({ ...anchor, fingerprint: "bad" }), null);
  assert.equal(normalizeSourceAnchor({ ...anchor, offset: Infinity }), null);
  assert.equal(normalizeSourceAnchor({ ...anchor, occurrences: 0 }), null);
  assert.equal(sourceAnchorFromUrl("http://["), null);
  assert.equal(sourceAnchorFromUrl("material-reader.html?id=a&block=b"), null);
  assert.equal(createSourceAnchor(a, "absent"), null);
});

test("changing list semantics does not silently relocate the old passage", async () => {
  const ordered = await doc("1. 必要条件\n2. 充分条件");
  const unordered = await doc("- 必要条件\n- 充分条件");
  assert.equal(resolveSourceAnchor(unordered, createSourceAnchor(ordered, ordered.blocks[0].id)).status, "missing");
});

test("selected words survive normalization without entering shared source links", async () => {
  const document = await doc("必要条件与充分条件。");
  const selection = { start: 5, end: 9, text: "充分条件", prefix: "必要条件与", suffix: "。" };
  const anchor = { ...createSourceAnchor(document, document.blocks[0].id), selection };
  assert.deepEqual(normalizeSourceAnchor(anchor).selection, selection);
  assert.equal(resolveSourceAnchor(document, anchor).status, "exact");
  const href = sourceAnchorHref(anchor);
  assert.equal(decodeURIComponent(href).includes("充分条件"), false);
  assert.equal(sourceAnchorFromUrl(href).selection, undefined);
  for (const invalid of [null, {}, { ...selection, start: -1 }, { ...selection, end: 10 }, { ...selection, text: " " }, { ...selection, prefix: "x".repeat(65) }]) {
    assert.equal(normalizeSourceAnchor({ ...anchor, selection: invalid }), null);
  }
});
