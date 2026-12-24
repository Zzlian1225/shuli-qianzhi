import { createCutterController, createNotebookHandoff } from "./cutter-controller.mjs";
import { createCutterRenderer } from "./cutter-renderer.mjs";
import { createSourceSurface } from "./source-surface.mjs";
import { createEdgeAutoscroll } from "./edge-autoscroll.mjs";
import { createPersonalMaterialCatalog, currentClipOwner } from "../personal-materials/catalog.mjs";

function byId(id) {
  return document.getElementById(id);
}

async function contentHash(value) {
  const bytes = new TextEncoder().encode(String(value || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

let catalogPromise;
const clipOwner = currentClipOwner();
const getCatalog = () => {
  if (clipOwner !== currentClipOwner()) throw new Error('账号已切换，请重新打开资料后裁取。');
  return catalogPromise ||= createPersonalMaterialCatalog({ indexedDB, ownerId: clipOwner, monitor: window.ShuliCore?.performance || null });
};
const catalog = Object.freeze({
  saveClip: async (...args) => (await getCatalog()).saveClip(...args),
  list: async (...args) => (await getCatalog()).list(...args),
  get: async (...args) => (await getCatalog()).get(...args),
  update: async (...args) => (await getCatalog()).update(...args),
  remove: async (...args) => (await getCatalog()).remove(...args),
  restore: async (...args) => (await getCatalog()).restore(...args),
});

async function saveLocalClip(payload) {
  const source = window.__readerMaterialRecord || {};
  const href = source.id === payload.sourceDocumentId
    ? await window.__readerPositionRuntime?.sourceHref(payload.sourceBlockIds?.[0]) : null;
  if (href) payload = { ...payload, sourceUrl: href };
  const record = await catalog.saveClip(payload, {
    title: source.title || "阅读摘取",
    subjectId: source.course || "unassigned",
    chapter: source.chapter || "",
    tags: source.tags || [],
  });
  window.dispatchEvent(new CustomEvent("shuli:personal-asset-saved", { detail: { ...record, snapshotBlob: undefined, thumbnailBlob: undefined } }));
  return record;
}

function materialRecord(surface) {
  const source = window.__readerMaterialRecord || {};
  const searchParams = new URLSearchParams(location.search);
  return {
    sourceDocumentId: String(source.id || searchParams.get("id") || "reader-source"),
    sourceKind: String(source.sourceKind || surface.kind || "html-note"),
    sourcePage: Math.max(1, Number(searchParams.get("page")) || 1),
    sourceSize: surface.getSourceSize(),
    renderScale: Math.max(2, globalThis.devicePixelRatio || 1),
    contentHash: source.contentHash || null,
    sourceUrl: `${location.pathname}${location.search}`,
    sourceTitle: String(source.title || document.title || "阅读资料"),
  };
}

export function mountReaderCutter() {
  const performanceMonitor = window.ShuliCore?.performance || null;
  const viewport = byId("readerViewport");
  const stage = byId("readerSourceStage");
  const content = byId("readerContent");
  const overlay = byId("readerCutOverlay");
  const actions = byId("readerCutActions");
  const cutterButton = byId("readerCutter");
  const modeButtons = [...document.querySelectorAll("[data-cut-mode]")];
  const notebookLink = byId("readerClipNotebook");
  const libraryLink = byId("readerClipLibrary");
  const zoomOutput = byId("readerZoom");
  if (!viewport || !stage || !content || !overlay || !actions || !cutterButton) return null;

  const fitMenu = byId("readerFitMenu");
  const compactToolbar = matchMedia("(max-width: 1200px)");
  const syncFitMenu = () => {
    if (!fitMenu) return;
    if (compactToolbar.matches) fitMenu.removeAttribute("open");
    else fitMenu.setAttribute("open", "");
  };
  syncFitMenu();
  compactToolbar.addEventListener?.("change", syncFitMenu);

  let zoomReady = false;
  const surface = createSourceSurface({
    viewport,
    stage,
    content,
    kind: stage.dataset.sourceKind || "html-note",
    onZoom(zoom) {
      if (zoomOutput) zoomOutput.value = `${Math.round(zoom * 100)}%`;
      if (zoomReady) window.__readerLayoutStore?.dispatch({ type: "zoom.set", value: zoom });
    },
  });
  surface.setZoom(window.__readerLayoutStore?.snapshot()?.zoom || 1);
  zoomReady = true;
  const renderer = createCutterRenderer({
    overlay,
    actions,
    stage,
    sourceSurface: surface,
    statusOutput: byId("readerCutStatus"),
  });
  let controller;
  let lastCutPointer = null;
  let cutterMode = "freehand";
  controller = createCutterController({
    capture: (payload) => surface.captureClosedRegion(payload),
    save: saveLocalClip,
    onState(state) {
      renderer.render(state);
      cutterButton.setAttribute("aria-pressed", String(!["idle", "saved"].includes(state.status)));
      cutterButton.classList.toggle("is-active", !["idle", "saved"].includes(state.status));
      if (state.status === "saved") {
        const handoff = createNotebookHandoff(state.result);
        if (notebookLink) {
          notebookLink.href = handoff.href;
          notebookLink.removeAttribute("aria-disabled");
        }
        if (libraryLink) libraryLink.href = `./workspace.html?panel=materials&highlight=${encodeURIComponent(handoff.clipId)}`;
        cutterButton.focus({ preventScroll: true });
      }
    },
  });
  const edgeAutoscroll = createEdgeAutoscroll({
    viewport,
    onScroll() {
      if (!lastCutPointer || controller.getState().status !== "drawing") return;
      const span = performanceMonitor?.start?.("cutterAutoscroll", { mode: cutterMode });
      try { controller.pointerMove(lastCutPointer, surface.getTransform()); } finally { span?.end?.(); }
    },
  });

  async function arm() {
    await window.__readerMathReady;
    const source = materialRecord(surface);
    const readingDocument = await window.__readerPositionRuntime?.ready;
    if (readingDocument?.materialId === source.sourceDocumentId) source.contentHash = readingDocument.revision;
    source.contentHash ||= await contentHash(`${source.sourceDocumentId}:${content.textContent}`);
    controller.arm(source, { mode: cutterMode });
  }

  modeButtons.forEach((button) => button.addEventListener("click", () => {
    if (!["freehand", "rectangle"].includes(button.dataset.cutMode)) return;
    if (["drawing", "committing"].includes(controller.getState().status)) return;
    cutterMode = button.dataset.cutMode;
    modeButtons.forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
    const state = controller.getState();
    if (state.source && !["idle", "saved"].includes(state.status)) controller.arm(state.source, { mode: cutterMode });
  }));

  cutterButton.addEventListener("click", () => {
    const status = controller.getState().status;
    if (["idle", "saved"].includes(status)) void arm();
    else {
      edgeAutoscroll.stop();
      lastCutPointer = null;
      controller.cancel();
    }
  });
  overlay.addEventListener("pointerdown", (event) => {
    if (!controller.pointerDown(event, surface.getTransform())) return;
    lastCutPointer = event;
    edgeAutoscroll.update({ x: event.clientX, y: event.clientY });
  });
  overlay.addEventListener("pointermove", (event) => {
    const span = performanceMonitor?.start?.("cutterFeedback", { pointerType: event.pointerType, mode: cutterMode });
    let handled;
    try { handled = controller.pointerMove(event, surface.getTransform()); } finally { span?.end?.(); }
    if (!handled) return;
    lastCutPointer = event;
    edgeAutoscroll.update({ x: event.clientX, y: event.clientY });
  });
  overlay.addEventListener("pointerup", (event) => {
    edgeAutoscroll.stop();
    lastCutPointer = null;
    controller.pointerUp(event, surface.getTransform());
    if (controller.getState().status === "closed") controller.preview();
  });
  overlay.addEventListener("pointercancel", (event) => {
    edgeAutoscroll.stop();
    lastCutPointer = null;
    controller.pointerCancel(event);
  });
  actions.querySelector("[data-cut-action='confirm']")?.addEventListener("click", async () => {
    const span = performanceMonitor?.start?.("cutterSave", { mode: cutterMode });
    try { await controller.confirm(); } catch { /* Controller restores preview state and exposes the error. */ } finally { span?.end?.(); }
  });
  actions.querySelector("[data-cut-action='cancel']")?.addEventListener("click", () => controller.cancel());
  actions.querySelector("[data-cut-action='redraw']")?.addEventListener("click", () => controller.redraw());
  actions.querySelector("[data-cut-action='continue']")?.addEventListener("click", () => void arm());
  addEventListener("keydown", (event) => {
    const handled = controller.keyDown(event);
    if (handled) event.preventDefault();
  });

  const zoomSteps = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4];
  byId("readerZoomOut")?.addEventListener("click", () => surface.setZoom([...zoomSteps].reverse().find((value) => value < surface.zoom - 0.001) || 0.25));
  byId("readerZoomIn")?.addEventListener("click", () => surface.setZoom(zoomSteps.find((value) => value > surface.zoom + 0.001) || 4));
  byId("readerFitPage")?.addEventListener("click", () => surface.fitPage());
  byId("readerFitWidth")?.addEventListener("click", () => surface.fitWidth());
  byId("readerActualSize")?.addEventListener("click", () => surface.setZoom(1));
  viewport.addEventListener("wheel", (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    surface.setZoom(surface.zoom * Math.exp(-event.deltaY * 0.002), { anchor: { x: event.clientX, y: event.clientY } });
  }, { passive: false });

  const searchParams = new URLSearchParams(location.search);
  let autoArmPending = searchParams.get("tool") === "cutter";
  const refresh = () => surface.refresh();
  const materialRendered = () => {
    refresh();
    surface.invalidateCapture();
    if (!autoArmPending) return;
    autoArmPending = false;
    void arm();
  };
  addEventListener("shuli:reader-material-rendered", materialRendered);
  new ResizeObserver(refresh).observe(content);
  surface.refresh();
  if (autoArmPending && window.__readerMaterialRecord?.id) queueMicrotask(materialRendered);
  const runtime = Object.freeze({ surface, controller, renderer, edgeAutoscroll, arm, catalog });
  globalThis.__readerCutterRuntime = runtime;
  return runtime;
}

if (typeof document !== "undefined") mountReaderCutter();
