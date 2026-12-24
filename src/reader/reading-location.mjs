const canonical = value => String(value ?? "").replace(/\r\n?/g, "\n");
const identifier = value => typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f]/.test(value);
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function normalizeTextSelection(value) {
  if (!value || !Number.isInteger(value.start) || !Number.isInteger(value.end)
    || value.start < 0 || value.end <= value.start || value.end > 1000000
    || typeof value.text !== "string" || !value.text.trim() || value.text.length > 1000
    || value.end - value.start !== value.text.length
    || typeof value.prefix !== "string" || value.prefix.length > 64
    || typeof value.suffix !== "string" || value.suffix.length > 64) return null;
  return { start: value.start, end: value.end, text: value.text, prefix: value.prefix, suffix: value.suffix };
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function createReadingDocument(materialId, markdown, blocks = []) {
  if (!identifier(materialId)) throw new TypeError("Invalid material ID");
  const revision = await sha256(canonical(markdown));
  const indexed = await Promise.all(blocks.map(async block => ({
    ...block,
    sourceText: canonical(block.sourceText),
    // Existing DOM IDs contain text slugs. Persist an opaque ID so shared links contain no excerpt.
    locatorId: await sha256(block.id),
    fingerprint: await sha256(JSON.stringify([block.type, block.level ?? null, block.ordered ?? null, block.calloutType ?? null, canonical(block.sourceText)])),
  })));
  return { materialId, revision, blocks: indexed };
}

export function normalizeSourceAnchor(value) {
  if (!value || value.schemaVersion !== 1 || !identifier(value.materialId) || !identifier(value.blockId)
    || !hash(value.revision) || !hash(value.fingerprint)
    || !Number.isInteger(value.occurrences) || value.occurrences < 1 || value.occurrences > 100000
    || typeof value.offset !== "number" || !Number.isFinite(value.offset) || value.offset < 0 || value.offset > 1
    || (value.quote !== undefined && typeof value.quote !== "string")) return null;
  const selection = value.selection === undefined ? undefined : normalizeTextSelection(value.selection);
  if (selection === null) return null;
  return {
    schemaVersion: 1, materialId: value.materialId, revision: value.revision,
    blockId: value.blockId, fingerprint: value.fingerprint, occurrences: value.occurrences,
    offset: value.offset, quote: (value.quote || "").slice(0, 1000),
    ...(selection ? { selection } : {}),
  };
}

export function createSourceAnchor(document, blockId, offset = 0) {
  const block = document?.blocks.find(row => row.id === blockId);
  if (!block) return null;
  return normalizeSourceAnchor({
    schemaVersion: 1, materialId: document.materialId, revision: document.revision,
    blockId: block.locatorId, fingerprint: block.fingerprint,
    occurrences: document.blocks.filter(row => row.fingerprint === block.fingerprint).length,
    offset: Math.min(1, Math.max(0, Number(offset) || 0)), quote: block.sourceText,
  });
}

export function resolveSourceAnchor(document, value) {
  const anchor = normalizeSourceAnchor(value);
  const result = (status, blockId = null) => ({ status, blockId, offset: anchor?.offset || 0 });
  if (!anchor || !document || anchor.materialId !== document.materialId) return result("invalid");
  if (anchor.revision === document.revision) {
    const exact = document.blocks.find(row => row.locatorId === anchor.blockId && row.fingerprint === anchor.fingerprint);
    return exact ? result("exact", exact.id) : result("missing");
  }
  const candidates = document.blocks.filter(row => row.fingerprint === anchor.fingerprint);
  if (anchor.occurrences > 1 || candidates.length > 1) return result("ambiguous");
  return candidates.length === 1 ? result("relocated", candidates[0].id) : result("missing");
}

export function sourceAnchorHref(value) {
  const anchor = normalizeSourceAnchor(value);
  if (!anchor) return null;
  const query = new URLSearchParams({
    id: anchor.materialId, block: anchor.blockId, revision: anchor.revision,
    blockKey: anchor.fingerprint, copies: String(anchor.occurrences), offset: String(anchor.offset),
  });
  return `material-reader.html?${query}`;
}

export function sourceAnchorFromUrl(value) {
  try {
    const query = new URL(value, "https://reader.invalid/").searchParams;
    if (["id", "block", "revision", "blockKey", "copies", "offset"].some(key => query.getAll(key).length !== 1)) return null;
    if (!/^\d+$/.test(query.get("copies")) || !/^(?:0|1)(?:\.\d+)?$/.test(query.get("offset"))) return null;
    return normalizeSourceAnchor({
      schemaVersion: 1, materialId: query.get("id"), blockId: query.get("block"), revision: query.get("revision"),
      fingerprint: query.get("blockKey"), occurrences: Number(query.get("copies")), offset: Number(query.get("offset")),
    });
  } catch { return null; }
}
