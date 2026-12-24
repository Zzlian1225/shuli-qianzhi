const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const databaseModule = require("../lib/magic-notebook/database");

test("magic notebook uses an isolated WAL database with only magic tables", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-magic-db-"));
  let database;
  try {
    database = databaseModule.openMagicNotebookDatabase({ dataDir: directory });
    assert.equal(database.prepare("PRAGMA user_version").get().user_version, 2);
    assert.equal(String(database.prepare("PRAGMA journal_mode").get().journal_mode).toLowerCase(), "wal");
    assert.equal(database.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    const names = new Set(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
    ["magic_notebooks", "magic_pages", "magic_objects", "magic_transactions", "magic_transaction_batches", "magic_notebook_sync", "magic_assets"].forEach((name) => assert.ok(names.has(name), name));
    assert.equal(names.has("journals"), false);
    assert.equal(names.has("journal_objects"), false);
    assert.equal(databaseModule.magicNotebookDatabaseHealth(database).ok, true);
  } finally {
    if (database) databaseModule.closeMagicNotebookDatabase(database);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("magic database path cannot escape its configured data directory", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-magic-path-"));
  try {
    assert.throws(() => databaseModule.openMagicNotebookDatabase({ dataDir: directory, filename: path.join(directory, "..", "escape.sqlite") }), /inside dataDir/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
