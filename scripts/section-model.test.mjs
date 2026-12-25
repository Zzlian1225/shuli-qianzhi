import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaults,spatialSource} from '../src/workbench/spatial-math.mjs';
import {createSectionModel} from '../src/workbench/section-model.mjs';
import {sectionExamples,cuttingPlane,offsetLimits} from '../src/workbench/section-settings.mjs';

const source=options=>spatialSource('surface',{...defaults.surface,...options});
const near=(a,b,tol=.01)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);
test('old board images keep x as the default and untrusted parameters are bounded',()=>{
  const old=spatialSource('surface',{expression:'x*y',radius:2,yaw:30,pitch:15,zoom:1,slice:.123,showSlice:true});
  assert.deepEqual([old.panX,old.panY,old.equalScale],[0,0,false]);
  assert.equal(source({equalScale:'true'}).equalScale,false);
  for (const pitch of [-90,90]) {
    const camera=source({pitch,panX:4,panY:-4,equalScale:true});
    assert.deepEqual(spatialSource('surface',JSON.parse(JSON.stringify(camera))),camera);
  }
  assert.deepEqual(cuttingPlane(old),{normal:[1,0,0],offset:.123});
  for (const args of [{sliceMode:'bad'},{pairCut:'abc'},{projectionMode:'xy'},{secondarySide:0},
    {sliceMode:'pair',secondExpression:'document.cookie'},{sliceMode:'oblique',planeA:0,planeB:0,planeC:0},
    {sliceMode:'oblique',planeA:Infinity},{secondExpression:'x'.repeat(241)},
    {pitch:91},{panX:4.001},{panY:-5},{panX:NaN}]) assert.throws(()=>source(args));
  assert.equal(source({xy:'true',xyz:7}).xy,false);
  assert.ok(!('xyz' in source({xyz:1})));
});

test('each lesson round-trips and camera events reuse the sampled geometry',()=>{
  const model=createSectionModel();
  for(const [key,example] of Object.entries(sectionExamples)){
    const s=source(example);
    const m=model(s);
    assert.ok(m.faces.length && m.cut.lines.length,key);
    assert.deepEqual(spatialSource('surface',JSON.parse(JSON.stringify(s))),s);
    assert.equal(model({...s,yaw:25,pitch:-24,zoom:1.2,panX:.2,panY:-.1,equalScale:true}),m);
    for(const face of m.faces)assert.ok(face.points.flat().every(Number.isFinite));
  }
});

test('expansion identifies actual box cuts while preserving tangent and trimmed bodies',()=>{
  const model=createSectionModel();
  const s=source({expression:'x^2+y^2+z^2=4',radius:1.5,xy:true});
  const small=model(s);
  assert.deepEqual(small.clippedAxes,['x','y','z']);
  assert.ok(small.clipped && small.nextRadius>=2 && s.radius===1.5);
  const full=model({...s,radius:small.nextRadius});
  near(full.views[0].area,4*Math.PI,.003);
  assert.equal(full.clipped,false);
  assert.equal(model({...s,radius:2}).clipped,false);
  // The enclosing box may be entirely inside the sphere and show no shell.
  assert.throws(()=>model({...s,radius:1}),e=>e.nextRadius>=2);
  assert.throws(()=>model({...s,expression:'x^2+y^2+z^2=-1'}),e=>!e.nextRadius);
  const offset=model({...s,expression:'(x-2)^2+y^2+z^2=1'});
  assert.deepEqual(offset.clippedAxes,['x']);
  assert.equal(model(source(sectionExamples.pair)).clipped,false);
  assert.equal(model(source(sectionExamples.bowl)).clipped,false);
  const cylinder=model(source({expression:'x^2+y^2=1',xz:true}));
  assert.deepEqual(cylinder.clippedAxes,['z']);
  near(cylinder.views[0].area,8);
});

test('range alerts distinguish a complete section from the clipped shell',()=>{
  const model=createSectionModel();
  const s=source({expression:'x^2+y^2+z^2=1',radius:.75,slice:.73,xy:true});
  assert.equal(model(s).clipped,true);
  for(const projectionMode of ['curve','section']) {
    assert.equal(model({...s,projectionMode}).clipped,false);
    assert.deepEqual(model({...s,projectionMode,slice:0}).clippedAxes,['y','z']);
  }
});

test('section height can exceed the x/y radius, with zero-area views seen edge on',()=>{
  const s=source({expression:'x^2+y^2',sliceMode:'z',slice:3,primarySide:1,xy:true,xz:true,yz:true,projectionMode:'section'});
  const m=createSectionModel()(s);
  assert.deepEqual(offsetLimits(m.plane.normal,m.bounds),[0,8]);
  assert.equal(m.cut.lines.length,1);
  near(m.section.area,3*Math.PI);
  near(m.views[0].area,m.section.area);
  assert.equal(m.views[1].area,0);
  assert.equal(m.views[2].area,0);
});

test('oblique projection areas follow the cosines of the plane normal',()=>{
  const model=createSectionModel(),m=model(source(sectionExamples.ball));
  const {normal,offset}=m.plane;
  near(m.section.area,Math.PI*(2.25-offset**2/Math.hypot(...normal)**2));
  near(Math.hypot(...m.views.map(v=>v.area)),m.section.area,1e-9);
  const horizontal=model(source({...sectionExamples.ball,planeA:0,planeB:0,planeC:1,slice:0}));
  near(horizontal.section.area,2.25*Math.PI);
  const vertical=model(source({...sectionExamples.ball,planeA:1,planeB:0,planeC:0,slice:0}));
  near(vertical.views[2].area,horizontal.views[0].area);
});

test('slice the common solid without losing either intersection loop or conflating the three projection types',()=>{
  const model=createSectionModel();
  const base=source({...sectionExamples.pair,pairCut:'z',slice:0});
  const a=model(base),b=model({...base,slice:1.3,projectionMode:'section'});
  assert.equal(a.cut.lines.length,2);assert.equal(a.cut.lines,b.cut.lines);
  near(a.section.area,Math.PI);near(a.views[0].area,Math.PI);
  assert.ok(b.section.area<a.section.area && b.section.area>0);
  near(b.section.area,b.views[0].area);
  const c=model({...base,projectionMode:'curve'});
  assert.ok(c.views.every(v=>v.area===null && !v.polygons.length));
  const noSlice=model({...base,pairCut:'none'});
  assert.ok(!noSlice.section && !noSlice.cut.polygon);
  const full=model({...base,showSlice:false});
  near(full.views[0].area,2.25*Math.PI);
});
