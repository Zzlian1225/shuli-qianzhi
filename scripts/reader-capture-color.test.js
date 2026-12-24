const assert = require("node:assert/strict");
const test = require("node:test");

const loadModule = () => import("../src/reader/capture-color.mjs");

test("modern computed colors are serialized to html2canvas-safe rgb values", async () => {
  const { normalizeCaptureStyleValue } = await loadModule();

  assert.equal(normalizeCaptureStyleValue("color(srgb 0.2 0.4 0.6)"), "rgb(51 102 153)");
  assert.equal(normalizeCaptureStyleValue("color(srgb 1 0.5 0 / 0.25)"), "rgb(255 128 0 / 0.25)");
  assert.equal(
    normalizeCaptureStyleValue("linear-gradient(color(srgb 0.1 0.2 0.3), color(srgb 0.9 0.8 0.7))"),
    "linear-gradient(rgb(26 51 77), rgb(230 204 179))",
  );
});

test("unsupported wide-gamut functions use a deterministic safe fallback", async () => {
  const { normalizeCaptureStyleValue } = await loadModule();

  assert.equal(normalizeCaptureStyleValue("oklab(0.7 0.1 0.1)", { fallback: "rgb(17 34 51)" }), "rgb(17 34 51)");
  assert.equal(normalizeCaptureStyleValue("none"), "none");
});
