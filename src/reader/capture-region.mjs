const ATOMIC_CONTENT = "p,h1,h2,h3,h4,h5,h6,pre,table,ul,ol,figure,svg,canvas,mjx-container";

export function regionContains(outer, inner) {
  return Boolean(outer && inner && inner.x >= outer.x && inner.y >= outer.y
    && inner.x + inner.width <= outer.x + outer.width + 0.01
    && inner.y + inner.height <= outer.y + outer.height + 0.01);
}

export function visibleCaptureRegion(surface, size) {
  const root = surface.content.getBoundingClientRect();
  const viewport = surface.viewport.getBoundingClientRect();
  const zoom = surface.zoom || 1;
  const x = Math.max(0, Math.floor((viewport.left - root.left) / zoom));
  const y = Math.max(0, Math.floor((viewport.top - root.top) / zoom));
  return {
    x: Math.min(x, size.width - 1), y: Math.min(y, size.height - 1),
    width: Math.max(1, Math.min(size.width - x, 2048, Math.ceil(viewport.width / zoom) + 64)),
    height: Math.max(1, Math.min(size.height - y, 2048, Math.ceil(viewport.height / zoom) + 64)),
  };
}

// Select before html2canvas's document clone. Pruning in onclone is too late:
// its custom-element copier has already measured every MathJax descendant.
export function prepareCaptureRegion(content, bounds, zoom = 1) {
  const rootRect = content.getBoundingClientRect();
  const retained = new Set();
  const branches = new Map();
  const rects = new Map();
  const getRect = (node) => {
    if (!rects.has(node)) rects.set(node, node.getBoundingClientRect());
    return rects.get(node);
  };
  function retain(node) {
    retained.add(node);
    const children = [...node.children];
    const canPrune = children.length && !node.matches(ATOMIC_CONTENT)
      && ![...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim());
    if (!canPrune) {
      for (const child of node.querySelectorAll("*")) retained.add(child);
      return;
    }
    const kept = children.filter((child) => {
      const rect = getRect(child);
      return (rect.bottom - rootRect.top) / zoom >= bounds.y - 2
        && (rect.top - rootRect.top) / zoom <= bounds.y + bounds.height + 2;
    });
    if (kept.length !== children.length) branches.set(node, kept);
    kept.forEach(retain);
  }
  retain(content);
  const ancestors = new Set();
  for (let parent = content.parentElement; parent; parent = parent.parentElement) ancestors.add(parent);
  const head = content.ownerDocument.head;
  return {
    ignoreElement: node => !retained.has(node) && !ancestors.has(node) && node !== head && !head?.contains(node),
    visitClones(clonedRoot, visit) {
      function pair(source, clone) {
        visit(source, clone);
        const children = [...source.children].filter(child => retained.has(child));
        const clones = [...clone.children].filter(child => child.tagName !== "HTML2CANVASPSEUDOELEMENT");
        children.forEach((child, index) => { if (clones[index]) pair(child, clones[index]); });
        if (!branches.has(source)) return;
        const rect = getRect(source);
        const computed = getComputedStyle(source);
        Object.assign(clone.style, {
          position: "relative", boxSizing: "border-box", width: `${rect.width / zoom}px`,
          height: `${rect.height / zoom}px`, minHeight: "0", maxHeight: "none",
        });
        children.forEach((child, index) => {
          if (!clones[index]) return;
          const childRect = getRect(child);
          Object.assign(clones[index].style, {
            position: "absolute", boxSizing: "border-box", margin: "0",
            left: `${(childRect.left - rect.left) / zoom - parseFloat(computed.borderLeftWidth || 0)}px`,
            top: `${(childRect.top - rect.top) / zoom - parseFloat(computed.borderTopWidth || 0)}px`,
            width: `${childRect.width / zoom}px`, height: `${childRect.height / zoom}px`,
          });
        });
      }
      pair(content, clonedRoot);
      // The reader's zoom, crop-preview lift and paged clipping are presentation
      // effects; capture stays in the unscaled document coordinate system.
      for (let node = clonedRoot; node; node = node.parentElement) {
        node.style.setProperty("transform", "none", "important");
        node.style.setProperty("clip-path", "none", "important");
        node.style.setProperty("filter", "none", "important");
        node.style.setProperty("overflow", "visible", "important");
      }
    },
  };
}
