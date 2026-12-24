import { getStroke } from "perfect-freehand";

// Pressure sampling, live preview and committed strokes intentionally share
// one page-space point stream. The block/pressure approach is adapted from
// PenEcho 0.6.0; this modified implementation is AGPL-3.0-only.

const HEX = /^#[0-9a-f]{6}$/i;

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function clamp(value, minimum, maximum, label) {
  return Math.min(maximum, Math.max(minimum, finite(value, label)));
}

function deepClone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function normalizeSettings(input = {}) {
  const kind = ["pen", "pencil", "highlighter"].includes(input.kind) ? input.kind : "pen";
  const width = clamp(input.width ?? (kind === "highlighter" ? 18 : 2.5), 0.5, kind === "highlighter" ? 48 : 32, "width");
  const color = String(input.color || (kind === "highlighter" ? "#f2cf5b" : "#2b2430")).toLowerCase();
  if (!HEX.test(color)) throw new TypeError("color must be a six-digit hex color");
  return deepFreeze({
    kind,
    width,
    color,
    opacity: clamp(input.opacity ?? (kind === "highlighter" ? 0.32 : 1), 0.02, 1, "opacity"),
    smoothing: clamp(input.smoothing ?? 0.55, 0, 1, "smoothing"),
    streamline: clamp(input.streamline ?? 0.45, 0, 1, "streamline"),
    thinning: clamp(input.thinning ?? (kind === "highlighter" ? 0.08 : 0.7), 0, 1, "thinning"),
  });
}

function eventPressure(event) {
  if (event.pointerType !== "pen") return 0.5;
  return clamp(event.pressure ?? 0.5, 0, 1, "pressure");
}

function sameSampleEvent(left, right) {
  return left && right && left.clientX === right.clientX && left.clientY === right.clientY && left.timeStamp === right.timeStamp;
}

export function samplePointerEvent(event, transform, now = () => performance.now()) {
  if (!event) throw new TypeError("pointer event is required");
  if (typeof transform?.screenToPage !== "function") throw new TypeError("page transform is required");
  const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
  const events = Array.isArray(coalesced) ? [...coalesced] : [];
  if (!sameSampleEvent(events.at(-1), event)) events.push(event);
  return deepFreeze(events.map((sample) => {
    const page = transform.screenToPage({ x: finite(sample.clientX, "clientX"), y: finite(sample.clientY, "clientY") });
    return {
      x: finite(page.x, "page.x"),
      y: finite(page.y, "page.y"),
      pressure: eventPressure(sample),
      time: Number.isFinite(Number(sample.timeStamp)) ? Number(sample.timeStamp) : finite(now(), "time"),
    };
  }));
}

function strokeOutline(points, settings) {
  return getStroke(points.map((point) => [point.x, point.y, point.pressure]), {
    size: settings.width,
    thinning: settings.thinning,
    smoothing: settings.smoothing,
    streamline: settings.streamline,
    simulatePressure: false,
    easing: (value) => value,
    start: { cap: true, taper: 0 },
    end: { cap: true, taper: 0 },
  }).map(([x, y]) => ({ x: finite(x, "outline.x"), y: finite(y, "outline.y") }));
}

function boundsOfPoints(points, padding = 0) {
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 };
  const xs = points.map((point) => finite(point.x, "point.x"));
  const ys = points.map((point) => finite(point.y, "point.y"));
  const left = Math.min(...xs) - padding;
  const top = Math.min(...ys) - padding;
  return {
    x: left,
    y: top,
    width: Math.max(0.01, Math.max(...xs) - Math.min(...xs) + padding * 2),
    height: Math.max(0.01, Math.max(...ys) - Math.min(...ys) + padding * 2),
  };
}

function previewFor(points, settings) {
  const copies = points.map((point) => ({ ...point }));
  const outline = copies.length ? strokeOutline(copies, settings) : [];
  return deepFreeze({ points: copies, outline, bounds: boundsOfPoints(outline.length ? outline : copies, settings.width / 2), settings });
}

export function createInkEngine({ tileCanvas = null, idFactory = null } = {}) {
  let active = null;
  const createId = typeof idFactory === "function" ? idFactory : () => `ink-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`}`;

  return Object.freeze({
    beginStroke({ pageId, event, transform, settings = {} } = {}) {
      if (active) throw new Error("a stroke is already active");
      const id = String(pageId || "").trim();
      if (!id) throw new TypeError("pageId is required");
      active = { pageId: id, settings: normalizeSettings(settings), points: [...samplePointerEvent(event, transform)] };
      return previewFor(active.points, active.settings);
    },
    appendStrokePoints(event, transform) {
      if (!active) throw new Error("no active stroke");
      const next = samplePointerEvent(event, transform);
      next.forEach((point) => {
        const previous = active.points.at(-1);
        if (!previous || previous.x !== point.x || previous.y !== point.y || previous.time !== point.time) active.points.push({ ...point });
      });
      return previewFor(active.points, active.settings);
    },
    commitStroke() {
      if (!active) throw new Error("no active stroke");
      const preview = previewFor(active.points, active.settings);
      const object = deepFreeze({
        id: String(createId()),
        pageId: active.pageId,
        type: active.settings.kind === "highlighter" ? "highlighter" : "ink",
        style: active.settings,
        bounds: preview.bounds,
        content: { points: preview.points, outline: preview.outline },
      });
      tileCanvas?.markDirty?.(active.pageId, preview.bounds);
      active = null;
      return object;
    },
    cancelStroke() {
      const existed = Boolean(active);
      active = null;
      return existed;
    },
    snapshot() {
      return active ? previewFor(active.points, active.settings) : null;
    },
  });
}

function normalizePoint(point, label) {
  if (Array.isArray(point)) return { x: finite(point[0], `${label}.x`), y: finite(point[1], `${label}.y`) };
  return { x: finite(point?.x, `${label}.x`), y: finite(point?.y, `${label}.y`) };
}

function pointSegmentDistance(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return Math.hypot(point.x - start.x, point.y - start.y);
  const amount = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (start.x + amount * dx), point.y - (start.y + amount * dy));
}

function orientation(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsIntersect(a, b, c, d) {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  return ((abC >= 0 && abD <= 0) || (abC <= 0 && abD >= 0)) && ((cdA >= 0 && cdB <= 0) || (cdA <= 0 && cdB >= 0));
}

function segmentDistance(a, b, c, d) {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

function distanceToPath(point, path) {
  if (path.length === 1) return Math.hypot(point.x - path[0].x, point.y - path[0].y);
  let distance = Infinity;
  for (let index = 1; index < path.length; index += 1) distance = Math.min(distance, pointSegmentDistance(point, path[index - 1], path[index]));
  return distance;
}

function strokeHitsPath(points, path, threshold) {
  if (!points.length || !path.length) return false;
  if (points.length === 1) return distanceToPath(points[0], path) <= threshold;
  if (path.length === 1) return points.slice(1).some((point, index) => pointSegmentDistance(path[0], points[index], point) <= threshold);
  for (let strokeIndex = 1; strokeIndex < points.length; strokeIndex += 1) {
    for (let pathIndex = 1; pathIndex < path.length; pathIndex += 1) {
      if (segmentDistance(points[strokeIndex - 1], points[strokeIndex], path[pathIndex - 1], path[pathIndex]) <= threshold) return true;
    }
  }
  return false;
}

function interpolatePoint(start, end, amount) {
  return {
    x: start.x + (end.x - start.x) * amount,
    y: start.y + (end.y - start.y) * amount,
    pressure: finite(start.pressure ?? 0.5, "pressure") + (finite(end.pressure ?? 0.5, "pressure") - finite(start.pressure ?? 0.5, "pressure")) * amount,
    time: finite(start.time ?? 0, "time") + (finite(end.time ?? 0, "time") - finite(start.time ?? 0, "time")) * amount,
  };
}

function densify(points, maximumStep) {
  if (points.length < 2) return points.map((point) => ({ ...point }));
  const result = [{ ...points[0] }];
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const steps = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / maximumStep));
    for (let step = 1; step <= steps; step += 1) result.push(interpolatePoint(start, end, step / steps));
  }
  return result;
}

function splitSurvivors(points, path, threshold) {
  const dense = densify(points, Math.max(0.75, threshold / 2));
  const groups = [];
  let current = [];
  dense.forEach((point) => {
    if (distanceToPath(point, path) > threshold) current.push(point);
    else if (current.length) {
      groups.push(current);
      current = [];
    }
  });
  if (current.length) groups.push(current);
  return groups.filter((group) => group.length >= 2);
}

export function eraseAt({ pageId, path, radius = 8, strokes = [], mode = "stroke", highlighterOnly = false, idFactory, tileCanvas } = {}) {
  const ownerPageId = String(pageId || "").trim();
  if (!ownerPageId) throw new TypeError("pageId is required");
  const eraserPath = (Array.isArray(path) ? path : [path]).map((point, index) => normalizePoint(point, `path.${index}`));
  if (!eraserPath.length) throw new TypeError("eraser path must not be empty");
  const eraserRadius = clamp(radius, 0.5, 256, "radius");
  const makeId = typeof idFactory === "function" ? idFactory : (sourceId, index) => `${sourceId}-part-${index + 1}`;
  const removedIds = [];
  const replacements = [];
  const dirty = new Set();

  (Array.isArray(strokes) ? strokes : []).forEach((stroke) => {
    if (stroke?.pageId !== ownerPageId || !["ink", "highlighter"].includes(stroke?.type)) return;
    if (highlighterOnly && stroke.type !== "highlighter") return;
    const points = Array.isArray(stroke.content?.points) ? stroke.content.points.map((point, index) => ({
      ...deepClone(point),
      ...normalizePoint(point, `stroke.${index}`),
    })) : [];
    const threshold = eraserRadius + Math.max(0, Number(stroke.style?.width) || 0) / 2;
    if (!strokeHitsPath(points, eraserPath, threshold)) return;
    removedIds.push(String(stroke.id));
    const originalBounds = stroke.bounds || boundsOfPoints(points, threshold);
    tileCanvas?.markDirty?.(ownerPageId, originalBounds)?.forEach((key) => dirty.add(key));
    if (mode !== "partial") return;
    splitSurvivors(points, eraserPath, threshold).forEach((group, index) => {
      const nextSettings = normalizeSettings({ ...stroke.style, kind: stroke.type === "highlighter" ? "highlighter" : "pen" });
      const next = deepFreeze({
        ...deepClone(stroke),
        id: String(makeId(String(stroke.id), index)),
        bounds: boundsOfPoints(group, Math.max(0.5, Number(stroke.style?.width) || 1) / 2),
        content: { ...deepClone(stroke.content), points: group, outline: strokeOutline(group, nextSettings) },
      });
      replacements.push(next);
      tileCanvas?.markDirty?.(ownerPageId, next.bounds)?.forEach((key) => dirty.add(key));
    });
  });

  return deepFreeze({ removedIds, replacements, dirtyTileKeys: [...dirty].sort() });
}
