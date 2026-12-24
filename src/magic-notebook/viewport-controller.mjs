function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function point(value, label) {
  return { x: finite(value?.x, `${label}.x`), y: finite(value?.y, `${label}.y`) };
}

function distance(points) {
  if (!Array.isArray(points) || points.length !== 2) throw new TypeError("pinch requires two points");
  const first = point(points[0], "points.0");
  const second = point(points[1], "points.1");
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function midpoint(points) {
  const first = point(points[0], "points.0");
  const second = point(points[1], "points.1");
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

export function createViewportController({ zoom = 1, scrollLeft = 0, scrollTop = 0, minimumZoom = 0.25, maximumZoom = 4 } = {}) {
  const minimum = finite(minimumZoom, "minimumZoom");
  const maximum = finite(maximumZoom, "maximumZoom");
  if (minimum <= 0 || maximum < minimum) throw new RangeError("zoom bounds are invalid");
  const clampZoom = (value) => Math.min(maximum, Math.max(minimum, finite(value, "zoom")));
  let state = { zoom: clampZoom(zoom), scrollLeft: Math.max(0, finite(scrollLeft, "scrollLeft")), scrollTop: Math.max(0, finite(scrollTop, "scrollTop")) };
  let bounds = { viewportWidth: 0, viewportHeight: 0, contentWidth: Infinity, contentHeight: Infinity };
  let pinch = null;

  function maximumScroll() {
    return {
      left: Math.max(0, bounds.contentWidth - bounds.viewportWidth),
      top: Math.max(0, bounds.contentHeight - bounds.viewportHeight),
    };
  }

  function setScroll({ left = state.scrollLeft, top = state.scrollTop } = {}) {
    const maximum = maximumScroll();
    state = {
      ...state,
      scrollLeft: Math.min(maximum.left, Math.max(0, finite(left, "scroll.left"))),
      scrollTop: Math.min(maximum.top, Math.max(0, finite(top, "scroll.top"))),
    };
    return snapshot();
  }

  function setZoom(value) {
    state = { ...state, zoom: clampZoom(value) };
    return snapshot();
  }

  function zoomTo(value, { anchor = { x: 0, y: 0 }, pageOriginBefore = { x: 0, y: 0 }, pageOriginAfter = pageOriginBefore } = {}) {
    const target = clampZoom(value);
    const focus = point(anchor, "anchor");
    const before = point(pageOriginBefore, "pageOriginBefore");
    const after = point(pageOriginAfter, "pageOriginAfter");
    const pagePoint = {
      x: (state.scrollLeft + focus.x - before.x) / state.zoom,
      y: (state.scrollTop + focus.y - before.y) / state.zoom,
    };
    state = { ...state, zoom: target };
    return setScroll({
      left: after.x + pagePoint.x * target - focus.x,
      top: after.y + pagePoint.y * target - focus.y,
    });
  }

  function setBounds(next = {}) {
    bounds = {
      viewportWidth: Math.max(0, finite(next.viewportWidth, "viewportWidth")),
      viewportHeight: Math.max(0, finite(next.viewportHeight, "viewportHeight")),
      contentWidth: Math.max(0, finite(next.contentWidth, "contentWidth")),
      contentHeight: Math.max(0, finite(next.contentHeight, "contentHeight")),
    };
    return setScroll({});
  }

  function panBy(delta = {}) {
    return setScroll({ left: state.scrollLeft + finite(delta.x ?? 0, "pan.x"), top: state.scrollTop + finite(delta.y ?? 0, "pan.y") });
  }

  function fitWidth({ viewportWidth, pageWidth, padding = 0 } = {}) {
    const fitted = clampZoom((finite(viewportWidth, "viewportWidth") - finite(padding, "padding")) / finite(pageWidth, "pageWidth"));
    setZoom(fitted);
    return fitted;
  }

  function fitPage({ viewportWidth, viewportHeight, pageWidth, pageHeight, padding = 0 } = {}) {
    const availableWidth = finite(viewportWidth, "viewportWidth") - finite(padding, "padding");
    const availableHeight = finite(viewportHeight, "viewportHeight") - finite(padding, "padding");
    const fitted = clampZoom(Math.min(availableWidth / finite(pageWidth, "pageWidth"), availableHeight / finite(pageHeight, "pageHeight")));
    setZoom(fitted);
    return fitted;
  }

  function beginPinch(points) {
    const span = distance(points);
    if (span <= 0) throw new RangeError("pinch points must not overlap");
    pinch = { distance: span, midpoint: midpoint(points), state: { ...state } };
    return Object.freeze({ zoom: state.zoom, anchor: Object.freeze({ ...pinch.midpoint }) });
  }

  function updatePinch(points, { pageOriginBefore = { x: 0, y: 0 }, pageOriginAfter = pageOriginBefore } = {}) {
    if (!pinch) throw new Error("no active pinch");
    const anchor = midpoint(points);
    const before = point(pageOriginBefore, "pageOriginBefore");
    const after = point(pageOriginAfter, "pageOriginAfter");
    const nextZoom = clampZoom(pinch.state.zoom * distance(points) / pinch.distance);
    const pagePoint = {
      x: (pinch.state.scrollLeft + pinch.midpoint.x - before.x) / pinch.state.zoom,
      y: (pinch.state.scrollTop + pinch.midpoint.y - before.y) / pinch.state.zoom,
    };
    state = { ...state, zoom: nextZoom };
    setScroll({ left: after.x + pagePoint.x * nextZoom - anchor.x, top: after.y + pagePoint.y * nextZoom - anchor.y });
    return Object.freeze({ zoom: nextZoom, anchor: Object.freeze(anchor), ...snapshot() });
  }

  function endPinch() {
    const existed = Boolean(pinch);
    pinch = null;
    return existed;
  }

  function snapshot() {
    return Object.freeze({ ...state });
  }

  return Object.freeze({ snapshot, setZoom, zoomTo, setScroll, setBounds, panBy, fitWidth, fitPage, beginPinch, updatePinch, endPinch });
}
