(function initHomeScene(globalScope) {
  "use strict";

  function sceneProfile({ width = 0, motion = "full" } = {}) {
    if (motion === "reduced") return { stars: 96, dust: 0, fps: 0, drift: false };
    if (Number(width) <= 560) return { stars: 72, dust: 12, fps: 24, drift: true };
    return { stars: 150, dust: 34, fps: 30, drift: true };
  }

  function randomFactory(seed = 1) {
    let value = Math.max(1, Number(seed) || 1) >>> 0;
    return () => {
      value = (value * 1_664_525 + 1_013_904_223) >>> 0;
      return value / 4_294_967_296;
    };
  }

  function createSceneStars(count, seed = 20260716) {
    const random = randomFactory(seed);
    return Array.from({ length: Math.max(0, Number(count) || 0) }, () => ({
      x: random(),
      y: random(),
      depth: random(),
      phase: random() * Math.PI * 2,
    }));
  }

  function createHomeScene(options = {}) {
    const canvas = options.canvas;
    if (!canvas) throw new Error("Home scene canvas is required.");
    const root = options.root || globalScope.document.documentElement;
    const context = canvas.getContext("2d");
    let active = true;
    let visible = !globalScope.document.hidden;
    let frameId = 0;
    let lastFrame = 0;
    let stars = [];
    let dust = [];
    let profile = sceneProfile({ width: globalScope.innerWidth, motion: root.dataset.motion });

    function rebuild() {
      const ratio = Math.min(globalScope.devicePixelRatio || 1, 1.5);
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * ratio));
      canvas.height = Math.max(1, Math.round(rect.height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      profile = sceneProfile({ width: rect.width, motion: root.dataset.motion });
      stars = createSceneStars(profile.stars, 2716);
      dust = createSceneStars(profile.dust, 815);
      draw(0);
    }

    function draw(time) {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const dark = root.dataset.theme === "dark";
      canvas.dataset.appearance = dark ? "dark" : "light";
      context.clearRect(0, 0, width, height);
      const backdrop = context.createLinearGradient(0, 0, width, height);
      if (dark) {
        backdrop.addColorStop(0, "#06101d");
        backdrop.addColorStop(0.58, "#0a1c2b");
        backdrop.addColorStop(1, "#102b39");
      } else {
        backdrop.addColorStop(0, "rgba(238,245,247,.22)");
        backdrop.addColorStop(0.55, "rgba(228,242,241,.16)");
        backdrop.addColorStop(1, "rgba(237,240,250,.2)");
      }
      context.fillStyle = backdrop;
      context.fillRect(0, 0, width, height);

      const aurora = context.createRadialGradient(width * 0.75, height * 0.22, 0, width * 0.75, height * 0.22, width * 0.52);
      aurora.addColorStop(0, dark ? "rgba(61,190,177,.13)" : "rgba(119,217,199,.19)");
      aurora.addColorStop(0.55, dark ? "rgba(89,107,204,.06)" : "rgba(180,164,238,.1)");
      aurora.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = aurora;
      context.fillRect(0, 0, width, height);

      stars.forEach((star) => {
        const drift = profile.drift ? Math.sin(time * 0.00008 + star.phase) * (2 + star.depth * 5) : 0;
        const x = star.x * width + drift;
        const y = star.y * height + drift * 0.45;
        const radius = 0.45 + star.depth * 1.35;
        const pulse = profile.drift ? 0.72 + Math.sin(time * 0.001 + star.phase) * 0.18 : 0.78;
        context.beginPath();
        context.fillStyle = dark
          ? `rgba(183,235,241,${Math.max(0.18, pulse * (0.28 + star.depth * 0.52))})`
          : `rgba(72,120,147,${Math.max(0.1, pulse * (0.12 + star.depth * 0.22))})`;
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
      });

      dust.forEach((particle) => {
        const travel = ((time * (0.002 + particle.depth * 0.003) + particle.phase * 100) % (width + 80)) - 40;
        context.fillStyle = dark ? "rgba(112,215,197,.18)" : "rgba(102,194,223,.13)";
        context.fillRect(travel, particle.y * height, 1 + particle.depth * 2, 1);
      });
    }

    function loop(time) {
      frameId = 0;
      if (!active || !visible || profile.fps === 0) return;
      if (time - lastFrame >= 1_000 / profile.fps) {
        draw(time);
        lastFrame = time;
      }
      frameId = globalScope.requestAnimationFrame(loop);
    }

    function schedule() {
      if (frameId) globalScope.cancelAnimationFrame(frameId);
      frameId = 0;
      if (active && visible && profile.fps > 0) frameId = globalScope.requestAnimationFrame(loop);
    }

    function setActive(next) {
      active = Boolean(next);
      canvas.classList.toggle("is-active", active);
      schedule();
    }

    function handleVisibility() {
      visible = !globalScope.document.hidden;
      schedule();
    }

    const resizeObserver = typeof globalScope.ResizeObserver === "function"
      ? new globalScope.ResizeObserver(rebuild)
      : null;
    resizeObserver?.observe(canvas);
    globalScope.addEventListener("resize", rebuild);
    globalScope.document.addEventListener("visibilitychange", handleVisibility);
    rebuild();
    schedule();

    return {
      setActive,
      refresh() { rebuild(); schedule(); },
      destroy() {
        if (frameId) globalScope.cancelAnimationFrame(frameId);
        resizeObserver?.disconnect();
        globalScope.removeEventListener("resize", rebuild);
        globalScope.document.removeEventListener("visibilitychange", handleVisibility);
      },
    };
  }

  const api = { createHomeScene, createSceneStars, sceneProfile };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.ShuliHomeScene = api;
})(typeof window !== "undefined" ? window : globalThis);
