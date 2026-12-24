import test from 'node:test';
import assert from 'node:assert/strict';
import { PAPER_STYLES, normalizePaper, paperViewport } from '../src/workbench/paper.mjs';
import { normalizeScene, exportScene, sceneFingerprint } from '../src/workbench/scene.mjs';
import { sharedSceneFingerprint, hasLocalDraft } from '../src/workbench/shared-projects.mjs';
const scene = appState => ({ elements: [], files: {}, appState });

test('paper metadata survives saving and export, malformed inputs cannot inject CSS', () => {
  for (const [kind] of PAPER_STYLES) {
    const input = scene({ shuliPaper: { kind, spacing: 36 }, viewBackgroundColor: '#dcecff' });
    assert.deepEqual(normalizeScene(JSON.parse(exportScene(input))), input);
  }
  assert.deepEqual(normalizePaper({ kind: 'url(foo)', spacing: -1 }), {kind:'plain',spacing:24});
});

test('dots and lines stay registered while panning and zooming, even across the origin', () => {
  for (const [kind] of PAPER_STYLES) {
    for (const zoom of [0.1, 0.25, 1, 1.35, 4]) {
      const {pitch, left, top} = paperViewport({kind,spacing:24}, -27, 17, zoom);
      assert.ok(pitch >= 8);
      if (kind === 'iso') {
        const dx = (left + 27 * zoom) / (2 * pitch);
        const dy = (top - 17 * zoom) / (2 * pitch / Math.sqrt(3));
        assert.ok(Math.abs(dx - Math.round(dx)) < 1e-7 && Math.abs(dy - Math.round(dy)) < 1e-7);
        continue;
      }
      const offset = kind === 'dot' ? pitch / 2 : 0;
      const period = pitch * (kind === 'graph' ? 5 : 1);
      for (const n of [(left+offset+27*zoom)/period, (top+offset-17*zoom)/period])
        assert.ok(Math.abs(n - Math.round(n)) < 1e-7);
    }
  }
});

test('paper is shared but theme, selection and viewport are personal; legacy caches reopen clean', () => {
  const s = scene({viewBackgroundColor: '#ffffff'});
  const fp = sharedSceneFingerprint(s);
  const p = scene({...s.appState, shuliPaper:{kind:'grid',spacing:16}});
  assert.equal(sharedSceneFingerprint(scene({...s.appState,scrollX:31,theme:'dark',selectedElementIds:{}})),fp);
  assert.notEqual(sharedSceneFingerprint(p), fp);
  assert.notEqual(sharedSceneFingerprint(scene({viewBackgroundColor:'#def3e7'})), fp);
  assert.ok(hasLocalDraft(p, fp));
  assert.equal(hasLocalDraft(s,sceneFingerprint(scene({}))),false);
});
