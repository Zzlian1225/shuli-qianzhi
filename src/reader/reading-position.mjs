import { createReadingDocument, createSourceAnchor, resolveSourceAnchor, normalizeSourceAnchor, sourceAnchorHref, sourceAnchorFromUrl } from "./reading-location.mjs";
import { highlightTextSelection } from "./text-selection.mjs";
import { createReadingHistory, readingOwnerKey } from "./reading-history.mjs";

// Keep DOM geometry and browser lifecycle out of the source identity/storage model.
export function mountReadingPosition({ material, markdown, blocks, viewport, content, notice, getSession }) {
  let storage;
  try { storage = window.localStorage; } catch { /* Reading remains available without storage. */ }
  const ownerKey = readingOwnerKey(getSession());
  const history = createReadingHistory({ storage, ownerKey });
  const nodes = [...content.querySelectorAll("[data-source-block-id]")];
  const nodeById = new Map(nodes.map(node => [node.dataset.sourceBlockId, node]));
  const listeners = [];
  let documentModel = null;
  let disposed = false;
  let generation = 0;
  let dirty = false;
  let saveTimer;
  let restoreTimer;
  let restoreAnchor = null;
  let layoutAnchor = null;
  let lastAppliedTop = viewport.scrollTop;
  let storageWarningShown = false;
  const originalOverflowAnchor = viewport.style.overflowAnchor;
  const sameOwner = () => readingOwnerKey(getSession()) === ownerKey;
  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  };
  const stopRestore = () => {
    restoreAnchor = null;
    clearTimeout(restoreTimer);
  };
  function capture() {
    if (!documentModel) return null;
    const line = viewport.getBoundingClientRect().top + 32;
    const node = nodes.find(item => item.getBoundingClientRect().bottom > line && item.getBoundingClientRect().height > 0) || nodes.at(-1);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return createSourceAnchor(documentModel, node.dataset.sourceBlockId, Math.max(0, (line - rect.top) / Math.max(1, rect.height)));
  }
  function apply(anchor) {
    if (disposed || !sameOwner()) return false;
    const resolved = resolveSourceAnchor(documentModel, anchor);
    const node = nodeById.get(resolved.blockId);
    if (!node) return false;
    if (window.__readerPaging?.reveal(node, resolved.offset)) {
      lastAppliedTop = viewport.scrollTop;
      return true;
    }
    const rect = node.getBoundingClientRect();
    const top = viewport.scrollTop + rect.top - viewport.getBoundingClientRect().top + rect.height * resolved.offset - 32;
    viewport.scrollTo({ top, behavior: "instant" });
    lastAppliedTop = viewport.scrollTop;
    return true;
  }
  function showNotice(message, quote = "") {
    if (!notice || disposed || !sameOwner()) return;
    notice.replaceChildren();
    const messageNode = document.createElement("p");
    messageNode.textContent = message;
    notice.append(messageNode);
    if (quote) {
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      const excerpt = document.createElement("blockquote");
      summary.textContent = "查看上次记录的内容";
      excerpt.textContent = quote;
      details.append(summary, excerpt);
      notice.append(details);
    }
    const actions = document.createElement("div");
    actions.className = "reader-position-actions";
    const start = document.createElement("button");
    start.type = "button";
    start.textContent = "从头阅读";
    start.addEventListener("click", () => {
      if (!sameOwner()) return;
      generation++;
      stopRestore();
      layoutAnchor = null;
      history.remove(material.id);
      if (nodes[0]) window.__readerPaging?.reveal(nodes[0]);
      viewport.scrollTo({ top: 0, behavior: "instant" });
      lastAppliedTop = viewport.scrollTop;
      dirty = true;
      notice.hidden = true;
      // An explicit reset also clears a stale source link on reload.
      const url = new URL(location.href);
      for (const key of ["block", "revision", "blockKey", "copies", "offset"]) url.searchParams.delete(key);
      url.hash = "";
      window.history.replaceState(window.history.state, "", url);
      flush();
    });
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "关闭提示";
    dismiss.addEventListener("click", () => { notice.hidden = true; });
    actions.append(start, dismiss);
    notice.append(actions);
    notice.hidden = false;
  }
  function flush() {
    clearTimeout(saveTimer);
    if (!dirty || disposed || !sameOwner()) return;
    const anchor = capture();
    if (!anchor) return;
    const result = history.save({ anchor, title: material.title });
    dirty = false;
    if (!result.saved && !storageWarningShown) {
      storageWarningShown = true;
      showNotice("本机未能保存阅读位置，你仍可继续阅读。请检查浏览器的存储设置。");
    }
  }
  function intent() {
    generation++;
    stopRestore();
    layoutAnchor = null;
    viewport.style.overflowAnchor = originalOverflowAnchor;
  }
  listen(viewport, "wheel", intent, { passive: true });
  listen(viewport, "touchstart", intent, { passive: true });
  listen(viewport, "pointerdown", intent, { passive: true });
  listen(viewport, "keydown", event => {
    if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) intent();
  });
  listen(viewport, "scroll", () => {
    if (Math.abs(viewport.scrollTop - lastAppliedTop) < 2) return;
    lastAppliedTop = viewport.scrollTop;
    intent();
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 450);
  }, { passive: true });
  listen(window, "pagehide", flush);
  listen(document, "visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  listen(window, "storage", event => {
    if (event.key === "mathStudySession" && !sameOwner()) {
      intent();
      dirty = false;
      if (notice) { notice.hidden = true; notice.replaceChildren(); }
    }
  });
  const observer = new ResizeObserver(() => { if (restoreAnchor) apply(restoreAnchor); });
  observer.observe(content);
  const initialGeneration = generation;
  const ready = createReadingDocument(material.id, markdown, blocks).then(model => {
    if (disposed) return null;
    documentModel = model;
    if (!sameOwner()) return model;
    if (generation !== initialGeneration) { if (dirty) flush(); return model; }
    const url = new URL(location.href);
    const hasSource = ["block", "revision", "blockKey", "copies", "offset"].some(key => url.searchParams.has(key));
    let anchor;
    if (hasSource) anchor = sourceAnchorFromUrl(url);
    else if (url.hash) {
      let id;
      try { id = decodeURIComponent(url.hash.slice(1)); } catch { id = ""; }
      anchor = createSourceAnchor(model, id);
      // Let existing non-block heading links keep their native behavior.
      if (!anchor) return model;
    } else anchor = history.get(material.id)?.anchor;
    if (!anchor && !hasSource) return model;
    const resolved = resolveSourceAnchor(model, anchor);
    if (!resolved.blockId) {
      showNotice(resolved.status === "invalid" ? "来源位置无效，请从目录选择阅读内容。" : "资料已更新，原来的阅读位置已变化。请查看上次记录的内容，或从头阅读。", anchor?.quote);
      // Do not replace an unresolved record until the reader actually moves.
      return model;
    }
    showNotice(resolved.status === "relocated"
      ? "资料已有更新，已找到原来的段落 · 阅读记录仅保存在本机"
      : hasSource ? "已定位到素材原文 · 阅读记录仅保存在本机" : "已回到上次阅读位置 · 阅读记录仅保存在本机");
    restoreAnchor = anchor;
    apply(anchor);
    // Late fonts, images and math can reflow text. User input always ends this correction window.
    restoreTimer = setTimeout(stopRestore, 12000);
    document.fonts?.ready.then(() => { if (restoreAnchor) apply(restoreAnchor); });
    return model;
  }).catch(() => {
    showNotice("当前浏览器暂时无法记录精确阅读位置，你仍可继续阅读。");
    return null;
  });
  return {
    ready,
    captureAnchor() {
      return documentModel && sameOwner() ? capture() : null;
    },
    restoreAnchor(anchor) {
      if (!documentModel || !sameOwner() || !apply(anchor)) return false;
      if (anchor.selection) highlightTextSelection(nodeById.get(resolveSourceAnchor(documentModel, anchor).blockId), anchor.selection);
      return true;
    },
    anchorForBlock(blockId, selection) {
      if (!documentModel || disposed || !sameOwner()) return null;
      const anchor = createSourceAnchor(documentModel, blockId);
      if (!anchor) return null;
      return normalizeSourceAnchor({ ...anchor, ...(selection ? { selection } : {}) });
    },
    resolveAnchor(anchor) {
      if (!documentModel || disposed || !sameOwner()) return null;
      return nodeById.get(resolveSourceAnchor(documentModel, anchor).blockId) || null;
    },
    async sourceHref(blockId) {
      const model = await ready;
      return model && !disposed && sameOwner() ? sourceAnchorHref(createSourceAnchor(model, blockId)) : null;
    },
    preserveLayout() {
      if (!documentModel || disposed) return;
      layoutAnchor ||= capture();
      viewport.style.overflowAnchor = "none";
      const currentGeneration = generation;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!layoutAnchor || generation !== currentGeneration || disposed) return;
        apply(layoutAnchor);
        layoutAnchor = null;
        viewport.style.overflowAnchor = originalOverflowAnchor;
      }));
    },
    dispose() {
      flush();
      disposed = true;
      stopRestore();
      clearTimeout(saveTimer);
      observer.disconnect();
      viewport.style.overflowAnchor = originalOverflowAnchor;
      listeners.forEach(remove => remove());
    },
  };
}
