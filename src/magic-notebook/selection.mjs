// Lasso hit-testing and immutable selection transforms are adapted from the
// PenEcho 0.6.0 selection-controller concept (AGPL-3.0-only).

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function clone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function freeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(freeze);
  return Object.freeze(value);
}

function point(value, label) {
  return { x: finite(value?.x ?? value?.[0], `${label}.x`), y: finite(value?.y ?? value?.[1], `${label}.y`) };
}

function pointInPolygon(candidate, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const current = polygon[index]; const prior = polygon[previous];
    const crosses = (current.y > candidate.y) !== (prior.y > candidate.y)
      && candidate.x < (prior.x - current.x) * (candidate.y - current.y) / ((prior.y - current.y) || Number.EPSILON) + current.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function orientation(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a, b, c) {
  return b.x >= Math.min(a.x, c.x) - 1e-9 && b.x <= Math.max(a.x, c.x) + 1e-9
    && b.y >= Math.min(a.y, c.y) - 1e-9 && b.y <= Math.max(a.y, c.y) + 1e-9;
}

function intersects(a, b, c, d) {
  const one = orientation(a, b, c); const two = orientation(a, b, d);
  const three = orientation(c, d, a); const four = orientation(c, d, b);
  if (((one > 0 && two < 0) || (one < 0 && two > 0)) && ((three > 0 && four < 0) || (three < 0 && four > 0))) return true;
  return (Math.abs(one) < 1e-9 && onSegment(a, c, b)) || (Math.abs(two) < 1e-9 && onSegment(a, d, b))
    || (Math.abs(three) < 1e-9 && onSegment(c, a, d)) || (Math.abs(four) < 1e-9 && onSegment(c, b, d));
}

function polygonEdges(polygon) {
  return polygon.map((current, index) => [current, polygon[(index + 1) % polygon.length]]);
}

function segmentHitsPolygon(start, end, polygon) {
  return pointInPolygon(start, polygon) || pointInPolygon(end, polygon)
    || polygonEdges(polygon).some(([a, b]) => intersects(start, end, a, b));
}

function boundsPolygon(bounds = {}) {
  const x = finite(bounds.x, "bounds.x"); const y = finite(bounds.y, "bounds.y");
  const width = finite(bounds.width, "bounds.width"); const height = finite(bounds.height, "bounds.height");
  return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
}

function objectHits(object, polygon) {
  const contentPoints = Array.isArray(object.content?.points) ? object.content.points.map((value, index) => point(value, `object point ${index}`)) : [];
  if (contentPoints.length === 1 && pointInPolygon(contentPoints[0], polygon)) return true;
  for (let index = 1; index < contentPoints.length; index += 1) {
    if (segmentHitsPolygon(contentPoints[index - 1], contentPoints[index], polygon)) return true;
  }
  if (!object.bounds) return false;
  const rectangle = boundsPolygon(object.bounds);
  if (rectangle.some((candidate) => pointInPolygon(candidate, polygon))) return true;
  if (polygon.some((candidate) => pointInPolygon(candidate, rectangle))) return true;
  return polygonEdges(rectangle).some(([a, b]) => polygonEdges(polygon).some(([c, d]) => intersects(a, b, c, d)));
}

export function selectByLasso(objects = [], inputPolygon = [], { includeLocked = false } = {}) {
  const polygon = inputPolygon.map((value, index) => point(value, `lasso ${index}`));
  if (polygon.length < 3) throw new TypeError("lasso requires at least three points");
  return freeze((Array.isArray(objects) ? objects : [])
    .filter((object) => object && (includeLocked || !object.locked) && objectHits(object, polygon))
    .map((object) => String(object.id)));
}

function transformedObject(object, change) {
  if (object.locked) return object;
  const next = clone(object);
  const scaleX = Math.max(0.05, finite(change.scaleX ?? 1, "scaleX"));
  const scaleY = Math.max(0.05, finite(change.scaleY ?? 1, "scaleY"));
  const preserveAspect = next.type === "shape" && ["circle", "arc"].includes(next.content?.kind);
  const uniform = Math.sqrt(scaleX * scaleY);
  const effectiveScaleX = preserveAspect ? uniform : scaleX;
  const effectiveScaleY = preserveAspect ? uniform : scaleY;
  next.bounds = {
    ...next.bounds,
    x: finite(next.bounds.x, "bounds.x") + finite(change.dx ?? 0, "dx"),
    y: finite(next.bounds.y, "bounds.y") + finite(change.dy ?? 0, "dy"),
    width: Math.max(0.01, finite(next.bounds.width, "bounds.width") * effectiveScaleX),
    height: Math.max(0.01, finite(next.bounds.height, "bounds.height") * effectiveScaleY),
  };
  next.transform = {
    ...(next.transform || {}),
    scaleX: finite(next.transform?.scaleX ?? 1, "transform.scaleX") * effectiveScaleX,
    scaleY: finite(next.transform?.scaleY ?? 1, "transform.scaleY") * effectiveScaleY,
    rotation: finite(next.transform?.rotation ?? 0, "transform.rotation") + finite(change.rotation ?? 0, "rotation"),
  };
  if (change.opacity !== undefined) next.style = { ...(next.style || {}), opacity: Math.min(1, Math.max(0.02, finite(change.opacity, "opacity"))) };
  return freeze(next);
}

export function transformSelection(objects = [], selectionIds = [], change = {}) {
  const selected = new Set(selectionIds.map(String));
  return freeze((Array.isArray(objects) ? objects : []).map((object) => selected.has(String(object.id)) ? transformedObject(object, change) : object));
}

export function duplicateSelection(objects = [], selectionIds = [], { dx = 12, dy = 12, idFactory } = {}) {
  const selected = new Set(selectionIds.map(String));
  const makeId = typeof idFactory === "function" ? idFactory : (sourceId, index) => `${sourceId}-copy-${index + 1}`;
  const copies = [];
  (Array.isArray(objects) ? objects : []).forEach((object) => {
    if (!selected.has(String(object.id)) || object.locked) return;
    const copy = transformedObject({ ...clone(object), id: String(makeId(String(object.id), copies.length)) }, { dx, dy });
    copies.push(copy);
  });
  return freeze({ objects: [...objects, ...copies], selectedIds: copies.map((object) => object.id) });
}

export function deleteSelection(objects = [], selectionIds = []) {
  const selected = new Set(selectionIds.map(String));
  const deletedIds = [];
  const remaining = (Array.isArray(objects) ? objects : []).filter((object) => {
    const remove = selected.has(String(object.id)) && !object.locked;
    if (remove) deletedIds.push(String(object.id));
    return !remove;
  });
  return freeze({ objects: remaining, deletedIds });
}

export function reorderSelection(objects = [], selectionIds = [], action = "front") {
  const selected = new Set(selectionIds.map(String));
  const source = [...objects];
  if (action === "front" || action === "back") {
    const moving = source.filter((object) => selected.has(String(object.id)));
    const remaining = source.filter((object) => !selected.has(String(object.id)));
    return freeze(action === "front" ? [...remaining, ...moving] : [...moving, ...remaining]);
  }
  if (action === "forward") {
    for (let index = source.length - 2; index >= 0; index -= 1) {
      if (selected.has(String(source[index].id)) && !selected.has(String(source[index + 1].id))) [source[index], source[index + 1]] = [source[index + 1], source[index]];
    }
  } else if (action === "backward") {
    for (let index = 1; index < source.length; index += 1) {
      if (selected.has(String(source[index].id)) && !selected.has(String(source[index - 1].id))) [source[index], source[index - 1]] = [source[index - 1], source[index]];
    }
  }
  return freeze(source);
}

export function setSelectionLocked(objects = [], selectionIds = [], locked = true) {
  const selected = new Set(selectionIds.map(String));
  return freeze(objects.map((object) => selected.has(String(object.id)) ? { ...clone(object), locked: Boolean(locked) } : object));
}

export function alignSelection(objects = [], selectionIds = [], alignment = "left") {
  const selected = new Set(selectionIds.map(String));
  const targets = objects.filter((object) => selected.has(String(object.id)) && object.bounds && !object.locked);
  if (targets.length < 2) return freeze([...objects]);
  const left = Math.min(...targets.map((object) => object.bounds.x));
  const right = Math.max(...targets.map((object) => object.bounds.x + object.bounds.width));
  const top = Math.min(...targets.map((object) => object.bounds.y));
  const bottom = Math.max(...targets.map((object) => object.bounds.y + object.bounds.height));
  return freeze(objects.map((object) => {
    if (!targets.includes(object)) return object;
    const bounds = { ...object.bounds };
    if (alignment === "left") bounds.x = left;
    else if (alignment === "center") bounds.x = (left + right - bounds.width) / 2;
    else if (alignment === "right") bounds.x = right - bounds.width;
    else if (alignment === "top") bounds.y = top;
    else if (alignment === "middle") bounds.y = (top + bottom - bounds.height) / 2;
    else if (alignment === "bottom") bounds.y = bottom - bounds.height;
    return { ...clone(object), bounds };
  }));
}

export function distributeSelection(objects = [], selectionIds = [], axis = "horizontal") {
  const selected = new Set(selectionIds.map(String));
  const targets = objects.filter((object) => selected.has(String(object.id)) && object.bounds && !object.locked)
    .sort((left, right) => axis === "vertical" ? left.bounds.y - right.bounds.y : left.bounds.x - right.bounds.x);
  if (targets.length < 3) return freeze([...objects]);
  const start = axis === "vertical" ? targets[0].bounds.y : targets[0].bounds.x;
  const end = axis === "vertical"
    ? targets.at(-1).bounds.y + targets.at(-1).bounds.height
    : targets.at(-1).bounds.x + targets.at(-1).bounds.width;
  const occupied = targets.reduce((sum, object) => sum + (axis === "vertical" ? object.bounds.height : object.bounds.width), 0);
  const gap = (end - start - occupied) / (targets.length - 1);
  let cursor = start;
  const positions = new Map();
  targets.forEach((object) => {
    positions.set(String(object.id), cursor);
    cursor += (axis === "vertical" ? object.bounds.height : object.bounds.width) + gap;
  });
  return freeze(objects.map((object) => {
    if (!positions.has(String(object.id))) return object;
    const bounds = { ...object.bounds, [axis === "vertical" ? "y" : "x"]: positions.get(String(object.id)) };
    return { ...clone(object), bounds };
  }));
}

export function groupSelection(objects = [], selectionIds = [], { groupId = `group-${Date.now()}` } = {}) {
  const selected = new Set(selectionIds.map(String));
  if (selected.size < 2) return freeze([...objects]);
  return freeze(objects.map((object) => selected.has(String(object.id)) && !object.locked ? { ...clone(object), groupId: String(groupId) } : object));
}

export function ungroupSelection(objects = [], selectionIds = []) {
  const selected = new Set(selectionIds.map(String));
  const groups = new Set(objects.filter((object) => selected.has(String(object.id)) && object.groupId).map((object) => object.groupId));
  return freeze(objects.map((object) => groups.has(object.groupId) ? { ...clone(object), groupId: undefined } : object));
}
