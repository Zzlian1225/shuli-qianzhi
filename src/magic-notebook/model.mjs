// Magic Notebook fixed-page domain. This is an independent implementation
// informed by PenEcho 0.6.0's page/block transaction model (AGPL-3.0-only).

export const MAGIC_NOTEBOOK_SCHEMA_VERSION = 1;

export const PAGE_SIZES = deepFreeze({
  A4: { width: 595.28, height: 841.89 },
  A5: { width: 419.53, height: 595.28 },
  Letter: { width: 612, height: 792 },
});

const canonicalPages = new WeakSet();
const canonicalNotebooks = new WeakSet();

function deepClone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function positive(value, label) {
  const number = finite(value, label);
  if (number <= 0) throw new RangeError(`${label} must be positive`);
  return number;
}

function identifier(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new TypeError(`${label} is required`);
  return normalized;
}

function generatedId(prefix) {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `${prefix}-${uuid || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

function freezePage(page) {
  const frozen = deepFreeze(page);
  canonicalPages.add(frozen);
  return frozen;
}

function freezeNotebook(notebook) {
  const frozen = deepFreeze(notebook);
  canonicalNotebooks.add(frozen);
  return frozen;
}

function canonicalNotebook(notebook) {
  return canonicalNotebooks.has(notebook) ? notebook : createNotebook(notebook);
}

function evolvePage(page, patch = {}) {
  if (!canonicalPages.has(page)) throw new TypeError("page must be canonical");
  return freezePage({ ...page, ...patch });
}

function evolveNotebook(notebook, patch = {}) {
  if (!canonicalNotebooks.has(notebook)) throw new TypeError("notebook must be canonical");
  return freezeNotebook({ ...notebook, ...patch, revision: notebook.revision + 1 });
}

function normalizePageOrder(pages) {
  return pages.map((page, order) => page.order === order ? page : evolvePage(page, { order }));
}

function normalizeTemplate(template = { kind: "blank" }) {
  const normalized = deepClone(template && typeof template === "object" ? template : { kind: "blank" });
  normalized.kind = String(normalized.kind || "blank").trim() || "blank";
  if (!["blank", "ruled", "grid", "dot", "cornell"].includes(normalized.kind)) throw new TypeError(`unsupported page template: ${normalized.kind}`);
  return normalized;
}

function resolveSize(input = {}) {
  const named = typeof input.size === "string" ? input.size : input.sizeName;
  const orientation = input.orientation === "landscape" ? "landscape" : "portrait";
  let source;
  let sizeName = "custom";
  if (named) {
    if (!Object.hasOwn(PAGE_SIZES, named)) throw new TypeError(`unsupported page size: ${named}`);
    source = PAGE_SIZES[named];
    sizeName = named;
  } else if (input.size && typeof input.size === "object") {
    source = input.size;
  } else if (input.width !== undefined || input.height !== undefined) {
    source = { width: input.width, height: input.height };
  } else {
    source = PAGE_SIZES.A4;
    sizeName = "A4";
  }
  const width = positive(source.width, "page width");
  const height = positive(source.height, "page height");
  if (width < 72 || height < 72 || width > 2880 || height > 2880) {
    throw new RangeError("page dimensions must be between 72 and 2880 page units");
  }
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  const dimensions = orientation === "landscape" ? { width: long, height: short } : { width: short, height: long };
  return { sizeName, orientation, width: Math.round(dimensions.width * 100) / 100, height: Math.round(dimensions.height * 100) / 100 };
}

export function createPage(input = {}) {
  const dimensions = resolveSize(input);
  const objects = Array.isArray(input.objects) ? deepClone(input.objects) : [];
  return freezePage({
    schemaVersion: MAGIC_NOTEBOOK_SCHEMA_VERSION,
    id: identifier(input.id || generatedId("page"), "page.id"),
    order: Number.isInteger(input.order) && input.order >= 0 ? input.order : 0,
    sizeName: dimensions.sizeName,
    orientation: dimensions.orientation,
    size: { width: dimensions.width, height: dimensions.height },
    template: normalizeTemplate(input.template),
    objects,
    revision: Number.isInteger(input.revision) && input.revision >= 0 ? input.revision : 0,
  });
}

function normalizePages(pages) {
  if (!Array.isArray(pages) || !pages.length) throw new TypeError("a notebook requires at least one page");
  const ids = new Set();
  return pages.map((page, order) => {
    const normalized = createPage({ ...deepClone(page), order });
    if (ids.has(normalized.id)) throw new TypeError("page ids must be unique");
    ids.add(normalized.id);
    return normalized;
  });
}

export function createNotebook(input = {}) {
  const pages = input.pages || [createPage({ size: input.pageSize || "A4", template: input.template })];
  const notebook = {
    schemaVersion: MAGIC_NOTEBOOK_SCHEMA_VERSION,
    id: identifier(input.id || generatedId("notebook"), "notebook.id"),
    title: String(input.title || "未命名魔法笔记").trim().slice(0, 160) || "未命名魔法笔记",
    subjectId: String(input.subjectId || "unassigned").trim() || "unassigned",
    pages: normalizePages(pages),
    revision: Number.isInteger(input.revision) && input.revision >= 0 ? input.revision : 0,
  };
  if (Number.isInteger(input.canvasEngineVersion) && input.canvasEngineVersion > 0) notebook.canvasEngineVersion = input.canvasEngineVersion;
  if (Number.isInteger(input.migratedFromRevision) && input.migratedFromRevision >= 0) notebook.migratedFromRevision = input.migratedFromRevision;
  return freezeNotebook(notebook);
}

export function appendPage(notebook, page) {
  const current = canonicalNotebook(notebook);
  const nextPage = createPage(page);
  if (current.pages.some((item) => item.id === nextPage.id)) throw new TypeError("page ids must be unique");
  return evolveNotebook(current, { pages: normalizePageOrder([...current.pages, nextPage]) });
}

export function reorderPages(notebook, orderedPageIds) {
  const current = canonicalNotebook(notebook);
  const ids = Array.isArray(orderedPageIds) ? orderedPageIds.map(String) : [];
  const unique = new Set(ids);
  if (ids.length !== current.pages.length || unique.size !== current.pages.length || current.pages.some((page) => !unique.has(page.id))) {
    throw new TypeError("reorder must include every page exactly once");
  }
  const byId = new Map(current.pages.map((page) => [page.id, page]));
  return evolveNotebook(current, { pages: normalizePageOrder(ids.map((id) => byId.get(id))) });
}

function removePage(notebook, pageId) {
  const remaining = notebook.pages.filter((page) => page.id !== pageId);
  if (remaining.length === notebook.pages.length) throw new TypeError(`unknown page: ${pageId}`);
  if (!remaining.length) throw new RangeError("a notebook must retain at least one page");
  return evolveNotebook(notebook, { pages: normalizePageOrder(remaining) });
}

function patchPage(notebook, pageId, patch = {}) {
  const pageIndex = notebook.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) throw new TypeError(`unknown page: ${pageId}`);
  const page = notebook.pages[pageIndex];
  const size = patch.size ?? patch.sizeName ?? (page.sizeName === "custom" ? page.size : page.sizeName);
  const nextPage = createPage({
    ...page,
    size,
    orientation: patch.orientation ?? page.orientation,
    template: patch.template ?? page.template,
    objects: page.objects,
    revision: page.revision + 1,
  });
  const pages = notebook.pages.map((item, index) => index === pageIndex ? nextPage : item);
  return evolveNotebook(notebook, { pages });
}

function duplicatePage(notebook, pageId, newPageId) {
  const pageIndex = notebook.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) throw new TypeError(`unknown page: ${pageId}`);
  const source = notebook.pages[pageIndex];
  const id = identifier(newPageId, "newPageId");
  if (notebook.pages.some((page) => page.id === id)) throw new TypeError("page ids must be unique");
  const duplicate = createPage({
    ...source,
    id,
    order: pageIndex + 1,
    objects: source.objects.map((object) => ({ ...object, pageId: id })),
    revision: 0,
  });
  const pages = [...notebook.pages.slice(0, pageIndex + 1), duplicate, ...notebook.pages.slice(pageIndex + 1)];
  return evolveNotebook(notebook, { pages: normalizePageOrder(pages) });
}

function putObject(notebook, pageId, object) {
  const pageIndex = notebook.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) throw new TypeError(`unknown page: ${pageId}`);
  const page = notebook.pages[pageIndex];
  const value = deepClone(object);
  const id = identifier(value.id || generatedId("object"), "object.id");
  const nextObject = deepFreeze({ ...value, id });
  const objects = [...page.objects.filter((item) => item.id !== id), nextObject];
  const nextPage = evolvePage(page, { objects, revision: page.revision + 1 });
  const pages = notebook.pages.map((item, index) => index === pageIndex ? nextPage : item);
  return evolveNotebook(notebook, { pages });
}

function deleteObject(notebook, pageId, objectId) {
  const page = notebook.pages.find((item) => item.id === pageId);
  if (!page) throw new TypeError(`unknown page: ${pageId}`);
  if (!page.objects.some((item) => item.id === objectId)) throw new TypeError(`unknown object: ${objectId}`);
  const nextPage = evolvePage(page, {
    objects: page.objects.filter((object) => object.id !== objectId),
    revision: page.revision + 1,
  });
  const pages = notebook.pages.map((item) => item.id === pageId ? nextPage : item);
  return evolveNotebook(notebook, { pages });
}

function reorderObjects(notebook, pageId, objectIds) {
  const pageIndex = notebook.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) throw new TypeError(`unknown page: ${pageId}`);
  const page = notebook.pages[pageIndex];
  const ids = Array.isArray(objectIds) ? objectIds.map(String) : [];
  const unique = new Set(ids);
  if (ids.length !== page.objects.length || unique.size !== page.objects.length || page.objects.some((object) => !unique.has(String(object.id)))) {
    throw new TypeError("object reorder must include every object exactly once");
  }
  const byId = new Map(page.objects.map((object) => [String(object.id), object]));
  const nextPage = evolvePage(page, { objects: ids.map((id) => byId.get(id)), revision: page.revision + 1 });
  return evolveNotebook(notebook, { pages: notebook.pages.map((item, index) => index === pageIndex ? nextPage : item) });
}

export function applyNotebookTransaction(notebook, transaction = {}) {
  const id = identifier(transaction.id, "transaction.id");
  if (!Array.isArray(transaction.operations) || !transaction.operations.length) {
    throw new TypeError("transaction.operations must not be empty");
  }
  let working = canonicalNotebook(notebook);
  for (const operation of transaction.operations) {
    if (!operation || typeof operation !== "object") throw new TypeError("operation must be an object");
    if (operation.type === "page.add") working = appendPage(working, operation.page);
    else if (operation.type === "page.remove") working = removePage(working, String(operation.pageId || ""));
    else if (operation.type === "page.patch") working = patchPage(working, String(operation.pageId || ""), operation.patch);
    else if (operation.type === "page.duplicate") working = duplicatePage(working, String(operation.pageId || ""), operation.newPageId);
    else if (operation.type === "pages.reorder") working = reorderPages(working, operation.pageIds);
    else if (operation.type === "notebook.patch") working = evolveNotebook(working, {
      title: operation.patch?.title === undefined ? working.title : String(operation.patch.title).trim().slice(0, 160),
      subjectId: operation.patch?.subjectId === undefined ? working.subjectId : String(operation.patch.subjectId).trim(),
    });
    else if (operation.type === "object.put") working = putObject(working, String(operation.pageId || ""), operation.object);
    else if (operation.type === "object.delete") working = deleteObject(working, String(operation.pageId || ""), String(operation.objectId || ""));
    else if (operation.type === "objects.reorder") working = reorderObjects(working, String(operation.pageId || ""), operation.objectIds);
    else throw new TypeError(`unsupported operation: ${operation.type}`);
  }
  return deepFreeze({ transactionId: id, notebook: working });
}

export function createNotebookHistory({ notebook, limit = 200 } = {}) {
  let current = canonicalNotebook(notebook);
  const maximum = Number(limit);
  if (!Number.isInteger(maximum) || maximum < 1) throw new RangeError("history limit must be a positive integer");
  const undoStack = [];
  const redoStack = [];
  return Object.freeze({
    apply(transaction) {
      const before = current;
      const result = applyNotebookTransaction(current, transaction);
      current = result.notebook;
      undoStack.push(deepFreeze({ id: result.transactionId, before, after: current }));
      if (undoStack.length > maximum) undoStack.splice(0, undoStack.length - maximum);
      redoStack.length = 0;
      return current;
    },
    undo() {
      const entry = undoStack.pop();
      if (!entry) return current;
      current = entry.before;
      redoStack.push(entry);
      return current;
    },
    redo() {
      const entry = redoStack.pop();
      if (!entry) return current;
      current = entry.after;
      undoStack.push(entry);
      return current;
    },
    snapshot: () => current,
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
  });
}
