// Store a portable, transparent PNG and the original TeX, including optional
// math delimiters. Rendering a board never typesets shared or imported input.
export const formulaSizes = [20, 28, 36, 48];
export const maxFormulaLength = 2048;

export function texBody(raw) {
  if (typeof raw !== 'string' || raw.length > maxFormulaLength) throw new Error('公式最多 2048 个字符。');
  let body = raw.trim();
  for (const [left, right] of [['$$','$$'],['$','$'],['\\[','\\]'],['\\(','\\)']]) {
    if (body.startsWith(left) && body.endsWith(right)) {
      body = body.slice(left.length, -right.length).trim();
      break;
    }
  }
  if (!body) throw new Error('请输入 LaTeX 公式。');
  // Only the base math and AMS packages are enabled. Also reject extension,
  // document and macro commands early, including in imported source.
  if (/\\(?:begin\s*\{\s*document|documentclass|require|input|include|includegraphics|href|url|html\w*|style|cssId|class|def|gdef|let|newcommand|renewcommand|providecommand|newenvironment|csname|setOptions|usepackage|label|eqref|ref)\b/i.test(body)) {
    throw new Error('仅支持数学公式，不能加载文件、链接或自定义命令。');
  }
  return body;
}

export function formulaSource(raw, size, box) {
  texBody(raw);
  if (!formulaSizes.includes(size)) throw new Error('字号无效。');
  const [x, y, w, h] = box;
  if (![x,y,w,h].every(Number.isFinite) || w <= 0 || h <= 0 || Math.max(w,h) > 64000) {
    throw new Error('公式尺寸异常，请拆分为较短的公式。');
  }
  const padding = 150;
  const scale = Math.min(size/1000, 960/(w+2*padding), 600/(h+2*padding));
  const width = Math.ceil((w+2*padding)*scale);
  const height = Math.ceil((h+2*padding)*scale);
  return {
    source: { kind:'formula', schemaVersion:1, latex:raw.trim(), size, width, height },
    viewBox: [x-padding,y-padding,w+2*padding,h+2*padding].join(' '),
  };
}

// A change from x to a full integral must not squash the new equation into
// the old bounds. Keep the centre, angle, user-resize factor and layer order.
export function formulaDimensions(source, original) {
  if (!original) return {width:source.width, height:source.height};
  const old = original.customData.shuli.source;
  const factor = Number.isFinite(old.width) && old.width > 0
    ? original.width / old.width : 1;
  const width = source.width * factor, height = source.height * factor;
  return { width, height, x:original.x + (original.width-width)/2,
    y:original.y + (original.height-height)/2, crop:null };
}

// Excalidraw inverts vector art on dark canvases, but preserves bitmap
// colours. Wrap only formula previews in a local SVG in dark mode. The
// shared-project service accepts raster images only. Never persist this view.
const portable = new WeakMap();
export function formulaView(file, dark) {
  if (!dark || file?.mimeType !== 'image/png' || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(file.dataURL)) return file;
  const bytes = atob(file.dataURL.slice(22,54));
  if (bytes.length !== 24) return file;
  const header = new DataView(Uint8Array.from(bytes, c=>c.charCodeAt(0)).buffer);
  const width=header.getUint32(16), height=header.getUint32(20);
  if (!width || !height || Math.max(width,height)>4096) return file;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'"><image width="'+width+'" height="'+height+'" href="'+file.dataURL+'"/></svg>';
  const view = {...file, mimeType:'image/svg+xml',dataURL:'data:image/svg+xml;base64,'+btoa(svg)};
  portable.set(view,file);
  return view;
}

export function formulaViewFiles(scene, dark) {
  if (!dark) return scene.files;
  const files = {...scene.files};
  for (const e of scene.elements) {
    if (e.type === 'image' && e.customData?.shuli?.kind === 'formula' && Object.hasOwn(files,e.fileId)) {
      files[e.fileId] = formulaView(files[e.fileId],true);
    }
  }
  return files;
}

export function portableFiles(files) {
  return Object.fromEntries(Object.entries(files).map(([id,file])=>[id,portable.get(file) || file]));
}
