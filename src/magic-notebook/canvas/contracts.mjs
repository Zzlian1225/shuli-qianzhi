export const CANVAS_ENGINE_VERSION = 1;

const ENGINE_METHODS = Object.freeze([
  "mountPages",
  "updatePage",
  "setViewport",
  "pageTransform",
  "ensureVisible",
  "setSelection",
  "previewLasso",
  "previewShape",
  "resetSelectionTransforms",
  "beginTransientStroke",
  "appendTransientStroke",
  "cancelTransientStroke",
  "commitObject",
  "dispose",
]);

function identifier(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new TypeError(`${label} is required`);
  if (normalized.includes(":")) throw new TypeError(`${label} cannot contain a colon`);
  return normalized;
}

export function canvasPageKey(notebookId, pageId) {
  return `${identifier(notebookId, "notebookId")}:${identifier(pageId, "pageId")}`;
}

export function assertCanvasEngine(engine) {
  const boundary = {};
  for (const method of ENGINE_METHODS) {
    if (typeof engine?.[method] !== "function") throw new TypeError(`canvas engine requires ${method}`);
    boundary[method] = engine[method].bind(engine);
  }
  return Object.freeze(boundary);
}
