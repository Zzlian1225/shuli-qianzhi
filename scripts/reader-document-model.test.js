import assert from "node:assert/strict";
import test from "node:test";
import { createStudyDocument, intersectSemanticBlocks } from "../src/reader/document-model.mjs";

test("study documents expose stable semantic blocks for reading and cutting", () => {
  const markdown = `# 点集基础\n\n导言段落。\n\n> [!definition] 闭集\n> 包含全部聚点的集合。\n\n| 条件 | 结论 |\n| --- | --- |\n| $E'\\subset E$ | 闭集 |\n\n$$\nm(E)=0\n$$`;
  const first = createStudyDocument(markdown);
  const second = createStudyDocument(`临时说明。\n\n${markdown}`);
  assert.match(first.html, /data-source-block-type="heading"/);
  assert.match(first.html, /data-callout-type="definition"/);
  assert.match(first.html, /data-source-block-type="table"/);
  assert.match(first.html, /data-source-block-type="math"/);
  assert.equal(first.blocks.find((block) => block.type === "heading").id, second.blocks.find((block) => block.type === "heading").id);
  assert.equal(new Set(first.blocks.map((block) => block.id)).size, first.blocks.length);
  assert.deepEqual(first.toc.map((item) => item.title), ["点集基础"]);
});

test("document links and images render safely with bounded media metadata", () => {
  const document = createStudyDocument(`查看 [原文](material-reader.html?id=source)。\n\n![示意图](/assets/obsidian/diagram.png "width:320")\n\n[危险](javascript:alert(1))`);
  assert.match(document.html, /href="material-reader\.html\?id=source"/);
  assert.match(document.html, /src="\/assets\/obsidian\/diagram\.png"/);
  assert.match(document.html, /data-suggested-width="320"/);
  assert.doesNotMatch(document.html, /href="javascript:/);
});

test("semantic intersection returns every block touched by a cutter region", () => {
  const ids = intersectSemanticBlocks([
    { id: "heading-a", bounds: { x: 20, y: 20, width: 500, height: 60 } },
    { id: "paragraph-b", bounds: { x: 20, y: 90, width: 500, height: 120 } },
    { id: "table-c", bounds: { x: 20, y: 230, width: 500, height: 180 } },
  ], { x: 100, y: 70, width: 200, height: 190 });
  assert.deepEqual(ids, ["heading-a", "paragraph-b", "table-c"]);
});

test("empty or malformed documents produce an explicit readable fallback", () => {
  const document = createStudyDocument("\n\n");
  assert.equal(document.blocks.length, 1);
  assert.equal(document.blocks[0].type, "empty");
  assert.match(document.html, /资料正文暂时为空/);
});
