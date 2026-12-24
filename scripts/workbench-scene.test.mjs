import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeScene, exportScene, safeSourceHref, readWorkspaceOwner, sceneFingerprint } from '../src/workbench/scene.mjs';
import { buildFunctionAsset, functionFromElement, normalizeFunctionInput } from '../src/workbench/math-assets.mjs';

test('portable scene retains image bytes and mathematical source while removing transient collaborators', () => {
  const result = normalizeScene({ elements: [{ id: 'image-1', type: 'image', fileId: 'file-1', x: 0, y: 0, width: 100, height: 50, customData: { shuli: { kind: 'clip', sourceClipId: 'clip-1' } } }], files: { 'file-1': { id: 'file-1', mimeType: 'image/png', dataURL: 'data:image/png;base64,aGVsbG8=', created: 1 } }, appState: { zoom: { value: 1.5 }, scrollX: 20, collaborators: new Map([['person', {}]]), selectedElementIds: { 'image-1': true } } });
  const exported = JSON.parse(exportScene(result));
  assert.equal(exported.type, 'excalidraw');
  assert.equal(exported.files['file-1'].dataURL, 'data:image/png;base64,aGVsbG8=');
  assert.equal(exported.elements[0].customData.shuli.sourceClipId, 'clip-1');
  assert.equal(exported.appState.zoom.value, 1.5);
  assert.equal(exported.appState.collaborators, undefined);
  assert.equal(exported.appState.selectedElementIds, undefined);
});

test('external embeds and images without their durable file reject import before replacing the current scene', () => {
  assert.throws(() => normalizeScene({ elements: [{ id: 'embed', type: 'embeddable', link: 'https://example.com/private' }] }), /嵌入/);
  assert.throws(() => normalizeScene({ elements: [{ id: 'image', type: 'image', fileId: 'missing' }], files: {} }), /图片/);
  assert.equal(safeSourceHref('javascript:alert(1)'), '');
  assert.equal(safeSourceHref('//example.com/source'), '');
  assert.equal(safeSourceHref('material-reader.html?id=analysis&page=2'), 'material-reader.html?id=analysis&page=2');
});

test('workspace owner stays stable across token renewal and differs between accounts', () => {
  assert.equal(readWorkspaceOwner({ email: ' Alice@Example.Com ', token: 'old' }), 'email:alice@example.com');
  assert.equal(readWorkspaceOwner({ email: 'Alice@example.com', token: 'new' }), 'email:alice@example.com');
  assert.equal(readWorkspaceOwner(null), 'guest');
  assert.notEqual(readWorkspaceOwner({ email: 'bob@example.com' }), readWorkspaceOwner({ email: 'alice@example.com' }));
});

test('save scheduling ignores selection-only changes without serializing image payloads on every pointer update', () => {
  const scene = { elements: [{ id: 'drawing', type: 'rectangle', version: 1, versionNonce: 7 }], appState: { scrollX: 0, zoom: { value: 1 } }, files: { file: { id: 'file', created: 1, get dataURL() { throw new Error('image bytes must not be reread for pointer scheduling'); } } } };
  const first = sceneFingerprint(scene, '画板');
  const selection = sceneFingerprint({ ...scene, appState: { ...scene.appState, selectedElementIds: { drawing: true } } }, '画板');
  assert.equal(first, selection);
  assert.notEqual(first, sceneFingerprint({ ...scene, elements: [{ ...scene.elements[0], version: 2 }] }, '画板'));
  assert.notEqual(first, sceneFingerprint(scene, '改名'));
});

test('function assets contain actual sampled curve coordinates and reopenable expression metadata', () => {
  const asset = buildFunctionAsset({ id: 'plot-1', expression: 'x^2', domain: [-2, 2], range: [-1, 4], x: 30, y: 20, width: 400, height: 250 });
  const curve = asset.elements.find((item) => item.customData?.shuli?.role === 'curve');
  assert.ok(curve.points.some(([x, y]) => Math.abs(x - 200) < 0.01 && Math.abs(y - 200) < 0.01), 'x=0 must map to the actual parabola minimum');
  assert.equal(functionFromElement(curve).expression, 'x^2');
  assert.equal(functionFromElement(curve).id, 'plot-1');
  assert.ok(asset.elements.every((element) => element.groupIds.includes('plot-1')));
});

test('ordinary and basic LaTeX input evaluate safely and never execute property access or JavaScript', () => {
  assert.equal(normalizeFunctionInput('y = 2x + 1'), '2*x+1');
  assert.equal(normalizeFunctionInput('\\sin(x) + x^{2}'), 'sin(x)+x^(2)');
  assert.throws(() => buildFunctionAsset({ expression: 'globalThis.alert(1)' }), /表达式|expression|token/);
  assert.throws(() => buildFunctionAsset({ expression: '' }), /表达式/);
  assert.throws(() => buildFunctionAsset({ expression: 'x', domain: [1, 1] }), /递增/);
  assert.throws(() => buildFunctionAsset({ expression: 'sqrt(x)', domain: [-4, -1], range: [-2, 2] }), /没有可显示/);
});

test('multiple curves and their bound constructions retain source, slopes and units on reopen', () => {
  const input = { expression: 'x^2', extraExpressions: ['2x+1'], domain: [-3,3], range: [-2,6],
    constructions: [{ type: 'tangent', curve: 0, a: 1 }, { type: 'secant', curve: 0, a: -1, b: 2 }, { type: 'tangent', curve: 1, a: 0 }] };
  const asset = buildFunctionAsset(input);
  assert.equal(asset.elements.filter(e => e.customData.shuli.role === 'curve').length, 2);
  const [t,s,g] = asset.guides;
  assert.ok(Math.abs(t.slope - 2) < 1e-6 && Math.abs(t.intercept + 1) < 1e-6);
  assert.equal(s.slope, 1);
  assert.equal(s.intercept, 2);
  assert.ok(Math.abs(g.slope - 2) < 1e-6);
  assert.ok(asset.elements.some(e => e.customData.shuli.role === 'tangent'));
  assert.equal(asset.elements.filter(e => e.type === 'ellipse').length, 4);
  const source = functionFromElement(asset.elements.at(-1));
  assert.deepEqual(source.constructions, input.constructions);
  const revised = buildFunctionAsset({ ...source, expression: 'x^3' });
  assert.ok(Math.abs(revised.guides[0].slope - 3) < 1e-6);
  assert.equal(revised.guides[1].slope, 3);
  assert.equal(revised.source.id, source.id);
});

test('invalid constructions never draw false tangents or divide by zero', () => {
  const tangent = [{ type:'tangent', curve:0, a:0 }];
  assert.throws(() => buildFunctionAsset({ expression:'abs(x)', constructions:tangent }), /导数/);
  assert.throws(() => buildFunctionAsset({ expression:'sqrt(x)', constructions:tangent }), /导数/);
  assert.throws(() => buildFunctionAsset({ expression:'1/x', constructions:tangent }), /无定义/);
  assert.throws(() => buildFunctionAsset({ expression:'x', constructions:[{type:'secant', curve:0, a:1, b:1}] }), /重合/);
  assert.throws(() => buildFunctionAsset({ expression:'x', constructions:[{type:'secant', curve:1, a:1, b:2}] }), /函数/);
  assert.equal(normalizeFunctionInput(String.raw`\frac{x^{2}}{2}`),'(x^(2))/(2)');
});
