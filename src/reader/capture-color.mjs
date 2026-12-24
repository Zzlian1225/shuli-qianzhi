const MODERN_COLOR = /color\(\s*(srgb|display-p3)\s+([-+]?\d*\.?\d+(?:e[-+]?\d+)?%?)\s+([-+]?\d*\.?\d+(?:e[-+]?\d+)?%?)\s+([-+]?\d*\.?\d+(?:e[-+]?\d+)?%?)(?:\s*\/\s*([-+]?\d*\.?\d+(?:e[-+]?\d+)?%?))?\s*\)/gi;
const UNSUPPORTED_COLOR = /(?:^|[^-])(?:color|oklab|oklch|lab|lch|hwb)\(/i;

const CAPTURE_PROPERTIES = Object.freeze([
  "color",
  "background-color",
  "background-image",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "outline-color",
  "text-decoration-color",
  "box-shadow",
  "text-shadow",
  "fill",
  "stroke",
]);

function channelToByte(value) {
  const text = String(value).trim();
  const normalized = text.endsWith("%") ? Number.parseFloat(text) / 100 : Number.parseFloat(text);
  return Math.round(Math.max(0, Math.min(1, Number.isFinite(normalized) ? normalized : 0)) * 255);
}

function normalizeAlpha(value) {
  const text = String(value).trim();
  const normalized = text.endsWith("%") ? Number.parseFloat(text) / 100 : Number.parseFloat(text);
  return Math.max(0, Math.min(1, Number.isFinite(normalized) ? normalized : 1));
}

export function normalizeCaptureStyleValue(value, { fallback = "transparent" } = {}) {
  const normalized = String(value || "").replace(MODERN_COLOR, (_match, _space, red, green, blue, alpha) => {
    const channels = `${channelToByte(red)} ${channelToByte(green)} ${channelToByte(blue)}`;
    return alpha === undefined ? `rgb(${channels})` : `rgb(${channels} / ${normalizeAlpha(alpha)})`;
  });
  return UNSUPPORTED_COLOR.test(normalized) ? fallback : normalized;
}

function fallbackFor(property) {
  if (property === "background-image" || property.endsWith("shadow")) return "none";
  if (property === "color") return "rgb(24 38 43)";
  return "transparent";
}

export function inlineCaptureSafeStyles(sourceRoot, clonedRoot, getStyle) {
  if (!sourceRoot || !clonedRoot || typeof getStyle !== "function") return;
  const sourceNodes = [sourceRoot, ...sourceRoot.querySelectorAll("*")];
  const clonedNodes = [clonedRoot, ...clonedRoot.querySelectorAll("*")];
  sourceNodes.forEach((source, index) => {
    const cloned = clonedNodes[index];
    if (!cloned) return;
    inlineCaptureSafeNodeStyle(source, cloned, getStyle);
  });
}

export function inlineCaptureSafeNodeStyle(source, cloned, getStyle = getComputedStyle) {
  const computed = getStyle(source);
  CAPTURE_PROPERTIES.forEach((property) => {
    const value = computed.getPropertyValue(property);
    if (!value) return;
    cloned.style.setProperty(property, normalizeCaptureStyleValue(value, { fallback: fallbackFor(property) }), "important");
  });
}
