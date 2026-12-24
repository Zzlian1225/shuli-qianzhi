import { normalizeSourceAnchor } from './reading-location.mjs';
import { readingOwnerKey } from './reading-history.mjs';

const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
const error = (message, status = 0) => Object.assign(new Error(message), { status });
const anchorKey = anchor => JSON.stringify([anchor.materialId, anchor.revision, anchor.blockId, anchor.fingerprint, anchor.selection || null]);
const sameParagraph = (a, b) => a.materialId === b.materialId && a.revision === b.revision && a.blockId === b.blockId && a.fingerprint === b.fingerprint;

// Publishing is explicit; drafts can be kept offline but are never sent by a
// connection event. A persisted request identity makes a lost receipt retryable.
export function createReaderDiscussions({
  storage, getSession = () => null, useApi = false, apiBase = '',
  fetch: fetchImpl = globalThis.fetch, requestTimeoutMs = 15000,
  idFactory = () => globalThis.crypto?.randomUUID?.() || `discussion-${Date.now()}-${Math.random().toString(36).slice(2)}`,
} = {}) {
  const owner = readingOwnerKey(getSession());
  const key = `shuliAnnotationDrafts:v1:${encodeURIComponent(owner || '')}`;
  const controllers = new Set();
  let stopped = false;
  const active = () => !stopped && !!owner && readingOwnerKey(getSession()) === owner;
  const available = () => active() && useApi && !!getSession()?.token;
  const read = () => {
    if (!active()) return {};
    try { const value = JSON.parse(storage?.getItem(key) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
    catch { return {}; }
  };
  const draftKey = (anchor, scope) => `${scope}:${anchorKey(anchor)}`;
  function getDraft(source, scope = 'private') {
    const anchor = normalizeSourceAnchor(source);
    if (!anchor || !active()) return null;
    return copy(read()[draftKey(anchor, scope)] || null);
  }
  function saveDraft(source, value, scope = 'private') {
    const anchor = normalizeSourceAnchor(source);
    if (!anchor || !active() || !['private','public'].includes(scope) || typeof value?.body !== 'string' || value.body.length > 5000) return { saved: false };
    const drafts = read(), name = draftKey(anchor, scope);
    drafts[name] = { ...drafts[name], ...copy(value), anchor };
    try { if (!storage) throw error('storage unavailable'); storage.setItem(key, JSON.stringify(drafts)); return { saved: true }; }
    catch { return { saved: false }; }
  }
  function clearDraft(source, scope = 'private', confirmed = false) {
    const anchor = normalizeSourceAnchor(source);
    if (!anchor || !active()) return { saved: false };
    const drafts = read(), name = draftKey(anchor, scope);
    if (scope === 'public' && !confirmed && drafts[name]?.pending) drafts[name] = {...drafts[name],body:''};
    else delete drafts[name];
    try { if (!storage) throw error('storage unavailable'); storage.setItem(key, JSON.stringify(drafts)); return { saved: true }; }
    catch { return { saved: false }; }
  }
  async function request(path, options = {}) {
    if (!available()) throw error('共享讨论需要连接站点服务并登录。');
    const controller = new AbortController(); controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const response = await fetchImpl(`${apiBase.replace(/\/$/, '')}/api/reader/discussions${path}`, {
        ...options, signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getSession().token}` },
      });
      if (!active()) throw error('账号已变化，请重新打开资料。', 401);
      if (!response.ok) throw error(response.status === 401 ? '登录已失效，请重新登录。' : response.status === 404 ? '资料尚未共享或已撤回。' : response.status === 429 ? '操作较频繁或存储已满，请稍后重试。' : '讨论未能完成，请保留草稿后重试。', response.status);
      const body = await response.json();
      if (!active()) throw error('账号已变化，请重新打开资料。', 401);
      return body;
    } finally { clearTimeout(timer); controllers.delete(controller); }
  }
  function validComment(value) {
    const anchor = normalizeSourceAnchor(value?.anchor);
    if (!validId(value?.id) || !anchor || value.materialId !== anchor.materialId || typeof value.body !== 'string' || !value.body.trim() || value.body.length > 5000 || typeof value.authorName !== 'string' || typeof value.canDelete !== 'boolean' || typeof value.createdAt !== 'string' || value.parentId != null && !validId(value.parentId)) throw error('收到的讨论结果不完整，请重试。');
    return { id: value.id, materialId: anchor.materialId, anchor, body: value.body, parentId: value.parentId || null, authorName: value.authorName, canDelete: value.canDelete, createdAt: value.createdAt };
  }
  return {
    available, getDraft, saveDraft, clearDraft,
    async summary(materialId) {
      const result = await request(`/summary?${new URLSearchParams({ materialId })}`);
      if (!Array.isArray(result?.groups) || result.groups.length > 2000) throw error('讨论数量暂不可用，请重试。');
      return { groups: result.groups.map(value => {
        const anchor = normalizeSourceAnchor(value?.anchor);
        if (!anchor || anchor.materialId !== materialId || !Number.isInteger(value.count) || value.count < 1 || value.count > 2000) throw error('讨论数量暂不可用，请重试。');
        return { anchor, count: value.count };
      }) };
    },
    async list(source, cursor) {
      const anchor = normalizeSourceAnchor(source);
      if (!anchor) throw error('原文位置无效。');
      const params = new URLSearchParams(Object.fromEntries(['materialId','revision','blockId','fingerprint','occurrences'].map(k => [k, String(anchor[k])])));
      if (cursor != null) params.set('cursor', cursor);
      const result = await request(`?${params}`);
      if (!Array.isArray(result?.comments) || result.comments.length > 50 || result.nextCursor !== null && !/^[1-9][0-9]*$/.test(result.nextCursor)) throw error('讨论结果不完整，请重试。');
      const comments = result.comments.map(validComment);
      if (comments.some(c => !sameParagraph(c.anchor, anchor))) throw error('讨论版本不匹配，请重新打开。');
      return { comments, nextCursor: result.nextCursor };
    },
    async publish({ anchor: source, body, parentId = null }) {
      const anchor = normalizeSourceAnchor(source);
      if (!anchor || typeof body !== 'string' || !body.trim() || body.length > 5000 || parentId !== null && !validId(parentId)) throw error('请填写 1 至 5000 字，并确认原文位置。');
      if (!available()) throw error('共享讨论需要连接站点服务并登录。');
      const draft = getDraft(anchor, 'public');
      const pending = draft?.pending?.body === body && draft.pending.parentId === parentId && validId(draft.pending.id) ? draft.pending : { id: idFactory(), body, parentId };
      if (!validId(pending.id) || !saveDraft(anchor, { body, parentId, pending }, 'public').saved) throw error('请求尚未保存到本机，请保留文字并检查浏览器存储。');
      const result = await request(`/${encodeURIComponent(pending.id)}`, { method: 'PUT', body: JSON.stringify({ id: pending.id, visibility: 'public', materialId: anchor.materialId, anchor, body, parentId }) });
      const comment = validComment(result?.comment);
      if (comment.id !== pending.id || comment.body !== body || !sameParagraph(comment.anchor, anchor) || JSON.stringify(comment.anchor.selection) !== JSON.stringify(anchor.selection)) throw error('发布回执不匹配，草稿已保留，可重试确认。');
      const current = getDraft(anchor, 'public');
      if (current?.pending?.id === pending.id) {
        if (current.body === body && (current.parentId || null) === parentId) clearDraft(anchor, 'public', true);
        else { const drafts=read(); delete current.pending; drafts[draftKey(anchor,'public')]=current; storage.setItem(key,JSON.stringify(drafts)); }
      }
      return { comment };
    },
    async remove(id) {
      if (!validId(id)) throw error('讨论标识无效。');
      const value = await request(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (value?.deleted !== true) throw error('删除未确认，请重试。');
      return { deleted: true };
    },
    dispose() { stopped = true; controllers.forEach(c => c.abort()); controllers.clear(); },
  };
}
