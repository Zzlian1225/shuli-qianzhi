import test from "node:test";
import assert from "node:assert/strict";
import {
  createImageObject,
  createMaterialObject,
  createPdfPageObject,
  createShapeObject,
  createTextObject,
} from "../src/magic-notebook/tools.mjs";

const adapterModule = await import("../src/magic-notebook/canvas/node-adapter.mjs").catch(() => ({}));
const { createNotebookNodeAdapter } = adapterModule;

function fakeKonva() {
  class Node {
    constructor(attrs = {}) { this.attrs = { ...attrs }; this.children = []; this.destroyed = false; }
    setAttrs(attrs) { Object.assign(this.attrs, attrs); return this; }
    getAttr(name) { return this.attrs[name]; }
    getClassName() { return this.constructor.name; }
    add(child) { this.children.push(child); return this; }
    findOne(selector) { return this.children.find((child) => selector === `.${child.getAttr("name")}`); }
    destroy() { this.destroyed = true; return this; }
    isDestroyed() { return this.destroyed; }
  }
  for (const name of ["x", "y", "width", "height", "rotation", "opacity", "closed", "listening", "globalCompositeOperation"]) {
    Node.prototype[name] = function attribute(value) {
      if (arguments.length) { this.attrs[name] = value; return this; }
      return this.attrs[name];
    };
  }
  class Text extends Node {}
  class Line extends Node {}
  class Rect extends Node {}
  class Circle extends Node {}
  class Ellipse extends Node {}
  class Arc extends Node {}
  class Group extends Node {}
  class Image extends Node {}
  return { Node, Text, Line, Rect, Circle, Ellipse, Arc, Group, Image };
}

function adapter(options = {}) {
  assert.equal(typeof createNotebookNodeAdapter, "function", "node adapter must be implemented");
  return createNotebookNodeAdapter({ Konva: fakeKonva(), assetResolver: async () => null, ...options });
}

function shape(kind, parameters, extra = {}) {
  return createShapeObject({ id: `shape-${kind}`, pageId: "page-1", kind, parameters, ...extra });
}

test("adapter patches a domain object without mutating its immutable source", async () => {
  const domain = shape("rect", { x: 10, y: 20, width: 80, height: 40 }, { rotation: 12, opacity: 0.7 });
  const subject = adapter();
  const node = await subject.createNode(domain);
  const patched = { ...domain, bounds: { ...domain.bounds, x: 30 }, transform: { ...domain.transform, rotation: 24 } };

  subject.patchNode(node, patched);

  assert.equal(node.x(), 30);
  assert.equal(node.rotation(), 24);
  assert.deepEqual(subject.nodeBounds(node), patched.bounds);
  assert.equal(domain.bounds.x, 10);
  assert.equal(domain.transform.rotation, 12);
});

test("adapter maps all durable notebook object families to isolated Konva projections", async () => {
  const subject = adapter();
  const cases = [
    [createTextObject({ id: "text-1", pageId: "page-1", x: 4, y: 6, width: 120, height: 50, text: "极限" }), "Text"],
    [shape("line", { x1: 3, y1: 5, x2: 83, y2: 45 }), "Line"],
    [shape("rect", { x: 8, y: 9, width: 70, height: 30 }), "Rect"],
    [shape("circle", { cx: 50, cy: 60, radius: 20 }), "Circle"],
    [shape("ellipse", { cx: 50, cy: 60, rx: 30, ry: 16 }), "Ellipse"],
    [shape("arc", { cx: 50, cy: 60, radius: 20, startAngle: 10, endAngle: 140 }), "Arc"],
    [shape("axis", { x: 10, y: 10, width: 180, height: 100 }), "Group"],
    [shape("function-plot", { x: 10, y: 10, width: 180, height: 100, expression: "x*x", domain: [-3, 3], range: [-1, 9] }), "Group"],
    [createImageObject({ id: "image-1", pageId: "page-1", assetId: "asset-image", width: 100, height: 80 }), "Group"],
    [createPdfPageObject({ id: "pdf-1", pageId: "page-1", sourceDocumentId: "pdf-doc", sourcePageIndex: 2, width: 120, height: 160 }), "Group"],
    [createMaterialObject({ id: "material-1", pageId: "page-1", assetId: "asset-material", sourceMaterialId: "material-source", width: 90, height: 70 }), "Group"],
  ];

  for (const [domain, className] of cases) {
    const node = await subject.createNode(domain);
    assert.equal(node.getClassName(), className, `${domain.type}:${domain.content?.kind || ""}`);
    assert.equal(node.getAttr("domainObjectId"), domain.id);
    assert.equal(node.getAttr("domainObjectType"), domain.type);
    assert.deepEqual(subject.nodeBounds(node), domain.bounds);
  }
});

test("ink and highlighter outlines render as non-interactive static nodes", async () => {
  const subject = adapter();
  const base = {
    id: "ink-1",
    pageId: "page-1",
    type: "ink",
    bounds: { x: 10, y: 20, width: 20, height: 10 },
    style: { color: "#223344", width: 4, opacity: 0.9, kind: "pen" },
    content: {
      points: [{ x: 10, y: 25 }, { x: 30, y: 25 }],
      outline: [{ x: 10, y: 23 }, { x: 30, y: 23 }, { x: 30, y: 27 }, { x: 10, y: 27 }],
    },
  };
  const ink = await subject.createNode(base);
  const highlighter = await subject.createNode({ ...base, id: "marker-1", type: "highlighter", style: { ...base.style, opacity: 0.3, kind: "highlighter" } });

  assert.equal(ink.getClassName(), "Line");
  assert.equal(ink.closed(), true);
  assert.equal(ink.listening(), false);
  assert.equal(highlighter.opacity(), 0.3);
  assert.equal(highlighter.globalCompositeOperation(), "multiply");
});

test("asset projections release their handles exactly once when removed", async () => {
  let releases = 0;
  const subject = adapter({
    assetResolver: async () => ({ image: { width: 640, height: 480 }, release: () => { releases += 1; } }),
  });
  const node = await subject.createNode(createImageObject({ id: "image-release", pageId: "page-1", assetId: "asset-1", width: 100, height: 80 }));

  assert.equal(node.getClassName(), "Image");
  subject.removeNode(node);
  subject.removeNode(node);

  assert.equal(node.isDestroyed(), true);
  assert.equal(releases, 1);
});

test("function plots project sampled finite line segments instead of placeholder text", async () => {
  const subject = adapter();
  const node = await subject.createNode(shape("function-plot", { x: 10, y: 10, width: 240, height: 140, expression: "1/x", domain: [-4, 4], range: [-5, 5] }));
  const lines = node.children.filter((child) => child.getClassName() === "Line");
  assert.ok(lines.length >= 4, "axes plus both discontinuity segments should be visible");
  assert.equal(node.children.some((child) => child.getClassName() === "Text"), false);
  assert.equal(lines.every((line) => (line.getAttr("points") || []).every(Number.isFinite)), true);
});
