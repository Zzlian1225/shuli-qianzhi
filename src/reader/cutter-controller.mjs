import * as defaultGeometry from "./cutter-geometry.mjs";

function clone(value) {
  if (value === undefined) return undefined;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function sourceSnapshot(value) {
  if (!value?.sourceDocumentId || !value?.sourceKind || !value?.sourceSize) throw new TypeError("source document metadata is required");
  return deepFreeze(clone({
    sourceDocumentId: String(value.sourceDocumentId),
    sourceKind: String(value.sourceKind),
    sourcePage: Math.max(1, Math.floor(Number(value.sourcePage) || 1)),
    sourceSize: { width: Number(value.sourceSize.width), height: Number(value.sourceSize.height) },
    renderScale: Number(value.renderScale) || 1,
    contentHash: String(value.contentHash || ""),
    sourceUrl: String(value.sourceUrl || ""),
    sourceTitle: String(value.sourceTitle || ""),
  }));
}

export function createNotebookHandoff(clip = {}) {
  const hasDurableAsset = Boolean(clip.snapshotBlob || clip.assetId);
  if (!clip.id || !hasDurableAsset || !clip.createdAt || !clip.sourceLocator?.href) {
    throw new Error("notebook handoff requires a durable saved clip");
  }
  return Object.freeze({
    clipId: String(clip.id),
    href: `./workspace.html?panel=materials&clip=${encodeURIComponent(String(clip.id))}`,
    sourceLocator: clone(clip.sourceLocator),
  });
}

export function createCutterController({
  geometry = defaultGeometry,
  capture = async () => ({}),
  save = async () => ({}),
  onState = () => {},
} = {}) {
  let state = deepFreeze({ status: "idle" });
  let source = null;
  let sampled = [];
  let pointerId = null;
  let mode = "freehand";
  let rectangleOrigin = null;
  let disposed = false;
  let activeCommit = null;

  function requireActive() {
    if (disposed) throw new Error("Cutter controller is disposed");
  }

  function transition(status, patch = {}) {
    state = deepFreeze({ status, ...clone(patch) });
    onState(state);
    return state;
  }

  function stateDetails(input) {
    const { status: _status, ...details } = input || {};
    return details;
  }

  function arm(nextSource, options = {}) {
    requireActive();
    if (state.status === "committing") return false;
    const nextMode = options.mode || "freehand";
    if (!["freehand", "rectangle"].includes(nextMode)) throw new TypeError("unsupported cutter mode");
    source = sourceSnapshot(nextSource);
    mode = nextMode;
    sampled = [];
    pointerId = null;
    rectangleOrigin = null;
    activeCommit = null;
    transition("armed", { source, mode });
    return true;
  }

  function rectanglePath(origin, endpoint, closed = false) {
    const path = [[origin.x, origin.y], [endpoint.x, origin.y], [endpoint.x, endpoint.y], [origin.x, endpoint.y]];
    return closed ? [...path, [...path[0]]] : path;
  }

  function pointerDown(event, transform) {
    requireActive();
    if (state.status !== "armed" || event?.button !== 0 || !["pen", "mouse", "touch"].includes(event?.pointerType)) return false;
    pointerId = event.pointerId;
    sampled = [...geometry.sampleCutPointer(event, transform)];
    rectangleOrigin = mode === "rectangle" ? sampled.at(-1) : null;
    try { event.target?.setPointerCapture?.(event.pointerId); } catch { /* Synthetic and interrupted pointers may not be capturable. */ }
    transition("drawing", { source, mode, rawPath: sampled.map(({ x, y }) => [x, y]) });
    return true;
  }

  function pointerMove(event, transform) {
    if (state.status !== "drawing" || event?.pointerId !== pointerId) return false;
    sampled.push(...geometry.sampleCutPointer(event, transform));
    const rawPath = mode === "rectangle" ? rectanglePath(rectangleOrigin, sampled.at(-1)) : sampled.map(({ x, y }) => [x, y]);
    transition("drawing", { source, mode, rawPath });
    return true;
  }

  function pointerUp(event, transform) {
    if (state.status !== "drawing" || event?.pointerId !== pointerId) return false;
    sampled.push(...geometry.sampleCutPointer(event, transform));
    try { event.target?.releasePointerCapture?.(event.pointerId); } catch { /* Capture may already be released by the browser. */ }
    pointerId = null;
    const rawPath = mode === "rectangle" ? rectanglePath(rectangleOrigin, sampled.at(-1), true) : sampled.map(({ x, y }) => [x, y]);
    const viewScale = Math.max(0.0001, Number(transform?.rect?.width) / Number(transform?.source?.width));
    const smoothed = mode === "rectangle" ? rawPath : geometry.smoothPath(rawPath, 1);
    const simplified = mode === "rectangle" ? smoothed : geometry.simplifyPath(smoothed, 1.5 / viewScale);
    const closedPath = mode === "rectangle" ? simplified : geometry.closePath(simplified, { viewScale });
    const validation = geometry.validateCutPath(closedPath, { viewScale });
    if (!validation.valid) {
      sampled = [];
      transition("armed", { source, mode, validationCode: validation.code });
      return false;
    }
    const normalizedPath = geometry.normalizePath(closedPath, source.sourceSize);
    transition("closed", {
      source,
      mode,
      rawPath,
      closedPath,
      normalizedPath,
      sourceBounds: validation.bounds,
      validation,
    });
    return true;
  }

  function pointerCancel(event = {}) {
    if (state.status !== "drawing" || (event.pointerId !== undefined && pointerId !== null && event.pointerId !== pointerId)) return false;
    try { event.target?.releasePointerCapture?.(pointerId); } catch { /* Capture may already be released by the browser. */ }
    pointerId = null;
    sampled = [];
    transition("armed", { source, mode, validationCode: "capture-lost" });
    return true;
  }

  function preview() {
    requireActive();
    if (state.status !== "closed") return false;
    transition("preview", { ...stateDetails(state), error: null });
    return true;
  }

  function confirm() {
    requireActive();
    if (activeCommit) return activeCommit;
    if (state.status !== "preview") return Promise.reject(new Error("Cut preview is not ready to confirm"));
    const previewState = state;
    const payload = deepFreeze({
      sourceDocumentId: source.sourceDocumentId,
      sourceKind: source.sourceKind,
      sourcePage: source.sourcePage,
      normalizedPath: clone(previewState.normalizedPath),
      sourceBounds: clone(previewState.sourceBounds),
      renderScale: source.renderScale,
      contentHash: source.contentHash,
      sourceUrl: source.sourceUrl,
      sourceTitle: source.sourceTitle,
    });
    transition("committing", { ...stateDetails(previewState), payload });
    activeCommit = (async () => {
      try {
        const captured = await capture(payload);
        const result = await save(deepFreeze({ ...clone(payload), ...clone(captured) }));
        transition("saved", { payload, capture: captured, result });
        return result;
      } catch (error) {
        transition("preview", { ...stateDetails(previewState), error: error?.message || String(error) });
        throw error;
      } finally {
        activeCommit = null;
      }
    })();
    return activeCommit;
  }

  function cancel() {
    requireActive();
    if (state.status === "committing") return false;
    pointerId = null;
    sampled = [];
    source = null;
    mode = "freehand";
    rectangleOrigin = null;
    activeCommit = null;
    transition("idle");
    return true;
  }

  function redraw() {
    requireActive();
    if (!["closed", "preview", "saved"].includes(state.status) || !source) return false;
    sampled = [];
    pointerId = null;
    transition("armed", { source, mode });
    return true;
  }

  function keyDown(event = {}) {
    if (event.key === "Escape") return cancel();
    if (event.key === "Enter" && state.status === "preview") return confirm();
    if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === "z") return redraw();
    return false;
  }

  function dispose() {
    if (disposed) return;
    if (state.status !== "committing") {
      pointerId = null;
      sampled = [];
      source = null;
      state = deepFreeze({ status: "idle" });
    }
    disposed = true;
  }

  return Object.freeze({
    arm,
    pointerDown,
    pointerMove,
    pointerUp,
    pointerCancel,
    preview,
    confirm,
    cancel,
    redraw,
    keyDown,
    dispose,
    getState: () => state,
  });
}
