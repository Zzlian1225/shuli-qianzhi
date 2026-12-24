const assert = require("node:assert/strict");
const test = require("node:test");

async function controllerModule() {
  return import("../src/reader/cutter-controller.mjs");
}

function source() {
  return {
    sourceDocumentId: "source-1",
    sourceKind: "pdf",
    sourcePage: 3,
    sourceSize: { width: 200, height: 160 },
    renderScale: 2,
    contentHash: "a".repeat(64),
  };
}

function transform() {
  return { rect: { left: 0, top: 0, width: 200, height: 160 }, source: { width: 200, height: 160 } };
}

function event(x, y, pointerId = 7) {
  return { clientX: x, clientY: y, pointerId, pointerType: "pen", button: 0, timeStamp: x + y };
}

async function drawRectangle(controller) {
  controller.pointerDown(event(10, 10), transform());
  controller.pointerMove(event(150, 10), transform());
  controller.pointerMove(event(150, 120), transform());
  controller.pointerMove(event(10, 120), transform());
  controller.pointerUp(event(10, 10), transform());
}

test("cutter follows idle through saved with immutable source-coordinate payload", async () => {
  const { createCutterController } = await controllerModule();
  const states = [];
  const captures = [];
  const saves = [];
  const sourceRecord = source();
  const before = JSON.stringify(sourceRecord);
  const controller = createCutterController({
    capture: async (payload) => { captures.push(payload); return { snapshotAssetId: "snapshot-1", thumbnailAssetId: "thumb-1" }; },
    save: async (payload) => { saves.push(payload); return { id: "material-1" }; },
    onState: (state) => states.push(state.status),
  });
  controller.arm(sourceRecord);
  await drawRectangle(controller);
  assert.equal(controller.getState().status, "closed");
  controller.preview();
  const first = controller.confirm();
  const second = controller.confirm();
  assert.equal(first, second, "double confirmation must reuse the active commit");
  const saved = await first;
  assert.equal(saved.id, "material-1");
  assert.equal(controller.getState().status, "saved");
  assert.equal(captures.length, 1);
  assert.equal(saves.length, 1);
  assert.equal(Object.isFrozen(captures[0]), true);
  assert.equal(Object.isFrozen(captures[0].normalizedPath), true);
  assert.equal(captures[0].sourceDocumentId, "source-1");
  assert.equal(captures[0].sourcePage, 3);
  assert.equal(JSON.stringify(sourceRecord), before, "cutting must not mutate the source record");
  assert.deepEqual(states.filter((status, index) => status !== states[index - 1]), ["armed", "drawing", "closed", "preview", "committing", "saved"]);
});

test("cancel, redraw, pointer capture loss, and invalid paths never save source content", async () => {
  const { createCutterController } = await controllerModule();
  let saves = 0;
  const controller = createCutterController({ capture: async () => ({}), save: async () => { saves += 1; } });
  controller.arm(source());
  controller.pointerDown(event(10, 10), transform());
  controller.pointerMove(event(20, 10), transform());
  controller.pointerCancel(event(20, 10));
  assert.equal(controller.getState().status, "armed");
  controller.pointerDown(event(10, 10), transform());
  controller.pointerMove(event(20, 10), transform());
  controller.pointerUp(event(20, 15), transform());
  assert.equal(controller.getState().status, "armed");
  assert.ok(controller.getState().validationCode);
  assert.equal(saves, 0);
  await drawRectangle(controller);
  controller.preview();
  controller.redraw();
  assert.equal(controller.getState().status, "armed");
  controller.cancel();
  assert.equal(controller.getState().status, "idle");
  assert.equal(saves, 0);
});

test("Enter confirms, Escape cancels, errors return to preview, and retry can save", async () => {
  const { createCutterController } = await controllerModule();
  let attempts = 0;
  const controller = createCutterController({
    capture: async () => ({ snapshotAssetId: "snapshot-1" }),
    save: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary upload failure");
      return { id: "material-2" };
    },
  });
  controller.arm(source());
  await drawRectangle(controller);
  controller.preview();
  await assert.rejects(controller.keyDown({ key: "Enter" }), /temporary upload failure/);
  assert.equal(controller.getState().status, "preview");
  assert.match(controller.getState().error, /temporary upload failure/);
  await controller.confirm();
  assert.equal(controller.getState().status, "saved");
  controller.arm(source());
  assert.equal(controller.keyDown({ key: "Escape" }), true);
  assert.equal(controller.getState().status, "idle");
  controller.dispose();
  assert.throws(() => controller.arm(source()), /disposed/);
});

test("rectangle mode derives a stable closed source path from two pointer corners", async () => {
  const { createCutterController } = await controllerModule();
  const controller = createCutterController();
  controller.arm(source(), { mode: "rectangle" });
  controller.pointerDown(event(10, 20), transform());
  controller.pointerMove(event(150, 120), transform());
  controller.pointerUp(event(150, 120), transform());
  const state = controller.getState();
  assert.equal(state.status, "closed");
  assert.equal(state.mode, "rectangle");
  assert.deepEqual(state.closedPath, [[10, 20], [150, 20], [150, 120], [10, 120], [10, 20]]);
  assert.deepEqual(state.sourceBounds, { x: 10, y: 20, width: 140, height: 100 });
});

test("notebook handoff requires a durable saved clip and never uses a blob URL", async () => {
  const { createNotebookHandoff } = await controllerModule();
  const handoff = createNotebookHandoff({
    id: "clip-1",
    sourceDocumentId: "source-1",
    sourceLocator: { href: "material-reader.html?id=source-1&page=3" },
    snapshotBlob: new Blob(["saved"], { type: "image/png" }),
    createdAt: "2026-08-11T00:00:00.000Z",
  });
  assert.equal(handoff.clipId, "clip-1");
  assert.match(handoff.href, /^\.\/workspace\.html\?panel=materials&clip=clip-1$/);
  assert.doesNotMatch(handoff.href, /blob:/);
  assert.throws(() => createNotebookHandoff({ id: "clip-2" }), /durable/);
});
