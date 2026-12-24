const assert = require("node:assert/strict");
const test = require("node:test");

const {
  normalizeTheme,
  normalizeMotionPreference,
  resolveMotionPreference,
  createThemeController,
} = require("../theme.js");

function createEnvironment(saved = {}, media = {}) {
  const values = new Map(Object.entries(saved));
  const attributes = new Map();
  const buttons = [];
  const events = [];
  const themeColor = {
    content: "",
    setAttribute(name, value) { if (name === "content") this.content = value; },
  };
  const documentElement = {
    dataset: {},
    style: {},
    setAttribute(name, value) { attributes.set(name, value); },
  };
  const document = {
    documentElement,
    readyState: "complete",
    querySelectorAll() { return buttons; },
    querySelector(selector) { return selector === 'meta[name="theme-color"]' ? themeColor : null; },
    dispatchEvent(event) { events.push(event); },
    addEventListener() {},
  };
  const environment = {
    document,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    },
    localStorage: {
      getItem(key) { return values.get(key) || null; },
      setItem(key, value) { values.set(key, value); },
    },
    matchMedia(query) {
      return {
        matches: Boolean(media[query]),
        addEventListener() {},
      };
    },
    addEventListener() {},
    values,
    attributes,
    events,
    themeColor,
  };
  return environment;
}

test("theme and motion values normalize to approved enums", () => {
  assert.equal(normalizeTheme("dark"), "dark");
  assert.equal(normalizeTheme("light"), "light");
  assert.equal(normalizeTheme("sepia"), "");
  assert.equal(normalizeMotionPreference("full"), "full");
  assert.equal(normalizeMotionPreference("reduced"), "reduced");
  assert.equal(normalizeMotionPreference("system"), "system");
  assert.equal(normalizeMotionPreference("fast"), "system");
});

test("system motion resolves through prefers-reduced-motion", () => {
  assert.equal(resolveMotionPreference("system", () => ({ matches: true })), "reduced");
  assert.equal(resolveMotionPreference("system", () => ({ matches: false })), "full");
  assert.equal(resolveMotionPreference("full", () => ({ matches: true })), "full");
});

test("controller restores saved theme and motion values", () => {
  const environment = createEnvironment({ shuliTheme: "dark", shuliMotion: "reduced" });
  const controller = createThemeController(environment);
  controller.init();
  assert.equal(environment.document.documentElement.dataset.theme, "dark");
  assert.equal(environment.document.documentElement.dataset.motion, "reduced");
});

test("controller persists explicit user choices", () => {
  const environment = createEnvironment();
  const controller = createThemeController(environment);
  controller.init();
  controller.setTheme("dark");
  controller.setMotionPreference("full");
  assert.equal(environment.values.get("shuliTheme"), "dark");
  assert.equal(environment.values.get("shuliMotion"), "full");
  assert.equal(environment.document.documentElement.dataset.theme, "dark");
  assert.equal(environment.document.documentElement.dataset.motion, "full");
});

test("system defaults follow media preferences", () => {
  const environment = createEnvironment({}, {
    "(prefers-color-scheme: dark)": true,
    "(prefers-reduced-motion: reduce)": true,
  });
  const controller = createThemeController(environment);
  controller.init();
  assert.equal(environment.document.documentElement.dataset.theme, "dark");
  assert.equal(environment.document.documentElement.dataset.motion, "reduced");
});

test("controller snapshots and events expose effective user choices", () => {
  const environment = createEnvironment();
  const controller = createThemeController(environment).init();
  environment.events.length = 0;

  controller.setTheme("dark");
  controller.setMotionPreference("reduced");

  assert.deepEqual(controller.getSnapshot(), {
    theme: "dark",
    motionPreference: "reduced",
    motion: "reduced",
  });
  assert.deepEqual(environment.events.map((event) => event.type), [
    "shuli:themechange",
    "shuli:motionchange",
  ]);
  assert.equal(environment.events[0].detail.theme, "dark");
  assert.equal(environment.events[1].detail.motion, "reduced");
  assert.equal(environment.themeColor.content, "#070b16");
});

test("controller initialization is idempotent", () => {
  const environment = createEnvironment();
  const controller = createThemeController(environment);
  assert.equal(controller.init(), controller);
  const eventCount = environment.events.length;
  assert.equal(controller.init(), controller);
  assert.equal(environment.events.length, eventCount);
});
