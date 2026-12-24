(function initMobileStarfield(globalScope) {
  "use strict";

  const TAU = Math.PI * 2;

  function hash(text) {
    let value = 2166136261;
    for (const character of String(text || "")) {
      value ^= character.charCodeAt(0);
      value = Math.imul(value, 16777619);
    }
    return value >>> 0;
  }

  function seeded(id, salt = 0) {
    return ((hash(`${id}:${salt}`) % 10000) / 10000);
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, Number(value) || 0));
  }

  function createMobileStarfieldModel(galaxies = [], viewport = {}) {
    const width = Math.max(280, Number(viewport.width) || 390);
    const height = Math.max(420, Number(viewport.height) || 720);
    const radius = Math.min(width * 0.27, height * 0.28);
    const nodes = [];
    const edges = [];
    galaxies.forEach((galaxy, index) => {
      const angle = -Math.PI / 2 + index * TAU / Math.max(1, galaxies.length) + (seeded(galaxy.id, 2) - 0.5) * 0.38;
      const galaxyNode = {
        id: String(galaxy.id),
        label: String(galaxy.name || galaxy.title || galaxy.id),
        kind: "galaxy",
        galaxyId: String(galaxy.id),
        data: galaxy,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius * 1.25,
        z: seeded(galaxy.id, 7) * 1.6 - 0.8,
        vx: 0,
        vy: 0,
        visible: true,
        dragging: false,
        dragTarget: null,
      };
      nodes.push(galaxyNode);
      (Array.isArray(galaxy.chapters) ? galaxy.chapters : []).forEach((chapter, chapterIndex, chapterList) => {
        const chapterAngle = chapterIndex * TAU / Math.max(1, chapterList.length) + seeded(chapter.id, 3) * 0.4;
        const orbit = 88 + chapterIndex % 3 * 22;
        const node = {
          id: String(chapter.id),
          label: String(chapter.label || chapter.title || chapter.id),
          kind: "chapter",
          galaxyId: String(galaxy.id),
          data: chapter,
          x: galaxyNode.x + Math.cos(chapterAngle) * orbit,
          y: galaxyNode.y + Math.sin(chapterAngle) * orbit,
          z: clamp(galaxyNode.z + (seeded(chapter.id, 9) - 0.5) * 0.8, -1, 1),
          vx: 0,
          vy: 0,
          visible: false,
          dragging: false,
          dragTarget: null,
        };
        nodes.push(node);
        edges.push({ source: galaxyNode.id, target: node.id, rest: orbit, strength: 18 });
      });
    });
    return {
      galaxies,
      nodes,
      edges,
      layer: "galaxies",
      focusedGalaxyId: null,
      selectedChapterId: null,
      camera: { x: 0, y: 0, zoom: 1, vx: 0, vy: 0, targetX: 0, targetY: 0, targetZoom: 1 },
      viewport: { width, height },
      config: { spring: 18, repulsion: 10500, damping: 0.89, maxSpeed: 520, center: 0.18 },
    };
  }

  function projectMobileNode(node, camera = {}, viewport = {}) {
    const width = Math.max(1, Number(viewport.width) || 390);
    const height = Math.max(1, Number(viewport.height) || 720);
    const zoom = clamp(camera.zoom || 1, 0.55, 2.4);
    const depth = clamp((Number(node.z) || 0) * 0.2 + 1, 0.76, 1.24);
    const rawX = width / 2 + ((Number(node.x) || 0) - (Number(camera.x) || 0)) * zoom * depth;
    const rawY = height / 2 + ((Number(node.y) || 0) - (Number(camera.y) || 0)) * zoom * depth;
    const safeX = Math.min(72, width * 0.19);
    return {
      x: clamp(rawX, safeX, width - safeX),
      y: clamp(rawY, 54, height - 62),
      scale: depth * zoom,
      alpha: clamp(0.52 + ((Number(node.z) || 0) + 1) * 0.22, 0.42, 0.98),
    };
  }

  function nodeById(model, id) {
    return model.nodes.find((node) => node.id === id) || null;
  }

  function startMobileDrag(model, id) {
    const node = nodeById(model, id);
    if (!node) return null;
    node.dragging = true;
    node.dragTarget = { x: node.x, y: node.y };
    node.vx = 0;
    node.vy = 0;
    return node;
  }

  function dragMobileNode(model, id, target) {
    const node = nodeById(model, id);
    if (!node) return null;
    node.dragging = true;
    node.dragTarget = { x: Number(target?.x) || 0, y: Number(target?.y) || 0 };
    node.x = node.dragTarget.x;
    node.y = node.dragTarget.y;
    return node;
  }

  function releaseMobileNode(model, id, velocity = {}) {
    const node = nodeById(model, id);
    if (!node) return null;
    node.dragging = false;
    node.dragTarget = null;
    const speed = Math.hypot(Number(velocity.x) || 0, Number(velocity.y) || 0);
    const ratio = speed > model.config.maxSpeed ? model.config.maxSpeed / speed : 1;
    node.vx = (Number(velocity.x) || 0) * ratio;
    node.vy = (Number(velocity.y) || 0) * ratio;
    return node;
  }

  function focusMobileGalaxy(model, galaxyId) {
    const galaxy = nodeById(model, galaxyId);
    if (!galaxy || galaxy.kind !== "galaxy") return model;
    model.layer = "chapters";
    model.focusedGalaxyId = galaxy.id;
    model.selectedChapterId = null;
    model.nodes.forEach((node) => { node.visible = node.id === galaxy.id || (node.kind === "chapter" && node.galaxyId === galaxy.id); });
    model.camera.targetX = galaxy.x;
    model.camera.targetY = galaxy.y;
    model.camera.targetZoom = 1.25;
    return model;
  }

  function returnMobileOverview(model) {
    model.layer = "galaxies";
    model.focusedGalaxyId = null;
    model.selectedChapterId = null;
    model.nodes.forEach((node) => { node.visible = node.kind === "galaxy"; });
    Object.assign(model.camera, { targetX: 0, targetY: 0, targetZoom: 1 });
    return model;
  }

  function stepMobileStarfield(model, deltaSeconds, options = {}) {
    const dt = Math.min(1 / 30, Math.max(0.001, Number(deltaSeconds) || 1 / 60));
    if (options.reducedMotion) {
      model.nodes.forEach((node) => {
        if (node.dragTarget) Object.assign(node, node.dragTarget);
        node.vx = 0; node.vy = 0;
      });
      model.camera.x = model.camera.targetX;
      model.camera.y = model.camera.targetY;
      model.camera.zoom = model.camera.targetZoom;
      return model;
    }
    const visible = model.nodes.filter((node) => node.visible);
    const forces = new Map(visible.map((node) => [node.id, { x: 0, y: 0 }]));
    model.edges.forEach((edge) => {
      const a = nodeById(model, edge.source);
      const b = nodeById(model, edge.target);
      if (!a?.visible || !b?.visible) return;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let distance = Math.hypot(dx, dy);
      if (distance < 0.01) { dx = 0.01; dy = 0; distance = 0.01; }
      const pull = (distance - edge.rest) * edge.strength;
      const fx = dx / distance * pull;
      const fy = dy / distance * pull;
      forces.get(a.id).x += fx; forces.get(a.id).y += fy;
      forces.get(b.id).x -= fx; forces.get(b.id).y -= fy;
    });
    for (let i = 0; i < visible.length; i += 1) {
      for (let j = i + 1; j < visible.length; j += 1) {
        const a = visible[i]; const b = visible[j];
        let dx = b.x - a.x; let dy = b.y - a.y; let distanceSquared = dx * dx + dy * dy;
        if (distanceSquared < 4) { dx = seeded(`${a.id}:${b.id}`, 4) - 0.5 || 0.2; dy = seeded(`${b.id}:${a.id}`, 5) - 0.5 || -0.2; distanceSquared = Math.max(0.1, dx * dx + dy * dy); }
        const force = model.config.repulsion / distanceSquared;
        const distance = Math.sqrt(distanceSquared);
        const fx = dx / distance * force; const fy = dy / distance * force;
        forces.get(a.id).x -= fx; forces.get(a.id).y -= fy;
        forces.get(b.id).x += fx; forces.get(b.id).y += fy;
      }
    }
    visible.forEach((node) => {
      if (node.dragging && node.dragTarget) { node.x = node.dragTarget.x; node.y = node.dragTarget.y; node.vx = 0; node.vy = 0; return; }
      const force = forces.get(node.id);
      const centerX = model.layer === "chapters" ? nodeById(model, model.focusedGalaxyId)?.x || 0 : 0;
      const centerY = model.layer === "chapters" ? nodeById(model, model.focusedGalaxyId)?.y || 0 : 0;
      node.vx += (force.x - (node.x - centerX) * model.config.center) * dt;
      node.vy += (force.y - (node.y - centerY) * model.config.center) * dt;
      node.vx *= Math.pow(model.config.damping, dt * 60);
      node.vy *= Math.pow(model.config.damping, dt * 60);
      const speed = Math.hypot(node.vx, node.vy);
      if (speed > model.config.maxSpeed) { node.vx *= model.config.maxSpeed / speed; node.vy *= model.config.maxSpeed / speed; }
      node.x += node.vx * dt; node.y += node.vy * dt;
    });
    model.camera.x += (model.camera.targetX - model.camera.x) * Math.min(1, dt * 5.5);
    model.camera.y += (model.camera.targetY - model.camera.y) * Math.min(1, dt * 5.5);
    model.camera.zoom += (model.camera.targetZoom - model.camera.zoom) * Math.min(1, dt * 5.5);
    model.camera.x += model.camera.vx * dt; model.camera.y += model.camera.vy * dt;
    model.camera.vx *= Math.pow(0.9, dt * 60); model.camera.vy *= Math.pow(0.9, dt * 60);
    return model;
  }

  function createStars(count = 170) {
    return Array.from({ length: count }, (_, index) => ({
      x: seeded(`star-${index}`, 1), y: seeded(`star-${index}`, 2), z: seeded(`star-${index}`, 3), size: 0.45 + seeded(`star-${index}`, 4) * 1.4,
    }));
  }

  function createView(options = {}) {
    const { root, canvas, galaxies = [], elements = {}, reducedMotion = false } = options;
    if (!root || !canvas || typeof canvas.getContext !== "function") throw new Error("Mobile starfield needs a root and canvas.");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D context is unavailable.");
    let model = createMobileStarfieldModel(galaxies, { width: root.clientWidth || 390, height: root.clientHeight || 720 });
    const stars = createStars();
    let running = false;
    let frame = 0;
    let lastTime = 0;
    let pointer = null;
    let hoverId = null;
    let archiveActive = false;

    function resize() {
      const rect = root.getBoundingClientRect();
      const dpr = Math.min(1.5, globalScope.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`; canvas.style.height = `${rect.height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      model.viewport = { width: rect.width, height: rect.height };
    }

    function projected(node) { return projectMobileNode(node, model.camera, model.viewport); }
    function radius(node, projection) { return (node.kind === "galaxy" ? 22 : 12) * projection.scale; }
    function hitNode(x, y) {
      return model.nodes.filter((node) => node.visible).map((node) => ({ node, projection: projected(node) })).reverse()
        .find(({ node, projection }) => Math.hypot(projection.x - x, projection.y - y) <= Math.max(24, radius(node, projection) + 10))?.node || null;
    }

    function hideTooltip() {
      hoverId = null;
      if (elements.tooltip) elements.tooltip.hidden = true;
    }

    function showTooltip(node, event) {
      if (!node || !elements.tooltip) return hideTooltip();
      hoverId = node.id;
      const data = node.data || {};
      const write = (selector, value) => {
        const target = elements.tooltip.querySelector(selector);
        if (target) target.textContent = String(value);
      };
      write("[data-cosmos-tooltip-kind]", node.kind === "galaxy" ? "学科星系" : "章节星点");
      write("[data-cosmos-tooltip-title]", node.label);
      write("[data-cosmos-tooltip-meta]", node.kind === "galaxy" ? `${data.chapters?.length || 0} 个章节 · 点击展开全息档案` : `${data.questionCount || 0} 道题 · ${data.materialCount || 0} 份资料`);
      write("[data-cosmos-tooltip-notes]", data.noteCount || 0);
      write("[data-cosmos-tooltip-materials]", data.materialCount || 0);
      write("[data-cosmos-tooltip-journals]", data.journalCount || 0);
      write("[data-cosmos-tooltip-mastery]", `${Math.round(Number(data.masteryPercent) || 0)}%`);
      elements.tooltip.hidden = false;
      const x = Math.min(globalScope.innerWidth - Math.min(320, globalScope.innerWidth - 20), event.clientX + 18);
      const y = Math.min(globalScope.innerHeight - 130, event.clientY + 18);
      elements.tooltip.style.left = `${Math.max(10, x)}px`;
      elements.tooltip.style.top = `${Math.max(10, y)}px`;
    }

    function drawBackground(time) {
      const { width, height } = model.viewport;
      const base = context.createLinearGradient(0, 0, width, height);
      base.addColorStop(0, "#020815"); base.addColorStop(0.55, "#071a35"); base.addColorStop(1, "#030b19");
      context.fillStyle = base; context.fillRect(0, 0, width, height);
      const clouds = [
        [0.24, 0.62, "rgba(65,232,198,.16)", 0.48],
        [0.72, 0.26, "rgba(49,132,255,.23)", 0.5],
        [0.82, 0.74, "rgba(255,142,82,.1)", 0.34],
      ];
      clouds.forEach(([cx, cy, color, spread], index) => {
        const drift = reducedMotion ? 0 : Math.sin(time * 0.00012 + index) * 12;
        const gradient = context.createRadialGradient(width * cx + drift, height * cy, 0, width * cx + drift, height * cy, Math.max(width, height) * spread);
        gradient.addColorStop(0, color); gradient.addColorStop(1, "rgba(0,0,0,0)");
        context.fillStyle = gradient; context.fillRect(0, 0, width, height);
      });
      stars.forEach((star, index) => {
        const parallax = (star.z - 0.5) * 26;
        const x = (star.x * width - model.camera.x * 0.04 * star.z + parallax + width) % width;
        const y = (star.y * height - model.camera.y * 0.04 * star.z + height) % height;
        const pulse = reducedMotion ? 1 : 0.72 + Math.sin(time * 0.001 + index) * 0.22;
        context.globalAlpha = (0.25 + star.z * 0.55) * pulse;
        context.fillStyle = index % 13 === 0 ? "#7cf4d7" : "#c8e9ff";
        context.beginPath(); context.arc(x, y, star.size * (0.65 + star.z), 0, TAU); context.fill();
      });
      context.globalAlpha = 1;
    }

    function drawEdge(edge) {
      const a = nodeById(model, edge.source); const b = nodeById(model, edge.target);
      if (!a?.visible || !b?.visible) return;
      const pa = projected(a); const pb = projected(b);
      const active = a.dragging || b.dragging || hoverId === a.id || hoverId === b.id;
      const gradient = context.createLinearGradient(pa.x, pa.y, pb.x, pb.y);
      gradient.addColorStop(0, active ? "rgba(89,181,255,.7)" : "rgba(73,168,228,.2)");
      gradient.addColorStop(1, active ? "rgba(104,242,205,.7)" : "rgba(96,225,200,.18)");
      context.strokeStyle = gradient; context.lineWidth = active ? 1.6 : 0.8;
      context.beginPath(); context.moveTo(pa.x, pa.y); context.quadraticCurveTo((pa.x + pb.x) / 2 + (pb.y - pa.y) * 0.06, (pa.y + pb.y) / 2 - (pb.x - pa.x) * 0.06, pb.x, pb.y); context.stroke();
    }

    function drawNode(node, time) {
      const p = projected(node); const r = radius(node, p); const isGalaxy = node.kind === "galaxy";
      const warm = hash(node.galaxyId) % 4 === 0;
      const color = warm ? "255,162,108" : isGalaxy ? "99,213,232" : "116,244,211";
      const pulse = reducedMotion ? 1 : 1 + Math.sin(time * 0.0018 + hash(node.id)) * 0.06;
      const glow = context.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.1 * pulse);
      glow.addColorStop(0, `rgba(${color},${0.92 * p.alpha})`); glow.addColorStop(0.18, `rgba(${color},${0.52 * p.alpha})`); glow.addColorStop(1, `rgba(${color},0)`);
      context.fillStyle = glow; context.beginPath(); context.arc(p.x, p.y, r * 3.1 * pulse, 0, TAU); context.fill();
      context.strokeStyle = `rgba(${color},${node.dragging ? 0.92 : 0.54})`; context.lineWidth = node.dragging ? 2 : 1;
      context.beginPath(); context.arc(p.x, p.y, r * 1.38, 0, TAU); context.stroke();
      context.fillStyle = `rgba(238,252,255,${p.alpha})`; context.beginPath(); context.arc(p.x, p.y, Math.max(3, r * 0.34), 0, TAU); context.fill();
      const nearRightEdge = p.x > model.viewport.width - 92;
      const nearLeftEdge = p.x < 92;
      context.textAlign = nearRightEdge ? "right" : nearLeftEdge ? "left" : "center";
      context.textBaseline = "top";
      context.font = `${isGalaxy ? 700 : 600} ${clamp((isGalaxy ? 13 : 11) * p.scale, 10, 17)}px system-ui, sans-serif`;
      context.fillStyle = `rgba(235,248,255,${Math.max(0.62, p.alpha)})`;
      context.shadowColor = "rgba(0,6,20,.9)"; context.shadowBlur = 8;
      const labelX = nearRightEdge ? model.viewport.width - 12 : nearLeftEdge ? 12 : p.x;
      context.fillText(node.label, labelX, p.y + r * 1.8, Math.min(150, model.viewport.width * 0.38));
      context.shadowBlur = 0;
    }

    function draw(time) {
      drawBackground(time);
      model.edges.forEach(drawEdge);
      model.nodes.filter((node) => node.visible).sort((a, b) => a.z - b.z).forEach((node) => drawNode(node, time));
    }

    function tick(time) {
      if (!running) return;
      const delta = lastTime ? (time - lastTime) / 1000 : 1 / 60; lastTime = time;
      stepMobileStarfield(model, delta, { reducedMotion }); draw(time); frame = requestAnimationFrame(tick);
    }

    function selectedGalaxy() {
      return model.galaxies.find((galaxy) => String(galaxy.id) === String(model.focusedGalaxyId)) || null;
    }

    function populateControls() {
      if (elements.galaxyList) {
        elements.galaxyList.innerHTML = "";
        model.galaxies.forEach((galaxy) => {
          const li = document.createElement("li"); const button = document.createElement("button");
          button.type = "button"; button.textContent = galaxy.name || galaxy.title || galaxy.id;
          if (String(galaxy.id) === String(model.focusedGalaxyId)) button.setAttribute("aria-current", "true");
          button.addEventListener("click", () => focusGalaxy(String(galaxy.id))); li.append(button); elements.galaxyList.append(li);
        });
      }
    }

    function populateChapterControls(id = model.focusedGalaxyId) {
      if (!elements.chapterList) return;
      elements.chapterList.innerHTML = "";
      model.nodes.filter((node) => node.kind === "chapter" && node.galaxyId === id).forEach((node) => {
        const li = document.createElement("li"); const button = document.createElement("button"); button.type = "button"; button.textContent = node.label;
        if (node.id === model.selectedChapterId) button.setAttribute("aria-current", "true");
        button.addEventListener("click", () => selectChapter(node)); li.append(button); elements.chapterList.append(li);
      });
    }

    function focusGalaxy(id) {
      const galaxy = model.galaxies.find((item) => String(item.id) === String(id));
      if (!galaxy) return;
      focusMobileGalaxy(model, id);
      archiveActive = true;
      if (elements.back) elements.back.hidden = false;
      if (elements.actions) elements.actions.hidden = true;
      populateControls();
      populateChapterControls(id);
      options.onFocusGalaxy?.({ galaxy });
    }

    function selectChapter(node) {
      model.selectedChapterId = node.id;
      archiveActive = true;
      if (elements.actions) elements.actions.hidden = false;
      if (elements.actionLabel) elements.actionLabel.textContent = node.label;
      if (elements.detail) elements.detail.innerHTML = `<strong>${node.label}</strong><p>${node.data?.questionCount || 0} 道题 · ${node.data?.materialCount || 0} 份资料</p>`;
      populateChapterControls();
      const galaxy = selectedGalaxy();
      options.onSelectChapter?.({ galaxyId: galaxy?.id, routeId: galaxy?.id, chapterId: node.id, galaxy, chapter: node.data });
    }

    function clearSelection({ returnToOverview = false, reason = "api" } = {}) {
      const galaxy = selectedGalaxy();
      model.selectedChapterId = null;
      if (elements.actions) elements.actions.hidden = true;
      archiveActive = false;
      populateChapterControls();
      options.onClearSelection?.({ reason, galaxy });
      if (returnToOverview) returnToGalaxies(reason);
      return true;
    }

    function returnToGalaxies(reason = "back") {
      const galaxy = selectedGalaxy();
      if (archiveActive) options.onClearSelection?.({ reason, galaxy });
      archiveActive = false;
      returnMobileOverview(model);
      if (elements.back) elements.back.hidden = true;
      if (elements.actions) elements.actions.hidden = true;
      if (elements.chapterList) elements.chapterList.innerHTML = "";
      if (elements.detail) elements.detail.innerHTML = "";
      populateControls();
      return true;
    }

    function onPointerDown(event) {
      const rect = canvas.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top;
      const node = hitNode(x, y);
      pointer = { id: event.pointerId, x, y, lastX: x, lastY: y, time: performance.now(), nodeId: node?.id || null, moved: false, vx: 0, vy: 0 };
      if (node) startMobileDrag(model, node.id);
      canvas.setPointerCapture?.(event.pointerId); root.classList.add("is-dragging");
    }

    function onPointerMove(event) {
      const rect = canvas.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top;
      if (!pointer) { showTooltip(hitNode(x, y), event); return; }
      const dx = x - pointer.lastX; const dy = y - pointer.lastY; const elapsed = Math.max(8, performance.now() - pointer.time);
      pointer.vx = dx / elapsed * 1000; pointer.vy = dy / elapsed * 1000; pointer.moved ||= Math.hypot(x - pointer.x, y - pointer.y) > 7;
      if (pointer.nodeId) {
        const node = nodeById(model, pointer.nodeId); const depth = clamp((node.z || 0) * 0.2 + 1, 0.76, 1.24);
        dragMobileNode(model, node.id, { x: node.x + dx / model.camera.zoom / depth, y: node.y + dy / model.camera.zoom / depth });
      } else {
        model.camera.targetX -= dx / model.camera.zoom; model.camera.targetY -= dy / model.camera.zoom;
      }
      pointer.lastX = x; pointer.lastY = y; pointer.time = performance.now();
    }

    function onPointerUp(event) {
      if (!pointer) return;
      const node = pointer.nodeId ? nodeById(model, pointer.nodeId) : null;
      if (node) releaseMobileNode(model, node.id, { x: pointer.vx / model.camera.zoom, y: pointer.vy / model.camera.zoom });
      else if (!reducedMotion) { model.camera.vx = -pointer.vx / model.camera.zoom; model.camera.vy = -pointer.vy / model.camera.zoom; }
      if (!pointer.moved && node) node.kind === "galaxy" ? focusGalaxy(node.id) : selectChapter(node);
      else if (!pointer.moved && !node && archiveActive) clearSelection({ reason: "blank" });
      canvas.releasePointerCapture?.(event.pointerId); pointer = null; root.classList.remove("is-dragging");
    }

    function onKeydown(event) {
      if (event.key !== "Escape" || model.layer !== "chapters") return;
      event.preventDefault();
      if (archiveActive) clearSelection({ reason: "escape" });
      else returnToGalaxies("back");
    }

    const backAction = () => returnToGalaxies("back");
    const resetAction = () => {
      returnToGalaxies("reset");
      Object.assign(model.camera, { x: 0, y: 0, targetX: 0, targetY: 0, zoom: 1, targetZoom: 1, vx: 0, vy: 0 });
    };

    canvas.addEventListener("pointerdown", onPointerDown); canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp); canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("pointerleave", hideTooltip);
    canvas.addEventListener("keydown", onKeydown);
    elements.back?.addEventListener("click", backAction);
    elements.reset?.addEventListener("click", resetAction);
    elements.actionButtons?.forEach((button) => button.addEventListener("click", () => {
      const chapter = nodeById(model, model.selectedChapterId); const galaxy = nodeById(model, model.focusedGalaxyId);
      const callback = button.dataset.cosmosAction === "practice" ? options.onOpenPractice : button.dataset.cosmosAction === "material" ? options.onOpenMaterial : options.onOpenReview;
      callback?.({
        galaxyId: galaxy?.id,
        routeId: galaxy?.id,
        chapterId: chapter?.id,
        galaxy: galaxy?.data,
        chapter: chapter?.data,
      });
    }));
    globalScope.addEventListener?.("resize", resize); resize(); populateControls();
    root.classList.add("is-ready", "is-mobile-starfield"); root.classList.remove("is-fallback"); root.setAttribute("aria-busy", "false");
    elements.fallback && (elements.fallback.hidden = true);

    return {
      resume() { if (running) return; running = true; lastTime = 0; frame = requestAnimationFrame(tick); },
      pause() { running = false; cancelAnimationFrame(frame); },
      destroy() {
        if (archiveActive) options.onClearSelection?.({ reason: "destroy", galaxy: selectedGalaxy() });
        archiveActive = false;
        running = false;
        cancelAnimationFrame(frame);
        canvas.removeEventListener("pointerdown", onPointerDown);
        canvas.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("pointerup", onPointerUp);
        canvas.removeEventListener("pointercancel", onPointerUp);
        canvas.removeEventListener("pointerleave", hideTooltip);
        canvas.removeEventListener("keydown", onKeydown);
        elements.back?.removeEventListener("click", backAction);
        elements.reset?.removeEventListener("click", resetAction);
        globalScope.removeEventListener?.("resize", resize);
        root.classList.remove("is-ready", "is-mobile-starfield", "is-dragging");
      },
      update({ galaxies: nextGalaxies = [] } = {}) {
        const focusedGalaxyId = model.focusedGalaxyId;
        const selectedChapterId = model.selectedChapterId;
        model = createMobileStarfieldModel(nextGalaxies, model.viewport);
        if (focusedGalaxyId && model.galaxies.some((galaxy) => String(galaxy.id) === String(focusedGalaxyId))) {
          focusMobileGalaxy(model, focusedGalaxyId);
          if (selectedChapterId && nodeById(model, selectedChapterId)?.galaxyId === focusedGalaxyId) model.selectedChapterId = selectedChapterId;
        } else {
          archiveActive = false;
        }
        populateControls();
        populateChapterControls();
      },
      focusGalaxy,
      clearSelection,
      returnToGalaxies,
      reset() { returnToGalaxies("reset"); },
      getState() { return model; },
    };
  }

  const api = { createMobileStarfieldModel, projectMobileNode, startMobileDrag, dragMobileNode, releaseMobileNode, focusMobileGalaxy, returnMobileOverview, stepMobileStarfield, createView };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.ShuliMobileStarfield = api;
})(typeof window !== "undefined" ? window : globalThis);
