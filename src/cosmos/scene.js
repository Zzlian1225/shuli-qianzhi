import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { createAstrolabe } from "./astrolabe.js";
import {
  createChapterVisual,
  createCoursePlanetVisual,
  createDynamicRelationLines,
  createGalaxyVisual,
  createNebulaField,
  createNodeHaloInstances,
  createStarDepthLayers,
  disposeObject3D,
  updateDynamicRelationLines,
  updateParticleTime,
} from "./visuals.js";

const physics = globalThis.ShuliLearningCosmos;
const OVERVIEW_CAMERA = Object.freeze({
  position: Object.freeze({ x: 0, y: 34, z: 540 }),
  target: Object.freeze({ x: 0, y: 0, z: 0 }),
  fov: 46,
  near: 0.1,
  far: 2600,
});

function isLocalQaEnvironment() {
  if (globalThis.__SHULI_LOCAL_QA__ === true) return true;
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
      && new URL(location.href).searchParams.get("qa-cosmos") === "1";
  } catch (_) {
    return false;
  }
}

function localQaParameter(name) {
  if (!isLocalQaEnvironment()) return null;
  try { return new URL(location.href).searchParams.get(name); } catch (_) { return null; }
}

function installQaHook(snapshot) {
  if (!isLocalQaEnvironment() || typeof Object.defineProperty !== "function") return () => {};
  try {
    Object.defineProperty(globalThis, "__learningCosmosQA", {
      configurable: true,
      enumerable: false,
      get: () => Object.freeze(snapshot()),
    });
    return () => {
      try { delete globalThis.__learningCosmosQA; } catch (_) { /* sealed globals are harmless */ }
    };
  } catch (_) {
    return () => {};
  }
}

function setHeaderHeightVariable() {
  const height = document.querySelector(".topbar")?.getBoundingClientRect().height;
  if (Number.isFinite(height) && height > 0) {
    document.documentElement.style.setProperty("--site-header-height", `${Math.round(height)}px`);
  }
}

function actionPayload(node, galaxies) {
  if (!node || node.kind !== "chapter") return null;
  const galaxy = galaxies.find((item) => item.id === node.galaxyId);
  const chapter = galaxy?.chapters?.find((item) => item.id === node.chapterId || item.id === node.sourceId) || node.data;
  if (!galaxy || !chapter) return null;
  return {
    galaxyId: galaxy.id,
    chapterId: chapter.id,
    galaxy,
    chapter,
  };
}

function createButton(label, handler, current = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button ghost small";
  button.textContent = label;
  if (current) button.setAttribute("aria-current", "true");
  button.addEventListener("click", handler);
  return button;
}

function createFallbackView(source, reason) {
  const root = source.root || source.canvas?.closest?.(".learning-cosmos");
  const elements = source.elements || {};
  let galaxies = Array.isArray(source.galaxies) ? source.galaxies : [];
  let selectedGalaxyId = null;
  let selectedChapterId = null;
  let destroyed = false;
  let archiveActive = false;

  root?.classList.remove("is-ready");
  root?.classList.add("is-fallback");
  root?.setAttribute("aria-busy", "false");
  if (elements.fallback) elements.fallback.hidden = false;
  if (elements.back) elements.back.hidden = true;
  if (elements.actions) elements.actions.hidden = true;

  function selectFallbackChapter(chapterId) {
    const selected = galaxies.find((galaxy) => galaxy.id === selectedGalaxyId);
    const chapter = selected?.chapters?.find((item) => item.id === chapterId);
    if (!selected || !chapter) return;
    selectedChapterId = chapter.id;
    archiveActive = true;
    const payload = { galaxyId: selected.id, chapterId: chapter.id, galaxy: selected, chapter };
    source.onSelectChapter?.(payload);
    elements.detail?.replaceChildren(document.createTextNode(`${selected.name} · ${chapter.label}`));
    if (elements.actions) elements.actions.hidden = false;
    if (elements.actionLabel) elements.actionLabel.textContent = `${selected.name} · ${chapter.label}`;
    elements.actionButtons?.forEach((button) => {
      button.onclick = () => source[`onOpen${button.dataset.cosmosAction[0].toUpperCase()}${button.dataset.cosmosAction.slice(1)}`]?.(payload);
    });
    renderAccessible();
  }

  function renderFallbackList() {
    if (!elements.fallbackList) return;
    const selected = galaxies.find((galaxy) => galaxy.id === selectedGalaxyId);
    const entries = selected
      ? [
          { label: "← 全部星系", action: returnToOverview, current: false },
          ...(selected.chapters || []).map((chapter) => ({
            label: chapter.label,
            action: () => selectFallbackChapter(chapter.id),
            current: selectedChapterId === chapter.id,
          })),
        ]
      : galaxies.map((galaxy) => ({
          label: `${galaxy.name} · ${galaxy.chapters?.length || 0} 章`,
          action: () => focusGalaxy(galaxy.id),
          current: false,
        }));
    elements.fallbackList.replaceChildren(...entries.map((entry) => {
      const item = document.createElement("li");
      item.append(createButton(entry.label, entry.action, entry.current));
      return item;
    }));
  }

  function renderAccessible() {
    if (!elements.galaxyList) return;
    elements.galaxyList.replaceChildren(...galaxies.map((galaxy) => {
      const item = document.createElement("li");
      item.append(createButton(galaxy.name, () => focusGalaxy(galaxy.id), selectedGalaxyId === galaxy.id));
      return item;
    }));
    const selected = galaxies.find((galaxy) => galaxy.id === selectedGalaxyId);
    elements.chapterList?.replaceChildren(...(selected?.chapters || []).map((chapter) => {
      const item = document.createElement("li");
      item.append(createButton(chapter.label, () => selectFallbackChapter(chapter.id), selectedChapterId === chapter.id));
      return item;
    }));
    renderFallbackList();
  }

  function focusGalaxy(id, chapterId) {
    const galaxy = galaxies.find((item) => item.id === id);
    if (!galaxy) return;
    selectedGalaxyId = id;
    selectedChapterId = null;
    archiveActive = true;
    if (elements.back) elements.back.hidden = false;
    renderAccessible();
    if (chapterId) selectFallbackChapter(chapterId);
    else source.onFocusGalaxy?.({ galaxy });
  }

  function clearSelection({ returnToOverview: shouldReturn = false, reason: clearReason = "api" } = {}) {
    const galaxy = galaxies.find((item) => item.id === selectedGalaxyId) || null;
    selectedChapterId = null;
    archiveActive = false;
    if (elements.actions) elements.actions.hidden = true;
    source.onClearSelection?.({ reason: clearReason, galaxy });
    renderAccessible();
    if (shouldReturn) returnToOverview(clearReason);
  }

  function returnToOverview(clearReason = "back") {
    const galaxy = galaxies.find((item) => item.id === selectedGalaxyId) || null;
    if (selectedGalaxyId) source.onClearSelection?.({ reason: clearReason, galaxy });
    archiveActive = false;
    selectedGalaxyId = null;
    selectedChapterId = null;
    if (elements.back) elements.back.hidden = true;
    if (elements.actions) elements.actions.hidden = true;
    renderAccessible();
  }

  renderAccessible();
  const uninstallQaHook = installQaHook(() => ({
    renderer: "fallback",
    state: selectedGalaxyId ? "chapters" : "overview",
    layer: selectedGalaxyId ? "chapters" : "galaxies",
    cameraDistance: null,
    visibleNodes: galaxies.length,
    selectedGalaxyId,
    selectedChapterId,
    hoveredNodeId: null,
    draggedNodeDelta: 0,
    linkedNodeDelta: 0,
    particleCount: 0,
    reducedMotion: !!source.reducedMotion,
    fallbackActive: true,
    catalogCardsVisible: false,
    fallbackReason: String(reason?.message || reason || "WebGL2 unavailable"),
  }));

  return {
    refresh(next = {}) {
      if (Array.isArray(next.galaxies)) galaxies = next.galaxies;
      renderAccessible();
    },
    update(next) { this.refresh(next); },
    reset: returnToOverview,
    resetView: returnToOverview,
    focusGalaxy,
    selectChapter: selectFallbackChapter,
    clearSelection,
    returnToOverview,
    returnToGalaxies: returnToOverview,
    pause() {},
    resume() {},
    setAppearance(next) {
      root?.setAttribute("data-appearance", next === "light" ? "light" : "dark");
    },
    snapshot: () => globalThis.__learningCosmosQA || {},
    destroy() {
      if (destroyed) return;
      if (archiveActive) source.onClearSelection?.({ reason: "destroy", galaxy: galaxies.find((item) => item.id === selectedGalaxyId) || null });
      archiveActive = false;
      destroyed = true;
      uninstallQaHook();
      elements.galaxyList?.replaceChildren();
      elements.chapterList?.replaceChildren();
      root?.classList.remove("is-fallback");
    },
  };
}

export function createView(options = {}) {
  if (!physics?.createPhysicsGraph || !physics?.stepPhysics) {
    throw new Error("ShuliLearningCosmos physics must load before the Three.js scene");
  }
  const canvas = options.canvas;
  if (!canvas) throw new Error("Learning Cosmos requires a canvas element");
  const root = options.root || canvas.closest(".learning-cosmos");
  const elements = options.elements || {};
  let reducedMotion = typeof options.reducedMotion === "boolean"
    ? options.reducedMotion
    : !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const compact = globalThis.matchMedia?.("(max-width: 760px)").matches || false;
  const visualMode = options.visualMode === "materials" ? "materials" : "learning";
  let appearance = options.appearance === "light" ? "light" : "dark";

  if (localQaParameter("qa-webgl") === "off") {
    return createFallbackView({ ...options, root, elements, reducedMotion }, "Forced WebGL fallback for local QA");
  }

  let context;
  let renderer;
  try {
    context = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      depth: true,
      powerPreference: "high-performance",
      premultipliedAlpha: false,
      preserveDrawingBuffer: isLocalQaEnvironment(),
    });
    if (!context) throw new Error("WebGL2 is unavailable");
    renderer = new THREE.WebGLRenderer({
      canvas,
      context,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
      premultipliedAlpha: false,
      preserveDrawingBuffer: isLocalQaEnvironment(),
    });
  } catch (error) {
    if (visualMode === "learning" && globalThis.ShuliMobileStarfield?.createView) {
      return globalThis.ShuliMobileStarfield.createView(options);
    }
    return createFallbackView({ ...options, root, elements, reducedMotion }, error);
  }

  const scene = new THREE.Scene();
  scene.background = null;
  scene.fog = new THREE.FogExp2(appearance === "light" ? 0xcbdeda : 0x020817, appearance === "light" ? 0.00028 : 0.00078);
  const hemisphereLight = new THREE.HemisphereLight(appearance === "light" ? 0xf5fbf8 : 0xa8d9ff, appearance === "light" ? 0x557674 : 0x05091c, appearance === "light" ? 1.55 : 1.25);
  const directionalLight = new THREE.DirectionalLight(appearance === "light" ? 0xfff8e7 : 0x9fc8ff, appearance === "light" ? 1.72 : 1.45);
  scene.add(hemisphereLight, directionalLight);

  const initialCamera = physics.createCameraState(OVERVIEW_CAMERA);
  const camera = new THREE.PerspectiveCamera(initialCamera.fov, 1, initialCamera.near, initialCamera.far);
  camera.position.set(initialCamera.position.x, initialCamera.position.y, initialCamera.position.z);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(initialCamera.target.x, initialCamera.target.y, initialCamera.target.z);
  controls.enableDamping = !reducedMotion;
  controls.dampingFactor = 0.055;
  controls.rotateSpeed = 0.42;
  controls.zoomSpeed = 0.72;
  controls.panSpeed = 0.62;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = true;
  controls.minDistance = 92;
  controls.maxDistance = 1050;
  controls.maxPolarAngle = Math.PI * 0.86;
  controls.minPolarAngle = Math.PI * 0.14;
  controls.update();

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = appearance === "light" ? 1 : 1.02;
  renderer.setClearColor(appearance === "light" ? 0xcbdeda : 0x020817, 0);

  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), compact ? 0.48 : 0.62, 0.52, 0.28);
  bloomPass.threshold = 0.22;
  bloomPass.strength = appearance === "light" ? 0.12 : compact ? 0.48 : 0.62;
  bloomPass.radius = 0.52;
  const outputPass = new OutputPass();
  const composer = new EffectComposer(renderer);
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);

  const backgroundRoot = new THREE.Group();
  const visualRoot = new THREE.Group();
  backgroundRoot.name = "cosmos-background";
  visualRoot.name = "cosmos-knowledge-graph";
  scene.add(backgroundRoot, visualRoot);

  const depthStars = createStarDepthLayers({ compact, appearance });
  const nebula = createNebulaField({ count: compact ? 2600 : 6000, appearance });
  nebula.rotation.set(-0.08, 0.12, -0.16);
  nebula.scale.set(1.08, 1.08, 1.08);
  backgroundRoot.add(depthStars, nebula);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(8, 8);
  const dragPlane = new THREE.Plane();
  const dragIntersection = new THREE.Vector3();
  const dummyMatrix = new THREE.Object3D();
  const clock = new THREE.Clock();
  const callbacks = {
    practice: options.onOpenPractice,
    material: options.onOpenMaterial,
    review: options.onOpenReview,
  };

  let galaxies = Array.isArray(options.galaxies) ? options.galaxies : [];
  const learning = visualMode === "learning";
  const instrument = learning ? createAstrolabe() : null;
  if (instrument) scene.add(instrument.root, instrument.chapterDial);
  let graph;
  let nodeVisuals = new Map();
  let hitTargets = [];
  let halos;
  let relationBundle;
  let selectedGalaxyId = null;
  let selectedChapterId = null;
  let hoveredNodeId = null;
  let keyboardNodeId = null;
  let sceneState = "overview";
  let focusBlend = 0;
  let panelBlend = 0;
  let cameraTween = null;
  let drag = null;
  let blankPointer = null;
  let archiveActive = false;
  let lastDraggedNodeId = null;
  let dragBaseline = new Map();
  let running = false;
  let wantsToRun = true;
  let destroyed = false;
  let frameId = 0;
  let elapsed = 0;
  let pixelRatio = 1;
  let resizeObserver;
  let particleCount = depthStars.userData.particleCount + nebula.userData.particleCount;

  const orbit = learning ? physics.mountOrbitUI({ root, canvas, elements, activate: activateNode }) : null;
  const stopMotionWatch = physics.monitorMotion(reducedMotion, value => {
    reducedMotion = value;
    controls.enableDamping = !value;
    if (value && cameraTween) cameraTween.duration = 1;
    redraw();
  });
  const view = { width: 0, height: 0, reserve: 0 };
  const labelPoint = new THREE.Vector3();
  const focusDistance = 342;
  const focusFov = 42;
  let overviewBeforeFocus = null;

  function selectedGalaxy() {
    return galaxies.find((galaxy) => galaxy.id === selectedGalaxyId) || null;
  }

  function graphNode(id) {
    return graph?.nodeById?.get(id) || null;
  }

  function chapterNode(chapterId) {
    return graph?.nodes?.find((node) => node.kind === "chapter"
      && node.galaxyId === selectedGalaxyId
      && (node.id === chapterId || node.chapterId === chapterId || node.sourceId === chapterId)) || null;
  }

  function captureDragBaseline(nodeId) {
    dragBaseline = new Map();
    const relatedIds = new Set([nodeId]);
    graph.edges.forEach((edge) => {
      if (edge.source === nodeId) relatedIds.add(edge.target);
      if (edge.target === nodeId) relatedIds.add(edge.source);
    });
    relatedIds.forEach((id) => {
      const node = graphNode(id);
      if (node) dragBaseline.set(id, { ...node.position });
    });
  }

  function renderAccessibleGalaxyList() {
    if (!elements.galaxyList) return;
    elements.galaxyList.replaceChildren(...galaxies.map((galaxy) => {
      const item = document.createElement("li");
      item.append(createButton(galaxy.name, () => focusGalaxy(galaxy.id), selectedGalaxyId === galaxy.id));
      return item;
    }));
  }

  function renderAccessibleChapters() {
    const galaxy = selectedGalaxy();
    elements.chapterList?.replaceChildren(...(galaxy?.chapters || []).map((chapter) => {
      const item = document.createElement("li");
      item.append(createButton(chapter.label, () => selectChapter(chapter.id), selectedChapterId === chapter.id));
      return item;
    }));
  }

  function renderAccessibleDetail(node = chapterNode(selectedChapterId)) {
    if (!elements.detail) return;
    const galaxy = selectedGalaxy();
    if (!galaxy) {
      const paragraph = document.createElement("p");
      paragraph.textContent = "选择一颗星进入对应学习路线。";
      elements.detail.replaceChildren(paragraph);
      return;
    }
    const heading = document.createElement("h3");
    heading.textContent = galaxy.name;
    if (!node) {
      const paragraph = document.createElement("p");
      paragraph.textContent = galaxy.chapters.length ? `${galaxy.chapters.length} 个章节，选择一颗章节星点继续。` : "暂无章节";
      elements.detail.replaceChildren(heading, paragraph);
      return;
    }
    const paragraph = document.createElement("p");
    paragraph.textContent = `${node.label} · 掌握度 ${Math.round(Number(node.data?.masteryPercent) || 0)}%`;
    const payload = actionPayload(node, galaxies);
    const buttons = Object.entries(callbacks).map(([kind, callback]) => {
      const label = { practice: "进入题库", material: "查看资料", review: "开始复盘" }[kind];
      return createButton(label, () => callback?.(payload));
    });
    elements.detail.replaceChildren(heading, paragraph, ...buttons);
  }

  function bindVisualBaseOpacity(visual) {
    visual.userData.baseOpacities = visual.userData.materials.map((material) => material.opacity);
    if (!visual.userData.label) return;
    visual.userData.labelBaseOpacity = visual.userData.label.material.opacity;
    visual.userData.labelBaseScale = visual.userData.label.scale.clone();
    visual.userData.labelBasePosition = visual.userData.label.position.clone();
  }

  function rebuildGraph(nextGalaxies, preserveSelection = true) {
    const previousGalaxy = preserveSelection ? selectedGalaxyId : null;
    const previousChapter = preserveSelection ? selectedChapterId : null;
    nodeVisuals.forEach((visual) => {
      visualRoot.remove(visual);
      disposeObject3D(visual);
    });
    nodeVisuals = new Map();
    hitTargets = [];
    if (halos) {
      visualRoot.remove(halos);
      disposeObject3D(halos);
    }
    if (relationBundle) {
      visualRoot.remove(relationBundle);
      disposeObject3D(relationBundle);
    }

    galaxies = Array.isArray(nextGalaxies) ? nextGalaxies : [];
    graph = physics.createPhysicsGraph(galaxies, learning ? { config: { homeStrength: 12, centerStrength: 0, repulsion: 1000 } } : {});
    orbit?.rebuild(graph.nodes);
    graph.nodes.forEach((node, index) => {
      const visual = node.kind === "galaxy"
        ? createGalaxyVisual(node, galaxies.findIndex((galaxy) => galaxy.id === node.galaxyId), { appearance, visualMode, htmlLabel: !!orbit })
        : visualMode === "materials"
          ? createCoursePlanetVisual(node, index, { appearance })
          : createChapterVisual(node, index, { appearance, htmlLabel: !!orbit });
      bindVisualBaseOpacity(visual);
      visual.position.set(node.position.x, node.position.y, node.position.z);
      nodeVisuals.set(node.id, visual);
      hitTargets.push(visual.userData.hitTarget);
      visualRoot.add(visual);
    });
    alignOrbits();
    halos = createNodeHaloInstances(graph.nodes.length, { appearance });
    relationBundle = createDynamicRelationLines(Math.max(1, graph.edges.length), { appearance });
    visualRoot.add(halos, relationBundle);

    selectedGalaxyId = galaxies.some((galaxy) => galaxy.id === previousGalaxy) ? previousGalaxy : null;
    const selected = selectedGalaxy();
    if (selectedGalaxyId !== previousGalaxy) orbit?.state(selected);
    selectedChapterId = selected?.chapters?.some((chapter) => chapter.id === previousChapter) ? previousChapter : null;
    if (!selectedGalaxyId) {
      sceneState = "overview";
      focusBlend = 0;
      elements.back && (elements.back.hidden = true);
      elements.actions && (elements.actions.hidden = true);
    }
    renderAccessibleGalaxyList();
    renderAccessibleChapters();
    renderAccessibleDetail();
    updateVisualTransforms(performance.now());
    redraw();
  }

  function currentCameraState() {
    return physics.createCameraState({
      position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      target: { x: controls.target.x, y: controls.target.y, z: controls.target.z },
      fov: camera.fov,
      near: camera.near,
      far: camera.far,
    });
  }

  function applyCameraState(state) {
    camera.position.set(state.position.x, state.position.y, state.position.z);
    controls.target.set(state.target.x, state.target.y, state.target.z);
    camera.fov = state.fov;
    camera.near = state.near;
    camera.far = state.far;
    camera.updateProjectionMatrix();
    controls.update();
  }

  function focusCameraState(node) {
    if (learning) return physics.createCameraState({
      position: { ...node.position, z: node.position.z + focusDistance },
      target: { ...node.position }, fov: focusFov, near: .1, far: 2600,
    });
    const direction = camera.position.clone().sub(controls.target);
    if (direction.lengthSq() < 1) direction.set(0, 0.12, 1);
    direction.normalize();
    const distance = compact ? 360 : 330;
    return physics.createCameraState({
      position: {
        x: node.position.x + direction.x * distance,
        y: node.position.y + direction.y * distance + (compact ? 18 : 26),
        z: node.position.z + direction.z * distance,
      },
      target: { ...node.position },
      fov: compact ? 49 : 42,
      near: 0.1,
      far: 2600,
    });
  }

  function beginCameraTween(to, duration, state, onComplete) {
    redraw();
    cameraTween = {
      from: currentCameraState(),
      fromBlend: focusBlend,
      fromPanel: panelBlend,
      to: physics.createCameraState(to),
      startedAt: performance.now(),
      duration: reducedMotion ? 1 : duration,
      state,
      onComplete,
    };
    controls.enabled = false;
  }

  function updateCameraTransition(now) {
    if (!cameraTween) return;
    const progress = Math.min(1, Math.max(0, (now - cameraTween.startedAt) / cameraTween.duration));
    applyCameraState(physics.cameraTransition(cameraTween.from, cameraTween.to, progress));
    const destination = cameraTween.state === "returning" ? 0 : 1;
    const eased = THREE.MathUtils.smoothstep(progress, 0, 1);
    focusBlend = THREE.MathUtils.lerp(cameraTween.fromBlend, destination, eased);
    panelBlend = THREE.MathUtils.lerp(cameraTween.fromPanel, sceneState === "focusing" || archiveActive ? 1 : 0, eased);
    if (progress < 1) return;
    const complete = cameraTween.onComplete;
    cameraTween = null;
    controls.enabled = !drag;
    complete?.();
  }

  function focusGalaxy(id, chapterId) {
    const node = graphNode(id);
    if (!node || node.kind !== "galaxy") return false;
    if (!selectedGalaxyId) overviewBeforeFocus = currentCameraState();
    if (archiveActive) {
      archiveActive = false;
      options.onClearSelection?.({ reason: "refocus", galaxy: selectedGalaxy() });
    }
    hideTooltip();
    selectedGalaxyId = node.galaxyId;
    keyboardNodeId = null;
    selectedChapterId = null;
    orbit?.state(selectedGalaxy());
    sceneState = "focusing";
    elements.back && (elements.back.hidden = false);
    elements.actions && (elements.actions.hidden = true);
    renderAccessibleGalaxyList();
    renderAccessibleChapters();
    renderAccessibleDetail();
    beginCameraTween(focusCameraState(node), learning ? 740 : 920, "focusing", () => {
      sceneState = "chapters";
      focusBlend = 1;
      archiveActive = true;
      if (chapterId && selectChapter(chapterId)) return;
      options.onFocusGalaxy?.({ galaxy: selectedGalaxy() });
    });
    return true;
  }

  function clearSelection({ returnToOverview: shouldReturn = false, reason = "api" } = {}) {
    const galaxy = selectedGalaxy();
    selectedChapterId = null;
    archiveActive = false;
    redraw();
    elements.actions && (elements.actions.hidden = true);
    renderAccessibleChapters();
    renderAccessibleDetail();
    options.onClearSelection?.({ reason, galaxy });
    if (shouldReturn) returnToOverview(reason);
    return true;
  }

  function returnToOverview(reason = "back") {
    if (!selectedGalaxyId && sceneState === "overview") return;
    const galaxy = selectedGalaxy();
    archiveActive = false;
    options.onClearSelection?.({ reason, galaxy });
    sceneState = "returning";
    hideTooltip();
    orbit?.state(null);
    keyboardNodeId = null;
    selectedChapterId = null;
    elements.actions && (elements.actions.hidden = true);
    beginCameraTween(overviewBeforeFocus || OVERVIEW_CAMERA, learning ? 470 : 780, "returning", () => {
      sceneState = "overview";
      focusBlend = 0;
      selectedGalaxyId = null;
      selectedChapterId = null;
      elements.back && (elements.back.hidden = true);
      renderAccessibleGalaxyList();
      renderAccessibleChapters();
      renderAccessibleDetail();
    });
  }

  function resetView() {
    alignOrbits();
    if (selectedGalaxyId) {
      const node = graphNode(selectedGalaxyId);
      if (node) beginCameraTween(focusCameraState(node), 620, "focusing", () => {
        sceneState = "chapters";
        focusBlend = 1;
      });
    } else {
      beginCameraTween(OVERVIEW_CAMERA, 620, "returning", () => {
        sceneState = "overview";
        focusBlend = 0;
      });
    }
  }

  function selectChapter(id) {
    const node = chapterNode(id);
    if (!node) return false;
    if (sceneState === "focusing") {
      // Selecting a chapter from the keyboard list supersedes pending course navigation.
      applyCameraState(cameraTween.to);
      cameraTween = null;
      controls.enabled = true;
      focusBlend = 1;
      sceneState = "chapters";
    }
    hideTooltip();
    selectedChapterId = node.chapterId;
    archiveActive = true;
    redraw();
    elements.actions && (elements.actions.hidden = false);
    if (elements.actionLabel) elements.actionLabel.textContent = `${selectedGalaxy()?.name || "学习路线"} · ${node.label}`;
    renderAccessibleChapters();
    renderAccessibleDetail(node);
    options.onSelectChapter?.(actionPayload(node, galaxies));
    return true;
  }

  function setAppearance(next) {
    const normalized = next === "light" ? "light" : "dark";
    const changed = normalized !== appearance || root?.dataset.appearance !== normalized;
    appearance = normalized;
    root?.setAttribute("data-appearance", appearance);
    scene.fog.color.set(appearance === "light" ? 0xcbdeda : 0x020817);
    scene.fog.density = appearance === "light" ? 0.00028 : 0.00078;
    renderer.toneMappingExposure = appearance === "light" ? 1 : 1.02;
    renderer.setClearColor(appearance === "light" ? 0xcbdeda : 0x020817, 0);
    bloomPass.strength = appearance === "light" ? 0.12 : learning ? .39 : compact ? 0.48 : 0.62;
    hemisphereLight.color.set(appearance === "light" ? 0xf5fbf8 : 0xa8d9ff);
    hemisphereLight.groundColor.set(appearance === "light" ? 0x557674 : 0x05091c);
    hemisphereLight.intensity = appearance === "light" ? 1.55 : 1.25;
    directionalLight.color.set(appearance === "light" ? 0xfff8e7 : 0x9fc8ff);
    directionalLight.intensity = appearance === "light" ? 1.72 : 1.45;
    backgroundRoot.traverse((child) => {
      const materials = child.userData?.particleMaterials || [];
      materials.forEach((material) => {
        if (material.uniforms?.uOpacity) {
          material.uniforms.uOpacity.value = (material.userData.baseOpacity || 1) * (appearance === "light" ? 0.82 : 1);
        }
        if (material.uniforms?.uDayMode) material.uniforms.uDayMode.value = appearance === "light" ? 1 : 0;
        material.blending = appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending;
        material.needsUpdate = true;
      });
    });
    if (graph && changed) rebuildGraph(galaxies, true);
    redraw();
  }

  function visibleFactor(node) {
    if (node.kind === "galaxy") {
      if (!selectedGalaxyId) return { opacity: 1, scale: 1, visible: true };
      if (node.galaxyId === selectedGalaxyId) return { opacity: 1, scale: 1 + focusBlend * 0.14, visible: true };
      const opacity = learning ? 1 - THREE.MathUtils.smoothstep(focusBlend, .05, .78) : Math.max(0.08, 1 - focusBlend * 0.88);
      return { opacity, scale: 1 - focusBlend * 0.22, visible: opacity > .01 };
    }
    if (!selectedGalaxyId || node.galaxyId !== selectedGalaxyId) return { opacity: 0, scale: 0.01, visible: false };
    const expansion = THREE.MathUtils.smoothstep(focusBlend, .16 + (node.orbitDelay || 0), .98);
    const selected = node.chapterId === selectedChapterId;
    return {
      opacity: expansion,
      scale: (0.22 + expansion * 0.78) * (selected ? 1.26 : 1),
      visible: expansion > 0.01,
    };
  }

  function updateVisualTransforms(now, dt = 0) {
    if (!graph) return;
    graph.nodes.forEach((node, index) => {
      const visual = nodeVisuals.get(node.id);
      if (!visual) return;
      const factor = visibleFactor(node);
      const baseScale = node.kind === "galaxy" ? node.radius / 18 : node.radius / 7;
      const highlighted = node.id === hoveredNodeId || node.id === keyboardNodeId || (node.kind === "chapter" && node.chapterId === selectedChapterId);
      const pulse = highlighted && !reducedMotion
        ? 1 + Math.sin(now * 0.006) * 0.045
        : 1;
      visual.visible = factor.visible || factor.opacity > 0.01;
      visual.position.set(node.position.x, node.position.y, node.position.z);
      if (orbit && node.kind === "chapter" && factor.visible && factor.opacity < 1) {
        const home = graphNode(node.galaxyId).position;
        const travel = 1 - factor.opacity;
        const dx = (node.position.x - home.x) * factor.opacity;
        const dy = (node.position.y - home.y) * factor.opacity;
        const a = .68 * travel;
        visual.position.set(home.x + dx*Math.cos(a) - dy*Math.sin(a),
          home.y + dx*Math.sin(a) + dy*Math.cos(a), node.position.z + travel*8);
      }
      const groupScale = baseScale * factor.scale * pulse * (node.visualScale || 1);
      visual.scale.setScalar(groupScale);
      visual.userData.materials.forEach((material, materialIndex) => {
        material.opacity = visual.userData.baseOpacities[materialIndex] * factor.opacity;
      });
      if (visual.userData.label) {
        const labelCompensation = physics.labelScreenCompensation(camera.position.distanceTo(controls.target), groupScale);
        visual.userData.label.scale.copy(visual.userData.labelBaseScale).multiplyScalar(labelCompensation);
        visual.userData.label.position.copy(visual.userData.labelBasePosition).multiplyScalar(labelCompensation);
        const focusedGalaxyLabel = node.kind === "galaxy" && node.galaxyId === selectedGalaxyId && sceneState !== "overview";
        visual.userData.label.material.opacity = visual.userData.labelBaseOpacity * factor.opacity * (focusedGalaxyLabel ? 0.52 : 1);
      }
      visual.userData.hitTarget.visible = factor.opacity > 0.16;
      if (orbit) {
        labelPoint.copy(visual.position).project(camera);
        const x = (.5 + labelPoint.x / 2) * view.width;
        const y = (.5 - labelPoint.y / 2) * view.height;
        const isGalaxy = node.kind === "galaxy";
        const show = (isGalaxy ? focusBlend < .52 || (node.id === selectedGalaxyId && view.width - view.reserve > 540) : factor.opacity > .5)
          && labelPoint.z < 1 && x >= 0 && x <= view.width && y >= 0 && y < view.height;
        const distance = Math.max(1, camera.position.distanceTo(visual.position));
        const pixelsPerUnit = view.height / (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov * .5)));
        const offset = isGalaxy ? Math.min(view.height*.23, 17.8 * groupScale * pixelsPerUnit + 7) : 22;
        orbit.place(node, x, y + offset, show, highlighted);
      }
      if (!reducedMotion && factor.visible) {
        const { core, ring, orbit: track } = visual.userData;
        if (core) core.rotation.y += dt * (.15 + (index % 4) * .018);
        if (ring && !learning) ring.rotation.z += dt * .072;
        if (track) track.rotation.z -= dt * (node.kind === "galaxy" ? .58 : .22);
      }

      const haloScale = factor.visible && (!learning || highlighted) ? node.radius * (node.kind === "galaxy" ? 1.19 : 1.55) * factor.scale * factor.opacity * (node.visualScale || 1) : 0.001;
      dummyMatrix.position.copy(visual.position);
      dummyMatrix.quaternion.copy(camera.quaternion);
      dummyMatrix.scale.setScalar(haloScale);
      dummyMatrix.updateMatrix();
      halos.setMatrixAt(index, dummyMatrix.matrix);
      halos.setColorAt(index, new THREE.Color(appearance === "light"
        ? node.kind === "galaxy" ? "#205f69" : "#3d7769"
        : node.kind === "galaxy" ? "#62b7ff" : "#76efd2"));
    });
    halos.instanceMatrix.needsUpdate = true;
    if (halos.instanceColor) halos.instanceColor.needsUpdate = true;
    halos.material.opacity = learning ? .22 : appearance === "light" ? .24 + focusBlend * .12 : .08 + focusBlend * .08;

    const semanticEdges = selectedGalaxyId
      ? graph.edges.filter((edge) => graphNode(edge.target)?.galaxyId === selectedGalaxyId)
      : [];
    updateDynamicRelationLines(relationBundle, semanticEdges, graph.nodeById, reducedMotion ? 0 : elapsed,
      learning ? THREE.MathUtils.smoothstep(focusBlend,.7,1) : focusBlend);
  }

  function updateBackground() {
    const animationTime = reducedMotion ? 0 : elapsed;
    instrument?.update(animationTime, focusBlend, pixelRatio, appearance === "light", nodeVisuals.get(selectedGalaxyId), camera);
    if (instrument) nebula.material.uniforms.uOpacity.value = .28 + focusBlend * .12;
    updateParticleTime(depthStars, animationTime, pixelRatio);
    updateParticleTime(nebula, animationTime, pixelRatio);
    if (!reducedMotion) {
      depthStars.rotation.y = elapsed * 0.0025;
      depthStars.rotation.x = Math.sin(elapsed * 0.04) * 0.008;
      nebula.rotation.z = -0.16 + Math.sin(elapsed * 0.026) * 0.025;
      nebula.rotation.y = 0.12 + Math.cos(elapsed * 0.021) * 0.018;
    }
    backgroundRoot.position.x = controls.target.x * 0.035;
    backgroundRoot.position.y = controls.target.y * 0.025;
  }

  // Use the default view's frustum to anchor each system in world space.
  // The orbit is sized in screen pixels only on resize/reset, leaving normal
  // orbit controls, depth and elastic dragging untouched during interaction.
  function alignOrbits() {
    if (!learning || !graph || !view.width || !view.height) return;
    const { width, height, reserve } = view;
    const overview = physics.orbitLayout(width, height, galaxies.length);
    const focal = height * .5 / Math.tan(THREE.MathUtils.degToRad(OVERVIEW_CAMERA.fov * .5));
    const angle = Math.atan2(OVERVIEW_CAMERA.position.y, OVERVIEW_CAMERA.position.z);
    instrument.fit({ width, height, overview, unit: Math.hypot(540,34)/focal, angle });
    const chapterUnit = 2 * Math.tan(THREE.MathUtils.degToRad(focusFov * .5)) * focusDistance / height;
    const anchor = (node, position) => {
      node.home = { ...position };
      node.position = position;
      node.velocity = { x: 0, y: 0, z: 0 };
    };
    galaxies.forEach((galaxy, i) => {
      const node = graphNode(galaxy.id);
      if (!node) return;
      const point = overview.points[i];
      const depth = ((galaxy.position?.depth ?? .5) - .5) * 118;
      const unit = (Math.hypot(540, 34) - depth) / focal;
      const rise = (height / 2 - point.y) * unit;
      anchor(node, {
        x: (point.x - width / 2) * unit,
        y: rise * Math.cos(angle) + depth * Math.sin(angle),
        z: depth * Math.cos(angle) - rise * Math.sin(angle),
      });
      const apparentRadius = THREE.MathUtils.clamp(Math.min(width*.031, height*.046), 18, 43);
      node.visualScale = unit * apparentRadius / 14.5 * 18 / node.radius;
      const light = nodeVisuals.get(node.id)?.userData.core?.material.uniforms?.uSun?.value;
      light?.set((width / 2 - point.x) / width * 4.5, (point.y - overview.center.y) / height * 3.1, .45).normalize();
      const links = graph.edges.filter(edge => edge.source === galaxy.id);
      const layout = physics.orbitLayout(width - reserve, height, links.length, true);
      links.forEach((edge, order) => {
        const chapter = graphNode(edge.target);
        const pt = layout.points[order];
        const dx = (pt.x - layout.center.x) * chapterUnit;
        const dy = (layout.center.y - pt.y) * chapterUnit;
        const dz = Math.sin(order * 1.6) * 7;
        anchor(chapter, { x: node.position.x + dx, y: node.position.y + dy, z: node.position.z + dz });
        chapter.orbitDelay = order / links.length * .24;
        chapter.visualScale = Math.min(1.45, Math.max(.5, chapterUnit * 1.7));
        edge.restLength = Math.hypot(dx, dy, dz);
      });
    });
  }

  function resize() {
    if (destroyed) return;
    setHeaderHeightVariable();
    redraw();
    const rect = root?.getBoundingClientRect?.() || canvas.getBoundingClientRect();
    const headerHeight = document.querySelector(".topbar")?.getBoundingClientRect().height || 0;
    const width = Math.max(1, Math.round(rect.width || globalThis.innerWidth || 1));
    const height = Math.max(1, Math.round(rect.height || (globalThis.innerHeight || 1) - headerHeight));
    pixelRatio = Math.min(compact ? 1.25 : 1.75, globalThis.devicePixelRatio || 1);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    composer.setPixelRatio?.(pixelRatio);
    composer.setSize(width, height);
    camera.aspect = width / height;
    if (learning && (width !== view.width || height !== view.height)) {
      view.width = width;
      view.height = height;
      view.reserve = width > 900 ? Math.min(width * .5, 440 + Math.min(32, width * .025)) : 0;
      camera.clearViewOffset();
      alignOrbits();
      if (selectedGalaxyId && sceneState !== "returning") {
        const node = graphNode(selectedGalaxyId);
        if (node && cameraTween) cameraTween.to = focusCameraState(node);
        else if (node) applyCameraState(focusCameraState(node));
      }
    }
    camera.updateProjectionMatrix();
  }

  function pointerFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    return rect;
  }

  function intersectNode(event) {
    pointerFromEvent(event);
    scene.updateMatrixWorld(true);
    raycaster.setFromCamera(pointer, camera);
    const hit = physics.chooseRaycastHit(raycaster.intersectObjects(hitTargets, false), sceneState);
    return hit ? graphNode(hit.object.userData.nodeId) : null;
  }

  function hideTooltip() {
    if (hoveredNodeId) redraw();
    hoveredNodeId = null;
    if (elements.tooltip) elements.tooltip.hidden = true;
  }

  function showTooltip(node, event) {
    if (!node || !elements.tooltip || cameraTween || event.pointerType === "touch") return hideTooltip();
    if (hoveredNodeId !== node.id) redraw();
    hoveredNodeId = node.id;
    const kind = elements.tooltip.querySelector("[data-cosmos-tooltip-kind]");
    const title = elements.tooltip.querySelector("[data-cosmos-tooltip-title]");
    const meta = elements.tooltip.querySelector("[data-cosmos-tooltip-meta]");
    if (kind) kind.textContent = node.kind === "galaxy" ? "学科星系" : visualMode === "materials" ? "课程行星" : "章节星点";
    if (title) title.textContent = node.label;
    if (meta) {
      meta.textContent = node.kind === "galaxy"
        ? `${node.data?.chapters?.length || 0} ${visualMode === "materials" ? "门课程" : "个章节"} · 点击聚焦`
        : visualMode === "materials"
          ? `${node.data?.materialCount || 0} 份资料 · 点击同步工作区`
          : `掌握度 ${Math.round(Number(node.data?.masteryPercent) || 0)}% · 点击查看入口`;
    }
    const record = node.data || {};
    const setStat = (selector, value) => {
      const output = elements.tooltip.querySelector(selector);
      if (output) output.textContent = String(value);
    };
    setStat("[data-cosmos-tooltip-notes]", record.noteCount || 0);
    setStat("[data-cosmos-tooltip-materials]", record.materialCount || 0);
    setStat("[data-cosmos-tooltip-journals]", record.journalCount || 0);
    setStat("[data-cosmos-tooltip-mastery]", `${Math.round(Number(record.masteryPercent) || 0)}%`);
    elements.tooltip.hidden = false;
    const w = elements.tooltip.offsetWidth + 18;
    const h = elements.tooltip.offsetHeight + 18;
    const x = event.clientX + w > innerWidth ? event.clientX - w : event.clientX + 14;
    const y = event.clientY + h > innerHeight ? event.clientY - h : event.clientY + 14;
    elements.tooltip.style.left = `${Math.max(10, x)}px`;
    elements.tooltip.style.top = `${Math.max(10, y)}px`;
  }

  function activateNode(node) {
    if (!node) return;
    if (node.kind === "galaxy") focusGalaxy(node.galaxyId);
    else selectChapter(node.chapterId);
  }

  function onPointerDown(event) {
    if (cameraTween) return;
    if (event.button !== undefined && event.button !== 0) return;
    const node = intersectNode(event);
    if (!node) {
      blankPointer = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
      return;
    }
    blankPointer = null;
    event.preventDefault();
    event.stopPropagation();
    const planeNormal = new THREE.Vector3();
    camera.getWorldDirection(planeNormal);
    dragPlane.setFromNormalAndCoplanarPoint(planeNormal, new THREE.Vector3(node.position.x, node.position.y, node.position.z));
    physics.startNodeDrag(graph, node.id);
    captureDragBaseline(node.id);
    drag = {
      pointerId: event.pointerId,
      nodeId: node.id,
      startedAt: performance.now(),
      startClient: { x: event.clientX, y: event.clientY },
      moved: 0,
      lastWorld: new THREE.Vector3(node.position.x, node.position.y, node.position.z),
      lastAt: performance.now(),
      releaseVelocity: new THREE.Vector3(),
    };
    lastDraggedNodeId = node.id;
    controls.enabled = false;
    root?.classList.add("is-dragging");
    canvas.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event) {
    if (blankPointer?.pointerId === event.pointerId) {
      blankPointer.moved = Math.max(blankPointer.moved, Math.hypot(event.clientX - blankPointer.x, event.clientY - blankPointer.y));
    }
    if (!drag || drag.pointerId !== event.pointerId) {
      const node = intersectNode(event);
      if (node) showTooltip(node, event);
      else hideTooltip();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    pointerFromEvent(event);
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.ray.intersectPlane(dragPlane, dragIntersection)) return;
    const now = performance.now();
    const deltaTime = Math.max(1 / 120, (now - drag.lastAt) / 1000);
    drag.releaseVelocity.copy(dragIntersection).sub(drag.lastWorld).divideScalar(deltaTime);
    drag.lastWorld.copy(dragIntersection);
    drag.lastAt = now;
    drag.moved = Math.max(drag.moved, Math.hypot(event.clientX - drag.startClient.x, event.clientY - drag.startClient.y));
    physics.dragNodeTo(graph, drag.nodeId, dragIntersection);
    redraw();
  }

  function finishDrag(event, activate) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const completed = drag;
    const node = graphNode(completed.nodeId);
    physics.releaseNode(graph, completed.nodeId, completed.releaseVelocity);
    try { canvas.releasePointerCapture?.(event.pointerId); } catch (_) { /* pointer capture may already be gone */ }
    drag = null;
    root?.classList.remove("is-dragging");
    controls.enabled = !cameraTween;
    if (activate && completed.moved <= 5 && performance.now() - completed.startedAt < 650) activateNode(node);
  }

  function onPointerUp(event) {
    if (!drag && blankPointer?.pointerId === event.pointerId) {
      const completed = blankPointer;
      blankPointer = null;
      if (completed.moved <= 5 && archiveActive) clearSelection({ reason: "blank" });
      return;
    }
    finishDrag(event, true);
  }
  function onPointerCancel(event) { if (blankPointer?.pointerId === event.pointerId) blankPointer = null; finishDrag(event, false); }
  function onDoubleClick(event) {
    if (cameraTween) return;
    const node = intersectNode(event);
    if (!node) return;
    event.preventDefault();
    activateNode(node);
  }

  function keyboardNodes() {
    return graph.nodes.filter((node) => visibleFactor(node).opacity > 0.2 && (!learning || !selectedGalaxyId || node.kind === "chapter"));
  }

  function onCanvasKeyDown(event) {
    const nodes = keyboardNodes();
    if (!nodes.length) return;
    const index = nodes.findIndex((node) => node.id === keyboardNodeId);
    if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const direction = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1;
      keyboardNodeId = nodes[((index < 0 && direction < 0 ? 0 : index) + direction + nodes.length) % nodes.length].id;
      redraw();
      const node = graphNode(keyboardNodeId);
      elements.detail && (elements.detail.textContent = `${node.kind === "galaxy" ? "学科" : "章节"}：${node.label}`);
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      activateNode(graphNode(keyboardNodeId || nodes[0].id));
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (archiveActive) clearSelection({ reason: "escape" });
      else returnToOverview("back");
    }
  }

  function projectedNodes() {
    const rect = canvas.getBoundingClientRect();
    const projected = new THREE.Vector3();
    return graph.nodes.flatMap((node) => {
      const factor = visibleFactor(node);
      if (factor.opacity <= 0.2) return [];
      projected.set(node.position.x, node.position.y, node.position.z).project(camera);
      return [{
        id: node.id,
        kind: node.kind,
        galaxyId: node.galaxyId,
        chapterId: node.chapterId,
        x: rect.left + (projected.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-projected.y * 0.5 + 0.5) * rect.height,
      }];
    });
  }

  function movementFromBaseline() {
    if (!lastDraggedNodeId || !dragBaseline.size) return { draggedNodeDelta: 0, linkedNodeDelta: 0 };
    const moved = (id) => {
      const before = dragBaseline.get(id);
      const node = graphNode(id);
      return before && node ? Math.hypot(node.position.x - before.x, node.position.y - before.y, node.position.z - before.z) : 0;
    };
    const draggedNodeDelta = moved(lastDraggedNodeId);
    const linkedNodeDelta = Math.max(0, ...[...dragBaseline.keys()].filter((id) => id !== lastDraggedNodeId).map(moved));
    return { draggedNodeDelta, linkedNodeDelta };
  }

  function snapshot() {
    const movement = movementFromBaseline();
    const visibleNodes = graph.nodes.filter((node) => visibleFactor(node).opacity > 0.2).length;
    return {
      renderer: "webgl2",
      state: sceneState,
      layer: sceneState === "chapters" ? "chapters" : "galaxies",
      cameraDistance: camera.position.distanceTo(controls.target),
      visibleNodes,
      selectedGalaxyId,
      selectedChapterId,
      hoveredNodeId,
      ...movement,
      reducedMotion,
      fallbackActive: false,
      appearance,
      visualMode,
      catalogCardsVisible: false,
      particleCount: particleCount + visibleNodes,
      canvasSize: { width: canvas.width, height: canvas.height },
      projectedNodes: projectedNodes(),
    };
  }

  function redraw() {
    if (running && !destroyed && !frameId) frameId = requestAnimationFrame(frame);
  }

  function frame(now) {
    frameId = 0;
    if (!running || destroyed) return;
    const dt = Math.min(clock.getDelta(), 1 / 30);
    elapsed += dt;
    physics.stepPhysics(graph, dt, { reducedMotion });
    updateCameraTransition(now);
    controls.update(dt);
    if (learning && view.width && view.height) {
      if (!cameraTween) {
        const target = archiveActive ? 1 : 0;
        panelBlend = reducedMotion || Math.abs(panelBlend - target) < .002
          ? target : THREE.MathUtils.damp(panelBlend, target, 14, dt);
      }
      const offset = view.reserve * panelBlend * .5;
      const lift = view.width <= 900 ? view.height * .196 * panelBlend : 0;
      const zoom = view.width <= 900 ? 1 - .49 * panelBlend : 1;
      if (camera.zoom !== zoom || (camera.view?.offsetX || 0) !== offset || (camera.view?.offsetY || 0) !== lift) {
        camera.zoom = zoom;
        camera.setViewOffset(view.width, view.height, offset, lift, view.width, view.height);
      }
      camera.updateMatrixWorld(true);
    }
    updateVisualTransforms(now, dt);
    updateBackground();
    camera.layers.set(0);
    if (appearance === "light") renderer.render(scene, camera);
    else composer.render(dt);
    if (!orbit) {
      renderer.autoClear = false;
      renderer.clearDepth();
      camera.layers.set(1);
      renderer.render(scene, camera);
      camera.layers.set(0);
      renderer.autoClear = true;
    }
    if (!reducedMotion || cameraTween) redraw();
  }

  function pause() {
    wantsToRun = false;
    orbit?.close();
    hideTooltip();
    if (!running) return;
    running = false;
    cancelAnimationFrame(frameId); frameId = 0;
    clock.stop();
  }

  function resume() {
    wantsToRun = true;
    if (running || destroyed || document.hidden) return;
    resize();
    running = true;
    clock.start();
    frameId = requestAnimationFrame(frame);
  }

  function onVisibilityChange() {
    if (document.hidden) {
      if (running) {
        running = false;
        cancelAnimationFrame(frameId); frameId = 0;
        clock.stop();
      }
    } else if (wantsToRun) {
      resume();
    }
  }

  function onActionClick(event) {
    const button = event.currentTarget;
    const node = chapterNode(selectedChapterId);
    const payload = actionPayload(node, galaxies);
    if (!payload) return;
    callbacks[button.dataset.cosmosAction]?.(payload);
  }

  controls.addEventListener("change", redraw);
  canvas.addEventListener("pointerdown", onPointerDown, true);
  canvas.addEventListener("pointermove", onPointerMove, true);
  canvas.addEventListener("pointerup", onPointerUp, true);
  canvas.addEventListener("pointercancel", onPointerCancel, true);
  canvas.addEventListener("pointerleave", hideTooltip);
  canvas.addEventListener("dblclick", onDoubleClick);
  canvas.addEventListener("keydown", onCanvasKeyDown);
  elements.back?.addEventListener("click", returnToOverview);
  elements.reset?.addEventListener("click", resetView);
  elements.actionButtons?.forEach((button) => button.addEventListener("click", onActionClick));
  document.addEventListener("visibilitychange", onVisibilityChange);
  globalThis.addEventListener("resize", resize, { passive: true });
  if (typeof ResizeObserver === "function" && root) {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(root);
  }

  setAppearance(appearance);
  rebuildGraph(galaxies, false);
  resize();
  root?.classList.add("is-ready");
  root?.classList.remove("is-fallback");
  root?.setAttribute("aria-busy", "false");
  if (elements.fallback) elements.fallback.hidden = true;

  const uninstallQaHook = installQaHook(snapshot);
  if (localQaParameter("qa-focus") === "first" && galaxies[0]) {
    globalThis.setTimeout(() => focusGalaxy(galaxies[0].id), reducedMotion ? 0 : 80);
  }
  resume();

  return {
    refresh(next = {}) {
      const routes = Array.isArray(next) ? next : next.galaxies || galaxies;
      // Progress and library updates should not snap the camera or rebuild
      // every GPU texture while the learner is interacting with a course.
      if (orbit && routes.length === galaxies.length && routes.every((g, index) => {
        const prev = galaxies[index];
        return prev.id === g.id && prev.chapters?.length === g.chapters?.length &&
          (g.chapters || []).every((c, i) => c.id === prev.chapters[i].id);
      })) {
        galaxies = routes;
        const byId = new Map(routes.map(galaxy => [galaxy.id, galaxy]));
        graph.nodes.forEach(node => {
          const route = byId.get(node.galaxyId);
          const data = node.kind === "galaxy" ? route : route.chapters.find(chapter => chapter.id === node.chapterId);
          if (data) {
            node.data = data;
            node.label = data.label || data.name || data.title || node.label;
          }
        });
        orbit.rebuild(graph.nodes);
        renderAccessibleGalaxyList();
        renderAccessibleChapters();
        renderAccessibleDetail();
        redraw();
      } else {
        rebuildGraph(routes, true);
      }
    },
    update(next) { this.refresh(next); },
    reset: resetView,
    resetView,
    focusGalaxy,
    selectChapter,
    clearSelection,
    setAppearance,
    returnToOverview,
    returnToGalaxies: returnToOverview,
    pause,
    resume,
    snapshot,
    destroy() {
      if (destroyed) return;
      if (archiveActive) options.onClearSelection?.({ reason: "destroy", galaxy: selectedGalaxy() });
      archiveActive = false;
      destroyed = true;
      pause();
      orbit?.destroy();
      stopMotionWatch();
      uninstallQaHook();
      resizeObserver?.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown, true);
      canvas.removeEventListener("pointermove", onPointerMove, true);
      canvas.removeEventListener("pointerup", onPointerUp, true);
      canvas.removeEventListener("pointercancel", onPointerCancel, true);
      canvas.removeEventListener("pointerleave", hideTooltip);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("keydown", onCanvasKeyDown);
      elements.back?.removeEventListener("click", returnToOverview);
      elements.reset?.removeEventListener("click", resetView);
      elements.actionButtons?.forEach((button) => button.removeEventListener("click", onActionClick));
      document.removeEventListener("visibilitychange", onVisibilityChange);
      globalThis.removeEventListener("resize", resize);
      controls.removeEventListener("change", redraw);
      controls.dispose();
      composer.dispose?.();
      disposeObject3D(scene);
      renderer.dispose();
      renderer.forceContextLoss?.();
      elements.galaxyList?.replaceChildren();
      elements.chapterList?.replaceChildren();
      elements.detail?.replaceChildren();
      if (elements.actions) elements.actions.hidden = true;
      if (elements.tooltip) elements.tooltip.hidden = true;
      root?.classList.remove("is-ready", "is-dragging");
    },
  };
}

const api = Object.freeze({ createView });
globalThis.ShuliLearningCosmos3D = api;
globalThis.dispatchEvent?.(new CustomEvent("shuli:learning-cosmos-3d-ready"));

export default api;
