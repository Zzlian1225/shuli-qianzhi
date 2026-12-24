const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const inkUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "ink-engine.mjs")).href;
const tileUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "tile-canvas.mjs")).href;
const transformUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "page-transform.mjs")).href;
const load = (url) => import(`${url}?test=${Date.now()}-${Math.random()}`);

function pointer(x, y, { pressure = 0.5, timeStamp = 1, pointerType = "pen", coalesced = [] } = {}) {
  return {
    clientX: x,
    clientY: y,
    pressure,
    timeStamp,
    pointerType,
    getCoalescedEvents: () => coalesced,
  };
}

test("tile canvas uses stable page keys and consumes only dirty tiles", async () => {
  const { createTileCanvas } = await load(tileUrl);
  const tiles = createTileCanvas({ tileSize: 256, dpr: 2 });
  assert.deepEqual(tiles.tilesForBounds("page-1", { x: 250, y: 10, width: 20, height: 520 }), [
    "page-1:0:0", "page-1:0:1", "page-1:0:2",
    "page-1:1:0", "page-1:1:1", "page-1:1:2",
  ]);
  tiles.markDirty("page-1", { x: 250, y: 10, width: 20, height: 520 });
  const rendered = [];
  await tiles.renderDirty((tile) => rendered.push(tile.key));
  assert.deepEqual(rendered, [
    "page-1:0:0", "page-1:0:1", "page-1:0:2",
    "page-1:1:0", "page-1:1:1", "page-1:1:2",
  ]);
  assert.deepEqual(tiles.dirtyKeys(), []);
});

test("coalesced pointer samples preserve pressure and identical page geometry at 25%-400%", async () => {
  const { samplePointerEvent } = await load(inkUrl);
  const { createPageTransform } = await load(transformUrl);
  const expected = [{ x: 12, y: 20, pressure: 0.2, time: 10 }, { x: 18, y: 26, pressure: 0.8, time: 20 }];
  for (const zoom of [0.25, 1, 4]) {
    const transform = createPageTransform({ pageRect: { x: 100, y: 50 }, zoom, pan: { x: 7, y: -3 }, dpr: 3 });
    const events = expected.map((point) => pointer(
      transform.pageToScreen(point).x,
      transform.pageToScreen(point).y,
      { pressure: point.pressure, timeStamp: point.time },
    ));
    const samples = samplePointerEvent(pointer(events[1].clientX, events[1].clientY, {
      pressure: events[1].pressure,
      timeStamp: events[1].timeStamp,
      coalesced: [events[0]],
    }), transform);
    assert.deepEqual(samples, expected);
  }
});

test("live preview and committed pressure stroke share the exact sampled point set", async () => {
  const { createInkEngine } = await load(inkUrl);
  const { createTileCanvas } = await load(tileUrl);
  const { createPageTransform } = await load(transformUrl);
  const tiles = createTileCanvas({ tileSize: 128, dpr: 2 });
  const transform = createPageTransform({ pageRect: { x: 0, y: 0 }, zoom: 2, dpr: 2 });
  const engine = createInkEngine({ tileCanvas: tiles, idFactory: () => "ink-1" });
  const first = pointer(20, 20, { pressure: 0.25, timeStamp: 1 });
  const second = pointer(80, 60, { pressure: 0.9, timeStamp: 2 });
  engine.beginStroke({ pageId: "page-1", event: first, transform, settings: { width: 8, color: "#2b2430" } });
  const preview = engine.appendStrokePoints(second, transform);
  const committed = engine.commitStroke();

  assert.deepEqual(committed.content.points, preview.points);
  assert.equal(committed.style.width, 8);
  assert.ok(committed.content.outline.length > committed.content.points.length);
  assert.equal(Object.isFrozen(committed.content.points), true);
  assert.ok(tiles.dirtyKeys().length > 0);
});

test("whole-stroke eraser hits sparse segments immediately and can isolate highlighter ink", async () => {
  const { eraseAt } = await load(inkUrl);
  const strokes = [
    { id: "pen", pageId: "p", type: "ink", style: { width: 2 }, content: { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] } },
    { id: "highlight", pageId: "p", type: "highlighter", style: { width: 16 }, content: { points: [{ x: 0, y: 20 }, { x: 100, y: 20 }] } },
  ];
  assert.deepEqual(eraseAt({ pageId: "p", path: [{ x: 50, y: -5 }, { x: 50, y: 5 }], radius: 3, strokes }).removedIds, ["pen"]);
  assert.deepEqual(eraseAt({ pageId: "p", path: [{ x: 50, y: 12 }, { x: 50, y: 28 }], radius: 3, strokes, highlighterOnly: true }).removedIds, ["highlight"]);
});

test("partial eraser splits immutable ink on both sides without mutating the original", async () => {
  const { eraseAt } = await load(inkUrl);
  const original = {
    id: "stroke-long",
    pageId: "page-a",
    type: "ink",
    style: { width: 2, color: "#000000" },
    content: { points: [{ x: 0, y: 0, pressure: 0.5, time: 0 }, { x: 100, y: 0, pressure: 0.5, time: 100 }] },
  };
  const before = JSON.stringify(original);
  const result = eraseAt({
    pageId: "page-a",
    path: [{ x: 50, y: -10 }, { x: 50, y: 10 }],
    radius: 5,
    mode: "partial",
    strokes: [original],
    idFactory: (sourceId, index) => `${sourceId}-part-${index}`,
  });
  assert.equal(JSON.stringify(original), before);
  assert.deepEqual(result.removedIds, ["stroke-long"]);
  assert.equal(result.replacements.length, 2);
  assert.ok(result.replacements[0].content.points.at(-1).x < 50);
  assert.ok(result.replacements[1].content.points[0].x > 50);
});
