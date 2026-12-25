import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleSurface } from '../src/workbench/spatial-math.mjs';
import { sampleImplicit } from '../src/workbench/implicit.mjs';
import { solidViews } from '../src/workbench/solid-views.mjs';

const bounds = [[-2,2],[-2,2],[-2,2]];
const planes = ['xy','xz','yz'];
const sphere = sampleImplicit('x^2+y^2+z^2=1', 2);
const cylinder = sampleImplicit('x^2+y^2=0.25', 2);
const horizontal = offset => ({ normal:[0,0,1], offset });
const near = (x,target,tolerance=.01) =>
  assert.ok(Math.abs(x-target) < tolerance, 'expected ' + x + ' near ' + target);

test('off-grid sphere silhouettes refine their extrema and reuse the untrimmed shadows',()=>{
  const ball=sampleImplicit('(x-.025)^2+(y-.025)^2+(z-.025)^2=.37',2);
  for(const point of ball.vertices) near(ball.field(...point.map(x=>x*2)),0,1e-6);
  const a=solidViews(ball,null,{bounds,planes});
  const b=solidViews(ball,null,{bounds,planes,plane:horizontal(.25)});
  for (const [i,view] of a.views.entries()) {
    near(view.area,.37*Math.PI,.0013);
    assert.equal(view,b.views[i]);
  }
  const limited=solidViews(ball,null,{bounds,planes,plane:horizontal(.25),clipPlane:true,secondarySide:1});
  assert.ok(limited.views[0].area<a.views[0].area);
});

test('finite domains keep the circular footprint instead of snapping to valid grid points',()=>{
  const hemisphere=sampleSurface('sqrt(1-x^2-y^2)',2);
  let projectedMesh=0;
  for (const {ids} of hemisphere.faces) for(let k=0;k<ids.length;k++) {
    const [x,y]=hemisphere.worldVertices[ids[k]];
    const [u,v]=hemisphere.worldVertices[ids[(k+1)%ids.length]];
    projectedMesh+=(x*v-y*u)/2;
  }
  near(projectedMesh,Math.PI,.005);
  const {views}=solidViews(hemisphere,null,{bounds:[[-2,2],[-2,2],[0,1]],planes});
  near(views[0].area,Math.PI,.001);
  for (const [x,y] of views[0].outline.flat()) near(Math.hypot(x,y),1,.0001);
  near(views[1].area,Math.PI/2,.005);
});

test('ellipsoid projections preserve world units and lie on their coordinate planes', () => {
  const mesh = sampleImplicit('x^2/4+y^2+4z^2=1',3);
  const result = solidViews(mesh,null,{ bounds:[[-2.5,2.5],[-1.5,1.5],[-.75,.75]], planes });
  assert.equal(result.section,null);
  assert.deepEqual(result.views.map(v=>v.plane), planes);
  for (const [i,view] of result.views.entries()) {
    near(view.area,[2*Math.PI, Math.PI, Math.PI/2][i]);
    assert.ok(view.polygons.length && view.outline.length);
    for (const points of [...view.polygons,...view.outline]) for (const p of points) {
      assert.equal(p[2-i],0);
      assert.ok(p.every(Number.isFinite));
    }
  }
});

test('oblique sphere sections have intrinsic disk area, independent of normal scale', () => {
  for (const normal of [[1,0,0],[0,1,0],[0,0,-1],[1,2,3],[.01,.02,.03]]) {
    const offset = .5*Math.hypot(...normal);
    const {section,views}=solidViews(sphere,null,{bounds,plane:{normal,offset}});
    near(section.area,.75*Math.PI,.003);
    assert.deepEqual(views,[]);
    for (const p of section.polygons.flat()) {
      near(p.reduce((sum,a,i)=>sum+a*normal[i],0),offset,1e-10);
      assert.ok(Math.hypot(...p)<=1.000001);
    }
  }
  const tangent = solidViews(sphere,null,{bounds,plane:horizontal(1)}).section;
  assert.deepEqual(tangent,{area:0,outline:[],polygons:[]});
});

test('clipping a paraboloid against a horizontal or oblique plane creates a bounded body', () => {
  const bowl = sampleSurface('x^2+y^2',2);
  const cfg = {bounds, planes, plane:horizontal(1), primarySide:1, secondarySide:-1, clipPlane:true};
  const {views,section} = solidViews(bowl,null,cfg);
  near(section.area,Math.PI,.002);
  near(views[0].area,Math.PI);
  near(views[1].area,4/3);
  near(views[2].area,4/3);
  // z = x/2 + 1 gives (x-1/4)^2+y^2 <= 17/16 in the base plane.
  const oblique = solidViews(bowl,null,{...cfg,plane:{normal:[-.5,0,1],offset:1}});
  near(oblique.views[0].area,17/16*Math.PI);
  near(oblique.section.area,17/16*Math.PI*Math.sqrt(1.25),.003);
  const reversed = solidViews(bowl,null,{...cfg,secondarySide:1,plane:{normal:[1,0,-2],offset:-2}});
  near(reversed.views[0].area, oblique.views[0].area, 1e-10);
});

test('a spherical cap uses the requested half-space, leaving a slice-only projection intact', () => {
  const cfg = {bounds,planes,plane:horizontal(.5),secondarySide:1};
  const full = solidViews(sphere,null,cfg), cap = solidViews(sphere,null,{...cfg,clipPlane:true});
  near(full.section.area,cap.section.area,1e-10);
  near(full.views[0].area,Math.PI);
  near(cap.views[0].area,.75*Math.PI);
  near(cap.views[1].area,Math.PI/3-Math.sqrt(3)/4);
  const edge = solidViews(cylinder,null,{...cfg,plane:horizontal(2),clipPlane:true});
  near(edge.section.area,Math.PI/4,.002);
  near(edge.views[0].area,Math.PI/4);
  assert.equal(edge.views[1].area,0);
});

test('intersect solids in space before projecting, preserving holes and thin overlaps', () => {
  const cfg = {bounds,planes,plane:horizontal(0)};
  const body = solidViews(sphere,cylinder,cfg);
  near(body.section.area,Math.PI/4,.002);
  near(body.views[0].area,Math.PI/4);
  near(body.views[1].area,Math.sqrt(3)/2+Math.PI/3);
  const drilled = solidViews(sphere,cylinder,{...cfg,secondarySide:1});
  near(drilled.views[0].area,.75*Math.PI);
  assert.ok(drilled.views[0].outline.some(([p]) => Math.hypot(...p)<.55));
  assert.ok(drilled.views[0].outline.some(([p]) => Math.hypot(...p)>.95));
  const slab = height => solidViews(sampleSurface('.02',2),sampleSurface(height,2),
    {bounds, planes:['xy'], primarySide:1, secondarySide:-1}).views[0];
  assert.equal(slab('.025').area,16);
  assert.deepEqual(slab('.015'),{plane:'xy',area:0,outline:[],polygons:[]});
});

test('undefined fields stay empty and the same mesh can be reused with new clipping bounds', () => {
  const invalid = solidViews(sampleSurface('sqrt(x)',2),null,
    {bounds,plane:{normal:[1,0,0],offset:-1}});
  assert.equal(invalid.section.area,0);
  const small = solidViews(sphere,null,{bounds:[[-.1,.1],[-.1,.1],[-.1,.1]],planes});
  near(small.views[0].area,.04,1e-10);
  assert.equal(small.views[0].outline.length,4);
  near(solidViews(sphere,null,{bounds,planes}).views[0].area,Math.PI);
  assert.throws(()=>solidViews(sphere,null,{bounds,plane:{normal:[0,0,0],offset:0}}));
  assert.throws(()=>solidViews(sphere,null,{bounds:[[1,1],[0,1],[0,1]],planes}));
});
