(function installTheme(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) {
    root.ShuliTheme = api;
    if (root.document) api.createThemeController(root).init();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function createThemeApi() {
  const THEME_KEY = "shuliTheme";
  const MOTION_KEY = "shuliMotion";
  const THEMES = new Set(["light", "dark"]);
  const MOTION_PREFERENCES = new Set(["system", "full", "reduced"]);
  const THEME_COLORS = Object.freeze({ light: "#eef3f1", dark: "#070b16" });

  function normalizeTheme(value) {
    return THEMES.has(value) ? value : "";
  }

  function normalizeMotionPreference(value) {
    return MOTION_PREFERENCES.has(value) ? value : "system";
  }

  function safeRead(storage, key) {
    try { return storage?.getItem(key) || ""; } catch (_) { return ""; }
  }

  function safeWrite(storage, key, value) {
    try { storage?.setItem(key, value); } catch (_) {}
  }

  function systemTheme(matchMedia) {
    return matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function resolveMotionPreference(preference, matchMedia) {
    const normalized = normalizeMotionPreference(preference);
    if (normalized !== "system") return normalized;
    return matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "reduced" : "full";
  }

  function createThemeController(environment) {
    const document = environment.document;
    const root = document.documentElement;
    const storage = environment.localStorage;
    const matchMedia = environment.matchMedia?.bind(environment);
    let initialized = false;

    function emit(type, detail) {
      const EventConstructor = environment.CustomEvent || globalThis.CustomEvent;
      if (!EventConstructor || typeof document.dispatchEvent !== "function") return;
      document.dispatchEvent(new EventConstructor(type, { detail }));
    }

    function getSnapshot() {
      return Object.freeze({
        theme: root.dataset.theme || "light",
        motionPreference: root.dataset.motionPreference || "system",
        motion: root.dataset.motion || "full",
      });
    }

    function storedTheme() {
      return normalizeTheme(safeRead(storage, THEME_KEY));
    }

    function storedMotionPreference() {
      return normalizeMotionPreference(safeRead(storage, MOTION_KEY));
    }

    function applyTheme(value) {
      const next = normalizeTheme(value) || systemTheme(matchMedia);
      const previous = root.dataset.theme;
      root.dataset.theme = next;
      root.style.colorScheme = next;
      const themeColor = document.querySelector?.('meta[name="theme-color"]');
      themeColor?.setAttribute?.("content", THEME_COLORS[next]);
      document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
        const dark = next === "dark";
        button.setAttribute("aria-pressed", String(dark));
        button.setAttribute("title", dark ? "切换浅色模式" : "切换深色模式");
        const label = button.querySelector("[data-theme-label]");
        if (label) label.textContent = dark ? "浅色" : "深色";
      });
      if (previous !== next) emit("shuli:themechange", getSnapshot());
      return next;
    }

    function setTheme(value) {
      const next = normalizeTheme(value) || systemTheme(matchMedia);
      safeWrite(storage, THEME_KEY, next);
      return applyTheme(next);
    }

    function toggleTheme() {
      return setTheme(root.dataset.theme === "dark" ? "light" : "dark");
    }

    function applyMotionPreference(value = storedMotionPreference()) {
      const preference = normalizeMotionPreference(value);
      const resolved = resolveMotionPreference(preference, matchMedia);
      const previousPreference = root.dataset.motionPreference;
      const previousResolved = root.dataset.motion;
      root.dataset.motionPreference = preference;
      root.dataset.motion = resolved;
      if (previousPreference !== preference || previousResolved !== resolved) {
        emit("shuli:motionchange", getSnapshot());
      }
      return resolved;
    }

    function setMotionPreference(value) {
      const preference = normalizeMotionPreference(value);
      safeWrite(storage, MOTION_KEY, preference);
      return applyMotionPreference(preference);
    }

    function bindControls() {
      applyTheme(root.dataset.theme);
      document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
        if (button.dataset.themeBound === "true") return;
        button.dataset.themeBound = "true";
        button.addEventListener("click", toggleTheme);
      });
    }

    function init() {
      if (initialized) return controller;
      initialized = true;
      applyTheme(storedTheme());
      applyMotionPreference();
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", bindControls, { once: true });
      } else {
        bindControls();
      }
      matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
        if (!storedTheme()) applyTheme("");
      });
      matchMedia?.("(prefers-reduced-motion: reduce)").addEventListener?.("change", () => {
        if (storedMotionPreference() === "system") applyMotionPreference("system");
      });
      return controller;
    }

    const controller = {
      init,
      applyTheme,
      setTheme,
      applyMotionPreference,
      setMotionPreference,
      getSnapshot,
    };
    return Object.freeze(controller);
  }

  return Object.freeze({
    normalizeTheme,
    normalizeMotionPreference,
    resolveMotionPreference,
    createThemeController,
  });
});
