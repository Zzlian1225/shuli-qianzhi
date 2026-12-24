function positive(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new TypeError(`${label} must be positive`);
  return number;
}

function resolveCanvas(canvas, label) {
  if (!canvas || typeof canvas.getContext !== "function") throw new TypeError(`${label} canvas is required`);
  const context = canvas.getContext("2d");
  if (!context) throw new TypeError(`${label} 2d context is required`);
  return { canvas, context };
}

export function createPageRenderer({ dpr = 1, drawOutline, monitor = null, now = () => performance.now() } = {}) {
  const pixelRatio = positive(dpr, "dpr");
  if (typeof drawOutline !== "function") throw new TypeError("drawOutline is required");
  let attached = null;
  const counters = { attaches: 0, backingStoreResizes: 0, fullPaints: 0, previewPaints: 0, incrementalCommits: 0 };

  function sizeLayer(layer, page) {
    const pixelWidth = Math.ceil(page.size.width * pixelRatio);
    const pixelHeight = Math.ceil(page.size.height * pixelRatio);
    if (layer.canvas.width !== pixelWidth) {
      layer.canvas.width = pixelWidth;
      counters.backingStoreResizes += 1;
    }
    if (layer.canvas.height !== pixelHeight) {
      layer.canvas.height = pixelHeight;
      counters.backingStoreResizes += 1;
    }
    layer.context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  function clear(layer) {
    if (!attached) return;
    layer.context.clearRect(0, 0, attached.page.size.width, attached.page.size.height);
  }

  function measure(name, callback) {
    const startedAt = now();
    const result = callback();
    monitor?.record?.(name, Math.max(0, now() - startedAt));
    return result;
  }

  return Object.freeze({
    attach({ sourceCanvas, previewCanvas, page } = {}) {
      const id = String(page?.id || "").trim();
      if (!id) throw new TypeError("page.id is required");
      positive(page?.size?.width, "page width");
      positive(page?.size?.height, "page height");
      const source = resolveCanvas(sourceCanvas, "source");
      const preview = resolveCanvas(previewCanvas, "preview");
      attached = { page, source, preview };
      sizeLayer(source, page);
      sizeLayer(preview, page);
      counters.attaches += 1;
      return this;
    },
    paintPage(strokes = []) {
      if (!attached) throw new Error("renderer is not attached");
      clear(attached.source);
      (Array.isArray(strokes) ? strokes : []).forEach((stroke) => {
        drawOutline(attached.source.context, stroke.content?.outline, stroke.style);
      });
      counters.fullPaints += 1;
    },
    paintPreview(preview) {
      if (!attached) throw new Error("renderer is not attached");
      return measure("inkPreview", () => {
        clear(attached.preview);
        if (preview) drawOutline(attached.preview.context, preview.outline, preview.settings);
        counters.previewPaints += 1;
      });
    },
    commitStroke(stroke) {
      if (!attached) throw new Error("renderer is not attached");
      drawOutline(attached.source.context, stroke?.content?.outline, stroke?.style);
      counters.incrementalCommits += 1;
    },
    clearPreview() {
      if (!attached) return;
      clear(attached.preview);
    },
    snapshot() {
      return Object.freeze({ ...counters, pageId: attached?.page?.id || null });
    },
  });
}
