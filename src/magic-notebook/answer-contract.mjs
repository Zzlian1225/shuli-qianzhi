const HTML_PATTERN = /<\/?[a-z][^>]*>/i;
const MAX_CHARACTERS = 500;
const PAGE_MARGIN = 24;
const ANSWER_GAP = 16;

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function freeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(freeze);
  return Object.freeze(value);
}

function text(value, label, maximum, errors, { required = true } = {}) {
  const normalized = String(value ?? "").trim();
  if (required && !normalized) errors.push({ code: "missing-text", field: label, message: `${label}不能为空` });
  if (normalized.length > maximum) errors.push({ code: "field-too-long", field: label, message: `${label}过长` });
  if (HTML_PATTERN.test(normalized)) errors.push({ code: "raw-html", field: label, message: `${label}不得包含 HTML` });
  return normalized;
}

function assignments(value) {
  const matches = [];
  const pattern = /\b([a-zA-Z])\s*=\s*(-?(?:\d+(?:\.\d+)?|\.\d+))\b/g;
  for (const match of String(value || "").matchAll(pattern)) matches.push({ variable: match[1], value: Number(match[2]) });
  return matches;
}

function contradiction(conclusion, steps) {
  const finalAssignments = new Map(assignments(conclusion).map((item) => [item.variable, item.value]));
  if (!finalAssignments.size) return false;
  const stepAssignments = steps.flatMap((step) => assignments(step.content));
  return stepAssignments.some((item) => finalAssignments.has(item.variable) && Math.abs(finalAssignments.get(item.variable) - item.value) > 1e-9);
}

export function validateAnswerContract(input) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return freeze({ ok: false, errors: [{ code: "invalid-answer", message: "答案必须是结构化对象" }] });
  }
  const conclusion = text(input.conclusion, "conclusion", 160, errors);
  const rawSteps = Array.isArray(input.steps) ? input.steps : [];
  if (rawSteps.length < 1 || rawSteps.length > 5) errors.push({ code: "invalid-step-count", field: "steps", message: "答案需要 1–5 个关键步骤" });
  const steps = rawSteps.slice(0, 5).map((step, index) => ({
    title: text(step?.title, `steps.${index}.title`, 40, errors),
    content: text(step?.content, `steps.${index}.content`, 260, errors),
    latex: text(step?.latex, `steps.${index}.latex`, 180, errors, { required: false }),
  }));
  const verificationStatus = ["verified", "warning", "unverified"].includes(input.verification?.status)
    ? input.verification.status
    : "unverified";
  const verification = {
    status: verificationStatus,
    summary: text(input.verification?.summary, "verification.summary", 160, errors, { required: false }),
  };
  const characterCount = conclusion.length + steps.reduce((sum, step) => sum + step.title.length + step.content.length + step.latex.length, 0) + verification.summary.length;
  if (characterCount > MAX_CHARACTERS) errors.push({ code: "answer-too-long", field: "answer", message: `答案正文不得超过 ${MAX_CHARACTERS} 字符` });
  if (contradiction(conclusion, steps)) errors.push({ code: "contradictory-conclusion", field: "conclusion", message: "步骤与最终结论矛盾" });
  if (errors.length) return freeze({ ok: false, errors });
  return freeze({
    ok: true,
    errors: [],
    value: {
      conclusion,
      steps,
      verification,
      mathChecks: Array.isArray(input.mathChecks) ? input.mathChecks.slice(0, 8).map((item) => ({ ...item })) : [],
      characterCount,
      typography: "LXGW WenKai Screen",
    },
  });
}

function rectangle(input, label) {
  const x = finite(input?.x, `${label}.x`);
  const y = finite(input?.y, `${label}.y`);
  const width = finite(input?.width, `${label}.width`);
  const height = finite(input?.height, `${label}.height`);
  if (width <= 0 || height <= 0) throw new RangeError(`${label} dimensions must be positive`);
  return { x, y, width, height };
}

function overlaps(left, right, gap = 0) {
  return left.x < right.x + right.width + gap && left.x + left.width + gap > right.x
    && left.y < right.y + right.height + gap && left.y + left.height + gap > right.y;
}

function estimatedHeight(answer, width) {
  const charsPerLine = Math.max(14, Math.floor(width / 14));
  const lines = Math.ceil(answer.conclusion.length / charsPerLine)
    + answer.steps.reduce((sum, step) => sum + 1 + Math.ceil((step.content.length + step.latex.length) / charsPerLine), 0)
    + (answer.verification.summary ? Math.ceil(answer.verification.summary.length / charsPerLine) + 1 : 0);
  return Math.max(128, 52 + lines * 25 + answer.steps.length * 16);
}

export function layoutAnswer({ sourceBox, answer, page, occupied = [] } = {}) {
  const validated = validateAnswerContract(answer);
  if (!validated.ok) return freeze({ kind: "reject", errors: validated.errors });
  let source;
  let pageWidth;
  let pageHeight;
  try {
    source = rectangle(sourceBox, "sourceBox");
    pageWidth = finite(page?.width, "page.width");
    pageHeight = finite(page?.height, "page.height");
    if (pageWidth <= PAGE_MARGIN * 2 || pageHeight <= PAGE_MARGIN * 2) throw new RangeError("page is too small");
  } catch (error) {
    return freeze({ kind: "reject", errors: [{ code: "invalid-layout", message: error.message }] });
  }
  const width = Math.min(520, pageWidth - PAGE_MARGIN * 2);
  const height = estimatedHeight(validated.value, width);
  if (height > pageHeight - PAGE_MARGIN * 2) return freeze({ kind: "reject", errors: [{ code: "answer-does-not-fit", message: "答案超过单页可用高度" }] });
  const x = Math.min(Math.max(PAGE_MARGIN, source.x), pageWidth - PAGE_MARGIN - width);
  let y = Math.max(PAGE_MARGIN, source.y + source.height + ANSWER_GAP);
  const obstacles = (Array.isArray(occupied) ? occupied : []).map((item, index) => rectangle(item, `occupied.${index}`)).sort((a, b) => a.y - b.y);
  for (const obstacle of obstacles) {
    const candidate = { x, y, width, height };
    if (overlaps(candidate, obstacle, ANSWER_GAP / 2)) y = obstacle.y + obstacle.height + ANSWER_GAP;
  }
  if (y + height <= pageHeight - PAGE_MARGIN) {
    return freeze({ kind: "same-page", placement: { x, y, width, height }, answer: validated.value, sourcePreserved: true });
  }
  return freeze({
    kind: "continuation-page",
    pageIndexDelta: 1,
    placement: { x: PAGE_MARGIN, y: PAGE_MARGIN, width, height },
    answer: validated.value,
    sourcePreserved: true,
  });
}
