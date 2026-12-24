import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/input-arbiter.mjs").catch(() => ({}));
const { createInputArbiter } = module;

function pointer(pointerId, pointerType, clientX, clientY, extra = {}) {
  return { pointerId, pointerType, clientX, clientY, buttons: extra.buttons ?? 1, ...extra };
}

test("pen owns the editor and suppresses every resting-palm event", () => {
  assert.equal(typeof createInputArbiter, "function", "input arbiter must be implemented");
  const arbiter = createInputArbiter();
  assert.equal(arbiter.pointerDown(pointer(1, "pen", 100, 100)).action, "pen.begin");
  assert.equal(arbiter.pointerDown(pointer(2, "touch", 120, 140)).action, "ignore");
  assert.equal(arbiter.pointerMove(pointer(2, "touch", 180, 200)).action, "ignore");
  assert.equal(arbiter.pointerUp(pointer(2, "touch", 180, 200)).action, "ignore");
  assert.equal(arbiter.snapshot().pointerCount, 1);
  assert.equal(arbiter.pointerMove(pointer(1, "pen", 110, 110)).action, "pen.move");
  assert.equal(arbiter.pointerUp(pointer(1, "pen", 110, 110, { buttons: 0 })).action, "pen.end");
  assert.deepEqual(arbiter.snapshot(), { owner: "none", pointerCount: 0, touchMode: "none" });
});

test("a pen preempts pending touch navigation without turning the palm into ink", () => {
  const arbiter = createInputArbiter();
  assert.equal(arbiter.pointerDown(pointer(4, "touch", 30, 40)).action, "touch.pending");
  const decision = arbiter.pointerDown(pointer(5, "pen", 50, 60));
  assert.equal(decision.action, "pen.begin");
  assert.equal(decision.preempted, "touch");
  assert.equal(arbiter.pointerMove(pointer(4, "touch", 90, 100)).action, "ignore");
  assert.equal(arbiter.snapshot().pointerCount, 1);
});

test("one finger pans only after eight pixels and two fingers pinch", () => {
  const arbiter = createInputArbiter({ panThreshold: 8 });
  assert.equal(arbiter.pointerDown(pointer(1, "touch", 0, 0)).action, "touch.pending");
  assert.equal(arbiter.pointerMove(pointer(1, "touch", 4, 3)).action, "touch.pending");
  assert.equal(arbiter.pointerMove(pointer(1, "touch", 9, 0)).action, "pan.begin");
  assert.deepEqual(arbiter.pointerMove(pointer(1, "touch", 12, 4)).delta, { x: 3, y: 4 });
  const pinch = arbiter.pointerDown(pointer(2, "touch", 30, 0));
  assert.equal(pinch.action, "pinch.begin");
  assert.equal(pinch.points.length, 2);
  assert.equal(arbiter.pointerMove(pointer(2, "touch", 40, 0)).action, "pinch.move");
  assert.equal(arbiter.pointerUp(pointer(2, "touch", 40, 0, { buttons: 0 })).action, "pinch.end");
  assert.equal(arbiter.pointerUp(pointer(1, "touch", 12, 4, { buttons: 0 })).action, "touch.end");
});

test("mouse tools own only their own pointer and cancellation resets ownership", () => {
  const arbiter = createInputArbiter();
  assert.equal(arbiter.pointerDown(pointer(7, "mouse", 10, 10)).action, "mouse.begin");
  assert.equal(arbiter.pointerMove(pointer(8, "mouse", 20, 20)).action, "ignore");
  assert.equal(arbiter.pointerMove(pointer(7, "mouse", 20, 20)).action, "mouse.move");
  assert.equal(arbiter.pointerCancel(pointer(7, "mouse", 20, 20, { buttons: 0 })).action, "mouse.cancel");
  assert.equal(arbiter.pointerDown(pointer(9, "pen", 30, 30)).action, "pen.begin");
  arbiter.reset();
  assert.deepEqual(arbiter.snapshot(), { owner: "none", pointerCount: 0, touchMode: "none" });
});

test("arbiter rejects malformed pointers and unsafe thresholds", () => {
  assert.throws(() => createInputArbiter({ panThreshold: 0 }), /threshold/i);
  const arbiter = createInputArbiter();
  assert.throws(() => arbiter.pointerDown({ pointerId: 1, pointerType: "touch", clientX: NaN, clientY: 0 }), /coordinate/i);
  assert.throws(() => arbiter.pointerDown(pointer(1, "unknown", 0, 0)), /pointerType/i);
});
