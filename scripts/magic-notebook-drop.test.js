const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const moduleUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "drop-controller.mjs")).href;
const load = () => import(`${moduleUrl}?test=${Date.now()}-${Math.random()}`);

test("drop coordinates map through zoom and clamp the full object into page bounds", async () => {
  const { mapDropToPage } = await load();
  assert.deepEqual(mapDropToPage({
    client: { x: 500, y: 400 },
    pageRect: { left: 100, top: 100 },
    zoom: 2,
    pageSize: { width: 300, height: 220 },
    objectSize: { width: 120, height: 80 },
  }), { x: 140, y: 110, width: 120, height: 80 });
  assert.deepEqual(mapDropToPage({
    client: { x: 900, y: 900 }, pageRect: { left: 100, top: 100 }, zoom: 1,
    pageSize: { width: 300, height: 220 }, objectSize: { width: 120, height: 80 },
  }), { x: 180, y: 140, width: 120, height: 80 });
});

test("drag payload validation rejects foreign data and accepts reader clips", async () => {
  const { parseDropPayload, SHULI_MATERIAL_MIME } = await load();
  const transfer = { getData: (type) => type === SHULI_MATERIAL_MIME ? JSON.stringify({ kind: "reader-clip", clipId: "clip-1" }) : "" };
  assert.deepEqual(parseDropPayload(transfer), { kind: "reader-clip", clipId: "clip-1" });
  assert.equal(parseDropPayload({ getData: () => "https://malicious.invalid" }), null);
  assert.equal(parseDropPayload({ getData: () => JSON.stringify({ kind: "unknown" }) }), null);
});

test("aspect fitting and keyboard fallback produce predictable page placement", async () => {
  const { fitObjectSize, keyboardPlacement } = await load();
  assert.deepEqual(fitObjectSize({ width: 1600, height: 900 }, { maxWidth: 320, maxHeight: 240 }), { width: 320, height: 180 });
  assert.deepEqual(keyboardPlacement({ width: 595, height: 842 }, { width: 240, height: 160 }), { x: 177.5, y: 120, width: 240, height: 160 });
});

test("reader material placement is page-space, selected, visible, and source-linked", async () => {
  const { createPlacementResult, mapDropToPage } = await load();
  const transform = { screenToPage: ({ x, y }) => ({ x: (x - 100) / 2, y: (y - 80) / 2 }) };
  const bounds = mapDropToPage({
    client: { x: 500, y: 400 },
    pageTransform: transform,
    pageSize: { width: 595, height: 842 },
    objectSize: { width: 240, height: 160 },
  });
  const object = {
    id: "material-1",
    pageId: "page-1",
    type: "material",
    bounds,
    content: { sourceClipId: "clip-1", sourceLocator: { href: "material-reader.html?id=analysis" } },
  };

  const result = createPlacementResult(object);

  assert.deepEqual(result.object.bounds, { x: 80, y: 80, width: 240, height: 160 });
  assert.equal(result.object.content.sourceClipId, "clip-1");
  assert.deepEqual(result.selectedIds, [result.object.id]);
  assert.deepEqual(result.viewportAction, { type: "ensure-visible", pageId: "page-1", bounds: result.object.bounds });
});

test("placement results reject detached or invisible notebook objects", async () => {
  const { createPlacementResult } = await load();
  assert.throws(() => createPlacementResult({ id: "orphan", type: "material", bounds: { x: 0, y: 0, width: 10, height: 10 } }), /pageId/);
  assert.throws(() => createPlacementResult({ id: "empty", pageId: "page-1", type: "material", bounds: { x: 0, y: 0, width: 0, height: 10 } }), /bounds/);
});
