import { createOperationBuffer } from "./operation-buffer.mjs";

export function createNotebookPersistence({
  storage,
  getNotebook,
  monitor = null,
  delayMs = 700,
  maxJournalEntries = 24,
  idleMs = 800,
  maxOperations = 20,
  maxWaitMs = 2000,
  schedule = (callback, delay) => setTimeout(callback, delay),
  cancel = (identifier) => clearTimeout(identifier),
  timers = null,
  now = () => Date.now(),
  onState = () => {},
  onLocalBatch = () => {},
} = {}) {
  const canSaveBatch = typeof storage?.saveTransactionBatch === "function";
  const canSaveSingle = typeof storage?.saveTransaction === "function";
  if ((!canSaveBatch && !canSaveSingle) || typeof storage?.saveNotebook !== "function") throw new TypeError("storage persistence methods are required");
  if (typeof getNotebook !== "function") throw new TypeError("getNotebook is required");
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("delayMs must be non-negative");
  if (!Number.isInteger(maxJournalEntries) || maxJournalEntries < 1) throw new RangeError("maxJournalEntries must be positive");
  if (typeof onState !== "function" || typeof onLocalBatch !== "function") throw new TypeError("persistence callbacks must be functions");

  const operationTimers = timers || { setTimeout: schedule, clearTimeout: cancel };
  let checkpointTimer = null;
  let pendingEntries = 0;
  let checkpointChain = Promise.resolve();
  let acknowledgedSequence = 0;
  const inFlightBatches = new Set();
  let buffer;

  function state(phase, extra = {}) {
    const snapshot = Object.freeze({
      phase,
      pendingLocal: (buffer?.pendingCount?.() || 0) + pendingEntries + inFlightBatches.size,
      pendingRemote: 0,
      ...extra,
    });
    onState(snapshot);
    return snapshot;
  }

  function clearScheduledCheckpoint() {
    if (checkpointTimer !== null) cancel(checkpointTimer);
    checkpointTimer = null;
  }

  function scheduleCheckpoint(delay) {
    clearScheduledCheckpoint();
    checkpointTimer = schedule(() => {
      checkpointTimer = null;
      void checkpoint().catch(() => {});
    }, delay);
  }

  async function saveBatch(transactions, meta) {
    const snapshot = getNotebook();
    const span = monitor?.start?.("localPersist", { notebookId: snapshot.id, transactionCount: transactions.length, reason: meta.reason });
    state("saving", { reason: meta.reason, transactionCount: transactions.length });
    const write = canSaveBatch
      ? Promise.resolve(storage.saveTransactionBatch(snapshot, transactions))
      : Promise.all(transactions.map((transaction) => storage.saveTransaction(snapshot, transaction))).then((results) => ({
        batchId: `legacy:${snapshot.id}:${transactions.map((transaction) => transaction.id).join(",")}`,
        firstSequence: Math.min(...results.map((result) => Number(result?.journalSequence || 0))),
        lastSequence: Math.max(...results.map((result) => Number(result?.journalSequence || 0))),
        transactions,
      }));
    inFlightBatches.add(write);
    try {
      const acknowledgement = await write;
      pendingEntries += transactions.length;
      acknowledgedSequence = Math.max(acknowledgedSequence, Number(acknowledgement?.lastSequence || acknowledgement?.journalSequence || 0));
      onLocalBatch(Object.freeze({ ...acknowledgement, notebookId: snapshot.id, transactions: Object.freeze([...transactions]) }));
      scheduleCheckpoint(pendingEntries >= maxJournalEntries ? 0 : delayMs);
      state("local-saved", { batchId: acknowledgement?.batchId || null, transactionCount: transactions.length });
      return acknowledgement;
    } catch (error) {
      state("saving", { error: String(error?.message || error), failed: true });
      throw error;
    } finally {
      inFlightBatches.delete(write);
      span?.end();
    }
  }

  buffer = createOperationBuffer({ flush: saveBatch, idleMs, maxOperations, maxWaitMs, timers: operationTimers, now });

  function enqueue(transaction) {
    const accepted = buffer.push(transaction);
    if (accepted) state("writing");
    return accepted;
  }

  async function journal(transaction) {
    enqueue(transaction);
    await buffer.forceFlush("legacy-journal");
    return getNotebook();
  }

  function checkpoint({ force = false } = {}) {
    clearScheduledCheckpoint();
    const capturedEntries = pendingEntries;
    if (!force && capturedEntries === 0) return checkpointChain;
    const snapshot = getNotebook();
    const capturedBatches = [...inFlightBatches];
    const baseSequence = acknowledgedSequence;
    pendingEntries = Math.max(0, pendingEntries - capturedEntries);
    checkpointChain = checkpointChain.catch(() => {}).then(async () => {
      try {
        const batchResults = await Promise.all(capturedBatches);
        const throughJournalSequence = batchResults.reduce((maximum, result) => Math.max(maximum, Number(result?.lastSequence || result?.journalSequence || 0)), baseSequence);
        await storage.saveNotebook(snapshot, { throughJournalSequence });
        state("local-saved", { checkpointRevision: snapshot.revision });
      } catch (error) {
        pendingEntries += capturedEntries;
        scheduleCheckpoint(delayMs);
        throw error;
      }
    });
    return checkpointChain;
  }

  async function flush(reason = "manual") {
    clearScheduledCheckpoint();
    await buffer.forceFlush(reason);
    await checkpoint({ force: pendingEntries === 0 });
    while (pendingEntries > 0) await checkpoint();
    return state("local-saved");
  }

  async function close() {
    clearScheduledCheckpoint();
    await buffer.close();
    await checkpoint({ force: pendingEntries === 0 });
    while (pendingEntries > 0) await checkpoint();
  }

  return Object.freeze({
    enqueue,
    journal,
    checkpoint,
    flush,
    close,
    pendingCount: () => buffer.pendingCount() + pendingEntries + inFlightBatches.size,
    bufferedCount: () => buffer.pendingCount(),
  });
}
