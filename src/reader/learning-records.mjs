import { normalizeSourceAnchor } from "./reading-location.mjs";
import { readingOwnerKey } from "./reading-history.mjs";

const RECORDS_KEY_PREFIX = "shuliLearningRecords:v1:";
const MAX_RECORDS = 500;
const MAX_BODY = 5000;
const MAX_TITLE = 300;

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const safeNow = clock => { try { return new Date(clock()).toISOString(); } catch { return new Date(0).toISOString(); } };
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function validMaterialId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f]/.test(value);
}

function validId(value) { return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(value); }

function normalizeInput(input, { idFactory }) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const materialId = input.materialId;
  const anchor = normalizeSourceAnchor(input.anchor);
  if (!validMaterialId(materialId) || !anchor || anchor.materialId !== materialId) return null;
  const kind = input.kind || "annotation";
  if (kind !== "annotation" && kind !== "position") return null;
  const id = input.id == null ? String(idFactory()) : String(input.id);
  if (!validId(id)) return null;
  const deleted = input.deleted === true;
  if (input.deleted !== undefined && typeof input.deleted !== "boolean") return null;
  if (!deleted && input.body !== undefined && typeof input.body !== "string") return null;
  if (!deleted && input.title !== undefined && typeof input.title !== "string") return null;
  const body = deleted ? "" : String(input.body ?? "");
  const title = deleted ? "" : String(input.title ?? "");
  if (body.length > MAX_BODY || title.length > MAX_TITLE || /[\u0000]/.test(body) || /[\u0000]/.test(title)) return null;
  return { id, kind, materialId, anchor: clone(anchor), body, title, deleted };
}

function publicFields(record) {
  return {
    id: record.id, kind: record.kind, materialId: record.materialId, anchor: clone(record.anchor),
    body: record.deleted ? "" : record.body, title: record.deleted ? "" : record.title,
    version: Number.isInteger(record.version) ? record.version : 0,
    updatedAt: record.updatedAt, deleted: Boolean(record.deleted), mutationId: record.mutationId,
    pending: Boolean(record.pending), serverVersion: Number.isInteger(record.serverVersion) ? record.serverVersion : 0,
    conflict: clone(record.conflict || null),
  };
}

export function createLearningRecords({
  storage = globalThis.localStorage,
  ownerKey,
  getSession = () => null,
  apiBase = "",
  useApi = false,
  fetch: fetchImpl = globalThis.fetch,
  clock = () => new Date(),
  idFactory = () => globalThis.crypto?.randomUUID?.() || `record-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  requestTimeoutMs = 15000,
  onChange = () => {},
} = {}) {
  let stopped = false;
  let syncing = false;
  let state = "local";
  const flights = new Map();
  const controllers = new Set();
  let queue = Promise.resolve();
  const initialOwner = ownerKey || readingOwnerKey(getSession());
  const key = initialOwner ? `${RECORDS_KEY_PREFIX}${encodeURIComponent(initialOwner)}` : "";
  const active = () => Boolean(!stopped && initialOwner && readingOwnerKey(getSession()) === initialOwner && key && storage);
  const safeRead = () => {
    if (!active()) return null;
    try {
      const raw = storage.getItem(key);
      if (raw == null) return empty();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.records) || (parsed.drafts !== undefined && (!parsed.drafts || Array.isArray(parsed.drafts) || typeof parsed.drafts !== "object"))) return null;
      return { records: parsed.records, drafts: parsed.drafts || {} };
    } catch { return null; }
  };
  const empty = () => ({ records: [], drafts: {} });
  const write = next => {
    if (!active()) return { saved: false, reason: "auth" };
    try {
      storage.setItem(key, JSON.stringify(next));
      onChange();
      return { saved: true };
    } catch { return { saved: false, reason: "unavailable" }; }
  };
  const update = updater => {
    const current = safeRead();
    if (!current) return { saved: false, reason: active() ? "corrupt" : "auth" };
    const next = updater(current);
    if (!next) return { saved: false, reason: "invalid" };
    return write(next);
  };
  const readRecords = () => {
    const value = safeRead();
    return value?.records.filter(item => item && typeof item === "object" && validId(item.id) && validMaterialId(item.materialId)) || [];
  };
  const visible = materialId => readRecords().filter(item => item.materialId === materialId && !item.deleted).map(publicFields);
  const get = id => {
    const row = readRecords().find(item => item.id === id);
    return row ? publicFields(row) : null;
  };
  const save = input => {
    const normalized = normalizeInput(input, { idFactory });
    if (!normalized || !active()) return { saved: false, reason: normalized ? "auth" : "invalid" };
    const updatedAt = safeNow(clock);
    const result = update(({ records, drafts }) => {
      const index = records.findIndex(item => item.id === normalized.id);
      if (index < 0 && records.length >= MAX_RECORDS) return null;
      const previous = index >= 0 ? records[index] : null;
      if (previous && (previous.materialId !== normalized.materialId || previous.kind !== normalized.kind)) return null;
      const next = {
        ...normalized,
        version: previous?.version || 0,
        serverVersion: previous?.serverVersion || 0,
        pending: true,
        conflict: previous?.conflict || (previous && input.expectedMutationId !== undefined && input.expectedMutationId !== previous.mutationId ? { ...publicFields(previous), sent: clone(previous.sent || null) } : null),
        sent: previous?.sent || null,
        mutationId: String(idFactory()),
        updatedAt,
      };
      const nextRecords = [...records];
      if (index >= 0) nextRecords[index] = next; else nextRecords.push(next);
      return { records: nextRecords, drafts };
    });
    if (result.saved) setState(useApi ? "pending" : "local");
    return result.saved ? { saved: true, record: get(normalized.id) } : result;
  };
  const remove = id => {
    if (!validId(id) || !active()) return { saved: false, reason: "auth" };
    const result = update(({ records, drafts }) => {
      const index = records.findIndex(item => item.id === id);
      if (index < 0) return null;
      const current = records[index];
      records = records.slice();
      records[index] = { ...current, body: "", title: "", deleted: true, pending: true, mutationId: String(idFactory()), updatedAt: safeNow(clock) };
      return { records, drafts };
    });
    if (result.saved) setState(useApi ? "pending" : "local");
    return result.saved ? { saved: true, record: get(id) } : result;
  };
  const saveDraft = (materialId, value) => {
    if (!validMaterialId(materialId) || !value || typeof value !== "object" || Array.isArray(value)) return { saved: false, reason: "invalid" };
    const anchor = normalizeSourceAnchor(value.anchor);
    const body = value.body;
    if (!anchor || anchor.materialId !== materialId || typeof body !== "string" || body.length > MAX_BODY || /[\u0000]/.test(body)) return { saved: false, reason: "invalid" };
    const draft = { anchor: clone(anchor), body, ...(validId(value.editId) ? { editId: value.editId } : {}), ...(validId(value.baseMutationId) ? { baseMutationId: value.baseMutationId } : {}) };
    const result = update(({ records, drafts }) => ({ records, drafts: { ...drafts, [materialId]: draft } }));
    return result.saved ? { saved: true, draft: clone(draft) } : result;
  };
  const getDraft = materialId => {
    if (!active()) return null;
    const value = safeRead();
    return clone(value?.drafts?.[materialId] || null);
  };
  const clearDraft = materialId => {
    if (!validMaterialId(materialId)) return { saved: false, reason: "invalid" };
    const result = update(({ records, drafts }) => {
      if (!Object.prototype.hasOwnProperty.call(drafts, materialId)) return { records, drafts };
      const nextDrafts = { ...drafts }; delete nextDrafts[materialId];
      return { records, drafts: nextDrafts };
    });
    return result;
  };
  const setState = next => { state = next; onChange(); return state; };
  const sameRemote = (local, remote) => equal(
    { id: local.id, kind: local.kind, materialId: local.materialId, anchor: local.anchor, body: local.body, title: local.title, deleted: Boolean(local.deleted), mutationId: local.mutationId },
    { id: remote.id, kind: remote.kind, materialId: remote.materialId, anchor: remote.anchor, body: remote.body, title: remote.title, deleted: Boolean(remote.deleted), mutationId: remote.mutationId },
  );
  function validRemote(value, materialId) {
    const normalized = normalizeInput(value, { idFactory: () => "" });
    if (!normalized || value.materialId !== materialId || !validId(value.id) || !validId(value.mutationId)
      || !Number.isInteger(value.version) || value.version < 1 || typeof value.updatedAt !== "string"
      || !Number.isFinite(Date.parse(value.updatedAt))) throw new Error("invalid-response");
    return { ...normalized, version: value.version, updatedAt: value.updatedAt, mutationId: value.mutationId };
  }
  const requireSaved = result => { if (!result.saved) throw new Error(result.reason || "unavailable"); };
  function mergeRemote(remote) {
    requireSaved(update(({ records, drafts }) => {
      const local = records.find(row => row.id === remote.id);
      if (local && (local.materialId !== remote.materialId || local.kind !== remote.kind)) throw new Error("invalid-response");
      if (local && remote.version < (local.serverVersion || 0)) return { records, drafts };
      let next;
      if (local?.pending && !sameRemote(local, remote)) {
        // Acknowledging the persisted outgoing snapshot must not replace a newer edit.
        if (local.sent && sameRemote(local.sent, remote)) {
          let conflict = local.conflict || null;
          if (conflict?.sent && sameRemote(conflict.sent, remote)) {
            conflict = sameRemote(conflict, remote) ? remote : { ...conflict, version: remote.version, serverVersion: remote.version, sent: null };
          }
          next = { ...local, version: remote.version, serverVersion: remote.version, sent: null, conflict };
        } else if ((local.serverVersion || 0) === remote.version) return { records, drafts };
        else next = { ...local, conflict: remote, sent: null };
      } else next = { ...remote, pending: false, serverVersion: remote.version, conflict: null, sent: null };
      return { records: local ? records.map(row => row.id === remote.id ? next : row) : [...records, next], drafts };
    }));
  }
  async function runSync(materialId) {
    if (!active()) return { saved: false, reason: "auth" };
    const session = getSession();
    if (!session?.token) { setState("auth-error"); return { saved: false, reason: "auth" }; }
    const current = () => active() && getSession()?.token === session.token;
    const check = () => { if (!current()) throw new Error("auth"); };
    const controller = new AbortController();
    controllers.add(controller);
    const headers = { Accept: "application/json", Authorization: `Bearer ${session.token}` };
    async function request(url, options = {}) {
      check();
      const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
      try {
        const response = await fetchImpl(url, { ...options, headers: { ...headers, ...options.headers }, signal: controller.signal });
        check();
        if (!response.ok && response.status !== 409) {
          throw new Error(response.status === 401 ? "auth" : response.status >= 500 ? "offline" : "http");
        }
        const payload = await response.json();
        check();
        return { response, payload };
      } finally { clearTimeout(timeout); }
    }
    syncing = true; setState("syncing");
    try {
      if (!safeRead()) throw new Error("corrupt");
      const { response, payload } = await request(`${apiBase}/api/reader/records?materialId=${encodeURIComponent(materialId)}`);
      if (!response.ok || !Array.isArray(payload?.records) || payload.records.length > MAX_RECORDS) throw new Error("invalid-response");
      const remoteRows = payload.records.map(row => validRemote(row, materialId));
      if (new Set(remoteRows.map(row => row.id)).size !== remoteRows.length) throw new Error("invalid-response");
      remoteRows.forEach(mergeRemote);
      // Read fresh storage each time: the editor or another tab may change a row while a request is in flight.
      let uploads = 0;
      while (uploads++ < MAX_RECORDS * 2) {
        check();
        const local = readRecords().find(row => row.materialId === materialId && row.pending && !row.conflict);
        if (!local) break;
        const sent = local.sent || { ...publicFields(local), baseVersion: local.serverVersion || 0 };
        requireSaved(update(({ records, drafts }) => ({
          records: records.map(row => row.id === local.id ? { ...row, sent } : row), drafts,
        })));
        const { response: written, payload: ack } = await request(`${apiBase}/api/reader/records/${encodeURIComponent(local.id)}`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ baseVersion: sent.baseVersion, mutationId: sent.mutationId, kind: sent.kind,
            materialId: sent.materialId, anchor: sent.anchor, body: sent.body, title: sent.title, deleted: sent.deleted }),
        });
        const remote = validRemote(written.status === 409 ? ack?.current : ack?.record, materialId);
        if (remote.id !== local.id || remote.kind !== local.kind) throw new Error("invalid-response");
        if (written.ok && !sameRemote(sent, remote) && remote.version <= sent.baseVersion) throw new Error("invalid-response");
        mergeRemote(remote);
        // A malformed or unexpected acknowledgement must never cause an endless resend.
        if (written.status === 409 || !sameRemote(sent, remote)) {
          requireSaved(update(({ records, drafts }) => ({
            records: records.map(row => row.id === local.id && row.pending ? { ...row, conflict: remote, sent: null } : row), drafts,
          })));
        }
      }
      const rows = readRecords().filter(row => row.materialId === materialId);
      const next = rows.some(row => row.conflict) ? "conflict" : rows.some(row => row.pending) ? "pending" : "synced";
      setState(next);
      return { saved: next === "synced", records: visible(materialId), ...(next === "synced" ? {} : { reason: next }) };
    } catch (error) {
      const reason = error.message;
      if (!stopped) setState(reason === "auth" ? "auth-error" : ["corrupt", "unavailable", "invalid-response", "http"].includes(reason) ? "unavailable" : "offline");
      return { saved: false, reason };
    } finally { syncing = false; controllers.delete(controller); if (active()) onChange(); }
  }
  function sync(materialId) {
    if (stopped || !useApi || !validMaterialId(materialId)) return Promise.resolve({ saved: false, reason: "disabled" });
    if (flights.has(materialId)) return flights.get(materialId);
    const flight = queue.then(() => runSync(materialId)).finally(() => flights.delete(materialId));
    flights.set(materialId, flight);
    queue = flight.catch(() => {});
    return flight;
  }

  const resolveConflict = (id, choice) => {
    if (!active() || !["local", "remote"].includes(choice)) return { saved: false, reason: "invalid" };
    const result = update(({ records, drafts }) => {
      const row = records.find(item => item.id === id);
      if (!row?.conflict) return null;
      if (choice === "remote") return { records: records.map(item => item.id === id ? { ...row.conflict, pending: Boolean(row.conflict.pending), serverVersion: row.conflict.serverVersion ?? row.conflict.version, conflict: null, sent: row.conflict.sent || null } : item), drafts };
      return { records: records.map(item => item.id === id ? { ...item, version: row.conflict.version, serverVersion: row.conflict.serverVersion ?? row.conflict.version, pending: true, conflict: null, sent: row.conflict.pending ? row.sent || row.conflict.sent || null : null, mutationId: String(idFactory()), updatedAt: safeNow(clock) } : item), drafts };
    });
    if (result.saved) setState(useApi ? "pending" : "local");
    return result;
  };
  return {
    list: materialId => visible(materialId), get, save, remove, getDraft, saveDraft, clearDraft, sync, resolveConflict,
    conflicts: materialId => readRecords().filter(row => row.materialId === materialId && row.conflict).map(publicFields),
    status: () => ({ state, syncing, ownerKey: initialOwner }),
    dispose: () => { stopped = true; controllers.forEach(controller => controller.abort()); },
  };
}
