const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const moduleUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "model.mjs")).href;
const load = () => import(`${moduleUrl}?test=${Date.now()}-${Math.random()}`);

test("object transactions preserve untouched page and object identities", async () => {
  const { applyNotebookTransaction, createNotebook, createPage } = await load();
  const pages = ["page-1", "page-2", "page-3"].map((pageId, pageIndex) => createPage({
    id: pageId,
    size: "A4",
    objects: [0, 1].map((objectIndex) => ({
      id: `${pageId}-object-${objectIndex}`,
      pageId,
      type: "shape",
      bounds: { x: objectIndex * 20, y: pageIndex * 20, width: 10, height: 10 },
      content: { kind: "rect", parameters: {} },
      style: { opacity: 1 },
    })),
  }));
  const notebook = createNotebook({ id: "structural-sharing", pages });
  const targetPage = notebook.pages[1];
  const retainedObject = targetPage.objects[0];
  const replacement = { ...targetPage.objects[1], bounds: { x: 90, y: 80, width: 30, height: 20 } };

  const changed = applyNotebookTransaction(notebook, {
    id: "put-one-object",
    operations: [{ type: "object.put", pageId: targetPage.id, object: replacement }],
  }).notebook;

  assert.notEqual(changed, notebook);
  assert.equal(changed.pages[0], notebook.pages[0]);
  assert.notEqual(changed.pages[1], notebook.pages[1]);
  assert.equal(changed.pages[2], notebook.pages[2]);
  assert.equal(changed.pages[1].objects[0], retainedObject);
  assert.equal(changed.pages[1].objects[1].bounds.x, 90);
});

test("one object update stays inside the next-stroke readiness budget on a dense notebook", async () => {
  const { applyNotebookTransaction, createNotebook, createPage } = await load();
  const pages = Array.from({ length: 40 }, (_, pageIndex) => createPage({
    id: `dense-page-${pageIndex}`,
    size: "A4",
    objects: Array.from({ length: 200 }, (_, objectIndex) => ({
      id: `dense-${pageIndex}-${objectIndex}`,
      pageId: `dense-page-${pageIndex}`,
      type: "shape",
      bounds: { x: objectIndex % 20, y: Math.floor(objectIndex / 20), width: 8, height: 8 },
      content: { kind: "rect", parameters: {} },
      style: { opacity: 1 },
    })),
  }));
  const notebook = createNotebook({ id: "dense-notebook", pages });
  const durations = Array.from({ length: 5 }, (_, iteration) => {
    const started = performance.now();
    applyNotebookTransaction(notebook, {
      id: `dense-update-${iteration}`,
      operations: [{
        type: "object.put",
        pageId: "dense-page-20",
        object: { ...notebook.pages[20].objects[100], bounds: { x: 100 + iteration, y: 40, width: 8, height: 8 } },
      }],
    });
    return performance.now() - started;
  });
  assert.ok(Math.max(...durations) < 20, `dense object update exceeded 20ms: ${durations.join(", ")}`);
});
