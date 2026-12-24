const assert = require("node:assert/strict");
const test = require("node:test");

const { hashPassword, verifyPassword } = require("../lib/password");

test("hashPassword stores a salted pbkdf2 password that verifies", async () => {
  const hash = await hashPassword("correct horse battery staple");

  assert.match(hash, /^pbkdf2_sha256\$/);
  assert.equal(await verifyPassword("correct horse battery staple", hash), true);
  assert.equal(await verifyPassword("wrong password", hash), false);
});

test("hashPassword rejects short passwords", async () => {
  await assert.rejects(() => hashPassword("12345"), /at least 6/i);
});
