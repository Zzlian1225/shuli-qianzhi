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
        orbitIndex: index,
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
          id: nodes.some(n => n.id === String(chapter.id)) ? galaxyNode.id + "::" + chapter.id : String(chapter.id),
          chapterId: String(chapter.id),
          orbitIndex: index,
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
      const k = node.homeX === undefined ? model.config.center : 26;
      node.vx += (force.x + ((node.homeX || 0) - node.x) * k) * dt;
      node.vy += (force.y + ((node.homeY || 0) - node.y) * k) * dt;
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

  function createStars(count = 225) {
    // Adjacent text hashes can create diagonal stripes. A fixed random sequence
    // keeps the sky scattered and stable when the student switches tabs.
    let state = 18912;
    const next = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
    return Array.from({ length: count }, () => ({
      x: next(), y: next(), z: next(), size: .4 + next() * 1.2,
    }));
  }

  // Atmosphere, day side, shadow, axial tilt and orbital inclination.
  const worlds = [
    ["#adf4ff", "#277fd5", "#071942", -.36, .38],
    ["#baffe5", "#28998c", "#062736", .32, .21],
    ["#ffe8b1", "#e49254", "#3f1c35", -.28, .25],
    ["#e4f5ff", "#78a6d6", "#1a2852", .55, .39],
    ["#dbffd5", "#45af94", "#082a3c", .16, .26],
    ["#ffe1bf", "#cd7559", "#391b3e", -.48, .37],
    ["#b9ffff", "#109eae", "#072447", -.16, .16],
    ["#fff2cc", "#779ec6", "#182746", .24, .29],
  ];

  // Bake each tiny sphere once. The same globe works at every zoom and in both
  // themes. Sample clouds on the sphere so the bands foreshorten at the limb.
  function globeTexture(index) {
    const [ice, sea, night, tilt] = worlds[index % worlds.length];
    const [hi, mid, low] = [ice, sea, night].map(hex => hex.slice(1).match(/../g).map(n => parseInt(n, 16)));
    const tile = document.createElement("canvas");
    const size = tile.width = tile.height = 128;
    const ctx = tile.getContext("2d");
    const data = ctx.createImageData(size, size);
    const c = Math.cos(tilt), s = Math.sin(tilt);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const x = (2 * i + 1) / size - 1, y = (2 * j + 1) / size - 1;
      const d = 1 - x * x - y * y;
      if (d <= 0) continue;
      const z = Math.sqrt(d);
      const u = x * c + y * s, v = y * c - x * s;
      const lat = v + .24 * z;
      const wind = Math.sin(6 * u + 5 * lat + index) + .45 * Math.sin(12 * u - 13 * lat);
      const band = lat * (20 + index % 3 * 9) + .74 * wind + .22 * Math.sin(35 * u + wind);
      const clouds = .14 * Math.sin(band) + .10 * Math.sin(2.4 * band + wind) + .055 * Math.cos(band * 5);
      const sun = -.57 * x - .78 * y + .17 * z;
      const diffuse = Math.max(.04, Math.min(1, (sun + .29) * .92 + clouds));
      const sheen = Math.max(0, sun + clouds * .64) ** 2 * .79;
      const rim = Math.pow(1 - z, 3) * (sun > 0 ? 1 : .64);
      const k = (j * size + i) * 4;
      for (let a = 0; a < 3; a++) {
        const lit = low[a] + (mid[a] - low[a]) * diffuse;
        data.data[k + a] = lit + (hi[a] - lit) * sheen + hi[a] * rim;
      }
      data.data[k + 3] = Math.min(255, d * size * 64);
    }
    ctx.putImageData(data, 0, 0);
    return tile;
  }

  function createView(options = {}) {
    const { root, canvas, galaxies = [], elements = {} } = options;
    const tools = globalScope.ShuliLearningCosmos;
    let reducedMotion = !!options.reducedMotion;
    let light = options.appearance === "light";
    if (!root || !canvas || typeof canvas.getContext !== "function") throw new Error("Mobile starfield needs a root and canvas.");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D context is unavailable.");
    let model = createMobileStarfieldModel(galaxies, { width: root.clientWidth || 390, height: root.clientHeight || 720 });
    const stars = createStars();
    const textures = new Map();
    let running = false;
    let frame = 0;
    let lastTime = 0;
    let pointer = null;
    let hoverId = null;
    let archiveActive = false;
    let focusStart = 0;
    let expansion = 1;
    let panelFraction = 0;
    let sheetLift = 0, sheetScale = 1;
    let overview;
    const orbit = tools.mountOrbitUI({
      root, canvas, elements,
      activate: node => node.kind === "galaxy" ? focusGalaxy(node.id) : selectChapter(node),
    });
    const stopMotionWatch = tools.monitorMotion(reducedMotion, value => {
      reducedMotion = value;
      redraw();
    });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    observer?.observe(root);
    orbit?.rebuild(model.nodes);
    function setAppearance(next) {
      light = next === "light";
      root.dataset.appearance = light ? "light" : "dark";
      redraw();
    }
    setAppearance(options.appearance);

    function alignModel() {
      const { width, height } = model.viewport;
      overview = tools.orbitLayout(width, height, model.galaxies.length);
      const goal = (node, target) => {
        node.x = node.homeX = target.x;
        node.y = node.homeY = target.y;
        node.vx = node.vy = 0;
      };
      model.galaxies.forEach((galaxy, i) => {
        const node = nodeById(model, galaxy.id);
        const point = overview.points[i];
        const depth = 1 + node.z * .2;
        goal(node, { x: (point.x - width * .5) / depth, y: (point.y - height * .5) / depth });
        const links = model.edges.filter(edge => edge.source === node.id);
        const slots = tools.orbitLayout(width, height, links.length, true);
        links.forEach((edge, order) => {
          const chapter = nodeById(model, edge.target);
          const slot = slots.points[order];
          const unit = 1 / ((1 + chapter.z * .2) * 1.25);
          const x = (slot.x - slots.center.x) * unit;
          const y = (slot.y - slots.center.y) * unit;
          goal(chapter, { x: node.x + x, y: node.y + y });
          edge.rest = Math.hypot(x, y);
        });
      });
      positionCamera();
    }

    function positionCamera() {
      const focus = nodeById(model, model.focusedGalaxyId);
      if (focus) {
        const { width, height } = model.viewport;
        const center = tools.orbitLayout(width, height, 0, true).center;
        model.camera.targetX = focus.x;
        model.camera.targetY = focus.y + (height * .5 - center.y) / ((1 + focus.z * .2) * 1.25);
      }
      model.camera.vx = model.camera.vy = 0;
    }

    function resize() {
      const rect = root.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(2, globalScope.devicePixelRatio || 1);
      if (canvas.width === Math.round(rect.width * dpr) && canvas.height === Math.round(rect.height * dpr)
          && model.viewport.width === rect.width && model.viewport.height === rect.height && model.nodes[0]?.homeX !== undefined) return;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = rect.width + "px";
      canvas.style.height = rect.height + "px";
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      model.viewport = { width: rect.width, height: rect.height };
      alignModel();
      redraw();
    }

    function projected(node) {
      const p = projectMobileNode(node, model.camera, model.viewport);
      if (expansion < 1 && node.kind === "chapter") {
        const star = nodeById(model, node.galaxyId);
        const center = projectMobileNode(star, model.camera, model.viewport);
        const dx = p.x - center.x, dy = p.y - center.y;
        const bend = .24 * (1 - expansion);
        p.x = center.x + dx * (.52 + .48 * expansion) + dy * bend;
        p.y = center.y + dy * (.52 + .48 * expansion) - dx * bend;
        p.scale *= .56 + expansion * .44;
      }
      // A desktop browser without WebGL still uses the right-hand archive.
      // Keep both tap targets and text in the free portion of the chart.
      p.x *= 1 - panelFraction;
      const centerY = overview.center.y;
      p.y = centerY + (p.y - centerY) * sheetScale - sheetLift;
      return p;
    }
    function radius(node, projection) {
      const { width, height } = model.viewport;
      const body = node.kind === "galaxy" ? clamp((height - 275) / 16, 13, width > 760 ? 32 : 23) : (height < 620 ? 8 : 11);
      return body * projection.scale;
    }
    function hitNode(x, y) {
      return model.nodes.filter((node) => node.visible).map((node) => ({ node, projection: projected(node) })).reverse()
        .find(({ node, projection }) => Math.hypot(projection.x - x, projection.y - y) <= Math.max(24, radius(node, projection) + 10))?.node || null;
    }

    function hideTooltip() {
      hoverId = null;
      redraw();
      if (elements.tooltip) elements.tooltip.hidden = true;
    }

    function showTooltip(node, event) {
      if (!node || !elements.tooltip || event.pointerType === "touch") return hideTooltip();
      hoverId = node.id;
      redraw();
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

    function ellipse(rx, ry, start = 0, end = TAU) {
      context.beginPath();
      context.ellipse(0, 0, rx, ry, 0, start, end);
      context.stroke();
    }

    function flare(x, y, r) {
      context.beginPath();
      for (let i = 0; i < 8; i++) {
        const distance = i % 2 ? .23 * r : r;
        context.lineTo(x + Math.cos(i * TAU / 8) * distance, y + Math.sin(i * TAU / 8) * distance);
      }
      context.closePath();
      context.fill();
    }

    function halo(r, color) {
      const gradient = context.createRadialGradient(0, 0, 0, 0, 0, r);
      gradient.addColorStop(0, color);
      gradient.addColorStop(.46, color + "4d");
      gradient.addColorStop(1, color + "00");
      context.fillStyle = gradient;
      context.fillRect(-r, -r, 2 * r, 2 * r);
    }

    function drawArmillary(time) {
      const { width, height } = model.viewport;
      if (!overview) return;
      const { center, points } = overview;
      const column = width <= 520 || height > width * 1.1;
      const size = column ? clamp(width * .071, 17, 38) : clamp(height * .105, 28, 94);
      const accent = light ? "#156368" : "#a6e6ff";
      const brass = light ? "#986433" : "#ffdc9b";
      context.save();
      context.translate(center.x, center.y);
      context.lineWidth = .8;
      context.strokeStyle = accent;
      if (column) {
        const reach = Math.max(0, center.y - points[0].y);
        context.globalAlpha = .34;
        context.setLineDash([1, 5]);
        context.beginPath();
        for (const dir of [-1, 1]) {
          context.moveTo(0, dir * size * 1.25);
          context.lineTo(0, dir * reach);
        }
        context.stroke();
        context.setLineDash([]);
        points.forEach((point, i) => {
          if (i % 2) return;
          const y = point.y - center.y;
          context.globalAlpha = .76;
          context.fillStyle = accent;
          flare(0, y, 3.4);
          context.globalAlpha = .23;
          for (const side of [-1, 1]) {
            context.beginPath();
            context.moveTo(side * 9, y);
            context.lineTo(side * width * .09, y);
            context.stroke();
          }
        });
      } else {
        context.globalAlpha = .25;
        const rx = Math.min(width * .36, 550);
        const ry = (height - (width <= 760 ? 108 : 76) - (width <= 760 ? 100 : 55)) * .363;
        ellipse(rx, Math.max(1, ry));
        context.setLineDash([1, 8]);
        ellipse(rx * .91, Math.max(1, ry * .91));
        context.setLineDash([]);
      }

      context.globalAlpha = light ? .66 : .42;
      halo(size * 2.55, light ? "#f5ffec" : "#2894eb");
      context.save();
      context.rotate(-.36);
      context.scale(1, .43);
      context.rotate(time * .00007);
      context.globalAlpha = light ? .48 : .68;
      context.fillStyle = light ? "#fff" : "#cdefff";
      context.beginPath();
      for (let i = 0; i < 135; i++) {
        const point = stars[i];
        const radius = (.36 + point.x * 1.78) * size;
        const angle = (i % 2) * Math.PI - point.x * 3.2 + point.y * .28;
        const x = radius * Math.cos(angle), y = radius * Math.sin(angle);
        context.moveTo(x, y);
        context.arc(x, y, .3 + point.z * .8, 0, TAU);
      }
      context.fill();
      context.restore();
      context.globalAlpha = .43;
      ellipse(size, size);
      context.strokeStyle = brass;
      context.globalAlpha = .83;
      for (let i = 0; i < 4; i++) {
        const angle = i * TAU / 4 + time * .00009;
        ellipse(size * .77, size * .77, angle, angle + 1.12);
      }
      context.beginPath();
      const count = column ? 36 : 96;
      for (let i = 0; i < count; i++) {
        const a = i * TAU / count;
        const x = Math.cos(a) * size, y = Math.sin(a) * size;
        const factor = i % (count / 4) === 0 ? 1.27 : i % 3 ? 1.06 : 1.13;
        context.moveTo(x, y);
        context.lineTo(x * factor, y * factor);
      }
      context.strokeStyle = accent;
      context.globalAlpha = .64;
      context.stroke();
      context.globalAlpha = .84;
      context.rotate(-.36);
      ellipse(1.63 * size, .35 * size);
      const phase = time * .00033 + .41;
      context.fillStyle = brass;
      flare(1.63 * size * Math.cos(phase), .35 * size * Math.sin(phase), 3.8);
      context.rotate(.36);
      context.globalAlpha = 1;
      halo(size * .78, light ? "#d4a85a" : "#a0e6ff");
      context.fillStyle = light ? "#996727" : "#ffdeb1";
      flare(0, 0, size * .66);
      context.fillStyle = "#fff";
      flare(0, 0, size * .47);
      context.restore();
    }

    function drawBackground(time) {
      const { width, height } = model.viewport;
      context.clearRect(0, 0, width, height);
      stars.forEach((star, index) => {
        const parallax = (star.z - 0.5) * 26;
        const x = (star.x * width - model.camera.x * 0.04 * star.z + parallax + width) % width;
        const y = (star.y * height - model.camera.y * 0.04 * star.z + height) % height;
        const pulse = reducedMotion ? .8 : .72 + Math.sin(time * .001 + index) * .22;
        context.globalAlpha = (.2 + star.z * .55) * pulse;
        context.fillStyle = light ? (index % 3 ? "#f8fff7" : "#47837c") : index % 13 === 0 ? "#ffe1aa" : "#c8e9ff";
        if (index % 23 === 0) return flare(x, y, 2 + star.z * 3);
        context.beginPath();
        context.arc(x, y, star.size * (.45 + star.z * .5), 0, TAU);
        context.fill();
      });
      context.globalAlpha = 1;
      if (model.layer === "galaxies" && model.galaxies.length >= 4) drawArmillary(time);
    }

    function drawEdge(edge, time) {
      const a = nodeById(model, edge.source), b = nodeById(model, edge.target);
      if (!a?.visible || !b?.visible) return;
      const pa = projected(a), pb = projected(b);
      const active = a.dragging || b.dragging || hoverId === a.id || hoverId === b.id || model.selectedChapterId === b.id;
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      context.save();
      context.translate(pa.x, pa.y);
      context.strokeStyle = light ? "#22605b" : "#9ee3d8";
      context.lineWidth = active ? 1.35 : .8;
      context.globalAlpha = active ? .75 : .35;
      context.beginPath();
      context.moveTo(0, 0);
      context.quadraticCurveTo(dx * .5 + dy * .09, dy * .5 - dx * .09, dx, dy);
      context.stroke();
      const t = .2 + .62 * ((time * .00016 + seeded(b.id)) % 1);
      const bend = 2 * t * (1 - t) * .09;
      context.globalAlpha = active ? 1 : .82;
      context.fillStyle = light ? "#9d6518" : "#ffe8bc";
      flare(t * dx + bend * dy, t * dy - bend * dx, active ? 5 : 3);
      context.restore();
    }

    function drawNode(node, p, time) {
      const planet = node.kind === "galaxy";
      const chosen = hoverId === node.id || model.selectedChapterId === node.id || node.dragging;
      const r = radius(node, p) * (chosen ? 1.1 : 1);
      const index = node.orbitIndex % worlds.length;
      const [ice, sea, night, tilt, incline] = worlds[index];
      const phase = seeded(node.id) * TAU + time * .00036;
      const lightInk = light ? night : ice;
      context.save();
      context.translate(p.x, p.y);
      context.globalAlpha = light ? .87 : .56;
      halo(r * (chosen ? 3.1 : 2.65), light ? "#fffef0" : sea);
      context.strokeStyle = lightInk;
      context.lineWidth = .75;
      if (planet) {
        context.save();
        context.rotate(tilt);
        const rx = r * 1.82, ry = r * incline * 1.82;
        context.globalAlpha = light ? .41 : .58;
        ellipse(rx, ry);
        context.setLineDash([1.3, 3]);
        ellipse(rx * 1.15, ry * 1.15);
        context.restore();
        if (!textures.has(index)) textures.set(index, globeTexture(index));
        context.globalAlpha = 1;
        context.drawImage(textures.get(index), -r, -r, r * 2, r * 2);
        context.strokeStyle = "#fffdee";
        context.lineWidth = .95;
        ellipse(r, r, Math.PI * .94, Math.PI * 1.61);
        context.rotate(tilt);
        // Only the near half of the belt can occlude the surface.
        context.strokeStyle = ice;
        context.globalAlpha = .35;
        context.lineWidth = Math.max(1.4, r * .115);
        ellipse(rx * .89, ry * .89, 0, Math.PI);
        context.strokeStyle = light ? "#fffced" : ice;
        context.lineWidth = .9;
        context.globalAlpha = .95;
        ellipse(rx, ry, 0, Math.PI);
        const sx = rx * Math.cos(phase), sy = ry * Math.sin(phase);
        if (sy >= 0 || Math.hypot(sx, sy) > r) {
          context.translate(sx, sy);
          context.fillStyle = lightInk;
          flare(0, 0, chosen ? 5.6 : 4);
          context.fillStyle = "#fff";
          flare(0, 0, 2.2);
        }
      } else {
        context.globalAlpha = .78;
        ellipse(r, r);
        context.rotate(phase);
        context.setLineDash([1.3, 3]);
        ellipse(r * 1.35, r * 1.35);
        context.setLineDash([]);
        context.rotate(-phase);
        context.globalAlpha = .96;
        context.fillStyle = light ? "#195960" : ice;
        flare(0, 0, r * .98);
        context.fillStyle = light ? "#fffcef" : "#fff";
        flare(0, 0, r * .55);
      }
      context.restore();
    }

    function draw(time) {
      const t = reducedMotion ? 0 : time;
      expansion = reducedMotion || !focusStart ? 1 : 1 - Math.pow(1 - clamp((time - focusStart) / 480, 0, 1), 3);
      if (expansion === 1) focusStart = 0;
      drawBackground(t);
      if (model.layer === "chapters") model.edges.forEach(edge => drawEdge(edge, t));
      model.nodes.forEach(node => {
        if (!node.visible) return orbit?.place(node, 0, 0, false);
        const p = projected(node);
        drawNode(node, p, t);
        const caption = !(node.kind === "galaxy" && model.layer === "chapters" && model.viewport.width <= 520);
        const offset = radius(node, p) * 1.13 + 2;
        orbit?.place(node, p.x, p.y + offset, caption, node.id === model.selectedChapterId || hoverId === node.id);
      });
    }

    function redraw() {
      if (running && !frame && !document.hidden) frame = requestAnimationFrame(tick);
    }

    function tick(time) {
      frame = 0;
      if (!running || document.hidden) return;
      const delta = lastTime ? (time - lastTime) / 1000 : 1 / 60;
      lastTime = time;
      const { width } = model.viewport;
      const target = width > 900 && archiveActive ? Math.min(.5, (440 + Math.min(32, width * .025)) / width) : 0;
      const vertical = width <= 900 && archiveActive && model.viewport.height > 560 ? model.viewport.height * .18 : 0;
      const ratio = vertical ? .41 : 1;
      sheetScale = reducedMotion || Math.abs(ratio - sheetScale) < .001
        ? ratio : ratio + (sheetScale - ratio) * Math.exp(-14 * delta);
      sheetLift = reducedMotion || Math.abs(vertical - sheetLift) < .3
        ? vertical : vertical + (sheetLift - vertical) * Math.exp(-14 * delta);
      panelFraction = reducedMotion || Math.abs(target - panelFraction) < .00045
        ? target : target + (panelFraction - target) * Math.exp(-14 * delta);
      stepMobileStarfield(model, delta, { reducedMotion });
      draw(time);
      if (!reducedMotion) redraw();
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

    function focusGalaxy(id, chapterId) {
      const galaxy = model.galaxies.find((item) => String(item.id) === String(id));
      if (!galaxy) return;
      hideTooltip();
      if (model.focusedGalaxyId !== id && !reducedMotion) focusStart = performance.now();
      focusMobileGalaxy(model, id);
      positionCamera();
      orbit?.state(galaxy);
      redraw();
      archiveActive = true;
      if (elements.back) elements.back.hidden = false;
      if (elements.actions) elements.actions.hidden = true;
      populateControls();
      populateChapterControls(id);
      const chapter = chapterId && model.nodes.find(node => node.galaxyId === id && node.chapterId === chapterId);
      if (chapter) selectChapter(chapter);
      else options.onFocusGalaxy?.({ galaxy });
      return true;
    }

    function selectChapter(node) {
      model.selectedChapterId = node.id;
      redraw();
      archiveActive = true;
      if (elements.actions) elements.actions.hidden = false;
      if (elements.actionLabel) elements.actionLabel.textContent = node.label;
      if (elements.detail) elements.detail.textContent = node.label;
      hideTooltip();
      populateChapterControls();
      const galaxy = selectedGalaxy();
      options.onSelectChapter?.({ galaxyId: galaxy?.id, routeId: galaxy?.id, chapterId: node.chapterId, galaxy, chapter: node.data });
    }

    function clearSelection({ returnToOverview = false, reason = "api" } = {}) {
      const galaxy = selectedGalaxy();
      model.selectedChapterId = null;
      redraw();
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
      focusStart = 0;
      returnMobileOverview(model);
      hideTooltip();
      positionCamera();
      orbit?.state(null);
      redraw();
      if (elements.back) elements.back.hidden = true;
      if (elements.actions) elements.actions.hidden = true;
      if (elements.chapterList) elements.chapterList.innerHTML = "";
      if (elements.detail) elements.detail.innerHTML = "";
      populateControls();
      return true;
    }

    function onPointerDown(event) {
      if (pointer || event.button !== 0) return;
      hideTooltip();
      const rect = canvas.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top;
      const node = hitNode(x, y);
      pointer = { id: event.pointerId, x, y, lastX: x, lastY: y, time: performance.now(), nodeId: node?.id || null, moved: false, vx: 0, vy: 0 };
      if (node) startMobileDrag(model, node.id);
      canvas.setPointerCapture?.(event.pointerId); root.classList.add("is-dragging");
    }

    function onPointerMove(event) {
      const rect = canvas.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top;
      if (!pointer) { showTooltip(hitNode(x, y), event); return; }
      if (pointer.id !== event.pointerId) return;
      redraw();
      const dx = x - pointer.lastX; const dy = y - pointer.lastY; const elapsed = Math.max(8, performance.now() - pointer.time);
      pointer.vx = dx / elapsed * 1000; pointer.vy = dy / elapsed * 1000; pointer.moved ||= Math.hypot(x - pointer.x, y - pointer.y) > 7;
      if (pointer.nodeId) {
        const node = nodeById(model, pointer.nodeId); const depth = clamp((node.z || 0) * 0.2 + 1, 0.76, 1.24);
        dragMobileNode(model, node.id, { x: node.x + dx / (1 - panelFraction) / model.camera.zoom / depth, y: node.y + dy / sheetScale / model.camera.zoom / depth });
      } else {
        model.camera.targetX -= dx / (1 - panelFraction) / model.camera.zoom; model.camera.targetY -= dy / sheetScale / model.camera.zoom;
      }
      pointer.lastX = x; pointer.lastY = y; pointer.time = performance.now();
    }

    function onPointerUp(event) {
      if (!pointer || pointer.id !== event.pointerId) return;
      if (event.type === "pointercancel") { pointer.moved = true; pointer.vx = pointer.vy = 0; }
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
      alignModel();
      if (!model.focusedGalaxyId) returnToGalaxies("reset");
      else redraw();
    };

    canvas.addEventListener("pointerdown", onPointerDown); canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp); canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("pointerleave", hideTooltip);
    canvas.addEventListener("keydown", onKeydown);
    elements.back?.addEventListener("click", backAction);
    elements.reset?.addEventListener("click", resetAction);
    elements.actionButtons?.forEach(button => button.addEventListener("click", onAction));
    function onAction(event) {
      const button = event.currentTarget;
      const chapter = nodeById(model, model.selectedChapterId)?.data;
      const galaxy = selectedGalaxy();
      if (!galaxy || !chapter) return;
      const callback = button.dataset.cosmosAction === "practice" ? options.onOpenPractice : button.dataset.cosmosAction === "material" ? options.onOpenMaterial : options.onOpenReview;
      callback?.({
        galaxyId: galaxy?.id,
        routeId: galaxy?.id,
        chapterId: chapter?.id,
        galaxy,
        chapter,
      });
    }
    document.addEventListener("visibilitychange", redraw);
    globalScope.addEventListener?.("resize", resize); resize(); populateControls();
    root.classList.add("is-ready", "is-mobile-starfield"); root.classList.remove("is-fallback"); root.setAttribute("aria-busy", "false");
    elements.fallback && (elements.fallback.hidden = true);

    return {
      resume() {
        resize();
        running = true;
        lastTime = 0;
        redraw();
      },
      pause() {
        running = false;
        cancelAnimationFrame(frame);
        frame = 0;
        orbit?.close();
        hideTooltip();
      },
      setAppearance,
      destroy() {
        if (archiveActive) options.onClearSelection?.({ reason: "destroy", galaxy: selectedGalaxy() });
        archiveActive = false;
        running = false;
        cancelAnimationFrame(frame);
        observer?.disconnect();
        stopMotionWatch();
        orbit?.destroy();
        document.removeEventListener("visibilitychange", redraw);
        elements.actionButtons?.forEach(button => button.removeEventListener("click", onAction));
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
        const camera = model.camera;
        model = createMobileStarfieldModel(nextGalaxies, model.viewport);
        orbit?.rebuild(model.nodes);
        Object.assign(model.camera, { x:camera.x, y:camera.y, zoom:camera.zoom });
        if (focusedGalaxyId && model.galaxies.some((galaxy) => String(galaxy.id) === String(focusedGalaxyId))) {
          focusMobileGalaxy(model, focusedGalaxyId);
          if (selectedChapterId && nodeById(model, selectedChapterId)?.galaxyId === focusedGalaxyId) model.selectedChapterId = selectedChapterId;
        } else if (focusedGalaxyId) {
          orbit?.state(null);
          if (elements.back) elements.back.hidden = true;
          if (elements.actions) elements.actions.hidden = true;
          archiveActive = false;
        }
        alignModel();
        redraw();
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
