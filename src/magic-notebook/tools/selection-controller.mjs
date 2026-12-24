import { selectByLasso } from "../selection.mjs";

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function clone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function immutable(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(immutable);
  return Object.freeze(value);
}

function normalizedPoint(value, label = "point") {
  return immutable({ x: finite(value?.x, `${label}.x`), y: finite(value?.y, `${label}.y`) });
}

function samePoint(left, right) {
  return left && right && left.x === right.x && left.y === right.y;
}

function remapPoint(point, from, to) {
  const scaleX = from.width ? to.width / from.width : 1;
  const scaleY = from.height ? to.height / from.height : 1;
  return {
    ...point,
    x: to.x + (finite(point?.x, "point.x") - from.x) * scaleX,
    y: to.y + (finite(point?.y, "point.y") - from.y) * scaleY,
  };
}

function remapDurableGeometry(object, from, to) {
  if (!object?.content) return object;
  const content = { ...object.content };
  if (Array.isArray(content.points)) content.points = content.points.map((point) => remapPoint(point, from, to));
  if (Array.isArray(content.outline)) content.outline = content.outline.map((point) => remapPoint(point, from, to));
  if (content.parameters && typeof content.parameters === "object") {
    const parameters = { ...content.parameters };
    const remapped = (x, y) => remapPoint({ x, y }, from, to);
    if (["x1", "y1", "x2", "y2"].every((key) => parameters[key] !== undefined)) {
      const start = remapped(parameters.x1, parameters.y1);
      const end = remapped(parameters.x2, parameters.y2);
      Object.assign(parameters, { x1: start.x, y1: start.y, x2: end.x, y2: end.y });
    }
    if (parameters.cx !== undefined && parameters.cy !== undefined) {
      const center = remapped(parameters.cx, parameters.cy);
      parameters.cx = center.x;
      parameters.cy = center.y;
    }
    const scaleX = from.width ? to.width / from.width : 1;
    const scaleY = from.height ? to.height / from.height : 1;
    if (parameters.radius !== undefined) parameters.radius = Math.max(0.01, finite(parameters.radius, "radius") * Math.sqrt(Math.abs(scaleX * scaleY)));
    if (parameters.rx !== undefined) parameters.rx = Math.max(0.01, finite(parameters.rx, "rx") * Math.abs(scaleX));
    if (parameters.ry !== undefined) parameters.ry = Math.max(0.01, finite(parameters.ry, "ry") * Math.abs(scaleY));
    content.parameters = parameters;
  }
  object.content = content;
  return object;
}

export function createSelectionController({ engine, getPage, dispatch } = {}) {
  if (typeof engine?.previewLasso !== "function" || typeof engine?.setSelection !== "function") throw new TypeError("selection controller requires an interaction engine");
  if (typeof getPage !== "function" || typeof dispatch !== "function") throw new TypeError("selection controller callbacks are required");
  let phase = "idle";
  let pageId = null;
  let polygon = [];
  let selectedIds = [];

  function snapshot() {
    return immutable({ phase, pageId, polygon: clone(polygon), selectedIds: [...selectedIds] });
  }

  function beginLasso(input, { pointerType = "mouse", pageId: requestedPageId } = {}) {
    if (String(pointerType) === "touch") return immutable({ status: "ignored", ...snapshot() });
    const page = getPage();
    pageId = String(requestedPageId || page?.id || "").trim();
    if (!pageId) throw new TypeError("lasso page is required");
    polygon = [normalizedPoint(input)];
    phase = "lasso";
    engine.previewLasso(pageId, clone(polygon));
    return immutable({ status: "started", ...snapshot() });
  }

  function appendLasso(input) {
    if (phase !== "lasso") return immutable({ status: "ignored", ...snapshot() });
    const next = normalizedPoint(input);
    if (!samePoint(next, polygon.at(-1))) polygon.push(next);
    engine.previewLasso(pageId, clone(polygon));
    return immutable({ status: "drawing", ...snapshot() });
  }

  function finishLasso() {
    if (phase !== "lasso") return immutable({ status: "ignored", ...snapshot() });
    const closed = polygon.length >= 3
      ? [...polygon, ...(samePoint(polygon[0], polygon.at(-1)) ? [] : [polygon[0]])]
      : [...polygon];
    const page = getPage();
    selectedIds = closed.length >= 4 ? [...selectByLasso(page?.objects || [], closed)] : [];
    engine.previewLasso(pageId, null);
    engine.setSelection(selectedIds);
    polygon = closed;
    phase = "idle";
    return immutable({ status: "selected", pageId, polygon: clone(closed), selectedIds: [...selectedIds] });
  }

  function cancelLasso() {
    if (pageId) engine.previewLasso(pageId, null);
    polygon = [];
    phase = "idle";
    return immutable({ status: "cancelled", pageId, polygon: [], selectedIds: [...selectedIds] });
  }

  function setSelection(ids = []) {
    const page = getPage();
    const available = new Set((page?.objects || []).filter((object) => !object.locked).map((object) => String(object.id)));
    selectedIds = [...new Set((Array.isArray(ids) ? ids : [ids]).map(String).filter((id) => available.has(id)))];
    pageId = String(page?.id || pageId || "");
    engine.setSelection(selectedIds);
    return immutable([...selectedIds]);
  }

  function commitTransform(input = []) {
    const transforms = Array.isArray(input) ? input : [input];
    const byId = new Map(transforms.map((change) => [String(change?.objectId || change?.id || ""), change]));
    const selected = new Set(selectedIds);
    const page = getPage();
    const operations = [];
    for (const object of page?.objects || []) {
      const objectId = String(object.id);
      const change = byId.get(objectId);
      if (!change || !selected.has(objectId) || object.locked) continue;
      const scaleX = Math.max(0.01, Math.abs(finite(change.scaleX ?? 1, "scaleX")));
      const scaleY = Math.max(0.01, Math.abs(finite(change.scaleY ?? 1, "scaleY")));
      const next = clone(object);
      const previousBounds = {
        x: finite(next.bounds.x, "bounds.x"),
        y: finite(next.bounds.y, "bounds.y"),
        width: finite(next.bounds.width, "bounds.width"),
        height: finite(next.bounds.height, "bounds.height"),
      };
      next.bounds = {
        ...next.bounds,
        x: change.dx === undefined ? finite(change.x ?? previousBounds.x, "x") : previousBounds.x + finite(change.dx, "dx"),
        y: change.dy === undefined ? finite(change.y ?? previousBounds.y, "y") : previousBounds.y + finite(change.dy, "dy"),
        width: Math.max(1, previousBounds.width * scaleX),
        height: Math.max(1, previousBounds.height * scaleY),
      };
      remapDurableGeometry(next, previousBounds, next.bounds);
      next.transform = { ...(next.transform || {}), scaleX: 1, scaleY: 1, rotation: finite(change.rotation ?? next.transform?.rotation ?? 0, "rotation") };
      operations.push({ type: "object.put", pageId: page.id, object: next });
    }
    if (operations.length) dispatch(operations);
    engine.resetSelectionTransforms?.(operations.map((operation) => operation.object.id));
    engine.setSelection(selectedIds);
    return immutable({ selectedIds: [...selectedIds], operations: clone(operations) });
  }

  return Object.freeze({ beginLasso, appendLasso, finishLasso, cancelLasso, setSelection, commitTransform, snapshot });
}
