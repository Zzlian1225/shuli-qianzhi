function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function axisVelocity(position, start, end, threshold, maximum) {
  if (position < start + threshold) {
    const ratio = Math.min(1, Math.max(0, (start + threshold - position) / threshold));
    return -maximum * ratio * ratio;
  }
  if (position > end - threshold) {
    const ratio = Math.min(1, Math.max(0, (position - (end - threshold)) / threshold));
    return maximum * ratio * ratio;
  }
  return 0;
}

export function edgeScrollVelocity(point, rect, { threshold = 64, maxSpeed = 32 } = {}) {
  const width = finite(rect?.width, finite(rect?.right) - finite(rect?.left));
  const height = finite(rect?.height, finite(rect?.bottom) - finite(rect?.top));
  const left = finite(rect?.left);
  const top = finite(rect?.top);
  const right = finite(rect?.right, left + width);
  const bottom = finite(rect?.bottom, top + height);
  const xThreshold = Math.min(Math.max(1, threshold), Math.max(1, width / 2));
  const yThreshold = Math.min(Math.max(1, threshold), Math.max(1, height / 2));
  return Object.freeze({
    x: axisVelocity(finite(point?.x), left, right, xThreshold, maxSpeed),
    y: axisVelocity(finite(point?.y), top, bottom, yThreshold, maxSpeed),
  });
}

export function createEdgeAutoscroll({
  viewport,
  requestFrame = (callback) => requestAnimationFrame(callback),
  cancelFrame = (id) => cancelAnimationFrame(id),
  onScroll = () => {},
  options,
} = {}) {
  if (!viewport?.getBoundingClientRect) throw new TypeError("autoscroll viewport is required");
  let pointer = null;
  let frame = null;
  let lastTime = null;

  function stop() {
    pointer = null;
    lastTime = null;
    if (frame !== null) cancelFrame(frame);
    frame = null;
  }

  function schedule() {
    if (frame === null && pointer) frame = requestFrame(tick);
  }

  function tick(time) {
    frame = null;
    if (!pointer) return;
    const velocity = edgeScrollVelocity(pointer, viewport.getBoundingClientRect(), options);
    if (!velocity.x && !velocity.y) return stop();
    const elapsed = lastTime === null ? 16 : Math.min(32, Math.max(4, finite(time) - lastTime));
    lastTime = finite(time);
    const factor = elapsed / 16;
    const maximumLeft = Math.max(0, finite(viewport.scrollWidth) - finite(viewport.clientWidth));
    const maximumTop = Math.max(0, finite(viewport.scrollHeight) - finite(viewport.clientHeight));
    const beforeLeft = finite(viewport.scrollLeft);
    const beforeTop = finite(viewport.scrollTop);
    viewport.scrollLeft = Math.min(maximumLeft, Math.max(0, beforeLeft + velocity.x * factor));
    viewport.scrollTop = Math.min(maximumTop, Math.max(0, beforeTop + velocity.y * factor));
    if (viewport.scrollLeft !== beforeLeft || viewport.scrollTop !== beforeTop) onScroll({ x: viewport.scrollLeft - beforeLeft, y: viewport.scrollTop - beforeTop });
    schedule();
  }

  function update(point) {
    pointer = { x: finite(point?.x), y: finite(point?.y) };
    const velocity = edgeScrollVelocity(pointer, viewport.getBoundingClientRect(), options);
    if (!velocity.x && !velocity.y) return stop();
    schedule();
    return velocity;
  }

  return Object.freeze({
    update,
    stop,
    get active() { return frame !== null; },
  });
}
