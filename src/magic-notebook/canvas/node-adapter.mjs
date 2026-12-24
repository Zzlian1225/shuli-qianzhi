import { sampleFunction } from "../tools/function-sampler.mjs";

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function copyBounds(bounds = {}) {
  return Object.freeze({
    x: finite(bounds.x),
    y: finite(bounds.y),
    width: Math.max(0, finite(bounds.width)),
    height: Math.max(0, finite(bounds.height)),
  });
}

function flatten(points = [], origin = { x: 0, y: 0 }) {
  return points.flatMap((point) => [finite(point.x) - origin.x, finite(point.y) - origin.y]);
}

function baseStyle(object) {
  const style = object.style || {};
  return {
    opacity: finite(style.opacity, 1),
    stroke: style.stroke || style.color || "#2b2430",
    fill: style.fill || "transparent",
    strokeWidth: finite(style.strokeWidth ?? style.width, 2),
  };
}

function applyCommon(node, object) {
  const bounds = copyBounds(object.bounds);
  const transform = object.transform || {};
  node.setAttrs({
    domainObjectId: String(object.id),
    domainObjectType: String(object.type),
    domainRevision: finite(object.revision),
    domainBounds: bounds,
    opacity: finite(object.style?.opacity, 1),
    rotation: finite(transform.rotation),
    scaleX: (transform.flipX ? -1 : 1) * finite(transform.scaleX, 1),
    scaleY: (transform.flipY ? -1 : 1) * finite(transform.scaleY, 1),
    listening: object.type === "ink" || object.type === "highlighter" ? false : !object.locked,
    draggable: false,
  });
  return bounds;
}

function configureText(node, object) {
  const bounds = applyCommon(node, object);
  const style = baseStyle(object);
  node.setAttrs({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    text: String(object.content?.text ?? object.content?.label ?? ""),
    fontFamily: object.content?.fontFamily || "LXGW WenKai Screen",
    fontSize: finite(object.content?.fontSize, 18),
    align: object.content?.align || "left",
    fill: style.fill === "transparent" ? style.stroke : style.fill,
  });
}

function configureInk(node, object) {
  const bounds = applyCommon(node, object);
  const style = baseStyle(object);
  const outline = object.content?.outline || [];
  const source = outline.length ? outline : object.content?.points || [];
  node.setAttrs({
    x: bounds.x,
    y: bounds.y,
    points: flatten(source, bounds),
    closed: outline.length > 2,
    fill: outline.length > 2 ? style.stroke : undefined,
    stroke: outline.length > 2 ? undefined : style.stroke,
    strokeWidth: outline.length > 2 ? 0 : style.strokeWidth,
    lineCap: "round",
    lineJoin: "round",
    tension: outline.length > 2 ? 0 : 0.2,
    globalCompositeOperation: object.type === "highlighter" ? "multiply" : "source-over",
  });
}

function configureShape(node, object) {
  const bounds = applyCommon(node, object);
  const style = baseStyle(object);
  const parameters = object.content?.parameters || {};
  const kind = object.content?.kind;
  const shared = { stroke: style.stroke, fill: style.fill, strokeWidth: style.strokeWidth };
  if (kind === "line") {
    node.setAttrs({ ...shared, x: bounds.x, y: bounds.y, points: [finite(parameters.x1) - bounds.x, finite(parameters.y1) - bounds.y, finite(parameters.x2) - bounds.x, finite(parameters.y2) - bounds.y], lineCap: "round" });
  } else if (kind === "rect") {
    node.setAttrs({ ...shared, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  } else if (kind === "circle") {
    node.setAttrs({ ...shared, x: finite(parameters.cx), y: finite(parameters.cy), radius: finite(parameters.radius) });
  } else if (kind === "ellipse") {
    node.setAttrs({ ...shared, x: finite(parameters.cx), y: finite(parameters.cy), radiusX: finite(parameters.rx), radiusY: finite(parameters.ry) });
  } else if (kind === "arc") {
    const start = finite(parameters.startAngle);
    const end = finite(parameters.endAngle);
    node.setAttrs({ ...shared, x: finite(parameters.cx), y: finite(parameters.cy), innerRadius: Math.max(0, finite(parameters.radius) - style.strokeWidth), outerRadius: finite(parameters.radius), angle: Math.abs(end - start), rotation: start + finite(object.transform?.rotation) });
  } else {
    node.setAttrs({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
    const frame = node.findOne?.(".domain-frame");
    frame?.setAttrs({ width: bounds.width, height: bounds.height, stroke: style.stroke, strokeWidth: style.strokeWidth });
  }
}

function configureAsset(node, object) {
  const bounds = applyCommon(node, object);
  node.setAttrs({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  const frame = node.findOne?.(".domain-frame");
  frame?.setAttrs({ width: bounds.width, height: bounds.height });
}

function createCompoundShape(Konva, object) {
  const group = new Konva.Group();
  group.add(new Konva.Rect({ name: "domain-frame", fill: "transparent", listening: true }));
  const bounds = object.bounds;
  if (object.content?.kind === "axis") {
    group.add(new Konva.Line({ points: [0, bounds.height / 2, bounds.width, bounds.height / 2], stroke: object.style?.stroke || "#2b2430", listening: false }));
    group.add(new Konva.Line({ points: [bounds.width / 2, 0, bounds.width / 2, bounds.height], stroke: object.style?.stroke || "#2b2430", listening: false }));
  } else if (object.content?.kind === "function-plot") {
    const parameters = object.content.parameters;
    const stroke = object.style?.stroke || "#2b2430";
    const strokeWidth = finite(object.style?.strokeWidth, 2);
    const [domainMinimum, domainMaximum] = parameters.domain;
    const [rangeMinimum, rangeMaximum] = parameters.range;
    if (rangeMinimum <= 0 && rangeMaximum >= 0) {
      const y = bounds.height - (0 - rangeMinimum) / (rangeMaximum - rangeMinimum) * bounds.height;
      group.add(new Konva.Line({ points: [0, y, bounds.width, y], stroke, opacity: 0.45, strokeWidth: 1, listening: false }));
    }
    if (domainMinimum <= 0 && domainMaximum >= 0) {
      const x = (0 - domainMinimum) / (domainMaximum - domainMinimum) * bounds.width;
      group.add(new Konva.Line({ points: [x, 0, x, bounds.height], stroke, opacity: 0.45, strokeWidth: 1, listening: false }));
    }
    const segments = sampleFunction({ expression: parameters.expression, domain: parameters.domain, range: parameters.range, width: bounds.width, height: bounds.height, samples: Math.max(128, Math.ceil(bounds.width * 2)) });
    segments.forEach((segment, index) => group.add(new Konva.Line({
      name: `function-segment-${index}`,
      points: segment.flatMap((point) => [point.x, point.y]),
      stroke,
      strokeWidth,
      lineCap: "round",
      lineJoin: "round",
      listening: false,
    })));
  }
  return group;
}

function createPlaceholder(Konva, object) {
  const group = new Konva.Group();
  group.add(new Konva.Rect({ name: "domain-frame", fill: "#edf4f8", stroke: "#8aa8ba", dash: [6, 4], cornerRadius: 8 }));
  group.add(new Konva.Text({ x: 10, y: 10, width: Math.max(40, object.bounds.width - 20), text: object.type === "pdf-page" ? `PDF · 第 ${finite(object.content?.sourcePageIndex) + 1} 页\n加载失败，请重新导入或稍后重试` : "素材加载失败", fontSize: 14, lineHeight: 1.5, fill: "#496578", listening: false }));
  return group;
}

function referenceFor(object) {
  if (object.type === "pdf-page") return object.content?.sourceDocumentId;
  return object.content?.assetId;
}

export function createNotebookNodeAdapter({ Konva, assetResolver = async () => null } = {}) {
  if (!Konva?.Node || typeof assetResolver !== "function") throw new TypeError("Konva and assetResolver are required");
  const handles = new Map();

  async function createNode(object) {
    if (!object?.id || !object?.type || !object?.bounds) throw new TypeError("a durable notebook object is required");
    let node;
    if (object.type === "text" || object.type === "annotation" || object.type === "answer") {
      node = new Konva.Text();
      configureText(node, object);
    } else if (object.type === "ink" || object.type === "highlighter") {
      node = new Konva.Line();
      configureInk(node, object);
    } else if (object.type === "shape") {
      const constructors = { line: "Line", rect: "Rect", circle: "Circle", ellipse: "Ellipse", arc: "Arc" };
      const Constructor = Konva[constructors[object.content?.kind]];
      node = Constructor ? new Constructor() : createCompoundShape(Konva, object);
      configureShape(node, object);
    } else if (["image", "pdf-page", "material"].includes(object.type)) {
      const handle = await assetResolver(referenceFor(object), object);
      if (handle?.image) {
        node = new Konva.Image({ image: handle.image });
        if (typeof handle.release === "function") handles.set(String(object.id), handle.release);
      } else {
        node = createPlaceholder(Konva, object);
      }
      configureAsset(node, object);
    } else {
      node = createPlaceholder(Konva, object);
      configureAsset(node, object);
    }
    return node;
  }

  function patchNode(node, object) {
    if (!node || node.isDestroyed?.()) throw new TypeError("a live Konva node is required");
    if (node.getAttr("domainObjectId") !== String(object?.id)) throw new TypeError("node and domain object IDs must match");
    if (object.type === "text" || object.type === "annotation" || object.type === "answer") configureText(node, object);
    else if (object.type === "ink" || object.type === "highlighter") configureInk(node, object);
    else if (object.type === "shape") configureShape(node, object);
    else configureAsset(node, object);
    return node;
  }

  function releaseHandle(id) {
    const key = String(id || "");
    const release = handles.get(key);
    if (!release) return false;
    handles.delete(key);
    release();
    return true;
  }

  function removeNode(node) {
    if (!node) return false;
    releaseHandle(node.getAttr?.("domainObjectId"));
    if (!node.isDestroyed?.()) node.destroy();
    return true;
  }

  function nodeBounds(node) {
    return copyBounds(node?.getAttr?.("domainBounds"));
  }

  function dispose() {
    for (const id of [...handles.keys()]) releaseHandle(id);
  }

  return Object.freeze({ createNode, patchNode, removeNode, nodeBounds, dispose });
}
