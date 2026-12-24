import Dexie from 'dexie';
import { MAX_BOARD_BYTES, normalizeScene, sceneByteSize } from './scene.mjs';

function boardMetadata({ scene: _scene, ...metadata }) {
  return metadata;
}

export async function createWorkbenchStorage({ ownerId, indexedDB, IDBKeyRange, databaseName = 'shuli-workbench-v1', maxBoardBytes = MAX_BOARD_BYTES, maxOwnerBytes = 128 * 1024 * 1024 } = {}) {
  if (!String(ownerId || '').trim()) throw new TypeError('workspace owner is required');
  const owner = String(ownerId);
  const db = new Dexie(databaseName, { ...(indexedDB ? { indexedDB } : {}), ...(IDBKeyRange ? { IDBKeyRange } : {}) });
  db.version(1).stores({ boards: '[ownerId+id], ownerId, [ownerId+updatedAt]' });
  // Reading the list or checking quota should never deserialize all embedded images.
  db.version(2).stores({ metadata: '[ownerId+id], ownerId' }).upgrade(async tx => {
    const metadata = [];
    await tx.table('boards').each(row => { metadata.push(boardMetadata(row)); });
    if (metadata.length) await tx.table('metadata').bulkPut(metadata);
  });
  await db.open();
  const publicRow = (row) => row ? structuredClone(row) : null;
  return Object.freeze({
    async list() {
      return (await db.metadata.where('ownerId').equals(owner).toArray())
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async load(id) { return publicRow(await db.boards.get([owner, String(id)])); },
    async save({ id, title = '未命名画板', scene, expectedRevision = 0, sharedProject = null } = {}) {
      if (!String(id || '').trim()) throw new TypeError('board id is required');
      const normalized = normalizeScene(scene);
      const byteSize = sceneByteSize(normalized);
      const quotaError = () => Object.assign(new Error('本机画板空间不足。画布仍保留在页面中，请先导出备份，或减少图片后重试。'), { code: 'storage_quota' });
      if (byteSize > maxBoardBytes) throw quotaError();
      try {
        return await db.transaction('rw', db.boards, db.metadata, async () => {
          const previous = await db.metadata.get([owner, String(id)]);
          if (Number(previous?.revision || 0) !== Number(expectedRevision)) throw Object.assign(new Error('另一个页面已更新此画板。当前内容仍保留，请另存为新画板，避免覆盖。'), { code: 'revision_conflict' });
          const rows = await db.metadata.where('ownerId').equals(owner).toArray();
          if (rows.reduce((sum, row) => sum + (row.id === String(id) ? 0 : Number(row.byteSize || 0)), byteSize) > maxOwnerBytes) throw quotaError();
          const timestamp = new Date().toISOString();
          const row = { schemaVersion: 1, ownerId: owner, id: String(id), title: String(title || '').trim().slice(0, 160) || '未命名画板', scene: normalized, revision: Number(previous?.revision || 0) + 1, byteSize, createdAt: previous?.createdAt || timestamp, updatedAt: timestamp, sharedProject: sharedProject ? structuredClone(sharedProject) : null };
          await db.boards.put(row);
          await db.metadata.put(boardMetadata(row));
          return publicRow(row);
        });
      } catch (error) {
        if (error.name === 'QuotaExceededError' || error.inner?.name === 'QuotaExceededError') throw quotaError();
        throw error;
      }
    },
    close() { db.close(); },
  });
}
