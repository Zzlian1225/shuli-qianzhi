const WIDTH_MODES = new Set(["comfortable", "wide", "page"]);
const DEFAULT_LAYOUT = Object.freeze({
  tocVisible: true,
  preferredTocVisible: true,
  focusMode: false,
  zoom: 1,
  widthMode: "comfortable",
  settingsOpen: false,
});

function clamp(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function snapshot(value) {
  return Object.freeze({
    tocVisible: Boolean(value.tocVisible),
    preferredTocVisible: Boolean(value.preferredTocVisible),
    focusMode: Boolean(value.focusMode),
    zoom: clamp(value.zoom, 0.5, 3, DEFAULT_LAYOUT.zoom),
    widthMode: WIDTH_MODES.has(value.widthMode) ? value.widthMode : DEFAULT_LAYOUT.widthMode,
    settingsOpen: Boolean(value.settingsOpen),
  });
}

export function normalizeReaderLayout(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const legacyToc = typeof source.tocOpen === "boolean" ? source.tocOpen : undefined;
  const preferredTocVisible = typeof source.preferredTocVisible === "boolean"
    ? source.preferredTocVisible
    : typeof source.tocVisible === "boolean"
      ? source.tocVisible
      : legacyToc ?? DEFAULT_LAYOUT.preferredTocVisible;
  const focusMode = typeof source.focusMode === "boolean" ? source.focusMode : DEFAULT_LAYOUT.focusMode;
  const requestedVisible = typeof source.tocVisible === "boolean" ? source.tocVisible : legacyToc ?? preferredTocVisible;
  return snapshot({
    tocVisible: focusMode ? false : requestedVisible,
    preferredTocVisible,
    focusMode,
    zoom: source.zoom,
    widthMode: source.widthMode,
    settingsOpen: false,
  });
}

export function visibleReaderLayout(value = {}) {
  const state = runtimeLayout(value);
  return Object.freeze({
    toc: state.tocVisible,
    hero: !state.focusMode,
    settings: state.settingsOpen && !state.focusMode,
  });
}

export function reduceReaderLayout(value, action = {}) {
  const state = runtimeLayout(value);
  switch (action.type) {
    case "toc.toggle": {
      const next = !state.preferredTocVisible;
      return snapshot({ ...state, preferredTocVisible: next, tocVisible: state.focusMode ? false : next, settingsOpen: false });
    }
    case "toc.set": {
      const next = Boolean(action.value);
      return snapshot({ ...state, preferredTocVisible: next, tocVisible: state.focusMode ? false : next, settingsOpen: false });
    }
    case "focus.toggle": {
      const next = !state.focusMode;
      return snapshot({ ...state, focusMode: next, tocVisible: next ? false : state.preferredTocVisible, settingsOpen: false });
    }
    case "focus.set": {
      const next = Boolean(action.value);
      return snapshot({ ...state, focusMode: next, tocVisible: next ? false : state.preferredTocVisible, settingsOpen: false });
    }
    case "zoom.set": return snapshot({ ...state, zoom: action.value, settingsOpen: state.settingsOpen });
    case "width.set": return snapshot({ ...state, widthMode: action.value, settingsOpen: state.settingsOpen });
    case "settings.toggle": return snapshot({ ...state, settingsOpen: !state.settingsOpen });
    case "settings.set": return snapshot({ ...state, settingsOpen: Boolean(action.value) });
    default: return state;
  }
}

function runtimeLayout(value) {
  if (!value || typeof value !== "object") return normalizeReaderLayout(value);
  const normalized = normalizeReaderLayout(value);
  return snapshot({ ...normalized, settingsOpen: Boolean(value.settingsOpen) });
}

function durableSnapshot(state) {
  return Object.freeze({
    tocVisible: state.tocVisible,
    preferredTocVisible: state.preferredTocVisible,
    focusMode: state.focusMode,
    zoom: state.zoom,
    widthMode: state.widthMode,
  });
}

export function createReaderLayoutStore({ initial, persist = () => {} } = {}) {
  let state = normalizeReaderLayout(initial);
  const subscribers = new Set();
  function dispatch(action) {
    const next = reduceReaderLayout(state, action);
    if (JSON.stringify(next) === JSON.stringify(state)) return state;
    state = next;
    persist(durableSnapshot(state));
    subscribers.forEach((subscriber) => subscriber(state));
    return state;
  }
  function subscribe(subscriber) {
    if (typeof subscriber !== "function") throw new TypeError("reader layout subscriber must be a function");
    subscribers.add(subscriber);
    return () => subscribers.delete(subscriber);
  }
  return Object.freeze({ snapshot: () => state, dispatch, subscribe });
}
