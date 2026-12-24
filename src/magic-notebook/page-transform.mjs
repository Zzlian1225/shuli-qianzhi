// One page-coordinate transform is shared by pointer input, canvas rendering,
// hit testing, selection and export. CSS coordinates stay independent of DPR.

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function positive(value, label) {
  const number = finite(value, label);
  if (number <= 0) throw new RangeError(`${label} must be positive`);
  return number;
}

function point(value, label) {
  return Object.freeze({
    x: finite(value?.x, `${label}.x`),
    y: finite(value?.y, `${label}.y`),
  });
}

export function createPageTransform({ pageRect = {}, zoom = 1, pan = {}, dpr = 1 } = {}) {
  const originX = finite(pageRect.x ?? pageRect.left ?? 0, "pageRect.x");
  const originY = finite(pageRect.y ?? pageRect.top ?? 0, "pageRect.y");
  const panX = finite(pan.x ?? 0, "pan.x");
  const panY = finite(pan.y ?? 0, "pan.y");
  const rawZoom = finite(zoom, "zoom");
  const scale = Math.min(4, Math.max(0.25, rawZoom));
  const pixelRatio = positive(dpr, "dpr");

  function pageToScreen(input) {
    const value = point(input, "page");
    return Object.freeze({ x: originX + panX + value.x * scale, y: originY + panY + value.y * scale });
  }

  function screenToPage(input) {
    const value = point(input, "screen");
    return Object.freeze({ x: (value.x - originX - panX) / scale, y: (value.y - originY - panY) / scale });
  }

  function pageToDevice(input) {
    const screen = pageToScreen(input);
    return Object.freeze({ x: screen.x * pixelRatio, y: screen.y * pixelRatio });
  }

  return Object.freeze({
    zoom: scale,
    dpr: pixelRatio,
    origin: Object.freeze({ x: originX, y: originY }),
    pan: Object.freeze({ x: panX, y: panY }),
    pageToScreen,
    screenToPage,
    pageToDevice,
    deviceToPage(input) {
      const value = point(input, "device");
      return screenToPage({ x: value.x / pixelRatio, y: value.y / pixelRatio });
    },
    pageLengthToScreen(value) {
      return finite(value, "page length") * scale;
    },
    pageLengthToDevice(value) {
      return finite(value, "page length") * scale * pixelRatio;
    },
  });
}
