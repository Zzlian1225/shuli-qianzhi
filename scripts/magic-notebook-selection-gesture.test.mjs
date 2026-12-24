import test from "node:test";
import assert from "node:assert/strict";

const gesture = await import("../src/magic-notebook/tools/selection-gesture.mjs").catch(() => ({}));
const { createSelectionGestureSnapshot, transformSelectionGesture } = gesture;

const objects = [
  { id: "ink", bounds: { x: 10, y: 20, width: 40, height: 20 }, transform: { rotation: 0 } },
  { id: "image", bounds: { x: 70, y: 40, width: 20, height: 40 }, transform: { rotation: 10 } },
];

test("one pointer translates every selected object by the same page-space delta", () => {
  const snapshot = createSelectionGestureSnapshot(objects, [{ id: 1, x: 20, y: 30 }]);
  const result = transformSelectionGesture(snapshot, [{ id: 1, x: 35, y: 22 }]);
  assert.deepEqual(result.map(({ objectId, x, y, scaleX, scaleY, rotation }) => ({ objectId, x, y, scaleX, scaleY, rotation })), [
    { objectId: "ink", x: 25, y: 12, scaleX: 1, scaleY: 1, rotation: 0 },
    { objectId: "image", x: 85, y: 32, scaleX: 1, scaleY: 1, rotation: 10 },
  ]);
});

test("two pointers scale and rotate mixed objects around the shared selection center", () => {
  const snapshot = createSelectionGestureSnapshot(objects, [{ id: 1, x: 20, y: 50 }, { id: 2, x: 80, y: 50 }]);
  const result = transformSelectionGesture(snapshot, [{ id: 1, x: 50, y: 10 }, { id: 2, x: 50, y: 130 }]);
  assert.deepEqual(result.map(({ objectId, x, y, scaleX, scaleY, rotation }) => ({ objectId, x: Math.round(x), y: Math.round(y), scaleX, scaleY, rotation })), [
    { objectId: "ink", x: 50, y: 10, scaleX: 2, scaleY: 2, rotation: 90 },
    { objectId: "image", x: 10, y: 90, scaleX: 2, scaleY: 2, rotation: 100 },
  ]);
});
