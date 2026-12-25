// Section coordinates are in the units of the equations. The camera and the
// independent display scale of explicit surfaces do not enter the calculation.
const axes = [0, 1, 2];
const lerp = (a, b, t) => a.map((x, d) => x + t * (b[d] - x));
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const finite = p => p && p.every(Number.isFinite);
const span = range => range[1] - range[0];
const at = (range, t) => range[0] + t * span(range);
const fieldOf = mesh => mesh.implicit ? mesh.field : (x,y,z) => z - mesh.sample(x,y);

// Use a typical field value off the cut for round-off comparisons. A single
// sample next to a pole can be many orders of magnitude larger than the rest.
function fieldScale(mesh) {
  const samples=[];
  for (let i=0;i<19;i++) {
    const x=mesh.r*(i-9)/10, y=mesh.r*((i*7)%19-9)/10, z=mesh.r*((i*11)%19-9)/10;
    const value=mesh.implicit ? mesh.field(x,y,z) : mesh.sample(x,y);
    if (Number.isFinite(value)) samples.push(Math.abs(value));
  }
  samples.sort((a,b)=>a-b);
  return samples[samples.length>>1] || 0;
}

function checkBounds(bounds) {
  if (!Array.isArray(bounds) || bounds.length !== 3 ||
      !bounds.every(range => Array.isArray(range) && range.length === 2 && finite(range) && span(range)>0)) {
    throw new RangeError('请设置有效的三维显示范围。');
  }
}

// Clip segments against the six sides of the viewing box and join them using
// shared endpoints. This keeps disconnected loops separate in projected views.
function polylines(bounds) {
  const points = new Map(), ends = [];
  const vertex = p => {
    const key = p.map((x,i) => Math.round((x-bounds[i][0])/span(bounds[i])*1e8)).join(',');
    if (!points.has(key)) points.set(key, { p, neighbors:new Set() });
    return points.get(key);
  };
  function add(a,b) {
    if (!finite(a) || !finite(b)) return;
    let start=0, end=1;
    for (const d of axes) {
      const [lo,hi]=bounds[d], delta=b[d]-a[d];
      if (!delta) {
        if (a[d]<lo-(hi-lo)*1e-10 || a[d]>hi+(hi-lo)*1e-10) return;
      } else {
        const first=(lo-a[d])/delta, last=(hi-a[d])/delta;
        start=Math.max(start,Math.min(first,last));
        end=Math.min(end,Math.max(first,last));
        if (start>=end) return;
      }
    }
    const u=vertex(start ? lerp(a,b,start) : a), v=vertex(end<1 ? lerp(a,b,end) : b);
    if (u===v) return;
    u.neighbors.add(v);
    v.neighbors.add(u);
  }
  function finish() {
    const lines=[];
    for (const v of points.values()) if (v.neighbors.size===1) ends.push(v);
    for (const v of [...ends,...points.values()]) {
      while (v.neighbors.size) {
        let current=v, prev;
        const line=[v.p];
        while (current.neighbors.size) {
          let next = current.neighbors.values().next().value;
          // At a saddle keep following the straightest continuation.
          if (prev && current.neighbors.size>1) {
            const incoming=current.p.map((x,i)=>x-prev.p[i]);
            let best=-Infinity;
            for (const q of current.neighbors) {
              const out=q.p.map((x,i)=>x-current.p[i]);
              const alignment=dot(incoming,out)/Math.hypot(...out);
              if (alignment>best) { next=q; best=alignment; }
            }
          }
          current.neighbors.delete(next);
          next.neighbors.delete(current);
          prev=current; current=next;
          line.push(next.p);
          if (next===v) break;
        }
        lines.push(line);
      }
    }
    return lines;
  }
  return { add, finish };
}

// A sign change may also be a pole. Only accept a candidate whose original
// residual actually falls towards zero, even at a discontinuity of a formula.
function root(a,b,point,evaluate,touch) {
  const scale=Math.max(Math.abs(a),Math.abs(b));
  if ((a<0)===(b<0)) {
    if (!touch) return;
    // A double root does not switch sign (sphere tangent to a cylinder).
    // Fit an extremum, then test the real equation at the fitted point.
    const m=point(.5), middle=m && evaluate(...m);
    const twice=a-2*middle+b;
    if (!Number.isFinite(middle) || !twice) return;
    let t=.5+(a-b)/(4*twice);
    if (!(t>0 && t<1)) return;
    for (let k=0;k<4;k++) {
      const p=point(t), f=p && evaluate(...p);
      if (!Number.isFinite(f)) return;
      if (Math.abs(f)<=scale*1e-9) return p;
      const h=Math.min(.05, t, 1-t) * .2**k;
      const l=point(t-h), r=point(t+h);
      if (!l || !r) return;
      const fl=evaluate(...l), fr=evaluate(...r);
      t+=.5*h*(fl-fr)/(fl-2*f+fr);
      if (!(t>0 && t<1)) return;
    }
    return;
  }
  let u=0,v=1;
  for(let k=0;k<42;k++) {
    const t=(k%2===1) ? (u+v)/2 : u+(v-u)*a/(a-b);
    const p=point(t), f=p && evaluate(...p);
    if (!Number.isFinite(f)) return;
    if (Math.abs(f)<=scale*1e-9 && Math.abs(f)<=Math.min(Math.abs(a),Math.abs(b))) return p;
    if ((f<0)===(a<0)) { u=t; a=f; } else { v=t; b=f; }
  }
}

// March a quadrilateral chart, sampling each shared edge just once. The chart
// may be a plane, a function's x/y domain or the net of an implicit surface.
function contours(vertices, faces, refine, evaluate, bounds, tolerance=0) {
  const result=polylines(bounds), cache=new Map();
  const values=vertices.map(p=>finite(p) ? evaluate(...p) : NaN);
  let min=Infinity, max=-Infinity;
  for (const f of values) if (Number.isFinite(f)) {
    max=Math.max(max,f); min=Math.min(min,f);
  }
  if (min===Infinity) return {lines:[]};
  if (min>=-tolerance && max<=tolerance) return {lines:[],coincident:true};
  const zero=tolerance;
  const touch=min>=-zero || max<=zero;
  for (let i=0;i<values.length;i++) if (Math.abs(values[i])<=zero) values[i]=0;
  const oneEdge=(i,j)=>{
    const key=Math.min(i,j)*vertices.length+Math.max(i,j);
    if (!cache.has(key)) {
      const point=t=>refine(lerp(vertices[i],vertices[j],t));
      cache.set(key,root(values[i],values[j],point,evaluate,touch));
    }
    return cache.get(key);
  };
  for (const {ids} of faces) {
    const [a,b,c,d]=ids;
    const lo=Math.min(values[a],values[b],values[c],values[d]);
    const hi=Math.max(values[a],values[b],values[c],values[d]);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
    if ((lo>0 || hi<0) && !touch) continue;
    const hits=[];
    let aligned=false;
    for(let k=0;k<4;k++) {
      const i=ids[k], j=ids[(k+1)%4];
      if (values[i]===0) {
        hits.push(vertices[i]);
        if (values[j]===0) {
          const mid=refine(lerp(vertices[i],vertices[j],.5));
          if (mid && Math.abs(evaluate(...mid))<=zero) {
            aligned=true;
            result.add(vertices[i],vertices[j]);
          }
        }
      } else if (values[j]!==0) {
        const p=oneEdge(i,j);
        if (p) hits.push(p);
      }
    }
    if (aligned) continue;
    if (hits.length===4) {
      const center=refine(lerp(vertices[a],vertices[c],.5));
      if (!center) continue;
      const f=evaluate(...center);
      if (!Number.isFinite(f)) continue;
      if (Math.abs(f)<=zero) {
        for (const p of hits) result.add(p,center);
        continue;
      }
      if ((f<0)!==(values[a]<0)) hits.push(hits.shift());
      result.add(hits[2],hits[3]);
    }
    if (hits.length===2 || hits.length===4) result.add(hits[0],hits[1]);
  }
  return {lines:result.finish()};
}

const resolution=112;
const cells=[];
for (let j=0;j<resolution;j++) for(let i=0;i<resolution;i++){
  const a=j*(resolution+1)+i, b=a+resolution+1;
  cells.push({ids:[a,a+1,b+1,b]});
}
function chart(u,v,bounds,refine,evaluate,tolerance) {
  const vertices=[];
  for(let j=0;j<=resolution;j++)for(let i=0;i<=resolution;i++){
    const p=[0,0,0];
    p[u]=at(bounds[u],i/resolution);
    p[v]=at(bounds[v],j/resolution);
    vertices.push(refine(p));
  }
  return contours(vertices,cells,refine,evaluate,bounds,tolerance);
}

// Clip a parametric rectangle by the two remaining sides of the box.
function clippedPlane(u,v,w,bounds,refine) {
  let points=[[0,0],[1,0],[1,1],[0,1]].map(([i,j])=>{
    const p=[0,0,0];
    p[u]=bounds[u][i]; p[v]=bounds[v][j];
    return refine(p);
  });
  for (const sign of [1,-1]) {
    const h=bounds[w][sign===1?0:1], old=points;
    points=[];
    old.forEach((a,k)=>{
      const b=old[(k+1)%old.length];
      if ((a[w]-h)*sign>=0) points.push(a);
      if ((a[w]-h)*(b[w]-h)<0) points.push(lerp(a,b,(h-a[w])/(b[w]-a[w])));
    });
  }
  return points;
}

function cuttingChart(normal,offset,bounds) {
  checkBounds(bounds);
  if (!Array.isArray(normal) || normal.length!==3 || !finite(normal) ||
      !normal.some(n=>n!==0) || !Number.isFinite(offset)) throw new RangeError('请填写有效的平面法向量和位置。');
  // Solve for the best-conditioned coordinate in the plotted box. This also
  // handles planes parallel to any coordinate plane without dividing by zero.
  const weights=normal.map((x,i)=>Math.abs(x)*span(bounds[i]));
  const w=weights.indexOf(Math.max(...weights)), u=(w+1)%3, v=(w+2)%3;
  const refine=p=>{
    p[w]=(offset-normal[u]*p[u]-normal[v]*p[v])/normal[w];
    return p;
  };
  return {u,v,refine,polygon:clippedPlane(u,v,w,bounds,refine)};
}

export function planePolygon(normal,offset,bounds) {
  return cuttingChart(normal,offset,bounds).polygon;
}

export function planeSection(mesh,normal,offset,bounds) {
  const {u,v,refine,polygon}=cuttingChart(normal,offset,bounds);
  if (polygon.length<3) return {polygon:[],lines:[]};
  const cut=chart(u,v,bounds,refine,fieldOf(mesh),fieldScale(mesh)*Number.EPSILON*32);
  return { polygon, ...cut };
}

// A surface-net vertex is an average of edge crossings, not generally a root.
// Project it (and subsequent interpolants) back onto the actual level set
// using Newton steps along its normal, rejecting singular or remote branches.
function implicitChart(mesh,other,bounds) {
  const {field,r,faces}=mesh, evaluate=fieldOf(other);
  const h=r*1e-6;
  const refine=p=>{
    const [x,y,z]=p;
    for(let k=0;k<6;k++) {
      const [i,j,l]=p, f=field(i,j,l);
      if (!Number.isFinite(f)) return;
      if (f===0) return p;
      const g=[field(i+h,j,l)-field(i-h,j,l),field(i,j+h,l)-field(i,j-h,l),field(i,j,l+h)-field(i,j,l-h)];
      const factor=2*h*f/dot(g,g);
      if (!Number.isFinite(factor)) return;
      for(const d of axes) p[d]-=factor*g[d];
      if (Math.hypot(x-p[0],y-p[1],z-p[2])>.16*r) return;
      if (Math.abs(factor)*Math.sqrt(dot(g,g))<1e-12*r) return p;
    }
  };
  const scale=fieldScale(other);
  const vertices=mesh.vertices.map(point=>refine(point.map(x=>x*r)));
  // The net's vertices sit between sampling planes. A pair of very close
  // intersection rings can sit on opposite sides of the middle of a face
  // without a single vertex between them. Re-sample those midpoints, with
  // shared edges, and include face centres for crossings such as Viviani's.
  if (faces.length>6000) return contours(vertices,faces,refine,evaluate,bounds,scale*1e-12);
  const mids=new Map(), subfaces=[];
  const mid=(a,b)=>{
    if (!vertices[a] || !vertices[b]) return -1;
    const key=Math.min(a,b)*mesh.vertices.length+Math.max(a,b);
    if (!mids.has(key)) mids.set(key,vertices.push(refine(lerp(vertices[a],vertices[b],.5)))-1);
    return mids.get(key);
  };
  for(const {ids} of faces) {
    if (!ids.every(i=>vertices[i])) continue;
    const center=vertices.push(refine(axes.map(d=>ids.reduce((sum,i)=>sum+vertices[i][d],0)/4)))-1;
    const edges=ids.map((i,k)=>mid(i,ids[(k+1)%4]));
    for (let k=0;k<4;k++) subfaces.push({ids:[ids[k],edges[k],center,edges[(k+3)%4]]});
  }
  return contours(vertices,subfaces,refine,evaluate,bounds,scale*1e-12);
}

export function surfaceIntersection(mesh,other,bounds) {
  checkBounds(bounds);
  if (mesh.implicit && other.implicit) return implicitChart(mesh,other,bounds);
  const base=mesh.implicit ? other : mesh;
  const second=mesh.implicit ? mesh : other;
  return chart(0,1,bounds,p=>{
    p[2]=base.sample(p[0],p[1]);
    return p;
  },fieldOf(second),fieldScale(second)*Number.EPSILON*32);
}
