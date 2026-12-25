import * as THREE from "three";

const TAU = Math.PI * 2;

// A stellar photosphere and diffraction spikes. Work in linear light so the
// existing bloom pass only catches the corona and the edges of the brass.
function createSun() {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { time: {value: 0}, fade: {value: 1}, daylight: {value: 0} },
    vertexShader: `
      varying vec2 point;
      void main() {
        point = uv * 2. - 1.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 point;
      uniform float time, fade, daylight;
      float hash(vec2 p) {
        vec3 v = fract(p.xyx * vec3(.1031, .1030, .0973));
        v += dot(v, v.yzx + 33.33);
        return fract((v.x + v.y) * v.z);
      }
      float cloud(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f*f*(3.-2.*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y);
      }
      void main() {
        vec2 p = point;
        float r = length(p);
        if (r > 1.) discard;
        float a = atan(p.y, p.x);
        float t = time * .07;
        vec2 lattice = vec2(cos(a + r * 2.2 - t), sin(a + r * 2.2 - t));
        float filaments = cloud(lattice * 18. + t) * .6 + cloud(lattice * 47. - t) * .4;
        float rim = .119 + .012 * filaments;
        float disk = 1. - smoothstep(rim - .006, rim + .006, r);
        vec2 surface = p * (4.4 + 24. * r * r);
        float turbulence = cloud(surface * 3. + t) * .6 + .4 * cloud(surface * 9. - t);
        float halo = exp(-max(r - rim, 0.) * (32. - 18. * filaments));
        float flare = .86 * exp(-abs(p.y)*210.) + .65 * exp(-abs(p.x)*130.);
        flare += .22 * exp(-abs(p.y + p.x) * 150.) + .22 * exp(-abs(p.y - p.x) * 150.);
        float rays = flare * pow(1. - r, 2.) * 2.8;
        float haze = .16 * (1.-smoothstep(.0, .88, r));
        vec3 light = mix(vec3(.016, .42, 1.12), vec3(.015, .32, .32), daylight);
        vec3 core = mix(vec3(.016, .21, .8), vec3(.32, 1.1, 1.36), turbulence);
        core = mix(core,vec3(.04,.58,.63),daylight);
        vec3 color = mix(light * (.34 + halo*.56), core, disk) + rays * vec3(.19,.56,1.);
        color += vec3(.2,.72,.85) * exp(-abs(r-rim)*185.);
        float alpha = clamp(disk + halo * (.54 + filaments * .7) + haze + rays, 0., 1.);
        gl_FragColor = vec4(color, alpha * fade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sun = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  sun.name = "stellar-corona";
  sun.renderOrder = -2;
  return sun;
}

// Draw each engraved dial once, in polar coordinates. One textured plane
// per layer keeps line weights crisp without a draw call for every tick.
function dial(kind, day) {
  const canvas = document.createElement("canvas");
  const size = kind === "course" ? 2048 : 1024;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.translate(size/2, size/2);
  ctx.scale(size/1024, size/1024);
  const ice = day ? "#155c64" : "#83e4ff";
  const gilt = day ? "#925327" : "#ffcf86";
  const pearl = day ? "#136063" : "#eeffff";
  const ink = (color, width, opacity) => {
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.globalAlpha = opacity;
  };
  const arc = (r, start = 0, stop = TAU) => {
    ctx.beginPath(); ctx.arc(0, 0, r, start, stop); ctx.stroke();
  };
  const tick = (a, from, to) => {
    ctx.beginPath(); ctx.moveTo(from*Math.cos(a), from*Math.sin(a));
    ctx.lineTo(to*Math.cos(a), to*Math.sin(a)); ctx.stroke();
  };
  const diamond = (r, a, length, width, fill = false) => {
    ctx.save();
    ctx.rotate(a); ctx.translate(r, 0);
    ctx.beginPath(); ctx.moveTo(length, 0); ctx.lineTo(0, width);
    ctx.lineTo(-length, 0); ctx.lineTo(0,-width); ctx.closePath();
    if (fill) ctx.fill(); else ctx.stroke();
    ctx.restore();
  };
  if (kind === "course") {
    ink(ice, .88, .55); arc(450);
    ink(ice, .7, .32); arc(427);
    ink(gilt, .8, .46); arc(467);
    for (let n=0; n<8; n++) {
      const a = n * TAU/8;
      ink(ice, 2, .72); arc(449, a-.13, a+.13);
      ink(gilt, 1.3, .86); diamond(450, a, 9, 5);
      ink(pearl, 1, 1); diamond(450, a, 4, 2.5, true);
    }
    for (let n=0; n<360; n++) {
      if (n%45 === 0) continue;
      const major = n%5 === 0;
      ink(major ? gilt : ice, major ? 1 : .68, major ? .56 : .33);
      tick(n*TAU/360, 463, major ? 474 : 468);
    }
  } else if (kind === "meridian") {
    ink(gilt, 4.8, .84); arc(395);
    ink(gilt, 1.5, .7); arc(414);
    for (let n=0; n<6; n++) {
      const a = n*TAU/6;
      ink(pearl, 4, .84); arc(395, a, a+.19);
      ink(gilt, 8, .67); arc(395, a+.51, a+.55);
      ink(pearl, 2, 1); diamond(395, a+.3, 11, 10, true);
    }
  } else {
    ink(ice, 2.2, .58); arc(380);
    ink(gilt, 2.5, .76); arc(402);
    ink(ice, 1.6, .44); arc(460);
    for (let n=0; n<120; n++) {
      const a = TAU * n/120;
      ink(n%5 ? ice : gilt, n%5 ? 2.5 : 4.5, n%5 ? .55 : .95);
      tick(a, 410, n%5 ? 424 : 443);
      if (n%15 !== 0) continue;
      ink(ice, 5, .8); arc(380, a+.18, a+.32);
      ink(gilt, 3, .94); diamond(343, a, 34, 12);
      ink(pearl, 3, .97); diamond(343, a, 16, 6, true);
      ink(ice, 2.5, .67); arc(293, a-.23, a+.23);
    }
    ink(ice, 1.5, .6); arc(228);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function createArm(kind, order) {
  const material = new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    forceSinglePass: true, fog: false,
  });
  const part = new THREE.Mesh(new THREE.PlaneGeometry(2,2), material);
  part.name = "astrolabe-" + kind;
  part.renderOrder = order;
  return part;
}

function createDust() {
  // Logarithmic arms have a finite thickness in Z when the camera orbits.
  const vertices = [], colors = [], phases = [];
  let seed = 1919;
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const bell = () => rand()+rand()+rand()-1.5;
  for (let i=0; i<7900; i++) {
    const radius = .08 + Math.pow(rand(),1.38) * .96;
    const arm = i%4;
    const phase = Math.log(radius+.12) * 2.72 + arm * TAU/4 + bell() * (.24 + arm%2*.26);
    const r = radius + bell()*.046;
    const x = r * Math.cos(phase), y = r * Math.sin(phase);
    vertices.push(x, y, bell() * (.03 + .07*radius));
    const power = (.24 + rand()*.8) * (1.2 - radius*.8);
    if (rand()<.13) colors.push(power, .59*power, .25*power);
    else colors.push(.18*power, .72*power, power);
    phases.push(rand()*TAU);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors,3));
  geo.setAttribute("phase", new THREE.Float32BufferAttribute(phases,1));
  const mat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, vertexColors:true,
    uniforms:{time:{value:0}, fade:{value:1}, daylight:{value:0}, pixels:{value:1}},
    vertexShader:`
      attribute float phase;
      varying vec3 tint;
      varying float pulse;
      uniform float time, pixels;
      void main(){
        float r = length(position.xy);
        float a = time * .035 / (.4 + r);
        vec2 p = mat2(cos(a),sin(a),-sin(a),cos(a)) * position.xy;
        vec4 view = modelViewMatrix * vec4(p, position.z, 1.);
        gl_Position = projectionMatrix * view;
        pulse = .67 + .33*sin(phase + time*.44);
        gl_PointSize = clamp(pixels * (.9 + 2.4*pow(phase/6.284, 8.)) * 540./max(-view.z,1.), 1., 6.);
        tint = color;
      }`,
    fragmentShader:`
      varying vec3 tint;
      varying float pulse;
      uniform float fade, daylight;
      void main(){
        float k = max(0.,1.-2.*length(gl_PointCoord-.5));
        gl_FragColor = vec4(mix(tint, vec3(.01,.18,.20),daylight), k*pulse*fade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dust = new THREE.Points(geo, mat);
  dust.renderOrder = -5;
  return dust;
}

export function createAstrolabe() {
  const root = new THREE.Group();
  root.name = "celestial-instrument";
  const sun = createSun();
  const face = createArm("face", -3);
  const circle = createArm("course", -6);
  const brass = createArm("meridian", -1);
  const crossing = createArm("meridian", -1);
  const chapterDial = createArm("face", -4);
  chapterDial.visible = false;
  const dust = createDust();
  const axis = new THREE.Group();
  axis.add(dust);
  axis.rotation.set(1.17, 0, .18, "ZXY");
  root.add(axis, circle, sun, face, brass, crossing);
  const pieces = [sun,dust,face,circle,brass,crossing,chapterDial];
  let day;
  function appearance(isDay) {
    if (day === isDay) return;
    day = isDay;
    for (const piece of pieces) {
      const mat = piece.material;
      mat.blending = day ? THREE.NormalBlending : THREE.AdditiveBlending;
      if (mat.uniforms) mat.uniforms.daylight.value = +day;
      else {
        if (piece !== chapterDial) mat.map?.dispose();
        mat.map = piece === chapterDial ? face.material.map : dial(piece.name.slice(10), day);
        mat.color.setScalar(day ? 1 : 1.36);
      }
      mat.needsUpdate = true;
    }
  }
  // The view's frustum defines one world unit per reference pixel. Camera
  // controls, not CSS, determine the final projection of every ring.
  function fit({ width, height, overview, unit, angle }) {
    const { center, points } = overview;
    root.position.set(0, (height/2-center.y)*unit*Math.cos(angle), -(height/2-center.y)*unit*Math.sin(angle));
    root.rotation.x = -angle;
    const rx = Math.max(1, ...points.map(p => Math.abs(p.x-center.x)));
    const ry = Math.max(1, ...points.map(p => Math.abs(p.y-center.y)));
    const portrait = height > width * 1.1;
    const size = Math.min(width * .144, height * .19, 185) * unit * (portrait ? .64 : 1);
    circle.visible = !portrait && points.length >= 4;
    circle.scale.set(rx*unit*1.108*512/450, ry*unit*1.108*512/450, 1);
    circle.position.z = -11;
    axis.scale.setScalar(Math.min(rx * .91, ry * 2.24) * unit);
    face.scale.setScalar(size*.92);
    sun.scale.setScalar(size*1.24);
    brass.scale.setScalar(size*1.17);
    crossing.scale.setScalar(size*.99);
  }
  function update(time, blend, ratio, isDay, planet, camera) {
    appearance(isDay);
    chapterDial.visible = !!planet && blend > .38;
    if (chapterDial.visible) {
      chapterDial.position.copy(planet.position);
      chapterDial.quaternion.copy(camera.quaternion);
      chapterDial.rotateZ(-time * .024);
      chapterDial.scale.setScalar(35 * planet.scale.x);
      chapterDial.material.opacity = THREE.MathUtils.smoothstep(blend,.38,1) * (isDay ? .30 : .21);
    }
    const opacity = 1 - THREE.MathUtils.smoothstep(blend, .02, .61);
    root.visible = opacity > .001;
    if (!root.visible) return;
    sun.material.uniforms.time.value = time;
    sun.material.uniforms.fade.value = opacity;
    dust.material.uniforms.time.value = time;
    dust.material.uniforms.fade.value = opacity * (day ? .62 : 1);
    dust.material.uniforms.pixels.value = ratio;
    circle.material.opacity = opacity * (day ? .84 : .92);
    face.material.opacity = opacity * .84;
    brass.material.opacity = opacity;
    crossing.material.opacity = opacity * .84;
    face.rotation.z = time * .043;
    brass.rotation.set(1.21 + .045*Math.sin(time*.33), 0, .34 + time*.029, "ZXY");
    crossing.rotation.set(.98, 0, 2.28 - time*.048, "ZXY");
  }
  return { root, chapterDial, fit, update };
}
