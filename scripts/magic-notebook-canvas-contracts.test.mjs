import assert from "node:assert/strict";
import test from "node:test";

const contracts = await import("../src/magic-notebook/canvas/contracts.mjs").catch(() => ({}));

test("canvas engine exposes only the project-owned rendering contract", () => {
  assert.equal(typeof contracts.assertCanvasEngine, "function", "canvas contract module must expose assertCanvasEngine");

  const engine = contracts.assertCanvasEngine({
    mountPages() {},
    updatePage() {},
    setViewport() {},
    pageTransform() {},
    ensureVisible() {},
    setSelection() {},
    previewLasso() {},
    previewShape() {},
    resetSelectionTransforms() {},
    beginTransientStroke() {},
    appendTransientStroke() {},
    cancelTransientStroke() {},
    commitObject() {},
    dispose() {},
    toJSON() { return "vendor-state"; },
    stage: { vendor: "konva" },
  });

  assert.deepEqual(Object.keys(engine), [
    "mountPages",
    "updatePage",
    "setViewport",
    "pageTransform",
    "ensureVisible",
    "setSelection",
    "previewLasso",
    "previewShape",
    "resetSelectionTransforms",
    "beginTransientStroke",
    "appendTransientStroke",
    "cancelTransientStroke",
    "commitObject",
    "dispose",
  ]);
  assert.equal("toJSON" in engine, false);
  assert.equal("stage" in engine, false);
});

test("canvas page keys are stable and reject empty identifiers", () => {
  assert.equal(typeof contracts.canvasPageKey, "function", "canvas contract module must expose canvasPageKey");
  assert.equal(contracts.canvasPageKey("notebook-1", "page-2"), "notebook-1:page-2");
  assert.throws(() => contracts.canvasPageKey("", "page-2"), /notebookId/);
  assert.throws(() => contracts.canvasPageKey("notebook-1", ""), /pageId/);
});
