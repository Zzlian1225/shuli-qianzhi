// Sparse dirty-tile invalidation adapted from the block-canvas approach used
// by PenEcho 0.6.0. This modified implementation is AGPL-3.0-only.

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

function normalizeBounds(bounds = {}) {
  const x = finite(bounds.x, "bounds.x");
  const y = finite(bounds.y, "bounds.y");
  const width = Math.max(0, finite(bounds.width ?? 0, "bounds.width"));
  const height = Math.max(0, finite(bounds.height ?? 0, "bounds.height"));
  return { x, y, width, height };
}

export function tileKey(pageId, tx, ty) {
  const id = String(pageId || "").trim();
  if (!id) throw new TypeError("pageId is required");
  if (!Number.isInteger(tx) || !Number.isInteger(ty)) throw new TypeError("tile coordinates must be integers");
  return `${id}:${tx}:${ty}`;
}

export function createTileCanvas({ tileSize = 512, dpr = 1 } = {}) {
  const size = positive(tileSize, "tileSize");
  const pixelRatio = positive(dpr, "dpr");
  const dirty = new Map();
  const revisions = new Map();

  function tilesForBounds(pageId, inputBounds) {
    const bounds = normalizeBounds(inputBounds);
    const startX = Math.floor(bounds.x / size);
    const startY = Math.floor(bounds.y / size);
    const endX = Math.floor((bounds.x + Math.max(0, bounds.width - Number.EPSILON)) / size);
    const endY = Math.floor((bounds.y + Math.max(0, bounds.height - Number.EPSILON)) / size);
    const keys = [];
    for (let tx = startX; tx <= endX; tx += 1) {
      for (let ty = startY; ty <= endY; ty += 1) keys.push(tileKey(pageId, tx, ty));
    }
    return Object.freeze(keys);
  }

  function descriptor(key) {
    const parts = key.split(":");
    const ty = Number(parts.pop());
    const tx = Number(parts.pop());
    const pageId = parts.join(":");
    return Object.freeze({
      key,
      pageId,
      tx,
      ty,
      x: tx * size,
      y: ty * size,
      width: size,
      height: size,
      pixelWidth: Math.ceil(size * pixelRatio),
      pixelHeight: Math.ceil(size * pixelRatio),
      revision: revisions.get(key) || 0,
    });
  }

  return Object.freeze({
    tileSize: size,
    dpr: pixelRatio,
    tilesForBounds,
    markDirty(pageId, bounds) {
      const keys = tilesForBounds(pageId, bounds);
      keys.forEach((key) => {
        const revision = (revisions.get(key) || 0) + 1;
        revisions.set(key, revision);
        dirty.set(key, revision);
      });
      return keys;
    },
    dirtyKeys: () => Object.freeze([...dirty.keys()].sort()),
    consumeDirty() {
      const result = [...dirty.keys()].sort().map(descriptor);
      dirty.clear();
      return Object.freeze(result);
    },
    async renderDirty(renderTile) {
      if (typeof renderTile !== "function") throw new TypeError("renderTile must be a function");
      const tiles = this.consumeDirty();
      for (const tile of tiles) await renderTile(tile);
      return tiles.length;
    },
    clear(pageId = null) {
      if (pageId === null) {
        dirty.clear();
        revisions.clear();
        return;
      }
      const prefix = `${String(pageId)}:`;
      [...dirty.keys()].filter((key) => key.startsWith(prefix)).forEach((key) => dirty.delete(key));
      [...revisions.keys()].filter((key) => key.startsWith(prefix)).forEach((key) => revisions.delete(key));
    },
  });
}
