import test from "node:test";
import assert from "node:assert/strict";
import { buildReadingPages, readingPageForOffset } from "../src/reader/pagination.mjs";

test("pages preserve source positions and carry headings with the following passage", () => {
  const pages = buildReadingPages([
    { start: 20, end: 260, blockId: "one" },
    { start: 275, end: 315, blockId: "heading", keepWithNext: true },
    { start: 325, end: 460, blockId: "two" },
    { start: 475, end: 620, blockId: "three" },
  ], 400);
  assert.deepEqual(pages.map(page => [page.start, page.end]), [[0, 260], [275, 620]]);
  assert.equal(readingPageForOffset(pages, 330), 1);
  assert.equal(readingPageForOffset(pages, 100000), 1);
});
test("an oversized formula stays together on a scrollable page without losing its tail", () => {
  const pages = buildReadingPages([
    { start: 0, end: 140, blockId: "intro" },
    { start: 160, end: 1060, blockId: "formula" },
    { start: 1080, end: 1200, blockId: "after" },
  ], 400);
  assert.equal(pages.length, 3);
  assert.equal(pages[1].overflow, true);
  assert.equal(pages[1].end, 1060);
  assert.equal(readingPageForOffset(pages, 1000), 1);
});
test("line units allow long paragraphs to span pages without cutting through a line", () => {
  const units = Array.from({ length: 50 }, (_, index) => ({ start: index * 25, end: index * 25 + 22, blockId: "paragraph" }));
  const pages = buildReadingPages(units, 400);
  assert.equal(pages.length, 4);
  assert.equal(pages[0].end, 397);
  assert.equal(pages.at(-1).end, 1247);
  assert.equal(pages.every(page => !page.overflow), true);
  assert.equal(readingPageForOffset(pages, 420), 1);
});
