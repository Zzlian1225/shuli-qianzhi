import test from 'node:test';
import assert from 'node:assert/strict';
import { polarSource, polarFormula, samplePolar, polarDefault } from '../src/workbench/polar.mjs';
import { isImplicit, implicitFormula, sampleImplicit, implicitSection } from '../src/workbench/implicit.mjs';
import { blankConstruction, constructionSource, resolveConstruction, withoutObject, intersections } from '../src/workbench/geometry.mjs';
import { mathAt, plotMembers } from '../src/workbench/math-selection.mjs';
import { compileSurfaceExpression } from '../src/magic-notebook/tools/function-sampler.mjs';

test('polar expressions use radians, negative radii and a bounded sampling interval',()=>{
  for(const text of ['r = 3cos(4θ)','r(theta) = 3*cos(4theta)','3cos(4t)','r=3\\cos(4\\theta)']){
    const test=polarFormula(text);
    assert.equal(test(0),3);
    assert.ok(Math.abs(test(Math.PI/4)+3)<1e-8);
  }
  const {paths}=samplePolar(polarSource({...polarDefault,expression:'-2'}));
  assert.equal(paths[0][0][0],-2);
  assert.throws(()=>polarSource({...polarDefault,end:0}));
  assert.throws(()=>polarFormula('window()'));
  assert.throws(()=>polarFormula('x+2'));
});

test('implicit surfaces sample both halves of a sphere and the real plane section',()=>{
  const m=sampleImplicit('x²+y²+z²=1',1.5);
  assert.ok(m.lo<-.98&&m.hi>.98&&m.faces.length>400);
  assert.ok(m.vertices.every(p=>Math.abs(Math.hypot(...p)*m.r-1)<.018));
  const section=implicitSection(m,.6);
  assert.ok(section.length>30);
  for(const [x,y,z] of section.flat()){
    assert.ok(Math.abs(x*m.r-.6)<1e-8);
    assert.ok(Math.abs(Math.hypot(y,z)*m.r-.8)<.004);
  }
  assert.equal(implicitSection(m,1.2).length,0);
  assert.ok(isImplicit('x²+y²=z²'));
  assert.equal(isImplicit('z=x+y'),false);
  assert.equal(implicitFormula('x+y+sin(z)=0')(1,2,Math.PI/2),4);
  assert.equal(implicitFormula('x+2yz = 3z')(1,2,3),4);
  assert.throws(()=>compileSurfaceExpression('x+y+z'));
  assert.throws(()=>sampleImplicit('x²+y²+z²=-1',2));
  assert.throws(()=>sampleImplicit('1/(z-.01)=0',2));
  assert.throws(()=>sampleImplicit('window.alert(1)',2));
  assert.throws(()=>implicitFormula('x=z=1'));
});

test('line, circle and polygon dependencies follow shared points and recover from disjoint circles',()=>{
  const items=[
    {id:1,type:'point',xy:[-1,0],refs:[]},{id:2,type:'point',xy:[1,0],refs:[]},
    {id:3,type:'point',xy:[3,0],refs:[]},{id:4,type:'circle',refs:[1,2]},
    {id:5,type:'circle',refs:[2,3]},{id:6,type:'intersection',refs:[4,5]},
    {id:7,type:'midpoint',refs:[1,2]},{id:8,type:'polygon',refs:[1,2,6]},
    {id:9,type:'circumcircle',refs:[1,2,6]},{id:10,type:'perpendicular',refs:[1,2,7]},
    {id:11,type:'line',refs:[1,2]},{id:12,type:'regular',refs:[1,2],n:4},
  ];
  const source=constructionSource({...blankConstruction,items});
  const get=()=>resolveConstruction(source.items).map(x=>x.shape);
  const shapes=get();
  assert.deepEqual(shapes[6].p,[0,0]);
  assert.deepEqual(intersections(shapes[9],shapes[10]),[[0,0]]);
  assert.ok(Math.abs(shapes[5].p[1]-Math.sqrt(3))<1e-9);
  assert.ok(Math.abs(shapes[7].area-Math.sqrt(3))<1e-9);
  assert.ok(Math.abs(shapes[8].r-2/Math.sqrt(3))<1e-9);
  assert.ok(Math.abs(shapes[11].area-8)<1e-9);
  source.items[2].xy=[8,0];
  assert.equal(get()[5],null);assert.equal(get()[7],null);
  source.items[2].xy=[3,0];
  assert.deepEqual(get()[5],shapes[5]);
  assert.deepEqual(withoutObject(items,4).map(o=>o.id),[1,2,3,5,7,10,11,12]);
  assert.throws(()=>constructionSource({...source,items:[items[3],...items]}));
  assert.throws(()=>constructionSource({...source,items:[...items,{id:13,type:'regular',refs:[1,2],n:1e6}]}));
});

test('picking respects rotation, overlapping ordinary images, and duplicated function groups',()=>{
  const a={id:'a',x:0,y:0,width:100,height:40,angle:Math.PI/2,type:'image',customData:{shuli:{kind:'polar',source:{}}}};
  assert.equal(mathAt([a],{x:50,y:60},1),a);
  assert.equal(mathAt([a],{x:5,y:3},1),null);
  assert.equal(mathAt([a,{...a,id:'b',customData:{}}],{x:50,y:60},1),null);
  const f={groupIds:['a'],customData:{shuli:{kind:'function-2d',source:{id:'a'}}}};
  assert.equal(plotMembers(f,[f,{...f,groupIds:['b']}]).length,1);
});

test('common shapes have the correct dimensions, clipping and invalid-state handling',()=>{
  const points=[[0,0],[4,3],[1,2]].map((xy,i)=>({id:i+1,type:'point',xy,refs:[]}));
  const kinds=['rectangle','ellipse','segment','vector','ray','parallel','perpendicular','circle','circumcircle'];
  const items=points.concat(kinds.map((type,i)=>({id:i+4,type,refs:i===5||i===6||i===8?[1,2,3]:[1,2]})));
  const shapes=resolveConstruction(constructionSource({...blankConstruction,items}).items).slice(3).map(o=>o.shape);
  assert.equal(shapes[0].area,12);
  assert.deepEqual([shapes[1].rx,shapes[1].ry],[2,1.5]);
  assert.deepEqual(shapes[2].d,[4,3]);
  assert.equal(shapes[3].max,1);
  assert.deepEqual([shapes[4].min,shapes[4].max],[0,Infinity]);
  assert.deepEqual(shapes[5].d,[4,3]);
  assert.deepEqual(shapes[6].d,[-3,4]);
  assert.equal(shapes[7].r,5);
  assert.ok(shapes[8].r>0);
  assert.equal(implicitFormula('F(x,y,z)=x+y+z')(1,2,3),6);
});
