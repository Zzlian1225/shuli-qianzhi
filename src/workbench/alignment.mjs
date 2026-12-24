// Excalidraw 0.18 treats a Ctrl-down as a marquee, but Ctrl during motion as
// temporary object snapping. Start a modified drag with a plain pointerdown.
// Excalidraw handles geometry, grouping, zoom, guides and undo.
const modified = event => event.ctrlKey || event.metaKey;

function canStart(event, state) {
  return event?.button === 0 && event.isPrimary && event.pointerType !== 'touch' &&
    event.target?.matches?.('canvas.interactive') && state.activeTool?.type === 'selection' &&
    !state.viewModeEnabled && !state.editingTextElement && !state.editingLinearElement &&
    !state.croppingElementId && !state.openDialog;
}

export function installWorkbenchAlignment(host, api) {
  const win = host.ownerDocument.defaultView;
  const nativeKey = /Mac|iPod|iPhone|iPad/.test(win.navigator.platform) ? 'metaKey' : 'ctrlKey';
  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };
  let pending, press, drag, replaying = false;

  function pointer(source, type, held) {
    return new win.PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true,
      pointerId: source.pointerId, pointerType: source.pointerType, isPrimary: source.isPrimary,
      clientX: source.clientX, clientY: source.clientY, screenX: source.screenX, screenY: source.screenY,
      button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
      shiftKey: source.shiftKey, altKey: source.altKey, ctrlKey: held, metaKey: held,
    });
  }

  function updateGrid(snapping) {
    // Native grid mode makes Ctrl bypass both grid and object snapping.
    // Only suspend a previously enabled grid for this gesture.
    if (snapping && !drag.gridPaused && api.getAppState().gridModeEnabled) {
      drag.gridPaused = true;
      api.updateScene({ appState: { gridModeEnabled: false }, captureUpdate: 'NEVER' });
    } else if (!snapping && drag.gridPaused) {
      drag.gridPaused = false;
      api.updateScene({ appState: { gridModeEnabled: true }, captureUpdate: 'NEVER' });
    }
  }

  function finish() {
    if (drag) updateGrid(false);
    pending = press = drag = null;
  }

  const unsubscribeDown = api.onPointerDown((tool, down, event) => {
    // The API emitter includes the React event, unlike the component callback.
    const source = event?.nativeEvent ?? event ?? press;
    if (tool?.type !== 'selection' || !canStart(source, api.getAppState()) ||
        down?.resize?.handleType || down?.hit?.element?.locked ||
        !(down?.hit?.element || down?.hit?.hasHitCommonBoundingBoxOfSelectedElements)) return;
    drag = { id: source.pointerId, down, last: null, gridPaused: false };
  });
  const unsubscribeUp = api.onPointerUp(finish);

  // A click without movement retains Ctrl/Cmd, e.g. for selecting a group
  // member. Do not intercept a right click, pen shortcut or drawing tool.
  host.addEventListener('pointerdown', event => {
    if (!canStart(event, api.getAppState())) return;
    press = event;
    if (replaying || !modified(event) || pending || drag) return;
    pending = event;
    event.stopPropagation();
  }, capture);

  function startPending(held) {
    const start = pending;
    pending = null;
    replaying = true;
    try { start.target.dispatchEvent(pointer(start, 'pointerdown', held)); }
    finally { replaying = false; }
  }

  win.addEventListener('pointermove', event => {
    if (!(event.buttons & 1)) return;
    if (pending?.pointerId === event.pointerId) {
      if (pending.clientX === event.clientX && pending.clientY === event.clientY) return;
      startPending(false);
    }
    if (drag?.id !== event.pointerId) return;
    drag.last = event;
    updateGrid(modified(event));
    if (modified(event) && !event[nativeKey]) {
      // Cmd on Windows/Linux or Ctrl on macOS. Only translate drag moves.
      event.stopImmediatePropagation();
      event.target.dispatchEvent(pointer(event, 'pointermove', true));
    }
  }, capture);

  win.addEventListener('pointerup', event => {
    if (pending?.pointerId === event.pointerId) startPending(true);
  }, capture);

  function toggle(event) {
    if (!drag?.last || event.repeat || !['Control', 'Meta'].includes(event.key)) return;
    const held = modified(event);
    if (held === modified(drag.last)) return;
    // Re-sample the last position so guide lines and coordinates also update
    // when the user presses or releases the key without moving the mouse.
    const move = drag.down.eventListeners?.onMove;
    if (typeof move !== 'function') return;
    move.flush?.();
    updateGrid(held);
    drag.last = pointer(drag.last, 'pointermove', held);
    move(drag.last);
  }
  win.addEventListener('keydown', toggle, capture);
  win.addEventListener('keyup', toggle, capture);

  function cancel(event) {
    if (event?.type === 'pointercancel' && event.pointerId !== (drag?.id ?? pending?.pointerId)) return;
    if (drag?.last) drag.down.eventListeners?.onUp?.(pointer(drag.last, 'pointerup', false));
    finish();
  }
  win.addEventListener('pointercancel', cancel, capture);
  win.addEventListener('blur', cancel, { signal: listeners.signal });
  return () => {
    cancel();
    listeners.abort();
    unsubscribeDown();
    unsubscribeUp();
  };
}
