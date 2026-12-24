const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const MAGIC_SCHEMA_VERSION = 2;
const closed = new WeakSet();

const SCHEMA = String.raw`
CREATE TABLE IF NOT EXISTS magic_notebooks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS magic_pages (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES magic_notebooks(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  order_index INTEGER NOT NULL CHECK (order_index >= 0),
  size_name TEXT NOT NULL,
  orientation TEXT NOT NULL CHECK (orientation IN ('portrait','landscape')),
  width REAL NOT NULL CHECK (width > 0),
  height REAL NOT NULL CHECK (height > 0),
  template_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(template_json)),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner_id, notebook_id, order_index)
);
CREATE TABLE IF NOT EXISTS magic_objects (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES magic_notebooks(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL REFERENCES magic_pages(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  type TEXT NOT NULL,
  bounds_json TEXT NOT NULL CHECK (json_valid(bounds_json)),
  transform_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(transform_json)),
  style_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(style_json)),
  content_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_json)),
  z_index REAL NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS magic_transactions (
  id TEXT NOT NULL,
  notebook_id TEXT NOT NULL REFERENCES magic_notebooks(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  result_revision INTEGER NOT NULL CHECK (result_revision >= 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY(owner_id, notebook_id, id)
);
CREATE TABLE IF NOT EXISTS magic_assets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(owner_id, sha256, kind)
);
CREATE INDEX IF NOT EXISTS idx_magic_notebooks_owner ON magic_notebooks(owner_id, deleted_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_magic_pages_order ON magic_pages(owner_id, notebook_id, order_index);
CREATE INDEX IF NOT EXISTS idx_magic_objects_page ON magic_objects(owner_id, page_id, z_index);
CREATE INDEX IF NOT EXISTS idx_magic_transactions_notebook ON magic_transactions(owner_id, notebook_id, created_at);
`;

const SYNC_SCHEMA = String.raw`
CREATE TABLE IF NOT EXISTS magic_transaction_batches (
  id TEXT NOT NULL,
  notebook_id TEXT NOT NULL REFERENCES magic_notebooks(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  first_sequence INTEGER NOT NULL CHECK (first_sequence >= 1),
  last_sequence INTEGER NOT NULL CHECK (last_sequence >= first_sequence),
  request_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  result_revision INTEGER NOT NULL CHECK (result_revision >= 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY(owner_id, notebook_id, id),
  UNIQUE(owner_id, notebook_id, first_sequence)
);
CREATE TABLE IF NOT EXISTS magic_notebook_sync (
  notebook_id TEXT NOT NULL REFERENCES magic_notebooks(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  last_sequence INTEGER NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(owner_id, notebook_id)
);
CREATE INDEX IF NOT EXISTS idx_magic_batches_sequence ON magic_transaction_batches(owner_id, notebook_id, first_sequence);
`;

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function runMagicTransaction(database, callback) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = callback(database);
    if (result?.then) throw new TypeError("magic database transactions must be synchronous");
    database.exec("COMMIT");
    return result;
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch { /* original error wins */ }
    throw error;
  }
}

function openMagicNotebookDatabase({ dataDir, filename = "magic-notebook.sqlite" } = {}) {
  if (!dataDir) throw new TypeError("dataDir is required");
  const root = path.resolve(dataDir);
  const target = path.isAbsolute(filename) ? path.resolve(filename) : path.resolve(root, filename);
  if (!inside(root, target)) throw new RangeError("magic notebook database path must stay inside dataDir");
  fs.mkdirSync(root, { recursive: true });
  const database = new DatabaseSync(target, { timeout: 5_000 });
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    database.exec("PRAGMA journal_mode = WAL");
    database.exec("PRAGMA foreign_keys = ON");
    const version = Number(database.prepare("PRAGMA user_version").get().user_version);
    if (version > MAGIC_SCHEMA_VERSION) throw new Error(`Magic notebook schema ${version} is newer than supported`);
    if (version < 1) runMagicTransaction(database, () => { database.exec(SCHEMA); database.exec("PRAGMA user_version = 1"); });
    if (version < 2) runMagicTransaction(database, () => { database.exec(SYNC_SCHEMA); database.exec("PRAGMA user_version = 2"); });
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function magicNotebookDatabaseHealth(database) {
  const integrity = String(Object.values(database.prepare("PRAGMA integrity_check").get())[0]);
  const journalMode = String(Object.values(database.prepare("PRAGMA journal_mode").get())[0]).toLowerCase();
  const foreignKeys = Number(Object.values(database.prepare("PRAGMA foreign_keys").get())[0]) === 1;
  const schemaVersion = Number(database.prepare("PRAGMA user_version").get().user_version);
  return { ok: integrity.toLowerCase() === "ok" && journalMode === "wal" && foreignKeys && schemaVersion === MAGIC_SCHEMA_VERSION, integrity, journalMode, foreignKeys, schemaVersion };
}

function closeMagicNotebookDatabase(database) {
  if (!database || closed.has(database)) return;
  closed.add(database);
  database.close();
}

module.exports = { MAGIC_SCHEMA_VERSION, openMagicNotebookDatabase, closeMagicNotebookDatabase, magicNotebookDatabaseHealth, runMagicTransaction };
