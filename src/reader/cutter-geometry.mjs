function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function point(value, label = "point") {
  const x = Array.isArray(value) ? value[0] : value?.x;
  const y = Array.isArray(value) ? value[1] : value?.y;
  return [finite(x, `${label}.x`), finite(y, `${label}.y`)];
}

function points(value, minimum = 1) {
  if (!Array.isArray(value) || value.length < minimum) throw new TypeError(`path requires at least ${minimum} points`);
  return value.map((item, index) => point(item, `path[${index}]`));
}

function dimensions(value, label) {
  const width = finite(value?.width, `${label}.width`);
  const height = finite(value?.height, `${label}.height`);
  if (width <= 0 || height <= 0) throw new RangeError(`${label} dimensions must be positive`);
  return { width, height };
}

function samePoint(left, right, epsilon = 1e-8) {
  return Math.abs(left[0] - right[0]) <= epsilon && Math.abs(left[1] - right[1]) <= epsilon;
}

function distance(left, right) {
  return Math.hypot(right[0] - left[0], right[1] - left[1]);
}

export function toSourcePoint(input, { rect, source } = {}) {
  const viewport = dimensions(rect, "rect");
  const page = dimensions(source, "source");
  const clientX = finite(input?.clientX ?? input?.x, "clientX");
  const clientY = finite(input?.clientY ?? input?.y, "clientY");
  return Object.freeze({
    x: (clientX - finite(rect?.left ?? 0, "rect.left")) * page.width / viewport.width,
    y: (clientY - finite(rect?.top ?? 0, "rect.top")) * page.height / viewport.height,
  });
}

export function sampleCutPointer(event, transform) {
  if (!event) throw new TypeError("pointer event is required");
  const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
  const sampled = Array.isArray(coalesced) ? [...coalesced] : [];
  const last = sampled.at(-1);
  if (!last || last.clientX !== event.clientX || last.clientY !== event.clientY || last.timeStamp !== event.timeStamp) sampled.push(event);
  return Object.freeze(sampled.map((current) => Object.freeze({
    ...toSourcePoint(current, transform),
    time: finite(current.timeStamp ?? performance.now(), "pointer time"),
  })));
}

export function smoothPath(input, iterations = 2) {
  let derived = points(input).map((item) => [...item]);
  const count = Math.max(0, Math.floor(finite(iterations, "iterations")));
  for (let iteration = 0; iteration < count; iteration += 1) {
    if (derived.length < 2) break;
    const next = [[...derived[0]]];
    for (let index = 0; index < derived.length - 1; index += 1) {
      const left = derived[index];
      const right = derived[index + 1];
      next.push([
        left[0] * 0.75 + right[0] * 0.25,
        left[1] * 0.75 + right[1] * 0.25,
      ], [
        left[0] * 0.25 + right[0] * 0.75,
        left[1] * 0.25 + right[1] * 0.75,
      ]);
    }
    next.push([...derived.at(-1)]);
    derived = next;
  }
  return derived;
}

function segmentDistance(current, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const denominator = dx * dx + dy * dy;
  if (!denominator) return distance(current, start);
  const amount = Math.max(0, Math.min(1, ((current[0] - start[0]) * dx + (current[1] - start[1]) * dy) / denominator));
  return Math.hypot(current[0] - (start[0] + amount * dx), current[1] - (start[1] + amount * dy));
}

function rdp(path, epsilon) {
  if (path.length <= 2) return path.map((item) => [...item]);
  let maximum = 0;
  let split = 0;
  for (let index = 1; index < path.length - 1; index += 1) {
    const candidate = segmentDistance(path[index], path[0], path.at(-1));
    if (candidate > maximum) {
      maximum = candidate;
      split = index;
    }
  }
  if (maximum <= epsilon) return [[...path[0]], [...path.at(-1)]];
  const left = rdp(path.slice(0, split + 1), epsilon);
  const right = rdp(path.slice(split), epsilon);
  return [...left.slice(0, -1), ...right];
}

export function simplifyPath(input, tolerance = 1.5) {
  const path = points(input);
  const epsilon = Math.max(0, finite(tolerance, "tolerance"));
  return rdp(path, epsilon);
}

export function closePath(input, { viewScale = 1, snapCssPx = 16 } = {}) {
  const path = points(input, 2).map((item) => [...item]);
  const scale = finite(viewScale, "viewScale");
  if (scale <= 0) throw new RangeError("viewScale must be positive");
  const first = path[0];
  const last = path.at(-1);
  if (samePoint(first, last)) return path;
  if (distance(first, last) <= finite(snapCssPx, "snapCssPx") / scale) path[path.length - 1] = [...first];
  else path.push([...first]);
  return path;
}

export function signedArea(input) {
  const path = points(input, 3);
  let total = 0;
  for (let index = 0; index < path.length; index += 1) {
    const current = path[index];
    const next = path[(index + 1) % path.length];
    total += current[0] * next[1] - next[0] * current[1];
  }
  return total / 2;
}

export function pathBounds(input) {
  const path = points(input);
  const xs = path.map((item) => item[0]);
  const ys = path.map((item) => item[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return Object.freeze({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y });
}

export function normalizePath(input, source) {
  const page = dimensions(source, "source");
  return points(input).map(([x, y]) => [x / page.width, y / page.height]);
}

export function denormalizePath(input, source) {
  const page = dimensions(source, "source");
  const stable = (value) => Number((Number(value) || 0).toFixed(12));
  return points(input).map(([x, y]) => [stable(x * page.width), stable(y * page.height)]);
}

function orientation(a, b, c) {
  return (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);
}

function onSegment(a, b, c) {
  return b[0] <= Math.max(a[0], c[0]) + 1e-8 && b[0] >= Math.min(a[0], c[0]) - 1e-8
    && b[1] <= Math.max(a[1], c[1]) + 1e-8 && b[1] >= Math.min(a[1], c[1]) - 1e-8;
}

function segmentsIntersect(a, b, c, d) {
  const one = orientation(a, b, c);
  const two = orientation(a, b, d);
  const three = orientation(c, d, a);
  const four = orientation(c, d, b);
  if (((one > 0 && two < 0) || (one < 0 && two > 0)) && ((three > 0 && four < 0) || (three < 0 && four > 0))) return true;
  if (Math.abs(one) <= 1e-8 && onSegment(a, c, b)) return true;
  if (Math.abs(two) <= 1e-8 && onSegment(a, d, b)) return true;
  if (Math.abs(three) <= 1e-8 && onSegment(c, a, d)) return true;
  return Math.abs(four) <= 1e-8 && onSegment(c, b, d);
}

export function countSelfIntersections(input) {
  const path = points(input, 4);
  const segmentCount = path.length - 1;
  let count = 0;
  for (let left = 0; left < segmentCount; left += 1) {
    for (let right = left + 1; right < segmentCount; right += 1) {
      if (Math.abs(left - right) <= 1) continue;
      if (left === 0 && right === segmentCount - 1) continue;
      if (segmentsIntersect(path[left], path[left + 1], path[right], path[right + 1])) count += 1;
    }
  }
  return count;
}

function pathLength(path) {
  let length = 0;
  for (let index = 1; index < path.length; index += 1) length += distance(path[index - 1], path[index]);
  return length;
}

export function validateCutPath(input, { viewScale = 1 } = {}) {
  let path;
  try { path = points(input, 2); } catch { return Object.freeze({ valid: false, code: "too-few-points" }); }
  const distinct = path.slice(0, samePoint(path[0], path.at(-1)) ? -1 : undefined)
    .filter((candidate, index, list) => list.findIndex((item) => samePoint(item, candidate)) === index);
  if (distinct.length < 3) return Object.freeze({ valid: false, code: "too-few-points" });
  const scale = finite(viewScale, "viewScale");
  if (scale <= 0) throw new RangeError("viewScale must be positive");
  const length = pathLength(path);
  const bounds = pathBounds(path);
  if (bounds.width < 24 / scale || bounds.height < 24 / scale) return Object.freeze({ valid: false, code: "too-small", bounds, length });
  if (length < 48 / scale) return Object.freeze({ valid: false, code: "too-short", length });
  const intersections = countSelfIntersections(path);
  if (intersections > Math.max(4, path.length / 12)) return Object.freeze({ valid: false, code: "self-intersecting", bounds, length, intersections });
  if (Math.abs(signedArea(path)) < (24 / scale) ** 2 / 4) return Object.freeze({ valid: false, code: "too-small", bounds, length, intersections });
  return Object.freeze({ valid: true, code: "valid", bounds, length, intersections });
}
