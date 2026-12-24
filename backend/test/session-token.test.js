const assert = require("node:assert/strict");
const test = require("node:test");

const { signSession, verifySession } = require("../lib/session-token");

test("session tokens round-trip signed user payloads", () => {
  const secret = "unit-test-secret-with-enough-length";
  const token = signSession({ email: "admin@example.com", role: "admin" }, secret, 3600);
  const payload = verifySession(token, secret);

  assert.equal(payload.email, "admin@example.com");
  assert.equal(payload.role, "admin");
  assert.ok(payload.expiresAt > Date.now());
});

test("session tokens reject tampering", () => {
  const secret = "unit-test-secret-with-enough-length";
  const token = signSession({ email: "user@example.com", role: "user" }, secret, 3600);
  const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;

  assert.throws(() => verifySession(tampered, secret), /invalid session/i);
});

test("expired session tokens are rejected", () => {
  const secret = "unit-test-secret-with-enough-length";
  const token = signSession({ email: "user@example.com", role: "user" }, secret, -1);

  assert.throws(() => verifySession(token, secret), /expired/i);
});
