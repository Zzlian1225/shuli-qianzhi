function positive(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new RangeError(`${label} must be positive`);
  return number;
}

function abortError() {
  return new DOMException("PDF render aborted", "AbortError");
}

export function pdfRenderKey({ assetId, pageIndex, width, dpr = 1 } = {}) {
  const id = String(assetId || "").trim();
  const page = Number(pageIndex);
  if (!id || !Number.isInteger(page) || page < 0) throw new TypeError("PDF render identity is invalid");
  const bucket = Math.max(64, Math.ceil(positive(width, "width") / 128) * 128);
  const density = Math.min(2, Math.max(0.5, positive(dpr, "dpr")));
  return `${id}:${page}:${bucket}:${density}`;
}

export function createPdfRenderCache({ maxBytes = 64 * 1024 * 1024, renderPage } = {}) {
  const maximum = positive(maxBytes, "maxBytes");
  if (typeof renderPage !== "function") throw new TypeError("renderPage is required");
  const entries = new Map();
  const pending = new Map();
  let totalBytes = 0;

  function close(entry) {
    entry?.image?.close?.();
  }

  function evict() {
    while (totalBytes > maximum && entries.size) {
      const [key, entry] = entries.entries().next().value;
      entries.delete(key);
      totalBytes -= entry.byteLength;
      close(entry);
    }
  }

  async function get(request, { signal } = {}) {
    if (signal?.aborted) throw abortError();
    const key = pdfRenderKey(request);
    const cached = entries.get(key);
    if (cached) {
      entries.delete(key);
      entries.set(key, cached);
      return cached;
    }
    if (pending.has(key)) return pending.get(key);
    const rendering = Promise.resolve().then(() => renderPage({ ...request, key }, { signal })).then((result) => {
      const entry = result?.image ? result : { image: result };
      if (!entry.image) throw new TypeError("PDF renderer did not return an image");
      if (signal?.aborted) { close(entry); throw abortError(); }
      const byteLength = Math.max(1, Number(entry.byteLength) || Number(request.width) * Number(request.width) * Number(request.dpr || 1) ** 2 * 4);
      const stored = Object.freeze({ ...entry, byteLength, key });
      entries.set(key, stored);
      totalBytes += byteLength;
      evict();
      return stored;
    }).finally(() => pending.delete(key));
    pending.set(key, rendering);
    return rendering;
  }

  function clear() {
    for (const entry of entries.values()) close(entry);
    entries.clear();
    totalBytes = 0;
  }

  return Object.freeze({ get, clear, snapshot: () => Object.freeze({ entries: entries.size, pending: pending.size, totalBytes, maxBytes: maximum }) });
}
