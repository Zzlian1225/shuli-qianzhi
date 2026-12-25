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

// A tileable volume keeps the weather continuous across the poles and seam.
// Share its bytes across planets, while each texture follows the scene's disposal lifecycle.
let weatherBytes;
function weatherVolume() {
  const side = 32;
  if (!weatherBytes) {
    const random = randomFactory("sky-weather");
    weatherBytes = Uint8Array.from({ length: side ** 3 }, () => random() * 256);
  }
  const volume = new THREE.Data3DTexture(weatherBytes, side, side, side);
  volume.format = THREE.RedFormat;
  volume.wrapS = volume.wrapT = volume.wrapR = THREE.RepeatWrapping;
  volume.magFilter = volume.minFilter = THREE.LinearFilter;
  volume.needsUpdate = true;
  return volume;
}

// Each course has a distinct mineral palette, atmosphere and axial tilt.
// Deep ocean, sunlit surface, cloud ice, airglow, terrain, ring width, tilt.
const WORLDS = [
  ["#091e56", "#227de7", "#a4e8ff", "#51caff", 0, .17, -.45],
  ["#04372e", "#10b48d", "#c5fbde", "#50fbd7", 1, .07, .35],
  ["#72301e", "#dc8c47", "#fff1bf", "#ffc581", 2, .51, .23],
  ["#122754", "#4199bb", "#bde6ff", "#66d7ff", 1, .09, -.26],
  ["#12334a", "#24b9ab", "#eefff8", "#7fffee", 0, .28, -.35],
  ["#481928", "#eb5834", "#ffca6b", "#ff986d", 3, .06, .41],
  ["#082954", "#0e8eaa", "#9dffed", "#22dcff", 1, .14, -.52],
  ["#15274c", "#8da9ce", "#ffeeb3", "#a4cfff", 3, .40, .19],
];

function orbitalSurface(uniforms, fragmentShader, options = {}) {
  const surface = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { ...uniforms, uFade: { value: 1 } },
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vWorld;
      varying vec3 vView;
      void main() {
        vLocal = position;
        vWorld = mat3(modelMatrix) * position;
        vec4 world = modelMatrix * vec4(position, 1.);
        vView = cameraPosition - world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform float uFade;
      uniform float uDay;
      uniform vec3 uSun;
      uniform vec3 uAir;
      varying vec3 vLocal;
      varying vec3 vWorld;
      varying vec3 vView;
      ${fragmentShader}
    `,
    ...options,
  });
  // scene.js animates material.opacity for the exit of unfocused planets.
  surface.onBeforeRender = () => { surface.uniforms.uFade.value = surface.opacity; };
  return surface;
}

const worldShader = `
  uniform highp sampler3D uNoise;
  uniform vec3 uDeep;
  uniform vec3 uRock;
  uniform vec3 uCloud;
  uniform vec3 uPole;
  uniform float uTerrain;
  uniform float uSeed;
  uniform float uBand;

  float noise3(vec3 p) {
    return texture(uNoise, p / 32. + vec3(uSeed)).r;
  }

  void main() {
    vec3 p = normalize(vLocal);
    vec3 normal = normalize(vWorld);
    vec3 eye = normalize(vView);
    float incidence = dot(normal, uSun);
    float zenith = max(0., dot(normal, eye));
    float day = smoothstep(-.16, .28, incidence);
    float fresnel = pow(1. - min(1., zenith), 3.);
    // Advect cloud and mineral layers together at continental scale. Filtering
    // the finest octave with the fragment footprint avoids flicker when far away.
    float detail = 1. - smoothstep(.025, .10, length(fwidth(p)));
    vec3 drift = vec3(noise3(2.2*p), noise3(2.7*p + 5.), noise3(2.1*p - 7.)) - .5;
    vec3 q = p * 2.9 + drift * .83;
    float field = noise3(q) * .54 + noise3(q * 2.3) * .27
                + noise3(q * 5.6) * .13 + mix(.5, noise3(q * 13.), detail) * .06;
    float fine = noise3(q * 6.4 - 11.);
    float latitude = abs(p.y);
    vec3 terrain;
    vec3 emission = vec3(0.);
    if (uTerrain < .5) {
      // Glacial shelves break into a bright cap at high latitude.
      float ice = field * .71 + latitude * .39;
      terrain = mix(uDeep, uRock, smoothstep(.20, .60, field));
      terrain = mix(terrain, uCloud, .58 * smoothstep(.59, .74, ice));
      terrain += uAir * .38 * (1. - smoothstep(.0, .035, abs(ice - .55)));
    } else if (uTerrain < 1.5) {
      float islands = smoothstep(.49, .56, field);
      terrain = mix(uDeep, uRock, .25 * field + .8 * islands);
      terrain += uAir * .32 * (1. - smoothstep(.0, .032, abs(field - .49)));
      emission = uAir * .98 * smoothstep(.75, .95, fine) * islands;
    } else if (uTerrain < 2.5) {
      float belt = p.y * 25. + drift.x * 2.4 + field * 4.;
      float bands = .52 + .31 * sin(belt) + .10 * sin(3.55 * belt) + .3 * (fine - .5);
      terrain = mix(uDeep, uRock, bands);
      terrain = mix(terrain, uCloud, .68 * smoothstep(.62, .92, bands));
    } else {
      float fissure = abs(field - .48);
      terrain = mix(uDeep, uRock, .13 + .8 * smoothstep(.46, .75, field));
      terrain *= .6 + .68 * fine;
      emission = uCloud * (1. - smoothstep(.002, .035, fissure)) * (.21 + 1.32 * smoothstep(.4, .75, fine));
    }
    // Wind shears across the latitudes above the rotating surface.
    vec3 wind = p * vec3(2.5, 8., 2.5) + drift * 1.3;
    float vapor = .61 * noise3(wind) + .28 * noise3(wind * 2.6) + .11 * fine;
    float clouds = smoothstep(.55, .79, vapor) * (uTerrain < 2. ? .69 : .21);
    terrain = mix(terrain, uCloud, clouds);

    // Project the inclined dust belt onto the day side.
    float cosine = dot(uSun, uPole);
    float t = -dot(normal, uPole) / (cosine + (cosine > 0. ? .01 : -.01));
    float radius = length(normal + t * uSun);
    float shadow = step(0., t) * (1. - smoothstep(uBand * .3, uBand * .68 + .033, abs(radius - 1.47)));
    float direct = day * (.27 + .85 * max(0., incidence)) * (1. - .56 * shadow);
    float exposure = mix(.44, .94, uDay);
    vec3 color = terrain * (.037 + .044 * uDay + direct) * exposure;
    color += emission * (.68 - .50 * day) * exposure;
    color += uAir * (.009 + .010 * zenith + .018 * uDay);
    color += uAir * .051 * (1. - smoothstep(.03, .28, abs(incidence - .17))) * (.3 + .7 * field);
    color += mix(uAir, vec3(1.), .14) * fresnel * (.19 + 1.08 * day);
    color += vec3(1., .98, .86) * pow(max(0., dot(normal, normalize(eye + uSun))), 46.) * (.074 + .23 * clouds);
    gl_FragColor = vec4(color, uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const atmosphereShader = `
  void main() {
    vec3 n = normalize(vWorld);
    float impact = dot(n, normalize(vView));
    float altitude = max(0., 1.18 * sqrt(max(0., 1. - impact * impact)) - 1.);
    float lit = smoothstep(-.65, .75, dot(uSun, n));
    float glow = (exp(-altitude * 29.) - .005) * (.23 + .53 * lit);
    gl_FragColor = vec4(mix(uAir, vec3(1.), .12), glow * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const beltShader = `
  uniform float uBand;
  uniform vec3 uCloud;
  uniform highp sampler3D uNoise;
  void main() {
    vec3 point = normalize(vWorld) * (length(vLocal) / 14.5);
    float radius = length(point);
    float radial = radius - 1.47;
    float aa = clamp(fwidth(radius), .003, .35);
    float dist = abs(radial) - uBand * .5;
    float density = (1. - smoothstep(-.6 * aa, .6 * aa, dist)) * min(1., uBand / aa);
    float ribs = .51 + .30 * cos(34. * radial) * (1. - smoothstep(.035, .16, aa))
                       + .12 * cos(101. * radial) * (1. - smoothstep(.01, .058, aa));
    float wake = (1. - smoothstep(0., aa, abs(radial - .64 * uBand - .060))) * min(1., .020 / aa);
    float behind = max(0., -dot(point, uSun));
    float shadow = smoothstep(.87, 1.10, length(point + behind * uSun));
    float sunward = smoothstep(-.65, .62, dot(normalize(point), uSun));
    float dust = texture(uNoise, vLocal * .077).r;
    float alpha = density * mix(.80, ribs, smoothstep(.07, .4, uBand)) + wake * .67;
    alpha *= .62 + .81 * dust;
    vec3 color = mix(uAir, uCloud, .46 + .31 * sunward) * (.12 + .42 * sunward);
    color += smoothstep(.75, .94, dust) * uCloud * .52;
    color = mix(color, color * .20, uDay);
    gl_FragColor = vec4(color, alpha * (.24 + .76 * shadow) * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createInkGlobe(node, index, appearance, group) {
  const day = appearance === "light";
  const random = randomFactory(node.id);
  const [deep, rock, cloud, air, terrain, width, tilt] = WORLDS[index % WORLDS.length];
  const azimuth = (index + .5) * Math.PI / 4;
  const inclination = [1.36, 1.05, .88, 1.11, 1.07, 1.21, 1.13, .92][index % WORLDS.length];
  const ringRotation = new THREE.Euler(inclination, 0, tilt, "ZXY");
  const weather = weatherVolume();
  const uniforms = {
    uDay: { value: day ? 1 : 0 },
    uSeed: { value: random() },
    uNoise: { value: weather },
    uDeep: { value: new THREE.Color(deep) },
    uRock: { value: new THREE.Color(rock) },
    uCloud: { value: new THREE.Color(cloud) },
    uAir: { value: new THREE.Color(air) },
    uTerrain: { value: terrain },
    uBand: { value: width },
    uPole: { value: new THREE.Vector3(0, 0, 1).applyEuler(ringRotation) },
    uSun: { value: new THREE.Vector3(-1.6 * Math.sin(azimuth), -Math.cos(azimuth), .42).normalize() },
  };
  const coreMaterial = orbitalSurface(uniforms, worldShader);
  // disposeObject3D collects texture properties directly on each material.
  coreMaterial.weather = weather;
  const core = new THREE.Mesh(new THREE.SphereGeometry(14.5, 48, 32), coreMaterial);
  core.rotation.order = "ZXY";
  core.rotation.x = ringRotation.x - Math.PI / 2;
  core.rotation.z = tilt;
  core.rotation.y = random() * Math.PI;
  const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(14.5 * 1.18, 40, 28),
    orbitalSurface(uniforms, atmosphereShader, { depthWrite: false, side: THREE.BackSide,
      blending: day ? THREE.NormalBlending : THREE.AdditiveBlending }));
  atmosphere.renderOrder = 2;
  const ring = new THREE.Mesh(new THREE.RingGeometry(16, 28, 112),
    orbitalSurface(uniforms, beltShader, { depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
  ring.rotation.copy(ringRotation);
  ring.renderOrder = 3;
  const orbit = new THREE.Group();
  ring.add(orbit);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(1.06, 12, 8),
    new THREE.MeshBasicMaterial({ color: day ? deep : cloud, transparent: true, fog: false }));
  moon.position.x = 14.5 * (1.53 + width * .64);
  moon.renderOrder = 4;
  orbit.rotation.z = random() * Math.PI * 2;
  orbit.add(moon);
  const hitTarget = new THREE.Mesh(new THREE.SphereGeometry(24, 16, 12), invisibleHitMaterial());
  hitTarget.userData = { nodeId: node.id, kind: node.kind };
  group.add(core, atmosphere, ring, hitTarget);
  group.userData = { nodeId: node.id, kind: node.kind, core, atmosphere, ring, orbit, hitTarget,
    materials: [coreMaterial, atmosphere.material, ring.material, moon.material] };
  return group;
}

export function createGalaxyVisual(node, index = 0, options = {}) {
  const group = new THREE.Group();
  const appearance = options.appearance === "light" ? "light" : "dark";
  if (options.htmlLabel) return createInkGlobe(node, index, appearance, group);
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

function createChapterBeacon(node, index, day, group) {
  const metal = day ? "#0b4551" : "#74eaff";
  const accent = index % 4 === 2 ? "#ffcb89" : index % 2 ? "#89f6c4" : "#8bc5ff";
  const shell = new THREE.MeshPhongMaterial({
    color: day ? "#175060" : "#184b66", flatShading: true, transparent: true,
    emissive: day ? "#052331" : "#09334a", specular: accent, shininess: 16, fog: false,
  });
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(5.4), shell);
  core.scale.y = 1.24;
  core.rotation.y = index * .8;
  const aura = new THREE.Mesh(new THREE.OctahedronGeometry(5.46), new THREE.MeshBasicMaterial({
    color: day ? "#c8fff4" : accent, transparent: true, wireframe: true, opacity: .82,
    fog: false, depthWrite: false,
  }));
  aura.renderOrder = 1;
  core.add(aura);
  // The split aperture and its two opposite registration marks turn together.
  const orbit = new THREE.Mesh(new THREE.RingGeometry(7.5, 10.8, 64), new THREE.ShaderMaterial({
    uniforms: { uFade: { value: 1 }, uMetal: { value: new THREE.Color(day ? metal : accent) } },
    vertexShader: `
      varying vec2 vPoint;
      void main() {
        vPoint = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 vPoint;
      uniform float uFade;
      uniform vec3 uMetal;
      void main() {
        float r = length(vPoint);
        float gap = abs(vPoint.x/r);
        float arc = smoothstep(.25, .34, gap) * (1. - smoothstep(.32, .74, abs(r-8.34)));
        float pin = 1. - smoothstep(.6, 1.55, length(vec2(vPoint.x, r-9.2)));
        gl_FragColor = vec4(uMetal, uFade * (arc * .81 + pin));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
  orbit.material.onBeforeRender = () => { orbit.material.uniforms.uFade.value = orbit.material.opacity; };
  orbit.rotation.z = index * .87;
  const hitTarget = new THREE.Mesh(new THREE.SphereGeometry(15, 16, 12), invisibleHitMaterial());
  hitTarget.userData = { nodeId: node.id, kind: node.kind };
  group.add(core, orbit, hitTarget);
  group.userData = { nodeId: node.id, kind: node.kind, core, aura, orbit, label: null, hitTarget,
    materials: [shell, aura.material, orbit.material] };
  return group;
}

export function createChapterVisual(node, index = 0, options = {}) {
  const group = new THREE.Group();
  const appearance = options.appearance === "light" ? "light" : "dark";
  if (options.htmlLabel) return createChapterBeacon(node, index, appearance === "light", group);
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
  const label = options.htmlLabel ? null : createLabelSprite(node.label, node.data?.nodeSubtitle || `掌握度 ${mastery}%`, { width: 88, height: 22, appearance });
  if (label) label.position.y = -21;
  const hitTarget = new THREE.Mesh(new THREE.SphereGeometry(15, 16, 12), invisibleHitMaterial());
  hitTarget.userData.nodeId = node.id;
  hitTarget.userData.kind = node.kind;
  group.add(core, aura, orbit, hitTarget);
  if (label) group.add(label);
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
