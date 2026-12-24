import assert from "node:assert/strict";
import test from "node:test";
import { renderTimeSand, timeSandModel } from "../src/focus/time-sand.mjs";

test("Time Sand progress and motion follow real timer state", () => {
  assert.deepEqual(
    timeSandModel({ mode: "ready", phase: "focus", remainingMs: 1_500_000, durationMs: 1_500_000 }),
    { state: "ready", progress: 0, flowing: false, palette: "focus" },
  );
  assert.equal(timeSandModel({ mode: "focusing", phase: "focus", remainingMs: 750_000, durationMs: 1_500_000 }).progress, 0.5);
  assert.equal(timeSandModel({ mode: "paused", phase: "focus", remainingMs: 700_000, durationMs: 1_500_000 }).flowing, false);
  assert.equal(timeSandModel({ mode: "resting", phase: "rest", remainingMs: 300_000, durationMs: 300_000 }).palette, "rest");
});

test("Time Sand clamps malformed progress and maps ended phases to one completion state", () => {
  assert.equal(timeSandModel({ mode: "focusing", remainingMs: -20, durationMs: 100 }).progress, 1);
  assert.equal(timeSandModel({ mode: "focusing", remainingMs: 300, durationMs: 100 }).progress, 0);
  assert.equal(timeSandModel({ mode: "focus-ended", phase: "focus", remainingMs: 0, durationMs: 100 }).state, "completed");
  assert.equal(timeSandModel({ mode: "rest-ended", phase: "rest", remainingMs: 0, durationMs: 100 }).state, "completed");
});

test("Time Sand renders semantic SVG layers driven by CSS variables", () => {
  const markup = renderTimeSand(timeSandModel({ mode: "focusing", phase: "focus", remainingMs: 600, durationMs: 1_000 }));
  assert.match(markup, /class="time-sand"/);
  assert.match(markup, /data-time-sand-state="focusing"/);
  assert.match(markup, /--sand-progress:0\.4/);
  assert.match(markup, /--sand-flow:1/);
  assert.match(markup, /--sand-palette:focus/);
  assert.match(markup, /<svg[^>]+viewBox="0 0 260 320"/);
  assert.match(markup, /class="time-sand__upper-sand"/);
  assert.match(markup, /class="time-sand__lower-sand"/);
  assert.match(markup, /class="time-sand__stream"/);
  assert.match(markup, /class="time-sand__rune-orbit"/);
  assert.doesNotMatch(markup, /time-sand__top|time-sand__bottom/);
});
