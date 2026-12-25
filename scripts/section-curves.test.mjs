import test from 'node:test';
import assert from 'node:assert/strict';
import { planeSection, surfaceIntersection } from '../src/workbench/section-curves.mjs';
import { sampleSurface } from '../src/workbench/spatial-math.mjs';
import { sampleImplicit } from '../src/workbench/implicit.mjs';

const box=[[-2,2],[-2,2],[-2,2]];
const bowl=sampleSurface('x^2+y^2',2);
const tallBox=[[-2,2],[-2,2],[0,8]];
const sphere=sampleImplicit('x^2+y^2+z^2=1',2);
const near=(a,b=0,epsilon=1e-6)=>assert.ok(Math.abs(a-b)<epsilon, a+' ≠ '+b);
function loop(points) {
  assert.ok(points.length>=25);
  assert.deepEqual(points[0],points.at(-1));
}

test('the same bowl supports vertical and horizontal slices in world coordinates',()=>{
  for (const axis of [0,1,2]) {
    const normal=[0,0,0];
    normal[axis]=1;
    const {polygon,lines}=planeSection(bowl,normal,1,tallBox);
    assert.equal(polygon.length,4);
    assert.equal(lines.length,1);
    const [line]=lines;
    if (axis===2) loop(line);
    else {
      near(line[0][2],5);
      near(line.at(-1)[2],5);
      near(Math.abs(line[0][1-axis]-line.at(-1)[1-axis]),4);
    }
    for (const p of line) {
      near(p[axis],1);
      near(bowl.sample(...p),p[2]);
    }
  }
});

test('a tilted cut clips to a hexagon and traces the circle, independently of normal scale',()=>{
  for (const scale of [1,-10,.01]) {
    const {polygon,lines}=planeSection(sphere,[scale,scale,scale],0,box);
    assert.equal(polygon.length,6);
    assert.equal(lines.length,1);
    loop(lines[0]);
    for(const [x,y,z] of [...polygon,...lines[0]]) near(x+y+z);
    for(const xyz of lines[0]) near(sphere.field(...xyz));
    for(const p of polygon) assert.ok(p.every(value=>Math.abs(value)<=2));
  }
  const cut=planeSection(bowl,[1,1,-1],0,tallBox);
  loop(cut.lines[0]);
  for(const [x,y,z] of cut.lines[0]) {
    near(x+y,z);
    near(x*x+y*y,z);
  }
});

test('the saddle at its critical value has two straight branches through the origin',()=>{
  for (const expression of ['x^2-y^2','x*y']) {
    const mesh=sampleSurface(expression,2);
    const { lines }=planeSection(mesh,[0,0,1],0,box);
    assert.equal(lines.length,2);
    for (const line of lines) {
      const [a,b]=line[0], [u,v]=line.at(-1);
      near(a,-u);
      near(b,-v);
      assert.ok(line.some(p=>Math.hypot(...p)<1e-7));
      for(const [x,y,z] of line) near(mesh.sample(x,y),z);
    }
  }
});

test('invalid, empty, coincident and single-point sections are not drawn as curves',()=>{
  assert.throws(()=>planeSection(sphere,[0,0,0],0,box));
  assert.throws(()=>planeSection(sphere,[1,0,0],NaN,box));
  assert.throws(()=>planeSection(bowl,[1,0,0],0,[[0,0],[0,1],[1,2]]));
  const miss=planeSection(sphere,[1,1,1],7,box);
  assert.deepEqual(miss.polygon,[]);
  assert.deepEqual(miss.lines,[]);
  assert.equal(planeSection(sphere,[0,0,1],1,box).lines.length,0);
  assert.equal(planeSection(sampleSurface('sqrt(x)',2),[1,0,0],-1,box).lines.length,0);
  assert.equal(planeSection(sampleSurface('1/(x-.013)',2),[0,0,1],0,box).lines.length,0);
  const coincident=planeSection(sampleSurface('2*x+3*y+1',2),[2,3,-1],-1,[[-2,2],[-2,2],[-9,11]]);
  assert.equal(coincident.coincident,true);
  assert.equal(coincident.lines.length,0);
  const sheet=sampleImplicit('2*x+3*y+z=1',2);
  assert.equal(planeSection(sheet,[2,3,1],1,box).coincident,true);
  assert.equal(surfaceIntersection(sphere,sphere,box).coincident,true);
});

test('a plane on the viewing boundary remains visible and an oblique tangent gives a whole generator',()=>{
  const edge=planeSection(bowl,[1,0,0],2,tallBox);
  assert.equal(edge.lines.length,1);
  assert.equal(edge.polygon.length,4);
  assert.ok(edge.polygon.every(p=>p[0]===2));
  const tube=sampleImplicit('x^2+y^2=1',2);
  const tangent=planeSection(tube,[1,1,0],Math.SQRT2,box);
  assert.equal(tangent.lines.length,1);
  const [line]=tangent.lines;
  near(Math.abs(line[0][2]-line.at(-1)[2]),4);
  for (const [x,y] of line) {
    near(x,Math.SQRT1_2);
    near(y,Math.SQRT1_2);
  }
});

test('two implicit equations produce both rings, including near a tangency, and one ring at equality',()=>{
  for (const r2 of [.36,.999,1,1.1]) {
    const cylinder=sampleImplicit('x^2+y^2='+r2,2);
    const {lines}=surfaceIntersection(sphere,cylinder,box);
    assert.equal(lines.length,r2===1 ? 1 : r2<1 ? 2 : 0);
    for (const line of lines) {
      loop(line);
      for (const p of line) {
        near(sphere.field(...p));
        near(cylinder.field(...p));
        near(Math.abs(p[2]),Math.sqrt(1-r2));
      }
    }
    if (lines.length===2) assert.ok(lines[0][0][2]*lines[1][0][2]<0);
  }
});

test("Viviani's curve passes through the double point instead of separating into two disjoint loops",()=>{
  const cylinder=sampleImplicit('(x-.5)^2+y^2=.25',2);
  const {lines}=surfaceIntersection(cylinder,sphere,box);
  assert.ok(lines.flat().some(([x,y,z])=>Math.hypot(x-1,y,z)<1e-6));
  assert.ok(lines.flat().some(p=>p[2]>.99));
  assert.ok(lines.flat().some(p=>p[2]<-.99));
  for (const p of lines.flat()) {
    near(cylinder.field(...p));
    near(sphere.field(...p));
  }
});

test('explicit/implicit and explicit/explicit intersections keep the original height units',()=>{
  const sheet=sampleSurface('1',2);
  for (const [a,b] of [[bowl,sphere],[sphere,bowl],[bowl,sheet]]) {
    const {lines}=surfaceIntersection(a,b,box);
    assert.equal(lines.length,1);
    loop(lines[0]);
    for (const [x,y,z] of lines[0]) {
      near(x*x+y*y,z);
      near(z,b===sheet ? 1 : (Math.sqrt(5)-1)/2);
    }
  }
});
