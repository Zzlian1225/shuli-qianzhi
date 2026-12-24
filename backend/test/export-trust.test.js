const assert = require("node:assert/strict");
const test = require("node:test");

const { canExportQuestions, deriveTrustLevel, createExportAuditEntry } = require("../lib/trust");

test("ordinary new users cannot export bulk exbook data", () => {
  const decision = canExportQuestions({ role: "user", trustLevel: "new", questionCount: 10, format: "exbook" });
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /信任等级/);
});

test("known users can export limited watermarked sets", () => {
  const decision = canExportQuestions({ role: "user", trustLevel: "known", questionCount: 12, format: "exbook" });
  assert.equal(decision.allowed, true);
  assert.equal(decision.watermark, true);
  assert.equal(decision.maxQuestions, 20);
});

test("trusted users can export up to eighty questions", () => {
  const decision = canExportQuestions({ role: "user", trustLevel: "trusted", questionCount: 80, format: "exbook" });
  assert.equal(decision.allowed, true);
  assert.equal(decision.watermark, true);
  assert.equal(decision.maxQuestions, 80);
});

test("trusted users cannot export more than eighty questions", () => {
  const decision = canExportQuestions({ role: "user", trustLevel: "trusted", questionCount: 81, format: "exbook" });
  assert.equal(decision.allowed, false);
  assert.equal(decision.maxQuestions, 80);
});

test("admins can export full sets without watermark requirement", () => {
  const decision = canExportQuestions({ role: "admin", trustLevel: "admin", questionCount: 500, format: "exbook" });
  assert.equal(decision.allowed, true);
  assert.equal(decision.watermark, false);
});

test("trust level derives from role and contribution history", () => {
  assert.equal(deriveTrustLevel({ role: "admin" }), "admin");
  assert.equal(deriveTrustLevel({ role: "user", accountAgeDays: 10, approvedContributions: 0 }), "known");
  assert.equal(deriveTrustLevel({ role: "user", accountAgeDays: 30, approvedContributions: 2 }), "trusted");
});

test("audit entries include actor, scope, format, count, and watermark", () => {
  const entry = createExportAuditEntry({
    user: { email: "student@example.com", role: "user" },
    questionIds: ["q1", "q2"],
    format: "exbook",
    decision: { allowed: true, watermark: true },
    now: "2026-07-04T12:00:00.000Z",
  });
  assert.equal(entry.email, "student@example.com");
  assert.equal(entry.role, "user");
  assert.equal(entry.format, "exbook");
  assert.equal(entry.questionCount, 2);
  assert.equal(entry.watermark, true);
  assert.equal(entry.exportedAt, "2026-07-04T12:00:00.000Z");
  assert.deepEqual(entry.questionIds, ["q1", "q2"]);
});

test("question exports require a positive finite integer question count", () => {
  const invalidCounts = [undefined, Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 1.5, "12"];

  for (const format of ["exbook", "word"]) {
    for (const questionCount of invalidCounts) {
      const decision = canExportQuestions({ role: "admin", trustLevel: "admin", questionCount, format });
      assert.equal(decision.allowed, false, `${format} should block count ${String(questionCount)}`);
      assert.match(decision.reason, /题目数量/);
    }
  }
});

test("unknown export formats are blocked", () => {
  const decision = canExportQuestions({ role: "admin", trustLevel: "admin", questionCount: 1, format: "pdf" });
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /导出格式/);
});

test("personal record exports are allowed separately from question export quotas", () => {
  const decision = canExportQuestions({ role: "user", trustLevel: "new", format: "personal-record" });
  assert.equal(decision.allowed, true);
  assert.equal(decision.watermark, true);
  assert.equal(decision.questionExport, false);
  assert.equal(decision.maxQuestions, Infinity);
});

test("trust derivation sanitizes invalid numeric history", () => {
  assert.equal(deriveTrustLevel({ role: "user", accountAgeDays: -10, approvedContributions: Number.NaN }), "new");
  assert.equal(deriveTrustLevel({ role: "admin", accountAgeDays: -10, approvedContributions: Number.NaN }), "admin");
});

test("trust derivation ignores numeric strings", () => {
  assert.equal(deriveTrustLevel({ role: "user", accountAgeDays: "30", approvedContributions: "2" }), "new");

  const decision = canExportQuestions({
    role: "user",
    accountAgeDays: "30",
    approvedContributions: "2",
    questionCount: 80,
    format: "exbook",
  });

  assert.equal(decision.allowed, false);
  assert.equal(decision.trustLevel, "new");
});

test("audit entries sanitize ids, format, role, and watermark", () => {
  const entry = createExportAuditEntry({
    user: { email: 123, role: "owner" },
    questionIds: [" q1 ", 42, null, undefined, "", { id: "q3" }],
    format: 27,
    decision: { allowed: true, watermark: 1 },
    now: 100,
  });

  assert.equal(entry.email, "");
  assert.equal(entry.role, "user");
  assert.equal(entry.format, "");
  assert.equal(entry.questionCount, 2);
  assert.equal(entry.watermark, true);
  assert.deepEqual(entry.questionIds, ["q1", "42"]);
});
