import { bindBoardOrbit } from './board-orbit.mjs';
import { mathAt, plotMembers, singlePlot } from './math-selection.mjs';
import { createFormulaEditor } from './formula-editor.mjs';
import { formulaDimensions, formulaView, formulaViewFiles, portableFiles } from './formula-assets.mjs';
import { createSpatialEditor } from './spatial-editor.mjs';
import { createPlotEditor } from './plot-editor.mjs';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, exportToCanvas, CaptureUpdateAction, convertToExcalidrawElements, getCommonBounds, viewportCoordsToSceneCoords, newElementWith, restore } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { MAX_BOARD_BYTES, exportScene, normalizeScene, readWorkspaceOwner, safeSourceHref, sceneFingerprint } from './scene.mjs';
import { createWorkbenchStorage } from './storage.mjs';
import { buildFunctionAsset, functionFromElement } from './math-assets.mjs';
import { readLocalClips } from './clips.mjs';
import { createSharedProjectsClient, createSharedSceneState, sharedSceneFingerprint, hasLocalDraft, selectProjectCache, protectRemoteRead } from './shared-projects.mjs';

import { createPaperController } from './paper.mjs';
import { installWorkbenchAlignment } from './alignment.mjs';
import '../../styles/workbench-paper.css';

const $ = (selector) => document.querySelector(selector);
const forSolution = window.frameElement?.hasAttribute('data-solution-frame') && new URLSearchParams(location.search).get('solution') === '1';
const query = new URLSearchParams(forSolution ? 'create=1' : location.search);
const uid = (prefix) => `${prefix}-${crypto.randomUUID()}`;
const root = $('#workbench');
const title = $('#workbenchTitle');
const status = $('#workbenchSaveStatus');
if (forSolution) {
  root.dataset.solution = 'true';
  document.querySelector('[data-workbench-panel=math]').textContent = '数学绘图';
}
const plotEditor = createPlotEditor();
const spatialEditor = createSpatialEditor({ commit:commitSpatial, backToFunction:()=>plotEditor.update() });
// This edition can switch themes without reloading the canvas. Excalidraw
// adapts SVG previews on each theme change. Shared scenes keep the PNG.
const adaptFormulaView = true;
const formulaEditor = createFormulaEditor({ commit:commitSpatial });
const readSession = () => { try { return JSON.parse(localStorage.getItem('mathStudySession') || 'null'); } catch { return null; } };
const owner = readWorkspaceOwner(readSession());
let storage;
let api;
let board;
let currentScene;
let lastSaved = '';
let dirty = false;
let blocked = false;
let replacing = false;
let saveTimer;
let saving = null;
let editingFunctionId = null;
let editingMembers = [];

let clips = [];
let materialUrls = [];
let panel = '';
let sharedClient;
let sharedState = null;
let sharedProject = null;
let stopSharedWatch = null;
let sharedVerified = false;
let sharedSaving = false;
let sharedRefreshing = false;
let readLocked = false;
let refreshQueued = false;
let memberKey = '';
let sharedMessage = '';
let sharedOpenTicket = 0;
const activeTheme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
const paper = createPaperController({
  host: $('#workbenchCanvas'),
  mayEdit: () => api && !api.getAppState().viewModeEnabled && canEditCanvas(),
  changed(layoutChanged) {
    // Do not superimpose the native snapping grid and a paper pattern.
    if (layoutChanged && api.getAppState().gridModeEnabled) {
      api.updateScene({ appState: { gridModeEnabled: false }, captureUpdate: CaptureUpdateAction.NEVER });
    }
    dirty = true;
    status.textContent = '正在整理更改…';
    scheduleSave();
  },
});

function restoreBoard(scene) {
  const restored = restore(scene, null, null);
  paper.load(scene.appState || {});
  return { ...restored, appState: { ...restored.appState, theme: activeTheme(), viewBackgroundColor: 'transparent' } };
}

function liveScene() {
  return { elements: api.getSceneElementsIncludingDeleted(), appState: paper.saved(api.getAppState()), files: portableFiles(api.getFiles()) };
}

function notice(message, { copy = false, reload = false } = {}) {
  $('#workbenchNoticeText').textContent = message;
  $('#workbenchNotice').hidden = false;
  $('#workbenchSaveCopy').hidden = !copy;
  $('#workbenchReload').hidden = !reload;
}

function checkOwner() {
  if (readWorkspaceOwner(readSession()) === owner && !blocked) return true;
  blocked = true;
  sharedClient?.dispose();
  stopSharedWatch?.();
  clearTimeout(saveTimer);
  api?.updateScene({ appState: { viewModeEnabled: true } });
  root.dataset.ownerChanged = 'true';
  closePanel();
  title.value = '';
  document.querySelectorAll('.workbench-header button, .workbench-header input').forEach((control) => { control.disabled = true; });
  status.textContent = '账号已变化';
  notice('账号已切换。原账号的画布已隐藏，重新打开后进入当前账号的画板。', { reload: true });
  return false;
}

function setBoardUrl() {
  const url = new URL(location.href);
  url.searchParams.set('board', board.id);
  url.searchParams.delete('create');
  url.searchParams.delete('tool');
  if (sharedState) url.searchParams.set('project', sharedState.status().id);
  else if (board.sharedProject?.id) url.searchParams.set('project', board.sharedProject.id);
  else url.searchParams.delete('project');
  history.replaceState(null, '', url);
}

function sceneSnapshot() {
  if (blocked) throw new Error('账号已切换，请重新打开当前账号的画板。');
  return normalizeScene(api ? liveScene() : currentScene);
}

// A temporary, isolated canvas. Only a flattened PNG crosses the submission boundary.
async function exportIllustration() {
  if (!api || !checkOwner()) throw new Error('画布尚未就绪或账号已切换。');
  if (panel === 'math' || panel === 'formula') throw new Error('请先把公式或图形插入画布，或关闭编辑面板。');
  const scene = sceneSnapshot();
  scene.elements = scene.elements.filter(element => !element.isDeleted);
  if (!scene.elements.length) throw new Error('请先在画布上绘图。');
  const used = new Set(scene.elements.map(element => element.fileId).filter(Boolean));
  scene.files = Object.fromEntries(Object.entries(scene.files).filter(([key]) => used.has(key)));
  if ([...used].some(id => !scene.files[id])) throw new Error('有图片尚未加载完成，请稍后重试。');
  for (const maxWidthOrHeight of [1200, 900, 600]) {
    const canvas = await exportToCanvas({
      elements: scene.elements, files: scene.files,
      appState: { ...scene.appState, exportBackground: true, viewBackgroundColor: '#ffffff', exportWithDarkMode: false },
      maxWidthOrHeight, exportPadding: 24,
    });
    const image = canvas.toDataURL('image/png');
    if (image.startsWith('data:image/png;base64,') && image.length <= 1398000) return { image, scene };
  }
  throw new Error('图形过大，请拆成两幅插图。');
}

async function saveNow() {
  if (forSolution) { dirty = false; return checkOwner(); }
  clearTimeout(saveTimer);
  if (!checkOwner() || !storage) return false;
  if (saving) { await saving; return dirty ? saveNow() : true; }
  if (!dirty) return true;
  let scene;
  try { scene = sceneSnapshot(); }
  catch (error) { notice(error.message); status.textContent = '尚未保存'; return false; }
  const savedTitle = title.value.trim() || '未命名画板';
  const fingerprint = sceneFingerprint(scene, savedTitle);
  updateSharedDraft(scene);
  status.textContent = '正在保存到本机…';
  saving = storage.save({ id: board.id, title: savedTitle, scene, expectedRevision: board.revision, sharedProject: sharedReference() }).then((record) => {
    if (record.id !== board.id || !checkOwner()) return false;
    board = record;
    lastSaved = fingerprint;
    currentScene = scene;
    dirty = sceneFingerprint(liveScene(), title.value.trim() || '未命名画板') !== lastSaved;
    if (!blocked) status.textContent = dirty ? '正在整理更改…' : '已保存到本机';
    root.dataset.savedRevision = String(record.revision);
    updateSharedUi();
    return true;
  }).catch((error) => {
    status.textContent = '尚未保存';
    notice(error.message || '保存失败，画布仍在页面中，请导出备份后重试。', { copy: error.code === 'revision_conflict' });
    return false;
  });
  const result = await saving;
  saving = null;
  if (result && dirty) scheduleSave();
  return result;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  if (!blocked) saveTimer = setTimeout(() => { void saveNow(); }, 650);
}

function sceneChanged(elements, appState, files) {
  if (forSolution || replacing || blocked) return;
  paper.controls(appState.viewModeEnabled);
  currentScene = { elements, appState: paper.saved(appState), files };
  try {
    const fingerprint = sceneFingerprint(currentScene, title.value.trim() || '未命名画板');
    dirty = fingerprint !== lastSaved;
  } catch { dirty = true; }
  if (dirty) { status.textContent = '正在整理更改…'; scheduleSave(); }
  updateSharedUi();
  const selected = elements.filter((element) => !element.isDeleted && appState.selectedElementIds?.[element.id]);
  const math = singlePlot(selected);
  $('#editMathSelection').hidden = !math || appState.viewModeEnabled || selected.some(e=>e.locked);
  const formula = math?.customData.shuli.kind === 'formula';
  const editLabel = formula ? '编辑公式' : math?.customData.shuli.kind==='surface' ? '调整三维图' : '编辑图形';
  if ($('#editMathSelection').textContent !== editLabel) $('#editMathSelection').textContent = editLabel;
  const source = selected.find((element) => element.customData?.shuli?.kind === 'clip');
  $('#workbenchSelectionStatus').textContent = math?.customData.shuli.kind==='surface' ? 'Alt 拖动旋转 · 双击编辑' : math ? '双击或 Ctrl + 右键编辑' + (formula ? '公式' : '数学图形') + ' · Ctrl 拖动对齐' : source ? '裁片已选中 · 素材面板中可回到出处' : '按住 Ctrl 拖动对齐 · 空格拖动平移 · Ctrl+滚轮缩放 · Ctrl+Z 撤销';
}

function emptyScene() {
  return { elements: [], files: {}, appState: { viewBackgroundColor: '#fafbfd', currentItemStrokeColor: '#263747', currentItemFontFamily: 2, currentItemRoughness: 0, gridSize: null, scrollX: 0, scrollY: 0, zoom: { value: 1 } } };
}

function applyScene(record) {
  const nextScene = normalizeScene(record.scene);
  const restored = api && restoreBoard(nextScene);
  sharedOpenTicket += 1;
  clearTimeout(saveTimer);
  leaveShared();
  replacing = true;
  board = record;
  currentScene = nextScene;
  title.value = record.title;
  if (api) {
    api.resetScene();
    api.addFiles(Object.values(formulaViewFiles(restored,adaptFormulaView)));
    api.updateScene({ elements: restored.elements, appState: { ...restored.appState, selectedElementIds: {}, viewModeEnabled: Boolean(record.sharedProject) }, captureUpdate: CaptureUpdateAction.NEVER });
    api.history.clear();
  }
  lastSaved = sceneFingerprint(currentScene, record.title);
  dirty = false;
  editingFunctionId = null;
  title.readOnly = Boolean(record.sharedProject);
  status.textContent = record.revision ? '已保存到本机' : '等待本机保存';
  if (!forSolution) setBoardUrl();
  replacing = false;
}

async function makeNew({ scene = emptyScene(), newTitle = '未命名画板', saveCurrent = true } = {}) {
  if (!checkOwner()) return;
  const ticket = ++sharedOpenTicket;
  if (saveCurrent && (!(await saveNow()) || dirty)) { notice('当前画板尚未完全保存，请稍候或先导出备份，再切换画板。'); return; }
  if (ticket !== sharedOpenTicket || !checkOwner()) return;
  applyScene({ id: uid('board'), title: newTitle, scene, revision: 0 });
  dirty = true;
  await saveNow();
  closePanel();
}

function closePanel() {
  // Excalidraw scopes keyboard events to its root. Restore them after editing.
  const returnFocus = panel === 'paper' || panel === 'math' || panel === 'formula';
  if (panel === 'formula') formulaEditor.close();
  document.querySelectorAll('.workbench-panel').forEach((element) => { element.hidden = true; });
  document.querySelectorAll('[data-workbench-panel]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
  panel = '';
  if (returnFocus) $('#workbenchCanvas .excalidraw[tabindex]')?.focus({ preventScroll: true });
}

async function openPanel(name, picked = null) {
  if (panel === name) { closePanel(); return; }
  if (name === 'formula' && (!api || !canEditCanvas())) return;
  closePanel(); panel = name;
  const selector = `#workbench${name[0].toUpperCase()}${name.slice(1)}`;
  $(selector).hidden = false;
  document.querySelector(`[data-workbench-panel="${name}"]`)?.setAttribute('aria-expanded', 'true');
  if (name === 'boards') await renderBoards();
  if (name === 'paper') {
    paper.controls(!api || api.getAppState().viewModeEnabled || readLocked);
    $('#workbenchPaper [data-close-panel]').focus({ preventScroll: true });
  }
  if (name === 'materials') await renderMaterials();
  if (name === 'math') { readSelectedFunction(picked); }
  if (name === 'formula') {
    const ids = api.getAppState().selectedElementIds;
    const choice = picked || singlePlot(api.getSceneElements().filter(e=>ids?.[e.id]));
    formulaEditor.open(choice?.customData.shuli.kind==='formula' && !choice.locked ? choice : null);
  }
  if (name === 'shared') await renderSharedPanel();
}

async function renderBoards() {
  $('#workbenchOwner').textContent = owner === 'guest' ? '本机访客空间' : `${readSession()?.email || '当前账号'} · 本机空间`;
  const list = $('#workbenchBoardList');
  list.replaceChildren();
  for (const record of await storage.list()) {
    const button = document.createElement('button'); button.type = 'button';
    button.setAttribute('aria-current', String(record.id === board.id));
    const label = document.createElement('span'); label.textContent = record.title;
    const meta = document.createElement('small'); meta.textContent = `${new Date(record.updatedAt).toLocaleString('zh-CN')} · ${(record.byteSize / 1024).toFixed(1)} KB`;
    button.append(label, meta);
    button.addEventListener('click', async () => {
      if (!checkOwner()) return;
      const ticket = ++sharedOpenTicket;
      if (!(await saveNow()) || dirty) { notice('当前画板尚未完全保存，已保留在页面中，请稍候或先导出备份。'); return; }
      const stored = await storage.load(record.id);
      if (ticket !== sharedOpenTicket || dirty || saving || !checkOwner()) return;
      if (stored) { applyScene(stored); closePanel(); if (stored.sharedProject?.id) await openSharedProject(stored.sharedProject.id, { startupRecord: stored }); }
    });
    list.append(button);
  }
}

function canvasCenter(width, height) {
  const state = api.getAppState(); const zoom = state.zoom.value || 1;
  return { x: state.width / (2 * zoom) - state.scrollX - width / 2, y: state.height / (2 * zoom) - state.scrollY - height / 2 };
}

function canEditCanvas() {
  if (!checkOwner() || readLocked) return false;
  if (board.sharedProject && !sharedState || sharedState && (!sharedVerified || sharedState.status().role === 'viewer')) {
    notice('此工程当前只能查看。可以另存为私人画板后继续修改。');
    return false;
  }
  return true;
}

function insertElements(elements, fitToContent = true) {
  if (!canEditCanvas()) return;
  api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), ...elements], appState: { selectedElementIds: Object.fromEntries(elements.map((element) => [element.id, true])), activeTool: { ...api.getAppState().activeTool, type: 'selection', locked: false } }, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  api.scrollToContent(elements, { fitToContent, animate: false });
}

async function blobDataUrl(blob) {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
}

async function insertClip(clip) {
  if (!canEditCanvas()) return;
  const ticket = sharedOpenTicket;
  try {
    if (clip.snapshotBlob.size > MAX_BOARD_BYTES * .7) throw new RangeError('裁片体积过大，请缩小裁取范围后重试。');
    const dataURL = await blobDataUrl(clip.snapshotBlob);
    if (ticket !== sharedOpenTicket || !canEditCanvas()) return;
    const fileId = uid('clip');
    const pixelWidth = Number(clip.pixelSize?.width) || 600;
    const pixelHeight = Number(clip.pixelSize?.height) || 400;
    const ratio = Math.min(1, 540 / pixelWidth, 440 / pixelHeight);
    const width = pixelWidth * ratio; const height = pixelHeight * ratio;
    const source = { sourceClipId: clip.id, sourceMaterialId: clip.sourceDocumentId, sourceLocator: clip.sourceLocator, sourceBlockIds: clip.sourceBlockIds || [], title: clip.title };
    const elements = convertToExcalidrawElements([{ type: 'image', id: uid('image'), ...canvasCenter(width, height), width, height, fileId, status: 'saved', scale: [1, 1], customData: { shuli: { kind: 'clip', schemaVersion: 1, ...source } }, link: safeSourceHref(clip.sourceLocator?.href) || null }], { regenerateIds: false });
    api.addFiles([{ id: fileId, dataURL, mimeType: clip.snapshotBlob.type || 'image/png', created: Date.now(), lastRetrieved: Date.now() }]);
    insertElements(elements);
    await saveNow(); closePanel();
  } catch (error) { notice(error.message || '无法插入此裁片，原素材仍保留在素材库中。'); }
}

async function renderMaterials() {
  const list = $('#workbenchMaterialList');
  materialUrls.forEach((url) => URL.revokeObjectURL(url)); materialUrls = [];
  list.replaceChildren();
  try { clips = await readLocalClips({ ownerId: owner }); if (!checkOwner()) return; }
  catch { list.textContent = '无法读取本机素材，请重新打开阅读器后重试。'; return; }
  const needle = $('#workbenchMaterialSearch').value.trim().toLocaleLowerCase();
  const filtered = clips.filter((clip) => !needle || `${clip.title} ${clip.subjectId} ${clip.chapter} ${clip.tags.join(' ')}`.toLocaleLowerCase().includes(needle));
  if (!filtered.length) {
    const empty = document.createElement('p'); empty.className = 'workbench-muted';
    empty.textContent = needle ? '没有匹配的本机裁片。' : '还没有本机裁片。在资料阅读器中用裁纸刀摘取内容，再回到这里插入。';
    list.append(empty); return;
  }
  const requested = query.get('clip') || query.get('highlight');
  filtered.sort((a, b) => Number(b.id === requested) - Number(a.id === requested));
  filtered.forEach((clip) => {
    const card = document.createElement('article'); card.className = 'workbench-material-card';
    if (clip.id === requested) card.dataset.requested = 'true';
    const image = document.createElement('img'); const url = URL.createObjectURL(clip.thumbnailBlob || clip.snapshotBlob); materialUrls.push(url);
    image.src = url; image.alt = `${clip.title}的裁片预览`; image.loading = 'lazy';
    const heading = document.createElement('h2'); heading.textContent = clip.title;
    const actions = document.createElement('div');
    const source = document.createElement('a'); source.textContent = '回到出处'; source.href = safeSourceHref(clip.sourceLocator?.href) || './index.html#map'; source.target = '_blank'; source.rel = 'noopener';
    const insert = document.createElement('button'); insert.type = 'button'; insert.textContent = '插入画布'; insert.addEventListener('click', () => { void insertClip(clip); });
    actions.append(source, insert); card.append(image, heading);
    if (!clip.ownerId) {
      const legacy = document.createElement('small'); legacy.className = 'workbench-muted';
      legacy.textContent = '历史本机裁片 · 未标记账号'; card.append(legacy);
    }
    card.append(actions); list.append(card);
  });
}

// Leave existing figures and handwritten work visible when comparing variants.
function diagramPlacement(width, height) {
  const origin = canvasCenter(width, height);
  const margin = 24;
  const edges = [];
  for (const e of api.getSceneElements()) {
    const halfWidth = (Math.abs(Math.cos(e.angle) * e.width) + Math.abs(Math.sin(e.angle) * e.height)) / 2;
    const halfHeight = (Math.abs(Math.sin(e.angle) * e.width) + Math.abs(Math.cos(e.angle) * e.height)) / 2;
    const cx = e.x + e.width / 2, cy = e.y + e.height / 2;
    if (cy + halfHeight + margin > origin.y && cy - halfHeight - margin < origin.y + height) {
      edges.push([cx - halfWidth, cx + halfWidth]);
    }
  }
  for (const [left, right] of edges.sort((a, b) => a[0] - b[0])) {
    if (left >= origin.x + width + margin) break;
    origin.x = Math.max(origin.x, right + margin);
  }
  return origin;
}

function commitSpatial(source, target, dataURL) {
  if (!canEditCanvas()) return;
  const original = target && api.getSceneElements().find(e=>e.id===target.id);
  if (target && (!original || original.locked || original.fileId!==target.fileId || original.version!==target.version || original.customData?.shuli?.kind!==source.kind)) {
    return { conflict: true };
  }
  const fileId = uid('spatial');
  const customData = { ...original?.customData, shuli: { kind:source.kind, source } };
  const formula = source.kind === 'formula';
  const dimensions = formula ? formulaDimensions(source,original) : {};
  const patch = { fileId, customData, status:'saved', ...dimensions };
  const { width=640, height=400 } = dimensions;
  const elements = original ? [newElementWith(original, patch)] : convertToExcalidrawElements([{
    type:'image', id:uid('diagram'), ...diagramPlacement(width,height), width,height,scale:[1,1],...patch,
  }], { regenerateIds:false });
  const [next] = elements;
  if (!next) throw new Error('未能创建图形，请重试。');
  api.addFiles([formulaView({ id:fileId, mimeType:'image/png', dataURL, created:Date.now() },formula && adaptFormulaView)]);
  if (original) {
    // Keep identity, layer order and rotation, even for duplicates.
    api.updateScene({ elements:api.getSceneElementsIncludingDeleted().map(e=>e.id===original.id ? next : e),
      appState:{ selectedElementIds:{[next.id]:true} }, captureUpdate:CaptureUpdateAction.IMMEDIATELY });
  } else insertElements(elements, !formula);
  dirty=true;
  closePanel();
  void saveNow();
}

function readSelectedFunction(picked) {
  const selectedIds = api.getAppState().selectedElementIds || {};
  const elements = api.getSceneElements();
  const choice = picked || singlePlot(elements.filter(e=>selectedIds[e.id]));
  const selected = choice && !choice.locked ? choice : null;
  const source = functionFromElement(selected);
  editingFunctionId = source?.id || null;
  editingMembers = source ? plotMembers(selected,elements).map(e=>({ id:e.id, version:e.version })) : [];
  plotEditor.load(source);
  $('#workbenchMathInsert').textContent = source ? '更新图形' : '插入图形';
  $('#workbenchMathNew').hidden = !source;
  $('#workbenchMathEditHint').textContent='更新时保留位置与尺寸';
  $('#workbenchMathEditHint').hidden = !source;
  spatialEditor.open(selected);
}

async function insertFunction(event) {
  event.preventDefault();
  if (!canEditCanvas()) return;
  const input = plotEditor.update(); if (!input) return;
  const editing = new Map(editingMembers.map(e=>[e.id,e.version]));
  const existing = editingFunctionId ? api.getSceneElements().filter(e=>editing.has(e.id)) : [];
  if(editingFunctionId && (existing.length!==editing.size || existing.some(e=>e.locked || e.version!==editing.get(e.id)))){
    $('#workbenchMathEditHint').textContent='原图已发生变化。可以把当前公式另存为新图。';
    $('#workbenchMathInsert').textContent='另存为新图';
    editingFunctionId=null;
    return;
  }
  let dimensions = { width: 640, height: 400, ...diagramPlacement(640, 400) };
  let angle = 0;
  if (existing.length) {
    const frame = existing.find(e => e.customData.shuli.role === 'bounds');
    const [x1, y1, x2, y2] = getCommonBounds(frame ? [frame] : existing);
    angle = frame?.angle || 0;
    dimensions = frame ? {x:frame.x,y:frame.y,width:frame.width,height:frame.height} : { x: x1, y: y1, width: Math.max(100, x2 - x1), height: Math.max(80, y2 - y1) };
  }
  const asset = buildFunctionAsset({ ...input, ...dimensions, ...(existing.length ? { id: existing[0].groupIds?.[0] || editingFunctionId } : {}) });
  // Excalidraw stores line vertices relative to their first point.
  const added = convertToExcalidrawElements(asset.elements.map(element => {
    const next = { ...element, id: uid('plot') };
    if (element.type !== 'line') return next;
    const [dx,dy] = element.points[0];
    next.points = element.points.map(([x,y]) => [x-dx, y-dy]);
    next.x += dx; next.y += dy;
    for (const [index, dimension] of ['width','height'].entries()) {
      const coordinates = next.points.map(p => p[index]);
      next[dimension] = Math.max(...coordinates) - Math.min(...coordinates);
    }
    return next;
  }), { regenerateIds: false });
  if (angle) {
    const cx=dimensions.x+dimensions.width/2, cy=dimensions.y+dimensions.height/2;
    for(let i=0;i<added.length;i++){
      const e=added[i],x=e.x+e.width/2-cx,y=e.y+e.height/2-cy;
      added[i]=newElementWith(e,{angle,x:cx+x*Math.cos(angle)-y*Math.sin(angle)-e.width/2,
        y:cy+x*Math.sin(angle)+y*Math.cos(angle)-e.height/2});
    }
  }
  if (existing.length) {
    const ids = new Set(existing.map((element) => element.id));
    api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted().map((element) => ids.has(element.id) ? newElementWith(element, { isDeleted: true }) : element), ...added], appState: { selectedElementIds: Object.fromEntries(added.map((element) => [element.id, true])) }, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  } else insertElements(added);
  editingFunctionId = asset.source.id;
  await saveNow(); closePanel();
}

function exportBoard() {
  if (!checkOwner()) return;
  try {
    const blob = new Blob([exportScene(sceneSnapshot())], { type: 'application/vnd.excalidraw+json' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `${(title.value || '未命名画板').replace(/[\\/:*?"<>|]/g, '_')}.excalidraw`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (error) { notice(error.message || '导出失败，请保留当前页面。'); }
}

async function importBoard(file) {
  if (!file || !checkOwner()) return;
  try {
    if (file.size > MAX_BOARD_BYTES) throw new RangeError('文件超过 32 MB，请在原工具中减少大图后重试。');
    const scene = normalizeScene(JSON.parse(await file.text()));
    await makeNew({ scene, newTitle: file.name.replace(/\.excalidraw$|\.json$/i, '') || '导入画板' });
  } catch (error) { notice(error instanceof SyntaxError ? '文件内容不是有效的画板 JSON，当前画板未改变。' : error.message); }
}

function leaveShared() {
  stopSharedWatch?.(); stopSharedWatch = null;
  readLocked = sharedRefreshing = refreshQueued = false;
  memberKey = '';
  $('#workbenchInviteStatus').textContent = '';
  $('#workbenchInviteEmail').value = '';
  sharedState = null; sharedProject = null; sharedVerified = false; sharedSaving = false; sharedMessage = '';
}

function sharedReference() {
  if (!sharedState) return board.sharedProject || null;
  const state = sharedState.status();
  return { id: state.id, revision: state.baseRevision, baseFingerprint: state.baseFingerprint, role: state.role, owner: sharedProject.owner, title: sharedProject.title };
}

function updateSharedDraft(scene = null) {
  if (!sharedState || sharedState.status().role === 'viewer') return;
  sharedState.edit(scene || sceneSnapshot());
}

function hasPendingSharedChanges() {
  if (!sharedState || !api || blocked) return false;
  const current = liveScene();
  return sharedSceneFingerprint(current) !== sharedState.status().baseFingerprint;
}

function updateSharedUi() {
  if (panel !== 'shared') return;
  if (!sharedState || !sharedProject) { $('#workbenchSharedCurrent').hidden = true; return; }
  const state = sharedState.status(); const pending = hasPendingSharedChanges();
  $('#workbenchSharedCurrent').hidden = false;
  $('#workbenchSharedCreateSection').hidden = true;
  $('#workbenchSharedTitle').textContent = sharedProject.title;
  const role = { owner: '创建者', editor: '可编辑', viewer: '仅查看' }[state.role];
  $('#workbenchSharedVersion').textContent = `工程 v${state.baseRevision} · ${role}${pending ? ' · 有待同步修改' : ''}`;
  $('#workbenchSharedSync').hidden = state.role === 'viewer';
  $('#workbenchSharedSync').disabled = !sharedVerified || sharedSaving || sharedRefreshing || !pending;
  $('#workbenchSharedRead').disabled = sharedSaving || sharedRefreshing;
  $('#workbenchSharedStatus').textContent = sharedMessage || (sharedSaving ? '正在同步工程…' : pending ? '更改先保留在本机，点击同步修改后共享。' : '工程已同步。收到新版本通知时，只有本机没有待同步修改才会更新画布。');
  $('#workbenchInviteForm').hidden = state.role !== 'owner' || !sharedVerified;
  const key = JSON.stringify([state.id, state.role, sharedVerified, sharedProject.members]);
  if (memberKey === key) return;
  memberKey = key;
  const members = $('#workbenchSharedMembers'); members.replaceChildren();
  for (const member of sharedProject.members || []) {
    const row = document.createElement('li'); const name = document.createElement('span'); const permission = document.createElement('span');
    name.textContent = member.email; permission.textContent = { owner: '创建者', editor: '可编辑', viewer: '仅查看' }[member.role] || member.role;
    row.append(name);
    if (state.role === 'owner' && sharedVerified && member.role !== 'owner') {
      const picker = document.createElement('select');
      picker.setAttribute('aria-label', member.email + ' 的权限');
      picker.add(new Option('仅查看', 'viewer'));
      picker.add(new Option('可编辑', 'editor'));
      picker.value = member.role;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = '移除';
      remove.setAttribute('aria-label', '移除 ' + member.email);
      const target = sharedState;
      const change = async role => {
        if (target !== sharedState || !checkOwner()) return;
        picker.disabled = remove.disabled = true;
        try {
          const { project } = await sharedClient.changeMember(state.id, member.email, role);
          if (target !== sharedState || !checkOwner()) return;
          sharedProject.members = project.members;
          updateSharedUi();
        } catch (error) {
          if (target === sharedState) { picker.value = member.role; notice(error.message); }
        } finally { picker.disabled = remove.disabled = false; }
      };
      picker.onchange = () => void change(picker.value);
      remove.onclick = () => { if (confirm('移除 ' + member.email + ' 的工程访问权限？')) void change(null); };
      row.append(picker, remove);
    } else row.append(permission);
    members.append(row);
  }
}

async function renderSharedPanel() {
  $('#workbenchSharedConnected').hidden = !sharedClient.available();
  if (!sharedClient.available()) {
    $('#workbenchSharedStatus').textContent = window.SHULI_SITE_CONFIG?.useApi === true ? '请先登录内部账号，再打开共建工程。' : '共建服务未连接。当前可使用本机保存、导入和导出。';
    return;
  }
  $('#workbenchSharedCreateSection').hidden = Boolean(sharedState);
  if (!sharedState) $('#workbenchSharedStatus').textContent = '共建工程只向受邀成员开放。邀请需要对方接受后生效。';
  updateSharedUi();
  try {
    const [projectsResult, invitationsResult] = await Promise.all([sharedClient.list(), sharedClient.invitations()]);
    if (!checkOwner()) return;
    const list = $('#workbenchSharedList'); list.replaceChildren();
    for (const project of projectsResult.projects || []) {
      const button = document.createElement('button'); button.type = 'button';
      const label = document.createElement('span'); label.textContent = project.title;
      const meta = document.createElement('small'); meta.textContent = `v${project.revision} · ${{ owner: '创建者', editor: '可编辑', viewer: '仅查看' }[project.role] || '工程成员'}`;
      button.append(label, meta); button.addEventListener('click', () => { void openSharedProject(project.id); }); list.append(button);
    }
    if (!list.childElementCount) list.textContent = '还没有共建工程。';
    const invitations = $('#workbenchInvitationList'); invitations.replaceChildren();
    for (const invitation of invitationsResult.invitations || []) {
      const button = document.createElement('button'); button.type = 'button';
      const label = document.createElement('span'); label.textContent = `接受邀请 · ${invitation.title}`;
      const meta = document.createElement('small'); meta.textContent = `${invitation.owner} · ${invitation.role === 'editor' ? '可编辑' : '仅查看'}`;
      button.append(label, meta); button.addEventListener('click', async () => {
        button.disabled = true;
        try { const { project } = await sharedClient.accept(invitation.id); await openSharedProject(project.id); await renderSharedPanel(); }
        catch (error) { notice(error.message); button.disabled = false; }
      }); invitations.append(button);
    }
    if (!invitations.childElementCount) invitations.textContent = '没有待接受的邀请。';
  } catch (error) { $('#workbenchSharedStatus').textContent = error.message; }
}

async function applySharedScene(scene, { preserveViewport = false } = {}) {
  replacing = true;
  const view = api.getAppState();
  const restored = restoreBoard(scene);
  if (preserveViewport) paper.scroll(view.scrollX, view.scrollY, view.zoom);
  api.resetScene(); api.addFiles(Object.values(formulaViewFiles(restored,adaptFormulaView)));
  api.updateScene({ elements: restored.elements, appState: { ...restored.appState, ...(preserveViewport ? { scrollX: view.scrollX, scrollY: view.scrollY, zoom: view.zoom } : {}), selectedElementIds: {}, viewModeEnabled: readLocked || !sharedVerified || sharedState.status().role === 'viewer' }, captureUpdate: CaptureUpdateAction.NEVER });
  api.history.clear();
  currentScene = scene;
  replacing = false;
  dirty = true;
  await saveNow();
}

function watchSharedProject() {
  stopSharedWatch?.();
  const watching = sharedState;
  stopSharedWatch = sharedClient.watch(watching.status().id, {
    onRevision: async (event) => {
      // Membership changes intentionally keep the content revision unchanged.
      if (sharedState !== watching || event.revision < watching.status().baseRevision) return;
      if (sharedSaving || sharedRefreshing) { refreshQueued = true; return; }
      await readSharedProject(false);
    },
    onError: async () => {
      if (sharedState !== watching || blocked) return;
      try {
        await sharedClient.load(watching.status().id);
        if (sharedState !== watching || !checkOwner()) return;
        sharedMessage = '更新通知连接已关闭，可主动读取工程版本。';
      }
      catch (error) {
        if (sharedState !== watching || !checkOwner()) return;
        sharedVerified = false;
        api.updateScene({ appState: { viewModeEnabled: true } });
        sharedMessage = error.message;
      }
      updateSharedUi();
    },
  });
}

async function openSharedProject(id, { startupRecord = null } = {}) {
  if (!checkOwner()) return;
  if (!sharedClient.available()) {
    sharedMessage = '共建服务未连接。本机缓存仅供查看，可另存为私人画板。';
    notice(sharedMessage);
    return;
  }
  let ticket = ++sharedOpenTicket;
  try {
    if (!(await saveNow()) || dirty) { notice('当前画板尚未完全保存，已保留在页面中，请稍候或先导出备份。'); return; }
    if (ticket !== sharedOpenTicket || !checkOwner()) return;
    const { project } = await sharedClient.load(id);
    if (!checkOwner() || ticket !== sharedOpenTicket) return;
    if (!(await saveNow()) || dirty || ticket !== sharedOpenTicket) { notice('画板仍在更改，已保留当前内容，请保存后重新打开工程。'); return; }
    const cached = selectProjectCache(id, await storage.load(`shared-${id}`), startupRecord);
    if (ticket !== sharedOpenTicket || !checkOwner() || dirty || saving) return;
    const recovered = cached?.sharedProject?.id === id ? { baseRevision: cached.sharedProject.revision, baseFingerprint: cached.sharedProject.baseFingerprint, scene: cached.scene } : null;
    const localPending = recovered && hasLocalDraft(cached.scene, recovered.baseFingerprint);
    const target = createSharedSceneState(project, localPending ? recovered : null);
    applyScene({ id: `shared-${id}`, title: project.title, scene: target.snapshot().scene, revision: cached?.revision || 0, sharedProject: { id } });
    ticket = sharedOpenTicket;
    sharedProject = project;
    sharedState = target;
    sharedVerified = true;
    const outcome = sharedState.receive(project);
    sharedMessage = outcome.conflict ? '工程已有新版本。本机恢复稿已保留，可同步前比较，或另存为私人画板后读取工程。' : localPending ? '已恢复本机待同步修改，请主动同步到工程。' : '';
    title.value = project.title; title.readOnly = true;
    board.sharedProject = sharedReference();
    api.updateScene({ appState: { viewModeEnabled: project.role === 'viewer' } });
    dirty = true;
    await saveNow();
    if (sharedState !== target || !checkOwner()) return;
    setBoardUrl(); updateSharedUi(); watchSharedProject();
    closePanel();
  } catch (error) {
    if (ticket !== sharedOpenTicket || !checkOwner()) return;
    if (startupRecord?.sharedProject?.id === id) {
      sharedVerified = false; api.updateScene({ appState: { viewModeEnabled: true } });
      notice(`${error.message} 本机缓存保留为只读，可通过导出备份。`);
    } else notice(error.message);
  }
}

async function createSharedProject() {
  if (!checkOwner() || !sharedClient.available()) return;
  const ticket = sharedOpenTicket;
  const button = $('#workbenchSharedCreate'); button.disabled = true;
  try {
    if (!(await saveNow()) || ticket !== sharedOpenTicket || !checkOwner()) return;
    const { project } = await sharedClient.create(title.value || '未命名工程', sceneSnapshot());
    if (ticket === sharedOpenTicket && checkOwner()) await openSharedProject(project.id);
  } catch (error) { notice(error.message); }
  finally { button.disabled = false; }
}

async function syncSharedProject() {
  if (!sharedState || !canEditCanvas() || sharedSaving || sharedRefreshing) return;
  const target = sharedState;
  if (!(await saveNow())) return;
  if (sharedState !== target || sharedSaving || sharedRefreshing || !canEditCanvas()) return;
  updateSharedDraft();
  const sent = target.snapshot();
  sharedSaving = true; sharedMessage = ''; updateSharedUi();
  try {
    const { project } = await sharedClient.save(target.status().id, sent.baseRevision, sent.scene);
    if (sharedState !== target || !checkOwner()) return;
    updateSharedDraft();
    target.acknowledge(project, sent.fingerprint);
    sharedProject = project; sharedVerified = true;
    dirty = true; await saveNow();
  } catch (error) {
    if (sharedState !== target) return;
    updateSharedDraft();
    if (error.current) target.receive(error.current);
    if ([401, 403, 404].includes(error.status)) { sharedVerified = false; api.updateScene({ appState: { viewModeEnabled: true } }); }
    sharedMessage = error.message; notice(error.message);
  } finally { if (sharedState === target) { sharedSaving = false; finishSharedUpdate(); } }
}

function finishSharedUpdate() {
  updateSharedUi();
  if (refreshQueued && !blocked && !sharedSaving && !sharedRefreshing) {
    refreshQueued = false;
    void readSharedProject();
  }
}

async function readSharedProject(discardLocal = false) {
  if (!sharedState || sharedRefreshing || sharedSaving || !checkOwner()) return;
  const target = sharedState;
  const ticket = sharedOpenTicket;
  const isCurrent = () => target === sharedState && ticket === sharedOpenTicket && checkOwner();
  sharedRefreshing = true;
  updateSharedUi();
  try {
    const outcome = await protectRemoteRead({
      isCurrent,
      setLocked(locked) {
        if (target !== sharedState || blocked || !discardLocal) return;
        readLocked = locked;
        api.updateScene({ appState: { viewModeEnabled: locked || !sharedVerified || target.status().role === 'viewer' } });
      },
      readRemote: async () => {
        const { project } = await sharedClient.load(target.status().id);
        if (isCurrent() && saving) await saving;
        return project;
      },
      snapshot: sceneSnapshot,
      shouldBackup: () => discardLocal && hasPendingSharedChanges(),
      saveRecovery: scene => storage.save({ id: uid('recovery'), title: title.value + '（本机恢复稿）', scene, expectedRevision: 0 }),
      apply: async (project, backedUp) => {
        updateSharedDraft();
        const previous = target.status();
        const result = target.receive(project, { discardLocal });
        if (result.stale) return;
        sharedProject = project;
        sharedVerified = true;
        if (project.role !== previous.role) api.updateScene({ appState: { viewModeEnabled: readLocked || project.role === 'viewer' } });
        if (result.applied && (backedUp || project.revision !== previous.baseRevision)) {
          sharedMessage = backedUp ? '已读取工程版本，本机修改另存为恢复稿，可在“我的画板”中打开。' : '';
          await applySharedScene(project.scene, { preserveViewport: true });
        } else if (result.conflict) sharedMessage = '工程有新版本，本机修改已保留。可另存为私人画板，或主动读取工程版本。';
      },
    });
    if (outcome.lateChange && isCurrent()) sharedMessage = '保存恢复稿时画布发生了变化，已保留最新修改，请重新读取工程版本。';
  } catch (error) {
    if (!isCurrent()) return;
    if ([401, 403, 404].includes(error.status)) {
      sharedVerified = false;
      api.updateScene({ appState: { viewModeEnabled: true } });
    }
    sharedMessage = error.message;
  } finally {
    if (sharedState === target) { sharedRefreshing = false; finishSharedUpdate(); }
  }
}

async function copySharedPrivate() {
  if (!checkOwner()) return;
  if (saving) await saving;
  const scene = sceneSnapshot();
  await makeNew({ scene, newTitle: `${title.value || '画板'}（私人副本）`, saveCurrent: false });
}

function bindMathShortcuts() {
  const host = $('#workbenchCanvas');
  // Handle the gesture before Excalidraw starts its context menu or image crop.
  const target = event => {
    if(!api || blocked || panel || event.target.tagName!=='CANVAS')return null;
    const state=api.getAppState();
    if(state.viewModeEnabled || state.editingTextElement)return null;
    return mathAt(api.getSceneElements(),viewportCoordsToSceneCoords(event,state),state.zoom.value);
  };
  const stop = e=>{e.preventDefault();e.stopImmediatePropagation();};
  const edit = picked=>{
    if(!picked || !canEditCanvas())return;
    const members=plotMembers(picked,api.getSceneElements());
    if(members.some(e=>e.locked))return;
    api.updateScene({appState:{selectedElementIds:Object.fromEntries(members.map(e=>[e.id,true])),
      selectedGroupIds:{},croppingElementId:null,isCropping:false,contextMenu:null},
      captureUpdate:CaptureUpdateAction.NEVER});
    void openPanel(picked.customData.shuli.kind==='formula'?'formula':'math',picked);
  };
  $('#editMathSelection').onclick=()=>{
    if(panel==='math'||panel==='formula')return;
    const selected=api.getAppState().selectedElementIds;
    edit(singlePlot(api.getSceneElements().filter(e=>selected[e.id])));
  };
  bindBoardOrbit(host,{target,state:()=>api.getAppState(),commit:commitSpatial,notice,
    allow:()=>!panel&&!blocked&&!api.getAppState().viewModeEnabled&&canEditCanvas()});
  const modified=e=>e.ctrlKey||e.metaKey;
  host.addEventListener('pointerdown',e=>{
    if(e.button===2 && modified(e) && target(e))stop(e);
  },true);
  host.addEventListener('contextmenu',e=>{
    if(!modified(e))return;
    const picked=target(e);
    if(picked){stop(e);edit(picked);}
  },true);
  host.addEventListener('dblclick',e=>{
    if(e.button!==0||api?.getAppState().activeTool.type!=='selection')return;
    const picked=target(e);
    if(picked){stop(e);edit(picked);}
  },true);
}

function bindEvents() {
  bindMathShortcuts();
  document.querySelectorAll('[data-workbench-panel]').forEach((button) => button.addEventListener('click', () => { void openPanel(button.dataset.workbenchPanel); }));
  document.querySelectorAll('[data-close-panel]').forEach((button) => button.addEventListener('click', closePanel));
  title.addEventListener('input', () => { dirty = true; scheduleSave(); });
  $('#workbenchSave').addEventListener('click', () => { void saveNow(); });
  $('#workbenchNew').addEventListener('click', () => { void makeNew(); });
  $('#workbenchExport').addEventListener('click', exportBoard);
  $('#workbenchSharedCreate').addEventListener('click', () => { void createSharedProject(); });
  $('#workbenchSharedSync').addEventListener('click', () => { void syncSharedProject(); });
  $('#workbenchSharedRead').addEventListener('click', () => { void readSharedProject(true); });
  $('#workbenchSharedPrivate').addEventListener('click', () => { void copySharedPrivate(); });
  $('#workbenchSharedRefresh').addEventListener('click', () => { void renderSharedPanel(); });
  $('#workbenchInviteForm').addEventListener('submit', async (event) => {
    event.preventDefault(); if (!sharedState || !checkOwner() || sharedState.status().role !== 'owner') return;
    const submit = $('#workbenchInviteForm button'); submit.disabled = true;
    try {
      const { invitation } = await sharedClient.invite(sharedState.status().id, $('#workbenchInviteEmail').value.trim(), $('#workbenchInviteRole').value);
      $('#workbenchInviteStatus').textContent = `邀请已创建，等待 ${invitation.email} 接受。`;
      $('#workbenchInviteEmail').value = '';
    } catch (error) { $('#workbenchInviteStatus').textContent = error.message; }
    finally { submit.disabled = false; }
  });
  $('#workbenchImport').addEventListener('change', (event) => { void importBoard(event.target.files?.[0]); event.target.value = ''; });
  $('#workbenchMaterialSearch').addEventListener('input', () => { void renderMaterials(); });
  $('#workbenchMathForm').addEventListener('submit', (event) => { void insertFunction(event); });
  $('#workbenchMathNew').addEventListener('click', () => {
    plotEditor.load(null);
    editingFunctionId = null; $('#workbenchMathInsert').textContent = '插入图形'; $('#workbenchMathNew').hidden = true; $('#workbenchMathEditHint').hidden = true;
  });
  $('#workbenchNoticeDismiss').addEventListener('click', () => { if (!blocked) $('#workbenchNotice').hidden = true; });
  $('#workbenchReload').addEventListener('click', () => location.reload());
  $('#workbenchSaveCopy').addEventListener('click', async () => {
    if (!checkOwner()) return;
    if (saving) await saving;
    const scene = sceneSnapshot();
    await makeNew({ scene, newTitle: `${title.value || '未命名画板'}（恢复副本）`, saveCurrent: false });
    if (!dirty) $('#workbenchNotice').hidden = true;
  });
  window.addEventListener('storage', (event) => { if (event.key === 'mathStudySession') checkOwner(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void saveNow(); else checkOwner(); });
  window.addEventListener('beforeunload', (event) => { if (!forSolution && dirty && !blocked) { event.preventDefault(); event.returnValue = ''; } });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void saveNow(); }
    if (event.key === 'Escape' && panel) { closePanel(); api?.setActiveTool({ type: 'selection' }); }
  });
}

async function start() {
  const config = window.SHULI_SITE_CONFIG || {};
  sharedClient = createSharedProjectsClient({ useApi: config.useApi === true, apiBase: config.apiBase || '', getSession: readSession });
  if (!forSolution) storage = await createWorkbenchStorage({ ownerId: owner });
  const requestedId = query.get('board');
  const projectId = query.get('project');
  const requested = requestedId && !projectId ? await storage.load(requestedId) : null;
  const recent = !requestedId && !projectId && !query.has('create') ? (await storage.list())[0] : null;
  const loaded = projectId
    ? selectProjectCache(projectId, await storage.load('shared-' + projectId))
    : requested || (recent ? await storage.load(recent.id) : null);
  if (!checkOwner()) return;
  if (requestedId && !projectId && !requested) notice('当前账号没有此本机画板，已为你打开新的画板。');
  applyScene(loaded || { id: uid('board'), title: '未命名画板', scene: forSolution && window.frameElement.solutionScene || emptyScene(), revision: 0 });
  if (projectId && !loaded) {
    const url = new URL(location.href);
    url.searchParams.set('project', projectId);
    url.searchParams.delete('board');
    history.replaceState(null, '', url);
  }
  const ready = (instance) => {
    api = instance; root.dataset.ready = 'true';
    installWorkbenchAlignment($('#workbenchCanvas'), instance);
    if (forSolution) {
      if (currentScene.elements.length) requestAnimationFrame(() => api.scrollToContent(api.getSceneElements(), { fitToContent: true, animate: false }));
      window.frameElement.dispatchEvent(new Event('solution-ready'));
      return;
    }
    const projectId = query.get('project') || loaded?.sharedProject?.id;
    if (!loaded && !query.get('project')) { dirty = true; scheduleSave(); }
    if (query.get('panel') === 'materials' || query.get('clip')) void openPanel('materials');
    else if (!projectId && !loaded?.sharedProject && ['surface','geometry','construction','triangle','polar','implicit','region','formula'].includes(query.get('tool'))) {
      requestAnimationFrame(()=>{
        if (blocked) return;
        const tool=query.get('tool');
        if(tool==='formula')return void openPanel('formula');
        void openPanel('math');
        if(tool==='surface') spatialEditor.openSurface(query.get('lesson'));
        else if(tool==='implicit')spatialEditor.openImplicit();
        else spatialEditor.select(tool==='geometry'?'construction':tool==='triangle'?'geometry':tool);
      });
    }
    if (projectId) void openSharedProject(projectId, { startupRecord: loaded });
  };
  const canvasRoot = createRoot($('#workbenchCanvas'));
  const initialData = restoreBoard(currentScene);
  initialData.files=formulaViewFiles(initialData,adaptFormulaView);
  initialData.appState.viewModeEnabled = Boolean(loaded?.sharedProject || query.get('project'));
  const canvasProps = {
    initialData, excalidrawAPI: ready, onChange: sceneChanged, onScrollChange: paper.scroll,
    langCode: 'zh-CN', autoFocus: true, objectsSnapModeEnabled: false,
    validateEmbeddable: () => false,
    UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false, changeViewBackgroundColor: false } },
  };
  function renderTheme() {
    const theme = activeTheme();
    $('#workbenchTheme').setAttribute('aria-label', theme === 'dark' ? '切换浅色模式' : '切换深色模式');
    paper.controls();
    if (!panel && document.activeElement === $('#workbenchTheme')) {
      $('#workbenchCanvas .excalidraw[tabindex]')?.focus({ preventScroll: true });
    }
    canvasRoot.render(React.createElement(Excalidraw, { ...canvasProps, name: board.title, theme }));
  }
  document.addEventListener('shuli:themechange', renderTheme);
  renderTheme();
  bindEvents();
  window.ShuliWorkbench = Object.freeze({ ...(forSolution ? { exportIllustration } : {}), snapshot: sceneSnapshot, save: saveNow, currentBoard: () => ({ id: board.id, title: board.title, revision: board.revision }), selectedElements: () => api?.getSceneElements().filter((element) => api.getAppState().selectedElementIds?.[element.id]) || [] });
}

start().catch((error) => {
  status.textContent = '画布未打开';
  notice(error.message || '本机存储暂不可用，请使用正常浏览窗口重新打开。');
  $('#workbenchCanvas').replaceChildren(Object.assign(document.createElement('p'), { className: 'workbench-loading', textContent: '无法打开工作台。已有笔记未被修改，可返回学习宇宙继续阅读。' }));
});
