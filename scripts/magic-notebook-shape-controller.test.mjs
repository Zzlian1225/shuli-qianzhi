import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/tools/shape-controller.mjs").catch(() => ({}));
const { createShapeController } = module;

test("dragging a circle creates a centered equal-radius domain object", () => {
  assert.equal(typeof createShapeController, "function", "shape controller must be implemented");
  const previews = [];
  const dispatched = [];
  const controller = createShapeController({ preview: (value) => previews.push(value), dispatch: (object) => dispatched.push(object) });
  controller.begin({ kind: "circle", point: { x: 20, y: 30 }, style: { stroke: "#123456", opacity: 0.8 } });
  controller.move({ x: 120, y: 80 });
  const object = controller.finish({ pageId: "page-1", id: "shape-1" });

  assert.deepEqual(object.bounds, { x: 45, y: 30, width: 50, height: 50 });
  assert.deepEqual(object.content.parameters, { cx: 70, cy: 55, radius: 25 });
  assert.equal(object.style.stroke, "#123456");
  assert.equal(object.style.opacity, 0.8);
  assert.deepEqual(dispatched, [object]);
  assert.equal(previews.at(-1), null);
});

test("direct drawing normalizes reverse line, rectangle, ellipse, axis, and function drags", () => {
  const dispatched = [];
  const controller = createShapeController({ preview: () => {}, dispatch: (object) => dispatched.push(object) });
  const cases = [
    ["line", { x: 100, y: 90 }, { x: 20, y: 30 }, { x1: 100, y1: 90, x2: 20, y2: 30 }],
    ["rect", { x: 100, y: 90 }, { x: 20, y: 30 }, { x: 20, y: 30, width: 80, height: 60 }],
    ["ellipse", { x: 100, y: 90 }, { x: 20, y: 30 }, { cx: 60, cy: 60, rx: 40, ry: 30 }],
    ["axis", { x: 100, y: 90 }, { x: 20, y: 30 }, { x: 20, y: 30, width: 80, height: 60, xLabel: "x", yLabel: "y" }],
    ["function-plot", { x: 100, y: 90 }, { x: 20, y: 30 }, { x: 20, y: 30, width: 80, height: 60, expression: "sin(x)", domain: [-10, 10], range: [-10, 10] }],
  ];
  for (const [kind, start, end, expected] of cases) {
    controller.begin({ kind, point: start, style: {}, options: kind === "function-plot" ? { expression: "sin(x)" } : {} });
    controller.move(end);
    const object = controller.finish({ pageId: "page-1", id: `shape-${kind}` });
    assert.deepEqual(object.content.parameters, expected);
  }
  assert.equal(dispatched.length, cases.length);
});

test("touch is ignored and cancel removes the preview without dispatching", () => {
  const previews = [];
  const dispatched = [];
  const controller = createShapeController({ preview: (value) => previews.push(value), dispatch: (value) => dispatched.push(value) });
  assert.equal(controller.begin({ kind: "rect", point: { x: 0, y: 0 }, pointerType: "touch", style: {} }).status, "ignored");
  controller.begin({ kind: "rect", point: { x: 0, y: 0 }, pointerType: "pen", style: {} });
  controller.move({ x: 20, y: 20 });
  assert.equal(controller.cancel().status, "cancelled");
  assert.equal(previews.at(-1), null);
  assert.deepEqual(dispatched, []);
});
