import { sectionAxis, sectionDefaults, sectionSettings } from './section-settings.mjs';
import { polarDefault, polarSource } from './polar.mjs';
import { isImplicit, implicitFormula } from './implicit.mjs';
import { compileSurfaceExpression } from '../magic-notebook/tools/function-sampler.mjs';
import { normalizeFunctionInput } from './math-assets.mjs';

export const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
export const round = x => Number(x.toPrecision(7));
export const fmt = x => String(Number(x.toPrecision(5)));
export const defaults = {
  polar:polarDefault,
  surface: { ...sectionDefaults, expression: 'x^2 - y^2', radius: 2, yaw: -38, pitch: 29, zoom: 1,
    panX: 0, panY: 0, equalScale: false, slice: 0, showSlice: true },
  geometry: { points: [[-3, -1.6], [3, -1.6], [-1, 2.4]], center: [0, -0.6], radius: 3.6,
    medians: true, heights: false, circle: true },
};

function number(value, min, max, label) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(label + '需在 ' + min + ' 到 ' + max + ' 之间。');
  }
  return value;
}

function point(pair) {
  if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('请填写点的两个坐标。');
  return pair.map(n => number(n, -1e6, 1e6, '坐标'));
}

// Never evaluate user code. Accept the same expression grammar as the plotter,
// with a second variable and an optional z = or f(x,y) = prefix.
export function surfaceFormula(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 240) throw new SyntaxError('请填写二元函数，最多 240 个字符。');
  const body = raw.trim().replace(/^(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=\s*/i, '');
  if (body.includes('=')) throw new SyntaxError('请用 z = f(x, y) 的形式输入曲面。');
  const expression = normalizeFunctionInput(body)
    .replace(/(\d|\)|x)(?=y)/g, '$1*').replace(/y(?=x|\()/g, 'y*');
  try { return compileSurfaceExpression(expression); }
  catch { throw new SyntaxError('请检查括号与运算符，例如 sin(x) * cos(y) 或 x^2 - y^2。'); }
}

// Reconstruct a small, whitelisted record when reopening an imported scene.
export function spatialSource(kind, draft) {
  if (kind === 'polar') return polarSource(draft);
  if (kind === 'surface') {
    const radius = number(draft.radius, 0.001, 1e5, '范围半径');
    if (typeof draft.expression !== 'string') throw new SyntaxError('请填写曲面表达式。');
    if (isImplicit(draft.expression)) implicitFormula(draft.expression);
    else surfaceFormula(draft.expression);
    const fields = sectionSettings(draft);
    const limit = ['x','y'].includes(sectionAxis(fields)) ? radius : 1e105;
    if (draft.showSlice && fields.sliceMode==='pair') {
      if (isImplicit(fields.secondExpression)) implicitFormula(fields.secondExpression);
      else surfaceFormula(fields.secondExpression);
    }
    return { schemaVersion: 1, kind, ...fields, expression: draft.expression.trim(), radius,
      yaw: number(draft.yaw, -360, 360, '水平角'), pitch: number(draft.pitch, -90, 90, '仰角'),
      panX: number(draft.panX ?? 0, -4, 4, '水平平移'), panY: number(draft.panY ?? 0, -4, 4, '垂直平移'),
      equalScale: draft.equalScale === true,
      zoom: number(draft.zoom, 0.4, 4, '缩放'), slice: number(draft.slice, -limit, limit, '截面位置'),
      showSlice: draft.showSlice === true };
  }
  if (kind !== 'geometry' || !Array.isArray(draft.points) || draft.points.length !== 3) throw new TypeError('三角形需要三个顶点。');
  return { schemaVersion: 1, kind, points: draft.points.map(point), center: point(draft.center),
    radius: number(draft.radius, 0.001, 2e6, '视野半径'),
    medians: draft.medians === true, heights: draft.heights === true, circle: draft.circle === true };
}

// Cut partially defined cells back to a finite domain boundary (e.g. the
// equator of an upper hemisphere). A pole is not a finite boundary: require
// convergence in height as well as a bracket in the x,y domain.
function domainFace(ids,vertices,sample,r,span,edges) {
  const valid=ids.map(k=>Number.isFinite(vertices[k][2]));
  if (valid[0]===valid[2] && valid[1]===valid[3]) return;
  const boundary=(a,b)=>{
    const key=a+','+b;
    if (edges.has(key)) return edges.get(key);
    const [x,y,z]=vertices[a], [u,v]=vertices[b];
    let lo=0,hi=1,height=z,previous=z;
    for(let i=0;i<32;i++) {
      const t=(lo+hi)/2;
      const value=sample((x+t*(u-x))*r,(y+t*(v-y))*r);
      if (Number.isFinite(value)) { lo=t;height=value; }
      else hi=t;
      if (i===20) previous=height;
    }
    if (Math.abs(height-previous)>span*.002 || Math.abs(height-z)>span*.65) return;
    const index=lo<1e-8 ? a : vertices.push([x+lo*(u-x),y+lo*(v-y),height])-1;
    edges.set(key,index);
    return index;
  };
  const ring=new Set();
  for(let k=0;k<4;k++) {
    if (valid[k]) ring.add(ids[k]);
    const next=(k+1)%4;
    if (valid[k]!==valid[next]) {
      const vertex=valid[k]?boundary(ids[k],ids[next]):boundary(ids[next],ids[k]);
      if (vertex===undefined) return;
      ring.add(vertex);
    }
  }
  if (ring.size>=3) return [...ring];
}

export function sampleSurface(expression, r, steps = 48) {
  number(r, 0.001, 1e5, '范围半径');
  if (!Number.isInteger(steps) || steps < 8 || steps > 128) throw new RangeError('采样精度超出范围。');
  const evaluate = surfaceFormula(expression);
  const sample = (x, y) => {
    const z = evaluate(x, y);
    return Number.isFinite(z) && Math.abs(z) < 1e100 ? z : NaN;
  };
  let lo = Infinity, hi = -Infinity, holes = 0;
  const vertices = [], faces = [], stride = steps + 1;
  const coord = i => r * (2 * i / steps - 1);
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const z = sample(coord(i), coord(j));
      if (Number.isFinite(z)) { lo = Math.min(lo,z); hi = Math.max(hi,z); }
      vertices.push([2*i/steps-1, 2*j/steps-1, z]);
    }
  }
  const initialSpan=hi-lo || Math.max(1,Math.abs(hi)*.1);
  const edges=new Map(),boundaryFaces=[];
  for (let i=0; i<steps; i++) for (let j=0; j<steps; j++) {
    const k=i*stride+j;
    const ids=[k,k+stride,k+stride+1,k+1];
    const [a,b,c,d]=ids.map(n=>vertices[n][2]);
    if (!Number.isFinite(a+b+c+d)) {
      const ring=domainFace(ids,vertices,sample,r,initialSpan,edges);
      if (ring) {
        boundaryFaces.push(ring);
        for (const index of ring) {
          const z=vertices[index][2];
          lo=Math.min(lo,z);hi=Math.max(hi,z);
        }
      } else holes++;
      continue;
    }
    const mid=sample(coord(i+.5),coord(j+.5));
    // Skip cells containing a hole or an abrupt change through a pole.
    if (!Number.isFinite(mid) || Math.max(a,b,c,d)-Math.min(a,b,c,d) > initialSpan*.56 ||
        Math.abs(mid-(a+b+c+d)/4) > initialSpan*.19) { holes++; continue; }
    faces.push({ids,i,j,mid});
  }
  const span = hi - lo || Math.max(1, Math.abs(hi)*.1);
  const height = z => (z - lo) / span * 1.55 - (lo === hi ? 0 : .775);
  for(const ids of boundaryFaces) {
    const mid=ids.reduce((sum,k)=>sum+vertices[k][2],0)/ids.length;
    faces.push({ids,i:-1,j:-1,mid});
  }
  for (const face of faces) {
    const {ids,mid}=face;
    let dx=0,dy=0,area=0;
    for(let k=0;k<ids.length;k++) {
      const [x,y,z]=vertices[ids[k]], [u,v,w]=vertices[ids[(k+1)%ids.length]];
      dx+=(v-y)*(z+w-2*mid);
      dy+=(x-u)*(z+w-2*mid);
      area+=x*v-y*u;
    }
    dx*=1.55/span;dy*=1.55/span;
    face.level=lo===hi?.5:clamp((mid-lo)/span,0,1);
    face.light=(.8*area+dx*.4+dy*.3)/(Math.hypot(dx,dy,area)||1);
  }
  if (!faces.length) throw new RangeError('当前范围没有可绘制的曲面，请调整公式或范围。');
  return { worldVertices:vertices.map(([u,v,z])=>[u*r,v*r,z]), vertices: vertices.map(([u,v,z])=>[u,v,height(z)]), faces, holes, lo, hi, span, height, sample, r };
}

export function sectionLines(mesh, x) {
  const { r, sample, height, lo, hi, span } = mesh;
  const lines=[];
  let prev, line;
  for (let i=0; i<=192; i++) {
    const v=i/96-1, z=sample(x,r*v);
    if (!Number.isFinite(z) || z<lo-.02*span || z>hi+.02*span) { prev=undefined; continue; }
    if (prev===undefined || Math.abs(z-prev)>span*.25) { line=[]; lines.push(line); }
    line.push([x/r,v,height(z)]); prev=z;
  }
  return lines.filter(points=>points.length>1);
}

export const distance = (p,q) => Math.hypot(p[0]-q[0], p[1]-q[1]);
export function triangle(points) {
  const [a,b,c] = points;
  const [u,v] = [b[0]-a[0],b[1]-a[1]], [s,t] = [c[0]-a[0],c[1]-a[1]];
  const det=u*t-v*s;
  const sides=[distance(a,b),distance(b,c),distance(c,a)];
  const stats={ area: Math.abs(det)/2, perimeter: sides.reduce((x,y)=>x+y), sides };
  const magnitude=Math.max(...sides);
  if (Math.min(...sides) <= magnitude*1e-10 || Math.abs(det)<=1e-9*magnitude*magnitude) {
    return { ...stats, error: Math.min(...sides)===0 ? '顶点重合' : '三点共线或过于接近共线' };
  }
  const ox=((u*u+v*v)*t-(s*s+t*t)*v)/(2*det);
  const oy=((s*s+t*t)*u-(u*u+v*v)*s)/(2*det);
  const centers = { G:[a[0]+(u+s)/3,a[1]+(v+t)/3], O:[a[0]+ox,a[1]+oy],
    H:[a[0]+u+s-2*ox,a[1]+v+t-2*oy] };
  const edges = points.map((p,i)=>{
    const q=points[(i+1)%3],end=points[(i+2)%3];
    const dx=end[0]-q[0], dy=end[1]-q[1];
    const k=((p[0]-q[0])*dx+(p[1]-q[1])*dy)/(dx*dx+dy*dy);
    return { mid:[q[0]+dx/2,q[1]+dy/2], foot:[q[0]+k*dx,q[1]+k*dy],
      extension:k<0 ? q : k>1 ? end : null };
  });
  return { ...stats, centers, edges, radius:Math.hypot(ox,oy) };
}

// One scale for both axes. Keep the same framing on the board and in the editor.
export function planeView({ center:[cx,cy], radius }, w, h) {
  const scale=Math.min(w/2,h/2)*.91/radius;
  return { scale, toScreen: ([x,y])=>[w/2+(x-cx)*scale,h/2-(y-cy)*scale],
    toWorld: ([x,y])=>[round(cx+(x-w/2)/scale),round(cy-(y-h/2)/scale)] };
}
