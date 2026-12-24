(function installShuliMotion(globalObject, factory) {
  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  if (!globalObject) return;
  globalObject.ShuliMotion = Object.freeze(api);

  if (globalObject.document && !globalObject.__shuliMotionController) {
    globalObject.__shuliMotionController = api.createMotionController({
      document: globalObject.document,
      root: globalObject.document.documentElement,
      now: () => globalObject.performance?.now?.() ?? Date.now(),
      setTimer: globalObject.setTimeout.bind(globalObject),
      clearTimer: globalObject.clearTimeout.bind(globalObject),
    });
  }
})(typeof globalThis === "undefined" ? undefined : globalThis, function createShuliMotionApi() {
  "use strict";

  const DURATIONS = Object.freeze({
    "hover-ripple": 420,
    "orbit-turn": 360,
    press: 140,
    "select-trace": 320,
    "loading-flow": 620,
    "complete-burst": 620,
  });
  const EFFECTS = new Set(Object.keys(DURATIONS));
  const HOVER_EFFECTS = new Set(["hover-ripple", "orbit-turn"]);

  function normalizeMotionEffect(value) {
    return EFFECTS.has(value) ? value : "none";
  }

  function motionDuration(effect) {
    return DURATIONS[normalizeMotionEffect(effect)] || 0;
  }

  function shouldActivateMotion({ effect, motion, pointerType, elapsedMs }) {
    const normalized = normalizeMotionEffect(effect);
    if (normalized === "none" || motion === "reduced" || Number(elapsedMs) < 0) return false;
    if (HOVER_EFFECTS.has(normalized)) return pointerType === "mouse";
    return ["mouse", "touch", "pen", "keyboard", "system"].includes(pointerType);
  }

  function createMotionController(environment = {}) {
    const documentRef = environment.document;
    const root = environment.root || documentRef?.documentElement;
    const now = environment.now || (() => Date.now());
    const setTimer = environment.setTimer || setTimeout;
    const clearTimer = environment.clearTimer || clearTimeout;
    const lastActivation = new WeakMap();
    const cleanupTimers = new Map();
    const MutationObserverRef = environment.MutationObserver || documentRef?.defaultView?.MutationObserver;

    if (!documentRef?.addEventListener) {
      return Object.freeze({ destroy() {} });
    }

    function clearActiveState(control) {
      control.removeAttribute("data-motion-active");
      cleanupTimers.delete(control);
    }

    function activate(control, pointerType = "system") {
      if (!control) return false;
      const effect = normalizeMotionEffect(control.dataset.motionEffect);
      const timestamp = now();
      const previous = lastActivation.get(control) ?? Number.NEGATIVE_INFINITY;
      const duration = motionDuration(effect);
      const canActivate = shouldActivateMotion({
        effect,
        motion: root?.dataset?.motion || "standard",
        pointerType,
        elapsedMs: timestamp - previous,
      });
      if (!canActivate || timestamp - previous < Math.min(120, duration)) return false;

      lastActivation.set(control, timestamp);
      control.dataset.motionActive = "true";
      const existingTimer = cleanupTimers.get(control);
      if (existingTimer !== undefined) clearTimer(existingTimer);
      cleanupTimers.set(control, setTimer(() => clearActiveState(control), duration));
      return true;
    }

    function onPointerOver(event) {
      const control = event.target?.closest?.("[data-motion-effect]");
      if (!control || event.relatedTarget && control.contains(event.relatedTarget)) return;
      if (HOVER_EFFECTS.has(normalizeMotionEffect(control.dataset.motionEffect))) activate(control, event.pointerType || "mouse");
    }

    function onPointerDown(event) {
      const control = event.target?.closest?.('[data-motion-effect="press"]');
      activate(control, event.pointerType || "mouse");
    }

    function onClick(event) {
      const control = event.target?.closest?.('[data-motion-effect="select-trace"], [data-motion-effect="complete-burst"]');
      activate(control, event.detail === 0 ? "keyboard" : "mouse");
    }

    function onMotionEvent(event) {
      const control = event.detail?.target?.closest?.("[data-motion-effect]") || event.target?.closest?.("[data-motion-effect]");
      activate(control, event.detail?.pointerType || "system");
    }

    function activateState(control) {
      const effect = normalizeMotionEffect(control?.dataset?.motionEffect);
      const state = control?.dataset?.motionState;
      if ((effect === "loading-flow" && state === "loading") || (effect === "complete-burst" && state === "complete")) activate(control, "system");
    }

    const observer = MutationObserverRef ? new MutationObserverRef((records) => {
      records.forEach((record) => {
        if (record.type === "attributes") activateState(record.target);
        record.addedNodes?.forEach?.((node) => {
          if (node.matches?.("[data-motion-effect][data-motion-state]")) activateState(node);
          node.querySelectorAll?.("[data-motion-effect][data-motion-state]").forEach(activateState);
        });
      });
    }) : null;

    // Delegated because a new question replaces the entire actions row.
    const menuSelector = "details.question-more, details.knowledge-more, details.reader-fit-menu, details.magic-selection-more";
    function dismissMenus(event) {
      if (event.type === "keydown" && event.key !== "Escape") return;
      for (const menu of documentRef.querySelectorAll(menuSelector)) {
        if (!menu.open || (menu.classList.contains("reader-fit-menu") && !documentRef.defaultView.matchMedia("(max-width: 1200px)").matches)) continue;
        const escape = event.type === "keydown";
        const choose = event.type === "click" && event.target.closest("button") && menu.contains(event.target);
        if (!escape && !choose && menu.contains(event.target)) continue;
        menu.open = false;
        if (escape || (choose && menu.contains(documentRef.activeElement))) menu.querySelector("summary")?.focus({preventScroll:true});
      }
    }
    function positionMenu(event) {
      const menu = event.target;
      if (!menu.open || !menu.matches?.("details.question-more, details.knowledge-more")) return;
      const popup = menu.querySelector(":scope > div");
      const anchor = menu.querySelector("summary").getBoundingClientRect();
      const viewport = documentRef.documentElement;
      if (menu.classList.contains("question-more")) {
        menu.toggleAttribute("data-below", anchor.top < popup.offsetHeight + 16 && viewport.clientHeight - anchor.bottom > anchor.top);
      }
      const left = anchor.left + popup.offsetLeft;
      const shift = Math.max(10 - left, Math.min(0, viewport.clientWidth - 10 - left - popup.offsetWidth));
      popup.style.setProperty("--menu-shift", shift + "px");
    }
    const dismissalEvents = ["pointerdown", "focusin", "click", "keydown"];
    for (const name of dismissalEvents) documentRef.addEventListener(name, dismissMenus);
    documentRef.addEventListener("toggle", positionMenu, true);

    documentRef.addEventListener("pointerover", onPointerOver, true);
    documentRef.addEventListener("pointerdown", onPointerDown, true);
    documentRef.addEventListener("click", onClick, true);
    documentRef.addEventListener("shuli:motion", onMotionEvent, true);
    observer?.observe(documentRef.documentElement || documentRef, { attributes: true, attributeFilter: ["data-motion-state"], childList: true, subtree: true });
    documentRef.querySelectorAll?.("[data-motion-effect][data-motion-state]").forEach(activateState);

    return Object.freeze({
      activate,
      destroy() {
        documentRef.removeEventListener("pointerover", onPointerOver, true);
        documentRef.removeEventListener("pointerdown", onPointerDown, true);
        documentRef.removeEventListener("click", onClick, true);
        documentRef.removeEventListener("shuli:motion", onMotionEvent, true);
        for (const name of dismissalEvents) documentRef.removeEventListener(name, dismissMenus);
        documentRef.removeEventListener("toggle", positionMenu, true);
        observer?.disconnect();
        cleanupTimers.forEach((timer) => clearTimer(timer));
        cleanupTimers.clear();
      },
    });
  }

  return {
    createMotionController,
    motionDuration,
    normalizeMotionEffect,
    shouldActivateMotion,
  };
});
