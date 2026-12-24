export const PERSONAL_MATERIAL_DATABASE = "shuli-reader-clips-v1";
export const PERSONAL_MATERIAL_SCHEMA_VERSION = 2;

export function currentClipOwner() {
  try {
    const session = JSON.parse(globalThis.localStorage?.getItem('mathStudySession') || 'null');
    const email = String(session?.email || '').trim().toLowerCase();
    const id = String(session?.userId || session?.id || '').trim();
    return email ? 'email:' + email : id ? 'id:' + id : 'guest';
  } catch { return 'guest'; }
}

// Old local records have no reliable author. Never deduplicate a new account's
// capture against one of them or silently assign them to the first user.
export const clipVisible = (row, ownerId) => Boolean(row && (!row.ownerId || row.ownerId === ownerId));

function clone(value) {
  if (value === undefined) return undefined;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function text(value, fallback = "") {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized || fallback;
}

function iso(clock) {
  const value = clock();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function tags(value) {
  return [...new Set((Array.isArray(value) ? value : []).map((item) => text(item)).filter(Boolean))].slice(0, 32);
}

function safeSourceHref(value, fallback) {
  const href = text(value);
  if (!href || /^(?:blob|data|javascript):/i.test(href)) return fallback;
  try {
    const parsed = new URL(href, "https://shuli.local/");
    if (parsed.origin !== "https://shuli.local") return fallback;
    return href;
  } catch {
    return fallback;
  }
}

function normalizedCrop(path) {
  const precise = (value) => Number(value.toFixed(6));
  const points = (Array.isArray(path) ? path : [])
    .filter((point) => Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
    .map(([x, y]) => [Math.min(1, Math.max(0, Number(x))), Math.min(1, Math.max(0, Number(y)))]);
  if (!points.length) return null;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return Object.freeze({
    x: precise(x),
    y: precise(y),
    width: precise(Math.max(...xs) - x),
    height: precise(Math.max(...ys) - y),
  });
}

function sourceLocator(record) {
  const documentId = text(record.sourceDocumentId, "reader-source");
  const page = Math.max(1, Math.floor(Number(record.sourcePage) || 1));
  const fallback = `material-reader.html?id=${encodeURIComponent(documentId)}&page=${page}&source=clip`;
  return Object.freeze({
    documentId,
    page,
    bounds: clone(record.sourceBounds || null),
    blockIds: [...new Set((Array.isArray(record.sourceBlockIds) ? record.sourceBlockIds : []).map((item) => text(item)).filter(Boolean))],
    title: text(record.sourceTitle, record.title),
    href: safeSourceHref(record.sourceUrl, fallback),
  });
}

export function normalizePersonalMaterial(record = {}, { now = new Date().toISOString() } = {}) {
  const createdAt = text(record.createdAt, now);
  const normalized = {
    ...clone(record),
    id: text(record.id),
    assetId: text(record.assetId, record.id ? `clip:${text(record.id)}` : ""),
    schemaVersion: PERSONAL_MATERIAL_SCHEMA_VERSION,
    kind: text(record.kind, "clip"),
    title: text(record.title, "阅读摘取"),
    subjectId: text(record.subjectId, "unassigned"),
    chapter: text(record.chapter),
    tags: tags(record.tags),
    favorite: Boolean(record.favorite),
    sourceDocumentId: text(record.sourceDocumentId, "reader-source"),
    sourceKind: text(record.sourceKind, "html-note"),
    sourcePage: Math.max(1, Math.floor(Number(record.sourcePage) || 1)),
    createdAt,
    updatedAt: text(record.updatedAt, createdAt),
    deletedAt: text(record.deletedAt) || null,
    syncState: text(record.syncState, "pending-upload"),
  };
  normalized.normalizedCrop = normalizedCrop(normalized.normalizedPath);
  normalized.sourceLocator = sourceLocator(normalized);
  return Object.freeze(normalized);
}

function openDatabase(indexedDB, name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, PERSONAL_MATERIAL_SCHEMA_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      const store = database.objectStoreNames.contains("clips")
        ? request.transaction.objectStore("clips")
        : database.createObjectStore("clips", { keyPath: "id" });
      if (!store.indexNames.contains("createdAt")) store.createIndex("createdAt", "createdAt");
      if (!store.indexNames.contains("subjectId")) store.createIndex("subjectId", "subjectId");
      if (!store.indexNames.contains("favorite")) store.createIndex("favorite", "favorite");
      if (!store.indexNames.contains("snapshotHash")) store.createIndex("snapshotHash", "snapshotHash");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error("personal material transaction aborted"));
  });
}

export async function createPersonalMaterialCatalog({
  indexedDB = globalThis.indexedDB,
  databaseName = PERSONAL_MATERIAL_DATABASE,
  ownerId = currentClipOwner(),
  idFactory = () => globalThis.crypto?.randomUUID?.() || `clip-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  clock = () => new Date(),
  monitor = null,
} = {}) {
  if (!indexedDB?.open) throw new TypeError("IndexedDB is required for personal materials");
  const database = await openDatabase(indexedDB, databaseName);

  async function allRows() {
    const transaction = database.transaction("clips", "readonly");
    const result = await requestResult(transaction.objectStore("clips").getAll());
    return (result || []).filter(row => clipVisible(row, ownerId));
  }

  async function put(row, create = false) {
    const transaction = database.transaction("clips", "readwrite");
    const store = transaction.objectStore("clips");
    if (create) store.add(clone(row));
    else store.put(clone(row));
    await transactionDone(transaction);
    return row;
  }

  async function get(id) {
    const transaction = database.transaction("clips", "readonly");
    const row = await requestResult(transaction.objectStore("clips").get(String(id)));
    return clipVisible(row, ownerId) ? normalizePersonalMaterial(row) : null;
  }

  async function saveClip(payload = {}, metadata = {}) {
    if (!payload.snapshotBlob || !text(payload.snapshotHash)) throw new TypeError("clip snapshot and hash are required");
    const rows = await allRows();
    const duplicate = rows.find((row) => row.ownerId === ownerId && text(row.snapshotHash) === text(payload.snapshotHash)
      && text(row.sourceDocumentId) === text(payload.sourceDocumentId)
      && Math.max(1, Number(row.sourcePage) || 1) === Math.max(1, Number(payload.sourcePage) || 1));
    if (duplicate) {
      const restored = normalizePersonalMaterial({ ...duplicate, deletedAt: null, updatedAt: iso(clock) });
      await put(restored);
      return restored;
    }
    const timestamp = iso(clock);
    const row = normalizePersonalMaterial({
      ...clone(payload),
      ownerId,
      id: String(idFactory()),
      title: metadata.title,
      subjectId: metadata.subjectId,
      chapter: metadata.chapter,
      tags: metadata.tags,
      favorite: metadata.favorite,
      createdAt: timestamp,
      updatedAt: timestamp,
    }, { now: timestamp });
    await put(row, true);
    return row;
  }

  async function list({ query = "", subjectId = "", favorite = false, includeDeleted = false } = {}) {
    const span = monitor?.start?.("assetSearch", { queryLength: String(query || "").length });
    try {
      const needle = text(query).toLocaleLowerCase("zh-CN");
      return (await allRows())
        .map((row) => normalizePersonalMaterial(row))
        .filter((row) => includeDeleted || !row.deletedAt)
        .filter((row) => !subjectId || row.subjectId === subjectId)
        .filter((row) => !favorite || row.favorite)
        .filter((row) => !needle || `${row.title} ${row.chapter} ${row.subjectId} ${row.tags.join(" ")}`.toLocaleLowerCase("zh-CN").includes(needle))
        .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)) || left.id.localeCompare(right.id));
    } finally {
      span?.end?.();
    }
  }

  async function update(id, patch = {}) {
    const previous = await get(id);
    if (!previous) throw new Error("personal material not found");
    const allowed = {};
    if (Object.hasOwn(patch, "title")) allowed.title = text(patch.title, previous.title);
    if (Object.hasOwn(patch, "subjectId")) allowed.subjectId = text(patch.subjectId, previous.subjectId);
    if (Object.hasOwn(patch, "chapter")) allowed.chapter = text(patch.chapter);
    if (Object.hasOwn(patch, "tags")) allowed.tags = tags(patch.tags);
    if (Object.hasOwn(patch, "favorite")) allowed.favorite = Boolean(patch.favorite);
    const next = normalizePersonalMaterial({ ...previous, ...allowed, updatedAt: iso(clock) });
    await put(next);
    return next;
  }

  async function remove(id, { isReferenced = async () => false } = {}) {
    const previous = await get(id);
    if (!previous) throw new Error("personal material not found");
    if (await isReferenced(previous)) throw new Error("personal material is still referenced");
    const next = normalizePersonalMaterial({ ...previous, deletedAt: iso(clock), updatedAt: iso(clock) });
    await put(next);
    return next;
  }

  async function restore(id) {
    const previous = await get(id);
    if (!previous) throw new Error("personal material not found");
    const next = normalizePersonalMaterial({ ...previous, deletedAt: null, updatedAt: iso(clock) });
    await put(next);
    return next;
  }

  return Object.freeze({ saveClip, list, get, update, remove, restore, close: () => database.close() });
}
