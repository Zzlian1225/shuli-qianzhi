const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

let databaseModule = {};
try { databaseModule = require("../lib/focus/database"); } catch (_) {}

test("focus uses an isolated WAL database with integrity and foreign keys", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-focus-db-"));
  let database;
  try {
    assert.equal(databaseModule.FOCUS_SCHEMA_VERSION, 1);
    database = databaseModule.openFocusDatabase({ dataDir: directory });
    assert.equal(database.prepare("PRAGMA user_version").get().user_version, 1);
    assert.equal(String(database.prepare("PRAGMA journal_mode").get().journal_mode).toLowerCase(), "wal");
    assert.equal(database.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    const names = new Set(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
    ["focus_operations", "focus_tasks", "focus_sessions", "focus_tombstones", "focus_user_cursors"].forEach((name) => assert.ok(names.has(name), name));
    assert.equal(names.has("magic_notebooks"), false);
    assert.deepEqual(databaseModule.focusDatabaseHealth(database), {
      ok: true,
      integrity: "ok",
      journalMode: "wal",
      foreignKeys: true,
      schemaVersion: 1,
    });
  } finally {
    if (database) databaseModule.closeFocusDatabase(database);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("focus database path cannot escape the configured data directory", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-focus-path-"));
  try {
    assert.throws(() => databaseModule.openFocusDatabase({ dataDir: directory, filename: path.join(directory, "..", "escape.sqlite") }), /inside dataDir/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
