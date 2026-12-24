import test from "node:test";
import assert from "node:assert/strict";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import { createMagicNotebookStorage, MAGIC_NOTEBOOK_DATABASE, purgeLegacyJournalBrowserData } from "../src/magic-notebook/storage.mjs";
import { applyNotebookTransaction, createNotebook } from "../src/magic-notebook/model.mjs";
import { migrateNotebookToCanvasV1 } from "../src/magic-notebook/canvas/legacy-migration.mjs";

function memoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

function openDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("records");
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
}

test("legacy purge deletes only journal-specific browser data", async () => {
  await openDatabase("shuli-journal-v1-userhash");
  await openDatabase("material-reader-cache");
  const storage = memoryStorage({
    mathStudySession: "keep-session",
    mathStudyProgress: "keep-progress",
    shuliTheme: "dark",
    shuliJournalDraft: "remove-draft",
    journalSyncCursor: "remove-sync",
  });
  const result = await purgeLegacyJournalBrowserData({ indexedDB, storage });
  const names = (await indexedDB.databases()).map((item) => item.name);
  assert.equal(result.alreadyPurged, false);
  assert.ok(!names.includes("shuli-journal-v1-userhash"));
  assert.ok(names.includes("material-reader-cache"));
  assert.equal(storage.getItem("mathStudySession"), "keep-session");
  assert.equal(storage.getItem("mathStudyProgress"), "keep-progress");
  assert.equal(storage.getItem("shuliTheme"), "dark");
  assert.equal(storage.getItem("shuliJournalDraft"), null);
  assert.equal(storage.getItem("journalSyncCursor"), null);
});

test("magic notebook opens in an independent database namespace", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  assert.equal(storage.db.name, MAGIC_NOTEBOOK_DATABASE);
  assert.deepEqual(storage.db.tables.map((table) => table.name).sort(), ["assets", "notebooks", "outboxBatches", "settings", "transactions"]);
  storage.close();
});

test("offline transactions remain queued until the server acknowledges them", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const notebook = { id: "magic-sync", title: "同步测试", subjectId: "analysis", revision: 1, pages: [{ id: "page-1", objects: [] }] };
  const transaction = { id: "tx-sync-1", operations: [{ type: "notebook.patch", patch: { title: "同步测试" } }] };
  await storage.saveTransaction(notebook, transaction);
  assert.deepEqual((await storage.listPendingTransactions(notebook.id)).map((item) => item.id), [transaction.id]);
  await storage.markTransactionSynced(transaction.id);
  assert.deepEqual(await storage.listPendingTransactions(notebook.id), []);
  storage.close();
});

test("journal writes keep the checkpoint small and recover unsnapshotted operations", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const base = createNotebook({ id: "magic-recovery", title: "Recovery", subjectId: "analysis" });
  await storage.saveNotebook(base);
  const transaction = {
    id: "tx-recovery-1",
    operations: [{ type: "notebook.patch", patch: { title: "Recovered title" } }],
  };
  const updated = applyNotebookTransaction(base, transaction).notebook;

  await storage.saveTransaction(updated, transaction);

  const checkpoint = await storage.db.notebooks.get(base.id);
  assert.equal(checkpoint.checkpointRevision, base.revision);
  assert.equal(checkpoint.document.revision, base.revision);
  assert.equal(checkpoint.latestRevision, updated.revision);
  assert.deepEqual(await storage.loadNotebook(base.id), updated);
  storage.close();
});

test("recovery replays journal entries by revision and stores duplicate transaction ids once", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const base = createNotebook({ id: "magic-ordered-recovery", title: "Base", subjectId: "analysis" });
  await storage.saveNotebook(base);
  const first = { id: "tx-ordered-1", operations: [{ type: "notebook.patch", patch: { title: "First" } }] };
  const afterFirst = applyNotebookTransaction(base, first).notebook;
  const second = { id: "tx-ordered-2", operations: [{ type: "notebook.patch", patch: { subjectId: "algebra" } }] };
  const afterSecond = applyNotebookTransaction(afterFirst, second).notebook;

  await storage.saveTransaction(afterSecond, second);
  await storage.saveTransaction(afterFirst, first);
  await storage.saveTransaction(afterFirst, first);

  const rows = await storage.db.transactions.where("notebookId").equals(base.id).toArray();
  assert.equal(rows.filter((row) => row.id === first.id).length, 1);
  assert.deepEqual(await storage.loadNotebook(base.id), afterSecond);
  storage.close();
});

test("journal order survives undo and redo even when document revisions move backward", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const base = createNotebook({ id: "magic-history-recovery", title: "History", subjectId: "analysis" });
  await storage.saveNotebook(base);
  const addedPage = { id: "page-history-2", size: "A4", template: { kind: "blank" } };
  const add = { id: "tx-history-add", operations: [{ type: "page.add", page: addedPage }] };
  const afterAdd = applyNotebookTransaction(base, add).notebook;
  const undo = { id: "tx-history-undo", operations: [{ type: "page.remove", pageId: addedPage.id }] };
  const redo = { id: "tx-history-redo", operations: [{ type: "page.add", page: addedPage }] };

  await storage.saveTransaction(afterAdd, add);
  await storage.saveTransaction(base, undo);
  await storage.saveTransaction(afterAdd, redo);

  const recovered = await storage.loadNotebook(base.id);
  assert.deepEqual(recovered.pages.map((page) => page.id), [base.pages[0].id, addedPage.id]);
  storage.close();
});

test("canvas migration stores a recoverable legacy snapshot before marking the upgrade complete", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const source = createNotebook({ id: "magic-canvas-migration", title: "Legacy", subjectId: "analysis" });
  await storage.saveNotebook(source);
  const migrated = migrateNotebookToCanvasV1(source);

  assert.equal(typeof storage.commitCanvasMigration, "function");
  await storage.commitCanvasMigration(source, migrated);

  const backup = await storage.db.settings.get(`legacyBackup:${source.id}:${source.revision}`);
  const marker = await storage.db.settings.get(`canvasMigration:${source.id}`);
  assert.deepEqual(backup.document, source);
  assert.equal(marker.canvasEngineVersion, 1);
  assert.deepEqual(await storage.loadNotebook(source.id), migrated);
  storage.close();
});

test("invalid canvas migration never overwrites its legacy checkpoint", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const source = createNotebook({ id: "magic-canvas-invalid", title: "Safe", subjectId: "analysis" });
  await storage.saveNotebook(source);

  await assert.rejects(() => storage.commitCanvasMigration(source, { ...migrateNotebookToCanvasV1(source), pages: [] }), /page|semantic/i);
  assert.deepEqual(await storage.loadNotebook(source.id), source);
  assert.equal(await storage.db.settings.get(`canvasMigration:${source.id}`), undefined);
  storage.close();
});

test("local transaction batches atomically preserve order, recovery, and outbox metadata", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const base = createNotebook({ id: "magic-local-batch", title: "Batch", subjectId: "analysis" });
  await storage.saveNotebook(base);
  const first = { id: "tx-batch-1", operations: [{ type: "notebook.patch", patch: { title: "First" } }] };
  const afterFirst = applyNotebookTransaction(base, first).notebook;
  const second = { id: "tx-batch-2", operations: [{ type: "notebook.patch", patch: { subjectId: "geometry" } }] };
  const final = applyNotebookTransaction(afterFirst, second).notebook;

  assert.equal(typeof storage.saveTransactionBatch, "function");
  const acknowledgement = await storage.saveTransactionBatch(final, [first, second]);
  assert.equal(acknowledgement.firstSequence, 1);
  assert.equal(acknowledgement.lastSequence, 2);
  assert.deepEqual(acknowledgement.transactions.map((transaction) => transaction.id), [first.id, second.id]);
  assert.deepEqual(await storage.loadNotebook(base.id), final);
  const rows = await storage.db.transactions.where("notebookId").equals(base.id).sortBy("journalSequence");
  assert.deepEqual(rows.map((row) => [row.id, row.journalSequence, row.localBatchId]), [[first.id, 1, acknowledgement.batchId], [second.id, 2, acknowledgement.batchId]]);
  const outbox = await storage.db.outboxBatches.get(acknowledgement.batchId);
  assert.equal(outbox.syncedAt, null);
  assert.equal(outbox.firstSequence, 1);
  assert.equal(outbox.lastSequence, 2);
  storage.close();
});

test("retrying an acknowledged local batch never duplicates journals or outbox entries", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const base = createNotebook({ id: "magic-local-batch-retry", title: "Base", subjectId: "analysis" });
  await storage.saveNotebook(base);
  const transaction = { id: "tx-batch-retry", operations: [{ type: "notebook.patch", patch: { title: "Retried" } }] };
  const updated = applyNotebookTransaction(base, transaction).notebook;
  const first = await storage.saveTransactionBatch(updated, [transaction]);
  const retry = await storage.saveTransactionBatch(updated, [transaction]);

  assert.equal(retry.batchId, first.batchId);
  assert.equal(await storage.db.transactions.where("notebookId").equals(base.id).count(), 1);
  assert.equal(await storage.db.outboxBatches.where("notebookId").equals(base.id).count(), 1);
  await assert.rejects(() => storage.saveTransactionBatch(updated, [{ id: "invalid", operations: [] }]), /operation/i);
  assert.equal(await storage.db.transactions.where("notebookId").equals(base.id).count(), 1);
  storage.close();
});

test("pending local batches use API-safe IDs and are acknowledged atomically", async () => {
  const storage = await createMagicNotebookStorage({ indexedDB, IDBKeyRange });
  const base = createNotebook({ id: "magic-outbox", title: "Outbox", subjectId: "analysis" });
  await storage.saveNotebook(base);
  const transaction = { id: "tx-outbox-1", operations: [{ type: "notebook.patch", patch: { title: "Queued" } }] };
  const updated = applyNotebookTransaction(base, transaction).notebook;
  const saved = await storage.saveTransactionBatch(updated, [transaction]);

  assert.match(saved.batchId, /^[a-z0-9][a-z0-9-]{0,127}$/i);
  assert.equal(typeof storage.listPendingBatches, "function");
  assert.equal(typeof storage.markBatchSynced, "function");
  assert.deepEqual((await storage.listPendingBatches(base.id)).map((batch) => batch.batchId), [saved.batchId]);
  await storage.markBatchSynced(saved.batchId);
  assert.deepEqual(await storage.listPendingBatches(base.id), []);
  assert.deepEqual(await storage.listPendingTransactions(base.id), []);
  storage.close();
});
