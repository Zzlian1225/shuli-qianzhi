const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const moduleUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "viewport-controller.mjs")).href;
const load = () => import(`${moduleUrl}?test=${Date.now()}-${Math.random()}`);

test("viewport clamps 25%-400% and preserves the page point under a zoom anchor", async () => {
  const { createViewportController } = await load();
  const viewport = createViewportController({ zoom: 1, scrollLeft: 300, scrollTop: 200 });
  viewport.zoomTo(2, {
    anchor: { x: 100, y: 50 },
    pageOriginBefore: { x: 40, y: 30 },
    pageOriginAfter: { x: 40, y: 30 },
  });
  assert.deepEqual(viewport.snapshot(), { zoom: 2, scrollLeft: 660, scrollTop: 420 });
  assert.equal(viewport.setZoom(0.01).zoom, 0.25);
  assert.equal(viewport.setZoom(9).zoom, 4);
});

test("fit-page, fit-width, and bounded panning share one viewport state", async () => {
  const { createViewportController } = await load();
  const viewport = createViewportController();
  assert.equal(viewport.fitWidth({ viewportWidth: 1000, pageWidth: 600, padding: 100 }), 1.5);
  assert.equal(viewport.fitPage({ viewportWidth: 1000, viewportHeight: 700, pageWidth: 600, pageHeight: 800, padding: 100 }), 0.75);
  viewport.setBounds({ viewportWidth: 500, viewportHeight: 400, contentWidth: 1000, contentHeight: 800 });
  viewport.setScroll({ left: 450, top: 350 });
  assert.deepEqual(viewport.panBy({ x: 100, y: 100 }), { zoom: 0.75, scrollLeft: 500, scrollTop: 400 });
  assert.deepEqual(viewport.panBy({ x: -900, y: -900 }), { zoom: 0.75, scrollLeft: 0, scrollTop: 0 });
});

test("two-pointer pinch keeps its midpoint stable while changing scale", async () => {
  const { createViewportController } = await load();
  const viewport = createViewportController({ zoom: 1, scrollLeft: 120, scrollTop: 80 });
  viewport.beginPinch([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
  const result = viewport.updatePinch([{ x: 50, y: 100 }, { x: 250, y: 100 }], {
    pageOriginBefore: { x: 20, y: 20 },
    pageOriginAfter: { x: 20, y: 20 },
  });
  assert.equal(result.zoom, 2);
  assert.deepEqual(result.anchor, { x: 150, y: 100 });
  const pageXBefore = (120 + 150 - 20) / 1;
  const state = viewport.snapshot();
  const pageXAfter = (state.scrollLeft + 150 - 20) / state.zoom;
  assert.equal(pageXAfter, pageXBefore);
  viewport.endPinch();
});
