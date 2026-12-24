const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { JsonStore } = require("../lib/json-store");

test("JsonStore persists named collections atomically enough for small site data", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-store-"));
  const store = new JsonStore(dir);

  assert.deepEqual(store.read("users", []), []);
  store.write("users", [{ email: "a@example.com", role: "user" }]);

  const reopened = new JsonStore(dir);
  assert.deepEqual(reopened.read("users", []), [{ email: "a@example.com", role: "user" }]);
});
