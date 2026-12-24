import Konva from "konva";
import { createNotebook, createNotebookHistory, createPage } from "./model.mjs";
import { createPageTransform } from "./page-transform.mjs";
import { createTileCanvas } from "./tile-canvas.mjs";
import { createInkEngine, samplePointerEvent } from "./ink-engine.mjs";
import { createImageObject, createMaterialObject, createShapeObject, createTextObject } from "./tools.mjs";
import { createLivingInkController } from "./living-ink.mjs";
import { layoutAnswer, validateAnswerContract } from "./answer-contract.mjs";
import { createMagicNotebookApi } from "./api.mjs";
import { createMagicNotebookStorage, purgeLegacyJournalBrowserData } from "./storage.mjs";
import { createNotebookPersistence } from "./persistence.mjs";
import { createNotebookSyncScheduler } from "./sync-scheduler.mjs";
import { createSpatialIndex } from "./spatial-index.mjs";
import { createEraserController } from "./eraser-controller.mjs";
import { createViewportController } from "./viewport-controller.mjs";
import { createPlacementResult, fitObjectSize, keyboardPlacement, mapDropToPage, parseDropPayload, SHULI_MATERIAL_MIME } from "./drop-controller.mjs";
import { alignSelection, deleteSelection, distributeSelection, duplicateSelection, groupSelection, reorderSelection, setSelectionLocked, transformSelection, ungroupSelection } from "./selection.mjs";
import { hasCapability } from "../core/capabilities.mjs";
import { createPersonalMaterialCatalog } from "../personal-materials/catalog.mjs";
import { createInputArbiter } from "./input-arbiter.mjs";
import { createSelectionController } from "./tools/selection-controller.mjs";
import { createShapeController } from "./tools/shape-controller.mjs";
import { createPdfImportController } from "./pdf/import-controller.mjs";
import { createPdfRenderCache } from "./pdf/render-cache.mjs";
import { CANVAS_ENGINE_VERSION } from "./canvas/contracts.mjs";
import { createNotebookNodeAdapter } from "./canvas/node-adapter.mjs";
import { createNotebookCanvasEngine } from "./canvas/engine.mjs";
import { migrateNotebookToCanvasV1, validateMigratedNotebook } from "./canvas/legacy-migration.mjs";

const fontStylesheet = document.createElement("link");
fontStylesheet.rel = "stylesheet";
fontStylesheet.href = "/assets/fonts/lxgwwenkaigbscreenr.css";
document.head.append(fontStylesheet);

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const uid = (prefix) => `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
const query = new URLSearchParams(location.search);
const prefersReducedMotion = document.documentElement.dataset.motion === "reduced";
const magicAiEnabled = hasCapability(window.ShuliCore?.capabilities, "magicNotebookAi");
const performanceMonitor = window.ShuliCore?.performance || null;

const elements = {
  title: $("#magicNotebookTitle"), save: $("#magicSaveState"), thumbnails: $("#magicPageThumbnails"), pageCount: $("#magicPageCount"),
  addPage: $("#magicAddPage"), mount: $("#magicPageMount"), stage: $("#magicPageStage"), toolbar: $("#magicToolbar"),
  width: $("#magicInkWidth"), widthValue: $("#magicInkWidthValue"), color: $("#magicInkColor"), opacity: $("#magicObjectOpacity"),
  opacityValue: $("#magicOpacityValue"), eraserOptions: $("#magicEraserOptions"), eraserMode: $("#magicEraserMode"),
  zoom: $("#magicZoom"), zoomValue: $("#magicZoomValue"), inspectorEmpty: $(".magic-inspector-empty"), toast: $("#magicToast"),
  textPanel: $("#magicTextPanel"), shapePanel: $("#magicShapePanel"), annotationPanel: $("#magicAnnotationPanel"), materialPanel: $("#magicMaterialDrawer"), aiPanel: $("#magicAiPanel"),
  selectionPanel: $("#magicSelectionPanel"), selectionMeta: $("#magicSelectionMeta"), materialList: $("#magicMaterialList"),
  materialSearch: $("#magicMaterialSearch"), materialFavorites: $("#magicMaterialFavorites"),
  askAi: $("#magicAskAi"), aiStatus: $("#magicAiStatus"), draftActions: $("#magicDraftActions"),
  pageSheet: $("#magicPageSheet"), pageSheetToggle: $("#magicPageSheetToggle"), pageSize: $("#magicPageSize"), pageOrientation: $("#magicPageOrientation"), pageTemplate: $("#magicPageTemplate"),
  customPageSize: $("#magicCustomPageSize"), customPageWidth: $("#magicCustomPageWidth"), customPageHeight: $("#magicCustomPageHeight"),
  pdfDialog: $("#magicPdfDialog"), pdfStatus: $("#magicPdfStatus"), pdfThumbnails: $("#magicPdfThumbnails"), pdfFrom: $("#magicPdfFrom"), pdfTo: $("#magicPdfTo"), pdfProgress: $("#magicPdfProgress"), pdfCommit: $("#magicPdfCommit"), pdfRetry: $("#magicPdfRetry"),
};

let storage;
let materialCatalog;
let persistence;
let api;
let history;
let notebook;
let activePageId;
let activeTool = "pen";
let viewportController;
let inkEngine;
let canvasEngine;
let transientStrokeActive = false;
let strokeIndex;
let eraserController;
let inputArbiter;
let selectionController;
let shapeController;
let pdfImportController;
let pdfRenderCache;
let pendingPdfFile = null;
let pendingPdfPlacement = null;
let selectedPdfPages = new Set();
let activePointer = null;
let activePointerType = null;
const inputDecisions = new WeakMap();
let pinchGesture = null;
let livingInk;
let livingSnapshot = null;
let toastTimer;
let selectedObjectId = null;
let selectedObjectIds = new Set();
const materialClips = new Map();
let pendingMaterialClip = null;
let requestedClipHandled = false;
let remoteReady = false;
let syncScheduler;
let pendingLocalWrites = 0;
let lastRenderedPageId = null;
let remoteSavePhase = "idle";

function toast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove("is-visible"), 2600);
}

function activePage() { return notebook.pages.find((page) => page.id === activePageId) || notebook.pages[0]; }
function currentSurface() { return $(`[data-magic-page-surface][data-page-id="${CSS.escape(activePageId || "")}"]`, elements.mount) || $("[data-magic-page-surface]", elements.mount); }
function currentInkCanvas() { return $(".magic-source-ink-layer", elements.mount); }
function currentPreviewCanvas() { return $(".magic-ink-preview-layer", elements.mount); }

function updateHistoryButtons() {
  $("[data-history='undo']").disabled = !history.canUndo();
  $("[data-history='redo']").disabled = !history.canRedo();
}

function hasSession() {
  try { return Boolean(JSON.parse(localStorage.getItem("mathStudySession") || "null")?.token); } catch { return false; }
}

async function ensureRemoteNotebook() {
  if (!hasSession()) return false;
  if (remoteReady) return true;
  try {
    await api.loadNotebook(notebook.id);
  } catch {
    await api.createNotebook({
      id: notebook.id,
      title: notebook.title,
      subjectId: notebook.subjectId,
      pages: notebook.pages.map((page) => ({ ...page, objects: [], revision: 0 })),
    });
  }
  remoteReady = true;
  return true;
}

async function flushPendingLegacyTransactions() {
  if (!(await ensureRemoteNotebook())) return false;
  const pending = await storage.listPendingLegacyTransactions(notebook.id);
  for (const record of pending) {
    await api.saveTransaction(notebook.id, record.transaction);
    await storage.markTransactionSynced(record.id);
  }
  return true;
}

function setSaveState(message, motionState = "idle") {
  elements.save.textContent = message;
  if (motionState === "loading") elements.save.dataset.motionEffect = "loading-flow";
  else if (motionState === "complete") elements.save.dataset.motionEffect = "complete-burst";
  else delete elements.save.dataset.motionEffect;
  elements.save.dataset.motionState = motionState;
}

function updatePersistenceState(state) {
  pendingLocalWrites = Number(state?.pendingLocal || 0);
  if (state?.phase === "writing") setSaveState("书写中 · 尚未落盘", "loading");
  else if (state?.phase === "saving") setSaveState(state.failed ? "本地保存失败" : "正在批量保存…", state.failed ? "idle" : "loading");
  else if (state?.phase === "local-saved") setSaveState(hasSession()
    ? (remoteSavePhase === "synced" ? "已同步" : "本地已保存 · 等待同步")
    : "本地安全保存", "complete");
}

function updateRemoteSyncState(state) {
  remoteSavePhase = state.phase;
  if (pendingLocalWrites > 0) return;
  if (state.phase === "syncing") setSaveState("正在同步…", "loading");
  else if (state.phase === "synced") setSaveState("已同步", "complete");
  else if (state.phase === "sync-failed") setSaveState("本地已保存 · 同步失败");
  else if (state.phase === "waiting-sync") setSaveState(state.offline ? "本地已保存 · 离线等待同步" : "本地已保存 · 等待同步");
}

function handleLocalBatchAcknowledged(batch) {
  if (!hasSession()) return;
  syncScheduler?.enqueue(batch);
}

function persist(transaction = null) {
  if (transaction) {
    try {
      if (hasSession()) remoteSavePhase = "dirty";
      persistence.enqueue(transaction);
      pendingLocalWrites = persistence.pendingCount();
    } catch (error) {
      setSaveState("本地保存失败");
      toast(error?.message || "笔记没有进入保存队列");
    }
    return Promise.resolve(notebook);
  }
  return persistence.flush("explicit").catch((error) => {
    setSaveState("本地保存失败");
    toast(error?.message || "笔记没有保存成功");
    throw error;
  });
}

function applyOperations(operations, { quiet = false, renderMode = "full" } = {}) {
  const readySpan = renderMode === "stroke" ? performanceMonitor?.start?.("nextStrokeReady", { pageId: activePageId }) : null;
  const transaction = { id: uid("tx"), operations };
  notebook = history.apply(transaction);
  activePageId = notebook.pages.some((page) => page.id === activePageId) ? activePageId : notebook.pages[0].id;
  if (renderMode === "stroke") {
    const stroke = operations.length === 1 && operations[0].type === "object.put" ? operations[0].object : null;
    if (!stroke || !["ink", "highlighter"].includes(stroke.type) || stroke.pageId !== activePageId) {
      throw new TypeError("stroke render mode requires one active-page ink object");
    }
    void canvasEngine.commitObject(stroke);
    strokeIndex.upsert(stroke);
    canvasEngine.cancelTransientStroke(activePageId);
    transientStrokeActive = false;
    updateHistoryButtons();
  } else render();
  readySpan?.end();
  void persist(transaction);
  if (!quiet) setSaveState("书写中 · 等待批量保存", "loading");
  return notebook;
}

function replacementOperations(before, after) {
  const operations = [];
  if (before.title !== after.title || before.subjectId !== after.subjectId) operations.push({ type: "notebook.patch", patch: { title: after.title, subjectId: after.subjectId } });
  const beforePages = new Map(before.pages.map((page) => [page.id, page]));
  const afterPages = new Map(after.pages.map((page) => [page.id, page]));
  before.pages.filter((page) => !afterPages.has(page.id)).forEach((page) => operations.push({ type: "page.remove", pageId: page.id }));
  after.pages.filter((page) => !beforePages.has(page.id)).forEach((page) => operations.push({ type: "page.add", page: { ...page, objects: [] } }));
  if (before.pages.map((page) => page.id).join("|") !== after.pages.map((page) => page.id).join("|")) operations.push({ type: "pages.reorder", pageIds: after.pages.map((page) => page.id) });
  for (const page of after.pages) {
    const previous = beforePages.get(page.id);
    if (previous && JSON.stringify({ sizeName: previous.sizeName, size: previous.size, orientation: previous.orientation, template: previous.template }) !== JSON.stringify({ sizeName: page.sizeName, size: page.size, orientation: page.orientation, template: page.template })) {
      operations.push({ type: "page.patch", pageId: page.id, patch: { size: page.sizeName === "custom" ? page.size : page.sizeName, orientation: page.orientation, template: page.template } });
    }
    const previousObjects = new Map((previous?.objects || []).map((object) => [object.id, object]));
    const nextObjects = new Map(page.objects.map((object) => [object.id, object]));
    (previous?.objects || []).filter((object) => !nextObjects.has(object.id)).forEach((object) => operations.push({ type: "object.delete", pageId: page.id, objectId: object.id }));
    page.objects.forEach((object) => {
      const old = previousObjects.get(object.id);
      if (!old || JSON.stringify(old) !== JSON.stringify(object)) operations.push({ type: "object.put", pageId: page.id, object });
    });
    if (previous && previous.objects.map((object) => object.id).join("|") !== page.objects.map((object) => object.id).join("|")) operations.push({ type: "objects.reorder", pageId: page.id, objectIds: page.objects.map((object) => object.id) });
  }
  return operations;
}

function persistHistoryChange(before) {
  const operations = replacementOperations(before, notebook);
  if (operations.length) void persist({ id: uid("tx"), operations });
  else void persist();
}

function undo() {
  const before = notebook;
  notebook = history.undo();
  if (notebook !== before) { activePageId = notebook.pages.some((page) => page.id === activePageId) ? activePageId : notebook.pages.at(-1).id; selectedObjectId = null; render(); persistHistoryChange(before); }
}
function redo() {
  const before = notebook;
  notebook = history.redo();
  if (notebook !== before) { activePageId = notebook.pages.some((page) => page.id === activePageId) ? activePageId : notebook.pages.at(-1).id; selectedObjectId = null; render(); persistHistoryChange(before); }
}

function drawOutline(context, outline, style = {}) {
  if (!outline?.length) return;
  context.save();
  context.globalAlpha = Number(style.opacity ?? 1);
  context.fillStyle = style.color || "#2b2430";
  context.beginPath();
  context.moveTo(outline[0].x, outline[0].y);
  outline.slice(1).forEach((point) => context.lineTo(point.x, point.y));
  context.closePath();
  context.fill();
  context.restore();
}

function drawInk() {
  void canvasEngine?.updatePage(activePage());
}

function drawPreview(preview) {
  const span = performanceMonitor?.start?.("inkPreview", { pageId: activePageId });
  try {
    if (!preview) {
      canvasEngine?.cancelTransientStroke(activePageId);
      transientStrokeActive = false;
      return;
    }
    const payload = { pageId: activePageId, points: preview.points, color: preview.settings?.color, width: preview.settings?.width };
    if (transientStrokeActive) canvasEngine?.appendTransientStroke(payload);
    else {
      canvasEngine?.beginTransientStroke(payload);
      transientStrokeActive = true;
    }
  } finally {
    span?.end();
  }
}

function objectStyle(node, object) {
  const box = object.bounds || { x: 0, y: 0, width: 120, height: 60 };
  const zoom = zoomLevel();
  node.style.left = `${box.x * zoom}px`;
  node.style.top = `${box.y * zoom}px`;
  node.style.width = `${box.width * zoom}px`;
  node.style.height = `${box.height * zoom}px`;
  node.style.opacity = String(object.style?.opacity ?? 1);
  node.style.transform = `rotate(${Number(object.transform?.rotation || 0)}deg)`;
  node.style.transformOrigin = "center";
  node.dataset.type = object.type;
  node.dataset.objectId = object.id;
}

function shapeSvg(object) {
  const kind = object.content?.kind;
  const stroke = object.style?.stroke || "#2b2430";
  const width = object.style?.strokeWidth || 2;
  if (kind === "circle" || kind === "ellipse") return `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><ellipse cx="50" cy="50" rx="48" ry="48" fill="none" stroke="${stroke}" stroke-width="${width}" vector-effect="non-scaling-stroke"/></svg>`;
  if (kind === "line") return `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><line x1="1" y1="1" x2="99" y2="99" stroke="${stroke}" stroke-width="${width}" vector-effect="non-scaling-stroke"/></svg>`;
  if (kind === "axis") return `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M3 50H97M50 97V3" fill="none" stroke="${stroke}" stroke-width="${width}" vector-effect="non-scaling-stroke"/></svg>`;
  if (kind === "function-plot") return `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M2 75 C28 73 37 55 50 50 C63 45 72 27 98 25" fill="none" stroke="${stroke}" stroke-width="${width}" vector-effect="non-scaling-stroke"/></svg>`;
  return `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><rect x="2" y="2" width="96" height="96" fill="none" stroke="${stroke}" stroke-width="${width}" vector-effect="non-scaling-stroke"/></svg>`;
}

function cropInset(crop) {
  if (!crop) return "none";
  const top = Number(crop.y || 0) * 100;
  const left = Number(crop.x || 0) * 100;
  const right = Math.max(0, 1 - Number(crop.x || 0) - Number(crop.width || 1)) * 100;
  const bottom = Math.max(0, 1 - Number(crop.y || 0) - Number(crop.height || 1)) * 100;
  return `inset(${top}% ${right}% ${bottom}% ${left}%)`;
}

async function hydrateImage(node, assetId, crop = null) {
  const asset = await storage.getAsset(assetId.replace(/^asset:/, ""));
  if (!asset?.blob || !node.isConnected) return;
  const url = URL.createObjectURL(asset.blob);
  const image = document.createElement("img");
  image.alt = asset.name || "导入图片";
  image.src = url;
  image.style.cssText = "width:100%;height:100%;object-fit:contain";
  image.style.clipPath = cropInset(crop);
  image.onload = () => URL.revokeObjectURL(url);
  node.replaceChildren(image);
}

async function hydratePdf(node, assetId, pageIndex = 0) {
  const asset = await storage.getAsset(String(assetId).replace(/^asset:/, ""));
  if (!asset?.blob || !node.isConnected) return;
  try {
    const { pdfjs } = await import("./pdf/runtime.mjs");
    const pdfDocument = await pdfjs.getDocument({ data: await asset.blob.arrayBuffer() }).promise;
    const page = await pdfDocument.getPage(Number(pageIndex) + 1);
    const canvas = globalThis.document.createElement("canvas");
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, Math.max(0.5, node.clientWidth / base.width));
    const viewport = page.getViewport({ scale });
    canvas.width = Math.ceil(viewport.width * (devicePixelRatio || 1));
    canvas.height = Math.ceil(viewport.height * (devicePixelRatio || 1));
    canvas.style.cssText = "width:100%;height:100%;object-fit:contain";
    const context = canvas.getContext("2d");
    context.setTransform(devicePixelRatio || 1, 0, 0, devicePixelRatio || 1, 0, 0);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, viewport.width, viewport.height);
    await page.render({ canvasContext: context, viewport }).promise;
    if (node.isConnected) node.replaceChildren(canvas);
  } catch {
    node.textContent = `PDF · 第 ${Number(pageIndex) + 1} 页`;
  }
}

async function hydrateMaterial(node, assetId, crop = null) {
  const asset = await storage.getAsset(String(assetId).replace(/^asset:/, ""));
  if (!asset?.blob || !node.isConnected) return;
  const url = URL.createObjectURL(asset.blob);
  const image = document.createElement("img");
  image.alt = asset.name || "裁纸刀素材";
  image.src = url;
  image.style.cssText = "width:100%;height:100%;object-fit:contain";
  image.style.clipPath = cropInset(crop);
  image.onload = () => URL.revokeObjectURL(url);
  node.replaceChildren(image);
}

function beginObjectDrag(event, object, node) {
  event.preventDefault();
  event.stopPropagation();
  if (event.ctrlKey || event.metaKey) {
    if (selectedObjectIds.has(object.id)) selectedObjectIds.delete(object.id);
    else selectedObjectIds.add(object.id);
    selectedObjectId = selectedObjectIds.has(object.id) ? object.id : [...selectedObjectIds].at(-1) || null;
    render();
    return;
  }
  if (selectedObjectId !== object.id) {
    selectedObjectId = object.id;
    selectedObjectIds = new Set(object.groupId ? activePage().objects.filter((item) => item.groupId === object.groupId).map((item) => item.id) : [object.id]);
    render();
    return;
  }
  const dragIds = selectedObjects().map((item) => item.id);
  const start = { x: event.clientX, y: event.clientY };
  const zoom = zoomLevel();
  node.setPointerCapture(event.pointerId);
  const move = (moveEvent) => {
    const dx = (moveEvent.clientX - start.x) / zoom;
    const dy = (moveEvent.clientY - start.y) / zoom;
    transformSelection(activePage().objects, dragIds, { dx, dy }).forEach((next) => {
      if (!dragIds.includes(next.id)) return;
      const target = currentSurface().querySelector(`[data-object-id="${CSS.escape(next.id)}"]`);
      if (target) objectStyle(target, next);
    });
  };
  const finish = (upEvent) => {
    node.removeEventListener("pointermove", move);
    node.removeEventListener("pointerup", finish);
    const dx = (upEvent.clientX - start.x) / zoom;
    const dy = (upEvent.clientY - start.y) / zoom;
    applyObjectSet(transformSelection(activePage().objects, dragIds, { dx, dy }));
  };
  node.addEventListener("pointermove", move);
  node.addEventListener("pointerup", finish, { once: true });
}

function renderObject(object, layer) {
  if (["ink", "highlighter"].includes(object.type)) return;
  const node = document.createElement("div");
  node.className = "magic-object";
  node.classList.toggle("is-selected", selectedObjectIds.has(object.id) || object.id === selectedObjectId);
  objectStyle(node, object);
  if (object.type === "text" || object.type === "annotation") {
    node.textContent = object.content?.text || "";
    node.style.fontSize = `${(object.content?.fontSize || 18) * zoomLevel()}px`;
    node.style.color = object.style?.fill || "#332b37";
  } else if (object.type === "shape") node.innerHTML = shapeSvg(object);
  else if (object.type === "image") void hydrateImage(node, object.content?.assetId || "", object.content?.crop);
  else if (object.type === "pdf-page") void hydratePdf(node, object.content?.sourceDocumentId || "", object.content?.sourcePageIndex || 0);
  else if (object.type === "material") void hydrateMaterial(node, object.content?.assetId || "", object.content?.crop);
  else if (object.type === "answer") renderAnswer(node, object.content?.answer);
  node.addEventListener("pointerdown", (event) => { if (activeTool === "select") beginObjectDrag(event, object, node); });
  layer.append(node);
}

function renderAnswer(node, answer) {
  node.classList.add("magic-answer-card");
  const conclusion = document.createElement("strong");
  conclusion.textContent = answer?.conclusion || "";
  const list = document.createElement("ol");
  (answer?.steps || []).forEach((step) => { const item = document.createElement("li"); item.textContent = `${step.title}：${step.content}`; list.append(item); });
  node.replaceChildren(conclusion, list);
}

function renderLivingDraft(answerLayer) {
  const draft = livingSnapshot?.draft;
  if (!draft) return;
  const node = document.createElement("div");
  node.className = "magic-object magic-answer-card";
  node.dataset.state = livingSnapshot.state === "REVEALING" ? "revealing" : "draft";
  objectStyle(node, { type: "answer", id: draft.id, bounds: draft.placement });
  renderAnswer(node, draft.answer);
  answerLayer.append(node);
}

function renderLegacyPage() {
  const page = activePage();
  const zoom = zoomLevel();
  let paper = currentSurface();
  const pageChanged = !paper || paper.dataset.pageId !== page.id;
  if (pageChanged) paper = document.createElement("article");
  paper.className = "magic-page-paper magic-page-stack";
  paper.classList.toggle("is-selecting", activeTool === "select");
  paper.dataset.magicPageSurface = "";
  paper.dataset.pageSize = page.sizeName;
  paper.dataset.orientation = page.orientation;
  paper.dataset.template = page.template.kind;
  paper.dataset.pageId = page.id;
  paper.setAttribute("aria-label", `第 ${notebook.pages.findIndex((item) => item.id === page.id) + 1} 页，${page.sizeName} 固定纸张`);
  paper.style.width = `${page.size.width * zoom}px`;
  paper.style.height = `${page.size.height * zoom}px`;
  if (pageChanged) {
  paper.innerHTML = `<div class="magic-paper-template" aria-hidden="true"></div><div class="magic-answer-layer"></div><div class="magic-object-layer"></div><canvas class="magic-source-ink-layer" aria-label="书写画布"></canvas><canvas class="magic-ink-preview-layer" aria-hidden="true"></canvas><svg class="magic-eraser-feedback-layer" aria-hidden="true"><g></g></svg><div class="magic-drop-preview" aria-hidden="true"></div><div class="magic-ink-effect-layer" aria-hidden="true"></div>`;
  elements.mount.replaceChildren(paper);
  }
  const objectLayer = $(".magic-object-layer", paper);
  objectLayer.replaceChildren();
  page.objects.forEach((object) => renderObject(object, objectLayer));
  const answerLayer = $(".magic-answer-layer", paper);
  answerLayer.replaceChildren();
  renderLivingDraft(answerLayer);
  pageRenderer.attach({
    sourceCanvas: $(".magic-source-ink-layer", paper),
    previewCanvas: $(".magic-ink-preview-layer", paper),
    page,
  });
  strokeIndex.rebuild(page.objects.filter((object) => ["ink", "highlighter"].includes(object.type)));
  const feedback = $(".magic-eraser-feedback-layer", paper);
  feedback.setAttribute("viewBox", `0 0 ${page.size.width} ${page.size.height}`);
  renderEraserFeedback(null);
  drawInk();
  pageRenderer.clearPreview();
  if (pageChanged) bindCanvas(paper);
}

function renderLegacyEraserFeedback(snapshot) {
  const layer = $(".magic-eraser-feedback-layer", currentSurface());
  if (!layer) return;
  const group = $("g", layer);
  group.replaceChildren();
  layer.classList.toggle("is-active", Boolean(snapshot));
  if (!snapshot) return;
  const namespace = "http://www.w3.org/2000/svg";
  const path = document.createElementNS(namespace, "polyline");
  path.classList.add("magic-eraser-trail");
  path.setAttribute("points", snapshot.path.map((sample) => `${sample.x},${sample.y}`).join(" "));
  group.append(path);
  snapshot.candidateIds.forEach((id) => {
    const object = activePage().objects.find((item) => item.id === id);
    const outline = object?.content?.outline?.length ? object.content.outline : object?.content?.points;
    if (!outline?.length) return;
    const candidate = document.createElementNS(namespace, "path");
    candidate.classList.add("magic-eraser-candidate");
    candidate.dataset.eraserCandidate = id;
    candidate.setAttribute("d", `${outline.map((sample, index) => `${index ? "L" : "M"}${sample.x} ${sample.y}`).join(" ")} Z`);
    group.append(candidate);
  });
  const cursor = document.createElementNS(namespace, "circle");
  const latest = snapshot.path.at(-1);
  cursor.classList.add("magic-eraser-cursor");
  cursor.setAttribute("cx", latest.x);
  cursor.setAttribute("cy", latest.y);
  cursor.setAttribute("r", snapshot.radius);
  group.append(cursor);
}

function renderPage() {
  if (lastRenderedPageId && lastRenderedPageId !== activePageId) void persistence.flush("page-switch").catch(() => {});
  lastRenderedPageId = activePageId;
  const requestedPageId = activePageId;
  void canvasEngine.mountPages(notebook.pages, requestedPageId).then(() => {
    if (activePageId !== requestedPageId) return;
    $$('[data-magic-page-surface][data-mounted="true"]', elements.mount).forEach(bindCanvas);
    if (selectionController) selectionController.setSelection(activeTool === "select" ? [...selectedObjectIds] : []);
    else canvasEngine.setSelection(activeTool === "select" ? [...selectedObjectIds] : []);
    strokeIndex.rebuild(activePage().objects.filter((object) => ["ink", "highlighter"].includes(object.type)));
  }).catch((error) => {
    console.error(error);
    toast("纸页画布没有完成加载");
  });
}

function renderEraserFeedback(snapshot) {
  const ids = snapshot?.candidateIds || (activeTool === "select" ? [...selectedObjectIds] : []);
  const surface = currentSurface();
  if (surface) surface.dataset.eraserCandidateIds = ids.join(" ");
  canvasEngine?.setSelection(ids);
}

function selectedObject() {
  return activePage()?.objects.find((object) => object.id === selectedObjectId) || null;
}

function selectedObjects() {
  return activePage()?.objects.filter((object) => selectedObjectIds.has(object.id) || object.id === selectedObjectId) || [];
}

function renderSelectionPanel() {
  const object = selectedObject();
  elements.selectionPanel.hidden = !object || activeTool !== "select";
  if (object) elements.selectionMeta.textContent = selectedObjects().length > 1 ? `已选中 ${selectedObjects().length} 个对象 · Ctrl 点击增减` : `${({ text: "文本", shape: "图形", image: "图片", "pdf-page": "PDF", material: "素材", annotation: "批注", answer: "答案" })[object.type] || "对象"} · 可拖动调整位置`;
  if (activeTool === "select") elements.inspectorEmpty.hidden = Boolean(object);
}

function renderThumbnails() {
  elements.thumbnails.replaceChildren(...notebook.pages.map((page, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "magic-page-thumbnail";
    button.dataset.pageThumbnail = page.id;
    button.setAttribute("aria-label", `打开第 ${index + 1} 页`);
    if (page.id === activePageId) button.setAttribute("aria-current", "page");
    button.innerHTML = `<span class="magic-thumbnail-paper" aria-hidden="true"></span><b>${index + 1}</b>`;
    button.addEventListener("click", () => { activePageId = page.id; render(); });
    button.addEventListener("keydown", (event) => {
      const delta = ["ArrowUp", "ArrowLeft"].includes(event.key) ? -1 : ["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : 0;
      if (!delta) return;
      event.preventDefault();
      activePageId = page.id;
      if (event.altKey) moveActivePage(delta);
      else {
        const target = notebook.pages[Math.min(notebook.pages.length - 1, Math.max(0, index + delta))];
        activePageId = target.id;
        render();
        elements.thumbnails.querySelector(`[data-page-thumbnail="${CSS.escape(target.id)}"]`)?.focus();
      }
    });
    return button;
  }));
  elements.pageCount.textContent = `${notebook.pages.length} 页`;
}

function render() {
  const zoom = zoomLevel();
  elements.title.value = notebook.title;
  elements.zoom.value = String(Math.round(zoom * 100));
  elements.zoomValue.textContent = `${Math.round(zoom * 100)}%`;
  renderThumbnails();
  renderPage();
  renderSelectionPanel();
  updateHistoryButtons();
  syncPageSheet();
}

function syncPageSheet() {
  const page = activePage();
  if (!page || !elements.pageSize) return;
  elements.pageSize.value = page.sizeName;
  elements.pageOrientation.value = page.orientation;
  elements.pageTemplate.value = page.template.kind;
  elements.customPageSize.hidden = page.sizeName !== "custom";
  elements.customPageWidth.value = String(page.size.width);
  elements.customPageHeight.value = String(page.size.height);
  $("#magicMovePageUp").disabled = page.order === 0;
  $("#magicMovePageDown").disabled = page.order === notebook.pages.length - 1;
  $("#magicDeletePage").dataset.protected = String(notebook.pages.length === 1);
}

function moveActivePage(delta) {
  const index = notebook.pages.findIndex((page) => page.id === activePageId);
  const target = Math.min(notebook.pages.length - 1, Math.max(0, index + delta));
  if (target === index) return;
  const pageIds = notebook.pages.map((page) => page.id);
  const [moved] = pageIds.splice(index, 1);
  pageIds.splice(target, 0, moved);
  applyOperations([{ type: "pages.reorder", pageIds }]);
}

function pageTransform(surface) {
  const targetPageId = surface?.dataset?.pageId || activePageId;
  try {
    return canvasEngine.pageTransform(targetPageId, { dpr: devicePixelRatio || 1 });
  } catch {
    const rect = surface.getBoundingClientRect();
    return createPageTransform({ pageRect: { x: rect.left, y: rect.top }, zoom: zoomLevel(), dpr: devicePixelRatio || 1 });
  }
}

function dropBoundsAt(client, objectSize) {
  const paper = currentSurface();
  return mapDropToPage({ client, pageTransform: pageTransform(paper), pageSize: activePage().size, objectSize });
}

function showDropPreview(bounds = null) {
  const preview = $(".magic-drop-preview", currentSurface());
  if (!preview) return;
  preview.classList.toggle("is-visible", Boolean(bounds));
  if (!bounds) return;
  const zoom = zoomLevel();
  preview.style.left = `${bounds.x * zoom}px`;
  preview.style.top = `${bounds.y * zoom}px`;
  preview.style.width = `${bounds.width * zoom}px`;
  preview.style.height = `${bounds.height * zoom}px`;
}

function bindDropSurface(surface) {
  surface.addEventListener("dragover", (event) => {
    const supportsMaterial = [...(event.dataTransfer?.types || [])].includes(SHULI_MATERIAL_MIME);
    const file = event.dataTransfer?.files?.[0];
    if (!supportsMaterial && !file) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const payload = parseDropPayload(event.dataTransfer);
    const clip = payload ? materialClips.get(payload.clipId) : null;
    const objectSize = clip
      ? fitObjectSize(clip.pixelSize || { width: 250, height: 140 }, { maxWidth: 300, maxHeight: 220 })
      : file?.type === "application/pdf" ? { width: 320, height: 420 } : { width: 240, height: 160 };
    showDropPreview(dropBoundsAt({ x: event.clientX, y: event.clientY }, objectSize));
  });
  surface.addEventListener("dragleave", (event) => { if (!surface.contains(event.relatedTarget)) showDropPreview(null); });
  surface.addEventListener("drop", (event) => {
    event.preventDefault();
    const payload = parseDropPayload(event.dataTransfer);
    const clip = payload ? materialClips.get(payload.clipId) : null;
    if (clip) {
      const size = fitObjectSize(clip.pixelSize || { width: 250, height: 140 }, { maxWidth: 300, maxHeight: 220 });
      void placeMaterialClip(clip, dropBoundsAt({ x: event.clientX, y: event.clientY }, size));
    } else {
      const file = event.dataTransfer?.files?.[0];
      if (file && (file.type.startsWith("image/") || file.type === "application/pdf")) {
        const size = file.type === "application/pdf" ? { width: 320, height: 420 } : { width: 240, height: 160 };
        void importAsset(file, file.type === "application/pdf" ? "pdf" : "image", dropBoundsAt({ x: event.clientX, y: event.clientY }, size));
      }
    }
    showDropPreview(null);
  });
}

function bindCanvas(surface) {
  if (surface.dataset.canvasInputBound === "true") return;
  surface.dataset.canvasInputBound = "true";
  const canvas = $(".magic-page-engine-host", surface) || surface;
  bindDropSurface(surface);
  surface.addEventListener("pointerdown", (event) => {
    if (!pendingMaterialClip || event.button !== 0) return;
    const clip = pendingMaterialClip;
    pendingMaterialClip = null;
    const size = fitObjectSize(clip.pixelSize || { width: 250, height: 140 }, { maxWidth: 300, maxHeight: 220 });
    void placeMaterialClip(clip, dropBoundsAt({ x: event.clientX, y: event.clientY }, size));
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("selectstart", (event) => event.preventDefault());
  canvas.addEventListener("pointerdown", (event) => {
    if (event.__magicObjectHandled) return;
    const decision = inputArbiter.pointerDown(event);
    inputDecisions.set(event, decision);
    if (decision.action === "ignore") return;
    if (event.pointerType === "touch") { event.preventDefault(); return; }
    if (decision.preempted === "touch") pinchGesture = null;
    if (event.button !== 0 || !["pen.begin", "mouse.begin"].includes(decision.action)) return;
    event.preventDefault();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* Synthetic pointers may not be capturable. */ }
    activePointer = event.pointerId;
    activePointerType = event.pointerType;
    const transform = pageTransform(surface);
    if (["pen", "pencil", "highlighter"].includes(activeTool)) {
      const preview = inkEngine.beginStroke({ pageId: activePageId, event, transform, settings: { kind: activeTool, width: Number(elements.width.value), color: elements.color.value, opacity: activeTool === "highlighter" ? 0.32 : 1 } });
      drawPreview(preview);
    } else if (activeTool === "eraser") {
      const mode = elements.eraserMode.value;
      renderEraserFeedback(eraserController.begin({
        pageId: activePageId,
        point: transform.screenToPage({ x: event.clientX, y: event.clientY }),
        radius: Number(elements.width.value) * 1.8,
        mode: mode === "partial" ? "partial" : "stroke",
        highlighterOnly: mode === "highlighter",
      }));
    } else if (activeTool === "select") {
      selectionController.beginLasso(transform.screenToPage({ x: event.clientX, y: event.clientY }), { pointerType: event.pointerType, pageId: activePageId });
    } else if (activeTool === "shape") {
      shapeController.begin({
        kind: $("#magicShapeKind").value,
        point: transform.screenToPage({ x: event.clientX, y: event.clientY }),
        pointerType: event.pointerType,
        style: { stroke: elements.color.value, opacity: Number(elements.opacity.value) / 100 },
        options: { expression: $("#magicFunctionExpression").value || "x^2", domain: [-5, 5], range: [-5, 5] },
      });
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    const decision = inputArbiter.pointerMove(event);
    inputDecisions.set(event, decision);
    if (event.pointerType === "touch") { if (decision.action !== "ignore") event.preventDefault(); return; }
    if (!["pen.move", "mouse.move"].includes(decision.action)) return;
    if (event.pointerId !== activePointer) return;
    const transform = pageTransform(surface);
    if (["pen", "pencil", "highlighter"].includes(activeTool)) drawPreview(inkEngine.appendStrokePoints(event, transform));
    else if (activeTool === "eraser") renderEraserFeedback(eraserController.append(samplePointerEvent(event, transform)));
    else if (activeTool === "select") selectionController.appendLasso(transform.screenToPage({ x: event.clientX, y: event.clientY }));
    else if (activeTool === "shape") shapeController.move(transform.screenToPage({ x: event.clientX, y: event.clientY }));
  });
  const finish = (event) => {
    const decision = inputArbiter.pointerUp(event);
    inputDecisions.set(event, decision);
    if (event.pointerType === "touch" || !["pen.end", "mouse.end"].includes(decision.action)) return;
    if (event.pointerId !== activePointer) return;
    if (["pen", "pencil", "highlighter"].includes(activeTool)) {
      try {
        const object = inkEngine.commitStroke();
        applyOperations([{ type: "object.put", pageId: activePageId, object }], { renderMode: "stroke" });
      } finally { drawPreview(null); }
    } else if (activeTool === "eraser") {
      const result = eraserController.commit();
      renderEraserFeedback(null);
      if (result.operations.length) applyOperations(result.operations);
    } else if (activeTool === "select") {
      const result = selectionController.finishLasso();
      selectedObjectIds = new Set(result.selectedIds);
      selectedObjectId = result.selectedIds.at(-1) || null;
      renderSelectionPanel();
    } else if (activeTool === "shape") {
      try {
        const object = shapeController.finish({ pageId: activePageId, id: uid("shape") });
        selectedObjectIds = new Set([object.id]);
        selectedObjectId = object.id;
        selectTool("select");
      } catch (error) {
        shapeController.cancel();
        toast(error?.message || "图形没有创建成功");
      }
    }
    activePointer = null;
    activePointerType = null;
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", (event) => {
    const decision = inputArbiter.pointerCancel(event);
    inputDecisions.set(event, decision);
    if (event.pointerType === "touch" || !["pen.cancel", "mouse.cancel"].includes(decision.action)) return;
    inkEngine.cancelStroke();
    eraserController.cancel();
    selectionController?.cancelLasso();
    shapeController?.cancel();
    activePointer = null;
    activePointerType = null;
    drawPreview(null);
    renderEraserFeedback(null);
  });
}

function selectTool(tool) {
  activeTool = tool;
  elements.mount.dataset.activeTool = tool;
  if (tool !== "select") { selectedObjectId = null; selectedObjectIds.clear(); }
  $$("[data-tool]", elements.toolbar).forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.tool === tool)));
  elements.eraserOptions.hidden = tool !== "eraser";
  [elements.textPanel, elements.shapePanel, elements.annotationPanel, elements.materialPanel, elements.aiPanel, elements.selectionPanel].forEach((panel) => { panel.hidden = true; });
  const panel = { text: elements.textPanel, shape: elements.shapePanel, annotation: elements.annotationPanel, material: elements.materialPanel }[tool];
  if (panel) panel.hidden = false;
  elements.inspectorEmpty.hidden = Boolean(panel);
  if (tool === "material") void renderMaterialLibrary();
  renderPage();
  renderSelectionPanel();
}

function closeInspectorPanels() {
  [elements.textPanel, elements.shapePanel, elements.annotationPanel, elements.materialPanel, elements.selectionPanel].forEach((panel) => { panel.hidden = true; });
  elements.inspectorEmpty.hidden = false;
}

function insertObject(object) { applyOperations([{ type: "object.put", pageId: activePageId, object }]); }

function revealPlacedObjects(objects, { committed = false } = {}) {
  const results = objects.map(createPlacementResult);
  if (!results.length) return [];
  const pageId = results[0].object.pageId;
  if (results.some((result) => result.object.pageId !== pageId)) throw new TypeError("one placement batch must target one page");
  activePageId = pageId;
  selectedObjectIds = new Set(results.flatMap((result) => result.selectedIds));
  selectedObjectId = results.at(-1).object.id;
  if (!committed) applyOperations(results.map((result) => ({ type: "object.put", pageId, object: result.object })));
  selectTool("select");
  const bounds = results.reduce((union, result) => {
    const next = result.object.bounds;
    if (!union) return { ...next };
    const oldRight = union.x + union.width;
    const oldBottom = union.y + union.height;
    const x = Math.min(union.x, next.x);
    const y = Math.min(union.y, next.y);
    return {
      x,
      y,
      width: Math.max(oldRight, next.x + next.width) - x,
      height: Math.max(oldBottom, next.y + next.height) - y,
    };
  }, null);
  requestAnimationFrame(() => canvasEngine.ensureVisible(pageId, bounds));
  return results;
}

function updateSelected(transform) {
  const object = selectedObject();
  if (!object || object.locked) return;
  insertObject(transform(object));
}

function applyObjectSet(nextObjects) {
  const before = activePage().objects;
  const nextById = new Map(nextObjects.map((object) => [object.id, object]));
  const operations = before.filter((object) => !nextById.has(object.id)).map((object) => ({ type: "object.delete", pageId: activePageId, objectId: object.id }));
  nextObjects.forEach((object) => {
    const previous = before.find((item) => item.id === object.id);
    if (!previous || JSON.stringify(previous) !== JSON.stringify(object)) operations.push({ type: "object.put", pageId: activePageId, object });
  });
  if (operations.length || before.map((object) => object.id).join("|") !== nextObjects.map((object) => object.id).join("|")) operations.push({ type: "objects.reorder", pageId: activePageId, objectIds: nextObjects.map((object) => object.id) });
  if (operations.length) applyOperations(operations);
}

function selectionAction(action) {
  const objects = activePage().objects;
  const ids = selectedObjects().map((object) => object.id);
  if (!ids.length) return;
  if (action === "delete") {
    const result = deleteSelection(objects, ids);
    if (!result.deletedIds.length) return toast("已锁定对象不会被删除，请先解锁");
    applyObjectSet(result.objects);
    selectedObjectId = null;
    selectedObjectIds.clear();
    render();
    return;
  }
  if (action === "duplicate") {
    const result = duplicateSelection(objects, ids, { dx: 18, dy: 18, idFactory: (sourceId) => uid(sourceId) });
    selectedObjectIds = new Set(result.selectedIds);
    selectedObjectId = result.selectedIds.at(-1) || null;
    applyObjectSet(result.objects);
    return;
  }
  let next = objects;
  if (["grow", "shrink"].includes(action)) {
    const factor = action === "grow" ? 1.1 : 0.9;
    next = transformSelection(objects, ids, { scaleX: factor, scaleY: factor });
  } else if (["rotate-left", "rotate-right"].includes(action)) next = transformSelection(objects, ids, { rotation: action === "rotate-left" ? -15 : 15 });
  else if (action === "lock" || action === "unlock") next = setSelectionLocked(objects, ids, action === "lock");
  else if (["front", "back", "forward", "backward"].includes(action)) next = reorderSelection(objects, ids, action);
  else if (action.startsWith("align-")) next = alignSelection(objects, ids, action.replace("align-", ""));
  else if (action.startsWith("distribute-")) next = distributeSelection(objects, ids, action.replace("distribute-", ""));
  else if (action === "group") next = groupSelection(objects, ids, { groupId: uid("group") });
  else if (action === "ungroup") next = ungroupSelection(objects, ids);
  else if (action === "crop") next = objects.map((object) => ids.includes(object.id) && ["image", "material"].includes(object.type) && !object.locked ? { ...object, content: { ...object.content, crop: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 } } } : object);
  applyObjectSet(next);
}

async function renderMaterialLibrary() {
  if (!elements.materialList) return;
  materialCatalog ||= await createPersonalMaterialCatalog({ indexedDB, monitor: performanceMonitor });
  const clips = await materialCatalog.list({
    query: elements.materialSearch?.value || "",
    favorite: elements.materialFavorites?.getAttribute("aria-pressed") === "true",
  });
  materialClips.clear();
  elements.materialList.replaceChildren();
  if (!clips.length) {
    const empty = document.createElement("p");
    empty.textContent = "素材库还是空的。请先在资料阅读页使用裁纸刀保存区域。";
    elements.materialList.append(empty);
    return;
  }
  for (const clip of clips) {
    materialClips.set(String(clip.id), clip);
    const card = document.createElement("article");
    card.className = "magic-material-card";
    card.draggable = true;
    card.tabIndex = 0;
    card.dataset.clipId = String(clip.id);
    const image = document.createElement("img");
    const preview = clip.thumbnailBlob || clip.snapshotBlob;
    if (preview) {
      const url = URL.createObjectURL(preview);
      image.src = url;
      image.onload = () => URL.revokeObjectURL(url);
    }
    image.alt = "";
    const label = document.createElement("strong");
    label.textContent = clip.title || "裁纸刀素材";
    const meta = document.createElement("span");
    meta.className = "magic-material-meta";
    meta.textContent = [clip.subjectId, clip.chapter].filter(Boolean).join(" · ") || "个人素材";
    const copy = document.createElement("span");
    copy.className = "magic-material-copy";
    copy.append(label, meta);
    const handle = document.createElement("span");
    handle.className = "magic-material-drag-handle";
    handle.textContent = "拖放";
    const actions = document.createElement("span");
    actions.className = "magic-material-actions";
    const favorite = document.createElement("button");
    favorite.type = "button";
    favorite.title = clip.favorite ? "取消收藏" : "收藏";
    favorite.setAttribute("aria-label", favorite.title);
    favorite.textContent = clip.favorite ? "★" : "☆";
    favorite.addEventListener("click", async (event) => { event.stopPropagation(); await materialCatalog.update(clip.id, { favorite: !clip.favorite }); await renderMaterialLibrary(); });
    const rename = document.createElement("button");
    rename.type = "button";
    rename.title = "重命名";
    rename.setAttribute("aria-label", "重命名素材");
    rename.textContent = "✎";
    rename.addEventListener("click", async (event) => { event.stopPropagation(); const title = prompt("素材名称", clip.title); if (title?.trim()) { await materialCatalog.update(clip.id, { title }); await renderMaterialLibrary(); } });
    const source = document.createElement("a");
    source.href = clip.sourceLocator?.href || `material-reader.html?id=${encodeURIComponent(clip.sourceDocumentId)}`;
    source.title = "回到原文";
    source.setAttribute("aria-label", "回到素材原文");
    source.textContent = "↗";
    source.addEventListener("click", (event) => event.stopPropagation());
    const remove = document.createElement("button");
    remove.type = "button";
    remove.title = "删除";
    remove.setAttribute("aria-label", "删除素材");
    remove.textContent = "×";
    remove.addEventListener("click", async (event) => {
      event.stopPropagation();
      try {
        await materialCatalog.remove(clip.id, { isReferenced: async () => notebook.pages.some((page) => page.objects.some((object) => object.content?.sourceClipId === clip.id)) });
        await renderMaterialLibrary();
      } catch (error) {
        toast(/referenced/.test(String(error?.message)) ? "该素材仍在笔记中使用，请先移除对应对象" : "素材暂时无法删除");
      }
    });
    actions.append(favorite, rename, source, remove);
    card.append(image, copy, handle, actions);
    card.addEventListener("dragstart", (event) => {
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData(SHULI_MATERIAL_MIME, JSON.stringify({ kind: "reader-clip", clipId: String(clip.id) }));
    });
    let longPressTimer = null;
    let longPressActivated = false;
    handle.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch") return;
      longPressTimer = setTimeout(() => {
        longPressActivated = true;
        pendingMaterialClip = clip;
        closeInspectorPanels();
        toast("素材已拿起，请点按纸张放置");
      }, 420);
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach((name) => handle.addEventListener(name, () => clearTimeout(longPressTimer)));
    card.addEventListener("click", async (event) => {
      if (event.target.closest("button, a")) return;
      if (longPressActivated) { longPressActivated = false; return; }
      const size = fitObjectSize(clip.pixelSize || { width: 250, height: 140 }, { maxWidth: 300, maxHeight: 220 });
      await placeMaterialClip(clip, keyboardPlacement(activePage().size, size));
      closeInspectorPanels();
      toast("素材已贴入当前纸页");
    });
    card.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); card.click(); } });
    elements.materialList.append(card);
  }
  const requestedClipId = query.get("clip");
  if (requestedClipId && !requestedClipHandled) {
    requestedClipHandled = true;
    const clip = materialClips.get(requestedClipId);
    const alreadyPlaced = notebook.pages.some((page) => page.objects.some((object) => object.content?.sourceClipId === requestedClipId));
    if (clip && !alreadyPlaced) await placeMaterialClip(clip, keyboardPlacement(activePage().size, fitObjectSize(clip.pixelSize || { width: 250, height: 140 }, { maxWidth: 300, maxHeight: 220 })));
  }
}

async function placeMaterialClip(clip, bounds) {
  const span = performanceMonitor?.start?.("materialDrop", { pageId: activePageId, kind: "reader-clip" });
  try {
    const assetId = uid("clip");
    await storage.putAsset({ id: assetId, kind: "material", blob: clip.snapshotBlob, name: clip.title || "裁纸刀素材", mimeType: clip.snapshotBlob?.type || "image/png" });
    revealPlacedObjects([createMaterialObject({ id: uid("material"), pageId: activePageId, assetId: `asset:${assetId}`, sourceMaterialId: clip.sourceDocumentId, sourceClipId: clip.id, sourceLocator: clip.sourceLocator, sourceBlockIds: clip.sourceBlockIds, crop: clip.normalizedCrop || clip.crop, ...bounds })]);
    await persist();
  } finally {
    span?.end();
  }
}

function defaultBounds(width = 220, height = 100) {
  const page = activePage();
  return { x: Math.max(24, (page.size.width - width) / 2), y: Math.max(24, Math.min(page.size.height - height - 24, 140)), width, height };
}

async function ensurePdfImportController() {
  if (pdfImportController) return pdfImportController;
  const { pdfjs } = await import("./pdf/runtime.mjs");
  pdfRenderCache = createPdfRenderCache({
    maxBytes: 64 * 1024 * 1024,
    renderPage: async (request, { signal } = {}) => {
      if (signal?.aborted) throw new DOMException("PDF render aborted", "AbortError");
      const page = request.page || await request.document.getPage(Number(request.pageIndex) + 1);
      const base = page.getViewport({ scale: 1 });
      const scale = Number(request.width) / base.width;
      const viewport = page.getViewport({ scale });
      const density = Math.min(2, Math.max(1, Number(request.dpr || devicePixelRatio || 1)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width * density));
      canvas.height = Math.max(1, Math.ceil(viewport.height * density));
      const context = canvas.getContext("2d");
      context.setTransform(density, 0, 0, density, 0, 0);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, viewport.width, viewport.height);
      const task = page.render({ canvasContext: context, viewport });
      const cancel = () => task.cancel?.();
      signal?.addEventListener("abort", cancel, { once: true });
      try { await task.promise; } finally { signal?.removeEventListener("abort", cancel); }
      return { image: canvas, byteLength: canvas.width * canvas.height * 4 };
    },
  });
  pdfImportController = createPdfImportController({
    pdfjs,
    storage,
    renderCache: pdfRenderCache,
    dispatch: async (operations) => applyOperations(operations),
    idFactory: uid,
    onState: (state) => {
      elements.pdfProgress.max = Math.max(1, state.total || 1);
      elements.pdfProgress.value = state.completed || 0;
      const labels = { parsing: "正在解析文档…", thumbnails: `正在生成缩略图 ${state.completed}/${state.total}`, ready: `已识别 ${state.pageCount} 页，请选择导入范围`, importing: `正在导入 ${state.completed}/${state.total}`, complete: "PDF 页面已导入", failed: `读取失败：${state.message || state.errorCode}`, cancelled: "已取消导入" };
      elements.pdfStatus.textContent = labels[state.phase] || "准备导入";
      elements.pdfRetry.hidden = state.phase !== "failed";
      elements.pdfCommit.disabled = state.phase !== "ready";
    },
  });
  return pdfImportController;
}

function syncPdfRange() {
  const session = pdfImportController?.session();
  if (!session) return;
  const from = Math.max(1, Math.min(session.pageCount, Number(elements.pdfFrom.value) || 1));
  const to = Math.max(from, Math.min(session.pageCount, Number(elements.pdfTo.value) || from));
  elements.pdfFrom.value = String(from);
  elements.pdfTo.value = String(to);
  selectedPdfPages = new Set(Array.from({ length: to - from + 1 }, (_, index) => from - 1 + index));
  $$(".magic-pdf-thumbnail", elements.pdfThumbnails).forEach((button) => button.setAttribute("aria-pressed", String(selectedPdfPages.has(Number(button.dataset.pageIndex)))));
}

function renderPdfThumbnails(session) {
  elements.pdfThumbnails.replaceChildren();
  session.thumbnails.forEach((thumbnail, pageIndex) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "magic-pdf-thumbnail";
    button.dataset.pageIndex = String(pageIndex);
    button.setAttribute("role", "listitem");
    button.setAttribute("aria-pressed", String(pageIndex === 0));
    button.append(thumbnail, Object.assign(document.createElement("span"), { textContent: `第 ${pageIndex + 1} 页` }));
    button.addEventListener("click", () => { elements.pdfFrom.value = String(pageIndex + 1); elements.pdfTo.value = String(pageIndex + 1); syncPdfRange(); });
    elements.pdfThumbnails.append(button);
  });
  elements.pdfFrom.max = String(session.pageCount);
  elements.pdfTo.max = String(session.pageCount);
  elements.pdfFrom.value = "1";
  elements.pdfTo.value = "1";
  syncPdfRange();
}

async function openPdfImport(file, placement = null) {
  if (!file) return;
  pendingPdfFile = file;
  pendingPdfPlacement = placement;
  if (!elements.pdfDialog.open) elements.pdfDialog.showModal();
  elements.pdfThumbnails.replaceChildren();
  try {
    const controller = await ensurePdfImportController();
    const session = await controller.open(file);
    renderPdfThumbnails(session);
  } catch (error) {
    if (error?.name !== "AbortError") toast(`${file.name || "PDF"} 无法读取，请在导入面板重试`);
  }
}

async function importAsset(file, kind, placement = null) {
  if (!file) return;
  if (kind === "pdf") return openPdfImport(file, placement);
  const id = uid(kind);
  await storage.putAsset({ id, kind, blob: file, name: file.name, mimeType: file.type });
  if (kind === "image") {
    const box = placement || defaultBounds(240, 160);
    revealPlacedObjects([createImageObject({ id: uid("image"), pageId: activePageId, assetId: `asset:${id}`, mimeType: file.type, alt: file.name, ...box })]);
  }
  toast(`${file.name} 已放入当前纸页`);
}

function zoomLevel() {
  return viewportController?.snapshot().zoom || 1;
}

function syncZoomControls() {
  const percent = Math.round(zoomLevel() * 100);
  elements.zoom.value = String(percent);
  elements.zoomValue.textContent = `${percent}%`;
}

function initializeViewportSpace({ reset = false } = {}) {
  const previousPaper = currentSurface()?.getBoundingClientRect();
  const previousCenter = previousPaper ? { x: previousPaper.left + previousPaper.width / 2, y: previousPaper.top + previousPaper.height / 2 } : null;
  const previousBuffer = Number(elements.mount.dataset.viewportBuffer || 0);
  const buffer = Math.max(480, elements.stage.clientWidth);
  elements.mount.dataset.viewportBuffer = String(buffer);
  elements.mount.style.width = `${elements.stage.clientWidth + buffer * 2}px`;
  if (reset || !previousBuffer) elements.stage.scrollLeft = buffer;
  else if (previousCenter) {
    const nextPaper = currentSurface().getBoundingClientRect();
    elements.stage.scrollLeft += nextPaper.left + nextPaper.width / 2 - previousCenter.x;
  }
  viewportController.setBounds({
    viewportWidth: elements.stage.clientWidth,
    viewportHeight: elements.stage.clientHeight,
    contentWidth: elements.stage.scrollWidth,
    contentHeight: elements.stage.scrollHeight,
  });
  viewportController.setScroll({ left: elements.stage.scrollLeft, top: elements.stage.scrollTop });
}

function applyLegacyZoomLayout() {
  const paper = currentSurface();
  if (!paper) return;
  const page = activePage();
  const zoom = zoomLevel();
  paper.style.width = `${page.size.width * zoom}px`;
  paper.style.height = `${page.size.height * zoom}px`;
  page.objects.forEach((object) => {
    if (["ink", "highlighter"].includes(object.type)) return;
    const node = paper.querySelector(`[data-object-id="${CSS.escape(object.id)}"]`);
    if (!node) return;
    objectStyle(node, object);
    if (["text", "annotation"].includes(object.type)) node.style.fontSize = `${(object.content?.fontSize || 18) * zoom}px`;
  });
  syncZoomControls();
}

function applyZoomLayout() {
  canvasEngine?.setViewport({ zoom: zoomLevel(), x: 0, y: 0 });
  syncZoomControls();
}

function setZoom(percent, { anchor = null } = {}) {
  const paper = currentSurface();
  const target = Number(percent) / 100;
  if (!paper) {
    viewportController.setZoom(target);
    syncZoomControls();
    return viewportController.snapshot();
  }
  const stageRect = elements.stage.getBoundingClientRect();
  const before = paper.getBoundingClientRect();
  const previousZoom = zoomLevel();
  const focus = anchor || { x: stageRect.left + stageRect.width / 2, y: stageRect.top + stageRect.height / 2 };
  const pagePoint = { x: (focus.x - before.left) / previousZoom, y: (focus.y - before.top) / previousZoom };
  viewportController.setZoom(target);
  applyZoomLayout();
  const after = paper.getBoundingClientRect();
  elements.stage.scrollLeft += after.left + pagePoint.x * zoomLevel() - focus.x;
  elements.stage.scrollTop += after.top + pagePoint.y * zoomLevel() - focus.y;
  viewportController.setBounds({
    viewportWidth: elements.stage.clientWidth,
    viewportHeight: elements.stage.clientHeight,
    contentWidth: elements.stage.scrollWidth,
    contentHeight: elements.stage.scrollHeight,
  });
  viewportController.setScroll({ left: elements.stage.scrollLeft, top: elements.stage.scrollTop });
  syncZoomControls();
  return viewportController.snapshot();
}

function setupEvents() {
  elements.toolbar.addEventListener("click", (event) => {
    const button = event.target.closest("[data-tool]");
    if (button) selectTool(button.dataset.tool);
  });
  elements.materialSearch?.addEventListener("input", () => void renderMaterialLibrary());
  elements.materialFavorites?.addEventListener("click", () => {
    const pressed = elements.materialFavorites.getAttribute("aria-pressed") === "true";
    elements.materialFavorites.setAttribute("aria-pressed", String(!pressed));
    void renderMaterialLibrary();
  });
  elements.width.addEventListener("input", () => { elements.widthValue.textContent = elements.width.value; });
  elements.opacity.addEventListener("input", () => { elements.opacityValue.textContent = `${elements.opacity.value}%`; });
  elements.opacity.addEventListener("change", () => updateSelected((object) => ({ ...object, style: { ...object.style, opacity: Number(elements.opacity.value) / 100 } })));
  elements.zoom.addEventListener("input", () => setZoom(elements.zoom.value));
  $$('[data-zoom]').forEach((button) => button.addEventListener("click", () => {
    if (button.dataset.zoom === "in") setZoom(zoomLevel() * 100 + 25);
    else if (button.dataset.zoom === "out") setZoom(zoomLevel() * 100 - 25);
    else {
      const page = activePage();
      const width = (elements.stage.clientWidth - 100) / page.size.width;
      const height = (elements.stage.clientHeight - 190) / page.size.height;
      setZoom((button.dataset.zoom === "fit-width" ? width : Math.min(width, height)) * 100);
    }
  }));
  elements.stage.addEventListener("wheel", (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    setZoom(zoomLevel() * Math.exp(-event.deltaY * 0.002) * 100, { anchor: { x: event.clientX, y: event.clientY } });
  }, { passive: false });
  elements.stage.addEventListener("scroll", () => {
    viewportController.setScroll({ left: elements.stage.scrollLeft, top: elements.stage.scrollTop });
  }, { passive: true });
  elements.stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    const decision = inputDecisions.get(event) || inputArbiter.pointerDown(event);
    if (decision.action === "ignore") return;
    event.preventDefault();
    try { elements.stage.setPointerCapture(event.pointerId); } catch { /* Synthetic test pointers may not be capturable. */ }
    if (decision.action === "pinch.begin") {
      const points = decision.points;
      pinchGesture = { distance: Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y), zoom: zoomLevel() };
    }
  });
  elements.stage.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "touch") return;
    const decision = inputDecisions.get(event) || inputArbiter.pointerMove(event);
    if (decision.action === "ignore" || decision.action === "touch.pending") return;
    event.preventDefault();
    if (["pan.begin", "pan.move"].includes(decision.action)) {
      elements.stage.scrollLeft -= decision.delta.x;
      elements.stage.scrollTop -= decision.delta.y;
    } else if (decision.action === "pinch.move" && pinchGesture?.distance > 0) {
      const points = decision.points;
      const distance = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
      const anchor = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      setZoom(pinchGesture.zoom * distance / pinchGesture.distance * 100, { anchor });
    }
  });
  const endViewportTouch = (event) => {
    if (event.pointerType !== "touch") return;
    const decision = inputDecisions.get(event) || (event.type === "pointercancel" ? inputArbiter.pointerCancel(event) : inputArbiter.pointerUp(event));
    if (["pinch.end", "touch.cancel"].includes(decision.action)) pinchGesture = null;
  };
  elements.stage.addEventListener("pointerup", endViewportTouch);
  elements.stage.addEventListener("pointercancel", endViewportTouch);
  addEventListener("resize", () => initializeViewportSpace());
  elements.addPage.addEventListener("click", () => {
    const page = activePage();
    const next = createPage({ id: uid("page"), size: page.sizeName === "custom" ? page.size : page.sizeName, orientation: page.orientation, template: page.template });
    applyOperations([{ type: "page.add", page: next }]);
    activePageId = notebook.pages.at(-1).id;
    render();
  });
  elements.pageSheetToggle.addEventListener("click", () => { elements.pageSheet.hidden = false; syncPageSheet(); });
  $("#magicClosePageSheet").addEventListener("click", () => { elements.pageSheet.hidden = true; });
  elements.pageSize.addEventListener("change", () => { elements.customPageSize.hidden = elements.pageSize.value !== "custom"; });
  $("#magicApplyPageSettings").addEventListener("click", () => {
    const page = activePage();
    const size = elements.pageSize.value === "custom"
      ? { width: Number(elements.customPageWidth.value), height: Number(elements.customPageHeight.value) }
      : elements.pageSize.value;
    let preview;
    try {
      preview = createPage({ id: page.id, size, orientation: elements.pageOrientation.value, template: { kind: elements.pageTemplate.value }, objects: page.objects });
    } catch (error) {
      toast(error.message || "纸张尺寸无效");
      return;
    }
    const clipped = page.objects.some((object) => object.bounds && (object.bounds.x < 0 || object.bounds.y < 0 || object.bounds.x + object.bounds.width > preview.size.width || object.bounds.y + object.bounds.height > preview.size.height));
    if (clipped && !confirm("部分内容会落到新纸张范围之外，仍要应用吗？")) return;
    applyOperations([{ type: "page.patch", pageId: page.id, patch: { size, orientation: preview.orientation, template: preview.template } }]);
  });
  $("#magicDuplicatePage").addEventListener("click", () => {
    const newPageId = uid("page");
    applyOperations([{ type: "page.duplicate", pageId: activePageId, newPageId }]);
    activePageId = newPageId;
    render();
  });
  $("#magicMovePageUp").addEventListener("click", () => moveActivePage(-1));
  $("#magicMovePageDown").addEventListener("click", () => moveActivePage(1));
  $("#magicDeletePage").addEventListener("click", () => {
    if (notebook.pages.length === 1) return toast("笔记至少保留一页");
    const index = notebook.pages.findIndex((page) => page.id === activePageId);
    const nextActive = notebook.pages[index + 1] || notebook.pages[index - 1];
    applyOperations([{ type: "page.remove", pageId: activePageId }]);
    activePageId = nextActive.id;
    render();
  });
  $$('[data-history]').forEach((button) => button.addEventListener("click", () => button.dataset.history === "undo" ? undo() : redo()));
  elements.title.addEventListener("change", () => applyOperations([{ type: "notebook.patch", patch: { title: elements.title.value } }], { quiet: true }));
  $("#magicInsertText").addEventListener("click", () => {
    const text = $("#magicTextContent").value.trim();
    if (!text) return toast("请先写入文本内容");
    const box = defaultBounds(280, 90);
    insertObject(createTextObject({ id: uid("text"), pageId: activePageId, text, x: box.x, y: box.y, width: box.width, height: box.height, color: elements.color.value }));
    $("#magicTextContent").value = "";
    closeInspectorPanels();
  });
  $("#magicShapeKind").addEventListener("change", (event) => { $("#magicFunctionRow").hidden = event.target.value !== "function-plot"; });
  $("#magicInsertShape").addEventListener("click", () => {
    try {
      const kind = $("#magicShapeKind").value;
      const box = defaultBounds(250, 160);
      let parameters;
      if (kind === "line") parameters = { x1: box.x, y1: box.y, x2: box.x + box.width, y2: box.y + box.height };
      else if (kind === "circle") parameters = { cx: box.x + 80, cy: box.y + 80, radius: 80 };
      else if (kind === "ellipse") parameters = { cx: box.x + box.width / 2, cy: box.y + box.height / 2, rx: box.width / 2, ry: box.height / 2 };
      else if (kind === "function-plot") parameters = { ...box, expression: $("#magicFunctionExpression").value || "x^2", domain: [-5, 5], range: [-5, 5] };
      else parameters = box;
      const object = createShapeObject({ id: uid("shape"), pageId: activePageId, kind, parameters, stroke: elements.color.value, opacity: Number(elements.opacity.value) / 100 });
      insertObject(object);
      selectedObjectIds = new Set([object.id]);
      selectedObjectId = object.id;
      selectTool("select");
    } catch (error) {
      toast(error?.message || "图形没有创建成功");
    }
  });
  $("#magicInsertAnnotation").addEventListener("click", () => {
    const text = $("#magicAnnotationContent").value.trim();
    if (!text) return toast("请先写入批注内容");
    const box = defaultBounds(250, 100);
    const base = createTextObject({ id: uid("annotation"), pageId: activePageId, text, x: box.x, y: box.y, width: box.width, height: box.height, fontSize: 16, color: "#694234" });
    insertObject({ ...base, type: "annotation" });
    $("#magicAnnotationContent").value = "";
    closeInspectorPanels();
  });
  elements.selectionPanel.addEventListener("click", (event) => {
    const action = event.target.closest("[data-selection-action]")?.dataset.selectionAction;
    if (action) selectionAction(action);
  });
  $("#magicImageInput").addEventListener("change", (event) => void importAsset(event.target.files?.[0], "image"));
  $("#magicPdfInput").addEventListener("change", (event) => { const file = event.target.files?.[0]; event.target.value = ""; void importAsset(file, "pdf"); });
  elements.pdfFrom.addEventListener("input", syncPdfRange);
  elements.pdfTo.addEventListener("input", syncPdfRange);
  elements.pdfRetry.addEventListener("click", () => void openPdfImport(pendingPdfFile, pendingPdfPlacement));
  elements.pdfCommit.addEventListener("click", async () => {
    try {
      const box = pendingPdfPlacement || defaultBounds(320, 420);
      const count = Math.max(1, selectedPdfPages.size);
      const columns = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(count))));
      const gap = 12;
      const availableWidth = Math.max(160, activePage().size.width - box.x - 24 - (columns - 1) * gap);
      const fittedWidth = Math.min(box.width, Math.max(64, availableWidth / columns));
      const result = await pdfImportController.commit({ pageIndexes: [...selectedPdfPages], targetPageId: activePageId, origin: { x: box.x, y: box.y }, width: fittedWidth, columns, gap });
      revealPlacedObjects(result.objects, { committed: true });
      elements.pdfDialog.close();
      toast(`${result.objects.length} 个 PDF 页面已放入当前纸页`);
    } catch (error) {
      toast(error?.message || "PDF 页面没有导入成功");
    }
  });
  elements.pdfDialog.addEventListener("cancel", () => pdfImportController?.cancel());
  [$("#magicPdfClose"), $("#magicPdfCancel")].forEach((button) => button.addEventListener("click", () => pdfImportController?.cancel()));
  elements.askAi.hidden = !magicAiEnabled;
  if (magicAiEnabled) elements.askAi.addEventListener("click", askMagicNotebook);
  elements.draftActions.addEventListener("click", (event) => {
    if (!magicAiEnabled || !livingInk) return;
    const action = event.target.closest("[data-draft]")?.dataset.draft;
    if (!action || !livingSnapshot?.draft) return;
    if (action === "confirm") {
      const draft = livingSnapshot.draft;
      insertObject({ id: draft.id, pageId: draft.pageId, type: "answer", bounds: draft.placement, style: { opacity: 1 }, content: { answer: draft.answer, sourceBox: draft.sourceBox } });
      livingInk.confirm();
    } else livingInk.discard();
  });
  addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    if (event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
    else if (event.key.toLowerCase() === "y") { event.preventDefault(); redo(); }
    else if (event.key === "+" || event.key === "=") { event.preventDefault(); setZoom(zoomLevel() * 100 + 25); }
    else if (event.key === "-") { event.preventDefault(); setZoom(zoomLevel() * 100 - 25); }
  });
  addEventListener("pagehide", () => { void persistence.flush("editor-close"); });
  addEventListener("online", () => { void syncScheduler?.flush("online").catch(() => {}); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void persistence.flush("visibility-hidden");
  });
}

function configureLivingInk() {
  livingInk = createLivingInkController({
    requestAnswer: async (context, options) => {
      const payload = await api.requestAnswer(notebook.id, context, options);
      return payload.answer || payload;
    },
    validateAnswer: validateAnswerContract,
    placeAnswer: ({ answer, sourceBox }) => layoutAnswer({ sourceBox, answer, page: activePage().size, occupied: activePage().objects.map((object) => object.bounds).filter(Boolean) }),
    reducedMotion: prefersReducedMotion,
  });
  livingInk.subscribe((snapshot) => {
    livingSnapshot = snapshot;
    const active = snapshot.state !== "IDLE";
    elements.aiPanel.hidden = !active;
    elements.inspectorEmpty.hidden = active;
    elements.aiStatus.textContent = ({ WAITING: "纸页正在辨认刚才的笔迹…", ABSORBING: "墨光已收拢问题区域…", THINKING: "正在核验简洁答案…", REVEALING: "答案正从纸纹下显现…", DRAFT_READY: "草稿已就绪，原笔迹仍完整保留。", FAILED: "这次回应未通过，请稍后重试。" })[snapshot.state] || "圈选或书写问题后，让答案在原笔迹下方显现。";
    elements.draftActions.hidden = snapshot.state !== "DRAFT_READY";
    if (notebook && active) renderPage();
  });
}

function askMagicNotebook() {
  if (!magicAiEnabled || !livingInk) return;
  const source = [...activePage().objects].reverse().find((object) => ["ink", "highlighter"].includes(object.type));
  if (!source) return toast("请先在纸上写下问题");
  const sourceImageData = captureInkRegion(source.bounds);
  selectTool("pen");
  elements.aiPanel.hidden = false;
  elements.inspectorEmpty.hidden = true;
  livingInk.beginWriting({ pageId: activePageId, pageRevision: activePage().revision });
  livingInk.endWriting({
    sourceObjectIds: [source.id],
    sourceBox: source.bounds,
    sourceImageData,
    promptText: "请先准确识别图片中的手写数学题，再给出简洁、可核验的解答。无法辨认时必须明确说明，不得猜题。",
    promptMode: "solution",
  });
}

function captureInkRegion(bounds = {}) {
  const source = currentInkCanvas();
  const page = activePage();
  if (!source || !page) return "";
  const ratioX = source.width / page.size.width;
  const ratioY = source.height / page.size.height;
  const padding = 18;
  const x = Math.max(0, Number(bounds.x || 0) - padding);
  const y = Math.max(0, Number(bounds.y || 0) - padding);
  const width = Math.min(page.size.width - x, Math.max(48, Number(bounds.width || 0) + padding * 2));
  const height = Math.min(page.size.height - y, Math.max(48, Number(bounds.height || 0) + padding * 2));
  const maximum = 1200;
  const scale = Math.min(2, maximum / Math.max(width, height));
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.ceil(width * scale));
  output.height = Math.max(1, Math.ceil(height * scale));
  const context = output.getContext("2d");
  context.fillStyle = "#fffdf7";
  context.fillRect(0, 0, output.width, output.height);
  context.drawImage(source, x * ratioX, y * ratioY, width * ratioX, height * ratioY, 0, 0, output.width, output.height);
  return output.toDataURL("image/png");
}

async function resolveCanvasAsset(reference, object) {
  const asset = await storage.getAsset(String(reference || "").replace(/^asset:/, ""));
  if (!asset?.blob) return null;
  if (object.type === "pdf-page") {
    try {
      const { pdfjs } = await import("./pdf/runtime.mjs");
      const pdfDocument = await pdfjs.getDocument({ data: await asset.blob.arrayBuffer() }).promise;
      const page = await pdfDocument.getPage(Number(object.content?.sourcePageIndex || 0) + 1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2, Math.max(1, Number(object.bounds?.width || base.width) / base.width));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width * (devicePixelRatio || 1)));
      canvas.height = Math.max(1, Math.ceil(viewport.height * (devicePixelRatio || 1)));
      const context = canvas.getContext("2d");
      context.setTransform(devicePixelRatio || 1, 0, 0, devicePixelRatio || 1, 0, 0);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, viewport.width, viewport.height);
      await page.render({ canvasContext: context, viewport }).promise;
      return { image: canvas, release: () => { void pdfDocument.destroy?.(); } };
    } catch {
      return null;
    }
  }
  const url = URL.createObjectURL(asset.blob);
  try {
    const image = new Image();
    image.alt = asset.name || object.content?.alt || "笔记素材";
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new TypeError("asset image could not be decoded"));
      image.src = url;
    });
    let released = false;
    return { image, release: () => { if (!released) { released = true; URL.revokeObjectURL(url); } } };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

function handleCanvasCommand(command) {
  if (activeTool !== "select") return;
  if (command?.type === "selection-transformend") {
    activePageId = command.pageId;
    selectionController?.commitTransform(command.transforms || []);
    return;
  }
  if (command?.type !== "object-pointerdown" || command.pointerType === "touch") return;
  activePageId = command.pageId;
  const object = activePage().objects.find((item) => String(item.id) === command.objectId);
  if (!object) return;
  if (command.additive) {
    if (selectedObjectIds.has(object.id)) selectedObjectIds.delete(object.id);
    else selectedObjectIds.add(object.id);
  } else {
    selectedObjectIds = new Set(object.groupId
      ? activePage().objects.filter((item) => item.groupId === object.groupId).map((item) => item.id)
      : [object.id]);
  }
  selectedObjectId = selectedObjectIds.has(object.id) ? object.id : [...selectedObjectIds].at(-1) || null;
  selectionController?.setSelection([...selectedObjectIds]);
  renderSelectionPanel();
}

function selectObjectIds(objectIds = []) {
  const available = new Set(activePage().objects.map((object) => String(object.id)));
  selectedObjectIds = new Set((Array.isArray(objectIds) ? objectIds : [objectIds]).map(String).filter((id) => available.has(id)));
  selectedObjectId = [...selectedObjectIds].at(-1) || null;
  selectionController?.setSelection([...selectedObjectIds]);
  renderSelectionPanel();
  return Object.freeze([...selectedObjectIds]);
}

async function initialize() {
  await purgeLegacyJournalBrowserData();
  storage = await createMagicNotebookStorage();
  api = createMagicNotebookApi();
  const requestedId = query.get("id");
  notebook = requestedId ? await storage.loadNotebook(requestedId) : null;
  if (!notebook && requestedId && hasSession()) {
    try {
      const payload = await api.loadNotebook(requestedId);
      notebook = createNotebook(payload.notebook);
      remoteReady = true;
      await storage.saveNotebook(notebook);
    } catch { /* A missing remote notebook falls through to a new local notebook. */ }
  }
  if (!notebook) {
    notebook = createNotebook({ id: uid("magic"), title: "未命名魔法笔记", subjectId: query.get("subject") || "unassigned", pageSize: "A4", template: { kind: "ruled" } });
    await storage.saveNotebook(notebook);
    const url = new URL(location.href);
    url.search = `?id=${encodeURIComponent(notebook.id)}`;
    globalThis.history.replaceState(null, "", url);
  }
  if (notebook.canvasEngineVersion !== CANVAS_ENGINE_VERSION) {
    const legacy = notebook;
    const migrated = migrateNotebookToCanvasV1(legacy);
    const validation = validateMigratedNotebook(legacy, migrated);
    if (!validation.ok) throw new TypeError("笔记画布迁移未通过语义校验");
    await storage.commitCanvasMigration(legacy, migrated);
    notebook = migrated;
  }
  syncScheduler = createNotebookSyncScheduler({
    sendBatch: async (payload) => {
      if (!(await ensureRemoteNotebook())) throw new Error("登录状态不可用，远端同步已暂停");
      return api.saveTransactionBatch(notebook.id, payload);
    },
    onSynced: async (batches, result) => {
      const acknowledged = new Set(result?.acknowledgedBatchIds || []);
      for (const batch of batches) {
        if (!acknowledged.has(batch.batchId)) throw new Error(`远端未确认本地批次 ${batch.batchId}`);
        await storage.markBatchSynced(batch.batchId);
      }
    },
    onState: updateRemoteSyncState,
  });
  persistence = createNotebookPersistence({
    storage,
    getNotebook: () => notebook,
    monitor: performanceMonitor,
    onState: updatePersistenceState,
    onLocalBatch: handleLocalBatchAcknowledged,
  });
  history = createNotebookHistory({ notebook });
  viewportController = createViewportController({ zoom: 1 });
  activePageId = notebook.pages[0].id;
  inkEngine = createInkEngine({ tileCanvas: createTileCanvas({ dpr: devicePixelRatio || 1 }) });
  const nodeAdapter = createNotebookNodeAdapter({ Konva, assetResolver: resolveCanvasAsset });
  canvasEngine = createNotebookCanvasEngine({ Konva, container: elements.mount, nodeAdapter, onCommand: handleCanvasCommand, monitor: (event) => performanceMonitor?.mark?.(`canvas:${event.type}`, event) });
  selectionController = createSelectionController({ engine: canvasEngine, getPage: activePage, dispatch: (operations) => applyOperations(operations) });
  shapeController = createShapeController({ preview: (draft) => canvasEngine.previewShape(activePageId, draft), dispatch: (object) => insertObject(object) });
  strokeIndex = createSpatialIndex({ cellSize: 96 });
  eraserController = createEraserController({ index: strokeIndex, monitor: performanceMonitor });
  inputArbiter = createInputArbiter({ panThreshold: 8 });
  if (magicAiEnabled) configureLivingInk();
  setupEvents();
  render();
  initializeViewportSpace({ reset: true });
  if (query.get("panel") === "materials") selectTool("material");
  if (hasSession()) {
    void (async () => {
      await flushPendingLegacyTransactions();
      const pendingBatches = await storage.listPendingBatches(notebook.id);
      pendingBatches.forEach((batch) => syncScheduler.enqueue(batch));
      if (pendingBatches.length) await syncScheduler.flush("startup");
      else updateRemoteSyncState({ phase: "synced", pendingRemote: 0 });
    })().catch(() => updateRemoteSyncState({ phase: "sync-failed", pendingRemote: syncScheduler.pendingCount() }));
  }
  globalThis.__magicNotebookRuntime = Object.freeze({
    snapshot: () => notebook,
    storage,
    persistence,
    applyOperations,
    undo,
    redo,
    setZoom,
    selectionAction,
    selectObjectIds,
    selectionSnapshot: () => selectionController.snapshot(),
    commitSelectionTransform: (transforms) => selectionController.commitTransform(transforms),
    canvasEngineVersion: CANVAS_ENGINE_VERSION,
    rendererSnapshot: () => ({ engine: "konva", version: CANVAS_ENGINE_VERSION, activePageId }),
    viewport: viewportController,
    pendingLocalWrites: () => pendingLocalWrites,
    pendingRemoteWrites: () => syncScheduler.pendingCount(),
    inputOwnership: () => inputArbiter.snapshot(),
  });
}

initialize().catch((error) => {
  console.error(error);
  elements.mount.innerHTML = `<section class="magic-answer-card"><h1>纸页暂时没有展开</h1><p>${String(error?.message || error)}</p></section>`;
});
