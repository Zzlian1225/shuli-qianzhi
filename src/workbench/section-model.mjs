import { isImplicit, sampleImplicit } from './implicit.mjs';
import { sampleSurface } from './spatial-math.mjs';
import { planePolygon, planeSection, surfaceIntersection } from './section-curves.mjs';
import { solidViews } from './solid-views.mjs';
import { cuttingPlane, displayBounds, projectionAxes } from './section-settings.mjs';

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

export function createSectionModel() {
  let first,second,cache,lastCut;
  return s=>{
    const key=JSON.stringify(s,(field,value)=>['yaw','pitch','zoom'].includes(field)?undefined:value);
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
    cache={key,first,other,bounds,plane,cut,section,views,faces,mode,trim};
    return cache;
  };
}
