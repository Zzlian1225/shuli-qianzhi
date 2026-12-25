import { isImplicit, sampleImplicit } from './implicit.mjs';
import { sampleSurface } from './spatial-math.mjs';
import { planePolygon, planeSection, surfaceIntersection } from './section-curves.mjs';
import { solidViews } from './solid-views.mjs';
import { cuttingPlane, displayBounds, largerRadius, offsetLimits, projectionAxes } from './section-settings.mjs';

function sample(previous,expression,r) {
  if (previous?.expression===expression && previous.r===r) return previous;
  const mesh=isImplicit(expression)?sampleImplicit(expression,r):sampleSurface(expression,r);
  mesh.expression=expression;
  if (mesh.implicit) mesh.worldVertices=mesh.vertices.map(p=>p.map(v=>v*r));
  return mesh;
}

// Clip the visible shell to the chosen half-space, interpolating boundary
// vertices on each face. Intersection curves are computed separately.
function clip(points,value) {
  const out=[];
  let a=points.at(-1),va=value(...a);
  for (const b of points) {
    const vb=value(...b);
    if (Number.isFinite(va) && Number.isFinite(vb) && (va>0)!==(vb>0)) {
      const t=va/(va-vb);
      out.push(a.map((v,i)=>v+t*(b[i]-v)));
    }
    if (vb>=0 && Number.isFinite(vb)) out.push(b);
    a=b;va=vb;
  }
  return out;
}

const inside=(mesh,side)=>mesh.implicit ? (x,y,z)=>side*mesh.field(x,y,z) : (x,y,z)=>side*(z-mesh.sample(x,y));

function shell(mesh,bounds,keep,secondary) {
  const faces=[];
  const [bottom,top]=bounds[2];
  const limit=!mesh.implicit && (mesh.lo<bottom || mesh.hi>top);
  for (const {ids,i,j,light,level} of mesh.faces) {
    let points=ids.map(id=>mesh.worldVertices[id]);
    if (limit) {
      points=clip(points,(_x,_y,z)=>z-bottom);
      if (points.length<3) continue;
      points=clip(points,(_x,_y,z)=>top-z);
    }
    if (points.length<3) continue;
    if (keep) points=clip(points,keep);
    if (points.length<3) continue;
    faces.push({points,secondary,light,level,i,j,implicit:!!mesh.implicit});
  }
  return faces;
}

// A contour touching a side at a single point is not clipped. Look for an
// actual continuation through a face: interior on the face of a solid, or
// both signs for a surface. For a plane section only probe along that plane.
function clippedAxes(model,s,bounds,steps) {
  const {first,other,views,mode,plane,section,trim}=model;
  const solid=views.length && mode==='solid';
  const sliced=!solid && plane && (!other || section);
  const primary=inside(first,s.primarySide);
  const secondary=other ? inside(other,s.secondarySide) :
    trim && plane ? (x,y,z)=>s.secondarySide*(plane.normal[0]*x+plane.normal[1]*y+plane.normal[2]*z-plane.offset) : null;
  const filled=solid || (sliced && section) || (!sliced && trim);
  const p=[0,0,0];
  const coord=(axis,k)=>bounds[axis][0]+(bounds[axis][1]-bounds[axis][0])*k/steps;
  function hits(d,side) {
    let u=(d+1)%3,v=(d+2)%3;
    const n=plane?.normal;
    p[d]=bounds[d][side];
    if (sliced) {
      if (Math.abs(n[u])>Math.abs(n[v])) [u,v]=[v,u];
      if (!n[v]) return false;
    }
    let min=Infinity,max=-Infinity;
    for(let j=0;j<=(sliced?0:steps);j++) {
      p[v]=coord(v,j);
      for(let i=0;i<=steps;i++) {
        p[u]=coord(u,i);
        if (sliced) {
          p[v]=(plane.offset-n[d]*p[d]-n[u]*p[u])/n[v];
          if (p[v]<bounds[v][0] || p[v]>bounds[v][1]) continue;
        }
        const f=primary(...p);
        if (!Number.isFinite(f)) continue;
        if (filled) {
          if (f<=0) continue;
          const g=secondary && (!sliced || other) ? secondary(...p) : 1;
          if (Number.isFinite(g) && g>0) return true;
        } else {
          min=Math.min(min,f);max=Math.max(max,f);
          if (min<0 && max>0) return true;
        }
      }
    }
    return false;
  }
  return ['x','y','z'].filter((_,d)=>hits(d,0) || hits(d,1));
}

function clipping(model,s) {
  const {first,other,cut,bounds,plane,mode,views,trim}=model;
  // Open intersection curves terminate at the box itself. A closed loop
  // keeps its first and last point even if tangent to the viewing box.
  let axes,probe=model;
  const explicit=!first.implicit && !other?.implicit;
  const emptySlice=plane && !other && !cut.lines.length && !model.section?.area && !cut.coincident;
  const planeOutside=(b)=>{
    const [low,high]=offsetLimits(plane.normal,b);
    return plane.offset<low || plane.offset>high;
  };
  if (emptySlice && first.implicit) probe={...model,plane:null,trim:false};
  if (other && !trim && (mode==='curve' || (!views.length && !plane))) {
    const endpoints=cut.lines.flatMap(line=>line[0]===line.at(-1)?[]:[line[0],line.at(-1)]);
    axes=['x','y','z'].filter((_,d)=>endpoints.some(p=>bounds[d].some(v=>Math.abs(p[d]-v)<1e-8*first.r)));
  } else if (!views.length && !plane && !other && !first.implicit) axes=[];
  else axes=clippedAxes(probe,s,bounds,40);
  const offBox=emptySlice && planeOutside(bounds);
  if (offBox && explicit && !axes.length) axes=['z'];
  const clipped=!!axes.length;
  // The z range of an explicit graph comes from its values. Increasing r
  // cannot extend the base of a hemisphere below the equator, for example.
  const canExpand=clipped && (offBox || !explicit || axes.some(axis=>axis!=='z'));
  const nextRadius=canExpand ? largerRadius(first.r,r=>{
    const b=[[-r,r],[-r,r],[-r,r]];
    // The height of an explicit-only plot is data dependent. Estimate it
    // without allocating the full surface mesh for each candidate radius.
    if (explicit) {
      let lo=Infinity,hi=-Infinity;
      for(const mesh of other?[first,other]:[first]) {
        for(let i=-6;i<=6;i++)for(let j=-6;j<=6;j++) {
          const z=mesh.sample(i*r/6,j*r/6);
          if (Number.isFinite(z)) {lo=Math.min(lo,z);hi=Math.max(hi,z);}
        }
      }
      if (!Number.isFinite(lo)) return true;
      b[2]=lo===hi?[lo-r,hi+r]:[lo,hi];
    }
    if (offBox && planeOutside(b)) return true;
    return clippedAxes(probe,s,b,12).length>0;
  }) : null;
  return {clipped,clippedAxes:axes,nextRadius};
}

export function createSectionModel() {
  let first,second,cache,lastCut;
  return s=>{
    const key=JSON.stringify(s,(field,value)=>['yaw','pitch','zoom','panX','panY','equalScale'].includes(field)?undefined:value);
    if (cache?.key===key) return cache;
    first=sample(first,s.expression,s.radius);
    const pair=s.showSlice && s.sliceMode==='pair';
    if (pair) second=sample(second,s.secondExpression,s.radius);
    const other=pair?second:null;
    const bounds=displayBounds(first,other);
    const plane=cuttingPlane(s);
    const cutKey=other?null:JSON.stringify(plane);
    if (lastCut?.first!==first || lastCut.other!==other || lastCut.plane!==cutKey) {
      const data=other?surfaceIntersection(first,other,bounds):
        plane?planeSection(first,plane.normal,plane.offset,bounds):{lines:[]};
      lastCut={first,other,plane:cutKey,data};
    }
    const cut={...lastCut.data};
    if (other && plane) cut.polygon=planePolygon(plane.normal,plane.offset,bounds);
    const planes=Object.keys(projectionAxes).filter(p=>s[p]);
    const mode=!s.showSlice || (!plane && s.projectionMode==='section')?'solid':s.projectionMode;
    const trim=s.showSlice && s.trim;
    const {primarySide,secondarySide}=s;
    const showSection=plane && (pair || s.showFill || trim || (planes.length && mode==='section'));
    const {section,views}=solidViews(first,other,{
      bounds,primarySide,secondarySide,clipPlane:trim,plane:showSection?plane:null,
      planes:mode==='solid'?planes:[],
    });
    if (mode!=='solid') {
      for (const name of planes) {
        const [u,v]=projectionAxes[name], missing=3-u-v;
        const area=mode==='section' ? section.area*Math.abs(plane.normal[missing])/Math.hypot(...plane.normal) : null;
        views.push({plane:name,area,polygons:section && area>0?section.polygons:[],
          outline:mode==='section'?section.outline:[]});
      }
    }
    const limit=trim && !other && plane ? (x,y,z)=>secondarySide*(plane.normal[0]*x+plane.normal[1]*y+plane.normal[2]*z-plane.offset) : null;
    const faces=shell(first,bounds,pair && trim?inside(other,secondarySide):limit,false);
    if (other) faces.push(...shell(other,bounds,trim?inside(first,primarySide):null,true));
    const model={key,first,other,bounds,plane,cut,section,views,faces,mode,trim};
    cache={...model,...clipping(model,s)};
    return cache;
  };
}
