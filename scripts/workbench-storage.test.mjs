import test from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB, IDBKeyRange } from 'fake-indexeddb';
import Dexie from 'dexie';
import { createWorkbenchStorage } from '../src/workbench/storage.mjs';

const scene = (value) => ({ elements: [{ id: 'text-1', type: 'text', x: 0, y: 0, width: 100, height: 25, text: value }], appState: {}, files: {} });
const options = (ownerId, name) => ({ indexedDB, IDBKeyRange, ownerId, databaseName: name });

test('saving and reopening a board preserves full scene without exposing it to another account', async () => {
  const databaseName = `workbench-owner-${Date.now()}`;
  const alice = await createWorkbenchStorage(options('alice', databaseName));
  const bob = await createWorkbenchStorage(options('bob', databaseName));
  try {
    const saved = await alice.save({ id: 'board-1', title: '微积分', scene: scene('Alice private'), expectedRevision: 0 });
    assert.equal(saved.revision, 1);
    assert.equal((await alice.load('board-1')).scene.elements[0].text, 'Alice private');
    assert.equal(await bob.load('board-1'), null);
    assert.deepEqual(await bob.list(), []);
    await bob.save({ id: 'board-1', title: 'Bob', scene: scene('Bob private'), expectedRevision: 0 });
    assert.equal((await alice.load('board-1')).title, '微积分');
  } finally { alice.close(); bob.close(); }
});

test('a stale second tab cannot silently overwrite a newer saved board', async () => {
  const storage = await createWorkbenchStorage(options('alice', `workbench-conflict-${Date.now()}`));
  try {
    await storage.save({ id: 'board-1', scene: scene('first'), expectedRevision: 0 });
    await storage.save({ id: 'board-1', scene: scene('newer'), expectedRevision: 1 });
    await assert.rejects(() => storage.save({ id: 'board-1', scene: scene('stale'), expectedRevision: 1 }), (error) => error.code === 'revision_conflict');
    assert.equal((await storage.load('board-1')).scene.elements[0].text, 'newer');
  } finally { storage.close(); }
});

test('quota failures keep the previous saved board intact and never remove the working payload', async () => {
  const storage = await createWorkbenchStorage({ ...options('alice', `workbench-quota-${Date.now()}`), maxBoardBytes: 2000, maxOwnerBytes: 2500 });
  try {
    await storage.save({ id: 'board-1', scene: scene('small'), expectedRevision: 0 });
    const unsaved = scene('x'.repeat(3000));
    await assert.rejects(() => storage.save({ id: 'board-1', scene: unsaved, expectedRevision: 1 }), (error) => error.code === 'storage_quota');
    assert.equal(unsaved.elements[0].text.length, 3000);
    assert.equal((await storage.load('board-1')).scene.elements[0].text, 'small');
  } finally { storage.close(); }
});

test('v1 boards get owner-scoped metadata while retaining attachments and quota accounting', async () => {
  const name = 'workbench-v1-' + Date.now();
  const legacy = new Dexie(name, {indexedDB, IDBKeyRange});
  legacy.version(1).stores({ boards: '[ownerId+id], ownerId, [ownerId+updatedAt]' });
  await legacy.open();
  const oldScene = scene('original');
  oldScene.files = { f1: {id:'f1',dataURL:'data:image/png;base64,AA==', mimeType:'image/png'} };
  const row = {schemaVersion:1, id:'p', title:'旧版', revision:3, byteSize:1250, updatedAt:'2026-01-01', scene:oldScene};
  await legacy.boards.bulkPut([{ ...row, ownerId:'alice' }, { ...row, ownerId:'bob' }]);
  legacy.close();

  const db = await createWorkbenchStorage({...options('alice',name), maxOwnerBytes:1300});
  try {
    assert.deepEqual((await db.load('p')).scene, oldScene);
    assert.equal((await db.list()).length, 1);
    assert.equal('scene' in (await db.list())[0], false);
    await assert.rejects(db.save({id:'q',scene:scene('new')}), {code:'storage_quota'});
    await db.save({id:'p',title:'新版',scene:scene('new'),expectedRevision:3});
    assert.equal((await db.list())[0].revision, 4);
  } finally {db.close();}
  const inspect = new Dexie(name,{indexedDB, IDBKeyRange});
  await inspect.open();
  try {
    const metadata = await inspect.table('metadata').toArray();
    assert.equal(metadata.length, 2);
    assert.equal(metadata.some(r=>'scene' in r), false);
    assert.equal(metadata.find(r=>r.ownerId==='bob').revision,3);
  } finally {inspect.close();}
});
