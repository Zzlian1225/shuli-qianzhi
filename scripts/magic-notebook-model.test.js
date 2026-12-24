const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const moduleUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "model.mjs")).href;
const load = () => import(`${moduleUrl}?test=${Date.now()}-${Math.random()}`);

test("A4, A5, and Letter pages keep immutable fixed page-unit dimensions", async () => {
  const { PAGE_SIZES, createPage } = await load();
  assert.deepEqual(PAGE_SIZES.A4, { width: 595.28, height: 841.89 });
  assert.deepEqual(PAGE_SIZES.A5, { width: 419.53, height: 595.28 });
  assert.deepEqual(PAGE_SIZES.Letter, { width: 612, height: 792 });

  const page = createPage({ id: "page-a4", size: "A4", template: { kind: "ruled" } });
  assert.deepEqual(page.size, PAGE_SIZES.A4);
  assert.equal(page.template.kind, "ruled");
  assert.equal(Object.isFrozen(page), true);
  assert.equal(Reflect.set(page.size, "width", 1), false);
  assert.equal(page.size.width, PAGE_SIZES.A4.width);
});

test("a notebook owns ordered fixed pages and rejects partial or duplicate reorder lists", async () => {
  const { createNotebook, createPage, appendPage, reorderPages } = await load();
  const first = createPage({ id: "page-1", size: "A4" });
  const second = createPage({ id: "page-2", size: "A4" });
  const third = createPage({ id: "page-3", size: "A4" });
  let notebook = createNotebook({ id: "notebook-1", title: "实变函数魔法笔记", pages: [first] });
  notebook = appendPage(appendPage(notebook, second), third);
  notebook = reorderPages(notebook, ["page-3", "page-1", "page-2"]);

  assert.deepEqual(notebook.pages.map((page) => page.id), ["page-3", "page-1", "page-2"]);
  assert.deepEqual(notebook.pages.map((page) => page.order), [0, 1, 2]);
  assert.throws(() => reorderPages(notebook, ["page-1"]), /every page exactly once/);
  assert.throws(() => reorderPages(notebook, ["page-1", "page-1", "page-2"]), /every page exactly once/);
});

test("transaction history applies a grouped page change atomically and restores undo and redo", async () => {
  const { createNotebook, createPage, createNotebookHistory } = await load();
  const notebook = createNotebook({
    id: "notebook-history",
    title: "多页草稿",
    pages: [createPage({ id: "page-1", size: "A5" })],
  });
  const history = createNotebookHistory({ notebook, limit: 10 });
  const changed = history.apply({
    id: "answer-group-1",
    operations: [
      { type: "page.add", page: createPage({ id: "page-2", size: "A5" }) },
      { type: "page.add", page: createPage({ id: "page-3", size: "A5" }) },
    ],
  });

  assert.deepEqual(changed.pages.map((page) => page.id), ["page-1", "page-2", "page-3"]);
  assert.deepEqual(history.undo().pages.map((page) => page.id), ["page-1"]);
  assert.deepEqual(history.redo().pages.map((page) => page.id), ["page-1", "page-2", "page-3"]);
  history.undo();
  history.apply({ id: "replacement", operations: [{ type: "notebook.patch", patch: { title: "新分支" } }] });
  assert.equal(history.canRedo(), false);
  assert.equal(history.snapshot().title, "新分支");
});

test("page patch changes format and template without moving objects or cloning untouched pages", async () => {
  const { applyNotebookTransaction, createNotebook, createPage } = await load();
  const object = { id: "proof", pageId: "page-1", type: "text", bounds: { x: 40, y: 60, width: 180, height: 80 }, content: { text: "Proof" } };
  const notebook = createNotebook({
    id: "notebook-format",
    pages: [createPage({ id: "page-1", size: "A4", objects: [object] }), createPage({ id: "page-2", size: "Letter" })],
  });
  const changed = applyNotebookTransaction(notebook, {
    id: "tx-format",
    operations: [{ type: "page.patch", pageId: "page-1", patch: { size: "A5", orientation: "landscape", template: { kind: "grid" } } }],
  }).notebook;

  assert.equal(changed.pages[0].sizeName, "A5");
  assert.equal(changed.pages[0].orientation, "landscape");
  assert.equal(changed.pages[0].template.kind, "grid");
  assert.deepEqual(changed.pages[0].objects[0].bounds, object.bounds);
  assert.equal(changed.pages[1], notebook.pages[1]);
});

test("page duplicate is inserted beside its source and last-page deletion stays protected", async () => {
  const { applyNotebookTransaction, createNotebook, createPage } = await load();
  const notebook = createNotebook({
    id: "notebook-duplicate",
    pages: [createPage({ id: "page-1", size: "A4", objects: [{ id: "ink-1", pageId: "page-1", type: "ink", bounds: { x: 0, y: 0, width: 10, height: 10 }, content: { points: [] } }] })],
  });
  const duplicated = applyNotebookTransaction(notebook, {
    id: "tx-duplicate",
    operations: [{ type: "page.duplicate", pageId: "page-1", newPageId: "page-copy" }],
  }).notebook;
  assert.deepEqual(duplicated.pages.map((page) => page.id), ["page-1", "page-copy"]);
  assert.equal(duplicated.pages[1].objects[0].pageId, "page-copy");
  assert.throws(() => applyNotebookTransaction(notebook, { id: "tx-delete-last", operations: [{ type: "page.remove", pageId: "page-1" }] }), /retain at least one page/);
});

test("object layer reorder preserves every object and changes only page order", async () => {
  const { applyNotebookTransaction, createNotebook, createPage } = await load();
  const objects = ["a", "b", "c"].map((id) => ({ id, pageId: "page-1", type: "text", bounds: { x: 0, y: 0, width: 10, height: 10 }, content: { text: id } }));
  const notebook = createNotebook({ id: "notebook-layers", pages: [createPage({ id: "page-1", objects })] });
  const changed = applyNotebookTransaction(notebook, { id: "tx-layers", operations: [{ type: "objects.reorder", pageId: "page-1", objectIds: ["c", "a", "b"] }] }).notebook;
  assert.deepEqual(changed.pages[0].objects.map((object) => object.id), ["c", "a", "b"]);
  assert.throws(() => applyNotebookTransaction(notebook, { id: "tx-bad-layers", operations: [{ type: "objects.reorder", pageId: "page-1", objectIds: ["a"] }] }), /every object exactly once/);
});
