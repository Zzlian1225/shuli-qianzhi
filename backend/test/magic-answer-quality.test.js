const test = require("node:test");
const assert = require("node:assert/strict");

const { verifyMathAnswer, evaluateSafeExpression } = require("../lib/magic-notebook/answer-quality");

function answer(overrides = {}) {
  return {
    conclusion: "x = 2",
    steps: [
      { title: "移项", content: "由 2x + 1 = 5 得 2x = 4。" },
      { title: "求解", content: "所以 x = 2。" },
    ],
    verification: { status: "verified", summary: "代回成立。" },
    mathChecks: [
      { kind: "arithmetic", expression: "2 + 3 * 4", expected: 14 },
      { kind: "equation", expression: "2*x + 1", variables: { x: 2 }, expected: 5 },
      { kind: "derivative", expression: "x^2", variable: "x", at: 2, expected: 4, tolerance: 0.001 },
    ],
    ...overrides,
  };
}

test("safe arithmetic supports functions and variables without JavaScript evaluation", () => {
  assert.equal(evaluateSafeExpression("2 + 3 * 4"), 14);
  assert.ok(Math.abs(evaluateSafeExpression("sin(pi / 2) + x^2", { x: 3 }) - 10) < 1e-9);
  assert.throws(() => evaluateSafeExpression("process.exit(1)"), /unsupported|token/);
  assert.throws(() => evaluateSafeExpression("1; 2"), /token/);
});

test("verified arithmetic, substitution, and derivative checks pass with explicit evidence", () => {
  const result = verifyMathAnswer({ promptText: "解方程 2x+1=5", answer: answer() });
  assert.equal(result.ok, true);
  assert.equal(result.checks.length, 3);
  assert.equal(result.checks.every((check) => check.ok), true);
  assert.deepEqual(result.warnings, []);
});

test("wrong numeric evidence, unsafe structure, and excessive length fail closed", () => {
  const wrong = verifyMathAnswer({ promptText: "计算", answer: answer({ mathChecks: [{ kind: "arithmetic", expression: "2+2", expected: 5 }] }) });
  assert.equal(wrong.ok, false);
  assert.ok(wrong.checks.some((check) => check.ok === false));

  assert.equal(verifyMathAnswer({ promptText: "证明", answer: answer({ conclusion: "<script>alert(1)</script>" }) }).ok, false);
  assert.equal(verifyMathAnswer({ promptText: "证明", answer: answer({ steps: [{ title: "证明", content: "长".repeat(501) }] }) }).ok, false);
});

test("proof answers disclose that deterministic verification is incomplete", () => {
  const proof = answer({
    conclusion: "命题成立",
    steps: [{ title: "证明", content: "由单调有界定理可得该数列收敛。" }],
    verification: { status: "warning", summary: "证明依赖定理条件核验。" },
    mathChecks: [],
  });
  const result = verifyMathAnswer({ promptText: "证明该数列收敛", answer: proof });
  assert.equal(result.ok, true);
  assert.ok(result.warnings.some((warning) => warning.code === "proof-not-deterministically-verified"));
});
