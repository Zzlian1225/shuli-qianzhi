const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { normalizedAnchor } = require("./reader-records");
const { stableCommunityNickname } = require("../../community-reviews");

const DISCUSSION_SCHEMA_VERSION = 1;
const PAGE_SIZE = 50;
const MAX_COMMENTS_PER_ACCOUNT = 500;
const MAX_COMMENTS_PER_MATERIAL = 2000;
const MAX_CREATES_PER_MINUTE = 20;
const closed = new WeakSet();

function failure(status, message) { return Object.assign(new Error(message), { status }); }
function transaction(database, callback) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = callback();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch { /* preserve original failure */ }
    throw error;
  }
}

function openReaderDiscussionsDatabase({ dataDir, filename = "reader-discussions.sqlite" } = {}) {
  if (!dataDir) throw new TypeError("dataDir is required");
  const root = path.resolve(dataDir);
  const target = path.resolve(root, filename);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new RangeError("discussion database path must stay inside dataDir");
  fs.mkdirSync(root, { recursive: true });
  const database = new DatabaseSync(target, { timeout: 5000 });
  try {
    database.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    const version = Number(database.prepare("PRAGMA user_version").get().user_version);
    if (version > DISCUSSION_SCHEMA_VERSION) throw new Error(`Discussion schema ${version} is newer than supported`);
    if (version < 1) transaction(database, () => database.exec(`
      CREATE TABLE reader_discussions (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        owner_email TEXT NOT NULL,
        material_id TEXT NOT NULL,
        anchor_json TEXT NOT NULL CHECK(json_valid(anchor_json)),
        revision TEXT NOT NULL,
        block_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        occurrences INTEGER NOT NULL CHECK(occurrences >= 1),
        body TEXT NOT NULL,
        parent_id TEXT REFERENCES reader_discussions(id),
        created_at TEXT NOT NULL,
        created_ms INTEGER NOT NULL,
        request_hash TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1))
      );
      CREATE INDEX idx_reader_discussions_material ON reader_discussions(material_id, deleted, sequence);
      CREATE INDEX idx_reader_discussions_fingerprint ON reader_discussions(material_id, fingerprint, deleted, sequence);
      CREATE INDEX idx_reader_discussions_owner ON reader_discussions(owner_email, created_ms);
      PRAGMA user_version = 1;
    `));
    return database;
  } catch (error) { database.close(); throw error; }
}

function closeReaderDiscussionsDatabase(database) {
  if (!database || closed.has(database)) return;
  closed.add(database);
  database.close();
}

function readerDiscussionsDatabaseHealth(database) {
  const integrity = String(Object.values(database.prepare("PRAGMA integrity_check").get())[0]);
  const journalMode = String(Object.values(database.prepare("PRAGMA journal_mode").get())[0]).toLowerCase();
  const foreignKeys = Number(Object.values(database.prepare("PRAGMA foreign_keys").get())[0]) === 1;
  const schemaVersion = Number(database.prepare("PRAGMA user_version").get().user_version);
  return { ok: integrity.toLowerCase() === "ok" && journalMode === "wal" && foreignKeys && schemaVersion === DISCUSSION_SCHEMA_VERSION,
    integrity, journalMode, foreignKeys, schemaVersion };
}

function validateId(id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id)) throw failure(400, "Invalid discussion ID.");
  return id;
}

function validateDiscussion(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure(400, "Invalid discussion.");
  const id = validateId(input.id);
  if (input.visibility !== "public") throw failure(400, "Publishing requires explicit public visibility.");
  const materialId = input.materialId;
  if (typeof materialId !== "string" || !/^[^\u0000-\u001f]{1,256}$/.test(materialId)) throw failure(400, "Invalid material ID.");
  const anchor = normalizedAnchor(input.anchor);
  if (!anchor || anchor.materialId !== materialId) throw failure(400, "Invalid source anchor.");
  if (typeof input.body !== "string" || !input.body.trim() || input.body.length > 5000 || input.body.includes("\u0000")) throw failure(400, "Discussion text must contain 1 to 5000 characters.");
  const parentId = input.parentId === undefined || input.parentId === null ? null : validateId(input.parentId);
  if (parentId === id) throw failure(400, "A discussion cannot reply to itself.");
  return { id, visibility: "public", materialId, anchor, body: input.body, parentId };
}

function readDiscussionQuery(params, { summary = false } = {}) {
  const single = key => {
    const values = params.getAll(key);
    if (values.length !== 1) throw failure(400, `A single ${key} is required.`);
    return values[0];
  };
  const materialId = single("materialId");
  if (!/^[^\u0000-\u001f]{1,256}$/.test(materialId)) throw failure(400, "Invalid material ID.");
  if (summary) return { materialId };
  const occurrences = single("occurrences");
  if (!/^[1-9][0-9]*$/.test(occurrences)) throw failure(400, "Invalid paragraph occurrences.");
  const anchor = normalizedAnchor({ schemaVersion: 1, materialId, revision: single("revision"), blockId: single("blockId"), fingerprint: single("fingerprint"), occurrences: Number(occurrences), offset: 0 });
  if (!anchor) throw failure(400, "Invalid paragraph anchor.");
  const cursor = params.has("cursor") ? single("cursor") : "0";
  if (!/^(0|[1-9][0-9]*)$/.test(cursor) || !Number.isSafeInteger(Number(cursor))) throw failure(400, "Invalid discussion cursor.");
  return { materialId, anchor, cursor: Number(cursor) };
}

function sameParagraph(row, anchor) {
  return row.material_id === anchor.materialId && row.revision === anchor.revision
    && row.block_id === anchor.blockId && row.fingerprint === anchor.fingerprint;
}

function publicComment(row, user) {
  return { id: row.id, materialId: row.material_id, anchor: JSON.parse(row.anchor_json), body: row.body, parentId: row.parent_id,
    authorName: stableCommunityNickname(row.owner_email), canDelete: user.role === "admin" || row.owner_email === user.email, createdAt: row.created_at };
}

function createReaderDiscussionsRepository(database, { user, canDiscussMaterial, canReadMaterial = canDiscussMaterial, clock = () => new Date() } = {}) {
  if (!user?.email || typeof canDiscussMaterial !== "function" || typeof canReadMaterial !== "function") throw new TypeError("user and material permissions are required");
  const get = id => database.prepare("SELECT * FROM reader_discussions WHERE id = ?").get(id);
  const checkDiscussionAccess = async materialId => {
    if (!(await canDiscussMaterial(materialId))) throw failure(404, "Material not found.");
  };
  return {
    async summary(materialId) {
      await checkDiscussionAccess(materialId);
      const rows = database.prepare(`SELECT anchor_json, COUNT(*) AS count, MAX(occurrences) AS occurrences, MIN(sequence) AS sequence
        FROM reader_discussions WHERE material_id = ? AND deleted = 0
        GROUP BY revision, block_id, fingerprint ORDER BY sequence ASC`).all(materialId);
      return { groups: rows.map(row => {
        const { selection, ...anchor } = JSON.parse(row.anchor_json);
        return { anchor: { ...anchor, occurrences: row.occurrences }, count: row.count };
      }) };
    },
    async list({ materialId, anchor, cursor = 0 }) {
      await checkDiscussionAccess(materialId);
      const rows = database.prepare(`SELECT * FROM reader_discussions
        WHERE material_id = ? AND deleted = 0 AND sequence > ? AND fingerprint = ?
          AND revision = ? AND block_id = ?
        ORDER BY sequence ASC LIMIT ?`).all(materialId, cursor, anchor.fingerprint, anchor.revision, anchor.blockId, PAGE_SIZE + 1);
      const page = rows.slice(0, PAGE_SIZE);
      return { comments: page.map(row => publicComment(row, user)), nextCursor: rows.length > PAGE_SIZE ? String(page.at(-1).sequence) : null };
    },
    async create(input) {
      const value = validateDiscussion(input);
      await checkDiscussionAccess(value.materialId);
      const existing = get(value.id);
      if (existing) await checkDiscussionAccess(existing.material_id);
      if (value.parentId) {
        const parent = get(value.parentId);
        if (parent) await checkDiscussionAccess(parent.material_id);
      }
      return transaction(database, () => {
        const current = get(value.id);
        const hash = createHash("sha256").update(JSON.stringify(value)).digest("hex");
        if (current) {
          if (current.owner_email !== user.email || current.request_hash !== hash) throw failure(409, "Discussion ID is already used.");
          if (current.deleted) throw failure(410, "This discussion has been deleted.");
          return { comment: publicComment(current, user) };
        }
        if (value.parentId) {
          const parent = get(value.parentId);
          if (!parent || parent.deleted) throw failure(404, "Reply target not found.");
          if (!sameParagraph(parent, value.anchor)) throw failure(400, "Replies must belong to the same paragraph.");
        }
        const now = new Date(clock());
        const ownerCount = Number(database.prepare("SELECT COUNT(*) AS count FROM reader_discussions WHERE owner_email = ?").get(user.email).count);
        const materialCount = Number(database.prepare("SELECT COUNT(*) AS count FROM reader_discussions WHERE material_id = ?").get(value.materialId).count);
        if (ownerCount >= MAX_COMMENTS_PER_ACCOUNT || materialCount >= MAX_COMMENTS_PER_MATERIAL) throw failure(429, "Discussion storage quota exceeded.");
        const recentCount = Number(database.prepare("SELECT COUNT(*) AS count FROM reader_discussions WHERE owner_email = ? AND created_ms > ?").get(user.email, now.getTime() - 60000).count);
        if (recentCount >= MAX_CREATES_PER_MINUTE) throw failure(429, "Too many discussions. Please wait a minute before publishing again.");
        database.prepare(`INSERT INTO reader_discussions(id,owner_email,material_id,anchor_json,revision,block_id,fingerprint,occurrences,body,parent_id,created_at,created_ms,request_hash)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(value.id, user.email, value.materialId, JSON.stringify(value.anchor), value.anchor.revision, value.anchor.blockId,
          value.anchor.fingerprint, value.anchor.occurrences, value.body, value.parentId, now.toISOString(), now.getTime(), hash);
        return { comment: publicComment(get(value.id), user) };
      });
    },
    async remove(id) {
      validateId(id);
      const row = get(id);
      if (!row) throw failure(404, "Discussion not found.");
      if (!(await canReadMaterial(row.material_id))) throw failure(404, "Material not found.");
      if (row.owner_email !== user.email && user.role !== "admin") throw failure(403, "Only the author or admin can delete this discussion.");
      // Keep identity and request hash permanently; removing content must never make a retry republish it.
      database.prepare("UPDATE reader_discussions SET deleted = 1, body = '', anchor_json = '{}' WHERE id = ?").run(id);
      return { deleted: true };
    },
  };
}

module.exports = { closeReaderDiscussionsDatabase, createReaderDiscussionsRepository, openReaderDiscussionsDatabase, readerDiscussionsDatabaseHealth, readDiscussionQuery };
