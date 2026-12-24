import { normalizeScene, readWorkspaceOwner, sceneFingerprint } from './scene.mjs';

// Paper is board content. Theme, tools and viewport are personal.
export function sharedSceneFingerprint(scene) {
  const { viewBackgroundColor = '#ffffff', shuliPaper } = scene.appState || {};
  return sceneFingerprint({ ...scene, appState: { viewBackgroundColor, shuliPaper } });
}

export function hasLocalDraft(scene, baseFingerprint) {
  // A clean cache written by earlier versions only fingerprinted elements and files.
  return sharedSceneFingerprint(scene) !== baseFingerprint &&
    sceneFingerprint({ ...scene, appState: {} }) !== baseFingerprint;
}
const serviceError = (message, status = 0, current = null) => Object.assign(new Error(message), { status, current });

export function selectProjectCache(id, ...records) {
  return records.find(row => row?.sharedProject?.id === id && row.id === `shared-${id}`) || null;
}

// A recovery write may outlive either the active board or the edit it captures.
export async function protectRemoteRead({ setLocked, readRemote, snapshot, shouldBackup, saveRecovery, apply, isCurrent = () => true }) {
  setLocked(true);
  try {
    const remote = await readRemote();
    if (!isCurrent()) return { stale: true };
    const pending = shouldBackup();
    if (pending) {
      const local = snapshot();
      const captured = sharedSceneFingerprint(local);
      await saveRecovery(local);
      if (!isCurrent()) return { stale: true };
      if (sharedSceneFingerprint(snapshot()) !== captured) return { lateChange: true };
    }
    await apply(remote, pending);
    return { stale: !isCurrent() };
  } finally {
    setLocked(false);
  }
}

function validProject(value) {
  if (!value || typeof value.id !== 'string' || !Number.isInteger(value.revision) || value.revision < 1 || !['owner', 'editor', 'viewer'].includes(value.role)) throw new TypeError('工程数据不完整，请重新读取。');
  return { ...value, scene: normalizeScene(value.scene), members: Array.isArray(value.members) ? value.members : [] };
}

export function createSharedSceneState(input, recovery = null) {
  let project = validProject(input);
  let scene = project.scene;
  let baseFingerprint = sharedSceneFingerprint(scene);
  let fingerprint = baseFingerprint;
  let remoteRevision = project.revision;
  if (recovery && Number.isInteger(recovery.baseRevision) && recovery.baseRevision > 0 && recovery.baseRevision <= project.revision && typeof recovery.baseFingerprint === 'string') {
    project.revision = recovery.baseRevision;
    scene = normalizeScene(recovery.scene);
    baseFingerprint = recovery.baseFingerprint;
    fingerprint = sharedSceneFingerprint(scene);
  }
  const status = () => ({ id: project.id, role: project.role, baseRevision: project.revision, remoteRevision, fingerprint, baseFingerprint, dirty: fingerprint !== baseFingerprint });
  return Object.freeze({
    status,
    snapshot: () => ({ ...status(), scene: structuredClone(scene) }),
    edit(nextScene) {
      if (project.role === 'viewer') throw new Error('此工程只有查看权限，请另存为私人画板后修改。');
      scene = normalizeScene(nextScene); fingerprint = sharedSceneFingerprint(scene);
      return status();
    },
    receive(value, { discardLocal = false } = {}) {
      const next = validProject(value);
      if (next.id !== project.id) throw new Error('工程标识不匹配。');
      if (next.revision < project.revision) return { applied: false, stale: true };
      project.role = next.role;
      remoteRevision = Math.max(remoteRevision, next.revision);
      if (!discardLocal && fingerprint !== baseFingerprint) return { applied: false, conflict: next.revision > project.revision };
      project = next; scene = next.scene; baseFingerprint = sharedSceneFingerprint(scene); fingerprint = baseFingerprint;
      return { applied: true, project: structuredClone(next) };
    },
    acknowledge(value, sentFingerprint) {
      const next = validProject(value);
      if (next.id !== project.id || next.revision < project.revision) throw new Error('工程保存回执与当前版本不匹配。');
      project = next; remoteRevision = Math.max(remoteRevision, next.revision); baseFingerprint = sharedSceneFingerprint(next.scene);
      if (fingerprint === sentFingerprint) { scene = next.scene; fingerprint = baseFingerprint; }
      return status();
    },
  });
}

export function createSharedProjectsClient({ useApi = false, apiBase = '', getSession = () => null, fetchImpl = globalThis.fetch?.bind(globalThis), timeoutMs = 20_000 } = {}) {
  const owner = readWorkspaceOwner(getSession());
  const controllers = new Set();
  let stopped = false;
  const active = () => !stopped && owner === readWorkspaceOwner(getSession());
  const available = () => active() && useApi && Boolean(getSession()?.token);
  const path = (suffix) => `${String(apiBase).replace(/\/$/, '')}/api/workbench${suffix}`;
  function requireConnection() {
    if (!active()) throw serviceError('账号已变化，请重新打开工作台。', 401);
    if (!useApi) throw serviceError('共建服务未连接，当前可继续使用本机画板。');
    if (!getSession()?.token) throw serviceError('请先登录内部账号，再打开共建工程。', 401);
  }
  async function request(suffix, { method = 'GET', body } = {}) {
    requireConnection();
    const controller = new AbortController(); controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(path(suffix), { method, signal: controller.signal, headers: { Authorization: `Bearer ${getSession().token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      const payload = await response.json().catch(() => ({}));
      if (!active()) throw serviceError('账号已变化，请重新打开工作台。', 401);
      if (!response.ok) {
        const message = response.status === 409 ? '工程已有新版本。本机修改已保留，请先导出或另存为私人画板，再主动读取工程版本。' : response.status === 401 ? '登录已失效，请重新登录。' : response.status === 403 ? '当前权限不允许修改此工程。' : response.status === 404 ? '工程不存在或你已没有访问权限。' : response.status === 413 ? '共建工程超过 12 MB，请减少图片或保留为本机画板。' : '共建操作未完成，请保留本机画板并重试。';
        throw serviceError(message, response.status, payload.current || null);
      }
      return payload;
    } catch (error) {
      if (error.name === 'AbortError') throw serviceError('共建请求超时，本机画板仍保留，可稍后重新读取工程确认。');
      throw error;
    } finally { clearTimeout(timer); controllers.delete(controller); }
  }
  return Object.freeze({
    available,
    list: () => request('/projects'),
    load: (id) => request(`/projects/${encodeURIComponent(id)}`),
    create: (title, scene) => request('/projects', { method: 'POST', body: { title, scene: normalizeScene(scene) } }),
    save: (id, baseRevision, scene) => request(`/projects/${encodeURIComponent(id)}/scene`, { method: 'PUT', body: { baseRevision, scene: normalizeScene(scene) } }),
    invite: (id, email, role) => request(`/projects/${encodeURIComponent(id)}/invitations`, { method: 'POST', body: { email, role } }),
    changeMember: (id, email, role) => request(`/projects/${encodeURIComponent(id)}/members/${encodeURIComponent(email)}`, role ? { method: 'PATCH', body: { role } } : { method: 'DELETE' }),
    invitations: () => request('/invitations'),
    accept: (id) => request(`/invitations/${encodeURIComponent(id)}/accept`, { method: 'POST', body: {} }),
    watch(id, { onRevision = () => {}, onError = () => {} } = {}) {
      requireConnection();
      const controller = new AbortController(); controllers.add(controller);
      (async () => {
        const response = await fetchImpl(path(`/projects/${encodeURIComponent(id)}/events`), { signal: controller.signal, headers: { Authorization: `Bearer ${getSession().token}`, Accept: 'text/event-stream' } });
        if (!response.ok || !response.body) throw serviceError('工程更新通知暂不可用，可点击“读取工程版本”刷新。', response.status);
        const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
        while (!controller.signal.aborted && active()) {
          const { value, done } = await reader.read(); if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r/g, '');
          if (buffer.length > 100_000) throw new Error('工程通知格式无效。');
          let split;
          while ((split = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, split); buffer = buffer.slice(split + 2);
            if (!block.split('\n').some((line) => line === 'event: revision' || line === 'event:revision')) continue;
            const data = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
            let event; try { event = JSON.parse(data); } catch { continue; }
            if (active() && event.projectId === id && Number.isInteger(event.revision)) await onRevision(event);
          }
        }
        if (!controller.signal.aborted && active()) throw new Error('工程连接已关闭，请重新读取工程以确认权限与最新版本。');
      })().catch((error) => { if (!controller.signal.aborted && active()) onError(error); }).finally(() => controllers.delete(controller));
      return () => { controller.abort(); controllers.delete(controller); };
    },
    dispose() { stopped = true; controllers.forEach((controller) => controller.abort()); controllers.clear(); },
  });
}
