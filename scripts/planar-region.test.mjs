import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planarRegion} from '../src/workbench/planar-region.mjs';

const bounds=[[-2,2],[-2,2]];
const near=(value,expected,tolerance=1e-4)=>{
  assert.ok(Number.isFinite(value) && Math.abs(value-expected)<tolerance, value+' ≠ '+expected);
};
const pick=(expressions,seeds,box=bounds)=>planarRegion({expressions,seeds,bounds:box});
const band=(expressions,a,b,second=-1)=>planarRegion({expressions,bounds,interval:{a,b,first:0,second}});

function checkRings(m) {
  for (const ring of m.polygons) {
    assert.ok(ring.length>=4);
    assert.deepEqual(ring[0],ring.at(-1));
    for (const point of ring) assert.ok(point.every(Number.isFinite));
  }
}

test('implicit lens, adjacent cells, and restoring or removing a selection by point',()=>{
  const lens=['(x+0.5)^2+y^2=1','(x-0.5)^2+y^2=1'];
  const start=pick(lens,[]);
  const one=pick(lens,start.toggle([0,0]));
  const area=2*Math.PI/3-Math.sqrt(3)/2;
  near(one.area,area);
  assert.equal(one.clipped,false);
  assert.deepEqual(one.toggle([.1,.1]),[]);
  assert.equal(one.polygons.length,1);
  const union=pick(lens,one.toggle([1,0]));
  near(union.area,Math.PI);
  assert.equal(union.polygons.length,1);
  assert.deepEqual(union.toggle([0,.5]),[[1,0]]);
  checkRings(union);
});

test('nested loops keep holes with even-odd fill, counting duplicate seeds once',()=>{
  const ring=['x²+y²=1','x²+y²=4'];
  const m=pick(ring,[[1.5,0],[-1.5,0]],[[-3.6,3.6],[-2.4,2.4]]);
  assert.equal(m.polygons.length,2);
  near(m.area,3*Math.PI);
  assert.deepEqual(m.toggle([0,1.8]),[]);
  checkRings(m);
  const full=pick(ring,m.toggle([0,0]),[[-3.6,3.6],[-2.4,2.4]]);
  near(full.area,4*Math.PI);
  assert.equal(full.polygons.length,1);
});

test('disconnected regions with the same equation sign are independently selectable',()=>{
  const expressions=['x²+y²=1','xy=0'];
  const m=pick(expressions,[[.25,.25]]);
  near(m.area,Math.PI/4);
  const two=pick(expressions,m.toggle([-.25,-.25]));
  near(two.area,Math.PI/2);
  assert.equal(two.polygons.length,2);
  assert.deepEqual(two.toggle([.1,.1]),[[-.25,-.25]]);
  checkRings(two);
});

test('explicit/implicit mixtures support exact vertical boundaries and clipped faces',()=>{
  const closed=pick(['x=-1','x=1','0','y=1+x²/2'],[[0,.5]]);
  near(closed.area,7/3);
  assert.equal(closed.clipped,false);
  assert.throws(()=>closed.toggle([1,0]), /边界/);
  assert.throws(()=>closed.toggle([3,3]), /边界/);
  const outside=pick(['x^2+y^2=1'],[[1.5,0]]);
  near(outside.area,16-Math.PI);
  assert.equal(outside.clipped,true);
  assert.match(outside.warning,/可见/);
  assert.equal(outside.polygons.length,2);
  near(pick(['y=x²','f(x)=x'],[[.5,.4]]).area,1/6);
});

test('off-grid tangent boundaries separate the two lobes',()=>{
  const expressions=['(x-.2)^2','0','x=1','x=-1'];
  const right=pick(expressions,[[.8,.15]]);
  near(right.area,.8**3/3);
  near(pick(expressions,right.toggle([-.8,.15])).area,(.8**3+1.2**3)/3);
});

test('a shifted square root meets its boundary, poles do not generate false segments',()=>{
  const m=pick(['sqrt(x-.2)','0','x=1'],[[.5,.25]]);
  near(m.area,2/3*.8**1.5);
  assert.equal(m.clipped,false);
  for(const e of ['1/(x-.031)','y*(x-.031)=1']) {
    const {curves:[curve]}=pick([e],[]);
    assert.equal(curve.paths.length,2);
    for(const path of curve.paths) {
      assert.ok(path.every(p=>p[0]<.031) || path.every(p=>p[0]>.031));
      for(const [x,y] of path) near((x-.031)*y,1,1e-6);
    }
  }
});

test('signed integrals use f minus g, separate from geometric area and display bounds',()=>{
  const m=band(['x^2','x'],0,1,1);
  near(m.integral,-1/6,1e-10);
  near(m.area,1/6,1e-10);
  near(band(['x^2','x'],1,0,1).integral,1/6,1e-10);
  const both=band(['x'],-1,1);
  near(both.integral,0);
  near(both.area,1);
  assert.equal(both.polygons.length,2);
  checkRings(both);
  assert.equal(band(['0'],-1,1).polygons.length,0);
  const clipped=band(['3+x^2'],-1,1);
  assert.equal(clipped.clipped,true);
  near(clipped.area,6+2/3,1e-9);
  for (const p of clipped.polygons.flat()) assert.ok(p[1]<=2);
});

test('undefined intervals report an unavailable integral rather than a finite result',()=>{
  for (const expression of ['1/x','1/(x-.031)','sqrt(x)','tan(2x)']) {
    const m=band([expression],-1,1);
    assert.equal(m.area,null);
    assert.equal(m.integral,null);
    assert.match(m.warning,/间断/);
    checkRings(m);
  }
});

test('LaTeX subset, bare implicit form, input validation and safe parser',()=>{
  const m=pick(['\\frac{x^2}{4}+y²-1'],[[0,0]]);
  near(m.area,2*Math.PI);
  assert.equal(m.curves[0].explicit,false);
  for(const expression of ['x.constructor','globalThis.x=0','y=','y==1','a','x=y=0','x'.repeat(241)]) {
    assert.throws(()=>pick([expression],[]), SyntaxError);
  }
  assert.throws(()=>pick(['x','1','2','3','4'],[]),RangeError);
  assert.throws(()=>pick(['x'],[[0,NaN]]),RangeError);
  assert.throws(()=>pick(['x'],[],[[2,1],[-2,2]]),RangeError);
  assert.throws(()=>band(['x²+y²=1'],0,1),/显式/);
  assert.throws(()=>band(['x'],0,3),RangeError);
});
