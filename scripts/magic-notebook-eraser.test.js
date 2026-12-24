const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const spatialUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "spatial-index.mjs")).href;
const controllerUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "eraser-controller.mjs")).href;
const load = (url) => import(`${url}?test=${Date.now()}-${Math.random()}`);

function stroke(id, y, type = "ink") {
  return {
    id,
    pageId: "page-1",
    type,
    style: { width: type === "highlighter" ? 16 : 2, color: "#222222" },
    bounds: { x: 0, y: y - 8, width: 100, height: 16 },
    content: { points: [{ x: 0, y, pressure: 0.5, time: 0 }, { x: 100, y, pressure: 0.5, time: 100 }] },
  };
}

test("spatial index queries only nearby strokes and updates moved or removed entries", async () => {
  const { createSpatialIndex } = await load(spatialUrl);
  const index = createSpatialIndex({ cellSize: 64 });
  const near = stroke("near", 10);
  const far = { ...stroke("far", 510), bounds: { x: 500, y: 500, width: 40, height: 20 } };
  index.rebuild([near, far]);

  assert.deepEqual(index.query({ x: 0, y: 0, width: 120, height: 40 }).map((item) => item.id), ["near"]);
  index.upsert({ ...near, bounds: { x: 400, y: 400, width: 100, height: 16 } });
  assert.deepEqual(index.query({ x: 0, y: 0, width: 120, height: 40 }), []);
  assert.deepEqual(index.query({ x: 390, y: 390, width: 130, height: 40 }).map((item) => item.id), ["near"]);
  index.remove("near");
  assert.deepEqual(index.query({ x: 390, y: 390, width: 130, height: 40 }), []);
  assert.equal(index.snapshot().objectCount, 1);
});

test("eraser reports whole-stroke candidates during movement and commits one grouped operation list", async () => {
  const { createSpatialIndex } = await load(spatialUrl);
  const { createEraserController } = await load(controllerUrl);
  const index = createSpatialIndex({ cellSize: 64 });
  index.rebuild([stroke("pen", 10), stroke("highlight", 50, "highlighter"), stroke("far", 500)]);
  const metrics = [];
  const controller = createEraserController({
    index,
    monitor: { start: (name) => ({ end: () => metrics.push(name) }) },
  });

  controller.begin({ pageId: "page-1", point: { x: 50, y: 0 }, radius: 5, mode: "stroke" });
  const preview = controller.append([{ x: 50, y: 12 }, { x: 52, y: 14 }]);
  assert.deepEqual(preview.candidateIds, ["pen"]);
  const result = controller.commit();
  assert.deepEqual(result.operations, [{ type: "object.delete", pageId: "page-1", objectId: "pen" }]);
  assert.deepEqual(metrics, ["eraserFeedback"]);
});

test("highlighter-only and partial erasing preserve immutable grouped results", async () => {
  const { createSpatialIndex } = await load(spatialUrl);
  const { createEraserController } = await load(controllerUrl);
  const pen = stroke("pen", 20);
  const highlight = stroke("highlight", 20, "highlighter");
  const index = createSpatialIndex({ cellSize: 64 });
  index.rebuild([pen, highlight]);
  const controller = createEraserController({ index, idFactory: (sourceId, part) => `${sourceId}-part-${part}` });

  controller.begin({ pageId: "page-1", point: { x: 50, y: 10 }, radius: 4, mode: "stroke", highlighterOnly: true });
  assert.deepEqual(controller.append([{ x: 50, y: 30 }]).candidateIds, ["highlight"]);
  assert.deepEqual(controller.commit().removedIds, ["highlight"]);

  const before = JSON.stringify(pen);
  controller.begin({ pageId: "page-1", point: { x: 50, y: 10 }, radius: 4, mode: "partial" });
  controller.append([{ x: 50, y: 30 }]);
  const partial = controller.commit();
  assert.equal(JSON.stringify(pen), before);
  assert.equal(partial.operations.filter((operation) => operation.type === "object.delete").length, 2);
  assert.ok(partial.operations.filter((operation) => operation.type === "object.put").length >= 2);
});

test("pointer cancellation discards preview without creating operations", async () => {
  const { createSpatialIndex } = await load(spatialUrl);
  const { createEraserController } = await load(controllerUrl);
  const index = createSpatialIndex();
  index.rebuild([stroke("pen", 10)]);
  const controller = createEraserController({ index });
  controller.begin({ pageId: "page-1", point: { x: 50, y: 0 }, radius: 5 });
  controller.append([{ x: 50, y: 20 }]);
  assert.equal(controller.cancel(), true);
  assert.equal(controller.snapshot(), null);
  assert.throws(() => controller.commit(), /no active eraser/i);
});
