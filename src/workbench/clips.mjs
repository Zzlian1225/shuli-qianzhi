import { normalizePersonalMaterial, currentClipOwner, clipVisible } from '../personal-materials/catalog.mjs';

// Reading the historical library must not migrate or create it.
export async function readLocalClips({ indexedDB = globalThis.indexedDB, databaseName = 'shuli-reader-clips-v1', ownerId = currentClipOwner() } = {}) {
  if (!indexedDB?.open) return [];
  if (indexedDB.databases) {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === databaseName)) return [];
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    let absent = false;
    request.onupgradeneeded = () => { absent = true; request.transaction.abort(); };
    request.onerror = () => absent ? resolve([]) : reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('clips')) { database.close(); resolve([]); return; }
      const transaction = database.transaction('clips', 'readonly');
      const all = transaction.objectStore('clips').getAll();
      all.onsuccess = () => resolve((all.result || []).filter((row) => clipVisible(row, ownerId) && !row.deletedAt && row.snapshotBlob instanceof Blob).map((row) => normalizePersonalMaterial(row)));
      all.onerror = () => reject(all.error);
      transaction.oncomplete = () => database.close();
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  });
}
