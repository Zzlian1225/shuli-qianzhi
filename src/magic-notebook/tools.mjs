// Durable notebook objects. Large binaries never enter the page model; image,
// PDF and clipped-material objects retain only server/IndexedDB asset IDs.

import { compileMathExpression } from "./tools/function-sampler.mjs";

export const SHAPE_KINDS = Object.freeze(["line", "rect", "ellipse", "circle", "arc", "axis", "function-plot"]);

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

function clamp(value, minimum, maximum, label) {
  return Math.min(maximum, Math.max(minimum, finite(value, label)));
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

function id(value, prefix) {
  const normalized = String(value || "").trim();
  return normalized || `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`}`;
}

function pageId(value) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new TypeError("pageId is required");
  return normalized;
}

function assetReference(value, label = "asset reference") {
  const normalized = String(value || "").trim();
  if (!normalized || /^(?:data|blob):/i.test(normalized)) throw new TypeError(`${label} must be a durable asset reference`);
  return normalized;
}

function sourceLocator(value) {
  if (!value) return null;
  const href = String(value.href || "").trim();
  if (!href || /^(?:data|blob|javascript):/i.test(href)) throw new TypeError("source locator must be a safe durable link");
  return {
    href,
    documentId: value.documentId ? String(value.documentId) : undefined,
    page: Number.isFinite(Number(value.page)) ? Math.max(1, Math.floor(Number(value.page))) : undefined,
    bounds: value.bounds ? clone(value.bounds) : undefined,
  };
}

function sourceBlockIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))].slice(0, 256);
}

function bounds(x, y, width, height) {
  return {
    x: finite(x ?? 0, "bounds.x"),
    y: finite(y ?? 0, "bounds.y"),
    width: positive(width, "bounds.width"),
    height: positive(height, "bounds.height"),
  };
}

function style(input = {}) {
  return {
    opacity: clamp(input.opacity ?? 1, 0.02, 1, "opacity"),
    stroke: String(input.stroke || "#2b2430"),
    fill: String(input.fill || "transparent"),
    strokeWidth: clamp(input.strokeWidth ?? 2, 0.25, 32, "strokeWidth"),
  };
}

function baseObject(input, type, objectBounds, content, objectStyle = {}) {
  return freeze({
    id: id(input.id, type),
    pageId: pageId(input.pageId),
    type,
    bounds: objectBounds,
    transform: {
      scaleX: 1,
      scaleY: 1,
      rotation: finite(input.rotation ?? 0, "rotation"),
      flipX: Boolean(input.flipX),
      flipY: Boolean(input.flipY),
    },
    style: { ...style(input), ...objectStyle },
    content,
    zIndex: finite(input.zIndex ?? 0, "zIndex"),
    locked: Boolean(input.locked),
  });
}

export function createTextObject(input = {}) {
  const text = String(input.text ?? "");
  if (!text.trim()) throw new TypeError("text content is required");
  const fontSize = clamp(input.fontSize ?? 18, 6, 144, "fontSize");
  const width = positive(input.width ?? Math.max(fontSize * 4, Math.min(480, text.length * fontSize * 0.9)), "text width");
  const height = positive(input.height ?? Math.max(fontSize * 1.5, Math.ceil(text.length * fontSize / width) * fontSize * 1.5), "text height");
  return baseObject(input, "text", bounds(input.x, input.y, width, height), {
    text,
    fontFamily: String(input.fontFamily || "LXGW WenKai Screen"),
    fontSize,
    align: ["left", "center", "right"].includes(input.align) ? input.align : "left",
  }, { fill: String(input.color || "#2b2430") });
}

function shapeBounds(kind, parameters) {
  if (kind === "line") {
    const x1 = finite(parameters.x1, "x1"); const y1 = finite(parameters.y1, "y1");
    const x2 = finite(parameters.x2, "x2"); const y2 = finite(parameters.y2, "y2");
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.max(0.01, Math.abs(x2 - x1)), height: Math.max(0.01, Math.abs(y2 - y1)) };
  }
  if (kind === "rect" || kind === "axis" || kind === "function-plot") return bounds(parameters.x, parameters.y, parameters.width, parameters.height);
  if (kind === "ellipse") {
    const rx = positive(parameters.rx, "rx"); const ry = positive(parameters.ry, "ry");
    const cx = finite(parameters.cx, "cx"); const cy = finite(parameters.cy, "cy");
    return { x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2 };
  }
  const radius = positive(parameters.radius, "radius");
  const cx = finite(parameters.cx, "cx"); const cy = finite(parameters.cy, "cy");
  return { x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2 };
}

function normalizeShapeParameters(kind, input) {
  if (!input || typeof input !== "object") throw new TypeError("shape parameters are required");
  const parameters = clone(input);
  if (kind === "arc") {
    parameters.startAngle = finite(parameters.startAngle, "startAngle");
    parameters.endAngle = finite(parameters.endAngle, "endAngle");
    if (parameters.startAngle === parameters.endAngle) throw new RangeError("arc angles must span a visible range");
  }
  if (kind === "function-plot") {
    parameters.expression = String(parameters.expression || "").trim();
    if (!parameters.expression || parameters.expression.length > 240) throw new TypeError("function expression is required");
    compileMathExpression(parameters.expression);
    for (const key of ["domain", "range"]) {
      if (!Array.isArray(parameters[key]) || parameters[key].length !== 2) throw new TypeError(`${key} requires two values`);
      parameters[key] = parameters[key].map((value) => finite(value, key));
      if (parameters[key][0] >= parameters[key][1]) throw new RangeError(`${key} must be increasing`);
    }
  }
  if (kind === "axis") {
    parameters.xLabel = String(parameters.xLabel || "x").slice(0, 20);
    parameters.yLabel = String(parameters.yLabel || "y").slice(0, 20);
  }
  shapeBounds(kind, parameters);
  return parameters;
}

export function createShapeObject(input = {}) {
  const kind = String(input.kind || "");
  if (!SHAPE_KINDS.includes(kind)) throw new TypeError(`unsupported shape kind: ${kind}`);
  const parameters = normalizeShapeParameters(kind, input.parameters);
  return baseObject(input, "shape", shapeBounds(kind, parameters), { kind, parameters }, {
    opacity: clamp(input.opacity ?? 1, 0.02, 1, "opacity"),
  });
}

export function createImageObject(input = {}) {
  const assetId = assetReference(input.assetId);
  return baseObject(input, "image", bounds(input.x ?? 0, input.y ?? 0, input.width, input.height), {
    assetId,
    mimeType: String(input.mimeType || "image/*"),
    alt: String(input.alt || "导入图片").slice(0, 240),
  });
}

export function createPdfPageObject(input = {}) {
  const sourcePageIndex = Number(input.sourcePageIndex);
  if (!Number.isInteger(sourcePageIndex) || sourcePageIndex < 0) throw new RangeError("sourcePageIndex must be a non-negative integer");
  return baseObject(input, "pdf-page", bounds(input.x ?? 0, input.y ?? 0, input.width, input.height), {
    sourceDocumentId: assetReference(input.sourceDocumentId, "source document reference"),
    sourcePageIndex,
  });
}

function crop(input = {}) {
  const normalized = {
    x: clamp(input.x ?? 0, 0, 1, "crop.x"),
    y: clamp(input.y ?? 0, 0, 1, "crop.y"),
    width: clamp(input.width ?? 1, 0.001, 1, "crop.width"),
    height: clamp(input.height ?? 1, 0.001, 1, "crop.height"),
  };
  if (normalized.x + normalized.width > 1.000001 || normalized.y + normalized.height > 1.000001) throw new RangeError("crop must remain inside the source asset");
  return normalized;
}

export function createMaterialObject(input = {}) {
  return baseObject(input, "material", bounds(input.x ?? 0, input.y ?? 0, input.width, input.height), {
    assetId: assetReference(input.assetId),
    sourceMaterialId: assetReference(input.sourceMaterialId, "source material reference"),
    sourceClipId: input.sourceClipId ? assetReference(input.sourceClipId, "source clip reference") : null,
    sourceLocator: sourceLocator(input.sourceLocator),
    sourceBlockIds: sourceBlockIds(input.sourceBlockIds),
    crop: crop(input.crop),
  });
}
