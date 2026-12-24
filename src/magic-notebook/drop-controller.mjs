export const SHULI_MATERIAL_MIME = "application/x-shuli-material+json";

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

export function fitObjectSize(source = {}, { maxWidth = 320, maxHeight = 240 } = {}) {
  const width = Math.max(1, finite(source.width, "source.width"));
  const height = Math.max(1, finite(source.height, "source.height"));
  const scale = Math.min(1, finite(maxWidth, "maxWidth") / width, finite(maxHeight, "maxHeight") / height);
  return Object.freeze({ width: Math.round(width * scale * 100) / 100, height: Math.round(height * scale * 100) / 100 });
}

export function mapDropToPage({ client, pageRect, pageTransform, zoom = 1, pageSize, objectSize } = {}) {
  const width = Math.min(finite(pageSize?.width, "pageSize.width"), finite(objectSize?.width, "objectSize.width"));
  const height = Math.min(finite(pageSize?.height, "pageSize.height"), finite(objectSize?.height, "objectSize.height"));
  const screenPoint = { x: finite(client?.x, "client.x"), y: finite(client?.y, "client.y") };
  let center;
  if (typeof pageTransform?.screenToPage === "function") center = pageTransform.screenToPage(screenPoint);
  else {
    const scale = Math.max(0.25, Math.min(4, finite(zoom, "zoom")));
    center = {
      x: (screenPoint.x - finite(pageRect?.left ?? pageRect?.x, "pageRect.left")) / scale,
      y: (screenPoint.y - finite(pageRect?.top ?? pageRect?.y, "pageRect.top")) / scale,
    };
  }
  const centerX = finite(center?.x, "pagePoint.x");
  const centerY = finite(center?.y, "pagePoint.y");
  return Object.freeze({
    x: Math.max(0, Math.min(pageSize.width - width, centerX - width / 2)),
    y: Math.max(0, Math.min(pageSize.height - height, centerY - height / 2)),
    width,
    height,
  });
}

export function createPlacementResult(object) {
  const id = String(object?.id || "").trim();
  const targetPageId = String(object?.pageId || "").trim();
  const bounds = object?.bounds;
  if (!id) throw new TypeError("object.id is required");
  if (!targetPageId) throw new TypeError("object.pageId is required");
  if (!bounds || finite(bounds.width, "object.bounds.width") <= 0 || finite(bounds.height, "object.bounds.height") <= 0) {
    throw new RangeError("object.bounds must be visible");
  }
  const visibleBounds = Object.freeze({
    x: finite(bounds.x, "object.bounds.x"),
    y: finite(bounds.y, "object.bounds.y"),
    width: finite(bounds.width, "object.bounds.width"),
    height: finite(bounds.height, "object.bounds.height"),
  });
  const placedObject = Object.freeze({ ...object, bounds: visibleBounds });
  return Object.freeze({
    object: placedObject,
    selectedIds: Object.freeze([id]),
    viewportAction: Object.freeze({ type: "ensure-visible", pageId: targetPageId, bounds: visibleBounds }),
  });
}

export function keyboardPlacement(pageSize, objectSize, { top = 120 } = {}) {
  const width = Math.min(finite(pageSize?.width, "pageSize.width"), finite(objectSize?.width, "objectSize.width"));
  const height = Math.min(finite(pageSize?.height, "pageSize.height"), finite(objectSize?.height, "objectSize.height"));
  return Object.freeze({ x: Math.max(0, (pageSize.width - width) / 2), y: Math.max(0, Math.min(pageSize.height - height, top)), width, height });
}

export function parseDropPayload(dataTransfer) {
  if (typeof dataTransfer?.getData !== "function") return null;
  try {
    const raw = dataTransfer.getData(SHULI_MATERIAL_MIME);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (value?.kind !== "reader-clip" || !String(value.clipId || "").trim()) return null;
    return Object.freeze({ kind: "reader-clip", clipId: String(value.clipId) });
  } catch {
    return null;
  }
}
