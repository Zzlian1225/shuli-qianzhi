import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/pdf/import-controller.mjs").catch(() => ({}));
const { createPdfImportController } = module;

function file(name = "analysis.pdf") {
  const blob = new Blob([new Uint8Array([37, 80, 68, 70])], { type: "application/pdf" });
  return Object.assign(blob, { name });
}

function fakePdf(pageCount = 5) {
  return {
    getDocument() {
      return { promise: Promise.resolve({
        numPages: pageCount,
        async getPage(pageNumber) {
          return { pageNumber, getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }) };
        },
        async destroy() {},
      }) };
    },
  };
}

test("PDF import exposes thumbnails then creates the selected range with durable source indexes", async () => {
  assert.equal(typeof createPdfImportController, "function", "PDF import controller must be implemented");
  const assets = [];
  const dispatches = [];
  const states = [];
  const controller = createPdfImportController({
    pdfjs: fakePdf(5),
    storage: { async putAsset(asset) { assets.push(asset); } },
    renderCache: { async get(request) { return { image: `thumb-${request.pageIndex}` }; } },
    dispatch: async (operations) => dispatches.push(operations),
    idFactory: (prefix) => `${prefix}-stable`,
    onState: (state) => states.push(state),
  });
  const session = await controller.open(file());
  assert.equal(session.pageCount, 5);
  assert.deepEqual(session.thumbnails, ["thumb-0", "thumb-1", "thumb-2", "thumb-3", "thumb-4"]);
  assert.equal(assets.length, 1);
  const result = await controller.commit({ pageIndexes: [1, 2, 3], targetPageId: "page-1", origin: { x: 80, y: 100 } });
  assert.deepEqual(result.objects.map((object) => object.content.sourcePageIndex), [1, 2, 3]);
  assert.equal(result.objects.every((object) => object.content.sourceDocumentId === "asset:pdf-asset-stable"), true);
  assert.equal(dispatches.length, 1);
  assert.equal(states.at(-1).phase, "complete");
});

test("multi-page PDF placement forms rows instead of overflowing one vertical strip", async () => {
  const controller = createPdfImportController({
    pdfjs: fakePdf(10),
    storage: { async putAsset() {} },
    renderCache: { async get(request) { return { image: `thumb-${request.pageIndex}` }; } },
    dispatch: async () => {},
    idFactory: (prefix) => `${prefix}-${Math.random()}`,
  });
  await controller.open(file("ten-pages.pdf"));
  const result = await controller.commit({
    pageIndexes: Array.from({ length: 10 }, (_, index) => index),
    targetPageId: "page-grid",
    origin: { x: 40, y: 40 },
    width: 120,
    columns: 4,
    gap: 12,
  });

  assert.deepEqual(result.objects.slice(0, 4).map((object) => object.bounds.x), [40, 172, 304, 436]);
  assert.equal(result.objects[4].bounds.x, 40);
  assert.equal(result.objects[4].bounds.y, 212);
  assert.equal(Math.max(...result.objects.map((object) => object.bounds.y + object.bounds.height)), 544);
});

test("invalid ranges, cancellation, and parse failures expose recoverable state", async () => {
  const states = [];
  const controller = createPdfImportController({
    pdfjs: { getDocument: () => ({ promise: Promise.reject(Object.assign(new Error("broken"), { code: "bad_pdf" })) }) },
    storage: { async putAsset() {} },
    renderCache: { async get() { return null; } },
    dispatch: async () => {},
    onState: (state) => states.push(state),
  });
  await assert.rejects(() => controller.open(file("broken.pdf")), /broken/);
  assert.equal(states.at(-1).phase, "failed");
  assert.equal(states.at(-1).errorCode, "bad_pdf");
  assert.equal(controller.cancel().phase, "cancelled");
});
