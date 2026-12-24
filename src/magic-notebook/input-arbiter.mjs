const POINTER_TYPES = new Set(["pen", "touch", "mouse"]);

function normalizedPointer(event) {
  const pointerId = Number(event?.pointerId);
  const pointerType = String(event?.pointerType || "");
  const clientX = Number(event?.clientX);
  const clientY = Number(event?.clientY);
  if (!Number.isFinite(pointerId)) throw new TypeError("pointerId is required");
  if (!POINTER_TYPES.has(pointerType)) throw new TypeError("pointerType must be pen, touch, or mouse");
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) throw new TypeError("pointer coordinates must be finite");
  return { pointerId, pointerType, clientX, clientY, buttons: Number(event?.buttons || 0) };
}

function freezePoint(point) {
  return Object.freeze({ x: point.x, y: point.y, startX: point.startX, startY: point.startY, pointerId: point.pointerId });
}

export function createInputArbiter({ panThreshold = 8 } = {}) {
  const threshold = Number(panThreshold);
  if (!Number.isFinite(threshold) || threshold < 1) throw new RangeError("pan threshold must be at least one pixel");
  const pointers = new Map();
  let owner = "none";
  let touchMode = "none";

  const output = (action, extra = {}) => Object.freeze({ action, ...extra });
  const touchPoints = () => Object.freeze([...pointers.values()].filter((point) => point.pointerType === "touch").map(freezePoint));

  function pointerDown(rawEvent) {
    const event = normalizedPointer(rawEvent);
    if (event.pointerType === "pen") {
      if (owner === "pen") return output("ignore");
      const preempted = owner === "touch" || owner === "pan" || owner === "pinch" ? "touch" : owner === "mouse" ? "mouse" : undefined;
      pointers.clear();
      pointers.set(event.pointerId, { ...event, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
      owner = "pen";
      touchMode = "none";
      return output("pen.begin", preempted ? { preempted } : {});
    }
    if (owner === "pen") return output("ignore");
    if (event.pointerType === "mouse") {
      if (owner !== "none") return output("ignore");
      pointers.set(event.pointerId, { ...event, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
      owner = "mouse";
      return output("mouse.begin");
    }
    if (owner === "mouse" || pointers.has(event.pointerId) || touchPoints().length >= 2) return output("ignore");
    pointers.set(event.pointerId, { ...event, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
    owner = touchPoints().length === 2 ? "pinch" : "touch";
    touchMode = owner === "pinch" ? "pinch" : "pending";
    return owner === "pinch" ? output("pinch.begin", { points: touchPoints() }) : output("touch.pending");
  }

  function pointerMove(rawEvent) {
    const event = normalizedPointer(rawEvent);
    const point = pointers.get(event.pointerId);
    if (owner === "pen") return event.pointerType === "pen" && point ? output("pen.move") : output("ignore");
    if (owner === "mouse") return event.pointerType === "mouse" && point ? output("mouse.move") : output("ignore");
    if (!point || event.pointerType !== "touch") return output("ignore");
    const previous = { x: point.x, y: point.y };
    point.x = event.clientX;
    point.y = event.clientY;
    if (touchPoints().length === 2) {
      owner = "pinch";
      touchMode = "pinch";
      return output("pinch.move", { points: touchPoints() });
    }
    const distance = Math.hypot(point.x - point.startX, point.y - point.startY);
    if (owner !== "pan" && distance < threshold) return output("touch.pending");
    const action = owner === "pan" ? "pan.move" : "pan.begin";
    owner = "pan";
    touchMode = "pan";
    return output(action, { delta: Object.freeze({ x: point.x - previous.x, y: point.y - previous.y }) });
  }

  function finish(rawEvent, cancelled) {
    const event = normalizedPointer(rawEvent);
    const point = pointers.get(event.pointerId);
    if (!point) return output("ignore");
    if (owner === "pen") {
      if (event.pointerType !== "pen") return output("ignore");
      pointers.delete(event.pointerId);
      owner = "none";
      touchMode = "none";
      return output(cancelled ? "pen.cancel" : "pen.end");
    }
    if (owner === "mouse") {
      if (event.pointerType !== "mouse") return output("ignore");
      pointers.delete(event.pointerId);
      owner = "none";
      return output(cancelled ? "mouse.cancel" : "mouse.end");
    }
    if (event.pointerType !== "touch") return output("ignore");
    const previousOwner = owner;
    pointers.delete(event.pointerId);
    const remaining = touchPoints();
    if (remaining.length) {
      const survivor = pointers.get(remaining[0].pointerId);
      survivor.startX = survivor.x;
      survivor.startY = survivor.y;
      owner = "touch";
      touchMode = "pending";
    } else {
      owner = "none";
      touchMode = "none";
    }
    if (cancelled) return output("touch.cancel");
    if (previousOwner === "pinch") return output("pinch.end", { points: remaining });
    if (previousOwner === "pan") return output("pan.end");
    return output("touch.end");
  }

  function reset() {
    pointers.clear();
    owner = "none";
    touchMode = "none";
  }

  return Object.freeze({
    pointerDown,
    pointerMove,
    pointerUp: (event) => finish(event, false),
    pointerCancel: (event) => finish(event, true),
    snapshot: () => Object.freeze({ owner, pointerCount: pointers.size, touchMode }),
    reset,
  });
}
