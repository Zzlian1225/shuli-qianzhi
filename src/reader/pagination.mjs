export function buildReadingPages(units, pageHeight) {
  const height = Math.max(100, Number(pageHeight) || 600);
  const rows = units.filter(unit => Number.isFinite(unit.start) && Number.isFinite(unit.end) && unit.end > unit.start).sort((a, b) => a.start - b.start);
  if (!rows.length) return [{ start: 0, end: height, overflow: false }];
  const pages = [];
  let start = 0;
  let end = 0;
  function finish() {
    if (end > start) pages.push({ start, end, overflow: end - start > height + 1 });
  }
  rows.forEach((unit, index) => {
    const following = rows[index + 1];
    const keepEnd = unit.keepWithNext && following && following.end - unit.start <= height ? following.end : unit.end;
    if (end > start && keepEnd - start > height) { finish(); start = unit.start; end = start; }
    end = Math.max(end, unit.end);
    if (unit.end - start > height) { finish(); start = rows[index + 1]?.start ?? end; end = start; }
  });
  finish();
  return pages;
}

export function readingPageForOffset(pages, offset) {
  let index = pages.findIndex(page => offset < page.end);
  if (index < 0) index = pages.length - 1;
  return Math.max(0, index);
}

export function mountReaderPagination({ viewport, stage, content, controls, getPositionRuntime }) {
  const modeKey = "shuliReaderMode:v1";
  let mode = "scroll";
  try { if (localStorage.getItem(modeKey) === "paged") mode = "paged"; } catch { /* A reading preference is optional. */ }
  let pages = [];
  let index = 0;
  let applying = false;
  let disposed = false;
  let timer;
  let frame;
  let lastTurn = 0;
  const spacer = document.createElement("div");
  spacer.className = "reader-page-spacer";
  spacer.setAttribute("aria-hidden", "true");
  viewport.append(spacer);
  const listeners = [];
  const listen = (node, event, handler, options) => { node.addEventListener(event, handler, options); listeners.push(() => node.removeEventListener(event, handler, options)); };
  const zoom = () => Number(viewport.dataset.zoom) || 1;
  const inset = () => parseFloat(getComputedStyle(viewport).paddingTop) || 32;
  const sourceOffset = () => Math.max(0, (viewport.getBoundingClientRect().top + inset() - content.getBoundingClientRect().top) / zoom());
  const availableHeight = () => Math.max(160, (viewport.clientHeight - inset() * 2) / zoom());
  function units() {
    const rootTop = content.getBoundingClientRect().top;
    const scale = zoom();
    const height = availableHeight();
    return [...content.querySelectorAll("[data-source-block-id]")].flatMap(node => {
      const rect = node.getBoundingClientRect();
      const unit = { start: Math.max(0, (rect.top - rootTop) / scale), end: (rect.bottom - rootTop) / scale, blockId: node.dataset.sourceBlockId, keepWithNext: node.dataset.sourceBlockType === "heading" };
      if (node.dataset.sourceBlockType !== "paragraph" || rect.height / scale <= height) return [unit];
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter(item => item.width > 0 && item.height > 0).sort((a, b) => a.top - b.top);
      const merged = [];
      for (const line of lines) {
        const start = (line.top - rootTop) / scale;
        const end = (line.bottom - rootTop) / scale;
        const previous = merged.at(-1);
        if (previous && start < previous.end - 1) previous.end = Math.max(previous.end, end);
        else merged.push({ start, end, blockId: unit.blockId });
      }
      return merged.length ? merged : [unit];
    });
  }
  function updateControls() {
    controls.hidden = mode !== "paged";
    document.body.dataset.readerMode = mode;
    document.querySelectorAll("select[data-reader-mode]").forEach(select => { select.value = mode; });
    const previous = controls.querySelector("[data-page-previous]");
    const next = controls.querySelector("[data-page-next]");
    previous.disabled = index <= 0;
    next.disabled = index >= pages.length - 1;
    controls.querySelector("[data-page-number]").textContent = `第 ${index + 1} / ${Math.max(1, pages.length)} 页`;
    controls.querySelector("[data-page-hint]").textContent = pages[index]?.overflow ? "本页内容较长，可上下滚动查看" : "";
  }
  function clip() {
    const page = pages[index];
    // Give even a short final page enough scroll range to align at the top.
    spacer.style.height = mode === "paged" ? `${viewport.clientHeight}px` : "0px";
    if (mode !== "paged" || !page) { stage.style.clipPath = ""; viewport.style.overflowY = ""; return; }
    const stageOffset = (content.getBoundingClientRect().top - stage.getBoundingClientRect().top) / zoom();
    stage.style.clipPath = `inset(${Math.max(0, page.start + stageOffset)}px 0 ${Math.max(0, stage.offsetHeight - page.end - stageOffset)}px 0)`;
    viewport.style.overflowY = page.overflow ? "auto" : "hidden";
  }
  function scrollToSource(offset) {
    applying = true;
    const top = viewport.scrollTop + content.getBoundingClientRect().top - viewport.getBoundingClientRect().top + offset * zoom() - inset();
    viewport.scrollTo({ top, behavior: "instant" });
    requestAnimationFrame(() => { applying = false; });
  }
  function showPage(nextIndex, { user = false, offset } = {}) {
    index = Math.min(Math.max(0, nextIndex), Math.max(0, pages.length - 1));
    clip();
    updateControls();
    if (mode === "paged" && pages[index]) scrollToSource(offset ?? pages[index].start);
    if (user) viewport.dispatchEvent(new CustomEvent("shuli:reader-page-turn"));
  }
  function recompute({ preserve = true } = {}) {
    if (mode !== "paged" || disposed) return;
    const point = sourceOffset();
    pages = buildReadingPages(units(), availableHeight());
    showPage(preserve ? readingPageForOffset(pages, point) : index);
  }
  function scheduleReflow() {
    clearTimeout(timer);
    timer = setTimeout(() => recompute(), 60);
  }
  function setMode(next) {
    if (!["paged", "scroll"].includes(next) || disposed) return;
    const position = getPositionRuntime()?.captureAnchor();
    cancelAnimationFrame(frame);
    mode = next;
    document.body.dataset.readerMode = mode;
    try { localStorage.setItem(modeKey, mode); } catch { /* Keep in-memory mode. */ }
    if (mode === "paged") recompute();
    else { clip(); updateControls(); }
    frame = requestAnimationFrame(() => { if (position && !disposed) getPositionRuntime()?.restoreAnchor(position); });
    window.dispatchEvent(new CustomEvent("shuli:reader-mode-changed", { detail: { mode } }));
  }
  function turn(delta) {
    if (mode !== "paged" || disposed) return;
    showPage(index + delta, { user: true });
  }
  const hasSelection = () => Boolean(window.getSelection()?.toString());
  const interactive = target => target?.closest("input,textarea,select,button,a,[contenteditable=true],.reader-cut-overlay");
  listen(controls.querySelector("[data-page-previous]"), "click", () => turn(-1));
  listen(controls.querySelector("[data-page-next]"), "click", () => turn(1));
  listen(viewport, "keydown", event => {
    if (mode !== "paged" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || interactive(event.target) || hasSelection()) return;
    if (["PageDown", "ArrowRight", "PageUp", "ArrowLeft"].includes(event.key)) {
      event.preventDefault();
      turn(["PageDown", "ArrowRight"].includes(event.key) ? 1 : -1);
    }
  });
  listen(viewport, "wheel", event => {
    if (mode !== "paged" || event.ctrlKey || event.metaKey || hasSelection() || interactive(event.target)) return;
    const nested = event.target.closest(".math-block,.note-table-wrap,pre");
    if (nested && (nested.scrollWidth > nested.clientWidth || nested.scrollHeight > nested.clientHeight)) return;
    const page = pages[index];
    const point = sourceOffset();
    if (page?.overflow && ((event.deltaY > 0 && point + availableHeight() < page.end - 2) || (event.deltaY < 0 && point > page.start + 2))) return;
    event.preventDefault();
    if (Math.abs(event.deltaY) >= 8 && performance.now() - lastTurn > 280) { lastTurn = performance.now(); turn(event.deltaY > 0 ? 1 : -1); }
  }, { passive: false });
  listen(viewport, "scroll", () => {
    if (mode !== "paged" || applying) return;
    const point = sourceOffset();
    const currentPage = pages[index];
    if (currentPage?.overflow && point >= currentPage.start - 2 && point <= currentPage.end + 2) return;
    const next = readingPageForOffset(pages, point);
    if (next !== index) { index = next; clip(); updateControls(); }
  }, { passive: true });
  const observer = new ResizeObserver(scheduleReflow);
  const zoomObserver = new MutationObserver(scheduleReflow);
  zoomObserver.observe(viewport, { attributes: true, attributeFilter: ["data-zoom"] });
  observer.observe(content);
  observer.observe(viewport);
  document.fonts?.ready.then(scheduleReflow);
  updateControls();
  if (mode === "paged") recompute();
  return {
    get mode() { return mode; },
    get snapshot() { return { mode, index, pages: pages.map(page => ({ ...page })) }; },
    setMode, turn, reflow: scheduleReflow,
    reveal(node, offset = 0) {
      if (mode !== "paged") return false;
      pages = buildReadingPages(units(), availableHeight());
      const root = content.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      const point = (rect.top - root.top + rect.height * offset) / zoom();
      const targetIndex = readingPageForOffset(pages, point);
      const targetPage = pages[targetIndex];
      showPage(targetIndex, { offset: targetPage?.overflow ? Math.min(point, targetPage.end - availableHeight()) : undefined });
      return true;
    },
    dispose() { disposed = true; clearTimeout(timer); cancelAnimationFrame(frame); observer.disconnect(); zoomObserver.disconnect(); spacer.remove(); listeners.forEach(remove => remove()); stage.style.clipPath = ""; viewport.style.overflowY = ""; },
  };
}
