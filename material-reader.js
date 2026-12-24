import { mountReadingPosition } from "./src/reader/reading-position.mjs";
import { mountReaderPagination } from "./src/reader/pagination.mjs";
import { readingOwnerKey } from "./src/reader/reading-history.mjs";
import { createLearningRecords } from "./src/reader/learning-records.mjs";
import { createReaderDiscussions } from "./src/reader/discussions.mjs";
import { mountReaderAnnotations } from "./src/reader/annotations-ui.mjs";

const AUTH_SESSION_KEY = "mathStudySession";
const PROGRESS_KEY = "mathStudyProgress";
const SUBMITTED_MATERIALS_KEY = "mathStudySubmittedMaterials";
const MATERIAL_SOURCES = [
  "real-analysis-materials.json",
  "data-analysis-materials.json",
  "university-physics-materials.json",
  "modern-history-materials.json",
  "postgraduate-math-materials.json",
  "obsidian-math-materials.json",
];
let studyDocumentModel = null;

function measureReaderInteraction(name, action, metadata = {}) {
  const span = window.ShuliCore?.performance?.start?.(name, metadata);
  try { return action(); } finally { span?.end?.(); }
}

const READER_PREFS_KEY = "shuliReaderPreferences";
const FALLBACK_PAPER_STYLES = {
  modern: { label: "现代纸" },
  kraft: { label: "牛皮纸" },
  manuscript: { label: "手稿纸" },
  night: { label: "夜读纸" },
  gray: { label: "灰纸" },
};
const FALLBACK_READER_PREFERENCES = {
  paperStyle: "modern",
  followTheme: true,
  fontScale: 1,
  lineHeight: 1.82,
  showToc: true,
  focusMode: false,
  readerZoom: 1,
  readerWidthMode: "comfortable",
};

const els = {
  title: document.querySelector("#readerTitle"),
  eyebrow: document.querySelector("#readerEyebrow"),
  summary: document.querySelector("#readerSummary"),
  meta: document.querySelector("#readerMeta"),
  toc: document.querySelector("#readerToc"),
  content: document.querySelector("#readerContent"),
  settingsToggle: document.querySelector("#readerSettingsToggle"),
  settingsPanel: document.querySelector("#readerSettingsPanel"),
  tocToggle: document.querySelector("#readerTocToggle"),
  focusToggle: document.querySelector("#readerFocusToggle"),
  notesToggle: document.querySelector("#readerNotesToggle"),
  notesPanel: document.querySelector("#readerNotesPanel"),
  notesEditor: document.querySelector("#readerNotesEditor"),
  notesSave: document.querySelector("#readerNotesSave"),
  notesClose: document.querySelector("#readerNotesClose"),
  notesStatus: document.querySelector("#readerNotesStatus"),
  notesList: document.querySelector("#readerNotesList"),
};

function clampPreferenceNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function mergeReaderPreferencesFallback(input) {
  const source = input && typeof input === "object" ? input : {};
  const paperStyle = Object.prototype.hasOwnProperty.call(FALLBACK_PAPER_STYLES, source.paperStyle)
    ? source.paperStyle
    : FALLBACK_READER_PREFERENCES.paperStyle;
  return {
    paperStyle,
    followTheme: typeof source.followTheme === "boolean" ? source.followTheme : FALLBACK_READER_PREFERENCES.followTheme,
    fontScale: clampPreferenceNumber(source.fontScale, 0.9, 1.25, FALLBACK_READER_PREFERENCES.fontScale),
    lineHeight: clampPreferenceNumber(source.lineHeight, 1.55, 2.2, FALLBACK_READER_PREFERENCES.lineHeight),
    showToc: typeof source.showToc === "boolean" ? source.showToc : FALLBACK_READER_PREFERENCES.showToc,
    focusMode: typeof source.focusMode === "boolean" ? source.focusMode : FALLBACK_READER_PREFERENCES.focusMode,
    readerZoom: clampPreferenceNumber(source.readerZoom, 0.5, 3, FALLBACK_READER_PREFERENCES.readerZoom),
    readerWidthMode: ["comfortable", "wide", "page"].includes(source.readerWidthMode)
      ? source.readerWidthMode
      : FALLBACK_READER_PREFERENCES.readerWidthMode,
  };
}

function mergeReaderPreferences(input) {
  const mergePreferences = window.ShuliExperience?.mergeReaderPreferences;
  if (typeof mergePreferences === "function") {
    return mergePreferences(input);
  }
  return mergeReaderPreferencesFallback(input);
}

function loadReaderPreferences() {
  try {
    return mergeReaderPreferences(JSON.parse(localStorage.getItem(READER_PREFS_KEY) || "{}"));
  } catch {
    return mergeReaderPreferences({});
  }
}

function saveReaderPreferences(prefs) {
  const next = mergeReaderPreferences(prefs);
  try {
    localStorage.setItem(READER_PREFS_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
  return next;
}

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(AUTH_SESSION_KEY));
  } catch {
    return null;
  }
}

function recordMaterialOpen(materialId) {
  const normalizedMaterialId = typeof materialId === "string" ? materialId.trim() : "";
  if (!normalizedMaterialId) return;
  try {
    const progress = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}") || {};
    const previous = (Array.isArray(progress.recentMaterials) ? progress.recentMaterials : [])
      .map((id) => typeof id === "string" ? id.trim() : "")
      .filter(Boolean);
    progress.recentMaterials = [normalizedMaterialId, ...previous.filter((id) => id !== normalizedMaterialId)]
      .filter((id, index, ids) => ids.indexOf(id) === index)
      .slice(0, 8);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Reading remains available when storage is unavailable.
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function stripInternalBlocks(markdown) {
  return String(markdown ?? "")
    .replace(/^---[\s\S]*?---\s*/m, "")
    .replace(/<!-- DATA-ANALYSIS-NAV:START -->[\s\S]*?<!-- DATA-ANALYSIS-NAV:END -->/g, "")
    .trim();
}

function plainText(value) {
  return String(value ?? "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\$+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(value, fallback) {
  const slug = plainText(value)
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || fallback;
}

function convertInline(value) {
  return escapeHtml(value)
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

function markdownToHtml(markdown) {
  if (studyDocumentModel?.createStudyDocument) return studyDocumentModel.createStudyDocument(markdown);
  const html = [];
  const toc = [];
  const paragraph = [];
  const quoteLines = [];
  const lines = stripInternalBlocks(markdown).split("\n");
  let inCode = false;
  let codeLines = [];
  let inDisplayMath = false;
  let mathLines = [];
  let listItems = [];
  let orderedItems = [];
  let inTable = false;
  let tableRows = [];
  let headingIndex = 0;

  function flushParagraph() {
    if (!paragraph.length) return;
    html.push(`<p>${convertInline(paragraph.join(" "))}</p>`);
    paragraph.length = 0;
  }

  function flushQuote() {
    if (!quoteLines.length) return;
    const body = quoteLines
      .map((line) => line.replace(/^\[!(info|tip|warning|important|note)\]\s*/i, ""))
      .filter(Boolean)
      .map((line) => `<p>${convertInline(line)}</p>`)
      .join("");
    html.push(`<blockquote class="note-callout">${body}</blockquote>`);
    quoteLines.length = 0;
  }

  function flushList() {
    if (listItems.length) {
      html.push(`<ul>${listItems.map((item) => `<li>${convertInline(item)}</li>`).join("")}</ul>`);
      listItems = [];
    }
    if (orderedItems.length) {
      html.push(`<ol>${orderedItems.map((item) => `<li>${convertInline(item)}</li>`).join("")}</ol>`);
      orderedItems = [];
    }
  }

  function flushTable() {
    if (!tableRows.length) return;
    const rows = tableRows
      .filter((row) => !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(row))
      .map((row, rowIndex) => {
        const cells = row
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((cell) => convertInline(cell.trim()));
        const tag = rowIndex === 0 ? "th" : "td";
        return `<tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join("")}</tr>`;
      });
    html.push(`<div class="note-table-wrap"><table>${rows.join("")}</table></div>`);
    tableRows = [];
    inTable = false;
  }

  lines.forEach((rawLine) => {
    const line = rawLine.replace(/\r$/, "");
    const trimmed = line.trim();

    if (trimmed === "$$") {
      flushParagraph();
      flushQuote();
      flushList();
      flushTable();
      if (inDisplayMath) {
        html.push(`<div class="math-block">$$\n${escapeHtml(mathLines.join("\n"))}\n$$</div>`);
        mathLines = [];
        inDisplayMath = false;
      } else {
        inDisplayMath = true;
      }
      return;
    }

    if (inDisplayMath) {
      mathLines.push(line);
      return;
    }

    if (trimmed.startsWith("```")) {
      flushParagraph();
      flushQuote();
      flushList();
      flushTable();
      if (inCode) {
        html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      return;
    }

    if (inCode) {
      codeLines.push(line);
      return;
    }

    if (!trimmed) {
      flushParagraph();
      flushQuote();
      flushList();
      flushTable();
      return;
    }

    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      flushList();
      flushTable();
      quoteLines.push(quote[1]);
      return;
    }
    flushQuote();

    if (/^\|.+\|$/.test(trimmed)) {
      flushParagraph();
      flushList();
      inTable = true;
      tableRows.push(line);
      return;
    }
    if (inTable) flushTable();

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const sourceLevel = heading[1].length;
      const level = Math.min(sourceLevel + 1, 5);
      headingIndex += 1;
      const id = `section-${headingIndex}-${slugify(heading[2], `heading-${headingIndex}`)}`;
      const title = plainText(heading[2]);
      if (sourceLevel <= 3) toc.push({ id, title, level: sourceLevel });
      html.push(`<h${level} id="${escapeAttribute(id)}">${convertInline(heading[2])}</h${level}>`);
      return;
    }

    const list = line.match(/^\s*[-*]\s+(.+)$/);
    if (list) {
      flushParagraph();
      orderedItems = [];
      listItems.push(list[1]);
      return;
    }

    const ordered = line.match(/^\s*\d+[.\u3001]\s+(.+)$/);
    if (ordered) {
      flushParagraph();
      listItems = [];
      orderedItems.push(ordered[1]);
      return;
    }

    paragraph.push(trimmed);
  });

  flushParagraph();
  flushQuote();
  flushList();
  flushTable();
  if (inCode) html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  if (inDisplayMath) html.push(`<div class="math-block">$$\n${escapeHtml(mathLines.join("\n"))}\n$$</div>`);
  return { html: html.join("\n"), toc };
}

async function loadAllMaterials() {
  const payloads = await Promise.allSettled(
    MATERIAL_SOURCES.map(async (source) => {
      const response = await fetch(source, { cache: "no-store" });
      if (!response.ok) throw new Error(`无法加载 ${source}`);
      return response.json();
    }),
  );
  return payloads.flatMap((result) => result.status === "fulfilled" ? result.value.materials || [] : []);
}

function materialSourceHint(id) {
  const normalized = String(id || "");
  if (normalized.startsWith("obsidian-")) return "obsidian-math-materials.json";
  if (normalized.startsWith("postgrad-") || normalized.includes("zhangyu")) return "postgraduate-math-materials.json";
  if (normalized.startsWith("real-")) return "real-analysis-materials.json";
  if (normalized.startsWith("data-")) return "data-analysis-materials.json";
  if (normalized.startsWith("physics-")) return "university-physics-materials.json";
  if (normalized.startsWith("history-")) return "modern-history-materials.json";
  return null;
}

async function loadMaterialSource(source) {
  const response = await fetch(source, { cache: "force-cache" });
  if (!response.ok) throw new Error(`无法加载 ${source}`);
  return (await response.json()).materials || [];
}

function adaptCommunityMaterial(material) {
  if (!material || typeof material !== "object") return null;
  return {
    ...material,
    type: material.type || "社区共享资料",
    chapter: material.chapter || (Array.isArray(material.tags) ? material.tags[0] : "综合"),
    sourceFile: material.sourceFile || `${material.authorName || "学习社区"} · 审核共享`,
    contentMarkdown: material.contentMarkdown || material.content || "",
  };
}

function loadLocalCommunityMaterial(id, session) {
  try {
    const materials = JSON.parse(localStorage.getItem(SUBMITTED_MATERIALS_KEY) || "[]");
    const material = (Array.isArray(materials) ? materials : []).find((item) => item?.id === id && (
      item.status === "approved" || item.authorEmail === session?.email || session?.role === "admin"
    ));
    return adaptCommunityMaterial(material);
  } catch {
    return null;
  }
}

async function loadCommunityMaterial(id, session) {
  const config = window.SHULI_SITE_CONFIG || {};
  if (config.useApi !== true) return loadLocalCommunityMaterial(id, session);
  const apiBase = String(config.apiBase || "").replace(/\/$/, "");
  const response = await fetch(`${apiBase}/api/materials/${encodeURIComponent(id)}`, {
    cache: "no-store",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${session?.token || ""}`,
    },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("共享资料读取失败，请稍后重试。");
  const payload = await response.json();
  return adaptCommunityMaterial(payload.material);
}

async function loadMaterialById(id, session) {
  const hintedSource = materialSourceHint(id);
  if (hintedSource) {
    const hinted = await loadMaterialSource(hintedSource).catch(() => []);
    const match = hinted.find((item) => item.id === id || item.legacyIds?.includes(id));
    if (match) return match;
  }
  const remainingSources = MATERIAL_SOURCES.filter((source) => source !== hintedSource);
  const payloads = await Promise.allSettled(remainingSources.map(loadMaterialSource));
  const material = payloads
    .flatMap((result) => result.status === "fulfilled" ? result.value : [])
    .find((item) => item.id === id || item.legacyIds?.includes(id));
  return material || await loadCommunityMaterial(id, session);
}

function renderLoginRequired() {
  const loginHref = window.ShuliMaterialDeepLink?.loginHrefForReader?.(location)
    || `/index.html?returnTo=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}#login`;
  els.title.textContent = "登录后阅读资料";
  els.eyebrow.textContent = "Access required";
  els.summary.textContent = "资料库保持在线阅读模式，不提供资料下载。请先回到网站登录或注册，再打开资料。";
  els.meta.innerHTML = "";
  els.toc.innerHTML = "";
  els.content.innerHTML = `
    <article class="note-chapter reader-state">
      <h2>需要登录</h2>
      <p>登录认证后即可阅读资料、进入题库和导出自选习题本。</p>
      <div class="card-actions">
        <a class="button primary small" data-reader-login href="${escapeAttribute(loginHref)}">返回登录</a>
        <a class="button ghost small" href="./#home">回到首页</a>
      </div>
    </article>
  `;
}

function renderNotFound() {
  els.title.textContent = "没有找到资料";
  els.eyebrow.textContent = "Not found";
  els.summary.textContent = "这个资料链接没有匹配到内容，可能是 ID 改动或浏览器缓存导致。";
  els.meta.innerHTML = "";
  els.toc.innerHTML = "";
  els.content.innerHTML = `
    <article class="note-chapter reader-state">
      <h2>资料不存在</h2>
      <p>请返回资料库重新打开，或刷新页面后再试。</p>
      <a class="button primary small" href="./#materials">返回资料库</a>
    </article>
  `;
}

let readerPreferences = loadReaderPreferences();
let readerLayoutStore = null;

function resolveReaderPaperForTheme(theme) {
  const resolver = window.ShuliMaterials?.resolveReaderPaperForTheme;
  return typeof resolver === "function" ? resolver(theme) : theme === "dark" ? "night" : "modern";
}

function effectiveReaderPaperStyle() {
  if (!readerPreferences.followTheme) return readerPreferences.paperStyle;
  return resolveReaderPaperForTheme(document.documentElement.dataset.theme);
}

function applyReaderPreferences() {
  const layout = readerLayoutStore?.snapshot() || {
    tocVisible: readerPreferences.showToc,
    preferredTocVisible: readerPreferences.showToc,
    focusMode: readerPreferences.focusMode,
    zoom: readerPreferences.readerZoom,
    widthMode: readerPreferences.readerWidthMode,
    settingsOpen: false,
  };
  const changesTextLayout = document.body.dataset.paperStyle !== effectiveReaderPaperStyle()
    || document.body.style.getPropertyValue("--reader-font-scale") !== String(readerPreferences.fontScale)
    || document.body.style.getPropertyValue("--reader-line-height") !== String(readerPreferences.lineHeight)
    || document.body.dataset.readerWidth !== layout.widthMode
    || document.body.classList.contains("reader-toc-collapsed") !== !layout.tocVisible
    || document.body.classList.contains("reader-focus-mode") !== layout.focusMode;
  // Zoom already preserves its own pointer/viewport-center anchor in source-surface.
  if (changesTextLayout) window.__readerPositionRuntime?.preserveLayout();
  document.body.dataset.paperStyle = effectiveReaderPaperStyle();
  document.body.dataset.paperFollowsTheme = String(readerPreferences.followTheme);
  document.body.style.setProperty("--reader-font-scale", String(readerPreferences.fontScale));
  document.body.style.setProperty("--reader-line-height", String(readerPreferences.lineHeight));
  document.body.dataset.readerWidth = layout.widthMode;
  if (els.toc) els.toc.hidden = !layout.tocVisible;
  document.body.classList.toggle("reader-toc-collapsed", !layout.tocVisible);
  document.body.classList.toggle("reader-focus-mode", layout.focusMode);
  if (els.settingsPanel) els.settingsPanel.hidden = !layout.settingsOpen || layout.focusMode;
  els.settingsToggle?.setAttribute("aria-expanded", String(layout.settingsOpen && !layout.focusMode));
  els.tocToggle?.setAttribute("aria-expanded", String(layout.tocVisible));
  els.tocToggle?.setAttribute("aria-pressed", String(layout.tocVisible));
  els.focusToggle?.setAttribute("aria-pressed", String(layout.focusMode));
}

function renderReaderSettings() {
  if (!els.settingsPanel) return;
  const experiencePaperStyles = window.ShuliExperience?.PAPER_STYLES;
  const paperStyles =
    experiencePaperStyles && typeof experiencePaperStyles === "object" ? experiencePaperStyles : FALLBACK_PAPER_STYLES;
  const paperButtons = Object.entries(paperStyles)
    .map(([id, style]) => {
      const active = id === effectiveReaderPaperStyle() ? " is-active" : "";
      return `<button class="reader-paper-button${active}" type="button" data-reader-paper="${escapeAttribute(id)}">${escapeHtml(style.label)}</button>`;
    })
    .join("");
  els.settingsPanel.innerHTML = `
    <div class="reader-settings-grid">
      ${paperButtons}
      <label class="reader-check">
        <span>纸张跟随昼夜</span>
        <input id="readerFollowTheme" type="checkbox" ${readerPreferences.followTheme ? "checked" : ""}>
      </label>
      <label class="reader-range"><span>字号</span>
        <input id="readerFontScale" type="range" min="0.9" max="1.25" step="0.05" value="${escapeAttribute(readerPreferences.fontScale)}">
      </label>
      <label class="reader-range"><span>行距</span>
        <input id="readerLineHeight" type="range" min="1.55" max="2.2" step="0.05" value="${escapeAttribute(readerPreferences.lineHeight)}">
      </label>
      <label class="reader-select"><span>阅读宽度</span>
        <select id="readerWidthMode">
          <option value="comfortable" ${readerPreferences.readerWidthMode === "comfortable" ? "selected" : ""}>舒适</option>
          <option value="wide" ${readerPreferences.readerWidthMode === "wide" ? "selected" : ""}>宽屏</option>
          <option value="page" ${readerPreferences.readerWidthMode === "page" ? "selected" : ""}>纸页</option>
        </select>
      </label>
      <label class="reader-select"><span>阅读模式</span>
        <select id="readerModeSelect" data-reader-mode>
          <option value="scroll" ${window.__readerPaging?.mode !== "paged" ? "selected" : ""}>连续滚动</option>
          <option value="paged" ${window.__readerPaging?.mode === "paged" ? "selected" : ""}>分页阅读</option>
        </select>
      </label>
      <label class="reader-check">
        <span>显示目录</span>
        <input id="readerShowToc" type="checkbox" ${readerPreferences.showToc ? "checked" : ""}>
      </label>
      <label class="reader-check">
        <span>专注模式</span>
        <input id="readerFocusMode" type="checkbox" ${readerPreferences.focusMode ? "checked" : ""}>
      </label>
    </div>
  `;
  els.settingsPanel.querySelectorAll("[data-reader-paper]").forEach((button) => {
    button.addEventListener("click", () => {
      readerPreferences = saveReaderPreferences({
        ...readerPreferences,
        paperStyle: button.dataset.readerPaper,
        followTheme: false,
      });
      applyReaderPreferences();
      renderReaderSettings();
    });
  });
  els.settingsPanel.querySelector("#readerFollowTheme")?.addEventListener("change", (event) => {
    readerPreferences = saveReaderPreferences({ ...readerPreferences, followTheme: event.target.checked });
    applyReaderPreferences();
    renderReaderSettings();
  });
  els.settingsPanel.querySelector("#readerFontScale")?.addEventListener("input", (event) => {
    readerPreferences = saveReaderPreferences({ ...readerPreferences, fontScale: event.target.value });
    applyReaderPreferences();
  });
  els.settingsPanel.querySelector("#readerLineHeight")?.addEventListener("input", (event) => {
    readerPreferences = saveReaderPreferences({ ...readerPreferences, lineHeight: event.target.value });
    applyReaderPreferences();
  });
  els.settingsPanel.querySelector("#readerWidthMode")?.addEventListener("change", (event) => {
    readerLayoutStore?.dispatch({ type: "width.set", value: event.target.value });
  });
  els.settingsPanel.querySelector("#readerModeSelect")?.addEventListener("change", (event) => {
    window.__readerPaging?.setMode(event.target.value);
  });
  els.settingsPanel.querySelector("#readerShowToc")?.addEventListener("change", (event) => {
    readerLayoutStore?.dispatch({ type: "toc.set", value: event.target.checked });
  });
  els.settingsPanel.querySelector("#readerFocusMode")?.addEventListener("change", (event) => {
    readerLayoutStore?.dispatch({ type: "focus.set", value: event.target.checked });
  });
}

async function setupReaderSettings() {
  const { createReaderLayoutStore } = await import("./src/reader/layout-state.mjs");
  readerLayoutStore = createReaderLayoutStore({
    initial: {
      tocVisible: readerPreferences.showToc,
      preferredTocVisible: readerPreferences.showToc,
      focusMode: readerPreferences.focusMode,
      zoom: readerPreferences.readerZoom,
      widthMode: readerPreferences.readerWidthMode,
    },
    persist(layout) {
      readerPreferences = saveReaderPreferences({
        ...readerPreferences,
        showToc: layout.preferredTocVisible,
        focusMode: layout.focusMode,
        readerZoom: layout.zoom,
        readerWidthMode: layout.widthMode,
      });
    },
  });
  window.__readerLayoutStore = readerLayoutStore;
  readerLayoutStore.subscribe(() => {
    applyReaderPreferences();
    renderReaderSettings();
    const runtime = window.__readerCutterRuntime;
    const desiredZoom = readerLayoutStore.snapshot().zoom;
    if (runtime?.surface && Math.abs(runtime.surface.zoom - desiredZoom) > 0.001) runtime.surface.setZoom(desiredZoom);
  });
  renderReaderSettings();
  applyReaderPreferences();
  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(() => {
      if (!readerPreferences.followTheme) return;
      applyReaderPreferences();
      renderReaderSettings();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  els.settingsToggle?.addEventListener("click", () => {
    readerLayoutStore.dispatch({ type: "settings.toggle" });
  });
  els.tocToggle?.addEventListener("click", () => measureReaderInteraction("readerLayout", () => readerLayoutStore.dispatch({ type: "toc.toggle" }), { control: "toc" }));
  els.focusToggle?.addEventListener("click", () => measureReaderInteraction("readerLayout", () => readerLayoutStore.dispatch({ type: "focus.toggle" }), { control: "focus" }));
  addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) return;
    if (event.key === "[") {
      event.preventDefault();
      readerLayoutStore.dispatch({ type: "toc.toggle" });
    } else if (String(event.key).toLowerCase() === "f") {
      event.preventDefault();
      readerLayoutStore.dispatch({ type: "focus.toggle" });
    }
  });
}

let readerRecords = null;
let readerDiscussions = null;
let readerAnnotations = null;
let readerNotesMaterialId = "";
let readerNotesAnchor = null;
let readerNotesEditId = null;
let readerNotesBaseMutationId;
let readerNotesSignature = "";

function readerRecordsStatusLabel(state) {
  return ({ syncing: "正在同步…", synced: "已同步", pending: "已保存在本机，等待同步", offline: "暂时离线，已保存在本机；可重试同步", conflict: "其他设备有更新，请选择要保留的版本", "auth-error": "登录状态已失效，请重新登录", unavailable: "同步未完成，本机内容已保留；可重试同步", local: "已保存在本机" })[state] || "";
}
function notesMessage(text) { els.notesStatus.textContent = text; }
function syncReaderNotes() { return readerRecords?.sync(readerNotesMaterialId); }
function persistReaderDraft() {
  if (!readerRecords || els.notesPanel.hidden || document.querySelector('#readerPrivatePane').hidden) return true;
  if (!readerNotesEditId && !els.notesEditor.value) {
    const saved = readerRecords.clearDraft(readerNotesMaterialId).saved;
    const contextSaved = !readerNotesAnchor || readerDiscussions?.clearDraft(readerNotesAnchor, 'private').saved;
    if (!saved || !contextSaved) notesMessage("草稿未能保存，请保留当前页面并复制文字备份。");
    return saved && contextSaved;
  }
  if (!readerNotesAnchor) return !els.notesEditor.value;
  const result = readerRecords.saveDraft(readerNotesMaterialId, { anchor: readerNotesAnchor, body: els.notesEditor.value, editId: readerNotesEditId || undefined, baseMutationId: readerNotesBaseMutationId });
  const contextSaved = readerDiscussions?.saveDraft(readerNotesAnchor, { body: els.notesEditor.value, editId: readerNotesEditId || undefined, baseMutationId: readerNotesBaseMutationId }, 'private').saved;
  if (!result.saved || !contextSaved) notesMessage("草稿未能保存，请保留当前页面并复制文字备份。");
  return result.saved && contextSaved;
}
function resetReaderEditor() {
  readerNotesEditId = null;
  readerNotesBaseMutationId = undefined;
  readerNotesAnchor = window.__readerPositionRuntime?.captureAnchor();
  els.notesEditor.value = "";
  els.notesSave.textContent = "保存私人批注";
  renderReaderQuote();
}
function renderReaderQuote() {
  const quote = document.querySelector('#readerNotesQuote');
  quote.textContent = readerNotesAnchor?.selection?.text || readerNotesAnchor?.quote || '';
  quote.hidden = !quote.textContent;
}
function renderReaderNotes() {
  if (!els.notesList || !readerRecords) return;
  const notes = readerRecords.list(readerNotesMaterialId).filter(note => note.kind === "annotation");
  const conflicts = readerRecords.conflicts(readerNotesMaterialId).filter(note => note.kind === "annotation");
  notesMessage(readerRecordsStatusLabel(readerRecords.status().state));
  const retry = document.querySelector("#readerNotesSync");
  retry.hidden = window.SHULI_SITE_CONFIG?.useApi !== true;
  retry.disabled = readerRecords.status().syncing;
  const signature = JSON.stringify([notes, conflicts]);
  if (signature === readerNotesSignature) return;
  readerNotesSignature = signature;
  els.notesList.replaceChildren();
  const button = (label, handler) => {
    const node = document.createElement("button"); node.type = "button"; node.textContent = label;
    node.addEventListener("click", handler); return node;
  };
  if (!notes.length && !conflicts.length) {
    const empty = document.createElement("p"); empty.className = "reader-notes-empty";
    empty.textContent = "还没有批注。写下的内容只对你自己可见。";
    els.notesList.append(empty);
  }
  const display = [...notes, ...conflicts.filter(note => note.deleted)];
  display.forEach(note => {
    const item = document.createElement("article"); item.className = "reader-note-item";
    const body = document.createElement("p"); body.textContent = note.deleted ? "本机已删除这条批注" : note.body;
    item.append(body);
    const quote = document.createElement('blockquote'); quote.className = 'reader-notes-quote';
    quote.textContent = note.anchor?.selection?.text || note.anchor?.quote || ''; if (quote.textContent) item.append(quote);
    if (note.conflict) {
      const remote = document.createElement("p");
      remote.className = "reader-note-conflict";
      remote.textContent = "其他设备版本：" + (note.conflict.deleted ? "已删除" : note.conflict.body);
      item.append(remote);
      for (const [choice, label] of [["local", note.deleted ? "保留本机删除" : "保留本机版本"], ["remote", "采用其他设备版本"]]) {
        item.append(button(label, () => {
          if (!persistReaderDraft()) return;
          const result = readerRecords.resolveConflict(note.id, choice);
          if (!result.saved) return notesMessage("未能保存你的选择，请重试。");
          syncReaderNotes();
          els.notesEditor.focus();
        }));
      }
    }
    if (note.deleted) { els.notesList.append(item); return; }
    item.append(button("回到批注原文", async () => {
      if (!persistReaderDraft()) return;
      const records = readerRecords;
      const runtime = window.__readerPositionRuntime;
      await runtime?.ready;
      if (records !== readerRecords) return;
      if (!runtime?.restoreAnchor(note.anchor)) {
        notesMessage("原文位置已变化。保存的原文摘录：" + (note.anchor.quote || "暂无摘录"));
        return;
      }
      closeReaderNotes();
    }));
    item.append(button("编辑批注", () => {
      if (readerNotesEditId === note.id) { els.notesEditor.focus(); return; }
      if (!persistReaderDraft()) return;
      if (els.notesEditor.value.trim() && readerNotesEditId !== note.id) {
        notesMessage("请先保存当前草稿，再编辑另一条批注。"); return;
      }
      readerNotesEditId = note.id; readerNotesAnchor = note.anchor;
      readerNotesBaseMutationId = note.mutationId;
      els.notesEditor.value = note.body; els.notesSave.textContent = "保存修改";
      renderReaderQuote();
      persistReaderDraft(); els.notesEditor.focus();
    }));
    item.append(button("删除批注", () => {
      const result = readerRecords.remove(note.id);
      if (!result.saved) return notesMessage("删除未能保存，请重试。");
      if (readerNotesEditId === note.id) { resetReaderEditor(); readerRecords.clearDraft(readerNotesMaterialId); }
      syncReaderNotes(); els.notesEditor.focus();
    }));
    els.notesList.append(item);
  });
}
async function openReaderNotes(selectedAnchor) {
  if (!readerRecords || !readerNotesMaterialId || !els.notesPanel) return;
  const records = readerRecords;
  await window.__readerPositionRuntime?.ready;
  if (records !== readerRecords || readingOwnerKey(loadSession()) !== records.status().ownerKey) return;
  if (selectedAnchor && !persistReaderDraft()) return;
  const draft = selectedAnchor ? readerDiscussions?.getDraft(selectedAnchor, 'private') : records.getDraft(readerNotesMaterialId);
  readerNotesAnchor = selectedAnchor || (draft?.editId || draft?.body ? draft.anchor : null) || window.__readerPositionRuntime?.captureAnchor();
  readerNotesEditId = draft?.editId || null;
  readerNotesBaseMutationId = readerNotesEditId ? draft?.baseMutationId || "" : undefined;
  els.notesEditor.value = draft?.body || "";
  els.notesSave.textContent = readerNotesEditId ? "保存修改" : "保存私人批注";
  els.notesPanel.hidden = false;
  els.notesToggle?.setAttribute("aria-expanded", "true");
  readerAnnotations?.showPrivate(); renderReaderQuote();
  renderReaderNotes(); els.notesEditor.focus();
}
function closeReaderNotes() {
  if (readerAnnotations?.persistDraft() === false) return;
  if (!persistReaderDraft()) return;
  els.notesPanel.hidden = true;
  els.notesToggle?.setAttribute("aria-expanded", "false");
  els.notesToggle?.focus();
}
function saveReaderNote() {
  if (!readerRecords || !readerNotesMaterialId) return;
  const body = els.notesEditor.value;
  if (!body.trim()) return notesMessage("写下一点内容再保存。");
  const anchor = readerNotesAnchor || window.__readerPositionRuntime?.captureAnchor();
  if (!anchor) return notesMessage("还没有可定位的原文位置，请等待资料载入。");
  const result = readerRecords.save({ id: readerNotesEditId || undefined, expectedMutationId: readerNotesBaseMutationId, kind: "annotation", materialId: readerNotesMaterialId, anchor, title: "批注", body });
  if (!result.saved) return notesMessage("批注未能保存，请保留当前页面并复制文字备份。");
  // Retain the record ID if clearing the draft fails, so a retry cannot duplicate it.
  readerNotesEditId = result.record.id;
  readerNotesBaseMutationId = result.record.mutationId;
  if (!readerRecords.clearDraft(readerNotesMaterialId).saved) {
    notesMessage("批注已保存，草稿暂未清除。"); syncReaderNotes(); return;
  }
  readerDiscussions?.clearDraft(anchor, 'private');
  resetReaderEditor();
  renderReaderNotes(); syncReaderNotes();
}
function setupReaderNotes() {
  els.notesToggle?.addEventListener("click", () => { if (els.notesPanel.hidden) openReaderNotes(); else closeReaderNotes(); });
  els.notesClose?.addEventListener("click", closeReaderNotes);
  els.notesSave?.addEventListener("click", saveReaderNote);
  els.notesEditor?.addEventListener("input", persistReaderDraft);
  els.notesPanel?.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); closeReaderNotes(); } });
  document.querySelector("#readerNotesSync")?.addEventListener("click", syncReaderNotes);
  window.addEventListener("online", syncReaderNotes);
  window.addEventListener("pagehide", persistReaderDraft);
  const refreshOwner = () => {
    if (!readerRecords || readingOwnerKey(loadSession()) === readerRecords.status().ownerKey) return;
    readerRecords.dispose(); readerDiscussions?.dispose(); readerAnnotations?.dispose(); resetReaderEditor(); els.notesList.replaceChildren();
    els.notesPanel.hidden = true; els.notesToggle?.setAttribute("aria-expanded", "false");
    window.__readerPositionRuntime?.dispose();
    location.reload();
  };
  window.addEventListener("storage", event => {
    if (event.key === AUTH_SESSION_KEY || event.key === null) refreshOwner();
    else if (event.key?.startsWith("shuliLearningRecords:v1:")) renderReaderNotes();
  });
  window.addEventListener("focus", refreshOwner);
}
function mountReaderRecords(material) {
  readerRecords?.dispose();
  readerDiscussions?.dispose(); readerAnnotations?.dispose();
  const config = window.SHULI_SITE_CONFIG || {};
  readerNotesMaterialId = material.id;
  readerNotesAnchor = null; readerNotesEditId = null; readerNotesSignature = "";
  readerRecords = createLearningRecords({
    storage: (() => { try { return window.localStorage; } catch { return null; } })(),
    ownerKey: readingOwnerKey(loadSession()), getSession: loadSession,
    apiBase: config.apiBase || "", useApi: config.useApi === true, onChange: renderReaderNotes,
  });
  readerDiscussions = createReaderDiscussions({ storage: (() => { try { return window.localStorage; } catch { return null; } })(), getSession: loadSession, apiBase: config.apiBase || '', useApi: config.useApi === true });
  window.__readerRecords = readerRecords;
  renderReaderNotes();
  syncReaderNotes();
}


function renderMaterial(material) {
  window.__readerPositionRuntime?.dispose();
  readerRecords?.dispose();
  recordMaterialOpen(material.id);
  const markdown = material.contentMarkdown || material.content || `# ${material.title}\n\n${material.summary || ""}`;
  const rendered = markdownToHtml(markdown);
  document.title = `${material.title} | 数理千知`;
  els.title.textContent = material.title;
  els.eyebrow.textContent = `${material.course || "资料"} · ${material.type || "在线阅读"}`;
  els.summary.textContent = material.summary || "这份资料已转换为在线阅读模式。";
  els.meta.innerHTML = `
    <span>${escapeHtml(material.chapter || "综合")}</span>
    ${material.book ? `<span>${escapeHtml(material.book)}</span>` : ""}
    <span>${escapeHtml(material.sourceAttribution || material.sourceFile || "数理千知资料库")}</span>
    <span>仅在线阅读</span>
  `;
  els.toc.innerHTML = rendered.toc.length
    ? rendered.toc
        .map((item) => `<a href="#${escapeAttribute(item.id)}"><span>${String(item.level).padStart(2, "0")}</span>${escapeHtml(item.title)}</a>`)
        .join("")
    : `<a href="#material-content"><span>01</span>正文</a>`;
  els.content.innerHTML = `
    <article id="material-content" class="note-chapter">
      ${rendered.html}
    </article>
  `;
  window.__readerMaterialRecord = Object.freeze({
    id: material.id,
    title: material.title,
    course: material.course,
    chapter: material.chapter,
    tags: Array.isArray(material.tags) ? material.tags : [],
    sourceKind: "html-note",
    contentHash: material.contentHash || null,
  });
  mountReaderRecords(material);
  window.__readerPositionRuntime = mountReadingPosition({
    material, markdown, blocks: rendered.blocks,
    viewport: document.querySelector("#readerViewport"), content: els.content,
    notice: document.querySelector("#readerPositionNotice"), getSession: loadSession,
  });
  window.__readerPaging?.dispose();
  window.__readerPaging = mountReaderPagination({
    viewport: document.querySelector("#readerViewport"),
    stage: document.querySelector("#readerSourceStage"),
    content: els.content,
    controls: document.querySelector("#readerPagination"),
    getPositionRuntime: () => window.__readerPositionRuntime,
  });
  readerAnnotations = mountReaderAnnotations({ content: els.content, material, client: readerDiscussions, getRuntime: () => window.__readerPositionRuntime,
    openPrivate: anchor => openReaderNotes(anchor), beforeChange: persistReaderDraft,
    getPrivateAnchor: () => readerNotesAnchor,
  });
  window.dispatchEvent(new CustomEvent("shuli:reader-material-rendered", { detail: window.__readerMaterialRecord }));

  const target = els.content;
  let mathStarted = false;
  const cutterButton = document.querySelector("#readerCutter");
  if (cutterButton) { cutterButton.disabled = true; cutterButton.title = "公式排版完成后可摘取"; }
  let finishMath;
  window.__readerMathReady = new Promise(resolve => {
    finishMath = () => {
      if (cutterButton) { cutterButton.disabled = false; cutterButton.removeAttribute("title"); }
      resolve();
    };
  });
  const typeset = (allowFallback = false) => {
    if (mathStarted) return true;
    if (window.typesetMaterialMath) {
      mathStarted = true;
      window.typesetMaterialMath(target, els.summary).then(() => {
        document.body.classList.add("math-ready");
        finishMath();
      }).catch(() => {
        window.renderMathFallback?.(els.summary);
        window.renderMathFallback?.(target);
        document.body.classList.add("math-ready");
        finishMath();
      });
      return true;
    }
    if (allowFallback && window.renderMathFallback) {
      mathStarted = true;
      window.renderMathFallback(els.summary);
      window.renderMathFallback(target);
      document.body.classList.add("math-ready");
      finishMath();
      return true;
    }
    if (allowFallback) finishMath();
    return false;
  };
  typeset();
  window.addEventListener("shuli:reader-math-ready", () => typeset(), { once: true });
  window.setTimeout(typeset, 1200);
  window.setTimeout(typeset, 3200);
  window.setTimeout(() => typeset(true), 8600);
}

async function initReader() {
  studyDocumentModel = await import("./src/reader/document-model.mjs");
  await setupReaderSettings();
  setupReaderNotes();

  const loadingSession = loadSession();
  const loadingOwner = readingOwnerKey(loadingSession);
  if (!loadingSession) {
    renderLoginRequired();
    return;
  }

  const id = new URLSearchParams(location.search).get("id");
  if (!id) {
    renderNotFound();
    return;
  }

  try {
    const material = await loadMaterialById(id, loadingSession);
    if (readingOwnerKey(loadSession()) !== loadingOwner) {
      els.title.textContent = "账号已切换";
      els.summary.textContent = "请重新载入，以当前账号读取资料。";
      els.toc.replaceChildren();
      els.content.innerHTML = `<article class="note-chapter reader-state"><h2>账号已切换</h2><p>此次加载已停止，请以当前账号重新打开资料。</p><button class="button primary small" type="button" data-reader-reload>重新载入资料</button></article>`;
      els.content.querySelector("[data-reader-reload]").addEventListener("click", () => location.reload());
      return;
    }
    if (!material) {
      renderNotFound();
      return;
    }
    renderMaterial(material);
  } catch (error) {
    els.title.textContent = "资料载入失败";
    els.summary.textContent = error.message || "读取资料时出现问题。";
    els.toc.innerHTML = "";
    els.content.innerHTML = `
      <article class="note-chapter reader-state">
        <h2>载入失败</h2>
        <p>请确认本地服务器仍在运行，然后刷新页面。</p>
      </article>
    `;
  }
}

initReader();
