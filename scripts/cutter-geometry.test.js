const assert = require("node:assert/strict");
const test = require("node:test");

async function geometry() {
  return import("../src/reader/cutter-geometry.mjs");
}

test("viewport coordinates map to identical source geometry at 25%, 100%, and 400%", async () => {
  const { toSourcePoint } = await geometry();
  const source = { width: 1000, height: 800 };
  for (const zoom of [0.25, 1, 4]) {
    const rect = { left: 40, top: 60, width: source.width * zoom, height: source.height * zoom };
    assert.deepEqual(toSourcePoint({ clientX: 40 + 320 * zoom, clientY: 60 + 240 * zoom }, { rect, source }), { x: 320, y: 240 });
  }
});

test("coalesced pointer samples preserve source order and final event", async () => {
  const { sampleCutPointer } = await geometry();
  const event = {
    clientX: 30,
    clientY: 40,
    timeStamp: 3,
    getCoalescedEvents: () => [
      { clientX: 10, clientY: 20, timeStamp: 1 },
      { clientX: 20, clientY: 30, timeStamp: 2 },
    ],
  };
  const points = sampleCutPointer(event, { rect: { left: 0, top: 0, width: 100, height: 100 }, source: { width: 100, height: 100 } });
  assert.deepEqual(points.map(({ x, y, time }) => [x, y, time]), [[10, 20, 1], [20, 30, 2], [30, 40, 3]]);
});

test("smoothing and simplification derive stable copies without mutating the sampled path", async () => {
  const { smoothPath, simplifyPath } = await geometry();
  const original = [[0, 0], [20, 0], [20, 20], [40, 20]];
  const before = JSON.stringify(original);
  assert.deepEqual(smoothPath(original, 1), [[0, 0], [5, 0], [15, 0], [20, 5], [20, 15], [25, 20], [35, 20], [40, 20]]);
  assert.deepEqual(simplifyPath([[0, 0], [5, 0.2], [10, 0], [10, 10]], 0.5), [[0, 0], [10, 0], [10, 10]]);
  assert.equal(JSON.stringify(original), before);
});

test("closing snaps near endpoints and otherwise appends the explicit shortest closing segment", async () => {
  const { closePath } = await geometry();
  assert.deepEqual(closePath([[0, 0], [20, 0], [1, 1]], { viewScale: 1 }), [[0, 0], [20, 0], [0, 0]]);
  assert.deepEqual(closePath([[0, 0], [30, 0], [30, 30]], { viewScale: 1 }), [[0, 0], [30, 0], [30, 30], [0, 0]]);
});

test("area, bounds, normalization, and denormalization retain path orientation and geometry", async () => {
  const { signedArea, pathBounds, normalizePath, denormalizePath } = await geometry();
  const ccw = [[10, 20], [110, 20], [110, 70], [10, 70], [10, 20]];
  assert.equal(signedArea(ccw), 5000);
  assert.equal(signedArea([...ccw].reverse()), -5000);
  assert.deepEqual(pathBounds(ccw), { x: 10, y: 20, width: 100, height: 50 });
  const normalized = normalizePath(ccw, { width: 200, height: 100 });
  assert.deepEqual(normalized[1], [0.55, 0.2]);
  assert.deepEqual(denormalizePath(normalized, { width: 200, height: 100 }), ccw);
});

test("self-intersection counting and validation return explicit refusal codes", async () => {
  const { countSelfIntersections, validateCutPath } = await geometry();
  const bow = [[0, 0], [100, 100], [0, 100], [100, 0], [0, 0]];
  assert.equal(countSelfIntersections(bow), 1);
  assert.equal(validateCutPath([[0, 0], [10, 0], [10, 10], [0, 0]], { viewScale: 1 }).code, "too-small");
  assert.equal(validateCutPath([[0, 0], [60, 0], [0, 0]], { viewScale: 1 }).code, "too-few-points");
  const severe = [[0, 0], [100, 100], [0, 100], [100, 0], [10, 0], [90, 100], [10, 100], [90, 0], [20, 0], [80, 100], [20, 100], [80, 0], [0, 0]];
  assert.equal(validateCutPath(severe, { viewScale: 1 }).code, "self-intersecting");
  const valid = [[0, 0], [120, 0], [120, 80], [0, 80], [0, 0]];
  assert.deepEqual(validateCutPath(valid, { viewScale: 1 }), {
    valid: true,
    code: "valid",
    bounds: { x: 0, y: 0, width: 120, height: 80 },
    length: 400,
    intersections: 0,
  });
});
