const assert = require("node:assert/strict");
const test = require("node:test");

async function layoutModule() {
  return import("../src/reader/layout-state.mjs");
}

test("reader layout normalizes durable visibility, zoom, and width", async () => {
  const { normalizeReaderLayout } = await layoutModule();
  assert.deepEqual(normalizeReaderLayout(), {
    tocVisible: true,
    preferredTocVisible: true,
    focusMode: false,
    zoom: 1,
    widthMode: "comfortable",
    settingsOpen: false,
  });
  assert.deepEqual(normalizeReaderLayout({ tocVisible: false, preferredTocVisible: false, focusMode: true, zoom: 9, widthMode: "invalid", settingsOpen: true }), {
    tocVisible: false,
    preferredTocVisible: false,
    focusMode: true,
    zoom: 3,
    widthMode: "comfortable",
    settingsOpen: false,
  });
  assert.equal(normalizeReaderLayout({ tocOpen: false }).preferredTocVisible, false, "legacy tocOpen is migrated");
});

test("focus mode temporarily hides chrome and restores the preferred toc choice", async () => {
  const { reduceReaderLayout, visibleReaderLayout } = await layoutModule();
  let state = reduceReaderLayout(undefined, { type: "focus.toggle" });
  assert.deepEqual(visibleReaderLayout(state), { toc: false, hero: false, settings: false });
  assert.equal(state.preferredTocVisible, true);
  state = reduceReaderLayout(state, { type: "focus.toggle" });
  assert.equal(state.tocVisible, true);
  state = reduceReaderLayout(state, { type: "toc.toggle" });
  state = reduceReaderLayout(state, { type: "focus.toggle" });
  state = reduceReaderLayout(state, { type: "focus.toggle" });
  assert.equal(state.tocVisible, false);
  assert.equal(state.preferredTocVisible, false);
});

test("layout store persists durable choices and publishes immutable snapshots", async () => {
  const { createReaderLayoutStore } = await layoutModule();
  const writes = [];
  const store = createReaderLayoutStore({ persist: (value) => writes.push(value) });
  const states = [];
  store.subscribe((state) => states.push(state));
  store.dispatch({ type: "toc.toggle" });
  store.dispatch({ type: "zoom.set", value: 1.5 });
  store.dispatch({ type: "width.set", value: "wide" });
  store.dispatch({ type: "settings.toggle" });
  assert.equal(Object.isFrozen(store.snapshot()), true);
  assert.deepEqual(store.snapshot(), { tocVisible: false, preferredTocVisible: false, focusMode: false, zoom: 1.5, widthMode: "wide", settingsOpen: true });
  assert.deepEqual(writes.at(-1), { tocVisible: false, preferredTocVisible: false, focusMode: false, zoom: 1.5, widthMode: "wide" });
  assert.equal(states.length, 4);
});
