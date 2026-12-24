import { normalizeTextSelection } from "./reading-location.mjs";

const excluded = 'script,style,noscript,[data-reader-decoration],[aria-hidden="true"],mjx-assistive-mml';
const atomic = 'mjx-container,math,.math-fallback,[data-source-block-type="math"],img,br';
const elementOf = node => node?.nodeType === 1 ? node : node?.parentElement;

// Math is a single opaque unit. Its visual/assistive descendants must never double
// the text offsets; decorations are in a separate overlay and excluded defensively.
function textMap(block) {
  const parts = [];
  let text = "";
  function visit(node) {
    if (node.nodeType === 3) {
      parts.push({ node, start: text.length, end: text.length + node.data.length });
      text += node.data;
    } else if (node.nodeType === 1) {
      if (node.matches(atomic)) { text += "\ufffc"; return; }
      if (node.matches(excluded)) return;
      for (const child of node.childNodes) visit(child);
    }
  }
  visit(block);
  return { text, parts };
}

function boundaryOffset(block, node, offset, map) {
  const part = map.parts.find(part => part.node === node);
  if (part) return part.start + offset;
  // Selection APIs may return element boundaries (e.g. selectNodeContents(strong)).
  const boundary = document.createRange();
  boundary.setStart(node, offset); boundary.collapse(true);
  for (const item of map.parts) {
    const probe = document.createRange(); probe.selectNodeContents(item.node);
    if (boundary.compareBoundaryPoints(Range.START_TO_START, probe) <= 0) return item.start;
  }
  return block.contains(node) ? map.text.length : null;
}

export function readTextSelection(content, selected = window.getSelection()) {
  if (!selected?.rangeCount || selected.isCollapsed) return null;
  const range = selected.getRangeAt(0);
  const start = elementOf(range.startContainer)?.closest("[data-source-block-id]");
  const end = elementOf(range.endContainer)?.closest("[data-source-block-id]");
  if (!start || !content.contains(start)) return null;
  if (start !== end) return { error: "请在同一段内选词或选句；跨段内容可以分别批注。" };
  if (elementOf(range.startContainer)?.closest(atomic) || elementOf(range.endContainer)?.closest(atomic)) {
    return { error: "公式可使用段落批注，请选中公式旁的文字，或从批注按钮进入。" };
  }
  const map = textMap(start);
  const from = boundaryOffset(start, range.startContainer, range.startOffset, map);
  const to = boundaryOffset(start, range.endContainer, range.endOffset, map);
  const text = map.text.slice(from, to);
  if (text.includes("\ufffc")) return { error: "请选中不跨越公式或图片的文字；公式可以使用段落批注。" };
  if (text.length > 1000) return { error: "一次最多批注 1000 个字，请缩小选择范围。" };
  const selection = normalizeTextSelection({ start: from, end: to, text, prefix: map.text.slice(Math.max(0, from - 64), from), suffix: map.text.slice(to, to + 64) });
  return selection ? { block: start, selection, rect: range.getBoundingClientRect() } : null;
}

export function highlightTextSelection(block, value) {
  clearTextHighlight();
  const selection = normalizeTextSelection(value);
  if (!block || !selection) return false;
  const map = textMap(block);
  const { start, end, text, prefix, suffix } = selection;
  // Even when an unchanged paragraph relocates, renderer changes must not
  // highlight the wrong occurrence of a repeated word.
  if (map.text.slice(start, end) !== text || !map.text.slice(0, start).endsWith(prefix) || !map.text.slice(end).startsWith(suffix)) return false;
  const first = map.parts.find(part => part.start <= start && part.end > start);
  const last = map.parts.find(part => part.start < end && part.end >= end);
  if (!first || !last) return false;
  const range = document.createRange();
  range.setStart(first.node, start - first.start); range.setEnd(last.node, end - last.start);
  if (globalThis.CSS?.highlights && globalThis.Highlight) {
    // The current CSS optimizer predates this standard selector. Register its
    // static rule in the supporting browser so builds keep their normal checks.
    if (!document.getElementById('readerAnnotationHighlightStyle')) {
      const style = document.createElement('style'); style.id = 'readerAnnotationHighlightStyle'; document.head.append(style);
      style.sheet?.insertRule('::highlight(reader-annotation) { background: color-mix(in srgb, var(--reader-cut-edge) 24%, transparent); color: inherit; }');
    }
    CSS.highlights.set("reader-annotation", new Highlight(range));
  }
  else { const selected = window.getSelection(); selected.removeAllRanges(); selected.addRange(range); }
  return true;
}

export function clearTextHighlight() { globalThis.CSS?.highlights?.delete("reader-annotation"); }
