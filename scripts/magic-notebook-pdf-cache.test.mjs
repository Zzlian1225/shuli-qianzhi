import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/pdf/render-cache.mjs").catch(() => ({}));
const { createPdfRenderCache, pdfRenderKey } = module;

test("render cache reuses bucketed pages and closes least-recently-used bitmaps", async () => {
  assert.equal(typeof createPdfRenderCache, "function", "PDF render cache must be implemented");
  const rendered = [];
  const closed = [];
  const cache = createPdfRenderCache({
    maxBytes: 1000,
    renderPage: async (request) => {
      rendered.push(request);
      return { image: { close: () => closed.push(request.pageIndex) }, byteLength: 600 };
    },
  });
  const first = { assetId: "pdf-1", pageIndex: 0, width: 200, dpr: 1 };
  assert.equal(pdfRenderKey(first), "pdf-1:0:256:1");
  assert.equal((await cache.get(first)).image, (await cache.get({ ...first, width: 240 })).image);
  await cache.get({ ...first, pageIndex: 1 });
  assert.equal(rendered.length, 2);
  assert.deepEqual(closed, [0]);
  cache.clear();
  assert.deepEqual(closed, [0, 1]);
});

test("aborted and failed renders are never installed as reusable cache entries", async () => {
  let attempts = 0;
  let closeCount = 0;
  const cache = createPdfRenderCache({
    maxBytes: 4096,
    renderPage: async () => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error("decode"), { code: "pdf_decode_failed" });
      return { image: { close: () => { closeCount += 1; } }, byteLength: 128 };
    },
  });
  const request = { assetId: "pdf-2", pageIndex: 0, width: 128, dpr: 1 };
  await assert.rejects(() => cache.get(request), /decode/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => cache.get(request, { signal: controller.signal }), /abort/i);
  assert.equal(closeCount, 0);
  assert.equal(cache.snapshot().entries, 0);
});
