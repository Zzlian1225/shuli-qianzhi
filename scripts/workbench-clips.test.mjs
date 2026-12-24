import test from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import { readLocalClips } from '../src/workbench/clips.mjs';

test('reading the legacy clip library never creates or upgrades its database', async () => {
  const databaseName = `clips-absent-${Date.now()}`;
  assert.deepEqual(await readLocalClips({ indexedDB, databaseName }), []);
  assert.equal((await indexedDB.databases()).some((row) => row.name === databaseName), false);
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('clips', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('clips', 'readwrite');
    transaction.objectStore('clips').put({ id: 'clip-1', title: '极限', snapshotBlob: new Blob(['image'], { type: 'image/png' }), sourceDocumentId: 'analysis' });
    transaction.objectStore('clips').put({ id: 'clip-2', deletedAt: '2026-01-01', snapshotBlob: new Blob(['image']) });
    transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error);
  });
  db.close();
  const result = await readLocalClips({ indexedDB, databaseName });
  assert.equal(result.length, 1);
  assert.equal(result[0].title, '极限');
  assert.equal(result[0].sourceLocator.documentId, 'analysis');
  assert.equal((await indexedDB.databases()).find((row) => row.name === databaseName).version, 1);
});
