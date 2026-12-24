const assert = require("node:assert/strict");
const test = require("node:test");

const cosmos = require("../learning-cosmos");

test("prefers chapter ray hits while a galaxy is focused", () => {
  const galaxyHit = { distance: 4, object: { visible: true, userData: { nodeId: "galaxy", kind: "galaxy" } } };
  const chapterHit = { distance: 8, object: { visible: true, userData: { nodeId: "chapter", kind: "chapter" } } };
  assert.equal(cosmos.chooseRaycastHit([galaxyHit, chapterHit], "chapters"), chapterHit);
  assert.equal(cosmos.chooseRaycastHit([galaxyHit, chapterHit], "overview"), galaxyHit);
  assert.equal(cosmos.chooseRaycastHit([{ ...chapterHit, object: { ...chapterHit.object, visible: false } }], "chapters"), null);
});

test("keeps label angular size stable while the camera focuses", () => {
  const overviewDistance = 540;
  const overviewGroupScale = 1.2;
  const focusedDistance = 330;
  const focusedGroupScale = 1.45;
  const overviewCompensation = cosmos.labelScreenCompensation(overviewDistance, overviewGroupScale);
  const focusedCompensation = cosmos.labelScreenCompensation(focusedDistance, focusedGroupScale);
  const overviewAngularSize = overviewGroupScale * overviewCompensation / overviewDistance;
  const focusedAngularSize = focusedGroupScale * focusedCompensation / focusedDistance;
  assert.ok(Math.abs(overviewAngularSize - focusedAngularSize) < 1e-9);
});

test("builds normalized galaxies with chapter learning data", () => {
  const galaxies = cosmos.buildGalaxyModel([
    {
      id: " real-analysis ",
      name: " 实变函数 ",
      questionCount: 12,
      materialCount: 4,
      reviewCount: 3,
      chapters: [{ id: " measure ", label: " 集合与测度 ", questionCount: 7, materialCount: 2, reviewCount: 1 }],
    },
  ], { masteryByChapter: { measure: 40 } });

  assert.equal(galaxies[0].id, "real-analysis");
  assert.equal(galaxies[0].name, "实变函数");
  assert.equal(galaxies[0].chapters[0].label, "集合与测度");
  assert.equal(galaxies[0].chapters[0].masteryPercent, 40);
  assert.equal(galaxies[0].questionCount, 12);
  assert.equal(galaxies[0].chapters[0].materialCount, 2);
  assert.deepEqual(cosmos.stablePosition("real-analysis", 0, 1), cosmos.stablePosition("real-analysis", 0, 1));
});

test("preserves chapter aliases for action adapters", () => {
  const galaxies = cosmos.buildGalaxyModel([
    { id: "postgraduate-math", chapters: [{ title: "导数与微分", aliases: ["泰勒与洛必达"], keywords: ["导数"] }] },
  ]);
  assert.deepEqual(galaxies[0].chapters[0].aliases, ["泰勒与洛必达"]);
  assert.deepEqual(galaxies[0].chapters[0].keywords, ["泰勒与洛必达", "导数"]);
});

test("clamps mastery and safely normalizes missing model fields", () => {
  const galaxies = cosmos.buildGalaxyModel([
    { id: "a", chapters: [{ id: "high" }, { id: "low" }, { id: "unknown" }] },
  ], { masteryByChapter: { high: 140, low: -20, unknown: "not-a-number" } });
  assert.deepEqual(galaxies[0].chapters.map((chapter) => chapter.masteryPercent), [100, 0, 0]);
  assert.equal(galaxies[0].name, "a");
  assert.equal(galaxies[0].chapters[2].label, "unknown");
});

test("focuses and returns immutably while restoring galaxy viewport", () => {
  const viewport = { x: 18, y: -7, zoom: 0.8 };
  const galaxies = cosmos.buildGalaxyModel([{ id: "real-analysis", chapters: [{ id: "measure", label: "measure" }] }]);
  const initial = cosmos.createCosmosState({ galaxyViewport: viewport, galaxies });
  assert.equal(initial.layer, "galaxies");

  const focused = cosmos.focusGalaxy(initial, "real-analysis");
  assert.equal(focused.layer, "chapters");
  assert.equal(focused.focusedGalaxyId, "real-analysis");
  assert.notEqual(focused, initial);

  const selected = cosmos.selectChapter(focused, "measure");
  assert.equal(selected.selectedChapterId, "measure");
  assert.equal(cosmos.focusGalaxy(initial, "unknown"), initial);
  assert.equal(cosmos.selectChapter(focused, "unknown"), focused);
  assert.equal(cosmos.selectChapter(initial, "measure"), initial);

  const returned = cosmos.returnToGalaxyLayer(selected);
  assert.equal(returned.layer, "galaxies");
  assert.deepEqual(returned.viewport, viewport);
  assert.deepEqual(initial, cosmos.createCosmosState({ galaxyViewport: viewport, galaxies }));
});

test("supports real routeDefinitions shapes without synthetic navigation ids", () => {
  const input = Object.freeze([
    Object.freeze({
      id: "real-analysis",
      title: "实变函数复习线",
      course: "实变函数",
      chapters: Object.freeze([
        "集合与测度",
        Object.freeze({ title: "可测函数", keywords: Object.freeze(["可测"]) }),
        Object.freeze({ keywords: Object.freeze(["missing title"]) }),
      ]),
    }),
    Object.freeze({ title: "缺少路线 ID", chapters: Object.freeze(["不得出现"]) }),
  ]);
  const galaxies = cosmos.buildGalaxyModel(input, { masteryByChapter: {} });
  assert.equal(galaxies.length, 1);
  assert.equal(galaxies[0].name, "实变函数复习线");
  assert.equal(galaxies[0].course, "实变函数");
  assert.deepEqual(galaxies[0].chapters.map((chapter) => chapter.label), ["集合与测度", "可测函数"]);
  assert.ok(galaxies[0].chapters.every((chapter) => chapter.sourceLabel === chapter.label));
  assert.ok(galaxies[0].chapters.every((chapter) => chapter.idKind === "derived"));
  assert.doesNotMatch(JSON.stringify(galaxies), /galaxy-\d|chapter-\d/);
  assert.notEqual(galaxies[0].chapters[1].keywords, input[0].chapters[1].keywords);
});

test("state catalog restricts chapters to their focused galaxy and has safe viewport fallbacks", () => {
  const galaxies = cosmos.buildGalaxyModel([
    { id: "a", chapters: [{ id: "a-one", label: "A one" }] },
    { id: "b", chapters: [{ id: "b-one", label: "B one" }] },
  ]);
  const initial = cosmos.createCosmosState({ galaxies, galaxyViewport: null });
  assert.deepEqual(initial.viewport, { x: 0, y: 0, zoom: 1 });
  const focused = cosmos.focusGalaxy(initial, "a");
  assert.equal(cosmos.selectChapter(focused, "b-one"), focused);
  const broken = { ...focused, galaxyViewport: null };
  const returned = cosmos.returnToGalaxyLayer(broken);
  assert.equal(returned.layer, "galaxies");
  assert.equal(returned.focusedGalaxyId, null);
  assert.equal(returned.selectedChapterId, null);
  assert.deepEqual(returned.viewport, { x: 0, y: 0, zoom: 1 });
});

test("clamps cosmos zoom to the supported range", () => {
  assert.equal(cosmos.clampZoom(0.1), 0.55);
  assert.equal(cosmos.clampZoom(1.2), 1.2);
  assert.equal(cosmos.clampZoom(4), 1.8);
});

test("screenToWorld inverts the viewport projection", () => {
  const viewport = { x: 24, y: -13, zoom: 1.4 };
  const world = { x: 37, y: 82 };
  const screen = {
    x: (world.x - viewport.x) * viewport.zoom + 320,
    y: (world.y - viewport.y) * viewport.zoom + 180,
  };
  const roundTrip = cosmos.screenToWorld(screen, viewport, { width: 640, height: 360 });
  assert.ok(Math.abs(roundTrip.x - world.x) < Number.EPSILON * 64);
  assert.ok(Math.abs(roundTrip.y - world.y) < Number.EPSILON * 64);
});

test("hit testing selects the nearest visible node", () => {
  const nodes = [
    { id: "hidden", x: 50, y: 50, radius: 30, visible: false },
    { id: "far", x: 64, y: 50, radius: 20, visible: true },
    { id: "near", x: 53, y: 50, radius: 10, visible: true },
  ];
  assert.equal(cosmos.hitTestNode({ x: 50, y: 50 }, nodes).id, "near");
  assert.equal(cosmos.hitTestNode({ x: 200, y: 200 }, nodes), null);
});

test("transitionFrame preserves exact transition endpoints", () => {
  const start = { x: 10, y: 20, zoom: 0.7, alpha: 0.3 };
  const end = { x: 80, y: -4, zoom: 1.5, alpha: 1 };
  assert.deepEqual(cosmos.transitionFrame(start, end, 0), start);
  assert.deepEqual(cosmos.transitionFrame(start, end, 1), end);
});

test("pointer records preserve cumulative travel across direction changes", () => {
  let pointer = cosmos.createPointerRecord({ x: 0, y: 0 });
  pointer = cosmos.movePointerRecord(pointer, { x: 4, y: 0 });
  pointer = cosmos.movePointerRecord(pointer, { x: 0, y: 0 });
  assert.equal(pointer.maxDistance, 4);
  assert.deepEqual(pointer.current, { x: 0, y: 0 });
});

test("pinch viewport keeps the start midpoint world point anchored while translating", () => {
  const startViewport = { x: 50, y: 50, zoom: 1 };
  const size = { width: 600, height: 400 };
  const next = cosmos.pinchViewport({ startViewport, startZoom: 1, startDistance: 100, startMidpoint: { x: 300, y: 200 } }, { a: { x: 300, y: 200 }, b: { x: 500, y: 200 } }, size);
  assert.equal(next.zoom, 1.8);
  assert.deepEqual(cosmos.screenToWorld({ x: 400, y: 200 }, next, size), { x: 50, y: 50 });
});

test("transition scene keeps galaxies visible and expands chapters only in the second half", () => {
  const galaxies = cosmos.buildGalaxyModel([{ id: "g", name: "G", chapters: [{ id: "c", label: "C" }] }, { id: "peer", name: "Peer", chapters: [] }]);
  const transition = { fromLayer: "galaxies", toLayer: "chapters", targetGalaxy: galaxies[0], startViewport: { x: 50, y: 50, zoom: 1 }, endViewport: { x: galaxies[0].position.x, y: galaxies[0].position.y, zoom: 1.35 }, progress: 0.75 };
  const nodes = cosmos.buildSceneNodes(galaxies, { layer: "galaxies" }, transition, transition.endViewport, { width: 600, height: 400 });
  assert.ok(nodes.some((node) => node.kind === "galaxy" && node.id === "g" && node.visible));
  assert.ok(nodes.some((node) => node.kind === "galaxy" && node.id === "peer" && node.alpha < 1));
  assert.ok(nodes.some((node) => node.kind === "chapter" && node.visible && node.alpha > 0));
});

test("reverse transition collapses chapters and restores peer galaxies", () => {
  const galaxies = cosmos.buildGalaxyModel([{ id: "g", name: "G", chapters: [{ id: "c", label: "C" }] }, { id: "peer", name: "Peer", chapters: [] }]);
  const focused = cosmos.focusGalaxy(cosmos.createCosmosState({ galaxies }), "g");
  const transition = { fromLayer: "chapters", toLayer: "galaxies", targetGalaxy: null, startViewport: { x: galaxies[0].position.x, y: galaxies[0].position.y, zoom: 1.35 }, endViewport: { x: 50, y: 50, zoom: 1 }, progress: 0.75 };
  const nodes = cosmos.buildSceneNodes(galaxies, focused, transition, transition.startViewport, { width: 600, height: 400 });
  const peer = nodes.find((node) => node.kind === "galaxy" && node.id === "peer");
  const chapter = nodes.find((node) => node.kind === "chapter" && node.id === "c");
  assert.ok(peer.visible && peer.alpha > 0.7, "peer galaxies should fade back in while returning");
  assert.ok(chapter.visible && chapter.alpha < 0.6, "chapters should contract during the return transition");
  const settled = cosmos.buildSceneNodes(galaxies, focused, { ...transition, progress: 1 }, transition.endViewport, { width: 600, height: 400 });
  const settledChapter = settled.find((node) => node.kind === "chapter" && node.id === "c");
  assert.equal(settledChapter.visible, false, "chapters should be collapsed at the end of the return transition");
  assert.equal(settledChapter.alpha, 0);
});

test("createView keeps HTML lists, detail actions, and callbacks keyboard accessible", () => {
  class Node { constructor() { this.children = []; this.listeners = {}; this.classList = { add() {} }; } append(child) { this.children.push(child); } replaceChildren(...children) { this.children = children; } addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((listener) => listener !== fn); } querySelectorAll(selector) { return selector === "button" ? this.children.flatMap((child) => child.children || []) : []; } focus() { this.focused = true; } click() { for (const fn of this.listeners.click || []) fn({}); } }
  const previousDocument = global.document;
  global.document = { createElement() { return new Node(); } };
  const context = new Proxy({}, { get(target, key) { if (key === "createRadialGradient") return () => ({ addColorStop() {} }); return target[key] ||= (() => {}); }, set(target, key, value) { target[key] = value; return true; } });
  const canvas = new Node(); Object.assign(canvas, { width: 0, height: 0, clientWidth: 600, clientHeight: 400, getContext: () => context, getBoundingClientRect: () => ({ width: 600, height: 400 }), setPointerCapture() {}, releasePointerCapture() {} });
  const elements = { galaxyList: new Node(), chapterList: new Node(), detail: new Node(), back: new Node(), reset: new Node() };
  const calls = [];
  const galaxies = cosmos.buildGalaxyModel([{ id: "g", name: "Galaxy", chapters: [{ id: "c", label: "Chapter" }] }]);
  const view = cosmos.createView({ canvas, galaxies, elements, reducedMotion: true, onOpenPractice: (payload) => calls.push(["practice", payload]), onOpenMaterial: (payload) => calls.push(["material", payload]), onOpenReview: (payload) => calls.push(["review", payload]) });
  const nodePoint = { offsetX: galaxies[0].position.x - 50 + 300, offsetY: galaxies[0].position.y - 50 + 200 };
  canvas.listeners.pointerdown[0]({ pointerId: 1, ...nodePoint });
  canvas.listeners.pointercancel[0]({ pointerId: 1, ...nodePoint });
  assert.equal(elements.chapterList.children.length, 0, "cancel must not activate");
  canvas.listeners.pointerdown[0]({ pointerId: 2, ...nodePoint });
  canvas.listeners.pointerdown[0]({ pointerId: 3, offsetX: nodePoint.offsetX + 30, offsetY: nodePoint.offsetY });
  canvas.listeners.pointerup[0]({ pointerId: 3, offsetX: nodePoint.offsetX + 30, offsetY: nodePoint.offsetY });
  canvas.listeners.pointerup[0]({ pointerId: 2, ...nodePoint });
  assert.equal(elements.chapterList.children.length, 0, "pinch-to-single must not misclick");
  elements.galaxyList.children[0].children[0].click();
  assert.equal(elements.chapterList.children.length, 1);
  elements.chapterList.children[0].children[0].click();
  assert.equal(elements.detail.children.length, 4);
  elements.detail.children.slice(1).forEach((action) => action.click());
  assert.deepEqual(calls.map(([kind]) => kind), ["practice", "material", "review"]);
  assert.ok(calls.every(([, payload]) => payload.galaxyId === "g" && payload.chapterId === "c" && payload.chapter.id === "c"));
  canvas.listeners.keydown[0]({ key: "ArrowRight", preventDefault() {} });
  canvas.listeners.keydown[0]({ key: "Enter", preventDefault() {} });
  view.destroy();
  assert.equal(elements.galaxyList.children.length, 0);
  assert.equal(elements.chapterList.children.length, 0);
  assert.equal(elements.detail.children.length, 0);
  global.document = previousDocument;
});

test("view keeps one viewport source, preserves the panned galaxy view, and resets explicitly", () => {
  class Node { constructor() { this.children = []; this.listeners = {}; this.classList = { add() {} }; } append(child) { this.children.push(child); } replaceChildren(...children) { this.children = children; } addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } removeEventListener() {} querySelectorAll() { return []; } }
  const previousDocument = global.document;
  global.document = { createElement() { return new Node(); } };
  const context = new Proxy({}, { get(target, key) { if (key === "createRadialGradient") return () => ({ addColorStop() {} }); return target[key] ||= (() => {}); }, set(target, key, value) { target[key] = value; return true; } });
  const canvas = new Node(); Object.assign(canvas, { width: 0, height: 0, clientWidth: 600, clientHeight: 400, getContext: () => context, getBoundingClientRect: () => ({ width: 600, height: 400 }), setPointerCapture() {}, releasePointerCapture() {} });
  const galaxies = cosmos.buildGalaxyModel([{ id: "g", name: "Galaxy", chapters: [{ id: "c", label: "Chapter" }] }]);
  const view = cosmos.createView({ canvas, galaxies, elements: { galaxyList: new Node(), chapterList: new Node(), detail: new Node() }, reducedMotion: true });
  canvas.listeners.pointerdown[0]({ pointerId: 1, offsetX: 300, offsetY: 200 });
  canvas.listeners.pointermove[0]({ pointerId: 1, offsetX: 360, offsetY: 220 });
  canvas.listeners.pointerup[0]({ pointerId: 1, offsetX: 360, offsetY: 220 });
  const saved = view.viewport;
  assert.notDeepEqual(saved, { x: 50, y: 50, zoom: 1 });
  view.focusGalaxy("g");
  assert.deepEqual(view.viewport, { x: galaxies[0].position.x, y: galaxies[0].position.y, zoom: 1.35 });
  view.returnToGalaxies();
  assert.deepEqual(view.viewport, saved);
  view.focusGalaxy("g");
  view.resetView();
  assert.deepEqual(view.viewport, { x: 50, y: 50, zoom: 1 });
  view.destroy();
  global.document = previousDocument;
});

test("depth visual parameters affect radius and alpha", () => {
  const shallow = cosmos.nodeVisual({ radius: 10, depth: 0, alpha: 1 });
  const deep = cosmos.nodeVisual({ radius: 10, depth: 1, alpha: 1 });
  assert.ok(deep.radius > shallow.radius);
  assert.ok(deep.alpha > shallow.alpha);
  const galaxies = cosmos.buildGalaxyModel([{ id: "g", name: "G", chapters: [] }, { id: "peer", name: "Peer", chapters: [] }]);
  const transition = { fromLayer: "galaxies", toLayer: "chapters", targetGalaxy: galaxies[0], progress: 0.75 };
  const nodes = cosmos.buildSceneNodes(galaxies, { layer: "galaxies" }, transition, { x: galaxies[0].position.x, y: galaxies[0].position.y, zoom: 1 }, { width: 600, height: 400 });
  const peer = nodes.find((node) => node.id === "peer");
  assert.equal(peer.scale, cosmos.depthScale(peer.depth));
});

test("focus transition locks a second activation until the first completes", () => {
  class Node { constructor() { this.children = []; this.listeners = {}; this.classList = { add() {} }; } append(child) { this.children.push(child); } replaceChildren(...children) { this.children = children; } addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } removeEventListener() {} querySelectorAll() { return []; } }
  const previousDocument = global.document;
  const previousRaf = global.requestAnimationFrame;
  const previousCaf = global.cancelAnimationFrame;
  const frames = [];
  global.document = { createElement() { return new Node(); } };
  global.requestAnimationFrame = (callback) => { frames.push(callback); return frames.length; };
  global.cancelAnimationFrame = () => {};
  const context = new Proxy({}, { get(target, key) { if (key === "createRadialGradient") return () => ({ addColorStop() {} }); return target[key] ||= (() => {}); }, set(target, key, value) { target[key] = value; return true; } });
  const canvas = new Node(); Object.assign(canvas, { width: 0, height: 0, clientWidth: 600, clientHeight: 400, getContext: () => context, getBoundingClientRect: () => ({ width: 600, height: 400 }), setPointerCapture() {}, releasePointerCapture() {} });
  const galaxies = cosmos.buildGalaxyModel([{ id: "g", name: "G", chapters: [] }, { id: "peer", name: "Peer", chapters: [] }]);
  const view = cosmos.createView({ canvas, galaxies, elements: { galaxyList: new Node(), chapterList: new Node(), detail: new Node() }, reducedMotion: false });
  view.focusGalaxy("g");
  view.focusGalaxy("peer");
  assert.equal(frames.length, 1);
  frames[0](performance.now() + 1000);
  assert.deepEqual(view.viewport, { x: galaxies[0].position.x, y: galaxies[0].position.y, zoom: 1.35 });
  view.destroy();
  global.document = previousDocument;
  global.requestAnimationFrame = previousRaf;
  global.cancelAnimationFrame = previousCaf;
});

test("empty galaxies replace stale detail content with an explicit no-chapter state", () => {
  class Node { constructor() { this.children = []; this.listeners = {}; this.classList = { add() {} }; } append(child) { this.children.push(child); } replaceChildren(...children) { this.children = children; } addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } removeEventListener() {} querySelectorAll() { return []; } }
  const previousDocument = global.document;
  global.document = { createElement(tag) { const node = new Node(); node.tagName = tag; return node; } };
  const context = new Proxy({}, { get(target, key) { if (key === "createRadialGradient") return () => ({ addColorStop() {} }); return target[key] ||= (() => {}); }, set(target, key, value) { target[key] = value; return true; } });
  const canvas = new Node(); Object.assign(canvas, { width: 0, height: 0, clientWidth: 600, clientHeight: 400, getContext: () => context, getBoundingClientRect: () => ({ width: 600, height: 400 }), setPointerCapture() {}, releasePointerCapture() {} });
  const detail = new Node();
  const galaxies = cosmos.buildGalaxyModel([{ id: "empty", name: "Empty", chapters: [] }]);
  const view = cosmos.createView({ canvas, galaxies, elements: { galaxyList: new Node(), chapterList: new Node(), detail }, reducedMotion: true });
  view.focusGalaxy("empty");
  assert.equal(detail.children[1].textContent, "暂无章节");
  view.destroy();
  global.document = previousDocument;
});

test("refresh keeps a valid focused chapter and detail actions visible", () => {
  class Node {
    constructor() { this.children = []; this.listeners = {}; this.classList = { add() {} }; }
    append(child) { this.children.push(child); }
    replaceChildren(...children) { this.children = children; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    removeEventListener() {}
    querySelectorAll(selector) { return selector === "button" ? this.children.flatMap((child) => child.children || []) : []; }
    click() { for (const fn of this.listeners.click || []) fn({}); }
  }
  const previousDocument = global.document;
  global.document = { createElement() { return new Node(); } };
  const context = new Proxy({}, { get(target, key) { if (key === "createRadialGradient") return () => ({ addColorStop() {} }); return target[key] ||= (() => {}); }, set(target, key, value) { target[key] = value; return true; } });
  const canvas = new Node(); Object.assign(canvas, { width: 0, height: 0, clientWidth: 600, clientHeight: 400, getContext: () => context, getBoundingClientRect: () => ({ width: 600, height: 400 }), setPointerCapture() {}, releasePointerCapture() {} });
  const elements = { galaxyList: new Node(), chapterList: new Node(), detail: new Node() };
  const initial = cosmos.buildGalaxyModel([{ id: "g", name: "Galaxy", chapters: [{ id: "c", label: "Chapter" }] }]);
  const view = cosmos.createView({ canvas, galaxies: initial, elements, reducedMotion: true });
  view.focusGalaxy("g");
  elements.chapterList.children[0].children[0].click();
  assert.equal(elements.detail.children.length, 4);

  view.update({ galaxies: cosmos.buildGalaxyModel([{ id: "g", name: "Galaxy", chapters: [{ id: "c", label: "Chapter", masteryPercent: 80 }] }]) });
  assert.equal(elements.detail.children.length, 4);
  view.destroy();
  global.document = previousDocument;
});

test("2.5D and Three.js views expose one focus, selection, blank, escape, back, and destroy lifecycle", () => {
  class Node { constructor() { this.children = []; this.listeners = {}; this.classList = { add() {} }; } append(child) { this.children.push(child); } replaceChildren(...children) { this.children = children; } addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((listener) => listener !== fn); } querySelectorAll(selector) { return selector === "button" ? this.children.flatMap((child) => child.children || []) : []; } click() { for (const fn of this.listeners.click || []) fn({}); } }
  const previousDocument = global.document;
  global.document = { createElement() { return new Node(); } };
  const context = new Proxy({}, { get(target, key) { if (key === "createRadialGradient") return () => ({ addColorStop() {} }); return target[key] ||= (() => {}); }, set(target, key, value) { target[key] = value; return true; } });
  const canvas = new Node(); Object.assign(canvas, { width: 0, height: 0, clientWidth: 600, clientHeight: 400, getContext: () => context, getBoundingClientRect: () => ({ width: 600, height: 400 }), setPointerCapture() {}, releasePointerCapture() {} });
  const elements = { galaxyList: new Node(), chapterList: new Node(), detail: new Node(), back: new Node(), reset: new Node() };
  const galaxies = cosmos.buildGalaxyModel([{ id: "g", name: "Galaxy", chapters: [{ id: "c", label: "Chapter" }] }]);
  const lifecycle = [];
  const view = cosmos.createView({
    canvas,
    galaxies,
    elements,
    reducedMotion: true,
    onFocusGalaxy: (payload) => lifecycle.push(["focus", payload.galaxy.id]),
    onSelectChapter: (payload) => lifecycle.push(["select", payload.galaxy.id, payload.chapter.id]),
    onClearSelection: (payload) => lifecycle.push(["clear", payload.reason]),
  });
  elements.galaxyList.children[0].children[0].click();
  elements.chapterList.children[0].children[0].click();
  view.clearSelection({ reason: "api" });
  view.focusGalaxy("g");
  canvas.listeners.pointerdown[0]({ pointerId: 12, offsetX: 2, offsetY: 2 });
  canvas.listeners.pointerup[0]({ pointerId: 12, offsetX: 2, offsetY: 2 });
  view.focusGalaxy("g");
  canvas.listeners.keydown[0]({ key: "Escape", preventDefault() {} });
  canvas.listeners.keydown[0]({ key: "Escape", preventDefault() {} });
  view.focusGalaxy("g");
  view.destroy();
  assert.deepEqual(lifecycle.filter(([kind]) => kind === "select"), [["select", "g", "c"]]);
  assert.ok(lifecycle.some(([kind, reason]) => kind === "clear" && reason === "api"));
  assert.ok(lifecycle.some(([kind, reason]) => kind === "clear" && reason === "blank"));
  assert.ok(lifecycle.some(([kind, reason]) => kind === "clear" && reason === "escape"));
  assert.ok(lifecycle.some(([kind, reason]) => kind === "clear" && reason === "back"));
  assert.ok(lifecycle.some(([kind, reason]) => kind === "clear" && reason === "destroy"));
  const scene = require("node:fs").readFileSync("src/cosmos/scene.js", "utf8");
  assert.match(scene, /onFocusGalaxy/);
  assert.match(scene, /onClearSelection/);
  assert.match(scene, /clearSelection/);
  global.document = previousDocument;
});

function samplePhysicsGalaxies() {
  return cosmos.buildGalaxyModel([
    {
      id: "galaxy-a",
      name: "Galaxy A",
      chapters: [
        { id: "chapter-a", label: "Chapter A" },
        { id: "chapter-b", label: "Chapter B" },
      ],
    },
    {
      id: "galaxy-b",
      name: "Galaxy B",
      chapters: [{ id: "chapter-c", label: "Chapter C" }],
    },
  ]);
}

test("3D physics graph creates deterministic finite galaxy and chapter positions", () => {
  const first = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  const second = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  assert.equal(first.nodes.length, 5);
  assert.equal(first.edges.length, 3);
  first.nodes.forEach((node) => {
    assert.ok([node.position.x, node.position.y, node.position.z].every(Number.isFinite));
    assert.ok([node.velocity.x, node.velocity.y, node.velocity.z].every(Number.isFinite));
    assert.ok(node.radius > 0);
  });
  assert.deepEqual(first.nodes.map((node) => node.position), second.nodes.map((node) => node.position));
});

test("dragging one galaxy pulls connected chapter stars through springs", () => {
  const graph = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  const source = graph.nodes.find((node) => node.id === "galaxy-a");
  const neighbor = graph.nodes.find((node) => node.id === "chapter-a");
  const before = { ...neighbor.position };
  cosmos.startNodeDrag(graph, source.id);
  cosmos.dragNodeTo(graph, source.id, { x: source.position.x + 180, y: source.position.y + 30, z: source.position.z - 20 });
  for (let index = 0; index < 30; index += 1) cosmos.stepPhysics(graph, 1 / 60);
  assert.ok(neighbor.position.x > before.x + 1, "the spring-linked chapter should follow the dragged galaxy");
  assert.ok(Number.isFinite(neighbor.position.z));
});

test("dragging does not teleport unrelated galaxies", () => {
  const graph = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  const source = graph.nodes.find((node) => node.id === "galaxy-a");
  const unrelated = graph.nodes.find((node) => node.id === "galaxy-b");
  const before = { ...unrelated.position };
  cosmos.startNodeDrag(graph, source.id);
  cosmos.dragNodeTo(graph, source.id, { x: source.position.x + 240, y: source.position.y, z: source.position.z });
  for (let index = 0; index < 8; index += 1) cosmos.stepPhysics(graph, 1 / 60);
  const travel = Math.hypot(unrelated.position.x - before.x, unrelated.position.y - before.y, unrelated.position.z - before.z);
  assert.ok(travel < 20, `unrelated galaxy travelled ${travel}`);
});

test("released nodes retain clamped inertia and damp over time", () => {
  const graph = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  const node = cosmos.startNodeDrag(graph, "galaxy-a");
  cosmos.dragNodeTo(graph, node.id, { x: node.position.x + 50, y: node.position.y, z: node.position.z });
  cosmos.stepPhysics(graph, 1 / 60);
  cosmos.releaseNode(graph, node.id, { x: 900, y: 0, z: 0 });
  const initialSpeed = Math.hypot(node.velocity.x, node.velocity.y, node.velocity.z);
  const beforeX = node.position.x;
  cosmos.stepPhysics(graph, 1 / 60);
  const afterOneSpeed = Math.hypot(node.velocity.x, node.velocity.y, node.velocity.z);
  for (let index = 0; index < 120; index += 1) cosmos.stepPhysics(graph, 1 / 60);
  const finalSpeed = Math.hypot(node.velocity.x, node.velocity.y, node.velocity.z);
  assert.ok(initialSpeed <= graph.config.maxSpeed + 1e-9);
  assert.ok(node.position.x > beforeX);
  assert.ok(afterOneSpeed < initialSpeed);
  assert.ok(finalSpeed < afterOneSpeed);
});

test("repulsion separates overlapping nodes and large time steps are clamped", () => {
  const graph = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  const a = graph.nodes[0];
  const b = graph.nodes[1];
  b.position = { ...a.position };
  cosmos.stepPhysics(graph, 1 / 60);
  assert.ok(Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z) > 0);

  const largeStep = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  const clampedStep = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  cosmos.releaseNode(largeStep, "galaxy-a", { x: 80, y: -20, z: 10 });
  cosmos.releaseNode(clampedStep, "galaxy-a", { x: 80, y: -20, z: 10 });
  cosmos.stepPhysics(largeStep, 5);
  cosmos.stepPhysics(clampedStep, 1 / 30);
  assert.deepEqual(largeStep.nodes.map((node) => node.position), clampedStep.nodes.map((node) => node.position));
});

test("reduced motion follows drag targets without inertial drift", () => {
  const graph = cosmos.createPhysicsGraph(samplePhysicsGalaxies());
  const node = cosmos.startNodeDrag(graph, "galaxy-a");
  const target = { x: 96, y: -24, z: 18 };
  cosmos.dragNodeTo(graph, node.id, target);
  cosmos.stepPhysics(graph, 1 / 60, { reducedMotion: true });
  assert.deepEqual(node.position, target);
  cosmos.releaseNode(graph, node.id, { x: 100, y: 20, z: 5 });
  cosmos.stepPhysics(graph, 1 / 60, { reducedMotion: true });
  assert.deepEqual(node.velocity, { x: 0, y: 0, z: 0 });
});
