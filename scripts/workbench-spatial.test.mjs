import test from 'node:test';
import assert from 'node:assert/strict';
import { compileMathExpression } from '../src/magic-notebook/tools/function-sampler.mjs';
import { defaults, sampleSurface, sectionLines, spatialSource, surfaceFormula, triangle, planeView } from '../src/workbench/spatial-math.mjs';
import { exportScene, normalizeScene } from '../src/workbench/scene.mjs';

test('two-variable formulas propagate both variables and preserve single-variable behavior',()=>{
  assert.equal(surfaceFormula('z = x^2 + y^2')(3,4),25);
  assert.equal(surfaceFormula('f(x,y) = -x^2+2xy+3y')(2,3),17);
  assert.equal(surfaceFormula('sin(x) * cos(y)')(Math.PI/2,Math.PI),-1);
  assert.equal(surfaceFormula('\\frac{x^{2}}{y+1}')(4,3),4);
  assert.throws(()=>compileMathExpression('x+y'));
  assert.equal(compileMathExpression('-x^2+2^3^2')(2),508);
  for(const input of ['x^','x;foo','console.log(x)','constructor(1)','y=1','x+'.repeat(150)])assert.throws(()=>surfaceFormula(input));
});

test('height range and section come from the same surface coordinates',()=>{
  const m=sampleSurface('x^2-y^2',2);
  assert.equal(m.lo,-4);assert.equal(m.hi,4);
  assert.equal(m.faces.length,48*48);
  const [line]=sectionLines(m,1);
  assert.deepEqual(line[96],[.5,0,m.height(1)]);
  assert.equal(line[0][2],m.height(-3));
  assert.equal(sectionLines(m,-.5)[0][96][2],m.height(.25));
  assert.ok(sampleSurface('7',5).vertices.every(v=>v[2]===0));
});

test('invalid regions never become solid faces or imaginary cross sections',()=>{
  const m=sampleSurface('sqrt(x-y)',2);
  assert.ok(m.holes>0);
  assert.ok(m.faces.every(({ids})=>ids.every(i=>Number.isFinite(m.vertices[i][2]))));
  assert.equal(sectionLines(sampleSurface('1/x',2),0).length,0);
  assert.equal(sectionLines(sampleSurface('sqrt(x)',2),-1).length,0);
  assert.throws(()=>sampleSurface('sqrt(-1)',1),/没有可绘制/);
  assert.throws(()=>sampleSurface('x',Infinity));
});

test('centers, lengths, and feet follow moved points; collinear and coincident points disable dependent constructions',()=>{
  const r=triangle([[0,0],[3,0],[0,4]]);
  assert.equal(r.area,6);assert.equal(r.perimeter,12);
  assert.deepEqual(r.centers,{G:[1,4/3],O:[1.5,2],H:[0,0]});
  assert.equal(r.radius,2.5);
  assert.deepEqual(r.edges[0].foot,[1.92,1.44]);
  assert.ok(triangle([[0,0],[1,0],[3,0]]).error);
  assert.equal(triangle([[0,0],[1,0],[0,0]]).centers,undefined);
  assert.equal(triangle([[0,0],[0,0],[0,0]]).area,0);
  assert.equal(triangle([[0,0],[3,0],[0,-4]]).area,6);
});

test('geometry retains a single scale and editing works on phone and desktop',()=>{
  for(const [w,h] of [[262,240],[720,450]]){
    const view=planeView(defaults.geometry,w,h);
    const [x,y]=view.toScreen([1,.4]);
    assert.ok(Math.abs(x-w/2-(h/2-y))<1e-10);
    assert.deepEqual(view.toWorld([x,y]),[1,.4]);
  }
});

test('source schema is bounded and portable. Superseded PNGs stay out of snapshots',()=>{
  const source=spatialSource('surface',{...defaults.surface,slice:.5,otherKey:'ignore'});
  assert.ok(!('otherKey' in source));
  assert.throws(()=>spatialSource('surface',{...source,slice:9}));
  assert.throws(()=>spatialSource('geometry',{...defaults.geometry,center:[NaN,0]}));
  const file={dataURL:'data:image/png;base64,aGVsbG8='};
  const scene={elements:[{id:'graph',type:'image',fileId:'spatial-new',customData:{shuli:{kind:'surface',source}}}],files:{'spatial-old':file,'spatial-new':file}};
  const reopened=normalizeScene(JSON.parse(exportScene(scene)));
  assert.deepEqual(Object.keys(reopened.files),['spatial-new']);
  assert.deepEqual(reopened.elements[0].customData.shuli.source,source);
});
