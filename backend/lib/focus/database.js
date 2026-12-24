const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const FOCUS_SCHEMA_VERSION = 1;
const closed = new WeakSet();

const SCHEMA = String.raw`
CREATE TABLE IF NOT EXISTS focus_operations (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  occurred_at INTEGER NOT NULL CHECK (occurred_at >= 0),
  UNIQUE(user_email, operation_id)
);
CREATE INDEX IF NOT EXISTS idx_focus_operations_user_cursor
  ON focus_operations(user_email, sequence);

CREATE TABLE IF NOT EXISTS focus_tasks (
  user_email TEXT NOT NULL,
  task_id TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  deleted_at INTEGER NOT NULL DEFAULT 0 CHECK (deleted_at >= 0),
  PRIMARY KEY(user_email, task_id)
);
CREATE INDEX IF NOT EXISTS idx_focus_tasks_user_updated
  ON focus_tasks(user_email, updated_at DESC);

CREATE TABLE IF NOT EXISTS focus_sessions (
  user_email TEXT NOT NULL,
  session_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  previous_revision_id TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  deleted_at INTEGER NOT NULL DEFAULT 0 CHECK (deleted_at >= 0),
  PRIMARY KEY(user_email, revision_id)
);
CREATE INDEX IF NOT EXISTS idx_focus_sessions_user_session
  ON focus_sessions(user_email, session_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS focus_tombstones (
  user_email TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  deleted_at INTEGER NOT NULL CHECK (deleted_at >= 0),
  restored_at INTEGER NOT NULL DEFAULT 0 CHECK (restored_at >= 0),
  PRIMARY KEY(user_email, entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS focus_user_cursors (
  user_email TEXT PRIMARY KEY,
  last_cursor INTEGER NOT NULL DEFAULT 0 CHECK (last_cursor >= 0),
  updated_at INTEGER NOT NULL DEFAULT 0 CHECK (updated_at >= 0)
);
`;

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function runFocusTransaction(database, callback) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = callback(database);
    if (result?.then) throw new TypeError("focus database transactions must be synchronous");
    database.exec("COMMIT");
    return result;
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch { /* Preserve the original failure. */ }
    throw error;
  }
}

function openFocusDatabase({ dataDir, filename = "focus.sqlite" } = {}) {
  if (!dataDir) throw new TypeError("dataDir is required");
  const root = path.resolve(dataDir);
  const target = path.isAbsolute(filename) ? path.resolve(filename) : path.resolve(root, filename);
  if (!inside(root, target)) throw new RangeError("focus database path must stay inside dataDir");

  fs.mkdirSync(root, { recursive: true });
  const database = new DatabaseSync(target, { timeout: 5_000 });
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    database.exec("PRAGMA journal_mode = WAL");
    database.exec("PRAGMA foreign_keys = ON");
    const version = Number(database.prepare("PRAGMA user_version").get().user_version);
    if (version > FOCUS_SCHEMA_VERSION) throw new Error(`Focus schema ${version} is newer than supported`);
    if (version < 1) {
      runFocusTransaction(database, () => {
        database.exec(SCHEMA);
        database.exec("PRAGMA user_version = 1");
      });
    }
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function focusDatabaseHealth(database) {
  const integrity = String(Object.values(database.prepare("PRAGMA integrity_check").get())[0]);
  const journalMode = String(Object.values(database.prepare("PRAGMA journal_mode").get())[0]).toLowerCase();
  const foreignKeys = Number(Object.values(database.prepare("PRAGMA foreign_keys").get())[0]) === 1;
  const schemaVersion = Number(database.prepare("PRAGMA user_version").get().user_version);
  return {
    ok: integrity.toLowerCase() === "ok" && journalMode === "wal" && foreignKeys && schemaVersion === FOCUS_SCHEMA_VERSION,
    integrity,
    journalMode,
    foreignKeys,
    schemaVersion,
  };
}

function closeFocusDatabase(database) {
  if (!database || closed.has(database)) return;
  closed.add(database);
  database.close();
}

module.exports = {
  FOCUS_SCHEMA_VERSION,
  openFocusDatabase,
  closeFocusDatabase,
  focusDatabaseHealth,
  runFocusTransaction,
};
