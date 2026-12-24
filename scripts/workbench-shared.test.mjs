import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedSceneState, createSharedProjectsClient, selectProjectCache, protectRemoteRead } from '../src/workbench/shared-projects.mjs';

const scene = (version) => ({ elements: [{ id: 'rect', type: 'rectangle', x: 0, y: 0, width: 100, height: 80, version, versionNonce: version }], appState: {}, files: {} });
const project = (revision, { role = 'editor' } = {}) => ({ id: 'project-1', title: '共建图解', owner: 'owner@example.com', role, revision, members: [{ email: 'owner@example.com', role: 'owner' }], scene: scene(revision) });

test('a remote revision never overwrites pending local changes, even if local persistence has finished', () => {
  const state = createSharedSceneState(project(1));
  state.edit(scene(10));
  const result = state.receive(project(2));
  assert.equal(result.applied, false);
  assert.equal(result.conflict, true);
  assert.equal(state.snapshot().scene.elements[0].version, 10);
  assert.equal(state.snapshot().baseRevision, 1);
  assert.equal(state.snapshot().remoteRevision, 2);
  assert.equal(state.snapshot().dirty, true);
  const explicit = state.receive(project(2), { discardLocal: true });
  assert.equal(explicit.applied, true);
  assert.equal(state.snapshot().scene.elements[0].version, 2);
});

test('a save acknowledgment preserves changes drawn while the request was running', () => {
  const state = createSharedSceneState(project(1));
  state.edit(scene(10));
  const sent = state.snapshot().fingerprint;
  state.edit(scene(11));
  state.acknowledge({ ...project(2), scene: scene(10) }, sent);
  assert.equal(state.snapshot().baseRevision, 2);
  assert.equal(state.snapshot().scene.elements[0].version, 11);
  assert.equal(state.snapshot().dirty, true);
});

test('read-only members cannot mark remote content as an editable shared draft', () => {
  const state = createSharedSceneState(project(1, { role: 'viewer' }));
  assert.throws(() => state.edit(scene(5)), /查看/);
  assert.equal(state.snapshot().dirty, false);
});

test('a role change at the same content revision locks editing while retaining pending local recovery', () => {
  const state = createSharedSceneState(project(1));
  state.edit(scene(10));
  state.receive(project(1, { role: 'viewer' }));
  assert.equal(state.status().role, 'viewer');
  assert.equal(state.snapshot().scene.elements[0].version, 10);
  assert.throws(() => state.edit(scene(11)), /查看/);
});

test('reopening a cached draft keeps its original base revision when the server has advanced', () => {
  const original = createSharedSceneState(project(1));
  const fingerprint = original.status().baseFingerprint;
  const recovered = createSharedSceneState(project(2), { baseRevision: 1, baseFingerprint: fingerprint, scene: scene(10) });
  assert.equal(recovered.status().baseRevision, 1);
  assert.equal(recovered.status().remoteRevision, 2);
  assert.equal(recovered.receive(project(2)).conflict, true);
  assert.equal(recovered.snapshot().scene.elements[0].version, 10);
});

test('service-disabled and changed-account clients stop before sending scene data', async () => {
  let requests = 0;
  let session = { email: 'alice@example.com', token: 'one' };
  const disabled = createSharedProjectsClient({ useApi: false, getSession: () => session, fetchImpl: async () => { requests += 1; } });
  await assert.rejects(() => disabled.list(), /未连接/);
  const active = createSharedProjectsClient({ useApi: true, getSession: () => session, fetchImpl: async () => { requests += 1; } });
  session = { email: 'bob@example.com', token: 'two' };
  await assert.rejects(() => active.create('误发', scene(1)), /账号/);
  assert.equal(requests, 0);
});

test('opening a project never reuses the most recent unrelated private board as its save target', () => {
  const privateBoard = { id: 'private-important', title: '私人原稿', scene: scene(8) };
  const projectCache = { id: 'shared-project-1', sharedProject: { id: 'project-1' }, scene: scene(1) };
  assert.equal(selectProjectCache('project-1', privateBoard, null), null);
  assert.equal(selectProjectCache('project-1', privateBoard, projectCache).id, 'shared-project-1');
  assert.equal(privateBoard.scene.elements[0].version, 8);
  assert.equal(selectProjectCache('project-1', { ...privateBoard, sharedProject: projectCache.sharedProject }), null);
});

test('changing boards during load or recovery cancels the old read without touching the new canvas', async () => {
  for (const switchAt of ['load', 'backup']) {
    let current = true;
    const result = await protectRemoteRead({
      isCurrent: () => current, setLocked() {},
      readRemote: async () => { current = switchAt !== 'load'; return project(2); },
      shouldBackup: () => true,
      snapshot: () => { assert.ok(current); return scene(10); },
      saveRecovery: async () => { current = false; },
      apply: () => assert.fail('stale scene applied'),
    });
    assert.ok(result.stale);
  }
});

test('explicit remote reading locks the complete operation and aborts apply if a late edit escaped the lock', async () => {
  let locked = false; let local = scene(10); let applied = false; let recover;
  const result = await protectRemoteRead({
    setLocked: (value) => { locked = value; },
    readRemote: async () => { assert.equal(locked, true); return project(2); },
    snapshot: () => structuredClone(local),
    shouldBackup: () => true,
    saveRecovery: async (snapshot) => { assert.equal(locked, true); recover = snapshot; local = scene(11); },
    apply: async () => { applied = true; },
  });
  assert.equal(result.lateChange, true);
  assert.equal(applied, false);
  assert.equal(recover.elements[0].version, 10);
  assert.equal(local.elements[0].version, 11);
  assert.equal(locked, false);
});
