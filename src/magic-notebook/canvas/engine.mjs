import { assertCanvasEngine } from "./contracts.mjs";
import { createPageVirtualizer } from "./page-virtualizer.mjs";
import { createPageTransform } from "../page-transform.mjs";
import { createSelectionGestureSnapshot, selectionGestureBounds, transformSelectionGesture } from "../tools/selection-gesture.mjs";

const LAYER_DEFINITIONS = Object.freeze([
  ["paper", false],
  ["staticInk", false],
  ["objects", true],
  ["transientInk", false],
  ["interaction", true],
]);

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function pageId(page) {
  const id = String(page?.id || "").trim();
  if (!id) throw new TypeError("page.id is required");
  return id;
}

function pageSize(page) {
  const width = finite(page?.size?.width);
  const height = finite(page?.size?.height);
  if (width <= 0 || height <= 0) throw new TypeError("page size must be positive");
  return { width, height };
}

function cloneViewport(viewport = {}) {
  const zoom = finite(viewport.zoom, 1);
  if (zoom <= 0) throw new RangeError("viewport zoom must be positive");
  return Object.freeze({ zoom, x: finite(viewport.x), y: finite(viewport.y) });
}

function paperFill(template) {
  return ({ blank: "#fbf7ed", ruled: "#faf5e8", grid: "#f7f3e8", dot: "#faf5e8", cornell: "#fbf4e4" })[template?.kind] || "#fbf7ed";
}

export function createNotebookCanvasEngine({ Konva, container, nodeAdapter, onCommand = () => {}, monitor = () => {} } = {}) {
  if (!Konva?.Stage || !Konva?.Layer || !Konva?.Rect || !Konva?.Line) throw new TypeError("Konva stage primitives are required");
  if (!container?.ownerDocument || typeof container.replaceChildren !== "function") throw new TypeError("canvas container is required");
  for (const method of ["createNode", "patchNode", "removeNode", "dispose"]) {
    if (typeof nodeAdapter?.[method] !== "function") throw new TypeError(`nodeAdapter requires ${method}`);
  }

  const document = container.ownerDocument;
  const virtualizer = createPageVirtualizer({ radius: 1 });
  const shells = new Map();
  const mounted = new Map();
  let viewport = cloneViewport();
  let generation = 0;
  let disposed = false;

  function notify(type, details = {}) {
    monitor(Object.freeze({ type, ...details }));
  }

  function shellFor(page, index) {
    const id = pageId(page);
    let shell = shells.get(id);
    if (!shell) {
      const element = document.createElement("article");
      const host = document.createElement("div");
      const fallback = document.createElement("div");
      const dropPreview = document.createElement("div");
      element.className = "magic-page-shell";
      element.setAttribute("role", "listitem");
      host.className = "magic-page-engine-host";
      fallback.className = "magic-page-thumbnail-fallback";
      dropPreview.className = "magic-drop-preview";
      dropPreview.setAttribute("aria-hidden", "true");
      fallback.setAttribute("aria-hidden", "true");
      element.append(host, fallback, dropPreview);
      shell = { element, host, fallback, dropPreview };
      shells.set(id, shell);
    }
    const size = pageSize(page);
    shell.element.dataset.pageId = id;
    shell.element.dataset.magicPageSurface = "";
    shell.element.dataset.pageSize = page.sizeName || "custom";
    shell.element.dataset.orientation = page.orientation || "portrait";
    shell.element.dataset.template = page.template?.kind || "blank";
    shell.element.style.width = `${size.width * viewport.zoom}px`;
    shell.element.style.height = `${size.height * viewport.zoom}px`;
    shell.element.setAttribute("aria-label", `第 ${index + 1} 页，${page.sizeName || "自定义"} 固定纸张`);
    shell.host.dataset.pageEngineHost = id;
    return shell;
  }

  function layerSet(stage) {
    const result = {};
    for (const [name, listening] of LAYER_DEFINITIONS) {
      const layer = new Konva.Layer({ name, listening });
      layer.name(name);
      layer.listening(listening);
      stage.add(layer);
      const canvas = layer.getCanvas?.()?._canvas;
      if (canvas?.classList) {
        canvas.classList.add("magic-konva-layer", `magic-konva-layer-${name}`);
        if (name === "staticInk") canvas.classList.add("magic-source-ink-layer");
        if (name === "transientInk") canvas.classList.add("magic-ink-preview-layer");
      }
      result[name] = layer;
    }
    return result;
  }

  function applyViewport(record) {
    record.stage.scale({ x: 1, y: 1 });
    record.stage.position({ x: 0, y: 0 });
    const content = record.stage.content || record.stage.container?.()?.querySelector?.(".konvajs-content");
    if (content?.style) {
      content.style.transformOrigin = "0 0";
      content.style.willChange = "transform";
      content.style.transform = `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`;
    }
    record.shell.element.style.width = `${record.size.width * viewport.zoom}px`;
    record.shell.element.style.height = `${record.size.height * viewport.zoom}px`;
  }

  async function projectObject(record, object, expectedGeneration) {
    const node = await nodeAdapter.createNode(object);
    if (disposed || generation !== expectedGeneration || mounted.get(record.id) !== record) {
      nodeAdapter.removeNode(node);
      return null;
    }
    if (object.type === "ink" || object.type === "highlighter") {
      node.listening?.(false);
      record.layers.staticInk.add(node);
    } else {
      record.layers.objects.add(node);
    }
    record.nodes.set(String(object.id), node);
    node.on?.("pointerdown", (event) => {
      if (event?.evt) event.evt.__magicObjectHandled = true;
      if (event) event.cancelBubble = true;
      onCommand(Object.freeze({
        type: "object-pointerdown",
        pageId: record.id,
        objectId: String(object.id),
        additive: Boolean(event?.evt?.ctrlKey || event?.evt?.metaKey),
        pointerType: String(event?.evt?.pointerType || "mouse"),
      }));
    });
    return node;
  }

  async function mountPage(page, shell, expectedGeneration) {
    const id = pageId(page);
    const size = pageSize(page);
    const stage = new Konva.Stage({ container: shell.host, width: size.width, height: size.height });
    const layers = layerSet(stage);
    layers.paper.add(new Konva.Rect({ x: 0, y: 0, width: size.width, height: size.height, fill: paperFill(page.template), listening: false }));
    const record = { id, page, size, shell, stage, layers, nodes: new Map(), transient: null };
    mounted.set(id, record);
    shell.element.dataset.mounted = "true";
    shell.fallback.hidden = true;
    applyViewport(record);
    await Promise.all((page.objects || []).map((object) => projectObject(record, object, expectedGeneration)));
    synchronizeNodeOrder(record, page);
    shell.element.dataset.projectedObjectCount = String(record.nodes.size);
    notify("page-mounted", { pageId: id, stageCount: mounted.size });
    return record;
  }

  function synchronizeNodeOrder(record, page) {
    let staticIndex = 0;
    let objectIndex = 0;
    for (const object of page.objects || []) {
      const node = record.nodes.get(String(object.id));
      if (!node) continue;
      if (object.type === "ink" || object.type === "highlighter") node.zIndex?.(staticIndex++);
      else node.zIndex?.(objectIndex++);
    }
  }

  function unmountPage(id) {
    const record = mounted.get(id);
    if (!record) return false;
    for (const node of record.nodes.values()) nodeAdapter.removeNode(node);
    record.nodes.clear();
    record.stage.destroy();
    record.shell.host.replaceChildren?.();
    record.shell.element.dataset.mounted = "false";
    record.shell.fallback.hidden = false;
    mounted.delete(id);
    notify("page-unmounted", { pageId: id, stageCount: mounted.size });
    return true;
  }

  async function mountPages(pages, activePageId) {
    if (disposed) throw new Error("canvas engine is disposed");
    if (!Array.isArray(pages) || !pages.length) throw new TypeError("pages are required");
    const ids = pages.map(pageId);
    const nextGeneration = ++generation;
    const state = virtualizer.update(ids, activePageId);
    const known = new Set(ids);
    for (const [id, shell] of shells) {
      if (!known.has(id)) { shell.element.remove?.(); shells.delete(id); }
    }
    const orderedShells = pages.map(shellFor);
    container.replaceChildren(...orderedShells.map((shell) => shell.element));
    state.unmount.forEach(unmountPage);
    const byId = new Map(pages.map((page) => [page.id, page]));
    for (const id of state.mount) {
      const page = byId.get(id);
      const shell = shells.get(id);
      if (mounted.has(id)) await updatePage(page, nextGeneration);
      else await mountPage(page, shell, nextGeneration);
    }
    notify("pages-reconciled", { activePageId: state.active, stageCount: mounted.size });
    return state;
  }

  async function updatePage(page, expectedGeneration = generation) {
    const id = pageId(page);
    const record = mounted.get(id);
    if (!record || expectedGeneration !== generation) return false;
    const desired = new Map((page.objects || []).map((object) => [String(object.id), object]));
    for (const [objectId, node] of [...record.nodes]) {
      if (!desired.has(objectId)) { nodeAdapter.removeNode(node); record.nodes.delete(objectId); }
    }
    for (const [objectId, object] of desired) {
      const node = record.nodes.get(objectId);
      if (node) nodeAdapter.patchNode(node, object);
      else await projectObject(record, object, expectedGeneration);
      if (expectedGeneration !== generation) return false;
    }
    synchronizeNodeOrder(record, page);
    record.page = page;
    record.layers.staticInk.batchDraw?.();
    record.layers.objects.batchDraw?.();
    record.shell.element.dataset.projectedObjectCount = String(record.nodes.size);
    return true;
  }

  function setViewport(next) {
    viewport = cloneViewport({ ...viewport, ...next });
    for (const record of mounted.values()) applyViewport(record);
    return viewport;
  }

  function pageTransform(id, { dpr = 1 } = {}) {
    const shell = shells.get(String(id || ""));
    if (!shell) throw new RangeError(`unknown canvas page: ${id}`);
    const rect = shell.element.getBoundingClientRect();
    return createPageTransform({
      pageRect: { x: rect.left, y: rect.top },
      zoom: viewport.zoom,
      pan: { x: viewport.x, y: viewport.y },
      dpr,
    });
  }

  function ensureVisible(id, bounds, { margin = 24, behavior = "smooth" } = {}) {
    const targetPageId = String(id || "");
    const shell = shells.get(targetPageId);
    if (!shell) return Object.freeze({ type: "ensure-visible", pageId: targetPageId, bounds, performed: false });
    const pageRect = shell.element.getBoundingClientRect();
    const scrollHost = container.closest?.(".magic-page-stage");
    const viewportRect = scrollHost?.getBoundingClientRect?.();
    const safeMargin = Math.max(0, finite(margin, 24));
    const objectRect = {
      left: pageRect.left + viewport.x + finite(bounds?.x) * viewport.zoom,
      top: pageRect.top + viewport.y + finite(bounds?.y) * viewport.zoom,
    };
    objectRect.right = objectRect.left + Math.max(0, finite(bounds?.width)) * viewport.zoom;
    objectRect.bottom = objectRect.top + Math.max(0, finite(bounds?.height)) * viewport.zoom;
    let left = 0;
    let top = 0;
    if (viewportRect) {
      if (objectRect.left < viewportRect.left + safeMargin) left = objectRect.left - viewportRect.left - safeMargin;
      else if (objectRect.right > viewportRect.right - safeMargin) left = objectRect.right - viewportRect.right + safeMargin;
      if (objectRect.top < viewportRect.top + safeMargin) top = objectRect.top - viewportRect.top - safeMargin;
      else if (objectRect.bottom > viewportRect.bottom - safeMargin) top = objectRect.bottom - viewportRect.bottom + safeMargin;
    }
    const performed = Boolean(left || top);
    if (performed && typeof scrollHost?.scrollBy === "function") scrollHost.scrollBy({ left, top, behavior });
    else if (!viewportRect) shell.element.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior });
    return Object.freeze({ type: "ensure-visible", pageId: targetPageId, bounds, performed });
  }

  function setSelection(objectIds = []) {
    const selected = new Set((Array.isArray(objectIds) ? objectIds : [objectIds]).map(String));
    for (const record of mounted.values()) {
      record.layers.interaction.destroyChildren?.();
      record.selectionStart = new Map();
      for (const [id, node] of record.nodes) {
        node.off?.(".magicSelection");
        node.draggable?.(selected.has(id));
      }
      const nodes = [...record.nodes].filter(([id]) => selected.has(id)).map(([, node]) => node);
      if (nodes.length && Konva.Transformer) {
        const transformer = new Konva.Transformer({ rotateEnabled: true, keepRatio: false });
        transformer.nodes?.(nodes);
        nodes.forEach((node) => {
          const bounds = node.getAttr?.("domainBounds") || {};
          const start = {
            x: typeof node.x === "function" ? finite(node.x()) : finite(node.getAttr?.("x")),
            y: typeof node.y === "function" ? finite(node.y()) : finite(node.getAttr?.("y")),
            scaleX: typeof node.scaleX === "function" ? finite(node.scaleX(), 1) : finite(node.getAttr?.("scaleX"), 1),
            scaleY: typeof node.scaleY === "function" ? finite(node.scaleY(), 1) : finite(node.getAttr?.("scaleY"), 1),
            bounds,
          };
          record.selectionStart.set(String(node.getAttr?.("domainObjectId")), start);
        });
        const emitTransform = () => {
          const transforms = nodes.map((node) => {
            const objectId = String(node.getAttr?.("domainObjectId"));
            const start = record.selectionStart.get(objectId) || { x: 0, y: 0, scaleX: 1, scaleY: 1, bounds: {} };
            const x = typeof node.x === "function" ? finite(node.x()) : finite(node.getAttr?.("x"));
            const y = typeof node.y === "function" ? finite(node.y()) : finite(node.getAttr?.("y"));
            const scaleX = typeof node.scaleX === "function" ? finite(node.scaleX(), 1) : finite(node.getAttr?.("scaleX"), 1);
            const scaleY = typeof node.scaleY === "function" ? finite(node.scaleY(), 1) : finite(node.getAttr?.("scaleY"), 1);
            const rotation = typeof node.rotation === "function" ? finite(node.rotation()) : finite(node.getAttr?.("rotation"));
            return Object.freeze({
              objectId,
              dx: x - start.x,
              dy: y - start.y,
              scaleX: Math.abs(start.scaleX) > Number.EPSILON ? scaleX / start.scaleX : scaleX,
              scaleY: Math.abs(start.scaleY) > Number.EPSILON ? scaleY / start.scaleY : scaleY,
              rotation,
            });
          });
          onCommand(Object.freeze({ type: "selection-transformend", pageId: record.id, transforms: Object.freeze(transforms) }));
        };
        transformer.on?.("transformend.magicSelection", emitTransform);
        nodes.forEach((node) => node.on?.("dragend.magicSelection", emitTransform));
        record.layers.interaction.add(transformer);

        const selectedObjects = (record.page?.objects || []).filter((object) => selected.has(String(object.id)) && !object.locked);
        const proxyBounds = selectionGestureBounds(selectedObjects);
        if (proxyBounds.width > 0 && proxyBounds.height > 0) {
          const proxy = new Konva.Rect({
            name: "selection-gesture-proxy",
            x: proxyBounds.x,
            y: proxyBounds.y,
            width: proxyBounds.width,
            height: proxyBounds.height,
            fill: "rgba(112, 215, 255, 0.002)",
            stroke: "rgba(112, 215, 255, 0.78)",
            strokeWidth: 1.2,
            dash: [7, 5],
            cornerRadius: 5,
            draggable: true,
            listening: true,
          });
          const nodeStarts = new Map(nodes.map((node) => [String(node.getAttr?.("domainObjectId")), {
            x: typeof node.x === "function" ? finite(node.x()) : finite(node.getAttr?.("x")),
            y: typeof node.y === "function" ? finite(node.y()) : finite(node.getAttr?.("y")),
          }]));
          const proxyStart = { x: proxyBounds.x, y: proxyBounds.y };
          proxy.on?.("dragmove.magicSelection", () => {
            const dx = finite(proxy.x?.()) - proxyStart.x;
            const dy = finite(proxy.y?.()) - proxyStart.y;
            nodes.forEach((node) => {
              const start = nodeStarts.get(String(node.getAttr?.("domainObjectId")));
              if (!start) return;
              node.x?.(start.x + dx);
              node.y?.(start.y + dy);
            });
            record.layers.staticInk.batchDraw?.();
            record.layers.objects.batchDraw?.();
          });
          proxy.on?.("dragend.magicSelection", emitTransform);

          let pinchSnapshot = null;
          const pagePointers = (touches = []) => {
            const rect = record.shell.element.getBoundingClientRect();
            return [...touches].slice(0, 2).map((touch, index) => ({
              id: touch.identifier ?? index,
              x: (finite(touch.clientX) - rect.left - viewport.x) / viewport.zoom,
              y: (finite(touch.clientY) - rect.top - viewport.y) / viewport.zoom,
            }));
          };
          proxy.on?.("touchstart.magicSelection", (event) => {
            const pointers = pagePointers(event?.evt?.touches);
            if (pointers.length < 2) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            proxy.draggable?.(false);
            pinchSnapshot = createSelectionGestureSnapshot(selectedObjects, pointers);
          });
          proxy.on?.("touchmove.magicSelection", (event) => {
            if (!pinchSnapshot) return;
            const pointers = pagePointers(event?.evt?.touches);
            if (pointers.length < 2) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            const transforms = transformSelectionGesture(pinchSnapshot, pointers);
            transforms.forEach((change) => {
              const node = record.nodes.get(change.objectId);
              const start = record.selectionStart.get(change.objectId);
              if (!node || !start) return;
              node.x?.(change.x);
              node.y?.(change.y);
              node.scaleX?.(start.scaleX * change.scaleX);
              node.scaleY?.(start.scaleY * change.scaleY);
              node.rotation?.(change.rotation);
            });
            record.layers.staticInk.batchDraw?.();
            record.layers.objects.batchDraw?.();
            record.layers.interaction.batchDraw?.();
          });
          const finishPinch = (event) => {
            if (!pinchSnapshot) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            pinchSnapshot = null;
            proxy.draggable?.(true);
            emitTransform();
          };
          proxy.on?.("touchend.magicSelection touchcancel.magicSelection", finishPinch);
          record.layers.interaction.add(proxy);
        }
      }
      record.layers.interaction.batchDraw?.();
    }
    return Object.freeze([...selected]);
  }

  function previewLasso(pageIdValue, points) {
    const record = mounted.get(String(pageIdValue || ""));
    if (!record) return false;
    record.layers.interaction.destroyChildren?.();
    if (Array.isArray(points) && points.length) {
      const line = new Konva.Line({
        name: "selection-lasso-preview",
        points: points.flatMap((point) => [finite(point.x), finite(point.y)]),
        closed: points.length > 2,
        stroke: "#70d7ff",
        strokeWidth: 1.5,
        fill: points.length > 2 ? "rgba(92, 177, 255, 0.12)" : undefined,
        dash: [7, 5],
        lineCap: "round",
        lineJoin: "round",
        listening: false,
      });
      record.layers.interaction.add(line);
    }
    record.layers.interaction.batchDraw?.();
    return true;
  }

  function previewShape(pageIdValue, draft) {
    const record = mounted.get(String(pageIdValue || ""));
    if (!record) return false;
    record.layers.interaction.destroyChildren?.();
    if (draft?.parameters) {
      const parameters = draft.parameters;
      const attrs = {
        stroke: draft.style?.stroke || "#70d7ff",
        strokeWidth: finite(draft.style?.strokeWidth, 2),
        opacity: finite(draft.style?.opacity, 0.85),
        fill: draft.style?.fill || "rgba(92, 177, 255, 0.08)",
        dash: [7, 5],
        listening: false,
      };
      let nodes = [];
      if (draft.kind === "line") nodes = [new Konva.Line({ ...attrs, points: [finite(parameters.x1), finite(parameters.y1), finite(parameters.x2), finite(parameters.y2)] })];
      else if (draft.kind === "circle" && Konva.Circle) nodes = [new Konva.Circle({ ...attrs, x: finite(parameters.cx), y: finite(parameters.cy), radius: finite(parameters.radius) })];
      else if (draft.kind === "ellipse" && Konva.Ellipse) nodes = [new Konva.Ellipse({ ...attrs, x: finite(parameters.cx), y: finite(parameters.cy), radiusX: finite(parameters.rx), radiusY: finite(parameters.ry) })];
      else {
        const x = finite(parameters.x ?? (parameters.cx - parameters.radius));
        const y = finite(parameters.y ?? (parameters.cy - parameters.radius));
        const width = finite(parameters.width ?? parameters.radius * 2, 1);
        const height = finite(parameters.height ?? parameters.radius * 2, 1);
        nodes = [new Konva.Rect({ ...attrs, x, y, width, height, cornerRadius: draft.kind === "function-plot" ? 8 : 0 })];
        if (draft.kind === "axis" || draft.kind === "function-plot") {
          nodes.push(new Konva.Line({ ...attrs, dash: [], points: [x, y + height / 2, x + width, y + height / 2] }));
          nodes.push(new Konva.Line({ ...attrs, dash: [], points: [x + width / 2, y, x + width / 2, y + height] }));
        }
      }
      nodes.forEach((node) => record.layers.interaction.add(node));
    }
    record.layers.interaction.batchDraw?.();
    return true;
  }

  function resetSelectionTransforms(objectIds = []) {
    const ids = new Set((Array.isArray(objectIds) ? objectIds : [objectIds]).map(String));
    for (const record of mounted.values()) {
      for (const [id, node] of record.nodes) {
        if (!ids.has(id)) continue;
        node.scaleX?.(1);
        node.scaleY?.(1);
      }
      record.layers.objects.batchDraw?.();
      record.layers.interaction.batchDraw?.();
    }
    return Object.freeze([...ids]);
  }

  function transientArguments(input, points) {
    if (typeof input === "string") return { pageId: input, points: points || [] };
    return { pageId: input?.pageId, points: input?.points || input?.content?.points || [] };
  }

  function beginTransientStroke(input, points) {
    const data = transientArguments(input, points);
    const record = mounted.get(String(data.pageId || ""));
    if (!record) return false;
    record.transient?.destroy?.();
    record.transient = new Konva.Line({ points: data.points.flatMap((point) => [finite(point.x), finite(point.y)]), stroke: input?.color || "#2b2430", strokeWidth: finite(input?.width, 2.5), lineCap: "round", lineJoin: "round", listening: false });
    record.layers.transientInk.add(record.transient);
    record.layers.transientInk.batchDraw?.();
    return true;
  }

  function appendTransientStroke(input, points) {
    const data = transientArguments(input, points);
    const record = mounted.get(String(data.pageId || ""));
    if (!record?.transient) return false;
    record.transient.setAttrs({ points: data.points.flatMap((point) => [finite(point.x), finite(point.y)]) });
    record.layers.transientInk.batchDraw?.();
    return true;
  }

  function cancelTransientStroke(pageIdValue) {
    const record = mounted.get(String(pageIdValue?.pageId || pageIdValue || ""));
    if (!record?.transient) return false;
    record.transient.destroy();
    record.transient = null;
    record.layers.transientInk.batchDraw?.();
    return true;
  }

  async function commitObject(object) {
    const record = mounted.get(String(object?.pageId || ""));
    if (!record) return false;
    cancelTransientStroke(object.pageId);
    const node = await projectObject(record, object, generation);
    if (node) onCommand(Object.freeze({ type: "object-committed", pageId: object.pageId, objectId: object.id }));
    return Boolean(node);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    generation += 1;
    for (const id of [...mounted.keys()]) unmountPage(id);
    nodeAdapter.dispose();
    shells.clear();
    container.replaceChildren();
    notify("disposed", { stageCount: 0 });
  }

  return assertCanvasEngine({ mountPages, updatePage, setViewport, pageTransform, ensureVisible, setSelection, previewLasso, previewShape, resetSelectionTransforms, beginTransientStroke, appendTransientStroke, cancelTransientStroke, commitObject, dispose });
}
