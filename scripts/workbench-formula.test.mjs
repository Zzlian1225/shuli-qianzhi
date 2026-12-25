import test from 'node:test';
import assert from 'node:assert/strict';
import {texBody, formulaSource, formulaDimensions, formulaView, formulaViewFiles, portableFiles} from '../src/workbench/formula-assets.mjs';
import {isMathElement, singlePlot, mathAt} from '../src/workbench/math-selection.mjs';
import {normalizeScene, exportScene} from '../src/workbench/scene.mjs';

test('TeX delimiters are optional, raw code round-trips, links and document commands stay disabled',()=>{
  for (const raw of ['x',' $x$ ','$$x$$','\\[x\\]','\\(x\\)']) {
    assert.equal(texBody(raw),'x');
    assert.equal(formulaSource(raw,28,[0,0,500,1000]).source.latex,raw.trim());
  }
  assert.equal(texBody('\\begin{cases}a&b\\\\c&d\\end{cases}'),'\\begin{cases}a&b\\\\c&d\\end{cases}');
  for (const raw of ['','$$','\\[\\]','x'.repeat(2049),'\\require{html}','\\includegraphics{a}','\\href{x}{y}','\\input{x}','\\newcommand{\\fr}{x}','\\begin{document}x\\end{document}']) {
    assert.throws(()=>texBody(raw));
  }
  for (const box of [[0,0,0,1],[0,0,1,Infinity],[0,0,1,1e10],[]]) {
    assert.throws(()=>formulaSource('x',28,box));
  }
});

test('size changes preserve scale and centre without stretching changed equations',()=>{
  const {source}=formulaSource('x',28,[0,0,500,1000]);
  const image={type:'image',id:'a',fileId:'spatial-old',x:23,y:78,width:2*source.width,height:2*source.height,
    angle:0.1,customData:{shuli:{kind:'formula',source}}};
  assert.equal(singlePlot([image]),image);
  assert.equal(mathAt([image],{x:23+source.width,y:78+source.height},1),image);
  assert.equal(isMathElement({...image,customData:{shuli:{kind:'region',source:{}}}}),true);
  const next=formulaSource('\\int x^2dx',36,[-150,-1000,4000,1800]).source;
  const patch=formulaDimensions(next,image);
  assert.equal(patch.width,2*next.width);
  assert.equal(patch.height,2*next.height);
  assert.equal(patch.x+patch.width/2,23+source.width);
  assert.equal(patch.y+patch.height/2,78+source.height);
  const large=formulaSource('x',48,[0,0,60000,62000]).source;
  assert.ok(large.width<=960 && large.height<=600);
});

test('only a formula receives a dark vector view, with portable PNG retained for sync and exports',()=>{
  const file={id:'spatial-example', mimeType:'image/png', created:1,
    dataURL:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a9kAAAAASUVORK5CYII='};
  const source=formulaSource('x',28,[0,0,500,1000]).source;
  const image={type:'image',id:'x',fileId:file.id,customData:{shuli:{kind:'formula',source}}};
  const scene=normalizeScene({elements:[image],files:{[file.id]:file}});
  const dark=formulaViewFiles(scene,true);
  assert.equal(dark[file.id].mimeType,'image/svg+xml');
  assert.equal(formulaViewFiles(scene,false),scene.files);
  assert.equal(portableFiles(dark)[file.id],scene.files[file.id]);
  assert.equal(formulaView(file,false),file);
  const other={...file,dataURL:'https://example.test/'};
  assert.equal(formulaView(other,true),other);
  const result=JSON.parse(exportScene({...scene,files:portableFiles(dark)}));
  assert.equal(result.files[file.id].dataURL,file.dataURL);
  assert.equal(result.elements[0].customData.shuli.source.latex,'x');
});
