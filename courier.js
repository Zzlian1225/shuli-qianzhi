(function initCourier(globalScope) {
  "use strict";

  const COURIER_STORAGE_KEY = "shuliCourierUiV1";

  function finite(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function clampCourierPosition({
    x = 0,
    y = 0,
    width = 76,
    height = 96,
    viewportWidth = 0,
    viewportHeight = 0,
    margin = 12,
    topInset = 84,
  } = {}) {
    const maxX = Math.max(margin, finite(viewportWidth) - finite(width) - margin);
    const maxY = Math.max(topInset, finite(viewportHeight) - finite(height) - margin);
    return {
      x: Math.round(Math.max(margin, Math.min(maxX, finite(x, margin)))),
      y: Math.round(Math.max(topInset, Math.min(maxY, finite(y, topInset)))),
    };
  }

  const FULL_CHARACTER_BUTTON = Object.freeze({ width: 108, height: 130 });

  function normalizedViewport(viewport = {}) {
    const width = Math.max(1, finite(viewport.width ?? viewport.viewportWidth));
    const height = Math.max(1, finite(viewport.height ?? viewport.viewportHeight));
    return Object.freeze({
      width,
      height,
      safeTop: Math.max(0, finite(viewport.safeTop, 84)),
      safeRight: Math.max(0, finite(viewport.safeRight, 12)),
      safeBottom: Math.max(0, finite(viewport.safeBottom, 12)),
      safeLeft: Math.max(0, finite(viewport.safeLeft, 12)),
    });
  }

  function clampCourierAnchor({ x = 0, y = 0, viewport = {}, button = FULL_CHARACTER_BUTTON } = {}) {
    const safe = normalizedViewport(viewport);
    const width = Math.max(1, finite(button.width, FULL_CHARACTER_BUTTON.width));
    const height = Math.max(1, finite(button.height, FULL_CHARACTER_BUTTON.height));
    return Object.freeze({
      x: Math.round(Math.max(safe.safeLeft, Math.min(safe.width - safe.safeRight - width, finite(x, safe.safeLeft)))),
      y: Math.round(Math.max(safe.safeTop, Math.min(safe.height - safe.safeBottom - height, finite(y, safe.safeTop)))),
    });
  }

  function rectsOverlap(left, right, gap = 0) {
    if (!left || !right) return false;
    return left.x < right.x + right.width + gap
      && left.x + left.width + gap > right.x
      && left.y < right.y + right.height + gap
      && left.y + left.height + gap > right.y;
  }

  function clampRect(rect, viewport) {
    return Object.freeze({
      ...rect,
      x: Math.round(Math.max(viewport.safeLeft, Math.min(viewport.width - viewport.safeRight - rect.width, rect.x))),
      y: Math.round(Math.max(viewport.safeTop, Math.min(viewport.height - viewport.safeBottom - rect.height, rect.y))),
    });
  }

  function rectOverflow(rect, viewport) {
    return Math.max(0, viewport.safeLeft - rect.x)
      + Math.max(0, viewport.safeTop - rect.y)
      + Math.max(0, rect.x + rect.width - (viewport.width - viewport.safeRight))
      + Math.max(0, rect.y + rect.height - (viewport.height - viewport.safeBottom));
  }

  function resolveCourierLayout({ saved = {}, viewport = {}, menu = {}, cabin = {} } = {}) {
    const safe = normalizedViewport(viewport);
    const button = FULL_CHARACTER_BUTTON;
    const anchor = clampCourierAnchor({
      x: saved.anchorX ?? saved.x,
      y: saved.anchorY ?? saved.y,
      viewport: safe,
      button,
    });
    const characterRect = Object.freeze({ ...anchor, ...button });
    const menuSize = { width: Math.max(1, finite(menu.width, 122)), height: Math.max(1, finite(menu.height, 104)) };
    const cabinSize = {
      width: Math.min(Math.max(1, finite(cabin.width, 340)), safe.width - safe.safeLeft - safe.safeRight),
      height: Math.min(Math.max(1, finite(cabin.height, 420)), safe.height - safe.safeTop - safe.safeBottom),
    };
    const gap = 14;
    const centerY = characterRect.y + (characterRect.height - menuSize.height) / 2;
    const sideCandidates = [
      {
        direction: "right",
        menuRect: { x: characterRect.x + characterRect.width + gap, y: centerY, ...menuSize },
        cabinRect: { x: characterRect.x + characterRect.width + gap + menuSize.width + gap, y: characterRect.y + (characterRect.height - cabinSize.height) / 2, ...cabinSize },
      },
      {
        direction: "left",
        menuRect: { x: characterRect.x - gap - menuSize.width, y: centerY, ...menuSize },
        cabinRect: { x: characterRect.x - gap - menuSize.width - gap - cabinSize.width, y: characterRect.y + (characterRect.height - cabinSize.height) / 2, ...cabinSize },
      },
    ];
    const stackedCandidates = sideCandidates.flatMap((candidate) => ["above", "below"].map((vertical) => {
      const boundary = vertical === "above"
        ? Math.min(characterRect.y, candidate.menuRect.y) - gap
        : Math.max(characterRect.y + characterRect.height, candidate.menuRect.y + menuSize.height) + gap;
      const availableHeight = vertical === "above" ? boundary - safe.safeTop : safe.height - safe.safeBottom - boundary;
      const height = Math.min(cabinSize.height, Math.max(1, availableHeight));
      return {
        ...candidate,
        cabinRect: {
          x: characterRect.x + (characterRect.width - cabinSize.width) / 2,
          y: vertical === "above" ? boundary - height : boundary,
          width: cabinSize.width,
          height,
        },
      };
    }));
    const candidates = [...sideCandidates, ...stackedCandidates].map((candidate) => {
      const overflow = rectOverflow(candidate.menuRect, safe) + rectOverflow(candidate.cabinRect, safe);
      const menuRect = clampRect(candidate.menuRect, safe);
      const cabinRect = clampRect(candidate.cabinRect, safe);
      const collisions = [
        rectsOverlap(characterRect, menuRect, 2),
        rectsOverlap(characterRect, cabinRect, 2),
        rectsOverlap(menuRect, cabinRect, 2),
      ].filter(Boolean).length;
      const lostCabinHeight = cabinSize.height - cabinRect.height;
      return { ...candidate, menuRect, cabinRect, score: -(overflow * 10 + lostCabinHeight * 10 + collisions * 100000) };
    });
    const best = candidates.sort((left, right) => right.score - left.score)[0];
    return Object.freeze({
      anchor,
      characterRect,
      direction: best.direction,
      edge: best.direction === "right" ? "left" : "right",
      vertical: characterRect.y + characterRect.height / 2 < safe.height / 2 ? "below" : "above",
      menuRect: best.menuRect,
      cabinRect: best.cabinRect,
    });
  }

  function courierPresentation() {
    return "full";
  }

  function velocityVisual({ x = 0, y = 0 } = {}) {
    const speed = Math.hypot(finite(x), finite(y));
    if (speed < 0.5) return { tilt: 0, flame: 0 };
    return {
      tilt: Math.max(-10, Math.min(10, finite(x) * 0.45)),
      flame: Math.max(0, Math.min(1, speed / 36)),
    };
  }

  function companionVisualState({ mode = "ready", reducedMotion = false } = {}) {
    const normalized = mode === "focus-ended" || mode === "rest-ended"
      ? "completed"
      : ["focusing", "resting", "paused", "recovery-required"].includes(mode) ? mode : "idle";
    return {
      state: normalized,
      animateSand: !reducedMotion && (normalized === "focusing" || normalized === "resting"),
      celebrate: !reducedMotion && normalized === "completed",
    };
  }

  function nextSatelliteIndex({ current = 0, key = "", count = 0 } = {}) {
    const length = Math.max(0, Math.floor(finite(count)));
    if (!length) return -1;
    const index = Math.max(0, Math.min(length - 1, Math.floor(finite(current))));
    if (key === "Home") return 0;
    if (key === "End") return length - 1;
    if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % length;
    if (key === "ArrowLeft" || key === "ArrowUp") return (index - 1 + length) % length;
    return index;
  }

  function formatRemaining(milliseconds = 0) {
    const seconds = Math.max(0, Math.ceil(finite(milliseconds) / 1_000));
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }

  function satelliteLayout({ edge = "right", vertical = "above" } = {}) {
    const direction = edge === "left" ? 1 : -1;
    const verticalDirection = vertical === "below" ? 1 : -1;
    const near = 66;
    const far = 122;
    const firstRow = 48;
    const secondRow = 100;
    return [
      { x: direction * near, y: verticalDirection * firstRow },
      { x: direction * far, y: verticalDirection * firstRow },
      { x: direction * near, y: verticalDirection * secondRow },
      { x: direction * far, y: verticalDirection * secondRow },
    ];
  }

  function createCourier(options = {}) {
    const host = options.host;
    if (!host) throw new Error("Courier host is required.");
    const storage = options.storage || globalScope?.localStorage;
    const onAction = typeof options.onAction === "function" ? options.onAction : () => {};
    const toggle = host.querySelector("[data-courier-toggle]");
    const satellites = [...host.querySelectorAll("[data-courier-satellite]")];
    const timerSatellite = host.querySelector('[data-courier-satellite="timer"]');
    const timerBadge = host.querySelector("[data-courier-timer-badge]");
    const announcer = host.querySelector("[data-courier-announcer]");
    let route = options.route || "home";
    let open = false;
    let drag = null;
    let moved = false;
    let lastTrigger = toggle;
    let satelliteIndex = 0;
    let companionState = "idle";
    let celebrationTimer = null;
    let currentAnchor = null;
    let currentLayout = null;

    // The still portrait remains visible until the transparent atlas is decoded.
    const atlas = host.querySelector("[data-yaoguang-actions]");
    const motionQuery = globalScope.matchMedia?.("(prefers-reduced-motion: reduce)");
    let actionTimer;
    let actionTicket = 0;
    function stopAction() {
      ++actionTicket;
      globalScope.clearTimeout?.(actionTimer);
      delete host.dataset.pose;
    }
    async function perform(action) {
      stopAction();
      if (!atlas || motionQuery?.matches || host.ownerDocument?.documentElement?.dataset.motion === "reduced") return;
      const ticket = actionTicket;
      try { await atlas.decode(); } catch { return; }
      if (ticket !== actionTicket || moved || !host.isConnected) return;
      host.dataset.pose = action;
      actionTimer = globalScope.setTimeout(stopAction, { turn: 740, sword: 920, flowers: 1350 }[action]);
    }
    globalScope.document?.addEventListener("shuli:motionchange", stopAction);
    motionQuery?.addEventListener?.("change", stopAction);

    function viewportModel() {
      return {
        width: globalScope.innerWidth,
        height: globalScope.innerHeight,
        safeTop: globalScope.innerWidth <= 820 ? 116 : 84,
        safeRight: 12,
        safeBottom: 12,
        safeLeft: 12,
      };
    }

    function layoutSizes() {
      const cabin = host.querySelector(".courier-tool-cabin");
      const cabinRect = cabin && !cabin.hidden ? cabin.getBoundingClientRect() : null;
      const cabinContent = cabinRect ? cabin.querySelector(".study-toolbox-content:not([hidden])") : null;
      const headerHeight = cabinRect ? cabin.querySelector(".study-toolbox-header")?.getBoundingClientRect().height || 0 : 0;
      const naturalCabinHeight = headerHeight + (cabinContent?.scrollHeight || 0) + 2;
      return {
        menu: { width: 122, height: 104 },
        cabin: {
          width: cabinRect?.width || Math.min(340, Math.max(280, globalScope.innerWidth - 140)),
          height: cabinRect
            ? Math.min(globalScope.innerWidth <= 760 ? 620 : 590, Math.max(cabinRect.height, naturalCabinHeight))
            : Math.min(420, Math.max(280, globalScope.innerHeight - 120)),
        },
      };
    }

    function applyResolvedLayout() {
      const sizes = layoutSizes();
      currentLayout = resolveCourierLayout({
        saved: { anchorX: currentAnchor?.x, anchorY: currentAnchor?.y },
        viewport: viewportModel(),
        menu: sizes.menu,
        cabin: sizes.cabin,
        open,
        route,
      });
      currentAnchor = currentLayout.anchor;
      host.classList.add("is-positioned");
      host.style.setProperty("--courier-anchor-x", `${currentAnchor.x}px`);
      host.style.setProperty("--courier-anchor-y", `${currentAnchor.y}px`);
      host.style.setProperty("--courier-x", `${currentAnchor.x}px`);
      host.style.setProperty("--courier-y", `${currentAnchor.y}px`);
      host.style.setProperty("--menu-x", `${currentLayout.menuRect.x - currentAnchor.x}px`);
      host.style.setProperty("--menu-y", `${currentLayout.menuRect.y - currentAnchor.y}px`);
      host.style.setProperty("--cabin-x", `${currentLayout.cabinRect.x - currentAnchor.x}px`);
      host.style.setProperty("--cabin-y", `${currentLayout.cabinRect.y - currentAnchor.y}px`);
      host.style.setProperty("--cabin-max-height", `${currentLayout.cabinRect.height}px`);
      host.dataset.edge = currentLayout.edge;
      host.dataset.vertical = currentLayout.vertical;
      host.dataset.menuDirection = currentLayout.direction;
      return currentLayout;
    }

    function applySatelliteLayout() {
      satellites.forEach((button, index) => {
        button.style.setProperty("--satellite-delay", `${index * 28}ms`);
      });
      return applyResolvedLayout();
    }

    function readSaved() {
      try {
        const value = JSON.parse(storage?.getItem(COURIER_STORAGE_KEY) || "{}");
        return value && typeof value === "object" ? value : {};
      } catch (_) {
        return {};
      }
    }

    function writeSaved(patch) {
      storage?.setItem(COURIER_STORAGE_KEY, JSON.stringify({ ...readSaved(), ...patch }));
    }

    function setPosition(x, y, persist = false) {
      currentAnchor = clampCourierAnchor({
        x, y,
        viewport: viewportModel(),
        button: FULL_CHARACTER_BUTTON,
      });
      const layout = applyResolvedLayout();
      if (persist) writeSaved({
        anchorX: currentAnchor.x,
        anchorY: currentAnchor.y,
        edge: layout.edge,
        vertical: layout.vertical,
      });
      return currentAnchor;
    }

    function setOpen(next, { restoreFocus = false } = {}) {
      open = Boolean(next);
      applySatelliteLayout();
      host.classList.toggle("is-open", open);
      host.dataset.courierOpenState = open ? "open" : "closed";
      toggle?.setAttribute("aria-expanded", String(open));
      satellites.forEach((button, index) => {
        button.tabIndex = open && index === satelliteIndex ? 0 : -1;
        button.style.opacity = open ? "1" : "0";
        button.style.transform = open ? "translateY(0) scale(1)" : "translateY(8px) scale(0.82)";
      });
      if (restoreFocus) lastTrigger?.focus?.();
    }

    function setFocusState(detail = {}) {
      const feedbackStartedAt = globalScope.performance?.now?.() || Date.now();
      const timer = detail.timer || detail;
      const reducedMotion = host.ownerDocument?.documentElement?.dataset.motion === "reduced"
        || globalScope.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
      const visual = companionVisualState({ mode: timer?.mode, reducedMotion });
      const previousState = companionState;
      companionState = visual.state;
      host.dataset.companionState = visual.state;
      host.classList.toggle("is-sand-flowing", visual.animateSand);
      host.classList.remove("is-timer-complete");
      if (visual.celebrate && previousState !== "completed") {
        host.classList.add("is-timer-complete");
        void perform("flowers");
        globalScope.clearTimeout?.(celebrationTimer);
        celebrationTimer = globalScope.setTimeout?.(() => host.classList.remove("is-timer-complete"), 1_700);
      }

      const active = ["focusing", "resting", "paused", "completed", "recovery-required"].includes(visual.state);
      if (timerBadge) {
        timerBadge.hidden = !active;
        timerBadge.textContent = visual.state === "completed" ? "完成" : formatRemaining(timer?.remainingMs);
      }
      if (timerSatellite) {
        const pause = visual.state === "focusing" || visual.state === "resting";
        const resume = visual.state === "paused";
        timerSatellite.dataset.courierCommand = pause ? "pause" : resume ? "resume" : "timer";
        timerSatellite.setAttribute("aria-label", pause ? "暂停当前专注" : resume ? "继续当前专注" : "打开时之砂专注中心");
        const glyph = timerSatellite.querySelector("[data-courier-satellite-glyph]");
        const label = timerSatellite.querySelector("small");
        if (glyph) glyph.textContent = pause ? "Ⅱ" : resume ? "▶" : "⌛";
        if (label) label.textContent = pause ? "暂停" : resume ? "继续" : "时之砂";
      }
      if (announcer && previousState !== visual.state) {
        announcer.textContent = visual.state === "completed" ? "本轮专注已完成" : visual.state === "paused" ? "专注已暂停" : "";
      }
      const feedbackEndedAt = globalScope.performance?.now?.() || Date.now();
      globalScope.ShuliCore?.performance?.record?.("companionFeedback", Math.max(0, feedbackEndedAt - feedbackStartedAt));
      return visual;
    }

    function dismissCabin({ restoreFocus = false, notify = true } = {}) {
      const hadCabin = host.hasAttribute("data-active-cabin");
      host.removeAttribute("data-active-cabin");
      if (hadCabin && notify) options.onClose?.();
      if (restoreFocus) lastTrigger?.focus?.();
    }

    function setRoute(nextRoute) {
      route = nextRoute || "home";
      const presentation = courierPresentation({ route, viewportWidth: globalScope.innerWidth });
      host.classList.remove("is-docked");
      host.dataset.presentation = presentation;
      setOpen(false);
      dismissCabin();
      setPosition(currentAnchor?.x, currentAnchor?.y);
    }

    function activate(action, trigger) {
      lastTrigger = trigger || toggle;
      setOpen(false);
      if (action === "pause" || action === "resume") {
        dismissCabin();
        onAction(action, trigger);
        return;
      }
      host.dataset.activeCabin = action;
      onAction(action, trigger);
      globalScope.requestAnimationFrame?.(() => applyResolvedLayout());
    }

    toggle?.addEventListener("click", () => {
      if (moved) {
        moved = false;
        return;
      }
      void perform(open || host.hasAttribute("data-active-cabin") ? "sword" : "turn");
      if (host.hasAttribute("data-active-cabin")) {
        dismissCabin({ restoreFocus: true });
        return;
      }
      setOpen(!open);
    });

    satellites.forEach((button, index) => {
      button.addEventListener("click", () => {
        satelliteIndex = index;
        activate(button.dataset.courierCommand || button.dataset.courierSatellite, button);
      });
      button.addEventListener("keydown", (event) => {
        const nextIndex = nextSatelliteIndex({ current: index, key: event.key, count: satellites.length });
        if (nextIndex === index || !["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        satelliteIndex = nextIndex;
        satellites.forEach((item, itemIndex) => { item.tabIndex = itemIndex === satelliteIndex ? 0 : -1; });
        satellites[satelliteIndex]?.focus?.();
      });
    });

    host.querySelectorAll("[data-yaoguang-art]").forEach((image) => image.addEventListener("error", () => {
      host.classList.add("is-image-failed");
    }));

    toggle?.addEventListener("pointerdown", (event) => {
      drag = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        offsetX: event.clientX - currentAnchor.x,
        offsetY: event.clientY - currentAnchor.y,
        previousX: event.clientX,
        previousY: event.clientY,
      };
      moved = false;
      toggle.setPointerCapture?.(event.pointerId);
    });

    toggle?.addEventListener("pointermove", (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      if (distance < 6 && !moved) return;
      moved = true;
      stopAction();
      toggle.removeAttribute("data-motion-active");
      setOpen(false);
      dismissCabin();
      host.classList.add("is-dragging");
      const visual = velocityVisual({ x: event.clientX - drag.previousX, y: event.clientY - drag.previousY });
      host.style.setProperty("--courier-tilt", `${visual.tilt}deg`);
      host.style.setProperty("--courier-flame", String(visual.flame));
      setPosition(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
      drag.previousX = event.clientX;
      drag.previousY = event.clientY;
      event.preventDefault();
    });

    function finishDrag(event) {
      if (!drag || drag.id !== event.pointerId) return;
      if (moved) setPosition(event.clientX - drag.offsetX, event.clientY - drag.offsetY, true);
      drag = null;
      host.classList.remove("is-dragging");
      host.style.setProperty("--courier-tilt", "0deg");
      host.style.setProperty("--courier-flame", "0");
    }

    toggle?.addEventListener("pointerup", finishDrag);
    toggle?.addEventListener("pointercancel", finishDrag);

    function handleResize() {
      setPosition(currentAnchor?.x, currentAnchor?.y, true);
    }

    function handleKeydown(event) {
      if (event.key === "Escape" && (open || host.hasAttribute("data-active-cabin"))) {
        setOpen(false);
        dismissCabin({ restoreFocus: true });
      }
    }

    function handleOutside(event) {
      if ((open || host.hasAttribute("data-active-cabin")) && !host.contains(event.target)) {
        setOpen(false);
        dismissCabin();
      }
    }

    function handleFocusState(event) {
      setFocusState(event.detail || {});
    }

    globalScope.addEventListener("resize", handleResize);
    globalScope.addEventListener("shuli:focus-state", handleFocusState);
    globalScope.document?.addEventListener("keydown", handleKeydown);
    globalScope.document?.addEventListener("pointerdown", handleOutside);
    const saved = readSaved();
    const button = FULL_CHARACTER_BUTTON;
    currentAnchor = clampCourierAnchor({
      x: saved.anchorX ?? saved.x ?? globalScope.innerWidth - button.width - 18,
      y: saved.anchorY ?? saved.y ?? globalScope.innerHeight - button.height - 18,
      viewport: viewportModel(),
      button,
    });
    setRoute(route);
    setFocusState(globalScope.ShuliFocusCenter?.snapshot?.()?.timer || {});

    return {
      setOpen,
      setRoute,
      setPosition,
      setFocusState,
      celebrate: () => perform("flowers"),
      snapshot: () => Object.freeze({ anchor: Object.freeze({ ...currentAnchor }), layout: currentLayout, open, route }),
      activate,
      close(closeOptions = {}) {
        setOpen(false);
        dismissCabin(closeOptions);
      },
      destroy() {
        stopAction();
        globalScope.document?.removeEventListener("shuli:motionchange", stopAction);
        motionQuery?.removeEventListener?.("change", stopAction);
        globalScope.removeEventListener("resize", handleResize);
        globalScope.removeEventListener("shuli:focus-state", handleFocusState);
        globalScope.clearTimeout?.(celebrationTimer);
        globalScope.document?.removeEventListener("keydown", handleKeydown);
        globalScope.document?.removeEventListener("pointerdown", handleOutside);
      },
    };
  }

  const api = {
    COURIER_STORAGE_KEY,
    clampCourierAnchor,
    clampCourierPosition,
    companionVisualState,
    courierPresentation,
    formatRemaining,
    nextSatelliteIndex,
    rectsOverlap,
    resolveCourierLayout,
    velocityVisual,
    satelliteLayout,
    createCourier,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.ShuliCourier = api;
})(typeof window !== "undefined" ? window : globalThis);
