import { compileMathExpression, compileSurfaceExpression } from '../magic-notebook/tools/function-sampler.mjs';
import { normalizeFunctionInput } from './math-assets.mjs';
import { planeSection } from './section-curves.mjs';

const span = pair => pair[1] - pair[0];
const validPair = p => Array.isArray(p) && p.length === 2 && p.every(x => Number.isFinite(x) && Math.abs(x) <= 1e6);
const interpolate = (a,b,t) => a + t*(b-a);
const complexityError = () => new RangeError('曲线过于密集，请缩小坐标范围。');

// Reuse the plotter's expression grammar. Never evaluate equations as code.
function equation(raw, index) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length>240) throw new SyntaxError('每条曲线需要 1 至 240 个字符。');
  const expression=raw.trim();
  const text=expression.replace(/^f\s*\(\s*x\s*\)\s*=/i, 'y=').replace(/^f\s*\(\s*x\s*,\s*y\s*\)\s*=/i, '');
  const [left,right,extra]=text.split('=').map(s=>s.trim());
  try {
    if (!left || right==='' || extra!==undefined) throw new SyntaxError();
    const body = right===undefined ? left : /^y$/i.test(left) ? right : null;
    if (body && !/y/i.test(body)) {
      return { expression, explicit:true, evaluate:compileMathExpression(normalizeFunctionInput(body)) };
    }
    const side = s => compileSurfaceExpression(normalizeFunctionInput(s)
      .replace(/(\d|\)|[xy])(?=[xy])/gi,'$1*').replace(/y(?=\()/gi,'y*'));
    const a=side(left), b=side(right ?? '0');
    return { expression, explicit:false, evaluate:(x,y)=>a(x,y)-b(x,y) };
  } catch {
    throw new SyntaxError(`请检查第 ${index+1} 条曲线，例如 y=x² 或 x²+y²=1。`);
  }
}

// A sign change at a pole is not a root. Require a small actual residual.
function crossing(f,a,b,fa,fb) {
  if (fa===0) return a;
  if (fb===0) return b;
  const tolerance=Math.max(Math.abs(fa),Math.abs(fb))*1e-10;
  for(let i=0;i<52;i++) {
    const x=(a+b)/2, y=f(x);
    if (!Number.isFinite(y)) return;
    if (Math.abs(y)<=tolerance && Math.abs(y)<=Math.min(Math.abs(fa),Math.abs(fb))) return x;
    if ((y<0)===(fa<0)) { a=x; fa=y; } else b=x;
  }
}

// Include shared tangencies in the sample grid. Merely intersecting the
// chords would leave a narrow passage between two tangent branches.
function explicitGrid(functions,[x0,x1]) {
  const xs=Array.from({length:1025},(_,i)=>i===1024?x1:interpolate(x0,x1,i/1024));
  const knots=new Set(xs);
  if(x0<0 && x1>0) knots.add(0);
  const curves=functions.filter(c=>c.explicit).map(c=>c.evaluate);
  for(let i=0;i<curves.length;i++) for(let j=0;j<i;j++) {
    const gap=x=>curves[i](x)-curves[j](x);
    const ys=xs.map(gap);
    for(let k=1;k<xs.length-1;k++) {
      const u=ys[k-1],v=ys[k],w=ys[k+1];
      if (!v || (u<0)!==(v<0) || (w<0)!==(v<0) || !Number.isFinite(u+v+w)) continue;
      if (Math.abs(v)>Math.abs(u) || Math.abs(v)>=Math.abs(w)) continue;
      let a=xs[k-1], b=xs[k+1];
      for(let step=0;step<50;step++) {
        const l=interpolate(a,b,1/3), r=interpolate(a,b,2/3);
        if(Math.abs(gap(l))>Math.abs(gap(r))) a=l; else b=r;
      }
      const x=(a+b)/2;
      if(Math.abs(gap(x))<1e-8*Math.max(Math.abs(u),Math.abs(w))) knots.add(x);
    }
  }
  return [...knots].sort((a,b)=>a-b);
}

function explicitPaths(f, [[x0],[y0,y1]],xs) {
  const paths=[];
  let path=[], broken=false;
  const flush=()=>{ if(path.length>1) paths.push(path); path=[]; };
  // Refine bends and the endpoint of a real branch. Otherwise a shifted
  // square root can stop a pixel short of the x-axis and leak through it.
  const samples=[];
  function sample(a,u,b,v,depth=0) {
    if (samples.length>12000) throw complexityError();
    const fa=Number.isFinite(u), fb=Number.isFinite(v);
    if (fa!==fb && depth<9) {
      let l=fa?a:b, r=fa?b:a;
      for(let i=0;i<55;i++) {
        const m=(l+r)/2;
        if(m===l || m===r) break;
        if(Number.isFinite(f(m))) l=m; else r=m;
      }
      if (l!==a && l!==b) {
        if(fa) sample(a,u,l,f(l),depth+1);
        else { samples.push([l,f(l)]); sample(l,f(l),b,v,depth+1); return; }
      }
    } else if(fa && fb && depth<8 && Math.max(u,v)>=y0 && Math.min(u,v)<=y1) {
      const m=(a+b)/2, z=f(m);
      if (m!==a && m!==b && (!Number.isFinite(z) || Math.abs((u+v)/2-z)>(y1-y0)*1e-5)) {
        sample(a,u,m,z,depth+1);
        sample(m,z,b,v,depth+1);
        return;
      }
    }
    samples.push([b,v]);
  }
  samples.push([x0,f(x0)]);
  for(let i=1;i<xs.length;i++) sample(xs[i-1],samples.at(-1)[1],xs[i],f(xs[i]));
  let a=x0, u=f(a);
  for (const [b,v] of samples) {
    if (!Number.isFinite(v) || !Number.isFinite(u)) {
      broken=true;
      flush();
    } else if (a!==b) {
      const borders = (v>u ? [y0,y1] : [y1,y0]).filter(y=>Math.min(u,v)<y && Math.max(u,v)>y);
      const hits=borders.map(y=>[crossing(x=>f(x)-y,a,b,u-y,v-y),y]);
      if (hits.some(([x])=>x===undefined)) { broken=true; flush(); }
      else path.push(...hits);
    }
    if (v>=y0 && v<=y1) path.push([b,v]);
    else flush();
    a=b; u=v;
  }
  flush();
  return { paths, broken };
}

// Intersect an implicit cylinder F(x,y)=0 with the z=0 plane. Refine its
// chords along the local gradient so close-ups and exports share one outline.
function implicitPaths(f,bounds) {
  let broken=false;
  const [dx,dy]=bounds.map(span);
  const mesh={implicit:true,field:(x,y)=>{
    const value=f(x,y);
    if (!Number.isFinite(value) && x>=bounds[0][0] && x<=bounds[0][1] && y>=bounds[1][0] && y<=bounds[1][1]) broken=true;
    return value;
  },r:Math.max(dx,dy)/2};
  const {lines,coincident}=planeSection(mesh,[0,0,1],0,[...bounds,[-1,1]]);
  if (coincident) throw new RangeError('方程在当前范围内恒成立，请检查曲线。');
  let budget=18000;
  function append(path,a,b,depth) {
    if (--budget<0) throw complexityError();
    if (depth>0) {
      const mx=(a[0]+b[0])/2, my=(a[1]+b[1])/2;
      let x=mx,y=my;
      const h=1e-6;
      for(let j=0;j<5;j++) {
        const z=f(x,y);
        if(z===0) break;
        const gx=(f(x+h*dx,y)-f(x-h*dx,y))/(2*h);
        const gy=(f(x,y+h*dy)-f(x,y-h*dy))/(2*h);
        const k=z/(gx*gx+gy*gy);
        if(!Number.isFinite(k)) break;
        x-=dx*gx*k; y-=dy*gy*k;
        if (k*k*(gx*gx+gy*gy)<1e-20) break;
      }
      const move=Math.hypot((x-mx)/dx,(y-my)/dy);
      if (move>3e-6 && move<.5*Math.hypot((a[0]-b[0])/dx,(a[1]-b[1])/dy)
          && x>=bounds[0][0] && x<=bounds[0][1] && y>=bounds[1][0] && y<=bounds[1][1]) {
        append(path,a,[x,y],depth-1);
        append(path,[x,y],b,depth-1);
        return;
      }
    }
    path.push(b);
  }
  const paths=lines.map(line=>{
    const path=[line[0].slice(0,2)];
    for(let i=1;i<line.length;i++) append(path,path.at(-1),line[i].slice(0,2),5);
    return path;
  });
  return {paths,broken};
}

const cross=(ax,ay,bx,by)=>ax*by-ay*bx;
const eps=1e-9;

// Split the segments at every crossing, including self-intersections and
// overlapping straight edges. All tolerances here are relative to the view.
function split(a,b) {
  const dx=b.x-a.x, dy=b.y-a.y;
  const d=cross(a.u,a.v,b.u,b.v);
  const da=cross(dx,dy,b.u,b.v), db=cross(dx,dy,a.u,a.v);
  if (Math.abs(d)>1e-13*a.len*b.len) {
    const t=da/d, s=db/d;
    if (t>=-eps && t<=1+eps && s>=-eps && s<=1+eps) {
      if(t>eps && t<1-eps) a.cuts.push(t);
      if(s>eps && s<1-eps) b.cuts.push(s);
    }
  } else if (Math.abs(db)<eps*a.len) {
    const cut=(e,x,y)=>{
      const t=(e.u*x+e.v*y)/(e.len*e.len);
      if(t>eps && t<1-eps) e.cuts.push(t);
    };
    cut(a,dx,dy); cut(a,dx+b.u,dy+b.v);
    cut(b,-dx,-dy); cut(b,-dx+a.u,-dy+a.v);
  }
}

function inside(loop,x,y) {
  let odd=false;
  for (const {from:a,to:b} of loop.edges) {
    if ((a.y>y)!==(b.y>y) && x<a.x+(b.x-a.x)*(y-a.y)/(b.y-a.y)) odd=!odd;
  }
  return odd;
}

// Walk the left side of each directed edge to get actual connected cells.
// Tests on the sign of each equation alone cannot separate disconnected
// lobes. The surrounding rectangle also turns clipped cells into closed rings.
function cells(curves,bounds) {
  const [[x0],[y0]]=bounds,[dx,dy]=bounds.map(span);
  const normalize=([x,y])=>[(x-x0)/dx,(y-y0)/dy];
  const world=p=>[x0+p.x*dx,y0+p.y*dy];
  const segments=[];
  function line(points,border=false) {
    let [x,y]=points[0];
    for(let i=1;i<points.length;i++) {
      const [tx,ty]=points[i], u=tx-x, v=ty-y, len=Math.hypot(u,v);
      if(len>eps) segments.push({x,y,u,v,len,border,cuts:[0,1],
        left:Math.min(x,tx),right:Math.max(x,tx),low:Math.min(y,ty),high:Math.max(y,ty)});
      x=tx; y=ty;
    }
  }
  line([[0,0],[1,0],[1,1],[0,1],[0,0]],true);
  for (const c of curves) for (const path of c.paths) line(path.map(normalize));
  segments.sort((a,b)=>a.left-b.left);
  let checks=0;
  for(let i=0;i<segments.length;i++) {
    const a=segments[i];
    for(let j=i+1;j<segments.length;j++) {
      const b=segments[j];
      if (b.left>a.right+eps) break;
      if (++checks>2e6) throw complexityError();
      if (a.low<=b.high+eps && b.low<=a.high+eps) split(a,b);
    }
  }
  const vertices=new Map(),edges=[];
  function vertex(x,y) {
    const key=Math.round(x/eps)+','+Math.round(y/eps);
    if(!vertices.has(key)) vertices.set(key,{x,y,out:[]});
    return vertices.get(key);
  }
  function directed(from,to,border) {
    const edge={from,to,border,angle:Math.atan2(to.y-from.y,to.x-from.x)};
    from.out.push(edge);
    edges.push(edge);
    if (edges.length>60000) throw complexityError();
    return edge;
  }
  for (const {x,y,u,v,border,cuts} of segments) {
    let a=vertex(x,y);
    for(const t of cuts.sort((m,n)=>m-n)) {
      const b=vertex(x+t*u,y+t*v);
      if (a!==b && !a.out.some(e=>e.to===b)) {
        const e=directed(a,b,border), twin=directed(b,a,border);
        e.twin=twin; twin.twin=e;
      }
      a=b;
    }
  }
  for(const p of vertices.values()) {
    p.out.sort((a,b)=>a.angle-b.angle);
    p.out.forEach((e,i)=>{e.twin.next=p.out.at(i-1);});
  }
  const loops=[];
  for (const first of edges) {
    if (first.loop) continue;
    const loop={edges:[],area:0};
    let e=first;
    do {
      const {from:a,to:b}=e;
      loop.area+=cross(a.x,a.y,b.x,b.y)/2;
      loop.edges.push(e);
      e.loop=loop;
      e=e.next;
    } while (e!==first);
    loops.push(loop);
    if(loops.length>2000) throw complexityError();
  }
  const faces=loops.filter(l=>l.area>1e-14).sort((a,b)=>a.area-b.area);
  const locate=(x,y)=>faces.find(l=>inside(l,x,y));
  // A clockwise boundary belongs to the smallest enclosing face, e.g. the
  // inside rim of an annulus. A zero-area boundary can be a dangling arc.
  for (const loop of loops) {
    if (loop.area>1e-14) { loop.face=loop; continue; }
    const {from:a,to:b}=loop.edges[0];
    const k=eps/Math.hypot(b.x-a.x,b.y-a.y);
    loop.face=locate((a.x+b.x)/2-k*(b.y-a.y),(a.y+b.y)/2+k*(b.x-a.x));
  }
  function pick(point) {
    if(!validPair(point)) return;
    const [x,y]=normalize(point);
    if (x<=0 || x>=1 || y<=0 || y>=1) return;
    for(const s of segments) {
      if(x>=s.left-eps && x<=s.right+eps && y>=s.low-eps && y<=s.high+eps &&
          Math.abs(cross(x-s.x,y-s.y,s.u,s.v))<eps*s.len) return;
    }
    return locate(x,y);
  }
  function fill(selected) {
    const border=e=>selected.has(e.loop.face) && !selected.has(e.twin.loop.face);
    const polygons=[];
    let area=0, clipped=false;
    const used=new Set();
    for(const first of edges) {
      if (used.has(first) || !border(first)) continue;
      const ring=[];
      let e=first;
      do {
        used.add(e);
        clipped ||= e.border;
        ring.push(world(e.from));
        area+=cross(e.from.x,e.from.y,e.to.x,e.to.y)/2;
        e=e.next;
        while (!border(e)) e=e.twin.next;
      } while(e!==first);
      ring.push(ring[0]);
      polygons.push(ring);
    }
    return {polygons,area:area*dx*dy,clipped};
  }
  return {pick,fill};
}

function band(curves, [[x0,x1],[y0,y1]], {a,b,first=0,second=-1}) {
  if (!validPair([a,b]) || a===b || Math.min(a,b)<x0 || Math.max(a,b)>x1)
    throw new RangeError('请选择横轴范围内两个不同的积分限。');
  if (first===second || ![first,second].every(i=>Number.isInteger(i) && (i===-1 || curves[i]?.explicit)) || first<0)
    throw new RangeError('定积分需要不同的显式边界 y=f(x)，隐式曲线请使用点选。');
  const f=curves[first].evaluate, g=second===-1 ? ()=>0 : curves[second].evaluate;
  const lo=Math.min(a,b),hi=Math.max(a,b);
  let clipped=false, singular=false;
  const polygons=[];
  const limit=y=>Math.max(y0,Math.min(y1,y));
  let top=[],bottom=[];
  function add(x,high,low) {
    top.push([x,high]); bottom.push([x,low]);
  }
  const flush=()=>{
    if(top.length>1 && top.some((p,i)=>p[1]!==bottom[i][1]))
      polygons.push([...top,...bottom.reverse(),top[0]]);
    top=[];bottom=[];
  };
  // Integrate in the original range, independently of viewport clipping.
  // Compare nested Simpson estimates to avoid reporting numbers for poles.
  const n=2048;
  let integral=0, area=0, coarse=0, prev;
  for(let i=0;i<=n;i++) {
    const x=i===n ? hi : interpolate(lo,hi,i/n);
    const u=f(x),v=g(x),d=u-v;
    if(!Number.isFinite(d)) {
      singular=true;
      flush();
      prev=undefined;
      continue;
    }
    const w=(i===0 || i===n ? 1 : i%2===0 ? 2 : 4);
    integral+=d*w;
    area+=Math.abs(d)*w;
    if(i%2===0) coarse+=Math.abs(d)*(i===0 || i===n ? 1 : i%4===0 ? 2 : 4);
    clipped ||= Math.min(u,v)<y0 || Math.max(u,v)>y1;
    const high=limit(Math.max(u,v)),low=limit(Math.min(u,v));
    if (prev && prev.d!==0 && d!==0 && (prev.d<0)!==(d<0)) {
      const root=crossing(t=>f(t)-g(t),prev.x,x,prev.d,d);
      if (root===undefined) { singular=true; flush(); prev=undefined; }
      else {
        const y=limit(f(root));
        add(root,y,y);
        flush();
        prev={x:root,high:y,low:y};
      }
    }
    if (high!==low) {
      if(!top.length && prev) add(prev.x,prev.high,prev.low);
      add(x,high,low);
    } else if(top.length) {
      add(x,high,low);
      flush();
    }
    prev={x,d,high,low};
  }
  flush();
  integral*=(b-a)/(3*n);
  area*=(hi-lo)/(3*n);
  coarse*=(hi-lo)/(1.5*n);
  singular ||= !Number.isFinite(area) || Math.abs(area-coarse)>1e-4*Math.max(1,area);
  return {polygons, interval:{a,b,first,second}, seeds:[], clipped, integral:singular?null:integral,
    area:singular?null:area, warning:singular?'区间内有间断或积分未收敛，请调整积分限。':
      clipped?'区域超出视野，数值按完整区间计算。':''};
}

// All persisted coordinates (including seeds) are in mathematical units.
// Close the polygon rings together with the even-odd rule to retain holes.
export function planarRegion({expressions,bounds,seeds=[],interval=null}={}) {
  if (!Array.isArray(bounds) || bounds.length!==2 || !bounds.every(p=>validPair(p)&&span(p)>=1e-6))
    throw new RangeError('坐标范围应递增，绝对值不超过 10⁶。');
  if (!Array.isArray(expressions) || expressions.length<1 || expressions.length>4)
    throw new RangeError('请设置 1 至 4 条曲线。');
  if (!Array.isArray(seeds) || seeds.length>32 || !seeds.every(validPair)) throw new RangeError('最多选取 32 个区域。');
  const functions=expressions.map(equation);
  const xs=explicitGrid(functions,bounds[0]);
  let broken=false;
  const curves=functions.map(({expression,explicit,evaluate})=>{
    const result=explicit?explicitPaths(evaluate,bounds,xs):implicitPaths(evaluate,bounds);
    broken ||= result.broken;
    return {expression,explicit,paths:result.paths};
  });
  if (interval!=null) return {curves,...band(functions,bounds,interval),toggle(){
    throw new RangeError('请切换至点选模式。');
  }};
  const mesh=cells(curves,bounds);
  const mapped=seeds.map(mesh.pick);
  const selected=new Set(mapped.filter(Boolean));
  const fill=mesh.fill(selected);
  function toggle(point) {
    const hit=mesh.pick(point);
    if (!hit) throw new RangeError('请点击区域内部，避开边界。');
    if (selected.has(hit)) return seeds.filter((_,i)=>mapped[i]!==hit);
    if (seeds.length>=32) throw new RangeError('最多选取 32 个区域。');
    return [...seeds,[...point]];
  }
  const warning=mapped.includes(undefined)?'部分选点位于边界或视野外。':
    fill.clipped?'选区触及视框，仅计算可见面积。':
    broken?'存在间断或无定义区间。':
    curves.some(c=>!c.paths.length)?'部分曲线在当前范围内不可见。':'';
  return {curves,...fill,interval:null,integral:null,seeds,warning,toggle};
}
