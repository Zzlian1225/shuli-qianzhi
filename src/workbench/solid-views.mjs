// All sampling, clipping and area measurements use world coordinates. A mesh's
// display height may be rescaled independently and is never a physical length.
const directions = { xy: [0, 1, 2], xz: [0, 2, 1], yz: [1, 2, 0] };
const gridSize = 64;
const cutSize = 112;
const inside = (value, side) => Number.isFinite(value) ? value * side : -Infinity;
const length = ([low, high]) => high - low;
const at = (range, index, count) => range[0] + length(range) * (index / count);
const samples = new WeakMap();
const projections = new WeakMap();

// Reuse the underlying field when a slider moves a plane through a solid.
// The cache stores at most one sampling box per mesh, independent of the camera.
function volume(mesh, bounds) {
  const key = bounds.flat().join(',');
  const cached = samples.get(mesh);
  if (cached?.key === key) return cached.values;
  const n = gridSize;
  const values = new Float64Array((n + 1) ** 3);
  const [xs, ys, zs] = bounds.map(range => Array.from({ length:n+1 }, (_, i) => at(range, i, n)));
  let p = 0;
  for (const x of xs) for (const y of ys) {
    if (mesh.implicit) {
      for (const z of zs) values[p++] = mesh.field(x, y, z);
    } else {
      const height = mesh.sample(x, y);
      for (const z of zs) values[p++] = z - height;
    }
  }
  samples.set(mesh, { key, values });
  return values;
}

function displacement(plane, coords) {
  const [a, b, c] = plane.normal;
  return a * coords[0] + b * coords[1] + c * coords[2] - plane.offset;
}

// Refine the *2D* silhouette instead of allocating an eight times larger
// voxel cube. Smooth spans use a four point midpoint rule (exact for a
// quadratic). At creases, poles and box edges retain the original chord.
function refineGrid(field,n,value) {
  const stride=2*n+1, out=new Float64Array(stride**2);
  function midpoint(i,step,k) {
    const a=out[i],b=out[i+step];
    const chord=(a+b)/2;
    if (Number.isFinite(a)!==Number.isFinite(b)) {
      const p=i+step/2;
      return value(p%stride,Math.floor(p/stride));
    }
    if (k===0 || k===n-1) return chord;
    const left=out[i-step]-2*a+b, right=a-2*b+out[i+2*step];
    if (!Number.isFinite(left+right) && Number.isFinite(chord)) {
      const p=i+step/2;
      return value(p%stride,Math.floor(p/stride));
    }
    if (!Number.isFinite(left+right) || Math.abs(left-right)>.25*Math.abs(left+right)) return chord;
    return chord-(left+right)/16;
  }
  for(let j=0;j<=n;j++) {
    const row=j*2*stride;
    for(let i=0;i<=n;i++) out[row+2*i]=field[j*(n+1)+i];
    for(let i=0;i<n;i++)out[row+2*i+1]=midpoint(row+2*i,2,i);
  }
  for(let j=0;j<n;j++)for(let i=0;i<stride;i++) {
    const p=j*2*stride+i;
    out[p+stride]=midpoint(p,2*stride,j);
  }
  return out;
}

// Orthographic projection asks whether *one point on a ray* is in both
// half-solids. Intersecting two projected silhouettes would give false positives.
// With linearly sampled margins, max_t min(F(t), G(t)) can also occur between
// samples where the limiting field switches. Check that crossing for thin cuts.
function project(first, second, name, { mesh, bounds, primarySide, secondarySide, plane, clipPlane, cache }) {
  const [u,v,w] = directions[name];
  const n = gridSize, stride = n + 1, steps = [stride * stride, stride, 1];
  const field = new Float64Array(stride * stride);
  const map = (i, j) => {
    const point = [0, 0, 0];
    point[u] = at(bounds[u], i, n);
    point[v] = at(bounds[v], j, n);
    return point;
  };
  const cut = !second && clipPlane && plane;
  const key=name+','+primarySide+','+secondarySide;
  if (!cut && cache.has(key)) return cache.get(key);
  const slope = cut ? plane.normal[w] * length(bounds[w]) / n : 0;
  function ray(i, j) {
    const x = Math.floor(i), y = Math.floor(j);
    let p = x * steps[u] + y * steps[v];
    // During silhouette refinement exactly one of i, j is fractional.
    const weight = (i-x) + (j-y), next = i > x ? steps[u] : steps[v];
    const base = cut ? displacement(plane, map(i,j)) + plane.normal[w] * bounds[w][0] : 0;
    const start=p;
    let best = -Infinity, a = -Infinity, b = -Infinity, peak=start;
    const sample=(field,p)=>{
      const f=field[p];
      if (!weight) return f;
      const g=field[p+next],chord=f*(1-weight)+g*weight;
      const k=i>x?x:y;
      if (!k || k===n-1) return chord;
      const left=field[p-next]-2*f+g,right=f-2*g+field[p+next*2];
      if (!Number.isFinite(left+right) || Math.abs(left-right)>.25*Math.abs(left+right)) return chord;
      return chord-(left+right)*weight*(1-weight)*.25;
    };
    for (let k = 0; k <= n; k++, p += steps[w]) {
      const f = inside(sample(first,p), primarySide);
      if (!second && !cut) {
        if (f>best) { best=f;peak=p; }
        continue;
      }
      const g = second
        ? inside(sample(second,p), secondarySide)
        : (base + k * slope) * secondarySide;
      best = Math.max(best, Math.min(f, g));
      if ((a < b) !== (f < g) && Number.isFinite(a + b + f + g)) {
        const t = (a - b) / ((a - b) - (f - g));
        best = Math.max(best, a + t * (f - a));
      }
      a = f;
      b = g;
    }
    // A tangent ray usually peaks between samples. Fit its local extremum,
    // retaining exact linear runs and never extrapolating outside the box.
    if (!second && !cut && peak>start && peak<start+n*steps[w]) {
      const left=first[peak-steps[w]]*primarySide,right=first[peak+steps[w]]*primarySide;
      const curvature=(best-left)+(best-right);
      if (curvature>0 && Number.isFinite(curvature) && right!==left) {
        const t=(peak-start)/steps[w]+(right-left)/curvature*.5;
        const point=map(i,j);
        point[w]=at(bounds[w],t,n);
        const f=mesh.implicit?mesh.field(...point):point[2]-mesh.sample(point[0],point[1]);
        best=Math.max(best,inside(f,primarySide));
      }
    }
    return best;
  }
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    field[j * stride + i] = ray(i,j);
  }
  const area=length(bounds[u])*length(bounds[v]);
  // A graph such as z = sqrt(1-x²-y²) has no data outside the unit disk.
  // Refine its actual domain edge instead of losing one cell to the last
  // valid sample. The height field is monotonic along a vertical ray.
  function domainRay(i,j) {
    const p=map(i/2,j/2);
    if (!mesh.implicit && w===2) {
      return inside(bounds[2][primarySide>0?1:0]-mesh.sample(p[0],p[1]),primarySide);
    }
    let best=-Infinity;
    for(let k=0;k<=n;k++) {
      p[w]=at(bounds[w],k,n);
      const f=mesh.implicit?mesh.field(...p):p[2]-mesh.sample(p[0],p[1]);
      best=Math.max(best,inside(f,primarySide));
    }
    return best;
  }
  const result=cut || second ? region(field,n,map,area,ray)
    : region(refineGrid(field,n,domainRay),2*n,(i,j)=>map(i/2,j/2),area,null,domainRay);
  const view={ plane:name, ...result };
  if (!cut) cache.set(key,view);
  return view;
}

function slice(mesh, other, { bounds, primarySide, secondarySide, plane }) {
  const { normal, offset } = plane;
  // Solve for the coordinate with greatest variation across the box. This
  // handles vertical planes as well as z = f(x,y), even on anisotropic axes.
  const spans = normal.map((a,i) => Math.abs(a) * length(bounds[i]));
  const w = spans.indexOf(Math.max(...spans)), u = (w + 1) % 3, v = (w + 2) % 3;
  const n = cutSize, field = new Float64Array((n + 1) ** 2);
  const map = (i,j) => {
    const point = [0,0,0];
    point[u] = at(bounds[u], i, n);
    point[v] = at(bounds[v], j, n);
    point[w] = (offset - normal[u] * point[u] - normal[v] * point[v]) / normal[w];
    return point;
  };
  const margin = (m, [x,y,z], side) => inside(m.implicit ? m.field(x,y,z) : z - m.sample(x,y), side);
  const [lo, hi] = bounds[w];
  const value = (i, j) => {
    const p = map(i, j);
    const box = Math.min(p[w] - lo, hi - p[w]);
    if (box < 0) return box;
    const a = margin(mesh, p, primarySide);
    const b = other ? margin(other, p, secondarySide) : Infinity;
    return Math.min(a, b);
  };
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    field[j * (n + 1) + i] = value(i,j);
  }
  // Surface area = projected area / |cos(angle to the coordinate plane)|.
  return region(field, n, map, length(bounds[u]) * length(bounds[v]) / Math.abs(normal[w]), value);
}

// Marching squares with filled interiors. Join full cells into rectangles and
// keep boundary cells separate so a region may have multiple islands or holes.
function region(field, n, map, boxArea, value, domain) {
  const stride = n + 1, polygons = [], outline = [];
  let area = 0;
  const line = (p,q) => {
    if (p[0] !== q[0] || p[1] !== q[1]) outline.push([map(...p), map(...q)]);
  };
  function fill(points) {
    let twice = 0;
    for (let k = 0; k < points.length; k++) {
      const p = points[k], q = points[(k + 1) % points.length];
      twice += p[0] * q[1] - p[1] * q[0];
    }
    if (twice <= 1e-10) return;
    area += twice / 2;
    polygons.push(points.filter(([x,y],i) => {
      const prev = points[i === 0 ? points.length - 1 : i - 1];
      return x !== prev[0] || y !== prev[1];
    }).map(p => map(...p)));
  }
  const crossing = ([x,y], [a,b], f, g) => {
    let t = !Number.isFinite(f) ? 1 : !Number.isFinite(g) ? 0 : f / (f - g);
    // Near a boundary the active constraint may change inside a cell. Refine
    // only crossing edges, keeping the endpoint on the valid side of a pole.
    const evaluate=(!Number.isFinite(f) || !Number.isFinite(g)) && domain ? domain : value;
    if (evaluate) {
      let low = f >= 0 ? 0 : 1, high = 1 - low;
      for (let step = 0; step < 10; step++) {
        const mid = (low + high) / 2;
        if (evaluate(x + mid * (a - x), y + mid * (b - y)) >= 0) low = mid;
        else high = mid;
      }
      t = low;
    }
    return [x + t * (a - x), y + t * (b - y)];
  };
  for (let j = 0; j < n; j++) {
    let run = -1;
    for (let i = 0; i <= n; i++) {
      const k = j * stride + i;
      const values = [field[k], field[k+1], field[k+stride+1], field[k+stride]];
      if (i < n && values.every(f => f >= 0)) {
        if (run < 0) run = i;
        continue;
      }
      if (run >= 0) {
        fill([[run,j],[i,j],[i,j+1],[run,j+1]]);
        run = -1;
      }
      if (i === n || values.every(f => f < 0)) continue;
      const corners = [[i,j],[i+1,j],[i+1,j+1],[i,j+1]];
      const polygon = [], exits = [];
      for (let e = 0; e < 4; e++) {
        const next = (e + 1) % 4, f = values[e], g = values[next];
        if (f >= 0) polygon.push(corners[e]);
        if ((f < 0) === (g < 0)) continue;
        if (f >= 0) exits.push(polygon.length);
        polygon.push(crossing(corners[e], corners[next], f, g));
      }
      if (exits.length === 2 && values[0] + values[1] + values[2] + values[3] < 0) {
        // Two disjoint corner triangles across a saddle.
        for (const e of exits) {
          const start = polygon[(e + 4) % 6];
          fill([start,polygon[e-1],polygon[e]]);
          line(polygon[e],start);
        }
      } else {
        fill(polygon);
        for (const e of exits) line(polygon[e],polygon[(e + 1) % polygon.length]);
      }
    }
  }
  // Parts of the silhouette may coincide with the boundary of the view box.
  if (area) for (const [x,y,dx,dy] of [[0,0,1,0],[n,0,0,1],[n,n,-1,0],[0,n,0,-1]]) {
    const point = k => [x + k * dx, y + k * dy];
    const sample = k => field[(y + k * dy) * stride + x + k * dx];
    let start = sample(0) >= 0 ? point(0) : null;
    for (let k = 0; k < n; k++) {
      const f = sample(k), g = sample(k + 1);
      if ((f < 0) === (g < 0)) continue;
      const p = crossing(point(k), point(k+1), f, g);
      if (start) { line(start,p); start = null; }
      else start = p;
    }
    if (start) line(start,point(n));
  }
  return { polygons, outline:area ? outline : [], area:area / (n*n) * boxArea };
}

export function solidViews(mesh, other, options) {
  const { bounds, planes = [], plane } = options;
  if (!Array.isArray(bounds) || bounds.length !== 3 ||
      bounds.some(range => !Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || !(length(range) > 0)))
    throw new RangeError('需要三个有限的坐标范围。');
  const config = { primarySide:-1, secondarySide:-1, ...options, mesh };
  if (plane) {
    const { normal, offset } = plane;
    const norm = Math.hypot(...normal);
    if (normal.length !== 3 || !norm || !Number.isFinite(norm) || !Number.isFinite(offset))
      throw new RangeError('需要有限的截面位置和非零法向量。');
    config.plane = { normal:normal.map(v => v / norm), offset:offset / norm };
  }
  const section = plane ? slice(mesh, other, config) : null;
  const selected = [...new Set(planes)].filter(name => Object.hasOwn(directions, name));
  if (!selected.length) return { views:[], section };
  const first = volume(mesh, bounds), second = other ? volume(other, bounds) : null;
  // Plane movements leave untrimmed and two-surface shadows unchanged.
  // Retain just the most recent partner to avoid holding obsolete meshes.
  let record=projections.get(first);
  if (!record || record.second!==second) {
    record={second,cache:new Map()};
    projections.set(first,record);
  }
  config.cache=record.cache;
  return { views:selected.map(name => project(first, second, name, config)), section };
}
