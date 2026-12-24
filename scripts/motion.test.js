const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { motionDuration, normalizeMotionEffect, shouldActivateMotion } = require("../motion.js");

test("motion effects normalize to the approved semantic set", () => {
  for (const effect of ["hover-ripple", "orbit-turn", "press", "select-trace", "loading-flow", "complete-burst"]) {
    assert.equal(normalizeMotionEffect(effect), effect);
  }
  assert.equal(normalizeMotionEffect("space-ripple"), "none");
  assert.equal(normalizeMotionEffect("orbit"), "none");
  assert.equal(normalizeMotionEffect("sparkles"), "none");
});

test("approved motion effects are input-aware", () => {
  assert.equal(shouldActivateMotion({ effect: "hover-ripple", motion: "standard", pointerType: "mouse", elapsedMs: 0 }), true);
  assert.equal(shouldActivateMotion({ effect: "hover-ripple", motion: "standard", pointerType: "touch", elapsedMs: 0 }), false);
  assert.equal(shouldActivateMotion({ effect: "orbit-turn", motion: "standard", pointerType: "pen", elapsedMs: 500 }), false);
  assert.equal(shouldActivateMotion({ effect: "press", motion: "standard", pointerType: "touch", elapsedMs: 0 }), true);
  assert.equal(shouldActivateMotion({ effect: "select-trace", motion: "standard", pointerType: "keyboard", elapsedMs: 0 }), true);
  assert.equal(shouldActivateMotion({ effect: "complete-burst", motion: "reduced", pointerType: "keyboard", elapsedMs: 0 }), false);
});

test("every approved motion stays inside the bounded interaction window", () => {
  for (const effect of ["hover-ripple", "orbit-turn", "press", "select-trace", "loading-flow", "complete-burst"]) {
    assert.ok(motionDuration(effect) >= 80);
    assert.ok(motionDuration(effect) <= 620);
  }
  assert.equal(motionDuration("unknown"), 0);
});

test("primary navigation, notebook, reader, and async save surfaces use semantic effects", () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const index = read("index.html");
  const notebook = read("magic-notebook.html");
  const notebookRuntime = read("src/magic-notebook/main.mjs");
  const reader = read("material-reader.html");
  const pages = [index, notebook, reader, read("bounty.html"), read("material-submit.html")].join("\n");

  assert.match(index, /data-primary-nav="home" data-motion-effect="hover-ripple"/);
  assert.match(index, /data-courier-satellite="timer" data-motion-effect="orbit-turn"/);
  assert.match(notebook, /data-tool="select" data-motion-effect="select-trace"/);
  assert.match(notebook, /data-selection-action="group" data-motion-effect="press"/);
  assert.match(notebookRuntime, /dataset\.motionEffect = "loading-flow"/);
  assert.match(notebookRuntime, /dataset\.motionEffect = "complete-burst"/);
  assert.match(reader, /data-cut-mode="freehand" data-motion-effect="select-trace"/);
  assert.match(reader, /id="readerCutter"[^>]+data-motion-effect="press"/);
  assert.doesNotMatch(pages, /data-motion-effect="(?:space-ripple|orbit)"/);
});
