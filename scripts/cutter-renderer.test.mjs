import assert from "node:assert/strict";
import test from "node:test";

import { boundedOverlayScale } from "../src/reader/cutter-renderer.mjs";

test("ordinary reader overlays retain high-DPI precision", () => {
  assert.equal(boundedOverlayScale({ width: 600, height: 800, devicePixelRatio: 2 }), 2);
});

test("long-document overlays stay below browser texture and memory budgets", () => {
  const scale = boundedOverlayScale({ width: 900, height: 32_000, devicePixelRatio: 2 });
  const backingWidth = Math.ceil(900 * scale);
  const backingHeight = Math.ceil(32_000 * scale);

  assert.ok(backingWidth * backingHeight <= 16 * 1024 * 1024);
  assert.ok(Math.max(backingWidth, backingHeight) <= 16_384);
  assert.ok(scale > 0);
});
