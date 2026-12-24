import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/canvas/engine.mjs").catch(() => ({}));
const { createNotebookCanvasEngine } = module;

function fakeDocument() {
  function element(tagName) {
    return {
      tagName: tagName.toUpperCase(),
      className: "",
      dataset: {},
      style: {},
      children: [],
      attributes: {},
      setAttribute(name, value) { this.attributes[name] = String(value); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = [...children]; },
      getBoundingClientRect() {
        return { left: 100, top: 80, right: 100 + (parseFloat(this.style.width) || 0), bottom: 80 + (parseFloat(this.style.height) || 0), width: parseFloat(this.style.width) || 0, height: parseFloat(this.style.height) || 0 };
      },
      scrollIntoView() { this.scrolledIntoView = true; },
      remove() { this.removed = true; },
    };
  }
  return { createElement: element };
}

function fakeKonva() {
  class Node {
    constructor(attrs = {}) { this.attrs = { ...attrs }; this.children = []; this.destroyed = false; this.handlers = new Map(); }
    add(child) { this.children.push(child); child.parent = this; return this; }
    destroy() { this.destroyed = true; this.children.forEach((child) => child.destroy()); return this; }
    destroyChildren() { this.children.forEach((child) => child.destroy()); this.children = []; }
    setAttrs(attrs) { Object.assign(this.attrs, attrs); return this; }
    getAttr(name) { return this.attrs[name]; }
    name(value) { if (arguments.length) { this.attrs.name = value; return this; } return this.attrs.name; }
    listening(value) { if (arguments.length) { this.attrs.listening = value; return this; } return this.attrs.listening; }
    scale(value) { if (arguments.length) { this.attrs.scale = value; return this; } return this.attrs.scale; }
    position(value) { if (arguments.length) { this.attrs.position = value; return this; } return this.attrs.position; }
    batchDraw() { this.draws = (this.draws || 0) + 1; }
    on(name, handler) { this.handlers.set(name, handler); return this; }
    off(namespace) { for (const name of [...this.handlers.keys()]) if (name.endsWith(namespace)) this.handlers.delete(name); return this; }
    fire(name, event = {}) { this.handlers.get(name)?.(event); return this; }
    x(value) { if (arguments.length) { this.attrs.x = value; return this; } return this.attrs.x || 0; }
    y(value) { if (arguments.length) { this.attrs.y = value; return this; } return this.attrs.y || 0; }
    scaleX(value) { if (arguments.length) { this.attrs.scaleX = value; return this; } return this.attrs.scaleX ?? 1; }
    scaleY(value) { if (arguments.length) { this.attrs.scaleY = value; return this; } return this.attrs.scaleY ?? 1; }
    rotation(value) { if (arguments.length) { this.attrs.rotation = value; return this; } return this.attrs.rotation || 0; }
    draggable(value) { if (arguments.length) { this.attrs.draggable = value; return this; } return Boolean(this.attrs.draggable); }
  }
  class Stage extends Node {
    static instances = [];
    constructor(attrs) { super(attrs); this.content = { style: {} }; Stage.instances.push(this); }
  }
  class Layer extends Node {}
  class Rect extends Node {}
  class Line extends Node {}
  class Transformer extends Node { nodes(value) { this.attrs.nodes = value; } }
  return { Node, Stage, Layer, Rect, Line, Transformer };
}

function page(id, objectTypes = []) {
  return {
    id,
    sizeName: "A4",
    orientation: "portrait",
    template: { kind: "grid" },
    size: { width: 794, height: 1123 },
    objects: objectTypes.map((type, index) => ({ id: `${id}-${type}-${index}`, type, bounds: { x: 10, y: 10, width: 20, height: 20 } })),
  };
}

test("engine mounts no more than three page stages with five named layers", async () => {
  assert.equal(typeof createNotebookCanvasEngine, "function", "canvas engine must be implemented");
  const Konva = fakeKonva();
  const document = fakeDocument();
  const container = { ownerDocument: document, children: [], replaceChildren(...children) { this.children = children; } };
  const adapter = {
    async createNode(object) { return new Konva.Rect({ domainObjectId: object.id, listening: false }); },
    patchNode() {}, removeNode(node) { node.destroy(); }, dispose() {},
  };
  const engine = createNotebookCanvasEngine({ Konva, container, nodeAdapter: adapter });
  await engine.mountPages([page("p1"), page("p2", ["ink", "text"]), page("p3"), page("p4"), page("p5")], "p3");

  assert.equal(Konva.Stage.instances.filter((stage) => !stage.destroyed).length, 3);
  for (const stage of Konva.Stage.instances) {
    assert.deepEqual(stage.children.map((layer) => layer.name()), ["paper", "staticInk", "objects", "transientInk", "interaction"]);
    assert.equal(stage.children[0].listening(), false);
    assert.equal(stage.children[1].listening(), false);
    assert.equal(stage.children[3].listening(), false);
  }
  assert.equal(container.children.length, 5, "finite paper shells remain visible in continuous reading order");

  await engine.mountPages([page("p1"), page("p2"), page("p3"), page("p4"), page("p5")], "p5");
  assert.equal(Konva.Stage.instances.filter((stage) => !stage.destroyed).length, 2);
});

test("viewport uses composited scaling without reallocating page canvases or rewriting bounds", async () => {
  const Konva = fakeKonva();
  const document = fakeDocument();
  const container = { ownerDocument: document, replaceChildren() {} };
  const object = page("p1", ["ink"]).objects[0];
  const adapter = { async createNode() { return new Konva.Line({ listening: false }); }, patchNode() {}, removeNode() {}, dispose() {} };
  const engine = createNotebookCanvasEngine({ Konva, container, nodeAdapter: adapter });
  await engine.mountPages([{ ...page("p1"), objects: [object] }], "p1");
  engine.setViewport({ zoom: 1.75, x: 24, y: 36 });

  assert.deepEqual(Konva.Stage.instances.at(-1).scale(), { x: 1, y: 1 });
  assert.deepEqual(Konva.Stage.instances.at(-1).position(), { x: 0, y: 0 });
  assert.equal(Konva.Stage.instances.at(-1).content.style.transform, "translate3d(24px, 36px, 0) scale(1.75)");
  assert.deepEqual(object.bounds, { x: 10, y: 10, width: 20, height: 20 });
  assert.equal("stage" in engine, false);
  assert.equal("toJSON" in engine, false);
});

test("Transformer emits normalized domain deltas and reset removes node scale", async () => {
  const Konva = fakeKonva();
  const document = fakeDocument();
  const container = { ownerDocument: document, replaceChildren() {} };
  const commands = [];
  const object = { id: "shape-1", pageId: "p1", type: "shape", bounds: { x: 10, y: 20, width: 40, height: 30 } };
  const adapter = {
    async createNode(value) { return new Konva.Rect({ domainObjectId: value.id, domainBounds: value.bounds, x: value.bounds.x, y: value.bounds.y, scaleX: 1, scaleY: 1 }); },
    patchNode() {}, removeNode(node) { node.destroy(); }, dispose() {},
  };
  const engine = createNotebookCanvasEngine({ Konva, container, nodeAdapter: adapter, onCommand: (command) => commands.push(command) });
  await engine.mountPages([{ ...page("p1"), objects: [object] }], "p1");
  engine.setSelection([object.id]);
  const stage = Konva.Stage.instances.at(-1);
  const objectNode = stage.children[2].children[0];
  const transformer = stage.children[4].children[0];
  objectNode.x(25).y(32).scaleX(2).scaleY(0.5).rotation(18);
  transformer.fire("transformend.magicSelection");

  assert.deepEqual(commands.at(-1), {
    type: "selection-transformend",
    pageId: "p1",
    transforms: [{ objectId: "shape-1", dx: 15, dy: 12, scaleX: 2, scaleY: 0.5, rotation: 18 }],
  });
  engine.resetSelectionTransforms([object.id]);
  assert.equal(objectNode.scaleX(), 1);
  assert.equal(objectNode.scaleY(), 1);
});

test("selection gesture proxy drags ink from the non-listening static layer", async () => {
  const Konva = fakeKonva();
  const document = fakeDocument();
  const container = { ownerDocument: document, replaceChildren() {} };
  const commands = [];
  const object = { id: "ink-1", pageId: "p1", type: "ink", bounds: { x: 10, y: 20, width: 40, height: 20 } };
  const adapter = {
    async createNode(value) { return new Konva.Line({ domainObjectId: value.id, domainBounds: value.bounds, x: value.bounds.x, y: value.bounds.y }); },
    patchNode() {}, removeNode(node) { node.destroy(); }, dispose() {},
  };
  const engine = createNotebookCanvasEngine({ Konva, container, nodeAdapter: adapter, onCommand: (command) => commands.push(command) });
  await engine.mountPages([{ ...page("p1"), objects: [object] }], "p1");
  engine.setSelection([object.id]);
  const stage = Konva.Stage.instances.at(-1);
  const inkNode = stage.children[1].children[0];
  const proxy = stage.children[4].children.find((node) => node.name() === "selection-gesture-proxy");
  assert.ok(proxy, "a listening proxy must cover selected static ink");
  assert.equal(proxy.draggable(), true);

  proxy.x(30).y(35).fire("dragmove.magicSelection").fire("dragend.magicSelection");
  assert.equal(inkNode.x(), 30);
  assert.equal(inkNode.y(), 35);
  assert.deepEqual(commands.at(-1).transforms[0], { objectId: "ink-1", dx: 20, dy: 15, scaleX: 1, scaleY: 1, rotation: 0 });
});

test("virtualized asset pages release on unmount and resolve again on remount", async () => {
  const Konva = fakeKonva();
  const document = fakeDocument();
  const container = { ownerDocument: document, replaceChildren() {} };
  let resolves = 0;
  let releases = 0;
  const adapter = {
    async createNode(object) {
      if (object.type === "image") resolves += 1;
      return new Konva.Rect({ domainObjectId: object.id });
    },
    patchNode() {},
    removeNode(node) { if (node.getAttr("domainObjectId") === "p1-image-0") releases += 1; node.destroy(); },
    dispose() {},
  };
  const engine = createNotebookCanvasEngine({ Konva, container, nodeAdapter: adapter });
  const pages = [page("p1", ["image"]), page("p2"), page("p3"), page("p4")];

  await engine.mountPages(pages, "p1");
  await engine.mountPages(pages, "p4");
  assert.equal(releases, 1, "leaving the virtualization window releases the projected asset once");
  await engine.mountPages(pages, "p1");

  assert.equal(resolves, 2, "returning to the page resolves a fresh projection");
  assert.equal(releases, 1, "the remounted live projection is not released prematurely");
});

test("engine exposes one page transform and ensures a placed object is visible", async () => {
  const Konva = fakeKonva();
  const document = fakeDocument();
  const scrolls = [];
  const scrollHost = {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 500, bottom: 400, width: 500, height: 400 }),
    scrollBy: (options) => scrolls.push(options),
  };
  const container = { ownerDocument: document, replaceChildren() {}, closest: () => scrollHost };
  const adapter = { async createNode() { return new Konva.Rect(); }, patchNode() {}, removeNode() {}, dispose() {} };
  const engine = createNotebookCanvasEngine({ Konva, container, nodeAdapter: adapter });
  await engine.mountPages([page("p1")], "p1");
  engine.setViewport({ zoom: 2, x: 0, y: 0 });

  assert.deepEqual(engine.pageTransform("p1", { dpr: 2 }).screenToPage({ x: 500, y: 400 }), { x: 200, y: 160 });
  const action = engine.ensureVisible("p1", { x: 250, y: 170, width: 120, height: 100 });

  assert.equal(action.type, "ensure-visible");
  assert.equal(action.performed, true);
  assert.equal(scrolls.length, 1);
  assert.ok(scrolls[0].left > 0 && scrolls[0].top > 0);
});
