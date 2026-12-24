import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/sync-scheduler.mjs").catch(() => ({}));
const { createNotebookSyncScheduler } = module;

function fakeClock() {
  let time = 0;
  let id = 0;
  const jobs = new Map();
  return {
    now: () => time,
    setTimeout(callback, delay) { const key = ++id; jobs.set(key, { at: time + delay, callback }); return key; },
    clearTimeout(key) { jobs.delete(key); },
    advance(ms) {
      time += ms;
      while (true) {
        const due = [...jobs].filter(([, job]) => job.at <= time).sort((a, b) => a[1].at - b[1].at);
        if (!due.length) break;
        due.forEach(([key, job]) => { jobs.delete(key); job.callback(); });
      }
    },
    async settle() { for (let index = 0; index < 10; index += 1) await Promise.resolve(); },
  };
}

const batch = (sequence) => Object.freeze({ batchId: `batch-${sequence}`, notebookId: "notebook-1", firstSequence: sequence + 1, lastSequence: sequence + 1, transactions: Object.freeze([{ id: `tx-${sequence}`, operations: [{}] }]) });

test("continuous writing produces one ordered remote request after five seconds idle", async () => {
  assert.equal(typeof createNotebookSyncScheduler, "function", "sync scheduler must be implemented");
  const clock = fakeClock();
  const sent = [];
  const scheduler = createNotebookSyncScheduler({ sendBatch: async (payload) => sent.push(payload), timers: clock, now: clock.now, online: () => true });
  for (let index = 0; index < 60; index += 1) {
    scheduler.enqueue(batch(index));
    if (index < 59) clock.advance(400);
  }
  assert.equal(sent.length, 0);
  clock.advance(4999); await clock.settle();
  assert.equal(sent.length, 0);
  clock.advance(1); await clock.settle();

  assert.equal(sent.length, 1);
  assert.equal(sent[0].reason, "idle");
  assert.deepEqual(sent[0].batches.map((item) => item.firstSequence), Array.from({ length: 60 }, (_, index) => index + 1));
  assert.equal(scheduler.pendingCount(), 0);
});

test("continuous acknowledged batches flush at the exact thirty-second ceiling", async () => {
  const clock = fakeClock();
  const sent = [];
  const scheduler = createNotebookSyncScheduler({ sendBatch: async (payload) => sent.push(payload), timers: clock, now: clock.now, online: () => true });
  for (let index = 0; index < 75; index += 1) { scheduler.enqueue(batch(index)); clock.advance(400); }
  await clock.settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].reason, "max-wait");
  assert.equal(sent[0].batches.length, 75);
});

test("offline and failed requests retain order and retry without duplicates", async () => {
  const clock = fakeClock();
  const attempts = [];
  let online = false;
  let fail = true;
  const synced = [];
  const scheduler = createNotebookSyncScheduler({
    sendBatch: async (payload) => { attempts.push(payload.batches.map((item) => item.batchId)); if (fail) { fail = false; throw new Error("network"); } },
    timers: clock,
    now: clock.now,
    online: () => online,
    onSynced: (batches) => synced.push(...batches.map((item) => item.batchId)),
  });
  scheduler.enqueue(batch(0));
  assert.equal(scheduler.enqueue(batch(0)), false);
  scheduler.enqueue(batch(1));
  assert.equal(await scheduler.flush("manual"), false);
  assert.equal(scheduler.pendingCount(), 2);
  online = true;
  await assert.rejects(() => scheduler.flush("online"), /network/);
  scheduler.enqueue(batch(2));
  assert.equal(await scheduler.flush("retry"), true);

  assert.deepEqual(attempts, [["batch-0", "batch-1"], ["batch-0", "batch-1", "batch-2"]]);
  assert.deepEqual(synced, ["batch-0", "batch-1", "batch-2"]);
  assert.equal(scheduler.pendingCount(), 0);
});

test("remote success is not released until the durable local outbox is acknowledged", async () => {
  let release;
  let acknowledgementStarted = false;
  const acknowledgement = new Promise((resolve) => { release = resolve; });
  const scheduler = createNotebookSyncScheduler({
    sendBatch: async () => ({ acknowledgedBatchIds: ["batch-0"] }),
    online: () => true,
    onSynced: async () => { acknowledgementStarted = true; return acknowledgement; },
  });
  scheduler.enqueue(batch(0));
  const flushing = scheduler.flush("manual");
  for (let index = 0; index < 10 && !acknowledgementStarted; index += 1) await Promise.resolve();
  assert.equal(acknowledgementStarted, true);
  assert.equal(scheduler.pendingCount(), 1);
  release();
  assert.equal(await flushing, true);
  assert.equal(scheduler.pendingCount(), 0);
});

test("simultaneous idle and maximum timers cannot upload the same snapshot twice", async () => {
  const sent = [];
  const scheduler = createNotebookSyncScheduler({ sendBatch: async (payload) => sent.push(payload), online: () => true });
  scheduler.enqueue(batch(0));
  await Promise.all([scheduler.flush("idle"), scheduler.flush("max-wait")]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].batches.map((item) => item.batchId), ["batch-0"]);
  assert.equal(scheduler.pendingCount(), 0);
});
