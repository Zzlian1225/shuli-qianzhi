const assert = require("node:assert/strict");
const test = require("node:test");

const starfield = require("../mobile-starfield");

function sampleGalaxies() {
  return [
    { id: "gauss", name: "高等数学", chapters: [{ id: "limit", label: "极限" }, { id: "integral", label: "积分" }] },
    { id: "linear", name: "线性代数", chapters: [{ id: "matrix", label: "矩阵" }] },
  ];
}

test("mobile starfield builds deterministic depth-aware galaxy nodes", () => {
  const first = starfield.createMobileStarfieldModel(sampleGalaxies(), { width: 390, height: 720 });
  const second = starfield.createMobileStarfieldModel(sampleGalaxies(), { width: 390, height: 720 });
  assert.equal(first.nodes.filter((node) => node.kind === "galaxy").length, 2);
  assert.deepEqual(first.nodes.map(({ x, y, z }) => ({ x, y, z })), second.nodes.map(({ x, y, z }) => ({ x, y, z })));
  first.nodes.forEach((node) => assert.ok(node.z >= -1 && node.z <= 1));
});

test("2.5D projection makes near stars larger and more opaque", () => {
  const near = starfield.projectMobileNode({ x: 100, y: 100, z: 0.8 }, { x: 0, y: 0, zoom: 1 }, { width: 390, height: 720 });
  const far = starfield.projectMobileNode({ x: 100, y: 100, z: -0.8 }, { x: 0, y: 0, zoom: 1 }, { width: 390, height: 720 });
  assert.ok(near.scale > far.scale);
  assert.ok(near.alpha > far.alpha);
});

test("dragging a galaxy pulls linked chapters through elastic springs", () => {
  const model = starfield.createMobileStarfieldModel(sampleGalaxies(), { width: 390, height: 720 });
  starfield.focusMobileGalaxy(model, "gauss");
  const galaxy = model.nodes.find((node) => node.id === "gauss");
  const chapter = model.nodes.find((node) => node.id === "limit");
  const before = { x: chapter.x, y: chapter.y };
  starfield.startMobileDrag(model, galaxy.id);
  starfield.dragMobileNode(model, galaxy.id, { x: galaxy.x + 140, y: galaxy.y + 10 });
  for (let index = 0; index < 60; index += 1) starfield.stepMobileStarfield(model, 1 / 60);
  assert.ok(Math.hypot(chapter.x - before.x, chapter.y - before.y) > 4);
});

test("releasing a node preserves clamped inertia that damps over time", () => {
  const model = starfield.createMobileStarfieldModel(sampleGalaxies(), { width: 390, height: 720 });
  const node = model.nodes.find((item) => item.kind === "galaxy");
  starfield.releaseMobileNode(model, node.id, { x: 900, y: -200 });
  const firstSpeed = Math.hypot(node.vx, node.vy);
  for (let index = 0; index < 90; index += 1) starfield.stepMobileStarfield(model, 1 / 60);
  assert.ok(firstSpeed <= model.config.maxSpeed);
  assert.ok(Math.hypot(node.vx, node.vy) < firstSpeed);
});

test("focusing a galaxy reveals only its chapter constellation", () => {
  const model = starfield.createMobileStarfieldModel(sampleGalaxies(), { width: 390, height: 720 });
  starfield.focusMobileGalaxy(model, "gauss");
  assert.equal(model.layer, "chapters");
  assert.equal(model.focusedGalaxyId, "gauss");
  assert.equal(model.nodes.find((node) => node.id === "limit").visible, true);
  assert.equal(model.nodes.find((node) => node.id === "matrix").visible, false);
  starfield.returnMobileOverview(model);
  assert.equal(model.layer, "galaxies");
});
