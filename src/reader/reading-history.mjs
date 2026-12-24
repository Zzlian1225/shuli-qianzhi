import { normalizeSourceAnchor } from "./reading-location.mjs";

export function readingOwnerKey(session) {
  if (typeof session?.id === "string" && session.id.trim()) return `id:${session.id.trim()}`;
  if (typeof session?.id === "number" && Number.isFinite(session.id)) return `id:${session.id}`;
  if (typeof session?.email === "string" && session.email.trim()) return `email:${session.email.trim().toLowerCase()}`;
  return "";
}

export function createReadingHistory({ storage, ownerKey, clock = () => new Date(), limit = 40 } = {}) {
  const key = ownerKey ? `shuliReadingHistory:v1:${encodeURIComponent(ownerKey)}` : "";
  const maxRows = Number.isInteger(limit) ? Math.max(1, Math.min(100, limit)) : 40;
  function read() {
    if (!key || !storage) return [];
    const raw = JSON.parse(storage.getItem(key) || "[]");
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    return raw.flatMap(row => {
      const anchor = normalizeSourceAnchor(row?.anchor);
      if (!anchor || typeof row.updatedAt !== "string" || !Number.isFinite(Date.parse(row.updatedAt))) return [];
      return [{ anchor, title: typeof row.title === "string" ? row.title.slice(0, 300) : "", updatedAt: row.updatedAt }];
    }).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).filter(row => {
      if (seen.has(row.anchor.materialId)) return false;
      seen.add(row.anchor.materialId);
      return true;
    }).slice(0, maxRows);
  }
  function list() { try { return read(); } catch { return []; } }
  function write(change) {
    if (!key || !storage) return { saved: false, reason: "unavailable" };
    try {
      // Refresh on each write so another tab's other material records survive.
      let rows;
      try { rows = read(); } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        rows = [];
      }
      storage.setItem(key, JSON.stringify(change(rows).slice(0, maxRows)));
      return { saved: true };
    } catch { return { saved: false, reason: "unavailable" }; }
  }
  return {
    list,
    get: materialId => list().find(row => row.anchor.materialId === materialId) || null,
    save(value) {
      const anchor = normalizeSourceAnchor(value?.anchor);
      if (!anchor) return { saved: false, reason: "invalid" };
      let updatedAt;
      try { updatedAt = clock().toISOString(); } catch { return { saved: false, reason: "invalid" }; }
      const row = { anchor, title: typeof value.title === "string" ? value.title.slice(0, 300) : "", updatedAt };
      return write(rows => [row, ...rows.filter(item => item.anchor.materialId !== anchor.materialId)]);
    },
    remove: materialId => write(rows => rows.filter(row => row.anchor.materialId !== materialId)),
  };
}
