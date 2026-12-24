const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const toolsUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "tools.mjs")).href;
const selectionUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "selection.mjs")).href;
const load = (url) => import(`${url}?test=${Date.now()}-${Math.random()}`);

test("text, image, PDF, and clipped material tools create durable page objects", async () => {
  const { createTextObject, createImageObject, createPdfPageObject, createMaterialObject } = await load(toolsUrl);
  const text = createTextObject({ id: "text-1", pageId: "p", x: 20, y: 30, text: "测度的可数可加性", fontSize: 18 });
  const image = createImageObject({ id: "image-1", pageId: "p", assetId: "asset-photo", x: 10, y: 80, width: 240, height: 160, opacity: 0.7 });
  const pdf = createPdfPageObject({ id: "pdf-1", pageId: "p", sourceDocumentId: "doc-1", sourcePageIndex: 2, x: 20, y: 260, width: 300, height: 420 });
  const material = createMaterialObject({ id: "material-1", pageId: "p", assetId: "clip-1", sourceMaterialId: "real-material-review-guide", sourceClipId: "personal-clip-1", sourceLocator: { href: "material-reader.html?id=real-material-review-guide&page=1" }, sourceBlockIds: ["source-heading-1", "source-paragraph-2"], x: 340, y: 80, width: 180, height: 130, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } });

  assert.equal(text.type, "text");
  assert.equal(text.content.text, "测度的可数可加性");
  assert.equal(image.content.assetId, "asset-photo");
  assert.equal(image.style.opacity, 0.7);
  assert.equal(pdf.content.sourcePageIndex, 2);
  assert.equal(material.content.sourceMaterialId, "real-material-review-guide");
  assert.equal(material.content.sourceClipId, "personal-clip-1");
  assert.match(material.content.sourceLocator.href, /material-reader\.html/);
  assert.deepEqual(material.content.sourceBlockIds, ["source-heading-1", "source-paragraph-2"]);
  assert.deepEqual(material.content.crop, { x: 0.1, y: 0.2, width: 0.7, height: 0.6 });
  assert.throws(() => createImageObject({ pageId: "p", assetId: "data:image/png;base64,AAAA", width: 10, height: 10 }), /asset reference/);
});

test("all mathematical shape kinds preserve precise parameters and controllable transparency", async () => {
  const { SHAPE_KINDS, createShapeObject } = await load(toolsUrl);
  assert.deepEqual(SHAPE_KINDS, ["line", "rect", "ellipse", "circle", "arc", "axis", "function-plot"]);
  const samples = {
    line: { x1: 10, y1: 15, x2: 170, y2: 85 },
    rect: { x: 10, y: 15, width: 160, height: 70 },
    ellipse: { cx: 90, cy: 50, rx: 80, ry: 35 },
    circle: { cx: 90, cy: 50, radius: 35 },
    arc: { cx: 90, cy: 50, radius: 35, startAngle: 0, endAngle: Math.PI },
    axis: { x: 10, y: 15, width: 220, height: 140, xLabel: "x", yLabel: "y" },
    "function-plot": { x: 10, y: 15, width: 220, height: 140, expression: "sin(x)", domain: [-Math.PI, Math.PI], range: [-1.5, 1.5] },
  };
  for (const kind of SHAPE_KINDS) {
    const shape = createShapeObject({ id: `shape-${kind}`, pageId: "p", kind, parameters: samples[kind], opacity: 0.42, strokeWidth: 2.5 });
    assert.equal(shape.content.kind, kind);
    assert.deepEqual(shape.content.parameters, samples[kind]);
    assert.equal(shape.style.opacity, 0.42);
    assert.ok(shape.bounds.width > 0);
    assert.ok(shape.bounds.height > 0);
  }
  const circle = createShapeObject({ pageId: "p", kind: "circle", parameters: samples.circle });
  assert.equal(circle.bounds.width, circle.bounds.height);
  assert.throws(() => createShapeObject({ pageId: "p", kind: "function-plot", parameters: { ...samples["function-plot"], expression: "x.constructor" } }), /expression|token|syntax/i);
});

test("lasso hits intersecting strokes and objects while respecting locks", async () => {
  const { selectByLasso } = await load(selectionUrl);
  const objects = [
    { id: "inside", type: "image", bounds: { x: 20, y: 20, width: 30, height: 30 } },
    { id: "crossing", type: "ink", bounds: { x: 0, y: 60, width: 120, height: 2 }, content: { points: [{ x: 0, y: 60 }, { x: 120, y: 60 }] } },
    { id: "outside", type: "text", bounds: { x: 200, y: 200, width: 20, height: 20 } },
    { id: "locked", type: "image", locked: true, bounds: { x: 30, y: 30, width: 10, height: 10 } },
  ];
  const lasso = [{ x: 10, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 100 }, { x: 10, y: 100 }];
  assert.deepEqual(selectByLasso(objects, lasso), ["inside", "crossing"]);
  assert.deepEqual(selectByLasso(objects, lasso, { includeLocked: true }), ["inside", "crossing", "locked"]);
});

test("selection transforms, copies, changes opacity, and deletes as recoverable immutable results", async () => {
  const { transformSelection, duplicateSelection, deleteSelection } = await load(selectionUrl);
  const source = [
    { id: "circle", type: "shape", content: { kind: "circle", parameters: { cx: 50, cy: 50, radius: 20 } }, bounds: { x: 30, y: 30, width: 40, height: 40 }, style: { opacity: 1 }, transform: { scaleX: 1, scaleY: 1, rotation: 0 } },
    { id: "locked", type: "image", locked: true, bounds: { x: 0, y: 0, width: 10, height: 10 }, style: { opacity: 1 } },
  ];
  const before = JSON.stringify(source);
  const changed = transformSelection(source, ["circle", "locked"], { dx: 15, dy: -5, scaleX: 2, scaleY: 0.5, rotation: 30, opacity: 0.4 });
  const circle = changed.find((item) => item.id === "circle");
  assert.equal(circle.bounds.x, 45);
  assert.equal(circle.bounds.y, 25);
  assert.equal(circle.bounds.width, circle.bounds.height);
  assert.equal(circle.transform.scaleX, circle.transform.scaleY);
  assert.equal(circle.transform.rotation, 30);
  assert.equal(circle.style.opacity, 0.4);
  assert.deepEqual(changed.find((item) => item.id === "locked"), source[1]);

  const duplicated = duplicateSelection(changed, ["circle"], { dx: 12, dy: 16, idFactory: () => "circle-copy" });
  assert.deepEqual(duplicated.selectedIds, ["circle-copy"]);
  assert.equal(duplicated.objects.find((item) => item.id === "circle-copy").bounds.x, circle.bounds.x + 12);
  const deleted = deleteSelection(duplicated.objects, ["circle-copy", "locked"]);
  assert.deepEqual(deleted.deletedIds, ["circle-copy"]);
  assert.equal(deleted.objects.some((item) => item.id === "locked"), true);
  assert.equal(JSON.stringify(source), before);
});

test("multi-selection supports layers, locks, alignment, distribution, and grouping", async () => {
  const { alignSelection, distributeSelection, groupSelection, reorderSelection, setSelectionLocked, ungroupSelection } = await load(selectionUrl);
  const source = [
    { id: "a", bounds: { x: 10, y: 20, width: 20, height: 20 } },
    { id: "b", bounds: { x: 70, y: 45, width: 30, height: 20 } },
    { id: "c", bounds: { x: 150, y: 80, width: 20, height: 20 } },
    { id: "d", bounds: { x: 220, y: 10, width: 20, height: 20 } },
  ];
  assert.deepEqual(reorderSelection(source, ["b"], "front").map((item) => item.id), ["a", "c", "d", "b"]);
  assert.equal(setSelectionLocked(source, ["a", "b"], true).filter((item) => item.locked).length, 2);
  assert.deepEqual(alignSelection(source, ["a", "b", "c"], "left").slice(0, 3).map((item) => item.bounds.x), [10, 10, 10]);
  const distributed = distributeSelection(source, ["a", "b", "c"], "horizontal");
  assert.equal(distributed[1].bounds.x, 75);
  const grouped = groupSelection(source, ["a", "b"], { groupId: "group-1" });
  assert.deepEqual(grouped.slice(0, 2).map((item) => item.groupId), ["group-1", "group-1"]);
  assert.deepEqual(ungroupSelection(grouped, ["a"]).slice(0, 2).map((item) => item.groupId), [undefined, undefined]);
});
