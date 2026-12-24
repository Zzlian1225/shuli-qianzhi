import Dexie from "dexie";
import { applyNotebookTransaction } from "./model.mjs";
import { validateMigratedNotebook } from "./canvas/legacy-migration.mjs";

export const MAGIC_NOTEBOOK_DATABASE = "shuli-magic-notebook-v1";
export const LEGACY_PURGE_MARKER = "magicNotebookLegacyJournalPurgedV1";

const LEGACY_DATABASE_PREFIXES = Object.freeze(["shuli-journal-v1", "shuli-journal-"]);
const LEGACY_LOCAL_KEYS = Object.freeze([
  /^shuliJournal/i,
  /^mathStudyJournal/i,
  /^journal(?:Draft|Sync|Asset|Export|Search|Migration)/i,
]);

function clone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function deleteDatabase(indexedDB, name) {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve({ name, deleted: true });
    request.onerror = () => resolve({ name, deleted: false });
    request.onblocked = () => resolve({ name, deleted: false, blocked: true });
  });
}

export async function purgeLegacyJournalBrowserData({
  indexedDB = globalThis.indexedDB,
  storage = globalThis.localStorage,
} = {}) {
  if (!storage || storage.getItem(LEGACY_PURGE_MARKER) === "1") return { databases: [], localKeys: [], alreadyPurged: true };
  const localKeys = [];
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (key && LEGACY_LOCAL_KEYS.some((pattern) => pattern.test(key))) {
      storage.removeItem(key);
      localKeys.push(key);
    }
  }
  const databaseNames = typeof indexedDB?.databases === "function"
    ? (await indexedDB.databases()).map((item) => item.name).filter(Boolean)
    : [];
  const targets = databaseNames.filter((name) => LEGACY_DATABASE_PREFIXES.some((prefix) => name.startsWith(prefix)));
  const databases = indexedDB ? await Promise.all(targets.map((name) => deleteDatabase(indexedDB, name))) : [];
  storage.setItem(LEGACY_PURGE_MARKER, "1");
  return { databases, localKeys: localKeys.sort(), alreadyPurged: false };
}

export async function createMagicNotebookStorage({ indexedDB, IDBKeyRange } = {}) {
  const options = indexedDB && IDBKeyRange ? { indexedDB, IDBKeyRange } : undefined;
  const db = new Dexie(MAGIC_NOTEBOOK_DATABASE, options);
  db.version(1).stores({
    notebooks: "&id, subjectId, updatedAt, deletedAt",
    assets: "&id, kind, updatedAt",
    transactions: "&id, notebookId, createdAt",
    settings: "&key",
  });
  db.version(2).stores({
    notebooks: "&id, subjectId, updatedAt, deletedAt",
    assets: "&id, kind, updatedAt",
    transactions: "&id, notebookId, createdAt, syncedAt",
    settings: "&key",
  });
  db.version(3).stores({
    notebooks: "&id, subjectId, updatedAt, deletedAt",
    assets: "&id, kind, updatedAt",
    transactions: "&id, notebookId, createdAt, syncedAt, journalSequence, resultingRevision",
    settings: "&key",
  });
  db.version(4).stores({
    notebooks: "&id, subjectId, updatedAt, deletedAt",
    assets: "&id, kind, updatedAt",
    transactions: "&id, notebookId, createdAt, syncedAt, journalSequence, resultingRevision, localBatchId",
    outboxBatches: "&id, notebookId, createdAt, syncedAt, firstSequence, lastSequence",
    settings: "&key",
  });
  await db.open();

  return Object.freeze({
    db,
    async listNotebooks() {
      const rows = await db.notebooks.filter((item) => !item.deletedAt).toArray();
      return rows.sort((left, right) => String(right.updatedAt || "").localeCompare(String(left.updatedAt || ""))).map(clone);
    },
    async loadNotebook(id) {
      const row = await db.notebooks.get(String(id));
      if (!row || row.deletedAt || !row.document) return null;
      let recovered = clone(row.document);
      const checkpointSequence = Number(row.checkpointJournalSequence || 0);
      const journal = (await db.transactions.where("notebookId").equals(String(id)).toArray())
        .filter((record) => Number.isInteger(record.journalSequence) && record.journalSequence > checkpointSequence)
        .sort((left, right) => left.journalSequence - right.journalSequence
          || String(left.createdAt).localeCompare(String(right.createdAt))
          || String(left.id).localeCompare(String(right.id)));
      for (const record of journal) recovered = applyNotebookTransaction(recovered, record.transaction).notebook;
      return clone(recovered);
    },
    async saveNotebook(notebook, { throughJournalSequence = null } = {}) {
      const now = new Date().toISOString();
      await db.transaction("rw", db.notebooks, async () => {
        const previous = await db.notebooks.get(notebook.id);
        const latestJournalSequence = Number(previous?.latestJournalSequence || 0);
        const checkpointJournalSequence = Number.isInteger(throughJournalSequence)
          ? Math.min(latestJournalSequence, Math.max(0, throughJournalSequence))
          : latestJournalSequence;
        await db.notebooks.put({
          id: notebook.id,
          title: notebook.title,
          subjectId: notebook.subjectId,
          revision: notebook.revision,
          checkpointRevision: notebook.revision,
          checkpointJournalSequence,
          latestJournalSequence,
          latestRevision: notebook.revision,
          document: clone(notebook),
          updatedAt: now,
          deletedAt: null,
        });
      });
      return clone(notebook);
    },
    async commitCanvasMigration(source, migrated) {
      if (String(source?.id || "") !== String(migrated?.id || "")) throw new TypeError("canvas migration notebook IDs must match");
      const validation = validateMigratedNotebook(source, migrated);
      if (!validation.ok) throw new TypeError("canvas migration semantic validation failed");
      const now = new Date().toISOString();
      const backupKey = `legacyBackup:${source.id}:${source.revision}`;
      const markerKey = `canvasMigration:${source.id}`;
      await db.transaction("rw", db.notebooks, db.settings, async () => {
        const previous = await db.notebooks.get(source.id);
        if (!previous || previous.deletedAt) throw new TypeError("legacy notebook checkpoint is missing");
        if (!(await db.settings.get(backupKey))) {
          await db.settings.put({ key: backupKey, notebookId: source.id, revision: source.revision, document: clone(source), sourceDigest: validation.sourceDigest, createdAt: now });
        }
        const latestJournalSequence = Number(previous.latestJournalSequence || 0);
        await db.notebooks.put({
          ...previous,
          id: migrated.id,
          title: migrated.title,
          subjectId: migrated.subjectId,
          revision: migrated.revision,
          checkpointRevision: migrated.revision,
          checkpointJournalSequence: latestJournalSequence,
          latestJournalSequence,
          latestRevision: migrated.revision,
          document: clone(migrated),
          updatedAt: now,
          deletedAt: null,
        });
        await db.settings.put({
          key: markerKey,
          notebookId: migrated.id,
          canvasEngineVersion: migrated.canvasEngineVersion,
          sourceRevision: source.revision,
          sourceDigest: validation.sourceDigest,
          targetDigest: validation.targetDigest,
          completedAt: now,
        });
      });
      return clone(migrated);
    },
    async saveTransaction(notebook, transaction) {
      await db.transaction("rw", db.notebooks, db.transactions, async () => {
        const now = new Date().toISOString();
        const checkpoint = await db.notebooks.get(notebook.id);
        const existing = await db.transactions.get(transaction.id);
        const journalSequence = existing?.journalSequence
          || Number(checkpoint?.latestJournalSequence || 0) + 1;
        await db.notebooks.update(notebook.id, {
          title: notebook.title,
          subjectId: notebook.subjectId,
          latestRevision: notebook.revision,
          latestJournalSequence: Math.max(Number(checkpoint?.latestJournalSequence || 0), journalSequence),
          updatedAt: now,
        });
        await db.transactions.put({
          id: transaction.id,
          notebookId: notebook.id,
          transaction: clone(transaction),
          resultingRevision: notebook.revision,
          journalSequence,
          createdAt: existing?.createdAt || now,
          syncedAt: existing?.syncedAt || null,
        });
      });
      const record = await db.transactions.get(transaction.id);
      return { id: transaction.id, notebookId: notebook.id, resultingRevision: notebook.revision, journalSequence: record?.journalSequence || 0 };
    },
    async saveTransactionBatch(notebook, transactions) {
      const notebookId = String(notebook?.id || "").trim();
      if (!notebookId || !Array.isArray(transactions) || !transactions.length) throw new TypeError("notebook and transaction batch are required");
      const normalized = transactions.map((transaction) => {
        const id = String(transaction?.id || "").trim();
        if (!id || !Array.isArray(transaction?.operations) || !transaction.operations.length) throw new TypeError("each transaction requires an ID and operations");
        return transaction;
      });
      if (new Set(normalized.map((transaction) => String(transaction.id))).size !== normalized.length) throw new TypeError("transaction batch IDs must be unique");
      let acknowledgement;
      await db.transaction("rw", db.notebooks, db.transactions, db.outboxBatches, async () => {
        const checkpoint = await db.notebooks.get(notebookId);
        if (!checkpoint || checkpoint.deletedAt) throw new TypeError("notebook checkpoint is missing");
        const existing = await db.transactions.bulkGet(normalized.map((transaction) => String(transaction.id)));
        if (existing.some(Boolean)) {
          if (!existing.every(Boolean)) throw new TypeError("transaction batch partially overlaps an acknowledged batch");
          const batchIds = new Set(existing.map((record) => record.localBatchId).filter(Boolean));
          if (batchIds.size !== 1) throw new TypeError("acknowledged transactions do not share one local batch");
          const batch = await db.outboxBatches.get([...batchIds][0]);
          if (!batch) throw new TypeError("acknowledged local batch metadata is missing");
          acknowledgement = {
            batchId: batch.id,
            notebookId,
            firstSequence: batch.firstSequence,
            lastSequence: batch.lastSequence,
            transactions: clone(batch.transactions),
          };
          return;
        }
        const now = new Date().toISOString();
        const firstSequence = Number(checkpoint.latestJournalSequence || 0) + 1;
        const lastSequence = firstSequence + normalized.length - 1;
        const batchId = `batch-${firstSequence}-${lastSequence}`;
        await db.transactions.bulkPut(normalized.map((transaction, index) => ({
          id: String(transaction.id),
          notebookId,
          transaction: clone(transaction),
          resultingRevision: notebook.revision,
          journalSequence: firstSequence + index,
          localBatchId: batchId,
          createdAt: now,
          syncedAt: null,
        })));
        await db.notebooks.update(notebookId, {
          title: notebook.title,
          subjectId: notebook.subjectId,
          latestRevision: notebook.revision,
          latestJournalSequence: lastSequence,
          updatedAt: now,
        });
        const batch = {
          id: batchId,
          notebookId,
          firstSequence,
          lastSequence,
          transactions: clone(normalized),
          createdAt: now,
          syncedAt: null,
        };
        await db.outboxBatches.put(batch);
        acknowledgement = { batchId, notebookId, firstSequence, lastSequence, transactions: clone(normalized) };
      });
      return acknowledgement;
    },
    async putAsset({ id, kind, blob, name = "", mimeType = blob?.type || "application/octet-stream" } = {}) {
      if (!id || !(blob instanceof Blob)) throw new TypeError("asset id and blob are required");
      const record = { id: String(id), kind: String(kind || "binary"), blob, name: String(name), mimeType, updatedAt: new Date().toISOString() };
      await db.assets.put(record);
      return { ...record, blob: undefined };
    },
    async getAsset(id) {
      return (await db.assets.get(String(id))) || null;
    },
    async listAssets(kind = null) {
      const rows = kind ? await db.assets.where("kind").equals(String(kind)).toArray() : await db.assets.toArray();
      return rows.sort((left, right) => String(right.updatedAt || "").localeCompare(String(left.updatedAt || "")));
    },
    async listPendingTransactions(notebookId) {
      return (await db.transactions.where("notebookId").equals(String(notebookId)).toArray())
        .filter((record) => !record.syncedAt)
        .sort((left, right) => (Number(left.journalSequence || 0) - Number(right.journalSequence || 0))
          || String(left.createdAt).localeCompare(String(right.createdAt)))
        .map((record) => ({ id: record.id, transaction: clone(record.transaction) }));
    },
    async listPendingLegacyTransactions(notebookId) {
      return (await db.transactions.where("notebookId").equals(String(notebookId)).toArray())
        .filter((record) => !record.syncedAt && !record.localBatchId)
        .sort((left, right) => (Number(left.journalSequence || 0) - Number(right.journalSequence || 0))
          || String(left.createdAt).localeCompare(String(right.createdAt)))
        .map((record) => ({ id: record.id, transaction: clone(record.transaction) }));
    },
    async markTransactionSynced(id) {
      await db.transactions.update(String(id), { syncedAt: new Date().toISOString() });
    },
    async listPendingBatches(notebookId) {
      return (await db.outboxBatches.where("notebookId").equals(String(notebookId)).toArray())
        .filter((record) => !record.syncedAt)
        .sort((left, right) => Number(left.firstSequence) - Number(right.firstSequence)
          || String(left.createdAt).localeCompare(String(right.createdAt)))
        .map((record) => ({
          batchId: record.id,
          notebookId: record.notebookId,
          firstSequence: Number(record.firstSequence),
          lastSequence: Number(record.lastSequence),
          transactions: clone(record.transactions),
        }));
    },
    async markBatchSynced(batchId) {
      const id = String(batchId);
      const syncedAt = new Date().toISOString();
      let acknowledged = false;
      await db.transaction("rw", db.outboxBatches, db.transactions, async () => {
        const batch = await db.outboxBatches.get(id);
        if (!batch) return;
        await db.outboxBatches.update(id, { syncedAt });
        await db.transactions.where("localBatchId").equals(id).modify({ syncedAt });
        acknowledged = true;
      });
      return acknowledged;
    },
    close() { db.close(); },
  });
}

import { clipVisible, currentClipOwner } from '../personal-materials/catalog.mjs';

export async function listReaderClips({ indexedDB = globalThis.indexedDB, ownerId = currentClipOwner() } = {}) {
  if (!indexedDB) return [];
  const names = typeof indexedDB.databases === "function" ? await indexedDB.databases() : [];
  if (names.length && !names.some((item) => item.name === "shuli-reader-clips-v1")) return [];
  return new Promise((resolve) => {
    const request = indexedDB.open("shuli-reader-clips-v1");
    request.onerror = () => resolve([]);
    request.onupgradeneeded = () => { request.transaction?.abort(); resolve([]); };
    request.onsuccess = () => {
      const reader = request.result;
      if (!reader.objectStoreNames.contains("clips")) { reader.close(); resolve([]); return; }
      const transaction = reader.transaction("clips", "readonly");
      const all = transaction.objectStore("clips").getAll();
      all.onsuccess = () => { reader.close(); resolve((all.result || []).filter(row => clipVisible(row, ownerId)).sort((left, right) => String(right.createdAt || "").localeCompare(String(left.createdAt || "")))); };
      all.onerror = () => { reader.close(); resolve([]); };
    };
  });
}
