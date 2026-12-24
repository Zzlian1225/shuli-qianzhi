function positiveNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new RangeError(`${label} must be positive`);
  return number;
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new RangeError(`${label} must be a positive integer`);
  return number;
}

function transactionId(transaction) {
  const id = String(transaction?.id || "").trim();
  if (!id || !Array.isArray(transaction?.operations) || !transaction.operations.length) throw new TypeError("buffered transaction requires an ID and operations");
  return id;
}

export function createOperationBuffer({
  flush,
  idleMs = 800,
  maxOperations = 20,
  maxWaitMs = 2000,
  timers = globalThis,
  now = () => Date.now(),
} = {}) {
  if (typeof flush !== "function") throw new TypeError("flush callback is required");
  const idleDelay = positiveNumber(idleMs, "idleMs");
  const operationLimit = positiveInteger(maxOperations, "maxOperations");
  const maximumDelay = positiveNumber(maxWaitMs, "maxWaitMs");
  if (maximumDelay < idleDelay) throw new RangeError("maxWaitMs cannot be shorter than idleMs");
  if (typeof timers?.setTimeout !== "function" || typeof timers?.clearTimeout !== "function" || typeof now !== "function") throw new TypeError("timer and clock functions are required");

  let queue = [];
  let firstQueuedAt = null;
  let idleTimer = null;
  let maximumTimer = null;
  let chain = Promise.resolve();
  let closed = false;
  const pendingIds = new Set();

  function clearTimers() {
    if (idleTimer !== null) timers.clearTimeout(idleTimer);
    if (maximumTimer !== null) timers.clearTimeout(maximumTimer);
    idleTimer = null;
    maximumTimer = null;
  }

  function invokeFromTimer(reason) {
    void forceFlush(reason).catch(() => {});
  }

  function schedule() {
    if (!queue.length || closed) return;
    if (idleTimer !== null) timers.clearTimeout(idleTimer);
    idleTimer = timers.setTimeout(() => invokeFromTimer("idle"), idleDelay);
    if (maximumTimer === null) {
      const elapsed = Math.max(0, Number(now()) - Number(firstQueuedAt));
      maximumTimer = timers.setTimeout(() => invokeFromTimer("max-wait"), Math.max(0, maximumDelay - elapsed));
    }
  }

  function push(transaction) {
    if (closed) throw new Error("operation buffer is closed");
    const id = transactionId(transaction);
    if (pendingIds.has(id)) return false;
    if (!queue.length) firstQueuedAt = Number(now());
    queue.push(transaction);
    pendingIds.add(id);
    schedule();
    if (queue.length >= operationLimit) invokeFromTimer("count");
    return true;
  }

  function forceFlush(reason = "manual") {
    clearTimers();
    if (!queue.length) return chain;
    const batch = queue;
    const queuedAt = firstQueuedAt;
    queue = [];
    firstQueuedAt = null;
    const meta = Object.freeze({ reason: String(reason || "manual"), firstQueuedAt: queuedAt, operationCount: batch.length });
    const run = chain.then(() => flush(Object.freeze([...batch]), meta)).then((result) => {
      batch.forEach((transaction) => pendingIds.delete(String(transaction.id)));
      if (queue.length) schedule();
      return result;
    }).catch((error) => {
      queue = [...batch, ...queue];
      firstQueuedAt = queuedAt;
      if (!closed) schedule();
      throw error;
    });
    chain = run.catch(() => {});
    return run;
  }

  function close() {
    if (closed) return chain;
    const closing = forceFlush("close");
    closed = true;
    clearTimers();
    return closing;
  }

  return Object.freeze({ push, forceFlush, pendingCount: () => queue.length, close });
}
