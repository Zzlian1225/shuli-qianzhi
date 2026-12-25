(function exposeLearningCosmos(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ShuliLearningCosmos = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function createLearningCosmos() {
  function isLocalQaEnvironment() {
    const scope = typeof globalThis !== "undefined" ? globalThis : null;
    if (!scope) return false;
    if (scope.__SHULI_LOCAL_QA__ === true) return true;
    try {
      const location = scope.location;
      if (!location) return false;
      const hostname = String(location.hostname || "").toLowerCase();
      if (!(hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]")) return false;
      return new URL(location.href).searchParams.get("qa-cosmos") === "1";
    } catch (_) {
      return false;
    }
  }

  function qaFocusFirstRequested() {
    if (!isLocalQaEnvironment()) return false;
    try {
      return new URL(globalThis.location?.href || "").searchParams.get("qa-focus") === "first";
    } catch (_) {
      return false;
    }
  }

  function normalizeText(value, fallback) {
    const normalized = typeof value === "string" ? value.trim() : "";
    return normalized || fallback;
  }

  function normalizedList(values) {
    const seen = new Set();
    return (Array.isArray(values) ? values : [])
      .map((value) => normalizeText(value, ""))
      .filter((value) => value && !seen.has(value) && seen.add(value));
  }

  function count(value) {
    const normalized = Number(value);
    return Number.isFinite(normalized) ? Math.max(0, normalized) : 0;
  }

  function mastery(value) {
    const normalized = Number(value);
    return Number.isFinite(normalized) ? Math.min(100, Math.max(0, normalized)) : 0;
  }

  function hashString(value) {
    let hash = 2166136261;
    for (const character of value) {
      hash ^= character.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function stablePosition(id, index, total) {
    const safeTotal = Math.max(1, Number(total) || 1);
    const safeIndex = Math.max(0, Number(index) || 0);
    const hash = hashString(normalizeText(id, String(safeIndex)));
    // Keep the world coordinate system independent from the canvas pixels, but
    // give each galaxy a real orbit-sized footprint.  The previous 28..56 unit
    // radius put every route inside roughly a 100px cluster at zoom 1; this
    // layout leaves enough room for labels while remaining pan/zoom friendly
    // on narrow screens.  A single route stays centered instead of drifting
    // to an arbitrary hash-derived edge position.
    if (safeTotal === 1) return { x: 50, y: 50, depth: Number((((hash >>> 20) % 1000) / 1000).toFixed(3)) };
    const baseAngle = (safeIndex / safeTotal) * Math.PI * 2 - Math.PI / 2;
    const jitter = (((hash % 1000) / 1000) - 0.5) * 0.24;
    const angle = baseAngle + jitter;
    const radius = 146 + ((hash >>> 10) % 35);
    return {
      x: Number((50 + Math.cos(angle) * radius).toFixed(3)),
      y: Number((50 + Math.sin(angle) * radius).toFixed(3)),
      depth: Number((((hash >>> 20) % 1000) / 1000).toFixed(3)),
    };
  }

  function derivedChapterId(label) {
    return `derived-${hashString(label).toString(36)}`;
  }

  function buildGalaxyModel(routes, context) {
    const source = Array.isArray(routes) ? routes : [];
    const masteryByChapter = context && typeof context.masteryByChapter === "object"
      ? context.masteryByChapter
      : {};
    const validRoutes = source.filter((route) => route && typeof route === "object" && normalizeText(route.id, ""));
    return validRoutes.map((route, index) => {
      const item = route && typeof route === "object" ? route : {};
      const id = normalizeText(item.id, "");
      const chapters = Array.isArray(item.chapters) ? item.chapters : [];
      const normalizedChapters = chapters.flatMap((chapter) => {
        const entry = chapter && typeof chapter === "object" ? chapter : {};
        const explicitId = normalizeText(entry.id, "");
        const label = normalizeText(typeof chapter === "string" ? chapter : entry.label || entry.title, "");
        if (!label && !explicitId) return [];
        const sourceLabel = label || explicitId;
        const chapterId = explicitId || derivedChapterId(sourceLabel);
        const aliases = normalizedList(entry.aliases);
        const keywords = normalizedList([...aliases, ...(Array.isArray(entry.keywords) ? entry.keywords : [])]);
        return [{
          id: chapterId,
          idKind: explicitId ? "external" : "derived",
          sourceKey: explicitId || sourceLabel,
          sourceLabel,
          label: sourceLabel,
          masteryPercent: mastery(masteryByChapter[chapterId] ?? masteryByChapter[explicitId || sourceLabel]),
          questionCount: count(entry.questionCount),
          materialCount: count(entry.materialCount),
          reviewCount: count(entry.reviewCount),
          aliases,
          keywords,
        }];
      });
      return {
        id,
        sourceKey: id,
        title: normalizeText(item.title, ""),
        course: normalizeText(item.course, ""),
        subjectKeywords: normalizedList(item.subjectKeywords),
        name: normalizeText(item.name || item.title || item.course, id),
        questionCount: count(item.questionCount),
        materialCount: count(item.materialCount),
        reviewCount: count(item.reviewCount),
        position: stablePosition(id, index, validRoutes.length),
        chapters: normalizedChapters.map((chapter, chapterIndex) => ({
          ...chapter,
          aliases: [...chapter.aliases],
          keywords: [...chapter.keywords],
          position: stablePosition(chapter.id, chapterIndex, normalizedChapters.length),
        })),
      };
    });
  }

  function buildCatalog(source) {
    const catalog = {};
    if (Array.isArray(source.galaxies)) {
      source.galaxies.forEach((galaxy) => {
        if (!galaxy || !normalizeText(galaxy.id, "")) return;
        catalog[galaxy.id] = Object.freeze((Array.isArray(galaxy.chapters) ? galaxy.chapters : []).map((chapter) => normalizeText(chapter?.id, "")).filter(Boolean));
      });
    } else if (Array.isArray(source.validGalaxyIds)) {
      source.validGalaxyIds.forEach((id) => { const key = normalizeText(id, ""); if (key) catalog[key] = Object.freeze([...(source.validChapterIds?.[key] || [])].map((value) => normalizeText(value, "")).filter(Boolean)); });
    }
    return Object.freeze(catalog);
  }

  function searchText(value) {
    return String(value ?? "")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&(?:nbsp|#160);/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, " ")
      .trim();
  }

  function searchKey(value) { return searchText(value).normalize("NFKC").toLocaleLowerCase(); }

  function searchableRecord(record) {
    return record && typeof record === "object" && !record.deletedAt
      && !["hidden", "rejected", "deleted"].includes(String(record.status || "").toLowerCase())
      && record.accessible !== false;
  }

  // This is a projection of the caller's authorized catalog, not an authorization
  // layer. Never fetch a broader catalog or read persisted private data here.
  function buildSearchIndex({ galaxies = [], materials = [], questions = [] } = {}) {
    const index = [];
    const seen = new Set();
    const routes = (Array.isArray(galaxies) ? galaxies : []).filter(searchableRecord);
    function insert(entry, extra = []) {
      if (!entry.id || !entry.title || seen.has(entry.key)) return;
      seen.add(entry.key);
      index.push({
        ...entry,
        searchTitle: searchKey(entry.title),
        searchBody: searchKey([entry.title, entry.course, entry.chapter, ...extra].join(" ")).slice(0, 14000),
      });
    }
    for (const galaxy of routes) {
      const routeId = normalizeText(galaxy.id, "");
      const course = searchText(galaxy.course || galaxy.name || galaxy.title);
      insert({ kind: "course", id: routeId, key: `course:${routeId}`, title: course, course, routeId }, [galaxy.title, galaxy.name, ...(galaxy.subjectKeywords || [])]);
      for (const chapter of Array.isArray(galaxy.chapters) ? galaxy.chapters : []) {
        if (!searchableRecord(chapter)) continue;
        const chapterId = normalizeText(chapter.id, "");
        const title = searchText(chapter.label || chapter.title);
        insert({ kind: "chapter", id: chapterId, key: `chapter:${routeId}:${chapterId}`, title, course, chapter: title, routeId, chapterId }, [...(chapter.aliases || []), ...(chapter.keywords || [])]);
      }
    }
    function locationFor(record) {
      const course = searchText(record.course);
      const chapter = searchText(record.chapter);
      const galaxy = routes.find(item => item.id === record.routeId || item.id === record.subjectId)
        || routes.find(item => [item.course, item.name, ...(item.subjectKeywords || [])].some(value => value && searchKey(value) === searchKey(course)));
      const chapterRecord = (galaxy?.chapters || []).find(item => item.id === record.chapterId
        || [item.label, item.title, ...(item.aliases || [])].some(value => value && searchKey(value) === searchKey(chapter)));
      return { course, chapter, routeId: galaxy?.id || "", chapterId: chapterRecord?.id || "" };
    }
    for (const material of Array.isArray(materials) ? materials : []) {
      if (!searchableRecord(material)) continue;
      const id = normalizeText(material.id, "");
      const title = searchText(material.title || material.name || material.filename || material.chapter || "未命名资料");
      insert({ kind: "material", id, materialId: id, key: `material:${id}`, title, ...locationFor(material) }, [material.description || material.summary || "", ...(Array.isArray(material.tags) ? material.tags : [])]);
    }
    for (const question of Array.isArray(questions) ? questions : []) {
      if (!searchableRecord(question)) continue;
      const id = normalizeText(question.id, "");
      const stem = searchText(question.stem || question.title);
      const title = question.paperLabel
        ? [searchText(question.paperLabel), searchText(question.chapter)].filter(Boolean).join(" · ")
        : stem.slice(0, 180);
      insert({ kind: "question", id, questionId: id, key: `question:${id}`, title, ...locationFor(question) }, [stem.slice(0, 12000), ...(Array.isArray(question.tags) ? question.tags : [])]);
    }
    return index;
  }

  function searchCatalog(index, query, { kind = "all", limit = 24 } = {}) {
    const normalized = searchKey(query).slice(0, 240);
    if (!normalized) return [];
    const terms = normalized.split(/\s+/).filter(Boolean);
    const maximum = Math.max(1, Math.min(50, Number(limit) || 24));
    return (Array.isArray(index) ? index : [])
      .filter(entry => (kind === "all" || entry.kind === kind) && terms.every(term => entry.searchBody.includes(term)))
      .map((entry, order) => ({ entry, order, score: entry.searchTitle === normalized ? 100 : entry.searchTitle.startsWith(normalized) ? 70 : entry.searchTitle.includes(normalized) ? 50 : terms.filter(term => entry.searchTitle.includes(term)).length * 10 }))
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .slice(0, maximum)
      .map(item => item.entry);
  }

  let searchInstanceId = 0;

  // Keep a band clear for search and controls. Narrow screens need two columns
  // rather than an ellipse whose top and bottom neighbours share a label.
  function orbitLayout(width, height, total, focused = false) {
    const narrow = width <= 520 || (height > width * 1.1 && !focused);
    const top = Math.min(height * .34, width <= 760 ? 108 : 76);
    const bottom = Math.min(height * .34, width <= 520 ? 155 : width <= 760 ? 100 : focused ? 92 : 55);
    const usable = Math.max(1, height - top - bottom);
    const center = { x: width / 2, y: top + usable * .5 - 12 };
    const points = [];
    for (let i = 0; i < total; i++) {
      if (total === 1 && !focused) { points.push({ ...center }); continue; }
      if (narrow && total >= 4) {
        const rows = Math.ceil(total / 2);
        points.push({
          x: width * (i % 2 ? .74 : .26),
          y: top + usable * ((Math.floor(i / 2) + .5) / rows) - 12,
        });
      } else {
        const angle = i * Math.PI * 2 / total - Math.PI / 2 + (total === 8 ? Math.PI / 8 : total === 6 ? Math.PI / 6 : focused && total === 4 ? Math.PI / 4 : 0);
        const inner = focused ? Math.min(.345 * width, 375) : Math.min(width * .36, 550);
        points.push({ x: center.x + Math.cos(angle) * inner, y: center.y + Math.sin(angle) * usable * .363 });
      }
    }
    return { center, points };
  }

  function monitorMotion(initial, onChange) {
    const media = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
    const read = () => !!media?.matches || document.documentElement.dataset.motion === "reduced";
    const sync = () => onChange(read());
    document.addEventListener("shuli:motionchange", sync);
    media?.addEventListener("change", sync);
    onChange(!!initial || read());
    return () => {
      document.removeEventListener("shuli:motionchange", sync);
      media?.removeEventListener("change", sync);
    };
  }

  // The map and its small-screen renderer share one keyboard-accessible
  // catalogue. Text is anchored in CSS pixels, independent of camera depth.
  function mountOrbitUI({ root, canvas, elements, activate }) {
    const toolbar = root.querySelector(".learning-cosmos-toolbar");
    const catalogue = root.querySelector(".learning-cosmos-accessible-controls");
    if (!toolbar || !catalogue) return null;
    const abort = new AbortController();
    const listen = (target, type, fn) => target.addEventListener(type, fn, { signal: abort.signal });
    const hint = toolbar.querySelector(".learning-cosmos-hint");
    if (hint) hint.textContent = "点击星球或名称进入课程";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "button ghost small orbit-picker";
    toggle.textContent = "星系目录";
    catalogue.id = "learningOrbitIndex";
    toggle.setAttribute("aria-controls", catalogue.id);
    toolbar.prepend(toggle);
    const layer = document.createElement("div");
    layer.className = "orbit-labels";
    root.append(layer);
    const labels = new Map();
    function show(open, focus = false) {
      catalogue.hidden = !open;
      catalogue.classList.toggle("sr-only", !open);
      toggle.setAttribute("aria-expanded", String(open));
      if (open && focus) {
        const target = elements.chapterList?.querySelector("button[aria-current]") || elements.chapterList?.querySelector("button") || elements.galaxyList?.querySelector("button");
        target?.focus({ preventScroll: true });
        catalogue.scrollTop = 0;
      }
    }
    show(false);
    listen(toggle, "click", () => show(catalogue.hidden, true));
    listen(catalogue, "keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      show(false);
      toggle.focus({ preventScroll: true });
    });
    listen(catalogue, "click", event => {
      if (event.target.closest("button")) show(false);
    });
    const outside = event => {
      if (!catalogue.hidden && !catalogue.contains(event.target) && !toggle.contains(event.target)) show(false);
    };
    listen(document, "pointerdown", outside);
    listen(document, "focusin", outside);
    function rebuild(nodes) {
      const retained = new Set();
      nodes.forEach(node => {
        const galaxy = node.kind === "galaxy";
        const data = node.data || {};
        retained.add(node.id);
        let entry = labels.get(node.id);
        if (!entry) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "orbit-caption";
          button.dataset.kind = node.kind;
          button.dataset.orbitId = node.id;
          button.hidden = true;
          const name = document.createElement("strong");
          const secondary = document.createElement("small");
          entry = { button, name, secondary, node };
          button.append(name, secondary);
          button.addEventListener("click", () => activate(entry.node));
          layer.append(button);
          labels.set(node.id, entry);
        }
        entry.node = node;
        const title = galaxy ? data.course || node.label : node.label;
        if (entry.name.textContent !== title) entry.name.textContent = title;
        const totals = [];
        if (galaxy) totals.push((data.chapters?.length || 0) + " 章");
        if (data.questionCount) totals.push(data.questionCount + " 题");
        else if (data.materialCount) totals.push(data.materialCount + " 份资料");
        const info = totals.join(" · ");
        if (entry.secondary.textContent !== info) entry.secondary.textContent = info;
      });
      labels.forEach((entry, id) => {
        if (retained.has(id)) return;
        entry.button.remove();
        labels.delete(id);
      });
    }
    function place(node, x, y, visible, highlighted = false) {
      const button = labels.get(node.id)?.button;
      if (!button) return;
      if (button.hidden === visible) button.hidden = !visible;
      if (!visible) return;
      const transform = "translate3d(" + Math.round(x) + "px," + Math.round(y) + "px,0) translateX(-50%)";
      if (button.style.transform !== transform) button.style.transform = transform;
      button.classList.toggle("is-highlighted", highlighted);
    }
    function state(galaxy) {
      if (hint) hint.textContent = galaxy ? (galaxy.course || galaxy.name) + " · 选择章节" : "点击星球或名称进入课程";
      root.classList.toggle("orbit-focused", !!galaxy);
      show(false);
    }
    return {
      rebuild, place, state, close: () => show(false),
      destroy() {
        abort.abort();
        show(false);
        root.classList.remove("orbit-focused");
        catalogue.hidden = false;
        layer.remove();
        toggle.remove();
      },
    };
  }

  function mountSearch(options = {}) {
    const host = options.root;
    const doc = host?.ownerDocument;
    if (!host || !doc?.createElement) return null;
    const id = `cosmos-search-${++searchInstanceId}`;
    const kindLabels = { all: "全部", course: "课程", chapter: "章节", material: "资料", question: "题目" };
    let entries = buildSearchIndex(options);
    let rows = [];
    let controls = [];
    let kind = "all";
    let active = -1;
    let destroyed = false;
    let composing = false;
    const listeners = [];
    function element(tag, className, text) {
      const node = doc.createElement(tag);
      node.className = className || "";
      if (text !== undefined) node.textContent = text;
      return node;
    }
    function listen(target, event, handler) { target.addEventListener(event, handler); listeners.push(() => target.removeEventListener(event, handler)); }
    const root = element("section", "cosmos-search");
    root.setAttribute("aria-label", "学习内容检索");
    const shell = element("div", "cosmos-search-shell");
    const label = element("label", "cosmos-search-label", "检索");
    label.htmlFor = `${id}-input`;
    const input = element("input", "cosmos-search-input");
    input.id = `${id}-input`;
    input.type = "search";
    input.placeholder = "搜索课程、章节、资料或题目";
    input.autocomplete = "off";
    input.maxLength = 240;
    input.setAttribute("aria-label", "搜索课程、章节、资料或题目");
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", `${id}-results`);
    input.setAttribute("aria-expanded", "false");
    const clear = element("button", "cosmos-search-clear", "×");
    clear.type = "button";
    clear.hidden = true;
    clear.setAttribute("aria-label", "清除检索");
    shell.append(label, input, clear);
    const panel = element("div", "cosmos-search-panel");
    panel.hidden = true;
    const filters = element("div", "cosmos-search-filters");
    filters.setAttribute("aria-label", "检索类型");
    const filterButtons = Object.entries(kindLabels).map(([value, title]) => {
      const control = element("button", "cosmos-search-kind", title);
      control.type = "button";
      control.setAttribute("aria-pressed", String(value === kind));
      listen(control, "click", () => { kind = value; render(); input.focus(); });
      filters.append(control);
      return [value, control];
    });
    const status = element("p", "cosmos-search-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const results = element("ul", "cosmos-search-results");
    results.id = `${id}-results`;
    results.setAttribute("role", "listbox");
    results.setAttribute("aria-label", "检索结果");
    panel.append(filters, status, results);
    root.append(shell, panel);
    host.append(root);
    function close() {
      panel.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      active = -1;
    }
    function setActive(index) {
      active = index;
      controls.forEach((control, i) => control.setAttribute("aria-selected", String(i === active)));
      if (active >= 0 && controls[active]) {
        input.setAttribute("aria-activedescendant", controls[active].id);
        controls[active].scrollIntoView?.({ block: "nearest" });
      } else input.removeAttribute("aria-activedescendant");
    }
    function activate(entry) {
      // An old button retained by a pointer/assistive device cannot open a record
      // removed by an account or permission refresh.
      if (destroyed || !entries.includes(entry)) return;
      const { searchBody, searchTitle, ...destination } = entry;
      close();
      try {
        Promise.resolve(options.onOpenResult?.(destination)).catch(() => {
          if (!destroyed) { render(); status.textContent = "暂时无法打开，请重试。"; }
        });
      } catch (_) { render(); status.textContent = "暂时无法打开，请重试。"; }
    }
    function render() {
      if (destroyed) return;
      const query = input.value.trim();
      rows = searchCatalog(entries, query, { kind });
      active = -1;
      clear.hidden = !input.value;
      filters.hidden = !query;
      panel.hidden = false;
      input.setAttribute("aria-expanded", "true");
      input.removeAttribute("aria-activedescendant");
      for (const [value, control] of filterButtons) control.setAttribute("aria-pressed", String(value === kind));
      status.textContent = !query ? "输入关键词，直接打开对应课程、章节、资料或题目。"
        : rows.length ? `${rows.length === 24 ? "前 24" : rows.length} 条结果 · ↑↓ 选择，回车打开`
          : "没有匹配内容，试试课程名或其他关键词。";
      controls = [];
      results.replaceChildren(...rows.map((entry, index) => {
        const item = element("li");
        item.setAttribute("role", "presentation");
        const control = element("button", "cosmos-search-result");
        control.id = `${id}-result-${index}`;
        control.type = "button";
        control.setAttribute("role", "option");
        control.setAttribute("aria-selected", "false");
        const type = element("span", "cosmos-search-result-kind", kindLabels[entry.kind]);
        const text = element("span", "cosmos-search-result-copy");
        // Search results are plain text and can be truncated mid-formula.
        const label = entry.title.replace(/\$([^$]+)\$/g, (_, value) => value.replace(/\^2(?!\d)/g, "²").replace(/\^3(?!\d)/g, "³"));
        const title = element("strong", "", label);
        const context = element("small", "", [entry.course, entry.kind !== "chapter" ? entry.chapter : ""].filter(Boolean).join(" / ") || kindLabels[entry.kind]);
        text.append(title, context);
        control.append(type, text);
        control.addEventListener("click", () => activate(entry));
        item.append(control);
        controls.push(control);
        return item;
      }));
    }
    listen(input, "focus", render);
    listen(input, "input", () => { if (!composing) render(); });
    listen(input, "compositionstart", () => { composing = true; });
    listen(input, "compositionend", () => { composing = false; render(); });
    listen(input, "keydown", event => {
      if (event.isComposing || composing) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (panel.hidden) render();
        if (rows.length) setActive((active + (event.key === "ArrowDown" ? 1 : active < 0 ? 0 : -1) + rows.length) % rows.length);
      } else if (event.key === "Enter" && rows.length && !panel.hidden) {
        event.preventDefault();
        activate(rows[Math.max(0, active)]);
      }
    });
    listen(clear, "click", () => { input.value = ""; kind = "all"; render(); input.focus(); });
    listen(root, "keydown", event => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      input.focus();
      close();
    });
    listen(root, "focusout", event => { if (event.relatedTarget && !root.contains(event.relatedTarget)) close(); });
    listen(doc, "pointerdown", event => { if (!root.contains(event.target)) close(); });
    return {
      update(next = {}) {
        if (destroyed) return;
        Object.assign(options, next);
        entries = buildSearchIndex(options);
        // A permission or owner refresh must remove the old results immediately,
        // even while the panel is closed.
        if (!panel.hidden) render();
        else { rows = []; controls = []; results.replaceChildren(); }
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        listeners.forEach(remove => remove());
        entries = []; rows = []; controls = [];
        root.remove();
      },
    };
  }

  function createCosmosState(options) {
    const source = options && typeof options === "object" ? options : {};
    const galaxyViewport = source.galaxyViewport && typeof source.galaxyViewport === "object"
      ? { ...source.galaxyViewport }
      : { x: 0, y: 0, zoom: 1 };
    return {
      galaxies: Array.isArray(source.galaxies) ? source.galaxies : [],
      layer: "galaxies",
      focusedGalaxyId: null,
      selectedChapterId: null,
      viewport: { ...galaxyViewport },
      galaxyViewport,
      catalog: buildCatalog(source),
    };
  }

  function focusGalaxy(state, id) {
    const galaxyId = normalizeText(id, "");
    if (!state || typeof state !== "object" || !galaxyId || !Object.prototype.hasOwnProperty.call(state.catalog || {}, galaxyId)) return state;
    return {
      ...state,
      layer: "chapters",
      focusedGalaxyId: galaxyId,
      selectedChapterId: null,
      galaxyViewport: { ...(state.viewport || state.galaxyViewport) },
    };
  }

  function returnToGalaxyLayer(state) {
    if (!state || typeof state !== "object") return state;
    return {
      ...state,
      layer: "galaxies",
      focusedGalaxyId: null,
      selectedChapterId: null,
      viewport: state.galaxyViewport && typeof state.galaxyViewport === "object" ? { ...state.galaxyViewport } : { x: 0, y: 0, zoom: 1 },
    };
  }

  function selectChapter(state, id) {
    const chapterId = normalizeText(id, "");
    if (!state || typeof state !== "object" || state.layer !== "chapters" || !chapterId) return state;
    const validChapters = state.catalog?.[state.focusedGalaxyId];
    if (!Array.isArray(validChapters) || !validChapters.includes(chapterId)) return state;
    return { ...state, selectedChapterId: chapterId };
  }

  function clampZoom(value) {
    const zoom = Number(value);
    return Math.min(1.8, Math.max(0.55, Number.isFinite(zoom) ? zoom : 1));
  }

  function clampDepth(value) {
    const depth = Number(value);
    return Math.min(1, Math.max(0, Number.isFinite(depth) ? depth : 0));
  }

  function depthScale(value) {
    return 0.74 + clampDepth(value) * 0.52;
  }

  function nodeVisual(node) {
    const depth = clampDepth(node?.depth);
    const scale = Number.isFinite(Number(node?.scale)) ? Number(node.scale) : depthScale(depth);
    const radius = Math.max(2, Number(node?.radius) || 0) * Math.max(0.5, scale);
    const alpha = Math.min(1, Math.max(0, Number(node?.alpha ?? 1) * (0.72 + depth * 0.28)));
    return { depth, scale, radius, alpha };
  }

  function screenToWorld(point, viewport, size) {
    const zoom = clampZoom(viewport?.zoom);
    return {
      x: (Number(point?.x) - Number(size?.width || 0) / 2) / zoom + Number(viewport?.x || 0),
      y: (Number(point?.y) - Number(size?.height || 0) / 2) / zoom + Number(viewport?.y || 0),
    };
  }

  function hitTestNode(point, nodes) {
    let match = null;
    let distance = Infinity;
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node || node.visible === false || Number(node.alpha ?? 1) <= 0.05) continue;
      const dx = Number(point?.x) - Number(node.x);
      const dy = Number(point?.y) - Number(node.y);
      const candidate = Math.hypot(dx, dy);
      if (candidate <= Number(node.radius || 0) && candidate < distance) {
        match = node;
        distance = candidate;
      }
    }
    return match;
  }

  function transitionFrame(start, end, progress) {
    const amount = Math.min(1, Math.max(0, Number(progress) || 0));
    if (amount === 0) return { ...start };
    if (amount === 1) return { ...end };
    const eased = 1 - Math.pow(1 - amount, 3);
    const result = { ...start };
    for (const key of Object.keys(end || {})) {
      result[key] = Number.isFinite(start?.[key]) && Number.isFinite(end[key])
        ? start[key] + (end[key] - start[key]) * eased
        : (amount < 0.5 ? start?.[key] : end[key]);
    }
    return result;
  }

  function createPointerRecord(point) { return { start: { ...point }, current: { ...point }, maxDistance: 0 }; }
  function movePointerRecord(record, point) { return { ...record, current: { ...point }, maxDistance: Math.max(record.maxDistance, Math.hypot(point.x - record.start.x, point.y - record.start.y)) }; }
  function midpoint(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  function pinchViewport(gesture, points, size) {
    const currentMidpoint = midpoint(points.a, points.b);
    const distance = Math.hypot(points.a.x - points.b.x, points.a.y - points.b.y);
    const zoom = clampZoom(gesture.startZoom * distance / Math.max(1, gesture.startDistance));
    const anchor = screenToWorld(gesture.startMidpoint, gesture.startViewport, size);
    return { x: anchor.x - (currentMidpoint.x - size.width / 2) / zoom, y: anchor.y - (currentMidpoint.y - size.height / 2) / zoom, zoom };
  }
  function projectPoint(point, viewport, size) { return { x: (point.x - viewport.x) * viewport.zoom + size.width / 2, y: (point.y - viewport.y) * viewport.zoom + size.height / 2 }; }
  function buildSceneNodes(galaxies, state, transition, viewport, size) {
    const target = transition?.targetGalaxy || galaxies.find((item) => item.id === state.focusedGalaxyId);
    const progress = Math.min(1, Math.max(0, Number(transition?.progress ?? (state.layer === "chapters" ? 1 : 0)) || 0));
    const enteringChapters = transition?.toLayer === "chapters";
    const leavingChapters = transition?.fromLayer === "chapters" && transition?.toLayer === "galaxies";
    const galaxyNodes = galaxies.map((galaxy) => {
      const point = projectPoint(galaxy.position, viewport, size);
      const isTarget = galaxy.id === target?.id;
      const peerAlpha = leavingChapters ? .12 + progress * .88 : 1 - progress * .88;
      const targetScale = enteringChapters ? 1 + progress * .45 : leavingChapters ? 1 + (1 - progress) * .45 : 1;
      const peerDepth = leavingChapters ? galaxy.position.depth * progress : galaxy.position.depth * (1 - progress);
      const depth = isTarget ? galaxy.position.depth : peerDepth;
      return { ...point, id: galaxy.id, kind: "galaxy", label: galaxy.name, radius: (15 + galaxy.position.depth * 7) * (isTarget ? targetScale : 1), scale: depthScale(depth), visible: state.layer === "galaxies" || !!transition, alpha: isTarget ? 1 : peerAlpha, depth };
    });
    if (!target || (!transition && state.layer !== "chapters")) return galaxyNodes;
    const core = projectPoint(target.position, viewport, size);
    const expansion = transition
      ? enteringChapters
        ? Math.max(0, (progress - .5) / .5)
        : leavingChapters
          ? 1 - Math.max(0, (progress - .5) / .5)
          : 0
      : 1;
    const chapterNodes = target.chapters.map((chapter, index) => { const angle = index / Math.max(1, target.chapters.length) * Math.PI * 2 + chapter.position.depth; const radius = 42 + (index % 3) * 24; return { x: core.x + Math.cos(angle) * radius * expansion, y: core.y + Math.sin(angle) * radius * expansion, coreX: core.x, coreY: core.y, id: chapter.id, galaxyId: target.id, kind: "chapter", label: chapter.label, radius: 8, scale: depthScale(chapter.position.depth), depth: chapter.position.depth, visible: expansion > 0, alpha: expansion }; });
    return galaxyNodes.concat(chapterNodes);
  }

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function vector3(value, fallback = { x: 0, y: 0, z: 0 }) {
    return {
      x: finiteNumber(value?.x, fallback.x),
      y: finiteNumber(value?.y, fallback.y),
      z: finiteNumber(value?.z, fallback.z),
    };
  }

  function vectorLength(value) {
    return Math.hypot(value.x, value.y, value.z);
  }

  function clampVector(value, maximum) {
    const vector = vector3(value);
    const length = vectorLength(vector);
    const limit = Math.max(0, finiteNumber(maximum));
    if (!length || !limit || length <= limit) return vector;
    const scale = limit / length;
    return { x: vector.x * scale, y: vector.y * scale, z: vector.z * scale };
  }

  function deterministicDirection(seed) {
    const hash = hashString(String(seed));
    const azimuth = (hash % 10000) / 10000 * Math.PI * 2;
    const z = ((hash >>> 13) % 2001) / 1000 - 1;
    const radius = Math.sqrt(Math.max(0, 1 - z * z));
    return { x: Math.cos(azimuth) * radius, y: Math.sin(azimuth) * radius, z };
  }

  function createPhysicsGraph(galaxies, options = {}) {
    const config = {
      maxDt: 1 / 30,
      damping: 4.2,
      maxSpeed: 240,
      springStrength: 3.4,
      repulsion: 3600,
      collisionStrength: 18,
      centerStrength: 0.008,
      homeStrength: 0.018,
      ...(options.config || {}),
    };
    const nodes = [];
    const edges = [];
    const nodeById = new Map();

    function insertNode(node) {
      nodes.push(node);
      nodeById.set(node.id, node);
      return node;
    }

    (Array.isArray(galaxies) ? galaxies : []).forEach((galaxy, galaxyIndex) => {
      if (!galaxy?.id) return;
      const stable = galaxy.position || stablePosition(galaxy.id, galaxyIndex, galaxies.length);
      const galaxyPosition = {
        x: (finiteNumber(stable.x, 50) - 50) * 1.38,
        y: (50 - finiteNumber(stable.y, 50)) * 1.08,
        z: (finiteNumber(stable.depth, 0.5) - 0.5) * 240,
      };
      const galaxyNode = insertNode({
        id: galaxy.id,
        sourceId: galaxy.id,
        galaxyId: galaxy.id,
        chapterId: null,
        kind: "galaxy",
        label: galaxy.name || galaxy.title || galaxy.id,
        data: galaxy,
        position: { ...galaxyPosition },
        home: { ...galaxyPosition },
        velocity: { x: 0, y: 0, z: 0 },
        mass: 2.8,
        radius: 18 + Math.min(8, Math.sqrt(Math.max(0, finiteNumber(galaxy.questionCount))) * 0.45),
        dragTarget: null,
        dragging: false,
        pinned: false,
      });

      const chapters = Array.isArray(galaxy.chapters) ? galaxy.chapters : [];
      chapters.forEach((chapter, chapterIndex) => {
        const baseId = normalizeText(chapter?.id, `${galaxy.id}-chapter-${chapterIndex + 1}`);
        const id = nodeById.has(baseId) ? `${galaxy.id}::${baseId}` : baseId;
        const direction = deterministicDirection(`${galaxy.id}:${baseId}`);
        const orbit = 58 + (chapterIndex % 3) * 14 + ((hashString(baseId) >>> 9) % 12);
        const chapterPosition = {
          x: galaxyPosition.x + direction.x * orbit,
          y: galaxyPosition.y + direction.y * orbit,
          z: galaxyPosition.z + direction.z * orbit * 0.72,
        };
        insertNode({
          id,
          sourceId: baseId,
          galaxyId: galaxy.id,
          chapterId: baseId,
          kind: "chapter",
          label: chapter.label || baseId,
          data: chapter,
          position: { ...chapterPosition },
          home: { ...chapterPosition },
          velocity: { x: 0, y: 0, z: 0 },
          mass: 1,
          radius: 7 + Math.min(3, finiteNumber(chapter.masteryPercent) / 34),
          dragTarget: null,
          dragging: false,
          pinned: false,
        });
        edges.push({
          id: `${galaxy.id}->${id}`,
          source: galaxyNode.id,
          target: id,
          restLength: orbit,
          strength: config.springStrength,
          kind: "chapter-link",
        });
      });
    });

    return { nodes, edges, nodeById, config, tick: 0 };
  }

  function physicsNode(graph, id) {
    if (!graph || !id) return null;
    if (graph.nodeById instanceof Map) return graph.nodeById.get(id) || null;
    return graph.nodes?.find((node) => node.id === id) || null;
  }

  function startNodeDrag(graph, id) {
    const node = physicsNode(graph, id);
    if (!node) return null;
    node.dragging = true;
    node.pinned = true;
    node.dragTarget = { ...node.position };
    node.velocity = { x: 0, y: 0, z: 0 };
    return node;
  }

  function dragNodeTo(graph, id, point) {
    const node = physicsNode(graph, id);
    if (!node) return null;
    if (!node.dragging) startNodeDrag(graph, id);
    node.dragTarget = vector3(point, node.position);
    return node;
  }

  function releaseNode(graph, id, velocity = { x: 0, y: 0, z: 0 }) {
    const node = physicsNode(graph, id);
    if (!node) return null;
    node.dragging = false;
    node.pinned = false;
    node.dragTarget = null;
    node.velocity = clampVector(velocity, graph?.config?.maxSpeed || 240);
    return node;
  }

  function chooseRaycastHit(intersections, layer = "overview") {
    const visibleHits = (Array.isArray(intersections) ? intersections : [])
      .filter((intersection) => intersection?.object?.visible !== false);
    if (!visibleHits.length) return null;
    if (layer === "chapters") {
      return visibleHits.find((intersection) => intersection.object?.userData?.kind === "chapter") || visibleHits[0];
    }
    return visibleHits[0];
  }

  function labelScreenCompensation(cameraDistance, groupScale, referenceDistance = 540) {
    const reference = Math.max(1, finiteNumber(referenceDistance, 540));
    const distance = Math.min(reference * 1.8, Math.max(reference * 0.36, finiteNumber(cameraDistance, reference)));
    return (distance / reference) / Math.max(0.001, finiteNumber(groupScale, 1));
  }

  function stepPhysics(graph, dt, options = {}) {
    if (!graph?.nodes?.length) return graph;
    const config = graph.config || {};
    const timeStep = Math.max(0, Math.min(finiteNumber(dt), finiteNumber(config.maxDt, 1 / 30)));
    if (!timeStep) return graph;

    if (options.reducedMotion) {
      graph.nodes.forEach((node) => {
        if (node.dragTarget) node.position = vector3(node.dragTarget, node.position);
        node.velocity = { x: 0, y: 0, z: 0 };
      });
      graph.tick = finiteNumber(graph.tick) + 1;
      return graph;
    }

    const forces = new Map(graph.nodes.map((node) => [node.id, { x: 0, y: 0, z: 0 }]));
    graph.nodes.forEach((node) => {
      if (node.dragTarget) {
        node.position = vector3(node.dragTarget, node.position);
        node.velocity = { x: 0, y: 0, z: 0 };
      }
    });

    for (const edge of graph.edges || []) {
      const source = physicsNode(graph, edge.source);
      const target = physicsNode(graph, edge.target);
      if (!source || !target) continue;
      const delta = {
        x: target.position.x - source.position.x,
        y: target.position.y - source.position.y,
        z: target.position.z - source.position.z,
      };
      const distance = Math.max(0.0001, vectorLength(delta));
      const amount = (distance - finiteNumber(edge.restLength, 60)) * finiteNumber(edge.strength, config.springStrength || 3.4) / distance;
      const force = { x: delta.x * amount, y: delta.y * amount, z: delta.z * amount };
      const sourceForce = forces.get(source.id);
      const targetForce = forces.get(target.id);
      sourceForce.x += force.x; sourceForce.y += force.y; sourceForce.z += force.z;
      targetForce.x -= force.x; targetForce.y -= force.y; targetForce.z -= force.z;
    }

    for (let leftIndex = 0; leftIndex < graph.nodes.length; leftIndex += 1) {
      const left = graph.nodes[leftIndex];
      for (let rightIndex = leftIndex + 1; rightIndex < graph.nodes.length; rightIndex += 1) {
        const right = graph.nodes[rightIndex];
        let delta = {
          x: right.position.x - left.position.x,
          y: right.position.y - left.position.y,
          z: right.position.z - left.position.z,
        };
        let distance = vectorLength(delta);
        if (distance < 0.0001) {
          delta = deterministicDirection(`${left.id}|${right.id}|${graph.tick}`);
          distance = 0.0001;
        } else {
          delta = { x: delta.x / distance, y: delta.y / distance, z: delta.z / distance };
        }
        const minimum = finiteNumber(left.radius, 8) + finiteNumber(right.radius, 8) + 7;
        const inverseSquare = finiteNumber(config.repulsion, 3600) / Math.max(64, distance * distance);
        const collision = distance < minimum ? (minimum - distance) * finiteNumber(config.collisionStrength, 18) : 0;
        const amount = inverseSquare + collision;
        const leftForce = forces.get(left.id);
        const rightForce = forces.get(right.id);
        leftForce.x -= delta.x * amount; leftForce.y -= delta.y * amount; leftForce.z -= delta.z * amount;
        rightForce.x += delta.x * amount; rightForce.y += delta.y * amount; rightForce.z += delta.z * amount;
      }
    }

    const damping = Math.exp(-finiteNumber(config.damping, 4.2) * timeStep);
    for (const node of graph.nodes) {
      if (node.dragTarget || node.pinned) continue;
      const force = forces.get(node.id);
      const homeStrength = finiteNumber(config.homeStrength, 0.018) * (node.kind === "galaxy" ? 1 : 0.55);
      force.x += (node.home.x - node.position.x) * homeStrength - node.position.x * finiteNumber(config.centerStrength, 0.008);
      force.y += (node.home.y - node.position.y) * homeStrength - node.position.y * finiteNumber(config.centerStrength, 0.008);
      force.z += (node.home.z - node.position.z) * homeStrength - node.position.z * finiteNumber(config.centerStrength, 0.008);
      const inverseMass = 1 / Math.max(0.1, finiteNumber(node.mass, 1));
      node.velocity = clampVector({
        x: (node.velocity.x + force.x * inverseMass * timeStep) * damping,
        y: (node.velocity.y + force.y * inverseMass * timeStep) * damping,
        z: (node.velocity.z + force.z * inverseMass * timeStep) * damping,
      }, finiteNumber(config.maxSpeed, 240));
      node.position = {
        x: node.position.x + node.velocity.x * timeStep,
        y: node.position.y + node.velocity.y * timeStep,
        z: node.position.z + node.velocity.z * timeStep,
      };
      if (![node.position.x, node.position.y, node.position.z].every(Number.isFinite)) {
        node.position = { ...node.home };
        node.velocity = { x: 0, y: 0, z: 0 };
      }
    }
    graph.tick = finiteNumber(graph.tick) + 1;
    return graph;
  }

  function createCameraState(options = {}) {
    return {
      position: vector3(options.position, { x: 0, y: 34, z: 520 }),
      target: vector3(options.target, { x: 0, y: 0, z: 0 }),
      fov: Math.min(72, Math.max(28, finiteNumber(options.fov, 46))),
      near: Math.max(0.01, finiteNumber(options.near, 0.1)),
      far: Math.max(1200, finiteNumber(options.far, 2400)),
    };
  }

  function cameraTransition(start, end, progress) {
    const amount = Math.min(1, Math.max(0, finiteNumber(progress)));
    const eased = amount < 0.5 ? 4 * amount * amount * amount : 1 - Math.pow(-2 * amount + 2, 3) / 2;
    const from = createCameraState(start);
    const to = createCameraState(end);
    const interpolate = (left, right) => ({
      x: left.x + (right.x - left.x) * eased,
      y: left.y + (right.y - left.y) * eased,
      z: left.z + (right.z - left.z) * eased,
    });
    return {
      position: interpolate(from.position, to.position),
      target: interpolate(from.target, to.target),
      fov: from.fov + (to.fov - from.fov) * eased,
      near: from.near + (to.near - from.near) * eased,
      far: from.far + (to.far - from.far) * eased,
    };
  }

  function createView(options) {
    const source = options && typeof options === "object" ? options : {};
    const canvas = source.canvas;
    const context = canvas?.getContext?.("2d");
    if (!canvas || !context) throw new Error("Learning Cosmos requires a Canvas 2D context");
    const galaxies = Array.isArray(source.galaxies) ? source.galaxies : [];
    const elements = source.elements || {};
    const reducedMotion = typeof source.reducedMotion === "boolean" ? source.reducedMotion : !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const raf = globalThis.requestAnimationFrame || ((callback) => globalThis.setTimeout(() => callback(Date.now()), 16));
    const caf = globalThis.cancelAnimationFrame || globalThis.clearTimeout;
    const initialViewport = { x: 50, y: 50, zoom: 1 };
    let state = createCosmosState({ galaxies, galaxyViewport: initialViewport });
    let transition = null;
    let frameId = 0;
    let destroyed = false;
    let transitionLock = false;
    let nodes = [];
    let keyboardNodeId = null;
    let archiveActive = false;
    const pointers = new Map();
    let gesture = null;
    let size = { width: Math.max(1, Math.round(canvas.getBoundingClientRect().width)), height: Math.max(1, Math.round(canvas.getBoundingClientRect().height)) };
    const callbacks = { practice: source.onOpenPractice, material: source.onOpenMaterial, review: source.onOpenReview };

    const random = (seed) => (hashString(seed) % 10000) / 10000;
    const farStars = Array.from({ length: 110 }, (_, index) => ({ x: random(`sx${index}`) * 100, y: random(`sy${index}`) * 100, r: 0.25 + random(`sr${index}`) * 0.75 }));
    const filaments = Array.from({ length: 18 }, (_, index) => ({ angle: random(`fa${index}`) * Math.PI * 2, bend: random(`fb${index}`) - 0.5, hue: index % 5 === 0 ? 28 : 174 + index * 2 }));
    const qaEnabled = isLocalQaEnvironment();
    let qaHookOwner = false;

    function exposeQaHook() {
      if (!qaEnabled || typeof Object.defineProperty !== "function") return;
      try {
        // Keep the public QA snapshot read-only and unavailable outside local QA renders.
        Object.defineProperty(globalThis, "__learningCosmosQA", {
          configurable: true,
          enumerable: false,
          get: () => Object.freeze({
            layer: state.layer,
            selectedGalaxyId: state.focusedGalaxyId || null,
            particleCount: farStars.length + filaments.length + nodes.filter((node) => node.visible !== false).length,
            reducedMotion: reducedMotion,
          }),
        });
        qaHookOwner = true;
      } catch (_) {
        // A host page may have sealed globals; QA remains best-effort in that case.
      }
    }

    function resize() {
      const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
      const { width, height } = size;
      const backingWidth = Math.max(1, Math.round(width * ratio));
      const backingHeight = Math.max(1, Math.round(height * ratio));
      if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
        canvas.width = backingWidth; canvas.height = backingHeight;
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      return { width, height };
    }
    function setSize() {
      const rect = canvas.getBoundingClientRect();
      const nextSize = { width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) };
      // Writing canvas.width/height in draw() can itself notify ResizeObserver;
      // avoid a mobile-only feedback loop when the CSS size did not change.
      if (nextSize.width === size.width && nextSize.height === size.height) return;
      size = nextSize;
      draw();
    }
    // A window resize listener is sufficient for this full-viewport stage and
    // avoids Chromium's mobile ResizeObserver loop warning when the canvas
    // backing bitmap is resized during draw.
    const resizeListener = () => setSize();
    globalThis.addEventListener?.("resize", resizeListener);
    function setViewport(next) {
      const candidate = next && typeof next === "object" ? next : {};
      const viewport = {
        x: Number.isFinite(Number(candidate.x)) ? Number(candidate.x) : state.viewport.x,
        y: Number.isFinite(Number(candidate.y)) ? Number(candidate.y) : state.viewport.y,
        zoom: clampZoom(candidate.zoom ?? state.viewport.zoom),
      };
      state = { ...state, viewport };
      return viewport;
    }
    function sceneNodes(size) {
      return buildSceneNodes(galaxies, state, transition, state.viewport, size);
    }
    function draw() {
      if (destroyed) return;
      const size = resize();
      context.clearRect(0, 0, size.width, size.height);
      const gradient = context.createRadialGradient(size.width * 0.52, size.height * 0.48, 5, size.width * 0.52, size.height * 0.48, Math.max(size.width, size.height) * 0.72);
      gradient.addColorStop(0, "#102c46"); gradient.addColorStop(0.5, "#071829"); gradient.addColorStop(1, "#020711");
      context.fillStyle = gradient; context.fillRect(0, 0, size.width, size.height);
      context.fillStyle = "rgba(211,247,255,.72)";
      for (const star of farStars) { context.beginPath(); context.arc(star.x * size.width / 100, star.y * size.height / 100, star.r, 0, Math.PI * 2); context.fill(); }
      context.save(); context.translate(size.width * 0.52, size.height * 0.49); context.globalCompositeOperation = "screen";
      for (const filament of filaments) { context.beginPath(); context.moveTo(0, 0); const length = Math.min(size.width, size.height) * (0.24 + Math.abs(filament.bend) * 0.18); context.quadraticCurveTo(Math.cos(filament.angle + filament.bend) * length * .55, Math.sin(filament.angle + filament.bend) * length * .55, Math.cos(filament.angle) * length, Math.sin(filament.angle) * length); context.strokeStyle = `hsla(${filament.hue}, 82%, 66%, .18)`; context.lineWidth = filament.hue === 28 ? 3 : 1.5; context.stroke(); }
      context.restore();
      nodes = sceneNodes(size);
      context.strokeStyle = "rgba(110,231,214,.18)"; for (const node of nodes.filter((item) => item.kind === "chapter" && item.visible)) { context.beginPath(); context.moveTo(node.coreX, node.coreY); context.lineTo(node.x, node.y); context.stroke(); }
      for (const node of nodes) { if (!node.visible) continue; const visual = nodeVisual(node); context.globalAlpha = visual.alpha; const glow = context.createRadialGradient(node.x, node.y, 1, node.x, node.y, visual.radius * 2.4); glow.addColorStop(0, node.kind === "galaxy" ? "#ffb35c" : "#b7ffe6"); glow.addColorStop(.35, "#55dced"); glow.addColorStop(1, "rgba(24,116,180,0)"); context.fillStyle = glow; context.beginPath(); context.arc(node.x, node.y, visual.radius * 2.4, 0, Math.PI * 2); context.fill(); context.fillStyle = "#eaffff"; context.beginPath(); context.arc(node.x, node.y, Math.max(3, visual.radius * .3), 0, Math.PI * 2); context.fill(); if (state.viewport.zoom >= .8) { context.font = "600 12px system-ui"; context.textAlign = "center"; context.fillText(node.label, node.x, node.y + visual.radius + 16); } }
      context.globalAlpha = 1;
    }
    function setCurrent(control, selected) {
      if (!control) return;
      if (selected) control.setAttribute?.("aria-current", "true");
      else control.removeAttribute?.("aria-current");
    }
    function button(label, handler, className, selected = false) { const item = document.createElement("button"); item.type = "button"; item.className = className || "button ghost small"; item.textContent = label; setCurrent(item, selected); item.addEventListener("click", handler); return item; }
    function renderGalaxyList() {
      if (!elements.galaxyList || typeof document === "undefined") return;
      elements.galaxyList.replaceChildren(...galaxies.map((galaxy) => { const li = document.createElement("li"); li.append(button(galaxy.name, () => focus(galaxy.id), undefined, state.layer === "chapters" && state.focusedGalaxyId === galaxy.id)); return li; }));
    }
    function renderChapterList(galaxy) {
      if (!elements.chapterList || typeof document === "undefined") return;
      const chapters = galaxy?.chapters || [];
      elements.chapterList.replaceChildren(...chapters.map((chapter) => { const li = document.createElement("li"); li.append(button(chapter.label, () => select(galaxy.id, chapter.id), undefined, state.selectedChapterId === chapter.id)); return li; }));
    }
    function renderGalaxyDetail(galaxy) {
      if (!elements.detail || typeof document === "undefined" || !galaxy) return;
      const heading = document.createElement("h3");
      heading.textContent = galaxy.name;
      const summary = document.createElement("p");
      summary.textContent = galaxy.chapters.length ? `${galaxy.chapters.length} 个章节` : "暂无章节";
      elements.detail.replaceChildren(heading, summary);
      elements.detail.classList?.add("is-visible");
    }
    function renderChapterDetail(galaxy, chapter) {
      if (!elements.detail || typeof document === "undefined" || !galaxy || !chapter) return;
      const heading = document.createElement("h3");
      heading.textContent = chapter.label;
      const galaxyId = galaxy.id;
      const payload = { galaxyId, routeId: galaxyId, chapterId: chapter.id, chapter };
      elements.detail.replaceChildren(
        heading,
        button("开始练习", () => callbacks.practice?.(payload), "button primary"),
        button("查看资料", () => callbacks.material?.(payload)),
        button("错题复习", () => callbacks.review?.(payload)),
      );
      elements.detail.classList?.add("is-visible");
    }
    function select(galaxyId, chapterId) {
      if (transitionLock) return;
      const galaxy = galaxies.find((item) => item.id === galaxyId); const chapter = galaxy?.chapters.find((item) => item.id === chapterId); if (!chapter) return;
      if (state.layer !== "chapters") state = focusGalaxy(state, galaxyId);
      if (state.layer !== "chapters" || state.focusedGalaxyId !== galaxyId) return;
      state = selectChapter(state, chapterId);
      renderGalaxyList();
      renderChapterList(galaxy);
      renderChapterDetail(galaxy, chapter);
      archiveActive = true;
      source.onSelectChapter?.({ galaxyId: galaxy.id, routeId: galaxy.id, chapterId: chapter.id, galaxy, chapter });
    }
    function clearSelection({ returnToOverview = false, reason = "api" } = {}) {
      const galaxy = galaxies.find((item) => item.id === state.focusedGalaxyId) || null;
      state = { ...state, selectedChapterId: null };
      archiveActive = false;
      renderGalaxyList();
      renderChapterList(galaxy);
      if (galaxy) renderGalaxyDetail(galaxy);
      else elements.detail?.replaceChildren?.();
      source.onClearSelection?.({ reason, galaxy });
      draw();
      if (returnToOverview && state.layer === "chapters") returnToGalaxies(false, reason);
      return true;
    }
    function activatePoint(point) { const hit = hitTestNode(point, nodes); if (hit?.kind === "galaxy") focus(hit.id); else if (hit?.kind === "chapter") select(hit.galaxyId, hit.id); else if (archiveActive) clearSelection({ reason: "blank" }); }
    function keyboardCandidates() { const kind = state.layer === "chapters" ? "chapter" : "galaxy"; return nodes.filter((node) => node.kind === kind && node.visible && node.alpha > 0.05); }
    function focusKeyboardControl(kind, index) { const list = kind === "chapter" ? elements.chapterList : elements.galaxyList; const controls = list?.querySelectorAll?.("button") || []; controls[index]?.focus?.(); }
    function keydown(event) {
      if (transitionLock) return;
      const candidates = keyboardCandidates();
      if (event.key === "Escape") { if (state.layer === "chapters") { event.preventDefault(); if (archiveActive) clearSelection({ reason: "escape" }); else returnToGalaxies(false, "back"); } return; }
      if (event.key === "Enter" || event.key === " ") {
        const target = candidates.find((node) => node.id === keyboardNodeId) || candidates[0];
        if (target) { event.preventDefault(); activatePoint(target); }
        return;
      }
      const direction = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
      if (!direction || !candidates.length) return;
      event.preventDefault();
      const current = candidates.findIndex((node) => node.id === keyboardNodeId);
      const index = (current < 0 ? (direction > 0 ? 0 : candidates.length - 1) : (current + direction + candidates.length) % candidates.length);
      keyboardNodeId = candidates[index].id;
      focusKeyboardControl(candidates[index].kind, index);
    }
    function animate(targetGalaxy, from, to, onEnd) {
      caf(frameId);
      transitionLock = true;
      if (reducedMotion) { setViewport(to); transition = null; transitionLock = false; onEnd?.(); draw(); return; }
      const started = performance.now(); const duration = 820;
      transition = { fromLayer: state.layer, toLayer: targetGalaxy ? "chapters" : "galaxies", targetGalaxy, startViewport: { ...from }, endViewport: { ...to }, progress: 0 };
      const tick = (now) => { const progress = Math.min(1, (now - started) / duration); setViewport(transitionFrame(from, to, progress)); transition.progress = progress; draw(); if (progress < 1) frameId = raf(tick); else { transition = null; transitionLock = false; onEnd?.(); draw(); } };
      frameId = raf(tick);
    }
    function focus(id) {
      if (transitionLock) return;
      const galaxy = galaxies.find((item) => item.id === id);
      if (!galaxy) return;
      const from = { ...state.viewport };
      const next = focusGalaxy(state, id);
      const target = { x: galaxy.position.x, y: galaxy.position.y, zoom: 1.35 };
      const renderFocusedState = () => {
        archiveActive = true;
        renderGalaxyList();
        renderChapterList(galaxy);
        renderGalaxyDetail(galaxy);
      };
      if (reducedMotion) {
        state = { ...next, viewport: { ...target } };
        renderFocusedState();
        source.onFocusGalaxy?.({ galaxy });
        draw();
        return;
      }
      animate(galaxy, from, target, () => {
        state = { ...state, viewport: { ...target } };
        renderFocusedState();
      });
      // Selection is committed before notifying consumers. Persisting progress can
      // refresh the galaxy model and cancel the camera tween; the chosen subject
      // and its archive must remain open even in that race.
      state = { ...next, viewport: { ...target } };
      renderFocusedState();
      source.onFocusGalaxy?.({ galaxy });
    }
    function returnToGalaxies(reset = false, reason = "back") { if (transitionLock || state.layer !== "chapters") return; const galaxy = galaxies.find((item) => item.id === state.focusedGalaxyId) || null; archiveActive = false; source.onClearSelection?.({ reason, galaxy }); const from = { ...state.viewport }; const returned = returnToGalaxyLayer(state); const target = reset ? { ...initialViewport } : { ...returned.viewport }; const next = reset ? { ...returned, viewport: target, galaxyViewport: target } : returned; animate(null, from, target, () => { state = next; renderGalaxyList(); renderChapterList(null); elements.detail?.replaceChildren?.(); }); }
    function resetView() { if (transitionLock) return; if (state.layer === "chapters") returnToGalaxies(true); else { const reset = { ...initialViewport }; setViewport(reset); state = { ...state, galaxyViewport: { ...reset } }; draw(); } }
    function localPoint(event) { return { x: event.offsetX ?? event.clientX, y: event.offsetY ?? event.clientY }; }
    function startPinch() { const ids = [...pointers.keys()].slice(0, 2); const a = pointers.get(ids[0]).current; const b = pointers.get(ids[1]).current; gesture = { kind: "pinch", ids, startDistance: Math.hypot(a.x - b.x, a.y - b.y), startMidpoint: midpoint(a, b), startViewport: { ...state.viewport }, startZoom: state.viewport.zoom }; }
    function pointerDown(event) { const point = localPoint(event); pointers.set(event.pointerId, createPointerRecord(point)); canvas.setPointerCapture?.(event.pointerId); if (pointers.size === 1) gesture = { kind: "single", id: event.pointerId, startViewport: { ...state.viewport }, allowClick: true }; else startPinch(); }
    function pointerMove(event) { const record = pointers.get(event.pointerId); if (!record) return; pointers.set(event.pointerId, movePointerRecord(record, localPoint(event))); if (gesture?.kind === "pinch") { const a = pointers.get(gesture.ids[0])?.current; const b = pointers.get(gesture.ids[1])?.current; if (a && b) setViewport(pinchViewport(gesture, { a, b }, size)); } else if (gesture?.kind === "single") { const pointer = pointers.get(gesture.id); setViewport({ x: gesture.startViewport.x - (pointer.current.x - pointer.start.x) / state.viewport.zoom, y: gesture.startViewport.y - (pointer.current.y - pointer.start.y) / state.viewport.zoom }); } draw(); }
    function finishPointer(event, activate) { const record = pointers.get(event.pointerId); const finalRecord = record ? movePointerRecord(record, localPoint(event)) : null; pointers.delete(event.pointerId); try { canvas.releasePointerCapture?.(event.pointerId); } catch (_) {} if (activate && finalRecord && pointers.size === 0 && finalRecord.maxDistance <= 5 && gesture?.kind === "single" && gesture.allowClick) activatePoint(finalRecord.current); if (pointers.size === 1) { const [id, remaining] = [...pointers.entries()][0]; pointers.set(id, createPointerRecord(remaining.current)); gesture = { kind: "single", id, startViewport: { ...state.viewport }, allowClick: false }; } else if (pointers.size >= 2) startPinch(); else gesture = null; draw(); }
    function pointerUp(event) { finishPointer(event, true); }
    function pointerCancel(event) { finishPointer(event, false); }
    function wheel(event) { event.preventDefault(); const size = { width: canvas.clientWidth, height: canvas.clientHeight }; const point = localPoint(event); const before = screenToWorld(point, state.viewport, size); const zoom = clampZoom(state.viewport.zoom * Math.exp(-event.deltaY * .001)); const after = screenToWorld(point, { ...state.viewport, zoom }, size); setViewport({ x: state.viewport.x + before.x - after.x, y: state.viewport.y + before.y - after.y, zoom }); draw(); }
    canvas.addEventListener("pointerdown", pointerDown); canvas.addEventListener("pointermove", pointerMove); canvas.addEventListener("pointerup", pointerUp); canvas.addEventListener("pointercancel", pointerCancel); canvas.addEventListener("wheel", wheel, { passive: false }); canvas.addEventListener("keydown", keydown);
    const backAction = () => returnToGalaxies(false, "back");
    elements.back?.addEventListener?.("click", backAction); elements.reset?.addEventListener?.("click", resetView);
    renderGalaxyList();
    draw();
    // setupLearningCosmos runs before routeTo("map") reveals the view, so the
    // first rect can be 0x0. Poll briefly for the route's first real layout
    // instead of leaving a stretched 1x1 bitmap behind the controls.
    let layoutAttempts = 0;
    const settleLayout = () => {
      if (destroyed) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) {
        if (layoutAttempts++ < 200) (globalThis.setTimeout || setTimeout)(settleLayout, 50);
        return;
      }
      setSize();
    };
    (globalThis.setTimeout || setTimeout)(settleLayout, 0);
    exposeQaHook();
    if (qaFocusFirstRequested() && galaxies[0]) {
      const focusFirst = () => { if (!destroyed) focus(galaxies[0].id); };
      if (reducedMotion) focusFirst();
      else (globalThis.setTimeout || setTimeout)(focusFirst, 0);
    }
    return {
      update(next) {
        if (Array.isArray(next?.galaxies)) {
          caf(frameId);
          transition = null;
          transitionLock = false;
          const currentViewport = { ...state.viewport };
          const currentGalaxyViewport = { ...state.galaxyViewport };
          galaxies.splice(0, galaxies.length, ...next.galaxies);
          const previousFocusedGalaxyId = state.focusedGalaxyId;
          const focusedGalaxy = galaxies.find((galaxy) => galaxy.id === previousFocusedGalaxyId) || null;
          const selectedChapter = focusedGalaxy?.chapters.find((chapter) => chapter.id === state.selectedChapterId) || null;
          const refreshed = createCosmosState({ galaxies, galaxyViewport: currentGalaxyViewport });
          state = {
            ...refreshed,
            layer: state.layer === "chapters" && focusedGalaxy ? "chapters" : "galaxies",
            focusedGalaxyId: focusedGalaxy ? focusedGalaxy.id : null,
            selectedChapterId: selectedChapter ? selectedChapter.id : null,
            viewport: currentViewport,
            galaxyViewport: currentGalaxyViewport,
          };
          renderGalaxyList();
          renderChapterList(focusedGalaxy);
          if (selectedChapter) renderChapterDetail(focusedGalaxy, selectedChapter);
          else if (focusedGalaxy) renderGalaxyDetail(focusedGalaxy);
          else elements.detail?.replaceChildren?.();
        }
        draw();
      },
      destroy() {
        if (archiveActive) source.onClearSelection?.({ reason: "destroy", galaxy: galaxies.find((item) => item.id === state.focusedGalaxyId) || null });
        archiveActive = false;
        destroyed = true;
        transitionLock = false;
        caf(frameId);
        globalThis.removeEventListener?.("resize", resizeListener);
        for (const id of pointers.keys()) { try { canvas.releasePointerCapture?.(id); } catch (_) {} }
        pointers.clear();
        gesture = null;
        transition = null;
        canvas.removeEventListener("pointerdown", pointerDown);
        canvas.removeEventListener("pointermove", pointerMove);
        canvas.removeEventListener("pointerup", pointerUp);
        canvas.removeEventListener("pointercancel", pointerCancel);
        canvas.removeEventListener("wheel", wheel);
        canvas.removeEventListener("keydown", keydown);
        elements.back?.removeEventListener?.("click", backAction);
        elements.reset?.removeEventListener?.("click", resetView);
        elements.galaxyList?.replaceChildren?.();
        elements.chapterList?.replaceChildren?.();
        elements.detail?.replaceChildren?.();
        Object.keys(callbacks).forEach((key) => { callbacks[key] = null; });
        nodes = [];
        keyboardNodeId = null;
        if (qaHookOwner) {
          try { delete globalThis.__learningCosmosQA; } catch (_) { /* sealed globals are harmless */ }
          qaHookOwner = false;
        }
      },
      resetView,
      clearSelection,
      focusGalaxy: focus,
      returnToGalaxies,
      get viewport() { return { ...state.viewport }; },
    };
  }

  return {
    buildGalaxyModel,
    buildSearchIndex,
    searchCatalog,
    mountSearch,
    mountOrbitUI,
    monitorMotion,
    orbitLayout,
    createCosmosState,
    focusGalaxy,
    returnToGalaxyLayer,
    selectChapter,
    stablePosition,
    clampZoom,
    clampDepth,
    depthScale,
    nodeVisual,
    screenToWorld,
    hitTestNode,
    transitionFrame,
    createPointerRecord,
    movePointerRecord,
    pinchViewport,
    buildSceneNodes,
    createPhysicsGraph,
    stepPhysics,
    startNodeDrag,
    dragNodeTo,
    releaseNode,
    chooseRaycastHit,
    labelScreenCompensation,
    createCameraState,
    cameraTransition,
    createView,
  };
});
