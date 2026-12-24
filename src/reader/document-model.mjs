const CALLOUT_TYPES = new Set(["definition", "theorem", "proof", "example", "exercise", "solution", "tip", "warning", "info", "note", "important"]);

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function plainText(value) {
  return String(value ?? "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/!?(?:\[([^\]]*)\])\([^)]*\)/g, "$1")
    .replace(/[*_`$]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function slug(value, fallback = "block") {
  return plainText(value)
    .normalize("NFKC")
    .toLocaleLowerCase("zh-CN")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 54) || fallback;
}

function fnv1a(value) {
  let hash = 0x811c9dc5;
  for (const character of String(value)) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function safeUrl(value, { image = false } = {}) {
  const url = text(value).replace(/&amp;/g, "&");
  if (!url || /^(?:javascript|data|blob|file):/i.test(url)) return "";
  if (/^[a-z][a-z\d+.-]*:/i.test(url) && !/^https?:/i.test(url) && !(image === false && /^mailto:/i.test(url))) return "";
  return escapeHtml(url);
}

function inlineMarkdown(value) {
  const tokens = [];
  let source = String(value ?? "");
  source = source.replace(/!\[([^\]]*)\]\((\S+?)(?:\s+"width:(\d{1,4})")?\)/g, (_match, alt, url, width) => {
    const src = safeUrl(url, { image: true });
    const html = src
      ? `<img src="${src}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async"${width ? ` data-suggested-width="${Math.min(1600, Number(width))}" style="--reader-image-width:${Math.min(1600, Number(width))}px"` : ""}>`
      : `<span class="reader-broken-media">图片地址已阻止</span>`;
    tokens.push(html);
    return `\u0000${tokens.length - 1}\u0000`;
  });
  source = source.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, url) => {
    const href = safeUrl(url);
    const html = href ? `<a href="${href}">${escapeHtml(label)}</a>` : `<span>${escapeHtml(label)}</span>`;
    tokens.push(html);
    return `\u0000${tokens.length - 1}\u0000`;
  });
  return escapeHtml(source)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\u0000(\d+)\u0000/g, (_match, index) => tokens[Number(index)] || "");
}

function stripInternalBlocks(markdown) {
  return String(markdown ?? "")
    .replace(/^---[\s\S]*?---\s*/m, "")
    .replace(/<!-- DATA-ANALYSIS-NAV:START -->[\s\S]*?<!-- DATA-ANALYSIS-NAV:END -->/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

function blockAttributes(id, type, extra = {}) {
  return `data-source-block-id="${id}" data-source-block-type="${type}"${Object.entries(extra).map(([key, value]) => ` data-${key}="${escapeHtml(value)}"`).join("")}`;
}

export function createStudyDocument(markdown) {
  const source = stripInternalBlocks(markdown);
  if (!source) {
    const id = "source-empty-811c9dc5";
    return {
      html: `<section class="reader-empty-document" ${blockAttributes(id, "empty")}><h2>资料正文暂时为空</h2><p>请检查 Obsidian 原文件或重新执行资料导入。</p></section>`,
      toc: [],
      blocks: [{ id, type: "empty", text: "资料正文暂时为空", sourceText: "" }],
    };
  }

  const html = [];
  const blocks = [];
  const toc = [];
  const occurrences = new Map();
  const paragraph = [];
  const quote = [];
  let unordered = [];
  let ordered = [];
  let table = [];
  let code = null;
  let math = null;

  function nextId(type, raw) {
    const base = `source-${type}-${slug(raw)}-${fnv1a(`${type}\n${raw}`)}`;
    const count = (occurrences.get(base) || 0) + 1;
    occurrences.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  }

  function pushBlock(type, raw, render, extra = {}) {
    const normalizedRaw = String(raw ?? "").trim();
    const id = nextId(type, normalizedRaw);
    html.push(render(id));
    blocks.push({ id, type, text: plainText(normalizedRaw), sourceText: normalizedRaw, ...extra });
    return id;
  }

  function flushParagraph() {
    if (!paragraph.length) return;
    const raw = paragraph.join(" ");
    pushBlock("paragraph", raw, (id) => `<p ${blockAttributes(id, "paragraph")}>${inlineMarkdown(raw)}</p>`);
    paragraph.length = 0;
  }

  function flushQuote() {
    if (!quote.length) return;
    const header = quote[0].match(/^\[!([^\]]+)\]\s*(.*)$/i);
    const requestedType = slug(header?.[1] || "note");
    const calloutType = CALLOUT_TYPES.has(requestedType) ? requestedType : "note";
    const title = text(header?.[2]) || ({ definition: "定义", theorem: "定理", proof: "证明", example: "例题", exercise: "练习", solution: "解答", warning: "注意", tip: "提示" }[calloutType] || "笔记");
    const body = (header ? quote.slice(1) : quote).filter(Boolean);
    const raw = quote.join("\n");
    pushBlock("callout", raw, (id) => `<blockquote class="note-callout" ${blockAttributes(id, "callout", { "callout-type": calloutType })}><header>${escapeHtml(title)}</header>${body.map((line) => `<p>${inlineMarkdown(line)}</p>`).join("")}</blockquote>`, { calloutType });
    quote.length = 0;
  }

  function flushLists() {
    if (unordered.length) {
      const raw = unordered.join("\n");
      pushBlock("list", raw, (id) => `<ul ${blockAttributes(id, "list")}>${unordered.map((item) => `<li>${inlineMarkdown(item)}</li>`).join("")}</ul>`, { ordered: false });
      unordered = [];
    }
    if (ordered.length) {
      const raw = ordered.join("\n");
      pushBlock("list", raw, (id) => `<ol ${blockAttributes(id, "list")}>${ordered.map((item) => `<li>${inlineMarkdown(item)}</li>`).join("")}</ol>`, { ordered: true });
      ordered = [];
    }
  }

  function flushTable() {
    if (!table.length) return;
    const raw = table.join("\n");
    const rows = table
      .filter((row) => !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(row))
      .map((row, rowIndex) => {
        const cells = row.trim().replace(/^\||\|$/g, "").split("|").map((cell) => inlineMarkdown(cell.trim()));
        const tag = rowIndex === 0 ? "th" : "td";
        return `<tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join("")}</tr>`;
      }).join("");
    pushBlock("table", raw, (id) => `<div class="note-table-wrap" role="group" tabindex="0" aria-label="可横向滚动的表格" ${blockAttributes(id, "table")}><table>${rows}</table></div>`);
    table = [];
  }

  function flushAll() {
    flushParagraph();
    flushQuote();
    flushLists();
    flushTable();
  }

  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (math !== null) {
      if (trimmed === "$$") {
        const raw = math.join("\n");
        pushBlock("math", raw, (id) => `<div class="math-block" role="group" tabindex="0" aria-label="可横向滚动的数学公式" ${blockAttributes(id, "math")}>$$\n${escapeHtml(raw)}\n$$</div>`);
        math = null;
      } else math.push(line);
      continue;
    }
    if (code !== null) {
      if (trimmed.startsWith("```")) {
        const raw = code.join("\n");
        pushBlock("code", raw, (id) => `<pre tabindex="0" ${blockAttributes(id, "code")}><code>${escapeHtml(raw)}</code></pre>`);
        code = null;
      } else code.push(line);
      continue;
    }
    if (trimmed === "$$") { flushAll(); math = []; continue; }
    if (trimmed.startsWith("```")) { flushAll(); code = []; continue; }
    if (!trimmed) { flushAll(); continue; }
    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) { flushParagraph(); flushLists(); flushTable(); quote.push(quoteMatch[1]); continue; }
    flushQuote();
    if (/^\|.+\|$/.test(trimmed)) { flushParagraph(); flushLists(); table.push(line); continue; }
    flushTable();
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph(); flushLists();
      const sourceLevel = heading[1].length;
      const level = Math.min(sourceLevel + 1, 6);
      const title = plainText(heading[2]);
      const id = pushBlock("heading", heading[2], (blockId) => `<h${level} id="${blockId}" ${blockAttributes(blockId, "heading", { "heading-level": sourceLevel })}>${inlineMarkdown(heading[2])}</h${level}>`, { level: sourceLevel });
      if (sourceLevel <= 3) toc.push({ id, title, level: sourceLevel });
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      flushAll();
      pushBlock("divider", trimmed, (id) => `<hr ${blockAttributes(id, "divider")}>`);
      continue;
    }
    const unorderedMatch = line.match(/^\s*[-*]\s+(.+)$/);
    if (unorderedMatch) { flushParagraph(); ordered = []; unordered.push(unorderedMatch[1]); continue; }
    const orderedMatch = line.match(/^\s*\d+[.、]\s+(.+)$/);
    if (orderedMatch) { flushParagraph(); unordered = []; ordered.push(orderedMatch[1]); continue; }
    paragraph.push(trimmed);
  }
  flushAll();
  if (code !== null) {
    const raw = code.join("\n");
    pushBlock("code", raw, (id) => `<pre tabindex="0" ${blockAttributes(id, "code")}><code>${escapeHtml(raw)}</code></pre>`);
  }
  if (math !== null) {
    const raw = math.join("\n");
    pushBlock("math", raw, (id) => `<div class="math-block" tabindex="0" ${blockAttributes(id, "math")}>$$\n${escapeHtml(raw)}\n$$</div>`);
  }
  return { html: html.join("\n"), toc, blocks };
}

export function intersectSemanticBlocks(blocks = [], bounds = {}) {
  const left = Number(bounds.x) || 0;
  const top = Number(bounds.y) || 0;
  const right = left + Math.max(0, Number(bounds.width) || 0);
  const bottom = top + Math.max(0, Number(bounds.height) || 0);
  return blocks.filter((block) => {
    const box = block?.bounds || {};
    const blockLeft = Number(box.x) || 0;
    const blockTop = Number(box.y) || 0;
    const blockRight = blockLeft + Math.max(0, Number(box.width) || 0);
    const blockBottom = blockTop + Math.max(0, Number(box.height) || 0);
    return blockRight >= left && blockLeft <= right && blockBottom >= top && blockTop <= bottom;
  }).map((block) => String(block.id)).filter(Boolean);
}
