function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizePointers(input = []) {
  return (Array.isArray(input) ? input : []).slice(0, 2).map((pointer, index) => Object.freeze({
    id: String(pointer?.id ?? index),
    x: finite(pointer?.x),
    y: finite(pointer?.y),
  }));
}

function midpoint(left, right = left) {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
}

function distance(left, right) {
  return Math.hypot(right.x - left.x, right.y - left.y);
}

function angle(left, right) {
  return Math.atan2(right.y - left.y, right.x - left.x);
}

export function selectionGestureBounds(objects = []) {
  const records = (Array.isArray(objects) ? objects : []).filter((object) => object?.bounds);
  if (!records.length) return Object.freeze({ x: 0, y: 0, width: 0, height: 0 });
  const left = Math.min(...records.map((object) => finite(object.bounds.x)));
  const top = Math.min(...records.map((object) => finite(object.bounds.y)));
  const right = Math.max(...records.map((object) => finite(object.bounds.x) + Math.max(0, finite(object.bounds.width))));
  const bottom = Math.max(...records.map((object) => finite(object.bounds.y) + Math.max(0, finite(object.bounds.height))));
  return Object.freeze({ x: left, y: top, width: right - left, height: bottom - top });
}

export function createSelectionGestureSnapshot(objects = [], pointers = []) {
  const normalizedObjects = (Array.isArray(objects) ? objects : []).filter((object) => object?.id && object?.bounds).map((object) => Object.freeze({
    objectId: String(object.id),
    bounds: Object.freeze({
      x: finite(object.bounds.x),
      y: finite(object.bounds.y),
      width: Math.max(1, finite(object.bounds.width, 1)),
      height: Math.max(1, finite(object.bounds.height, 1)),
    }),
    rotation: finite(object.transform?.rotation),
  }));
  const normalized = normalizePointers(pointers);
  if (!normalized.length) throw new TypeError("selection gesture requires at least one pointer");
  const bounds = selectionGestureBounds(normalizedObjects);
  return Object.freeze({ objects: Object.freeze(normalizedObjects), pointers: Object.freeze(normalized), bounds });
}

export function transformSelectionGesture(snapshot, pointers = []) {
  if (!snapshot?.objects?.length || !snapshot?.pointers?.length) return Object.freeze([]);
  const current = normalizePointers(pointers);
  if (!current.length) return Object.freeze([]);
  const startPointers = snapshot.pointers;
  const paired = startPointers.length > 1 && current.length > 1;
  const startCenter = paired ? midpoint(startPointers[0], startPointers[1]) : startPointers[0];
  const currentCenter = paired ? midpoint(current[0], current[1]) : current[0];
  const startDistance = paired ? Math.max(1, distance(startPointers[0], startPointers[1])) : 1;
  const scale = paired ? Math.max(0.05, distance(current[0], current[1]) / startDistance) : 1;
  const rotationRadians = paired ? angle(current[0], current[1]) - angle(startPointers[0], startPointers[1]) : 0;
  const rotationDegrees = rotationRadians * 180 / Math.PI;
  const cosine = Math.cos(rotationRadians);
  const sine = Math.sin(rotationRadians);

  return Object.freeze(snapshot.objects.map((object) => {
    const centerX = object.bounds.x + object.bounds.width / 2;
    const centerY = object.bounds.y + object.bounds.height / 2;
    const relativeX = centerX - startCenter.x;
    const relativeY = centerY - startCenter.y;
    const transformedCenterX = currentCenter.x + (relativeX * cosine - relativeY * sine) * scale;
    const transformedCenterY = currentCenter.y + (relativeX * sine + relativeY * cosine) * scale;
    const width = object.bounds.width * scale;
    const height = object.bounds.height * scale;
    return Object.freeze({
      objectId: object.objectId,
      x: transformedCenterX - width / 2,
      y: transformedCenterY - height / 2,
      scaleX: scale,
      scaleY: scale,
      rotation: object.rotation + rotationDegrees,
    });
  }));
}
