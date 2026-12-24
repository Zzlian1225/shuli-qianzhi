import * as THREE from "three";

const AURORA_BLUE = new THREE.Color("#56a8ff");
const AURORA_CYAN = new THREE.Color("#6fe8ff");
const AURORA_MINT = new THREE.Color("#72f0ce");
const SPECTRAL_ORANGE = new THREE.Color("#ff9a58");
const STAR_WHITE = new THREE.Color("#eaf7ff");
const DAY_TEAL = new THREE.Color("#073f4a");
const DAY_JADE = new THREE.Color("#24584d");
const DAY_GOLD = new THREE.Color("#81501f");

function hashString(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function randomFactory(seed) {
  let state = hashString(seed) || 1;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(random) {
  const left = Math.max(1e-6, random());
  const right = Math.max(1e-6, random());
  return Math.sqrt(-2 * Math.log(left)) * Math.cos(Math.PI * 2 * right);
}

function createParticleMaterial({ opacity = 1, drift = 1, depthTest = true, appearance = "dark" } = {}) {
  const light = appearance === "light";
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uOpacity: { value: opacity },
      uDrift: { value: drift },
      uDayMode: { value: light ? 1 : 0 },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aPhase;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uDrift;
      varying vec3 vColor;
      varying float vPulse;

      void main() {
        vec3 animated = position;
        float slowTime = uTime * 0.18;
        float wave = sin(slowTime + aPhase) * uDrift;
        animated.x += cos(aPhase * 1.73 + slowTime * 0.7) * wave;
        animated.y += sin(aPhase * 1.31 + slowTime * 0.5) * wave * 0.72;
        animated.z += cos(aPhase + slowTime * 0.42) * wave * 0.5;
        vec4 viewPosition = modelViewMatrix * vec4(animated, 1.0);
        float perspective = 250.0 / max(130.0, -viewPosition.z);
        gl_PointSize = max(1.0, aSize * uPixelRatio * perspective);
        gl_Position = projectionMatrix * viewPosition;
        vColor = color;
        vPulse = 0.74 + 0.26 * sin(uTime * 0.65 + aPhase * 2.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform float uDayMode;
      varying vec3 vColor;
      varying float vPulse;

      void main() {
        vec2 centered = gl_PointCoord - vec2(0.5);
        float distanceToCenter = length(centered) * 2.0;
        if (distanceToCenter > 1.0) discard;
        float core = smoothstep(0.34, 0.0, distanceToCenter);
        float halo = pow(max(0.0, 1.0 - distanceToCenter), 2.35);
        float alpha = (halo * 0.72 + core * 0.55) * uOpacity * vPulse;
        vec3 nightColor = vColor * (0.88 + core * 0.7);
        vec3 dayInk = mix(vec3(0.055, 0.24, 0.28), vColor * 0.42, core * 0.34);
        gl_FragColor = vec4(mix(nightColor, dayInk, uDayMode), alpha * mix(1.0, 1.32, uDayMode));
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest,
    blending: light ? THREE.NormalBlending : THREE.AdditiveBlending,
    vertexColors: true,
    toneMapped: false,
  });
  material.userData.baseOpacity = opacity;
  return material;
}

function particleGeometry(positions, colors, sizes, phases) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("aSize", new THREE.Float32BufferAttribute(sizes, 1));
  geometry.setAttribute("aPhase", new THREE.Float32BufferAttribute(phases, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function pushColor(target, color) {
  target.push(color.r, color.g, color.b);
}

export function createStarDepthLayers({ compact = false, appearance = "dark" } = {}) {
  const group = new THREE.Group();
  group.name = "cosmos-depth-stars";
  const counts = compact ? [260, 420, 620] : [520, 900, 1380];
  const spreads = [620, 920, 1320];
  const materials = [];

  counts.forEach((count, layerIndex) => {
    const random = randomFactory(`depth-stars-${layerIndex}`);
    const positions = [];
    const colors = [];
    const sizes = [];
    const phases = [];
    const spread = spreads[layerIndex];
    for (let index = 0; index < count; index += 1) {
      const distance = Math.pow(random(), 0.58) * spread;
      const azimuth = random() * Math.PI * 2;
      const elevation = Math.asin(random() * 2 - 1);
      positions.push(
        Math.cos(elevation) * Math.cos(azimuth) * distance,
        Math.sin(elevation) * distance * 0.72,
        Math.cos(elevation) * Math.sin(azimuth) * distance - layerIndex * 160,
      );
      const color = STAR_WHITE.clone().lerp(layerIndex === 2 ? AURORA_BLUE : AURORA_CYAN, random() * 0.42);
      pushColor(colors, color);
      sizes.push((1.6 + random() * (layerIndex === 0 ? 3.8 : 2.4)) * (1 + layerIndex * 0.2));
      phases.push(random() * Math.PI * 2);
    }
    const material = createParticleMaterial({ opacity: 0.46 - layerIndex * 0.08, drift: 0.22 + layerIndex * 0.16, appearance });
    const points = new THREE.Points(particleGeometry(positions, colors, sizes, phases), material);
    points.name = `cosmos-star-layer-${layerIndex + 1}`;
    points.frustumCulled = false;
    points.userData.parallax = 0.22 + layerIndex * 0.18;
    materials.push(material);
    group.add(points);
  });

  group.userData.particleMaterials = materials;
  group.userData.particleCount = counts.reduce((sum, count) => sum + count, 0);
  return group;
}

export function createNebulaField({ count = 6000, appearance = "dark" } = {}) {
  const random = randomFactory("crab-nebula-blue-mint-orange");
  const positions = [];
  const colors = [];
  const sizes = [];
  const phases = [];
  const color = new THREE.Color();

  for (let index = 0; index < count; index += 1) {
    const radius = Math.pow(random(), 0.54) * 430;
    const side = random() > 0.5 ? 1 : -1;
    const arm = Math.floor(random() * 7);
    const angle = side * (radius * 0.012) + arm / 7 * Math.PI * 2 + gaussian(random) * (0.18 + radius / 1900);
    const filament = gaussian(random) * (7 + radius * 0.035);
    const x = Math.cos(angle) * radius * 1.18 + filament;
    const y = Math.sin(angle) * radius * 0.46 + gaussian(random) * (12 + radius * 0.025);
    const z = gaussian(random) * (24 + radius * 0.12) - 120 + Math.sin(angle * 2) * 28;
    positions.push(x, y, z);

    const energy = random();
    if (energy > 0.91) color.copy(SPECTRAL_ORANGE).lerp(STAR_WHITE, random() * 0.24);
    else if (energy > 0.48) color.copy(AURORA_MINT).lerp(AURORA_CYAN, random() * 0.5);
    else color.copy(AURORA_BLUE).lerp(AURORA_CYAN, random() * 0.54);
    const fade = 0.42 + (1 - radius / 430) * 0.58;
    color.multiplyScalar(fade);
    pushColor(colors, color);
    sizes.push(3.2 + Math.pow(random(), 2) * 15 + (1 - radius / 430) * 3.5);
    phases.push(random() * Math.PI * 2);
  }

  const material = createParticleMaterial({ opacity: 0.54, drift: 2.4, appearance });
  const points = new THREE.Points(particleGeometry(positions, colors, sizes, phases), material);
  points.name = "crab-nebula-particle-field";
  points.frustumCulled = false;
  points.userData.particleMaterials = [material];
  points.userData.particleCount = count;
  return points;
}

function createLabelTexture(title, subtitle = "", appearance = "dark") {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 192;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.textAlign = "center";
  context.textBaseline = "middle";
  const light = appearance === "light";
  if (light) {
    context.fillStyle = "rgba(242, 249, 246, .9)";
    context.strokeStyle = "rgba(37, 91, 99, .28)";
    context.lineWidth = 3;
    context.beginPath();
    context.roundRect(28, 19, canvas.width - 56, canvas.height - 38, 30);
    context.fill();
    context.stroke();
  }
  context.shadowColor = light ? "rgba(246, 251, 255, .98)" : "rgba(0, 8, 24, .95)";
  context.shadowBlur = light ? 11 : 16;
  context.fillStyle = light ? "#102a4d" : "#f3fbff";
  context.font = "700 58px Inter, 'Microsoft YaHei', system-ui, sans-serif";
  context.fillText(title, canvas.width / 2, subtitle ? 76 : 96, 700);
  if (subtitle) {
    context.shadowBlur = 10;
    context.fillStyle = light ? "rgba(35, 72, 112, .84)" : "rgba(164, 226, 245, .8)";
    context.font = "600 26px Inter, 'Microsoft YaHei', system-ui, sans-serif";
    context.fillText(subtitle, canvas.width / 2, 142, 700);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function createLabelSprite(title, subtitle, { width = 96, height = 24, appearance = "dark" } = {}) {
  const texture = createLabelTexture(title, subtitle, appearance);
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    opacity: 0.92,
    toneMapped: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(width, height, 1);
  sprite.layers.set(1);
  sprite.userData.baseOpacity = material.opacity;
  return sprite;
}

function paletteColor(index, appearance = "dark") {
  return (appearance === "light"
    ? [DAY_TEAL, DAY_JADE, DAY_GOLD]
    : [AURORA_BLUE, AURORA_MINT, SPECTRAL_ORANGE])[index % 3].clone();
}

function invisibleHitMaterial() {
  return new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.001,
    depthWrite: false,
    colorWrite: false,
  });
}

export function createGalaxyVisual(node, index = 0, options = {}) {
  const group = new THREE.Group();
  const appearance = options.appearance === "light" ? "light" : "dark";
  const color = paletteColor(index, appearance);
  const coreMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: appearance === "light" ? 1 : 0.96, blending: appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending, toneMapped: false, fog: appearance !== "light" });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(appearance === "light" ? 11.2 : 8.4, 3), coreMaterial);
  const shellMaterial = new THREE.MeshBasicMaterial({ color: appearance === "light" ? color.clone().lerp(new THREE.Color("#417b77"), .36) : color.clone().lerp(STAR_WHITE, 0.35), transparent: true, opacity: appearance === "light" ? 0.72 : 0.13, wireframe: true, blending: appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: appearance !== "light" });
  const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(appearance === "light" ? 18.5 : 15.5, 2), shellMaterial);
  shell.rotation.set(0.4, 0.2, -0.3);
  const ringMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: appearance === "light" ? 0.78 : 0.24, side: THREE.DoubleSide, blending: appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: appearance !== "light" });
  const ring = new THREE.Mesh(new THREE.RingGeometry(appearance === "light" ? 24 : 22, appearance === "light" ? 25.2 : 22.7, 96), ringMaterial);
  ring.rotation.x = Math.PI * 0.42;
  ring.rotation.y = Math.PI * 0.16;
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(appearance === "light" ? 31 : 28, appearance === "light" ? 31.7 : 28.35, 96), ringMaterial.clone());
  outerRing.material.opacity = appearance === "light" ? 0.34 : 0.12;
  outerRing.rotation.x = -Math.PI * 0.31;
  outerRing.rotation.y = Math.PI * 0.54;
  const label = createLabelSprite(node.label, node.data?.nodeSubtitle || `${node.data?.chapters?.length || 0} 个章节`, { width: 116, height: 29, appearance });
  label.position.y = -39;
  const hitTarget = new THREE.Mesh(new THREE.SphereGeometry(27, 20, 14), invisibleHitMaterial());
  hitTarget.userData.nodeId = node.id;
  hitTarget.userData.kind = node.kind;
  group.add(core, shell, ring, outerRing, label, hitTarget);
  group.userData = { nodeId: node.id, kind: node.kind, core, shell, ring, outerRing, label, hitTarget, materials: [coreMaterial, shellMaterial, ringMaterial, outerRing.material] };
  return group;
}

export function createChapterVisual(node, index = 0, options = {}) {
  const group = new THREE.Group();
  const appearance = options.appearance === "light" ? "light" : "dark";
  const color = appearance === "light"
    ? (index % 5 === 4 ? DAY_GOLD.clone() : DAY_JADE.clone().lerp(DAY_TEAL, (index % 4) / 5))
    : (index % 5 === 4 ? SPECTRAL_ORANGE.clone() : AURORA_MINT.clone().lerp(AURORA_CYAN, (index % 4) / 5));
  const coreMaterial = new THREE.MeshBasicMaterial({ color: appearance === "light" ? color : STAR_WHITE.clone().lerp(color, 0.32), transparent: true, opacity: appearance === "light" ? 1 : 0.95, blending: appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending, toneMapped: false, fog: appearance !== "light" });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(4.3, 2), coreMaterial);
  const auraMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: appearance === "light" ? 0.62 : 0.17, wireframe: true, blending: appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: appearance !== "light" });
  const aura = new THREE.Mesh(new THREE.IcosahedronGeometry(8.8, 1), auraMaterial);
  const orbitMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: appearance === "light" ? 0.68 : 0.2, side: THREE.DoubleSide, blending: appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: appearance !== "light" });
  const orbit = new THREE.Mesh(new THREE.RingGeometry(11.5, 11.85, 64), orbitMaterial);
  orbit.rotation.x = Math.PI * (0.25 + (index % 3) * 0.18);
  const mastery = Math.round(Number(node.data?.masteryPercent) || 0);
  const label = createLabelSprite(node.label, node.data?.nodeSubtitle || `掌握度 ${mastery}%`, { width: 88, height: 22, appearance });
  label.position.y = -21;
  const hitTarget = new THREE.Mesh(new THREE.SphereGeometry(15, 16, 12), invisibleHitMaterial());
  hitTarget.userData.nodeId = node.id;
  hitTarget.userData.kind = node.kind;
  group.add(core, aura, orbit, label, hitTarget);
  group.userData = { nodeId: node.id, kind: node.kind, core, aura, orbit, label, hitTarget, materials: [coreMaterial, auraMaterial, orbitMaterial] };
  return group;
}

function coursePlanetTexture(seed, index, appearance) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  const random = randomFactory(`${seed}-${appearance}`);
  const darkPalettes = [
    ["#14345f", "#2189ba", "#63e1d1"],
    ["#241d55", "#6a4fb2", "#e793c7"],
    ["#42243a", "#bd5d4d", "#efba6a"],
    ["#17394b", "#397e8d", "#9ccf9d"],
  ];
  const lightPalettes = [
    ["#d7eaff", "#76b7ed", "#2e6da6"],
    ["#e9ddff", "#b69fe8", "#6653a5"],
    ["#ffe2cb", "#eaa06f", "#9e513f"],
    ["#d8efe9", "#83c6be", "#397b82"],
  ];
  const palette = (appearance === "light" ? lightPalettes : darkPalettes)[index % 4];
  const gradient = context.createLinearGradient(0, 0, 256, 128);
  gradient.addColorStop(0, palette[0]);
  gradient.addColorStop(0.52, palette[1]);
  gradient.addColorStop(1, palette[2]);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 128);
  context.globalAlpha = appearance === "light" ? 0.24 : 0.32;
  for (let stripe = 0; stripe < 7; stripe += 1) {
    context.fillStyle = stripe % 2 ? "#ffffff" : palette[2];
    context.beginPath();
    const y = random() * 128;
    context.ellipse(random() * 256, y, 30 + random() * 70, 5 + random() * 13, random() * 0.35, 0, Math.PI * 2);
    context.fill();
  }
  context.globalAlpha = 0.18;
  for (let crater = 0; crater < 9; crater += 1) {
    context.fillStyle = crater % 2 ? "#04162d" : "#ffffff";
    context.beginPath();
    context.arc(random() * 256, random() * 128, 2 + random() * 8, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

export function createCoursePlanetVisual(node, index = 0, options = {}) {
  const group = new THREE.Group();
  const appearance = options.appearance === "light" ? "light" : "dark";
  const texture = coursePlanetTexture(node.id, index, appearance);
  const color = paletteColor(index, appearance);
  const coreMaterial = new THREE.MeshStandardMaterial({
    map: texture,
    color: "#ffffff",
    emissive: color.clone().multiplyScalar(appearance === "light" ? 0.08 : 0.2),
    roughness: 0.72,
    metalness: 0.08,
    transparent: true,
    opacity: 1,
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(6.4, 48, 32), coreMaterial);
  const atmosphereMaterial = new THREE.MeshBasicMaterial({
    color: color.clone().lerp(STAR_WHITE, 0.28),
    transparent: true,
    opacity: appearance === "light" ? 0.1 : 0.19,
    side: THREE.BackSide,
    blending: appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(7.15, 32, 24), atmosphereMaterial);
  const ringMaterial = new THREE.MeshBasicMaterial({
    color: appearance === "light" ? "#527cb8" : color,
    transparent: true,
    opacity: index % 3 === 0 ? 0.34 : 0.14,
    side: THREE.DoubleSide,
    blending: appearance === "light" ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(9.1, index % 3 === 0 ? 10.8 : 9.35, 96), ringMaterial);
  ring.rotation.set(Math.PI * (0.28 + (index % 4) * 0.1), Math.PI * 0.12, Math.PI * (index % 5) * 0.08);
  const label = createLabelSprite(node.label, node.data?.nodeSubtitle || "课程资料", { width: 94, height: 24, appearance });
  label.position.y = -21;
  const hitTarget = new THREE.Mesh(new THREE.SphereGeometry(14.5, 20, 14), invisibleHitMaterial());
  hitTarget.userData.nodeId = node.id;
  hitTarget.userData.kind = node.kind;
  group.add(core, atmosphere, ring, label, hitTarget);
  group.userData = {
    nodeId: node.id,
    kind: node.kind,
    core,
    atmosphere,
    ring,
    label,
    hitTarget,
    materials: [coreMaterial, atmosphereMaterial, ringMaterial],
  };
  return group;
}

export function createNodeHaloInstances(count, { appearance = "dark" } = {}) {
  const light = appearance === "light";
  const geometry = new THREE.RingGeometry(1.12, 1.22, 48);
  const material = new THREE.MeshBasicMaterial({
    color: light ? "#245f69" : "#83efff",
    transparent: true,
    opacity: light ? 0.28 : 0.16,
    side: THREE.DoubleSide,
    blending: light ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const halos = new THREE.InstancedMesh(geometry, material, Math.max(1, count));
  halos.name = "cosmos-instanced-node-halos";
  halos.frustumCulled = false;
  halos.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return halos;
}

export function createDynamicRelationLines(maxEdges = 64, { appearance = "dark" } = {}) {
  const light = appearance === "light";
  const positions = new Float32Array(Math.max(1, maxEdges) * 6);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setDrawRange(0, 0);
  const material = new THREE.LineBasicMaterial({
    color: light ? "#326f68" : "#70ead8",
    transparent: true,
    opacity: 0,
    blending: light ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;

  const flowPositions = new Float32Array(Math.max(1, maxEdges) * 3);
  const flowGeometry = new THREE.BufferGeometry();
  flowGeometry.setAttribute("position", new THREE.BufferAttribute(flowPositions, 3).setUsage(THREE.DynamicDrawUsage));
  flowGeometry.setDrawRange(0, 0);
  const flowMaterial = new THREE.PointsMaterial({
    color: light ? "#9a642c" : "#f2ffff",
    size: 3.6,
    transparent: true,
    opacity: 0,
    blending: light ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    toneMapped: false,
  });
  const flow = new THREE.Points(flowGeometry, flowMaterial);
  flow.frustumCulled = false;

  const group = new THREE.Group();
  group.name = "cosmos-semantic-relations";
  group.add(lines, flow);
  group.userData = { lines, flow, maxEdges: Math.max(1, maxEdges) };
  return group;
}

export function updateDynamicRelationLines(bundle, edges, nodeById, time, opacity = 1) {
  const { lines, flow, maxEdges } = bundle.userData;
  const visibleEdges = (Array.isArray(edges) ? edges : []).slice(0, maxEdges);
  const lineAttribute = lines.geometry.getAttribute("position");
  const flowAttribute = flow.geometry.getAttribute("position");
  let count = 0;
  visibleEdges.forEach((edge, index) => {
    const source = nodeById.get(edge.source);
    const target = nodeById.get(edge.target);
    if (!source || !target) return;
    const offset = count * 6;
    lineAttribute.array[offset] = source.position.x;
    lineAttribute.array[offset + 1] = source.position.y;
    lineAttribute.array[offset + 2] = source.position.z;
    lineAttribute.array[offset + 3] = target.position.x;
    lineAttribute.array[offset + 4] = target.position.y;
    lineAttribute.array[offset + 5] = target.position.z;
    const phase = (time * 0.16 + index * 0.271) % 1;
    const flowOffset = count * 3;
    flowAttribute.array[flowOffset] = source.position.x + (target.position.x - source.position.x) * phase;
    flowAttribute.array[flowOffset + 1] = source.position.y + (target.position.y - source.position.y) * phase;
    flowAttribute.array[flowOffset + 2] = source.position.z + (target.position.z - source.position.z) * phase;
    count += 1;
  });
  lines.geometry.setDrawRange(0, count * 2);
  flow.geometry.setDrawRange(0, count);
  lineAttribute.needsUpdate = true;
  flowAttribute.needsUpdate = true;
  lines.material.opacity = 0.2 * opacity;
  flow.material.opacity = 0.82 * opacity;
}

export function updateParticleTime(object, time, pixelRatio) {
  object.traverse?.((child) => {
    const materials = child.userData?.particleMaterials || (child.material?.uniforms?.uTime ? [child.material] : []);
    materials.forEach((material) => {
      if (material.uniforms?.uTime) material.uniforms.uTime.value = time;
      if (material.uniforms?.uPixelRatio) material.uniforms.uPixelRatio.value = pixelRatio;
    });
  });
  const direct = object.userData?.particleMaterials || [];
  direct.forEach((material) => {
    if (material.uniforms?.uTime) material.uniforms.uTime.value = time;
    if (material.uniforms?.uPixelRatio) material.uniforms.uPixelRatio.value = pixelRatio;
  });
}

export function disposeObject3D(root) {
  root?.traverse?.((object) => {
    object.geometry?.dispose?.();
    const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
    materials.forEach((material) => {
      for (const value of Object.values(material)) {
        if (value?.isTexture) value.dispose();
      }
      material.dispose?.();
    });
  });
}
