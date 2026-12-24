const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const READER_SCHEMA_VERSION = 1;
const MAX_RECORDS_PER_ACCOUNT = 500;
const closed = new WeakSet();

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function runReaderTransaction(database, callback) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = callback(database);
    database.exec("COMMIT");
    return result;
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch { /* preserve original error */ }
    throw error;
  }
}

function openReaderRecordsDatabase({ dataDir, filename = "reader.sqlite" } = {}) {
  if (!dataDir) throw new TypeError("dataDir is required");
  const root = path.resolve(dataDir);
  const target = path.isAbsolute(filename) ? path.resolve(filename) : path.resolve(root, filename);
  if (!inside(root, target)) throw new RangeError("reader database path must stay inside dataDir");
  fs.mkdirSync(root, { recursive: true });
  const database = new DatabaseSync(target, { timeout: 5_000 });
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    database.exec("PRAGMA journal_mode = WAL");
    database.exec("PRAGMA foreign_keys = ON");
    const version = Number(database.prepare("PRAGMA user_version").get().user_version);
    if (version > READER_SCHEMA_VERSION) throw new Error(`Reader schema ${version} is newer than supported`);
    if (version < 1) runReaderTransaction(database, () => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS reader_records (
          owner_email TEXT NOT NULL,
          id TEXT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('annotation','position')),
          material_id TEXT NOT NULL,
          anchor_json TEXT NOT NULL CHECK (json_valid(anchor_json)),
          body TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL DEFAULT '',
          version INTEGER NOT NULL CHECK (version >= 1),
          updated_at TEXT NOT NULL,
          deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0,1)),
          mutation_id TEXT NOT NULL,
          PRIMARY KEY(owner_email, id)
        );
        CREATE INDEX IF NOT EXISTS idx_reader_records_owner_material
          ON reader_records(owner_email, material_id, updated_at, id);
        CREATE TABLE IF NOT EXISTS reader_mutations (
          owner_email TEXT NOT NULL,
          record_id TEXT NOT NULL,
          mutation_id TEXT NOT NULL,
          request_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY(owner_email, record_id, mutation_id)
        );
        PRAGMA user_version = 1;
      `);
    });
    database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_reader_mutations_owner_id ON reader_mutations(owner_email, mutation_id)");
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function readerRecordsDatabaseHealth(database) {
  const integrity = String(Object.values(database.prepare("PRAGMA integrity_check").get())[0]);
  const journalMode = String(Object.values(database.prepare("PRAGMA journal_mode").get())[0]).toLowerCase();
  const foreignKeys = Number(Object.values(database.prepare("PRAGMA foreign_keys").get())[0]) === 1;
  const schemaVersion = Number(database.prepare("PRAGMA user_version").get().user_version);
  return {
    ok: integrity.toLowerCase() === "ok" && journalMode === "wal" && foreignKeys && schemaVersion === READER_SCHEMA_VERSION,
    integrity, journalMode, foreignKeys, schemaVersion,
  };
}

function closeReaderRecordsDatabase(database) {
  if (!database || closed.has(database)) return;
  closed.add(database);
  database.close();
}

function readerRecordHash(input) {
  return createHash("sha256").update(JSON.stringify({
    baseVersion: input.baseVersion,
    mutationId: input.mutationId,
    kind: input.kind,
    materialId: input.materialId,
    anchor: input.anchor,
    body: input.body,
    title: input.title,
    deleted: input.deleted,
  })).digest("hex");
}

function publicReaderRecord(row) {
  if (!row) return null;
  let anchor = null;
  try { anchor = JSON.parse(row.anchor_json); } catch { /* never expose a malformed row */ }
  return {
    id: row.id,
    kind: row.kind,
    materialId: row.material_id,
    anchor,
    body: row.deleted ? "" : row.body,
    title: row.deleted ? "" : row.title,
    version: row.version,
    updatedAt: row.updated_at,
    deleted: Boolean(row.deleted),
    mutationId: row.mutation_id,
  };
}

function normalizedAnchor(anchor) {
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) return null;
  if (anchor.schemaVersion !== 1 || typeof anchor.materialId !== "string" || !anchor.materialId || anchor.materialId.length > 256) return null;
  if (typeof anchor.revision !== "string" || !/^[a-f0-9]{64}$/.test(anchor.revision)) return null;
  if (typeof anchor.blockId !== "string" || !anchor.blockId || anchor.blockId.length > 256) return null;
  if (typeof anchor.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(anchor.fingerprint)) return null;
  if (!Number.isInteger(anchor.occurrences) || anchor.occurrences < 1 || anchor.occurrences > 100000) return null;
  if (typeof anchor.offset !== "number" || !Number.isFinite(anchor.offset) || anchor.offset < 0 || anchor.offset > 1) return null;
  if (anchor.quote !== undefined && (typeof anchor.quote !== "string" || anchor.quote.length > 1000)) return null;
  let selection;
  if (anchor.selection !== undefined) {
    const value = anchor.selection;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (!Number.isInteger(value.start) || !Number.isInteger(value.end) || value.start < 0 || value.end <= value.start || value.end > 1000000) return null;
    if (typeof value.text !== "string" || !value.text.trim() || value.text.length > 1000 || value.end - value.start !== value.text.length) return null;
    if (typeof value.prefix !== "string" || value.prefix.length > 64 || typeof value.suffix !== "string" || value.suffix.length > 64) return null;
    selection = { start: value.start, end: value.end, text: value.text, prefix: value.prefix, suffix: value.suffix };
  }
  return {
    schemaVersion: 1,
    materialId: anchor.materialId,
    revision: anchor.revision,
    blockId: anchor.blockId,
    fingerprint: anchor.fingerprint,
    occurrences: anchor.occurrences,
    offset: anchor.offset,
    quote: String(anchor.quote || "").slice(0, 1000),
    ...(selection ? { selection } : {}),
  };
}

function validateReaderMutation(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Object.assign(new Error("Invalid reader record."), { status: 400 });
  if (!Number.isInteger(input.baseVersion) || input.baseVersion < 0) throw Object.assign(new Error("Invalid base version."), { status: 400 });
  const id = String(input.id || "");
  const mutationId = String(input.mutationId || "");
  const kind = String(input.kind || "");
  const materialId = String(input.materialId || "");
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(id) || !/^[A-Za-z0-9_.:-]{1,128}$/.test(mutationId)) throw Object.assign(new Error("Invalid record identity."), { status: 400 });
  if (!/^(annotation|position)$/.test(kind)) throw Object.assign(new Error("Invalid record kind."), { status: 400 });
  if (!/^[^\u0000-\u001f]{1,256}$/.test(materialId)) throw Object.assign(new Error("Invalid material ID."), { status: 400 });
  const anchor = normalizedAnchor(input.anchor);
  if (!anchor || anchor.materialId !== materialId) throw Object.assign(new Error("Invalid source anchor."), { status: 400 });
  if (!input.deleted && input.body !== undefined && typeof input.body !== "string") throw Object.assign(new Error("Invalid record body."), { status: 400 });
  if (!input.deleted && input.title !== undefined && typeof input.title !== "string") throw Object.assign(new Error("Invalid record title."), { status: 400 });
  const body = input.deleted ? "" : String(input.body ?? "");
  const title = input.deleted ? "" : String(input.title ?? "");
  if (typeof input.deleted !== "boolean") throw Object.assign(new Error("Invalid deleted flag."), { status: 400 });
  if (body.length > 5000 || title.length > 300 || /[\u0000]/.test(body) || /[\u0000]/.test(title)) throw Object.assign(new Error("Reader record text is too large."), { status: 400 });
  return { id, baseVersion: input.baseVersion, mutationId, kind, materialId, anchor, body, title, deleted: input.deleted };
}

function createReaderRecordsRepository(database, { ownerEmail, canReadMaterial, clock = () => new Date() } = {}) {
  if (!ownerEmail) throw new TypeError("ownerEmail is required");
  const listRows = (materialId) => database.prepare("SELECT * FROM reader_records WHERE owner_email = ? AND material_id = ? ORDER BY updated_at ASC, id ASC").all(ownerEmail, materialId);
  return {
    list(materialId) { return listRows(materialId).map(publicReaderRecord); },
    async write(input) {
      const mutation = validateReaderMutation(input);
      if (mutation.materialId !== input.anchor.materialId) throw Object.assign(new Error("Anchor material does not match record."), { status: 400 });
      if (!(await canReadMaterial(mutation.materialId))) throw Object.assign(new Error("Material not found."), { status: 404 });
      const currentRow = database.prepare("SELECT * FROM reader_records WHERE owner_email = ? AND id = ?").get(ownerEmail, mutation.id);
      if (currentRow && !(await canReadMaterial(currentRow.material_id))) throw Object.assign(new Error("Material not found."), { status: 404 });
      if (currentRow && currentRow.material_id !== mutation.materialId) throw Object.assign(new Error("A reader record cannot move between materials."), { status: 409, current: publicReaderRecord(currentRow) });
      return runReaderTransaction(database, () => {
        const current = database.prepare("SELECT * FROM reader_records WHERE owner_email = ? AND id = ?").get(ownerEmail, mutation.id);
        const hash = readerRecordHash(mutation);
        const prior = database.prepare("SELECT request_hash FROM reader_mutations WHERE owner_email = ? AND record_id = ? AND mutation_id = ?").get(ownerEmail, mutation.id, mutation.mutationId);
        const mutationOnOtherRecord = database.prepare("SELECT request_hash FROM reader_mutations WHERE owner_email = ? AND mutation_id = ? AND record_id <> ?").get(ownerEmail, mutation.mutationId, mutation.id);
        if (mutationOnOtherRecord) throw Object.assign(new Error("Mutation ID is already used by another record."), { status: 409, current: publicReaderRecord(current) });
        if (prior) {
          if (prior.request_hash !== hash) throw Object.assign(new Error("Mutation ID was reused with different content."), { status: 409, current: publicReaderRecord(current) });
          return { record: publicReaderRecord(current) };
        }
        if (current ? mutation.baseVersion !== current.version : mutation.baseVersion !== 0) {
          throw Object.assign(new Error("Reader record has changed."), { status: 409, current: publicReaderRecord(current) });
        }
        if (!current) {
          const count = Number(database.prepare("SELECT COUNT(*) AS count FROM reader_records WHERE owner_email = ?").get(ownerEmail).count);
          if (count >= MAX_RECORDS_PER_ACCOUNT) throw Object.assign(new Error("Reader record quota exceeded."), { status: 429 });
        }
        const now = new Date(clock()).toISOString();
        const version = current ? current.version + 1 : 1;
        database.prepare(`INSERT INTO reader_records(owner_email,id,kind,material_id,anchor_json,body,title,version,updated_at,deleted,mutation_id)
          VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner_email,id) DO UPDATE SET kind=excluded.kind,material_id=excluded.material_id,anchor_json=excluded.anchor_json,body=excluded.body,title=excluded.title,version=excluded.version,updated_at=excluded.updated_at,deleted=excluded.deleted,mutation_id=excluded.mutation_id`)
          .run(ownerEmail, mutation.id, mutation.kind, mutation.materialId, JSON.stringify(mutation.anchor), mutation.body, mutation.title, version, now, mutation.deleted ? 1 : 0, mutation.mutationId);
        database.prepare("INSERT INTO reader_mutations(owner_email,record_id,mutation_id,request_hash,created_at) VALUES(?,?,?,?,?)")
          .run(ownerEmail, mutation.id, mutation.mutationId, hash, now);
        return { record: publicReaderRecord(database.prepare("SELECT * FROM reader_records WHERE owner_email = ? AND id = ?").get(ownerEmail, mutation.id)) };
      });
    },
  };
}

module.exports = {
  MAX_RECORDS_PER_ACCOUNT,
  READER_SCHEMA_VERSION,
  closeReaderRecordsDatabase,
  createReaderRecordsRepository,
  openReaderRecordsDatabase,
  normalizedAnchor,
  publicReaderRecord,
  readerRecordsDatabaseHealth,
  validateReaderMutation,
};
