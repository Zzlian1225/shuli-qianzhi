const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const moduleUrl = pathToFileURL(path.join(__dirname, "..", "src", "magic-notebook", "page-renderer.mjs")).href;
const load = () => import(`${moduleUrl}?test=${Date.now()}-${Math.random()}`);

function fakeCanvas(name, assignments, calls) {
  let width = 0;
  let height = 0;
  const context = {
    name,
    setTransform: (...args) => calls.push([name, "setTransform", ...args]),
    clearRect: (...args) => calls.push([name, "clearRect", ...args]),
  };
  return {
    get width() { return width; },
    set width(value) { width = value; assignments.push([name, "width", value]); },
    get height() { return height; },
    set height(value) { height = value; assignments.push([name, "height", value]); },
    getContext: () => context,
  };
}

test("renderer sizes each backing store once and never resizes during preview", async () => {
  const { createPageRenderer } = await load();
  const assignments = [];
  const calls = [];
  const outlines = [];
  const sourceCanvas = fakeCanvas("source", assignments, calls);
  const previewCanvas = fakeCanvas("preview", assignments, calls);
  const renderer = createPageRenderer({
    dpr: 2,
    drawOutline: (context, outline) => outlines.push([context.name, outline]),
  });

  renderer.attach({ sourceCanvas, previewCanvas, page: { id: "page-1", size: { width: 100, height: 200 } } });
  renderer.paintPreview({ outline: [{ x: 1, y: 2 }], settings: {} });
  renderer.paintPreview({ outline: [{ x: 3, y: 4 }], settings: {} });
  renderer.attach({ sourceCanvas, previewCanvas, page: { id: "page-1", size: { width: 100, height: 200 } } });

  assert.deepEqual(assignments, [
    ["source", "width", 200], ["source", "height", 400],
    ["preview", "width", 200], ["preview", "height", 400],
  ]);
  assert.equal(calls.filter((call) => call[0] === "preview" && call[1] === "clearRect").length, 2);
  assert.equal(outlines.filter(([name]) => name === "preview").length, 2);
});

test("committing one stroke draws only that outline without clearing source ink", async () => {
  const { createPageRenderer } = await load();
  const assignments = [];
  const calls = [];
  const outlines = [];
  const renderer = createPageRenderer({
    dpr: 1,
    drawOutline: (context, outline) => outlines.push([context.name, outline]),
  });
  renderer.attach({
    sourceCanvas: fakeCanvas("source", assignments, calls),
    previewCanvas: fakeCanvas("preview", assignments, calls),
    page: { id: "page-1", size: { width: 100, height: 200 } },
  });
  calls.length = 0;

  renderer.commitStroke({ content: { outline: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }, style: { color: "#000000" } });

  assert.equal(calls.some((call) => call[0] === "source" && call[1] === "clearRect"), false);
  assert.deepEqual(outlines, [["source", [{ x: 1, y: 1 }, { x: 2, y: 2 }]]]);
});
