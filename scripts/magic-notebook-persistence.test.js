import test from "node:test";
import assert from "node:assert/strict";
import { createNotebookPersistence } from "../src/magic-notebook/persistence.mjs";

function createScheduler() {
  let pending = null;
  let identifier = 0;
  return {
    schedule(callback, delay) {
      pending = { callback, delay, id: ++identifier };
      return pending.id;
    },
    cancel(id) {
      if (pending?.id === id) pending = null;
    },
    pending: () => pending,
  };
}

test("journal acknowledgement is immediate and the latest notebook checkpoints after 700ms idle", async () => {
  const calls = [];
  const metrics = [];
  const scheduler = createScheduler();
  let notebook = { id: "magic-persist", revision: 1 };
  const storage = {
    async saveTransaction(value, transaction) { calls.push(["journal", value.revision, transaction.id]); },
    async saveNotebook(value) { calls.push(["checkpoint", value.revision]); },
  };
  const monitor = {
    start(name) {
      metrics.push(["start", name]);
      return { end: () => metrics.push(["end", name]) };
    },
  };
  const persistence = createNotebookPersistence({
    storage,
    getNotebook: () => notebook,
    monitor,
    schedule: scheduler.schedule,
    cancel: scheduler.cancel,
  });

  await persistence.journal({ id: "tx-1", operations: [{}] });
  assert.deepEqual(calls, [["journal", 1, "tx-1"]]);
  assert.equal(scheduler.pending().delay, 700);
  assert.deepEqual(metrics, [["start", "localPersist"], ["end", "localPersist"]]);

  notebook = { id: "magic-persist", revision: 2 };
  await persistence.journal({ id: "tx-2", operations: [{}] });
  await persistence.flush();
  assert.deepEqual(calls.at(-1), ["checkpoint", 2]);
  assert.equal(scheduler.pending(), null);
});

test("a bounded journal schedules a checkpoint without blocking the journal write", async () => {
  const scheduler = createScheduler();
  const calls = [];
  const notebook = { id: "magic-bounded", revision: 2 };
  const persistence = createNotebookPersistence({
    storage: {
      async saveTransaction(_value, transaction) { calls.push(["journal", transaction.id]); },
      async saveNotebook(value) { calls.push(["checkpoint", value.revision]); },
    },
    getNotebook: () => notebook,
    maxJournalEntries: 2,
    schedule: scheduler.schedule,
    cancel: scheduler.cancel,
  });

  await persistence.journal({ id: "tx-1", operations: [{}] });
  await persistence.journal({ id: "tx-2", operations: [{}] });
  assert.deepEqual(calls, [["journal", "tx-1"], ["journal", "tx-2"]]);
  assert.equal(scheduler.pending().delay, 0);
  await persistence.flush();
  assert.deepEqual(calls.at(-1), ["checkpoint", 2]);
});

test("a checkpoint never overtakes an in-flight journal on slower devices", async () => {
  const calls = [];
  let releaseJournal;
  let markJournalStarted;
  const journalGate = new Promise((resolve) => { releaseJournal = resolve; });
  const journalStarted = new Promise((resolve) => { markJournalStarted = resolve; });
  let notebook = { id: "magic-ordered-writes", revision: 1 };
  const persistence = createNotebookPersistence({
    storage: {
      async saveTransaction(_value, transaction) {
        calls.push(["journal-start", transaction.id]);
        markJournalStarted();
        await journalGate;
        calls.push(["journal-end", transaction.id]);
      },
      async saveNotebook(value) { calls.push(["checkpoint", value.revision]); },
    },
    getNotebook: () => notebook,
  });

  const journal = persistence.journal({ id: "tx-slow", operations: [{}] });
  notebook = { id: "magic-ordered-writes", revision: 2 };
  const flush = persistence.flush();
  await journalStarted;
  assert.deepEqual(calls, [["journal-start", "tx-slow"]]);
  releaseJournal();
  await Promise.all([journal, flush]);
  assert.deepEqual(calls, [["journal-start", "tx-slow"], ["journal-end", "tx-slow"], ["checkpoint", 2]]);
});

function createClock() {
  let time = 0;
  let nextId = 0;
  const jobs = new Map();
  return {
    now: () => time,
    setTimeout(callback, delay) { const id = ++nextId; jobs.set(id, { callback, at: time + delay }); return id; },
    clearTimeout(id) { jobs.delete(id); },
    advance(ms) {
      time += ms;
      while (true) {
        const due = [...jobs].filter(([, job]) => job.at <= time).sort((a, b) => a[1].at - b[1].at);
        if (!due.length) break;
        due.forEach(([id, job]) => { jobs.delete(id); job.callback(); });
      }
    },
    async settle() { for (let index = 0; index < 8; index += 1) await Promise.resolve(); },
  };
}

test("enqueue batches local transactions after 800ms without blocking the caller", async () => {
  const clock = createClock();
  const calls = [];
  const states = [];
  const acknowledged = [];
  const notebook = { id: "magic-buffered", revision: 2, title: "Buffered", subjectId: "analysis" };
  const persistence = createNotebookPersistence({
    storage: {
      async saveTransactionBatch(value, transactions) {
        calls.push(["batch", value.revision, transactions.map((transaction) => transaction.id)]);
        return { batchId: "local:1:2", firstSequence: 1, lastSequence: 2, transactions };
      },
      async saveNotebook(value) { calls.push(["checkpoint", value.revision]); },
    },
    getNotebook: () => notebook,
    timers: clock,
    now: clock.now,
    onState: (state) => states.push(state),
    onLocalBatch: (batch) => acknowledged.push(batch.batchId),
  });

  assert.equal(persistence.enqueue({ id: "tx-1", operations: [{}] }), true);
  assert.equal(persistence.enqueue({ id: "tx-2", operations: [{}] }), true);
  assert.equal(calls.length, 0);
  clock.advance(799); await clock.settle();
  assert.equal(calls.length, 0);
  clock.advance(1); await clock.settle();
  assert.deepEqual(calls[0], ["batch", 2, ["tx-1", "tx-2"]]);
  assert.deepEqual(acknowledged, ["local:1:2"]);
  assert.ok(states.some((state) => state.phase === "writing" && state.pendingLocal === 2));
  assert.ok(states.some((state) => state.phase === "local-saved"));
});

test("forced flush waits for the atomic batch before checkpointing the latest snapshot", async () => {
  let releaseBatch;
  let markStarted;
  const gate = new Promise((resolve) => { releaseBatch = resolve; });
  const started = new Promise((resolve) => { markStarted = resolve; });
  const calls = [];
  const notebook = { id: "magic-force-batch", revision: 3, title: "Latest", subjectId: "analysis" };
  const persistence = createNotebookPersistence({
    storage: {
      async saveTransactionBatch(_value, transactions) { calls.push(["batch-start", transactions[0].id]); markStarted(); await gate; calls.push(["batch-end"]); return { firstSequence: 4, lastSequence: 4, transactions }; },
      async saveNotebook(value) { calls.push(["checkpoint", value.revision]); },
    },
    getNotebook: () => notebook,
  });
  persistence.enqueue({ id: "tx-force", operations: [{}] });
  const flushing = persistence.flush("visibility-hidden");
  await started;
  assert.deepEqual(calls, [["batch-start", "tx-force"]]);
  releaseBatch();
  await flushing;
  assert.deepEqual(calls, [["batch-start", "tx-force"], ["batch-end"], ["checkpoint", 3]]);
  assert.equal(persistence.pendingCount(), 0);
});
