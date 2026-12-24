import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installWorkbenchAlignment } from '../src/workbench/alignment.mjs';

class TestPointer extends Event {
  constructor(type, { bubbles, cancelable, composed, ...init }) {
    super(type, { bubbles, cancelable, composed });
    Object.assign(this, init);
  }
}

function setup(t, patch = {}, omitEvent = false) {
  const win = new EventTarget();
  win.navigator = { platform: 'Win32' };
  win.PointerEvent = TestPointer;
  const host = new EventTarget();
  host.ownerDocument = { defaultView: win };
  host.matches = selector => selector === 'canvas.interactive';
  const app = { activeTool: { type: 'selection' }, ...patch };
  const press = [], motion = [], grid = [];
  const api = {
    getAppState: () => app,
    onPointerDown(fn) { this.start = fn; return () => { this.start = null; }; },
    onPointerUp(fn) { this.end = fn; return () => { this.end = null; }; },
    updateScene({ appState, captureUpdate }) {
      assert.equal(captureUpdate, 'NEVER');
      Object.assign(app, appState);
      grid.push(app.gridModeEnabled);
    },
  };
  const remove = installWorkbenchAlignment(host, api);
  t.after(remove);
  host.addEventListener('pointerdown', event => {
    if (event.cancelBubble) return;
    press.push(event);
    const onMove = e => { if (e instanceof win.PointerEvent && e.button === -1) motion.push(e); };
    win.addEventListener('pointermove', onMove);
    api.start?.(app.activeTool, {
      hit: { element: { id: 'object' } }, resize: {},
      eventListeners: { onMove, onUp: api.end },
    }, omitEvent ? undefined : event);
  });
  const emit = (type, init = {}) => {
    const event = new TestPointer(type, {
      clientX: 120, clientY: 80, pointerId: 1, isPrimary: true,
      button: 0, buttons: 1, pointerType: 'mouse', ctrlKey: false, metaKey: false, ...init,
    });
    (type === 'pointerdown' ? host : win).dispatchEvent(event);
  };
  return { emit, press, motion, grid, remove };
}

test('only a primary selection drag can defer the modified press', t => {
  for (const patch of [
    { viewModeEnabled: true }, { editingTextElement: {} }, { editingLinearElement: {} },
    { croppingElementId: 'img' }, { activeTool: { type: 'rectangle' } },
  ]) {
    const { emit, press } = setup(t, patch);
    emit('pointerdown', { ctrlKey: true });
    assert.equal(press.length, 1);
  }
  const { emit, press } = setup(t);
  for (const patch of [{ button: 2 }, { isPrimary: false }, { pointerType: 'touch' }]) {
    emit('pointerdown', { ctrlKey: true, ...patch });
  }
  assert.equal(press.length, 3);
});

test('a foreign pointer or ordinary shortcut cannot toggle alignment', t => {
  const { emit, motion } = setup(t);
  emit('pointerdown');
  emit('pointermove', { pointerId: 2, clientX: 151 });
  emit('keydown', { key: 'Control', ctrlKey: true });
  emit('pointermove', { clientX: 150 });
  emit('keydown', { key: 's', ctrlKey: true });
  assert.equal(motion.length, 0);
});

test('an enabled grid is suspended only while snapping, then restored on cancellation', t => {
  const { emit, grid } = setup(t, { gridModeEnabled: true });
  emit('pointerdown');
  emit('pointermove', { ctrlKey: true, clientX: 156 });
  emit('pointermove', { ctrlKey: true, clientX: 158 });
  emit('pointercancel', { pointerId: 3 });
  assert.deepEqual(grid, [false]);
  emit('pointercancel');
  emit('pointermove', { ctrlKey: true });
  assert.deepEqual(grid, [false, true]);
});

test('modified clicks retain the native shortcut but modified drags start without marquee mode', t => {
  const { emit, press } = setup(t);
  emit('pointerdown', { ctrlKey: true });
  assert.equal(press.length, 0);
  emit('pointerup', { ctrlKey: true });
  assert.equal(press[0].ctrlKey, true);
  emit('blur');
  emit('pointerdown', { ctrlKey: true });
  emit('pointermove', { ctrlKey: true, clientX: 137 });
  assert.equal(press[1].ctrlKey, false);
  assert.equal(press[1].clientX, 120);
});

test('a modifier change resamples the exact last coordinates, including when the API omits its event argument', t => {
  const { emit, motion } = setup(t, {}, true);
  emit('pointerdown');
  emit('pointermove', { clientX: 155, clientY: 96 });
  emit('keydown', { key: 'Control', ctrlKey: true });
  emit('keyup', { key: 'Control', ctrlKey: false });
  assert.deepEqual(motion.map(e => [e.clientX, e.clientY, e.ctrlKey]), [
    [155, 96, true], [155, 96, false],
  ]);
});
