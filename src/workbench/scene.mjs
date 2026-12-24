import { normalizePaper } from './paper.mjs';

export const WORKBENCH_SCHEMA_VERSION = 1;
export const MAX_BOARD_BYTES = 32 * 1024 * 1024;
const ELEMENT_TYPES = new Set(['rectangle', 'diamond', 'ellipse', 'line', 'arrow', 'text', 'image', 'freedraw', 'frame', 'magicframe']);
const STATE_KEYS = ['viewBackgroundColor', 'scrollX', 'scrollY', 'gridSize', 'gridStep', 'gridModeEnabled', 'zoom', 'currentItemStrokeColor', 'currentItemBackgroundColor', 'currentItemFillStyle', 'currentItemStrokeWidth', 'currentItemStrokeStyle', 'currentItemRoughness', 'currentItemOpacity', 'currentItemFontFamily', 'currentItemFontSize', 'currentItemTextAlign', 'currentItemRoundness'];

export function readWorkspaceOwner(session) {
  const email = String(session?.email || '').trim().toLowerCase();
  if (email) return `email:${email}`;
  const id = String(session?.userId || session?.id || '').trim();
  return id ? `id:${id}` : 'guest';
}

export function safeSourceHref(value) {
  const href = String(value || '').trim();
  if (!href || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) return '';
  try {
    const url = new URL(href, 'https://shuli.local/');
    return url.origin === 'https://shuli.local' ? href : '';
  } catch { return ''; }
}

// Keep prior PNGs in Excalidraw's memory for undo, but never serialize stale
// spatial renders into backups or a collaborative revision.
function liveFileIds(elements, files) {
  const ids = Object.keys(files || {});
  if (!ids.some(id => id.startsWith('spatial-'))) return ids;
  const used = new Set(elements?.filter(e => e.type === 'image' && !e.isDeleted).map(e => e.fileId));
  return ids.filter(id => !id.startsWith('spatial-') || used.has(id));
}

export function normalizeScene(input = {}) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.elements)) throw new TypeError('文件不是有效的画板。');
  if (input.type && input.type !== 'excalidraw') throw new TypeError('请选择 .excalidraw 画板文件。');
  if (input.elements.length > 10_000) throw new RangeError('当前画板对象超过 10,000 个，请分成多个画板。');
  const elements = structuredClone(input.elements);
  const seen = new Set();
  for (const element of elements) {
    if (!ELEMENT_TYPES.has(element?.type)) throw new TypeError('此画板包含暂不支持的外部嵌入对象。');
    if (!element.id || seen.has(element.id)) throw new TypeError('画板对象标识缺失或重复。');
    seen.add(element.id);
    for (const key of ['x', 'y', 'width', 'height', 'angle']) {
      if (element[key] !== undefined && !Number.isFinite(Number(element[key]))) throw new TypeError('画板对象坐标无效。');
    }
    if (element.link && !safeSourceHref(element.link)) element.link = null;
  }
  const files = {};
  const required = new Set(liveFileIds(elements, input.files));
  for (const [id, file] of Object.entries(input.files || {})) {
    if (!required.has(id)) continue;
    if (!file || !/^data:image\/(?:png|jpeg|webp|gif|svg\+xml);(?:base64,|charset=utf-8,)/i.test(file.dataURL || '')) throw new TypeError('图片必须包含可保存的完整内容。');
    files[id] = { id, mimeType: String(file.mimeType || 'image/png'), dataURL: String(file.dataURL), created: Number(file.created) || Date.now(), lastRetrieved: Number(file.lastRetrieved) || Date.now() };
  }
  for (const element of elements) {
    if (element.type === 'image' && !element.isDeleted && !files[element.fileId]) throw new TypeError('画板图片内容缺失，请重新选择包含附件的文件。');
  }
  const appState = {};
  for (const key of STATE_KEYS) if (input.appState?.[key] !== undefined) appState[key] = structuredClone(input.appState[key]);
  if (input.appState?.shuliPaper) appState.shuliPaper = normalizePaper(input.appState.shuliPaper);
  if (appState.zoom && (!Number.isFinite(Number(appState.zoom.value)) || Number(appState.zoom.value) <= 0)) delete appState.zoom;
  return { elements, appState, files };
}

export function exportScene(scene) {
  return JSON.stringify({ type: 'excalidraw', version: 2, source: '数理千知', ...normalizeScene(scene) }, null, 2);
}

export function sceneByteSize(scene) {
  return new TextEncoder().encode(JSON.stringify(scene)).byteLength;
}

export function sceneFingerprint(scene, title = '') {
  // Official elements bump version/versionNonce when their content changes.
  // Binary files are immutable by ID; pointer events must not reserialize them.
  const state = {};
  for (const key of STATE_KEYS) if (scene.appState?.[key] !== undefined) state[key] = scene.appState[key];
  if (scene.appState?.shuliPaper) state.shuliPaper = normalizePaper(scene.appState.shuliPaper);
  return JSON.stringify({ title, elements: (scene.elements || []).map((element) => [element.id, element.version, element.versionNonce, Boolean(element.isDeleted)]), appState: state, files: liveFileIds(scene.elements, scene.files).sort() });
}
