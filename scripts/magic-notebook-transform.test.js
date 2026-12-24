const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const moduleUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "page-transform.mjs")).href;
const load = () => import(`${moduleUrl}?test=${Date.now()}-${Math.random()}`);

test("page and screen points round-trip below 0.01 page units at every approved zoom and DPR", async () => {
  const { createPageTransform } = await load();
  for (const zoom of [0.25, 0.5, 1, 2, 4]) {
    for (const dpr of [1, 2, 3]) {
      const transform = createPageTransform({
        pageRect: { x: 173.25, y: 91.75, width: 595.28, height: 841.89 },
        zoom,
        pan: { x: -37.5, y: 82.25 },
        dpr,
      });
      const point = { x: 412.437, y: 713.119 };
      const screen = transform.pageToScreen(point);
      const restored = transform.screenToPage(screen);
      assert.ok(Math.abs(restored.x - point.x) < 0.01, `x drift at zoom ${zoom}, DPR ${dpr}`);
      assert.ok(Math.abs(restored.y - point.y) < 0.01, `y drift at zoom ${zoom}, DPR ${dpr}`);
      const device = transform.pageToDevice(point);
      assert.ok(Math.abs(device.x - screen.x * dpr) < 0.01);
      assert.ok(Math.abs(device.y - screen.y * dpr) < 0.01);
    }
  }
});

test("zoom clamps to 25%-400% and invalid geometry is rejected", async () => {
  const { createPageTransform } = await load();
  assert.equal(createPageTransform({ pageRect: { x: 0, y: 0 }, zoom: 0.01 }).zoom, 0.25);
  assert.equal(createPageTransform({ pageRect: { x: 0, y: 0 }, zoom: 99 }).zoom, 4);
  assert.throws(() => createPageTransform({ pageRect: { x: Number.NaN, y: 0 }, zoom: 1 }), /finite/);
  assert.throws(() => createPageTransform({ pageRect: { x: 0, y: 0 }, zoom: 1, dpr: 0 }), /positive/);
});

test("screen lengths use CSS zoom while device lengths additionally use DPR", async () => {
  const { createPageTransform } = await load();
  const transform = createPageTransform({ pageRect: { x: 10, y: 20 }, zoom: 2, dpr: 3 });
  assert.equal(transform.pageLengthToScreen(4.5), 9);
  assert.equal(transform.pageLengthToDevice(4.5), 27);
});
