import { createPdfPageObject } from "../tools.mjs";

function immutable(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(immutable);
  return Object.freeze(value);
}

function defaultId(prefix) {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

export function createPdfImportController({ pdfjs, storage, dispatch, renderCache, idFactory = defaultId, onState = () => {} } = {}) {
  if (typeof pdfjs?.getDocument !== "function" || typeof storage?.putAsset !== "function" || typeof dispatch !== "function" || typeof renderCache?.get !== "function") throw new TypeError("PDF import dependencies are required");
  let document = null;
  let current = immutable({ phase: "idle", completed: 0, total: 0, errorCode: null });
  let session = null;
  let generation = 0;
  let abortController = null;

  function state(phase, details = {}) {
    current = immutable({ phase, completed: Number(details.completed || 0), total: Number(details.total || 0), errorCode: details.errorCode || null, message: details.message || "", ...details });
    onState(current);
    return current;
  }

  async function open(file) {
    if (!(file instanceof Blob) || String(file.type || "") !== "application/pdf") throw new TypeError("an application/pdf file is required");
    const token = ++generation;
    abortController?.abort();
    abortController = new AbortController();
    await document?.destroy?.();
    document = null;
    session = null;
    state("parsing", { total: 1, fileName: String(file.name || "document.pdf") });
    try {
      document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      if (token !== generation) throw new DOMException("PDF import aborted", "AbortError");
      const pageCount = Number(document.numPages);
      if (!Number.isInteger(pageCount) || pageCount < 1) throw Object.assign(new TypeError("PDF has no readable pages"), { code: "pdf_empty" });
      const assetId = String(idFactory("pdf-asset"));
      await storage.putAsset({ id: assetId, kind: "pdf", blob: file, name: String(file.name || "document.pdf"), mimeType: "application/pdf" });
      const thumbnails = new Array(pageCount);
      state("thumbnails", { completed: 0, total: pageCount, fileName: String(file.name || "document.pdf"), pageCount });
      for (let offset = 0; offset < pageCount; offset += 4) {
        const indexes = Array.from({ length: Math.min(4, pageCount - offset) }, (_, index) => offset + index);
        const rendered = await Promise.all(indexes.map(async (pageIndex) => {
          const page = await document.getPage(pageIndex + 1);
          return renderCache.get({ assetId, pageIndex, width: 160, dpr: 1, document, page }, { signal: abortController.signal });
        }));
        rendered.forEach((entry, index) => { thumbnails[indexes[index]] = entry?.image || entry; });
        state("thumbnails", { completed: Math.min(pageCount, offset + indexes.length), total: pageCount, fileName: String(file.name || "document.pdf"), pageCount });
      }
      session = Object.freeze({ assetId, fileName: String(file.name || "document.pdf"), pageCount, thumbnails: Object.freeze([...thumbnails]) });
      state("ready", { completed: pageCount, total: pageCount, fileName: session.fileName, pageCount });
      return session;
    } catch (error) {
      if (error?.name === "AbortError") { state("cancelled", { errorCode: "aborted" }); throw error; }
      state("failed", { errorCode: error?.code || "pdf_parse_failed", message: String(error?.message || error), fileName: String(file.name || "document.pdf") });
      throw error;
    }
  }

  async function commit({ pageIndexes, targetPageId, origin = { x: 40, y: 40 }, width = 320, columns = 1, gap = 18 } = {}) {
    if (!session || !document) throw new Error("open a PDF before importing pages");
    const indexes = [...new Set((Array.isArray(pageIndexes) ? pageIndexes : []).map(Number))].sort((left, right) => left - right);
    if (!indexes.length || indexes.some((index) => !Number.isInteger(index) || index < 0 || index >= session.pageCount)) throw new RangeError("selected PDF page range is invalid");
    const pageId = String(targetPageId || "").trim();
    if (!pageId) throw new TypeError("targetPageId is required");
    const columnCount = Math.max(1, Math.min(indexes.length, Math.floor(Number(columns) || 1)));
    const itemGap = Math.max(0, Number(gap) || 0);
    const objects = [];
    let x = Number(origin.x);
    let y = Number(origin.y);
    let column = 0;
    let rowHeight = 0;
    state("importing", { completed: 0, total: indexes.length, fileName: session.fileName, pageCount: session.pageCount });
    for (let offset = 0; offset < indexes.length; offset += 4) {
      const chunk = indexes.slice(offset, offset + 4);
      const operations = [];
      for (const pageIndex of chunk) {
        const page = await document.getPage(pageIndex + 1);
        const viewport = page.getViewport({ scale: 1 });
        const height = Math.max(80, Number(width) * Number(viewport.height) / Number(viewport.width));
        const object = createPdfPageObject({
          id: `${idFactory("pdf-page")}-${pageIndex}-${objects.length}`,
          pageId,
          sourceDocumentId: `asset:${session.assetId}`,
          sourcePageIndex: pageIndex,
          x,
          y,
          width: Number(width),
          height,
        });
        objects.push(object);
        operations.push({ type: "object.put", pageId, object });
        rowHeight = Math.max(rowHeight, height);
        column += 1;
        if (column >= columnCount) {
          column = 0;
          x = Number(origin.x);
          y += rowHeight + itemGap;
          rowHeight = 0;
        } else x += Number(width) + itemGap;
      }
      await dispatch(operations);
      state("importing", { completed: Math.min(indexes.length, offset + chunk.length), total: indexes.length, fileName: session.fileName, pageCount: session.pageCount });
    }
    state("complete", { completed: indexes.length, total: indexes.length, fileName: session.fileName, pageCount: session.pageCount });
    return immutable({ objects, assetId: session.assetId });
  }

  function cancel() {
    generation += 1;
    abortController?.abort();
    void document?.destroy?.();
    document = null;
    session = null;
    return state("cancelled", { errorCode: "aborted" });
  }

  return Object.freeze({ open, commit, cancel, snapshot: () => current, session: () => session });
}
