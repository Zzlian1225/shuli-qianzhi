export const PAPER_STYLES = [
  ['plain', '空白'], ['dot', '点阵'], ['line', '横线'],
  ['grid', '方格'], ['graph', '坐标格'], ['iso', '等距格'],
];
export const PAPER_COLORS = [
  ['云白', '#fafbfd'], ['纯白', '#ffffff'], ['米黄', '#fff4d6'], ['杏仁', '#f9e5d3'], ['樱粉', '#ffe2ea'],
  ['薄荷', '#def3e7'], ['鼠尾草', '#e7ecd6'], ['雾蓝', '#dcecff'], ['淡紫', '#eee5ff'], ['青灰', '#dce5ea'],
];
const DEFAULT_COLOR = PAPER_COLORS[0][1];

export function normalizePaper(value) {
  const kind = PAPER_STYLES.some(([key]) => key === value?.kind) ? value.kind : 'plain';
  const spacing = [16, 24, 36].includes(value?.spacing) ? value.spacing : 24;
  return { kind, spacing };
}

export function paperViewport({ kind, spacing }, x, y, zoom) {
  // At low zoom, drop alternate lines without moving the world origin.
  let pitch = spacing * zoom;
  if (pitch < 8) pitch *= 2 ** Math.ceil(Math.log2(8 / pitch));
  const width = kind === 'iso' ? 2 * pitch / Math.sqrt(3) : pitch;
  const periodX = (kind === 'graph' ? 5 : kind === 'iso' ? 2 : 1) * pitch;
  const periodY = kind === 'iso' ? width : periodX;
  const offset = kind === 'dot' ? pitch / 2 : 0;
  return { width, pitch, left: (x * zoom) % periodX - offset, top: (y * zoom) % periodY - offset };
}

function colorValue(color) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(color)) return '#' + [...color.slice(1)].map(c => c + c).join('').toLowerCase();
  return null;
}

// Only the live renderer has a transparent fill. The static canvas receives
// CSS paper behind the ink, while exported drawings keep their real base color.
export function createPaperController({ host, mayEdit, changed }) {
  const panel = document.querySelector('#workbenchPaper');
  const options = panel.querySelector('#paperOptions');
  const picker = panel.querySelector('#paperColor');
  const layouts = panel.querySelector('#paperLayouts');
  const swatches = panel.querySelector('#paperSwatches');
  let paper = normalizePaper();
  let color = DEFAULT_COLOR;
  let viewport = [0, 0, 1];
  let lastControlState;
  let viewMode = true;
  const page = host.style;
  for (const [kind, label] of PAPER_STYLES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.layout = kind;
    const preview = document.createElement('span');
    preview.dataset.paper = kind;
    preview.setAttribute('aria-hidden', 'true');
    button.append(preview, label);
    layouts.append(button);
  }
  for (const [label, hex] of PAPER_COLORS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.swatch = hex;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.style.setProperty('--swatch', hex);
    swatches.append(button);
  }

  function scroll(x, y, zoom) {
    const scale = Number(zoom?.value ?? zoom);
    if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) return;
    viewport = [x, y, scale];
    if (paper.kind === 'plain') return;
    const box = paperViewport(paper, ...viewport);
    page.setProperty('--paper-step', box.pitch + 'px');
    page.setProperty('--paper-width', box.width + 'px');
    page.setProperty('--paper-origin', box.left + 'px ' + box.top + 'px');
  }

  function controls(readOnly = viewMode) {
    viewMode = Boolean(readOnly);
    const night = document.documentElement.dataset.theme === 'dark';
    const key = [viewMode, night, paper.kind, paper.spacing, color].join('|');
    if (lastControlState === key) return;
    lastControlState = key;
    options.disabled = viewMode;
    panel.querySelector('#paperSpacing').hidden = paper.kind === 'plain';
    const hex = colorValue(color);
    picker.value = hex || DEFAULT_COLOR;
    panel.querySelector('#paperHex').textContent = hex?.toUpperCase() || '原始底色';
    for (const button of options.querySelectorAll('button[data-layout], button[data-spacing], button[data-swatch]')) {
      const { layout, spacing, swatch } = button.dataset;
      button.setAttribute('aria-pressed', String(layout === paper.kind || Number(spacing) === paper.spacing || swatch === hex));
    }
    panel.querySelector('#paperHint').textContent = viewMode ? '当前画板为只读，仍可切换界面主题。'
      : night ? '深色模式会调暗纸色。画纸随画板保存，主题仅在本机生效。' : '画纸随画板保存。按住 Ctrl 拖动图形，可与附近的边缘或中心对齐。';
  }

  function paint() {
    host.dataset.paper = paper.kind;
    const base = CSS.supports('color', color) ? color : DEFAULT_COLOR;
    page.setProperty('--paper-base', base);
    panel.style.setProperty('--paper-base', base);
    scroll(...viewport);
    controls();
  }

  function set(patch) {
    if (viewMode || !mayEdit()) return;
    paper = normalizePaper({ ...paper, ...patch });
    if (patch.color) color = patch.color;
    paint();
    changed(Boolean(patch.kind && paper.kind !== 'plain'));
  }

  options.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { layout, swatch, spacing } = button.dataset;
    if (layout) set({ kind: layout });
    else if (swatch) set({ color: swatch });
    else if (spacing) set({ spacing: Number(spacing) });
    else if (button.id === 'paperReset') set({ kind: 'plain', spacing: 24, color: DEFAULT_COLOR });
  });
  picker.addEventListener('input', () => set({ color: picker.value }));

  return {
    scroll, controls,
    load(state) {
      color = typeof state.viewBackgroundColor === 'string' ? state.viewBackgroundColor : '#ffffff';
      paper = normalizePaper(state.shuliPaper);
      viewport = [state.scrollX || 0, state.scrollY || 0, state.zoom?.value || 1];
      paint();
    },
    saved(state) {
      const next = { ...state, viewBackgroundColor: color };
      if (paper.kind !== 'plain' || paper.spacing !== 24) next.shuliPaper = { ...paper };
      return next;
    },
  };
}
