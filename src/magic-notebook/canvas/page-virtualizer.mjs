function frozenList(values) {
  return Object.freeze([...values]);
}

export function createPageVirtualizer({ radius = 1 } = {}) {
  const normalizedRadius = Number(radius);
  if (!Number.isInteger(normalizedRadius) || normalizedRadius < 0 || normalizedRadius > 4) throw new RangeError("radius must be an integer between 0 and 4");
  let mountedIds = [];

  function update(pageIds, activePageId) {
    if (!Array.isArray(pageIds) || !pageIds.length) throw new TypeError("pageIds must contain at least one page");
    const ids = pageIds.map((value) => String(value || "").trim());
    if (ids.some((id) => !id)) throw new TypeError("page IDs are required");
    if (new Set(ids).size !== ids.length) throw new TypeError("page IDs must be unique");
    const active = String(activePageId || "").trim();
    const activeIndex = ids.indexOf(active);
    if (activeIndex < 0) throw new TypeError("active page must exist in pageIds");
    const next = ids.slice(Math.max(0, activeIndex - normalizedRadius), activeIndex + normalizedRadius + 1);
    const result = Object.freeze({
      mount: frozenList(next),
      unmount: frozenList(mountedIds.filter((id) => !next.includes(id))),
      active,
    });
    mountedIds = next;
    return result;
  }

  return Object.freeze({ update, mounted: () => frozenList(mountedIds) });
}
