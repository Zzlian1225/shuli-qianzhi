import { createShapeObject } from "../tools.mjs";

function point(value, label = "point") {
  const x = Number(value?.x);
  const y = Number(value?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError(`${label} coordinates must be finite`);
  return Object.freeze({ x, y });
}

function frame(start, current) {
  const x = Math.min(start.x, current.x);
  const y = Math.min(start.y, current.y);
  const width = Math.max(1, Math.abs(current.x - start.x));
  const height = Math.max(1, Math.abs(current.y - start.y));
  return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
}

function parametersFromDraft(draft) {
  const area = frame(draft.start, draft.current);
  if (draft.kind === "line") return { x1: draft.start.x, y1: draft.start.y, x2: draft.current.x, y2: draft.current.y };
  if (draft.kind === "rect") return { x: area.x, y: area.y, width: area.width, height: area.height };
  if (draft.kind === "ellipse") return { cx: area.cx, cy: area.cy, rx: area.width / 2, ry: area.height / 2 };
  if (draft.kind === "circle" || draft.kind === "arc") {
    const radius = Math.max(0.5, Math.min(area.width, area.height) / 2);
    const parameters = { cx: area.cx, cy: area.cy, radius };
    if (draft.kind === "arc") Object.assign(parameters, { startAngle: Number(draft.options.startAngle ?? 0), endAngle: Number(draft.options.endAngle ?? 180) });
    return parameters;
  }
  if (draft.kind === "axis") return { x: area.x, y: area.y, width: area.width, height: area.height, xLabel: String(draft.options.xLabel || "x"), yLabel: String(draft.options.yLabel || "y") };
  if (draft.kind === "function-plot") return {
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    expression: String(draft.options.expression || "x"),
    domain: Array.isArray(draft.options.domain) ? [...draft.options.domain] : [-10, 10],
    range: Array.isArray(draft.options.range) ? [...draft.options.range] : [-10, 10],
  };
  throw new TypeError(`unsupported direct shape kind: ${draft.kind}`);
}

function previewValue(draft) {
  return Object.freeze({ kind: draft.kind, parameters: Object.freeze(parametersFromDraft(draft)), style: Object.freeze({ ...draft.style }) });
}

export function createShapeController({ preview, dispatch } = {}) {
  if (typeof preview !== "function" || typeof dispatch !== "function") throw new TypeError("shape controller callbacks are required");
  let draft = null;

  function begin({ kind, point: inputPoint, style = {}, options = {}, pointerType = "mouse" } = {}) {
    if (String(pointerType) === "touch") return Object.freeze({ status: "ignored" });
    const start = point(inputPoint);
    draft = { kind: String(kind || ""), start, current: start, style: { ...style }, options: { ...options } };
    const value = previewValue(draft);
    preview(value);
    return Object.freeze({ status: "started", preview: value });
  }

  function move(inputPoint) {
    if (!draft) return Object.freeze({ status: "ignored" });
    draft.current = point(inputPoint);
    const value = previewValue(draft);
    preview(value);
    return Object.freeze({ status: "drawing", preview: value });
  }

  function finish(identity = {}) {
    if (!draft) throw new Error("shape drawing has not started");
    const current = draft;
    draft = null;
    const object = createShapeObject({ ...identity, ...current.style, kind: current.kind, parameters: parametersFromDraft(current) });
    dispatch(object);
    preview(null);
    return object;
  }

  function cancel() {
    draft = null;
    preview(null);
    return Object.freeze({ status: "cancelled" });
  }

  return Object.freeze({ begin, move, finish, cancel, snapshot: () => Object.freeze({ active: Boolean(draft), kind: draft?.kind || null }) });
}
