import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/tools/function-sampler.mjs").catch(() => ({}));
const { compileMathExpression, sampleFunction } = module;

test("restricted expressions evaluate approved arithmetic and functions", () => {
  assert.equal(typeof compileMathExpression, "function", "function compiler must be implemented");
  const compiled = compileMathExpression("sin(x)^2 + cos(x)^2 + sqrt(abs(x))");
  assert.ok(Math.abs(compiled(-4) - 3) < 1e-10);
  assert.equal(compileMathExpression("2^3^2")(0), 512);
  assert.equal(compileMathExpression("-x + exp(0)")(3), -2);
});

test("parser rejects code-like syntax and oversized or unapproved identifiers", () => {
  for (const source of ["x.constructor", "globalThis", "x = 2", "sin.constructor(x)", "alert(x)", "x;1", "pow(x,2)"]) {
    assert.throws(() => compileMathExpression(source), /expression|token|identifier|syntax|function/i, source);
  }
  assert.throws(() => compileMathExpression("x".repeat(241)), /240|length/i);
});

test("function sampler splits around discontinuities and never emits non-finite points", () => {
  assert.equal(typeof sampleFunction, "function", "function sampler must be implemented");
  const segments = sampleFunction({ expression: "1/x", domain: [-2, 2], range: [-5, 5], width: 400, height: 240, samples: 800 });
  assert.ok(segments.length >= 2);
  assert.equal(segments.some((segment) => segment.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))), false);
  assert.equal(segments.every((segment) => segment.length >= 2), true);
});
