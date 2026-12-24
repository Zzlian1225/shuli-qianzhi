const { createHash, randomUUID } = require("node:crypto");
const { runMagicTransaction } = require("./database");

const PAGE_SIZES = Object.freeze({ A4: { width: 595.28, height: 841.89 }, A5: { width: 419.53, height: 595.28 }, Letter: { width: 612, height: 792 } });
const OBJECT_TYPES = new Set(["ink", "highlighter", "text", "shape", "image", "pdf-page", "material", "annotation", "answer"]);

function id(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/i.test(normalized)) throw new TypeError(`${label} is invalid`);
  return normalized;
}
function text(value, label, maximum = 160) {
  const normalized = String(value || "").trim();
  if (!normalized || normalized.length > maximum) throw new TypeError(`${label} is invalid`);
  return normalized;
}
function json(value, fallback = {}) { return JSON.stringify(value && typeof value === "object" ? value : fallback); }
function parse(value, fallback = {}) { try { return JSON.parse(value); } catch { return fallback; } }
function finite(value, label) { const number = Number(value); if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`); return number; }
function timestamp(clock) { const value = typeof clock === "function" ? clock() : new Date(); return (value instanceof Date ? value : new Date(value)).toISOString(); }

function pageSize(input = {}) {
  const sizeName = String(input.sizeName || input.pageSize || "A4");
  const orientation = input.orientation === "landscape" ? "landscape" : "portrait";
  const source = PAGE_SIZES[sizeName] || input.size;
  if (!source) throw new TypeError("unsupported page size");
  const width = finite(source.width, "page.width"); const height = finite(source.height, "page.height");
  if (width < 72 || height < 72 || width > 2880 || height > 2880) throw new RangeError("page dimensions are outside printable bounds");
  const short = Math.min(width, height); const long = Math.max(width, height);
  return { sizeName: PAGE_SIZES[sizeName] ? sizeName : "custom", orientation, width: orientation === "landscape" ? long : short, height: orientation === "landscape" ? short : long };
}

function publicPage(row, objects = []) {
  return { id: row.id, order: Number(row.order_index), sizeName: row.size_name, orientation: row.orientation, size: { width: Number(row.width), height: Number(row.height) }, template: parse(row.template_json), objects, revision: Number(row.revision) };
}
function publicObject(row) {
  return { id: row.id, pageId: row.page_id, type: row.type, bounds: parse(row.bounds_json), transform: parse(row.transform_json), style: parse(row.style_json), content: parse(row.content_json), zIndex: Number(row.z_index), locked: Boolean(row.locked), revision: Number(row.revision) };
}

function loadNotebook(database, ownerId, notebookId) {
  const owner = text(ownerId, "ownerId", 320); const notebook = id(notebookId, "notebookId");
  const row = database.prepare("SELECT * FROM magic_notebooks WHERE owner_id = ? AND id = ? AND deleted_at IS NULL").get(owner, notebook);
  if (!row) return null;
  const pageRows = database.prepare("SELECT * FROM magic_pages WHERE owner_id = ? AND notebook_id = ? ORDER BY order_index, id").all(owner, notebook);
  const objectRows = database.prepare("SELECT * FROM magic_objects WHERE owner_id = ? AND notebook_id = ? ORDER BY page_id, z_index, id").all(owner, notebook).map(publicObject);
  const byPage = new Map();
  objectRows.forEach((object) => { const values = byPage.get(object.pageId) || []; values.push(object); byPage.set(object.pageId, values); });
  return { schemaVersion: 1, id: row.id, title: row.title, subjectId: row.subject_id, pages: pageRows.map((page) => publicPage(page, byPage.get(page.id) || [])), revision: Number(row.revision), createdAt: row.created_at, updatedAt: row.updated_at };
}

function listNotebooks(database, ownerId) {
  const owner = text(ownerId, "ownerId", 320);
  return database.prepare("SELECT id FROM magic_notebooks WHERE owner_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC, id").all(owner).map((row) => loadNotebook(database, owner, row.id));
}

function insertPage(database, owner, notebookId, input, order, now, makeId) {
  const dimensions = pageSize(input);
  const pageId = id(input?.id || makeId(), "page.id");
  database.prepare(`INSERT INTO magic_pages (id, notebook_id, owner_id, order_index, size_name, orientation, width, height, template_json, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(pageId, notebookId, owner, order, dimensions.sizeName, dimensions.orientation, dimensions.width, dimensions.height, json(input?.template, { kind: "blank" }), Number(input?.revision) || 0, now, now);
  return pageId;
}

function createNotebook(database, ownerId, input = {}, { clock, randomUUID: suppliedId } = {}) {
  const owner = text(ownerId, "ownerId", 320); const makeId = suppliedId || randomUUID; const now = timestamp(clock);
  const notebookId = id(input.id || makeId(), "notebook.id");
  runMagicTransaction(database, () => {
    database.prepare("INSERT INTO magic_notebooks (id, owner_id, title, subject_id, revision, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)")
      .run(notebookId, owner, text(input.title || "未命名魔法笔记", "title"), text(input.subjectId || "unassigned", "subjectId", 128), now, now);
    const pages = Array.isArray(input.pages) && input.pages.length ? input.pages : [{ sizeName: input.pageSize || "A4", template: input.template }];
    pages.forEach((page, order) => insertPage(database, owner, notebookId, page, order, now, makeId));
  });
  return loadNotebook(database, owner, notebookId);
}

function validateBounds(input) {
  const bounds = { x: finite(input?.x, "bounds.x"), y: finite(input?.y, "bounds.y"), width: finite(input?.width, "bounds.width"), height: finite(input?.height, "bounds.height") };
  if (bounds.width <= 0 || bounds.height <= 0) throw new RangeError("object bounds must be positive");
  return bounds;
}

function validateObject(input, pageId) {
  const type = String(input?.type || "");
  if (!OBJECT_TYPES.has(type)) throw new TypeError("unsupported magic object type");
  const content = input?.content && typeof input.content === "object" ? input.content : {};
  if (["image", "pdf-page", "material"].includes(type) && /"(?:data|blob):/i.test(JSON.stringify(content))) throw new TypeError("binary objects require durable asset references");
  return { id: id(input.id, "object.id"), pageId, type, bounds: validateBounds(input.bounds), transform: input.transform || {}, style: input.style || {}, content, zIndex: finite(input.zIndex ?? 0, "zIndex"), locked: Boolean(input.locked), revision: Math.max(0, Number(input.revision) || 0) };
}

function requirePage(database, owner, notebookId, pageId) {
  const row = database.prepare("SELECT * FROM magic_pages WHERE owner_id = ? AND notebook_id = ? AND id = ?").get(owner, notebookId, id(pageId, "pageId"));
  if (!row) throw new TypeError("page does not belong to this notebook");
  return row;
}

function applyOperation(database, owner, notebookId, operation, now, makeId) {
  if (operation.type === "page.add") {
    const order = Number(database.prepare("SELECT COALESCE(MAX(order_index), -1) + 1 AS value FROM magic_pages WHERE owner_id = ? AND notebook_id = ?").get(owner, notebookId).value);
    insertPage(database, owner, notebookId, operation.page || {}, order, now, makeId);
    return;
  }
  if (operation.type === "page.remove") {
    const page = requirePage(database, owner, notebookId, operation.pageId);
    const count = Number(database.prepare("SELECT COUNT(*) AS count FROM magic_pages WHERE owner_id = ? AND notebook_id = ?").get(owner, notebookId).count);
    if (count <= 1) throw new RangeError("a notebook must retain one page");
    database.prepare("DELETE FROM magic_pages WHERE owner_id = ? AND notebook_id = ? AND id = ?").run(owner, notebookId, page.id);
    return;
  }
  if (operation.type === "pages.reorder") {
    const ids = Array.isArray(operation.pageIds) ? operation.pageIds.map((value) => id(value, "pageId")) : [];
    const current = database.prepare("SELECT id FROM magic_pages WHERE owner_id = ? AND notebook_id = ? ORDER BY order_index").all(owner, notebookId).map((row) => row.id);
    if (ids.length !== current.length || new Set(ids).size !== current.length || current.some((value) => !ids.includes(value))) throw new TypeError("reorder must include every page");
    ids.forEach((pageId, index) => database.prepare("UPDATE magic_pages SET order_index = ?, updated_at = ? WHERE owner_id = ? AND notebook_id = ? AND id = ?").run(index + 100000, now, owner, notebookId, pageId));
    ids.forEach((pageId, index) => database.prepare("UPDATE magic_pages SET order_index = ? WHERE owner_id = ? AND notebook_id = ? AND id = ?").run(index, owner, notebookId, pageId));
    return;
  }
  if (operation.type === "object.put") {
    const page = requirePage(database, owner, notebookId, operation.pageId);
    const object = validateObject(operation.object, page.id);
    database.prepare(`INSERT INTO magic_objects (id, notebook_id, page_id, owner_id, type, bounds_json, transform_json, style_json, content_json, z_index, locked, revision, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET page_id=excluded.page_id, type=excluded.type, bounds_json=excluded.bounds_json, transform_json=excluded.transform_json, style_json=excluded.style_json, content_json=excluded.content_json, z_index=excluded.z_index, locked=excluded.locked, revision=magic_objects.revision+1, updated_at=excluded.updated_at WHERE magic_objects.owner_id=excluded.owner_id AND magic_objects.notebook_id=excluded.notebook_id`)
      .run(object.id, notebookId, page.id, owner, object.type, json(object.bounds), json(object.transform), json(object.style), json(object.content), object.zIndex, object.locked ? 1 : 0, object.revision, now);
    database.prepare("UPDATE magic_pages SET revision = revision + 1, updated_at = ? WHERE owner_id = ? AND notebook_id = ? AND id = ?").run(now, owner, notebookId, page.id);
    return;
  }
  if (operation.type === "object.delete") {
    requirePage(database, owner, notebookId, operation.pageId);
    const result = database.prepare("DELETE FROM magic_objects WHERE owner_id = ? AND notebook_id = ? AND page_id = ? AND id = ?").run(owner, notebookId, operation.pageId, id(operation.objectId, "objectId"));
    if (!result.changes) throw new TypeError("object does not exist");
    database.prepare("UPDATE magic_pages SET revision = revision + 1, updated_at = ? WHERE owner_id = ? AND notebook_id = ? AND id = ?").run(now, owner, notebookId, operation.pageId);
    return;
  }
  if (operation.type === "notebook.patch") {
    const patch = operation.patch || {};
    const current = database.prepare("SELECT title, subject_id FROM magic_notebooks WHERE owner_id = ? AND id = ?").get(owner, notebookId);
    database.prepare("UPDATE magic_notebooks SET title = ?, subject_id = ?, updated_at = ? WHERE owner_id = ? AND id = ?")
      .run(patch.title === undefined ? current.title : text(patch.title, "title"), patch.subjectId === undefined ? current.subject_id : text(patch.subjectId, "subjectId", 128), now, owner, notebookId);
    return;
  }
  throw new TypeError(`unsupported operation: ${operation.type}`);
}

function transactionDetails(transaction) {
  const txId = id(transaction?.id, "transaction.id");
  if (!Array.isArray(transaction?.operations) || !transaction.operations.length || transaction.operations.length > 500) throw new TypeError("transaction operations are required");
  const payload = JSON.stringify(transaction);
  return { txId, payload, requestHash: createHash("sha256").update(payload).digest("hex") };
}

function applyTransactionWithin(database, owner, notebook, transaction, now, makeId) {
  const { txId, payload, requestHash } = transactionDetails(transaction);
  const existing = database.prepare("SELECT request_hash FROM magic_transactions WHERE owner_id = ? AND notebook_id = ? AND id = ?").get(owner, notebook, txId);
  if (existing) {
    if (existing.request_hash !== requestHash) {
      const error = new Error("transaction id was reused with different content");
      error.status = 409;
      error.code = "transaction_conflict";
      throw error;
    }
    return { duplicate: true, operationCount: 0 };
  }
  transaction.operations.forEach((operation) => applyOperation(database, owner, notebook, operation || {}, now, makeId));
  database.prepare("UPDATE magic_notebooks SET revision = revision + ?, updated_at = ? WHERE owner_id = ? AND id = ?").run(transaction.operations.length, now, owner, notebook);
  const revision = Number(database.prepare("SELECT revision FROM magic_notebooks WHERE owner_id = ? AND id = ?").get(owner, notebook).revision);
  database.prepare("INSERT INTO magic_transactions (id, notebook_id, owner_id, request_hash, payload_json, result_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(txId, notebook, owner, requestHash, payload, revision, now);
  return { duplicate: false, operationCount: transaction.operations.length };
}

function applyTransaction(database, ownerId, notebookId, transaction, { clock, randomUUID: suppliedId } = {}) {
  const owner = text(ownerId, "ownerId", 320); const notebook = id(notebookId, "notebookId");
  const { txId, requestHash } = transactionDetails(transaction);
  if (!loadNotebook(database, owner, notebook)) return null;
  const existing = database.prepare("SELECT request_hash FROM magic_transactions WHERE owner_id = ? AND notebook_id = ? AND id = ?").get(owner, notebook, txId);
  if (existing) {
    if (existing.request_hash !== requestHash) { const error = new Error("transaction id was reused with different content"); error.status = 409; throw error; }
    return { notebook: loadNotebook(database, owner, notebook), duplicate: true };
  }
  const now = timestamp(clock); const makeId = suppliedId || randomUUID;
  runMagicTransaction(database, () => applyTransactionWithin(database, owner, notebook, transaction, now, makeId));
  return { notebook: loadNotebook(database, owner, notebook), duplicate: false };
}

function sequenceGap(expected, received) {
  const error = new Error(`transaction batch sequence gap: expected ${expected}, received ${received}`);
  error.status = 409;
  error.code = "sequence_gap";
  return error;
}

function applyTransactionBatches(database, ownerId, notebookId, input, { clock, randomUUID: suppliedId } = {}) {
  const owner = text(ownerId, "ownerId", 320);
  const notebook = id(notebookId, "notebookId");
  if (!loadNotebook(database, owner, notebook)) return null;
  const batches = Array.isArray(input?.batches) ? input.batches : [];
  if (!batches.length || batches.length > 200) throw new TypeError("transaction batches are required");
  const now = timestamp(clock);
  const makeId = suppliedId || randomUUID;
  const acknowledgedBatchIds = [];
  let duplicateCount = 0;
  let lastSequence = 0;

  runMagicTransaction(database, () => {
    database.prepare("INSERT OR IGNORE INTO magic_notebook_sync (notebook_id, owner_id, last_sequence, updated_at) SELECT ?, ?, COUNT(*), ? FROM magic_transactions WHERE owner_id = ? AND notebook_id = ?")
      .run(notebook, owner, now, owner, notebook);
    lastSequence = Number(database.prepare("SELECT last_sequence FROM magic_notebook_sync WHERE owner_id = ? AND notebook_id = ?").get(owner, notebook).last_sequence);
    for (const batch of batches) {
      const batchIdentity = id(batch?.batchId || batch?.id, "batch.id");
      if (batch?.notebookId !== undefined && id(batch.notebookId, "batch.notebookId") !== notebook) throw new TypeError("batch notebook does not match request path");
      const firstSequence = Number(batch?.firstSequence);
      const batchLastSequence = Number(batch?.lastSequence);
      const transactions = Array.isArray(batch?.transactions) ? batch.transactions : [];
      if (!Number.isInteger(firstSequence) || !Number.isInteger(batchLastSequence) || firstSequence < 1 || batchLastSequence < firstSequence) throw new TypeError("batch sequence is invalid");
      if (!transactions.length || transactions.length > 500 || batchLastSequence - firstSequence + 1 !== transactions.length) throw new TypeError("batch sequence must match its transactions");
      const payload = JSON.stringify(batch);
      const requestHash = createHash("sha256").update(payload).digest("hex");
      const existing = database.prepare("SELECT request_hash, last_sequence FROM magic_transaction_batches WHERE owner_id = ? AND notebook_id = ? AND id = ?").get(owner, notebook, batchIdentity);
      if (existing) {
        if (existing.request_hash !== requestHash) {
          const error = new Error("batch id was reused with different content");
          error.status = 409;
          error.code = "batch_conflict";
          throw error;
        }
        duplicateCount += 1;
        lastSequence = Math.max(lastSequence, Number(existing.last_sequence));
        acknowledgedBatchIds.push(batchIdentity);
        continue;
      }
      if (firstSequence !== lastSequence + 1) throw sequenceGap(lastSequence + 1, firstSequence);
      transactions.forEach((transaction) => applyTransactionWithin(database, owner, notebook, transaction, now, makeId));
      const revision = Number(database.prepare("SELECT revision FROM magic_notebooks WHERE owner_id = ? AND id = ?").get(owner, notebook).revision);
      database.prepare("INSERT INTO magic_transaction_batches (id, notebook_id, owner_id, first_sequence, last_sequence, request_hash, payload_json, result_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(batchIdentity, notebook, owner, firstSequence, batchLastSequence, requestHash, payload, revision, now);
      lastSequence = batchLastSequence;
      acknowledgedBatchIds.push(batchIdentity);
    }
    database.prepare("UPDATE magic_notebook_sync SET last_sequence = ?, updated_at = ? WHERE owner_id = ? AND notebook_id = ?").run(lastSequence, now, owner, notebook);
  });

  return { notebook: loadNotebook(database, owner, notebook), duplicate: duplicateCount === batches.length, lastSequence, acknowledgedBatchIds };
}

module.exports = { PAGE_SIZES, createNotebook, listNotebooks, loadNotebook, applyTransaction, applyTransactionBatches };
