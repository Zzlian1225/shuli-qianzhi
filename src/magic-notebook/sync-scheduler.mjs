function positiveDelay(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new RangeError(`${label} must be positive`);
  return number;
}

function batchId(batch) {
  const id = String(batch?.batchId || batch?.id || "").trim();
  const first = Number(batch?.firstSequence);
  const last = Number(batch?.lastSequence);
  if (!id || !Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || !Array.isArray(batch?.transactions) || !batch.transactions.length) {
    throw new TypeError("sync batch requires ID, ordered sequences, and transactions");
  }
  return id;
}

export function createNotebookSyncScheduler({
  sendBatch,
  idleMs = 5000,
  maxWaitMs = 30000,
  timers = globalThis,
  now = () => Date.now(),
  online = () => globalThis.navigator?.onLine !== false,
  onSynced = () => {},
  onState = () => {},
} = {}) {
  if (typeof sendBatch !== "function" || typeof online !== "function" || typeof onSynced !== "function" || typeof onState !== "function") throw new TypeError("sync scheduler callbacks are required");
  const idleDelay = positiveDelay(idleMs, "idleMs");
  const maximumDelay = positiveDelay(maxWaitMs, "maxWaitMs");
  if (maximumDelay < idleDelay) throw new RangeError("maxWaitMs cannot be shorter than idleMs");
  if (typeof timers?.setTimeout !== "function" || typeof timers?.clearTimeout !== "function" || typeof now !== "function") throw new TypeError("sync scheduler timer and clock functions are required");

  let queue = [];
  let firstQueuedAt = null;
  let idleTimer = null;
  let maximumTimer = null;
  let chain = Promise.resolve();
  let activeFlush = null;
  const pendingIds = new Set();

  function state(phase, extra = {}) {
    const value = Object.freeze({ phase, pendingRemote: queue.length, ...extra });
    onState(value);
    return value;
  }

  function clearTimers() {
    if (idleTimer !== null) timers.clearTimeout(idleTimer);
    if (maximumTimer !== null) timers.clearTimeout(maximumTimer);
    idleTimer = null;
    maximumTimer = null;
  }

  function invoke(reason) {
    void flush(reason).catch(() => {});
  }

  function schedule() {
    if (!queue.length) return;
    if (idleTimer !== null) timers.clearTimeout(idleTimer);
    idleTimer = timers.setTimeout(() => invoke("idle"), idleDelay);
    if (maximumTimer === null) {
      const elapsed = Math.max(0, Number(now()) - Number(firstQueuedAt));
      maximumTimer = timers.setTimeout(() => invoke("max-wait"), Math.max(0, maximumDelay - elapsed));
    }
  }

  function enqueue(batch) {
    const id = batchId(batch);
    if (pendingIds.has(id)) return false;
    if (!queue.length) firstQueuedAt = Number(now());
    queue.push(batch);
    pendingIds.add(id);
    schedule();
    state("waiting-sync");
    return true;
  }

  function flush(reason = "idle") {
    if (activeFlush) return activeFlush;
    if (!queue.length) return chain.then(() => false);
    if (!online()) { schedule(); state("waiting-sync", { offline: true }); return Promise.resolve(false); }
    clearTimers();
    const sending = [...queue];
    const sendingIds = new Set(sending.map(batchId));
    state("syncing", { reason: String(reason), batchCount: sending.length });
    const payload = Object.freeze({ reason: String(reason || "idle"), batches: Object.freeze(sending) });
    const run = chain.then(() => sendBatch(payload)).then(async (result) => {
      await onSynced(Object.freeze(sending), result);
      queue = queue.filter((batch) => !sendingIds.has(batchId(batch)));
      sendingIds.forEach((id) => pendingIds.delete(id));
      firstQueuedAt = queue.length ? Number(now()) : null;
      if (queue.length) schedule();
      state("synced", { batchCount: sending.length });
      return true;
    }).catch((error) => {
      schedule();
      state("sync-failed", { error: String(error?.message || error) });
      throw error;
    });
    let guarded;
    guarded = run.finally(() => { if (activeFlush === guarded) activeFlush = null; });
    activeFlush = guarded;
    chain = guarded.catch(() => {});
    return guarded;
  }

  return Object.freeze({ enqueue, flush, pendingCount: () => queue.length });
}
