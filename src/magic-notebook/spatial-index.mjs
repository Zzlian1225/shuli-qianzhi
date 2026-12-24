function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function normalizeBounds(bounds = {}) {
  const x = finite(bounds.x, "bounds.x");
  const y = finite(bounds.y, "bounds.y");
  const width = Math.max(0, finite(bounds.width, "bounds.width"));
  const height = Math.max(0, finite(bounds.height, "bounds.height"));
  return { x, y, width, height };
}

export function createSpatialIndex({ cellSize = 96 } = {}) {
  const size = Number(cellSize);
  if (!Number.isFinite(size) || size < 16) throw new RangeError("cellSize must be at least 16");
  const cells = new Map();
  const entries = new Map();

  function keysFor(bounds) {
    const area = normalizeBounds(bounds);
    const left = Math.floor(area.x / size);
    const top = Math.floor(area.y / size);
    const right = Math.floor((area.x + Math.max(area.width, 0.001)) / size);
    const bottom = Math.floor((area.y + Math.max(area.height, 0.001)) / size);
    const keys = [];
    for (let row = top; row <= bottom; row += 1) {
      for (let column = left; column <= right; column += 1) keys.push(`${column}:${row}`);
    }
    return keys;
  }

  function remove(id) {
    const key = String(id);
    const entry = entries.get(key);
    if (!entry) return false;
    entry.cellKeys.forEach((cellKey) => {
      const occupants = cells.get(cellKey);
      occupants?.delete(key);
      if (occupants?.size === 0) cells.delete(cellKey);
    });
    entries.delete(key);
    return true;
  }

  function upsert(object) {
    const id = String(object?.id || "").trim();
    if (!id) throw new TypeError("object.id is required");
    if (!object?.bounds) throw new TypeError("object.bounds is required");
    remove(id);
    const bounds = normalizeBounds(object.bounds);
    const cellKeys = keysFor(bounds);
    entries.set(id, { object, bounds, cellKeys });
    cellKeys.forEach((cellKey) => {
      const occupants = cells.get(cellKey) || new Set();
      occupants.add(id);
      cells.set(cellKey, occupants);
    });
    return object;
  }

  function rebuild(objects = []) {
    cells.clear();
    entries.clear();
    objects.forEach(upsert);
    return entries.size;
  }

  function query(bounds) {
    const area = normalizeBounds(bounds);
    const ids = new Set();
    keysFor(area).forEach((cellKey) => cells.get(cellKey)?.forEach((id) => ids.add(id)));
    return [...ids]
      .map((id) => entries.get(id))
      .filter((entry) => entry
        && entry.bounds.x <= area.x + area.width
        && entry.bounds.x + entry.bounds.width >= area.x
        && entry.bounds.y <= area.y + area.height
        && entry.bounds.y + entry.bounds.height >= area.y)
      .map((entry) => entry.object)
      .sort((left, right) => String(left.id).localeCompare(String(right.id)));
  }

  return Object.freeze({
    rebuild,
    upsert,
    remove,
    query,
    snapshot: () => Object.freeze({ objectCount: entries.size, cellCount: cells.size, cellSize: size }),
  });
}
