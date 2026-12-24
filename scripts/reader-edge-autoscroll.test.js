const assert = require("node:assert/strict");
const test = require("node:test");

async function moduleUnderTest() {
  return import("../src/reader/edge-autoscroll.mjs");
}

test("edge velocity is zero in the safe center and accelerates toward every edge", async () => {
  const { edgeScrollVelocity } = await moduleUnderTest();
  const rect = { left: 10, top: 20, right: 410, bottom: 320, width: 400, height: 300 };
  assert.deepEqual(edgeScrollVelocity({ x: 210, y: 170 }, rect), { x: 0, y: 0 });
  assert.ok(edgeScrollVelocity({ x: 12, y: 170 }, rect).x < -20);
  assert.ok(edgeScrollVelocity({ x: 408, y: 170 }, rect).x > 20);
  assert.ok(edgeScrollVelocity({ x: 210, y: 22 }, rect).y < -20);
  assert.ok(edgeScrollVelocity({ x: 210, y: 318 }, rect).y > 20);
});

test("autoscroll clamps the viewport and samples again after each visible movement", async () => {
  const { createEdgeAutoscroll } = await moduleUnderTest();
  const frames = [];
  let samples = 0;
  const viewport = {
    scrollLeft: 0,
    scrollTop: 100,
    scrollWidth: 800,
    scrollHeight: 1600,
    clientWidth: 400,
    clientHeight: 300,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 }),
  };
  const controller = createEdgeAutoscroll({
    viewport,
    requestFrame: (callback) => { frames.push(callback); return frames.length; },
    cancelFrame: () => {},
    onScroll: () => { samples += 1; },
  });
  controller.update({ x: 200, y: 298 });
  assert.equal(controller.active, true);
  frames.shift()(16);
  frames.shift()(32);
  assert.ok(viewport.scrollTop > 100);
  assert.ok(samples >= 2);
  viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight;
  frames.shift()(48);
  assert.equal(viewport.scrollTop, 1300);
  controller.stop();
  assert.equal(controller.active, false);
});
