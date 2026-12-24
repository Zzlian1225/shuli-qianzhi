import { eraseAt } from "./ink-engine.mjs";

function point(value, label = "point") {
  const x = Number(value?.x);
  const y = Number(value?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError(`${label} must contain finite coordinates`);
  return Object.freeze({ x, y });
}

function searchBounds(start, end, padding) {
  const left = Math.min(start.x, end.x) - padding;
  const top = Math.min(start.y, end.y) - padding;
  return {
    x: left,
    y: top,
    width: Math.max(0.01, Math.max(start.x, end.x) - Math.min(start.x, end.x) + padding * 2),
    height: Math.max(0.01, Math.max(start.y, end.y) - Math.min(start.y, end.y) + padding * 2),
  };
}

export function createEraserController({ index, monitor = null, idFactory = null, maximumStrokeHalfWidth = 24 } = {}) {
  if (!index?.query) throw new TypeError("spatial index is required");
  let active = null;

  function collectCandidates(start, end) {
    const nearby = index.query(searchBounds(start, end, active.radius + maximumStrokeHalfWidth));
    const hits = eraseAt({
      pageId: active.pageId,
      path: start.x === end.x && start.y === end.y ? [start] : [start, end],
      radius: active.radius,
      strokes: nearby,
      mode: "stroke",
      highlighterOnly: active.highlighterOnly,
    }).removedIds;
    const byId = new Map(nearby.map((object) => [String(object.id), object]));
    hits.forEach((id) => active.candidates.set(id, byId.get(id)));
  }

  function snapshot() {
    if (!active) return null;
    return Object.freeze({
      pageId: active.pageId,
      path: Object.freeze(active.path.map((sample) => Object.freeze({ ...sample }))),
      radius: active.radius,
      mode: active.mode,
      highlighterOnly: active.highlighterOnly,
      candidateIds: Object.freeze([...active.candidates.keys()].sort()),
    });
  }

  function begin({ pageId, point: firstPoint, radius = 8, mode = "stroke", highlighterOnly = false } = {}) {
    if (active) throw new Error("an eraser gesture is already active");
    const ownerPageId = String(pageId || "").trim();
    if (!ownerPageId) throw new TypeError("pageId is required");
    const eraserRadius = Number(radius);
    if (!Number.isFinite(eraserRadius) || eraserRadius < 0.5) throw new RangeError("radius must be at least 0.5");
    active = {
      pageId: ownerPageId,
      path: [point(firstPoint)],
      radius: eraserRadius,
      mode: mode === "partial" ? "partial" : "stroke",
      highlighterOnly: Boolean(highlighterOnly),
      candidates: new Map(),
    };
    collectCandidates(active.path[0], active.path[0]);
    return snapshot();
  }

  function append(samples) {
    if (!active) throw new Error("no active eraser");
    const values = (Array.isArray(samples) ? samples : [samples]).map((sample, position) => point(sample, `samples.${position}`));
    const span = monitor?.start?.("eraserFeedback", { pageId: active.pageId });
    try {
      values.forEach((sample) => {
        const previous = active.path.at(-1);
        if (previous.x === sample.x && previous.y === sample.y) return;
        collectCandidates(previous, sample);
        active.path.push(sample);
      });
      return snapshot();
    } finally {
      span?.end();
    }
  }

  function commit() {
    if (!active) throw new Error("no active eraser");
    const gesture = active;
    active = null;
    const result = eraseAt({
      pageId: gesture.pageId,
      path: gesture.path,
      radius: gesture.radius,
      strokes: [...gesture.candidates.values()],
      mode: gesture.mode,
      highlighterOnly: gesture.highlighterOnly,
      idFactory,
    });
    const operations = [
      ...result.removedIds.map((objectId) => ({ type: "object.delete", pageId: gesture.pageId, objectId })),
      ...result.replacements.map((object) => ({ type: "object.put", pageId: gesture.pageId, object })),
    ];
    return Object.freeze({ ...result, operations: Object.freeze(operations) });
  }

  function cancel() {
    const existed = Boolean(active);
    active = null;
    return existed;
  }

  return Object.freeze({ begin, append, commit, cancel, snapshot });
}
