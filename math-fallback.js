(() => {
  const commandMap = {
    alpha: "α",
    beta: "β",
    chi: "χ",
    delta: "δ",
    Delta: "Δ",
    epsilon: "ε",
    gamma: "γ",
    lambda: "λ",
    mu: "μ",
    pi: "π",
    sigma: "σ",
    theta: "θ",
    varepsilon: "ε",
    varphi: "φ",
    phi: "φ",
    omega: "ω",
    infty: "∞",
    cdot: "·",
    times: "×",
    pm: "±",
    mp: "∓",
    approx: "≈",
    sim: "∼",
    ne: "≠",
    neq: "≠",
    ge: "≥",
    geq: "≥",
    le: "≤",
    leq: "≤",
    gt: ">",
    lt: "<",
    to: "→",
    rightarrow: "→",
    Rightarrow: "⇒",
    leftarrow: "←",
    mid: "|",
    sum: "∑",
    prod: "∏",
    int: "∫",
    cdots: "⋯",
    ldots: "…",
  };

  const skipTags = new Set(["CODE", "PRE", "SCRIPT", "STYLE", "TEXTAREA", "MJX-CONTAINER"]);

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function readGroup(source, start) {
    if (source[start] !== "{") return ["", start];
    let depth = 0;
    for (let i = start; i < source.length; i += 1) {
      if (source[i] === "{") depth += 1;
      if (source[i] === "}") depth -= 1;
      if (depth === 0) return [source.slice(start + 1, i), i + 1];
    }
    return [source.slice(start + 1), source.length];
  }

  function readBracket(source, start) {
    if (source[start] !== "[") return ["", start];
    const end = source.indexOf("]", start + 1);
    if (end === -1) return ["", start];
    return [source.slice(start + 1, end), end + 1];
  }

  function readAtom(source, start) {
    if (source[start] === "{") return readGroup(source, start);
    if (source[start] === "\\") {
      const match = source.slice(start + 1).match(/^[A-Za-z]+/);
      if (match) {
        const raw = `\\${match[0]}`;
        return [raw, start + raw.length];
      }
    }
    return [source[start] || "", start + 1];
  }

  function renderCommand(name) {
    if (commandMap[name]) return escapeHtml(commandMap[name]);
    if (["left", "right", "quad", "qquad"].includes(name)) return "";
    if ([",", ";", ":", "!"].includes(name)) return "";
    return escapeHtml(name);
  }

  function renderLatex(source) {
    let tex = String(source)
      .replace(/\\begin\{(?:aligned|align|array|cases)\}/g, "")
      .replace(/\\end\{(?:aligned|align|array|cases)\}/g, "")
      .replace(/\\\\/g, "  ");
    let output = "";

    for (let i = 0; i < tex.length; i += 1) {
      const char = tex[i];

      if (char === "\\") {
        const match = tex.slice(i + 1).match(/^[A-Za-z]+/);
        if (!match) {
          output += escapeHtml(tex[i + 1] || "");
          i += 1;
          continue;
        }

        const command = match[0];
        i += command.length;

        if (command === "frac" || command === "dfrac" || command === "tfrac") {
          const [numerator, afterNumerator] = readGroup(tex, i + 1);
          const [denominator, afterDenominator] = readGroup(tex, afterNumerator);
          output += `<span class="math-frac"><span>${renderLatex(numerator)}</span><span>${renderLatex(denominator)}</span></span>`;
          i = afterDenominator - 1;
          continue;
        }

        if (command === "sqrt") {
          let cursor = i + 1;
          if (tex[cursor] === "[") {
            const [, afterBracket] = readBracket(tex, cursor);
            cursor = afterBracket;
          }
          const [radicand, afterRadicand] = readGroup(tex, cursor);
          output += `√<span class="math-root">${renderLatex(radicand)}</span>`;
          i = afterRadicand - 1;
          continue;
        }

        if (command === "bar" || command === "overline") {
          const [body, afterBody] = readGroup(tex, i + 1);
          output += `<span class="math-overline">${renderLatex(body)}</span>`;
          i = afterBody - 1;
          continue;
        }

        if (command === "hat" || command === "widehat") {
          const [body, afterBody] = readGroup(tex, i + 1);
          output += `<span class="math-hat">${renderLatex(body)}</span>`;
          i = afterBody - 1;
          continue;
        }

        if (["text", "mathrm", "operatorname"].includes(command)) {
          const [body, afterBody] = readGroup(tex, i + 1);
          output += escapeHtml(body);
          i = afterBody - 1;
          continue;
        }

        output += renderCommand(command);
        continue;
      }

      if (char === "^" || char === "_") {
        const [atom, afterAtom] = readAtom(tex, i + 1);
        const tag = char === "^" ? "sup" : "sub";
        output += `<${tag}>${renderLatex(atom)}</${tag}>`;
        i = afterAtom - 1;
        continue;
      }

      if (char === "{" || char === "}") continue;
      output += escapeHtml(char);
    }

    return output.replace(/\s+/g, " ").trim();
  }

  function replaceFormulasInText(text) {
    const fragment = document.createDocumentFragment();
    const pattern = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
    let cursor = 0;
    let match;

    while ((match = pattern.exec(text))) {
      if (match.index > cursor) fragment.append(document.createTextNode(text.slice(cursor, match.index)));
      const raw = match[0];
      const isDisplay = raw.startsWith("$$");
      const latex = isDisplay ? raw.slice(2, -2) : raw.slice(1, -1);
      const wrapper = document.createElement(isDisplay ? "div" : "span");
      wrapper.className = `math-rendered ${isDisplay ? "math-display" : "math-inline"}`;
      wrapper.innerHTML = renderLatex(latex);
      fragment.append(wrapper);
      cursor = match.index + raw.length;
    }

    if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)));
    return fragment;
  }

  function shouldSkip(node) {
    let current = node.parentElement;
    while (current) {
      if (skipTags.has(current.tagName)) return true;
      current = current.parentElement;
    }
    return false;
  }

  function renderFallback(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!shouldSkip(node) && /\$[^$]+\$/.test(node.nodeValue)) nodes.push(node);
    }

    nodes.forEach((node) => {
      node.parentNode.replaceChild(replaceFormulasInText(node.nodeValue), node);
    });
    document.body.classList.add("math-fallback-ready");
  }

  window.renderMathFallback = renderFallback;

  window.addEventListener("load", () => {
    window.setTimeout(() => {
      if (document.body.classList.contains("math-ready") || document.querySelector("mjx-container")) return;
      const root = document.querySelector(".note-content");
      if (root) renderFallback(root);
    }, 8500);
  });
})();
