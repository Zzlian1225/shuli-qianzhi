import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/tools/selection-controller.mjs").catch(() => ({}));
const { createSelectionController } = module;

function fixturePage() {
  return {
    id: "page-1",
    objects: [
      { id: "ink-1", pageId: "page-1", type: "ink", bounds: { x: 10, y: 10, width: 60, height: 20 }, content: { points: [{ x: 10, y: 20 }, { x: 70, y: 20 }] } },
      { id: "shape-1", pageId: "page-1", type: "shape", bounds: { x: 90, y: 90, width: 40, height: 20 }, transform: {}, content: { kind: "rect" } },
      { id: "locked-1", pageId: "page-1", type: "shape", locked: true, bounds: { x: 30, y: 80, width: 20, height: 20 }, content: { kind: "rect" } },
      { id: "outside-1", pageId: "page-1", type: "text", bounds: { x: 220, y: 220, width: 40, height: 20 }, content: { text: "outside" } },
    ],
  };
}

function fakeEngine() {
  const previews = [];
  const selections = [];
  const resets = [];
  return {
    previews,
    selections,
    resets,
    previewLasso(pageId, polygon) { previews.push({ pageId, polygon }); },
    setSelection(ids) { selections.push([...ids]); },
    resetSelectionTransforms(ids) { resets.push([...ids]); },
  };
}

test("lasso previews, closes and selects intersecting unlocked objects", () => {
  assert.equal(typeof createSelectionController, "function", "selection controller must be implemented");
  const engine = fakeEngine();
  const dispatched = [];
  const controller = createSelectionController({ engine, getPage: fixturePage, dispatch: (operations) => dispatched.push(operations) });
  assert.equal(controller.beginLasso({ x: 5, y: 5 }, { pointerType: "pen", pageId: "page-1" }).status, "started");
  controller.appendLasso({ x: 140, y: 5 });
  controller.appendLasso({ x: 140, y: 140 });
  controller.appendLasso({ x: 5, y: 140 });
  const result = controller.finishLasso();

  assert.deepEqual(result.selectedIds, ["ink-1", "shape-1"]);
  assert.deepEqual(result.polygon.at(-1), result.polygon[0]);
  assert.deepEqual(engine.selections.at(-1), ["ink-1", "shape-1"]);
  assert.equal(engine.previews.at(-1).polygon, null);
  assert.deepEqual(dispatched, []);
});

test("touch cannot start lasso and cancellation clears the interaction preview", () => {
  const engine = fakeEngine();
  const controller = createSelectionController({ engine, getPage: fixturePage, dispatch: () => {} });
  assert.equal(controller.beginLasso({ x: 5, y: 5 }, { pointerType: "touch", pageId: "page-1" }).status, "ignored");
  assert.equal(controller.snapshot().phase, "idle");
  controller.beginLasso({ x: 5, y: 5 }, { pointerType: "mouse", pageId: "page-1" });
  controller.appendLasso({ x: 50, y: 5 });
  assert.equal(controller.cancelLasso().status, "cancelled");
  assert.equal(engine.previews.at(-1).polygon, null);
  assert.equal(controller.snapshot().phase, "idle");
});

test("transform commits normalized bounds once and resets Konva node scale", () => {
  const engine = fakeEngine();
  const dispatched = [];
  const controller = createSelectionController({ engine, getPage: fixturePage, dispatch: (operations) => dispatched.push(operations) });
  controller.setSelection(["shape-1"]);
  const result = controller.commitTransform([{ objectId: "shape-1", x: 25, y: 30, scaleX: 2, scaleY: 0.5, rotation: 15 }]);

  assert.deepEqual(result.selectedIds, ["shape-1"]);
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].length, 1);
  assert.deepEqual(dispatched[0][0], {
    type: "object.put",
    pageId: "page-1",
    object: {
      id: "shape-1",
      pageId: "page-1",
      type: "shape",
      bounds: { x: 25, y: 30, width: 80, height: 10 },
      transform: { scaleX: 1, scaleY: 1, rotation: 15 },
      content: { kind: "rect" },
    },
  });
  assert.deepEqual(engine.resets, [["shape-1"]]);
});

test("moving selected ink translates its durable points with its bounds", () => {
  const engine = fakeEngine();
  const dispatched = [];
  const controller = createSelectionController({ engine, getPage: fixturePage, dispatch: (operations) => dispatched.push(operations) });
  controller.setSelection(["ink-1"]);
  controller.commitTransform([{ objectId: "ink-1", x: 30, y: 40, scaleX: 1, scaleY: 1, rotation: 0 }]);

  assert.deepEqual(dispatched[0][0].object.bounds, { x: 30, y: 40, width: 60, height: 20 });
  assert.deepEqual(dispatched[0][0].object.content.points, [{ x: 30, y: 50 }, { x: 90, y: 50 }]);
});
