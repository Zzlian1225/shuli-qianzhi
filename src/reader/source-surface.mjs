import html2canvas from "html2canvas";
import { denormalizePath, pathBounds } from "./cutter-geometry.mjs";
import { intersectSemanticBlocks } from "./document-model.mjs";
import { inlineCaptureSafeNodeStyle } from "./capture-color.mjs";
import { prepareCaptureRegion, regionContains, visibleCaptureRegion } from "./capture-region.mjs";

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

export function clampReaderZoom(value) {
  return Math.max(0.25, Math.min(4, finite(value, "reader zoom")));
}

function sourceSizeFor(surface) {
  if (surface.kind === "image") {
    const image = surface.content.querySelector("img");
    return { width: image?.naturalWidth || image?.width || surface.content.scrollWidth, height: image?.naturalHeight || image?.height || surface.content.scrollHeight };
  }
  if (surface.kind === "pdf") {
    const canvas = surface.content.querySelector("[data-reader-pdf-canvas], canvas");
    return { width: Number(canvas?.dataset?.pageWidth) || canvas?.width || surface.content.scrollWidth, height: Number(canvas?.dataset?.pageHeight) || canvas?.height || surface.content.scrollHeight };
  }
  return { width: Math.max(1, surface.content.scrollWidth), height: Math.max(1, surface.content.scrollHeight) };
}

function updateScale(surface, zoom) {
  const next = clampReaderZoom(zoom);
  const size = sourceSizeFor(surface);
  surface.zoom = next;
  surface.stage.style.setProperty("--reader-source-width", `${size.width}px`);
  surface.stage.style.setProperty("--reader-source-height", `${size.height}px`);
  surface.stage.style.setProperty("--reader-source-zoom", String(next));
  surface.stage.style.width = `${size.width}px`;
  surface.stage.style.minHeight = `${size.height}px`;
  surface.stage.style.transform = `scale(${next})`;
  surface.stage.style.marginBottom = `${Math.max(0, size.height * (next - 1))}px`;
  const viewportStyle = getComputedStyle(surface.viewport);
  const readingWidth = surface.viewport.clientWidth - parseFloat(viewportStyle.paddingLeft || 0) - parseFloat(viewportStyle.paddingRight || 0);
  // Include the blank area beside a narrow page, otherwise scrollLeft clamps
  // before the cursor/center can stay over the same source point when zooming.
  surface.stage.style.marginInlineEnd = `${next > 1 ? Math.max(0, Math.max(size.width, readingWidth) * next - size.width) : 0}px`;
  surface.viewport.dataset.zoom = String(next);
  surface.onZoom(next);
  return next;
}

export function setReaderZoom(surface, zoom, { anchor = null } = {}) {
  if (!surface?.stage) throw new TypeError("reader surface is required");
  const viewportRect = surface.viewport.getBoundingClientRect();
  const before = surface.stage.getBoundingClientRect();
  const previousZoom = surface.zoom;
  const focus = anchor || { x: viewportRect.left + viewportRect.width / 2, y: viewportRect.top + viewportRect.height / 2 };
  const sourcePoint = { x: (focus.x - before.left) / previousZoom, y: (focus.y - before.top) / previousZoom };
  const next = updateScale(surface, zoom);
  const after = surface.stage.getBoundingClientRect();
  surface.viewport.scrollLeft += after.left + sourcePoint.x * next - focus.x;
  surface.viewport.scrollTop += after.top + sourcePoint.y * next - focus.y;
  return next;
}

export function fitReaderPage(surface, padding = 32) {
  const size = sourceSizeFor(surface);
  const width = Math.max(1, surface.viewport.clientWidth - padding * 2);
  const height = Math.max(1, surface.viewport.clientHeight - padding * 2);
  return setReaderZoom(surface, Math.min(width / size.width, height / size.height));
}

export function fitReaderWidth(surface, padding = 32) {
  const size = sourceSizeFor(surface);
  return setReaderZoom(surface, Math.max(1, surface.viewport.clientWidth - padding * 2) / size.width);
}

function assertSameOriginImages(content) {
  [...content.querySelectorAll("img")].forEach((image) => {
    const url = new URL(image.currentSrc || image.src, location.href);
    if (url.origin !== location.origin && image.crossOrigin !== "anonymous") {
      const error = new Error("跨域图片未授权，无法安全摘取；请使用同源资料或允许 CORS 的图片");
      error.code = "cross-origin-image";
      throw error;
    }
  });
}

function captureCacheKey(surface, scale) {
  const size = sourceSizeFor(surface);
  if (surface.captureObserver?.takeRecords().length) surface.captureRevision += 1;
  const rect = surface.content.getBoundingClientRect();
  const style = getComputedStyle(surface.content);
  return `${size.width}x${size.height}:${rect.width / surface.zoom}:${rect.height / surface.zoom}:${surface.captureRevision}:${style.font}:${style.lineHeight}:${style.color}:${style.backgroundColor}:${scale}`;
}

async function renderHtmlBitmap(surface, scale, bounds = null) {
  assertSameOriginImages(surface.content);
  await globalThis.__readerMathReady;
  await surface.content.ownerDocument?.fonts?.ready;
  if (globalThis.MathJax?.startup?.promise) await globalThis.MathJax.startup.promise.catch(() => {});
  const captureScale = Math.max(1, Number(scale) || devicePixelRatio || 1);
  const selection = prepareCaptureRegion(surface.content, bounds, surface.zoom);
    const canvas = await html2canvas(surface.content, {
      scale: captureScale,
      ...(bounds ? {
        x: Math.max(0, bounds.x),
        y: Math.max(0, bounds.y),
        width: Math.max(1, bounds.width),
        height: Math.max(1, bounds.height),
      } : {}),
      backgroundColor: null,
      logging: false,
      useCORS: true,
      ignoreElements: selection.ignoreElement,
      onclone: (clonedDocument, clonedRoot) => {
        selection.visitClones(clonedRoot, inlineCaptureSafeNodeStyle);
        const compatibility = clonedDocument.createElement("style");
        compatibility.textContent = `* { animation: none !important; transition: none !important; caret-color: transparent !important; }`;
        clonedDocument.head.append(compatibility);
      },
    });
    return {
      canvas,
      scaleX: captureScale,
      scaleY: captureScale,
      originX: bounds?.x || 0,
      originY: bounds?.y || 0,
      bounds,
    };
}

async function warmHtmlCapture(surface, { scale = Math.max(1.5, devicePixelRatio || 1), force = false } = {}) {
  if (surface.kind !== "html-note") return null;
  await globalThis.__readerMathReady;
  await surface.content.ownerDocument?.fonts?.ready;
  const bounds = visibleCaptureRegion(surface, sourceSizeFor(surface));
  const key = captureCacheKey(surface, scale);
  if (!force && surface.captureCache?.key === key && regionContains(surface.captureCache.bounds, bounds)) {
    if (surface.captureCache.result) return surface.captureCache.result;
    if (surface.captureCache.promise) return surface.captureCache.promise;
  }
  const token = (surface.captureToken || 0) + 1;
  surface.captureToken = token;
  const promise = renderHtmlBitmap(surface, scale, bounds).then((result) => {
    if (surface.captureToken === token && captureCacheKey(surface, scale) === key) surface.captureCache = { key, bounds, scale, result, promise: null };
    return result;
  }).catch((error) => {
    if (surface.captureToken === token) surface.captureCache = null;
    throw error;
  });
  surface.captureCache = { key, bounds, scale, result: null, promise };
  return promise;
}

async function renderSource(surface, scale, bounds) {
  if (surface.kind === "pdf") {
    const source = surface.content.querySelector("[data-reader-pdf-canvas], canvas");
    if (!source) throw new Error("PDF 页面尚未渲染");
    return { canvas: source, scaleX: source.width / sourceSizeFor(surface).width, scaleY: source.height / sourceSizeFor(surface).height, originX: 0, originY: 0 };
  }
  if (surface.kind === "image") {
    const image = surface.content.querySelector("img");
    if (!image) throw new Error("图片资料尚未渲染");
    assertSameOriginImages(surface.content);
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return { canvas, scaleX: 1, scaleY: 1, originX: 0, originY: 0 };
  }
  assertSameOriginImages(surface.content);
  const cached = surface.captureCache;
  if (cached && cached.key === captureCacheKey(surface, cached.scale) && regionContains(cached.bounds, bounds)) {
    const rendered = cached.result || await cached.promise;
    if (cached.key === captureCacheKey(surface, cached.scale)) return rendered;
  }
  return renderHtmlBitmap(surface, Math.max(1.5, Number(scale) || devicePixelRatio || 1), bounds);
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("无法编码裁剪图像")), type, quality));
}

async function sha256(blob) {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sourceBlockIdsFor(surface, bounds) {
  if (surface.kind !== "html-note") return [];
  const contentRect = surface.content.getBoundingClientRect();
  const zoom = Math.max(0.001, Number(surface.zoom) || 1);
  const blocks = [...surface.content.querySelectorAll("[data-source-block-id]")].map((element) => {
    const rect = element.getBoundingClientRect();
    return {
      id: element.dataset.sourceBlockId,
      bounds: {
        x: (rect.left - contentRect.left) / zoom,
        y: (rect.top - contentRect.top) / zoom,
        width: rect.width / zoom,
        height: rect.height / zoom,
      },
    };
  });
  return intersectSemanticBlocks(blocks, bounds);
}

export async function captureClosedRegion(surface, { normalizedPath, renderScale = 2 } = {}) {
  if (!Array.isArray(normalizedPath) || normalizedPath.length < 4) throw new TypeError("closed normalized path is required");
  const sourceSize = sourceSizeFor(surface);
  const path = denormalizePath(normalizedPath, sourceSize);
  const bounds = pathBounds(path);
  const rendered = await renderSource(surface, renderScale, bounds);
  const outputScale = Math.max(1, Number(renderScale) || 2);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(bounds.width * outputScale));
  canvas.height = Math.max(1, Math.ceil(bounds.height * outputScale));
  const context = canvas.getContext("2d");
  context.scale(outputScale, outputScale);
  context.beginPath();
  path.forEach(([x, y], index) => {
    const localX = x - bounds.x;
    const localY = y - bounds.y;
    if (index === 0) context.moveTo(localX, localY);
    else context.lineTo(localX, localY);
  });
  context.closePath();
  context.clip();
  context.drawImage(
    rendered.canvas,
    (bounds.x - rendered.originX) * rendered.scaleX,
    (bounds.y - rendered.originY) * rendered.scaleY,
    bounds.width * rendered.scaleX,
    bounds.height * rendered.scaleY,
    0,
    0,
    bounds.width,
    bounds.height,
  );
  const snapshotBlob = await canvasBlob(canvas, "image/png");
  const thumbnail = document.createElement("canvas");
  const thumbnailScale = Math.min(1, 360 / Math.max(canvas.width, canvas.height));
  thumbnail.width = Math.max(1, Math.round(canvas.width * thumbnailScale));
  thumbnail.height = Math.max(1, Math.round(canvas.height * thumbnailScale));
  thumbnail.getContext("2d").drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
  const thumbnailBlob = await canvasBlob(thumbnail, "image/webp", 0.84).catch(() => canvasBlob(thumbnail, "image/jpeg", 0.86));
  return Object.freeze({
    snapshotBlob,
    thumbnailBlob,
    snapshotHash: await sha256(snapshotBlob),
    sourceBounds: bounds,
    sourceBlockIds: Object.freeze(sourceBlockIdsFor(surface, bounds)),
    pixelSize: { width: canvas.width, height: canvas.height },
  });
}

export function createSourceSurface({
  viewport,
  stage,
  content,
  kind = "html-note",
  onZoom = () => {},
} = {}) {
  if (!viewport || !stage || !content) throw new TypeError("viewport, stage, and content are required");
  const surface = { viewport, stage, content, kind, zoom: 1, onZoom, captureRevision: 0 };
  if (kind === "html-note") {
    surface.captureObserver = new MutationObserver(() => { surface.captureRevision += 1; });
    surface.captureObserver.observe(content, { subtree: true, childList: true, characterData: true, attributes: true });
    surface.captureObserver.observe(content.ownerDocument.documentElement, { attributes: true });
    surface.captureObserver.observe(content.ownerDocument.body, { attributes: true });
  }
  stage.dataset.sourceKind = kind;
  return Object.freeze({
    get kind() { return surface.kind; },
    get zoom() { return surface.zoom; },
    getSourceSize: () => Object.freeze(sourceSizeFor(surface)),
    getTransform() {
      const rect = content.getBoundingClientRect();
      return { rect, source: sourceSizeFor(surface) };
    },
    setZoom: (zoom, options) => setReaderZoom(surface, zoom, options),
    fitPage: () => fitReaderPage(surface),
    fitWidth: () => fitReaderWidth(surface),
    captureClosedRegion: (options) => captureClosedRegion(surface, options),
    warmCapture: (options) => warmHtmlCapture(surface, options),
    invalidateCapture() { surface.captureToken = (surface.captureToken || 0) + 1; surface.captureCache = null; },
    refresh() { return updateScale(surface, surface.zoom); },
    _surface: surface,
  });
}
