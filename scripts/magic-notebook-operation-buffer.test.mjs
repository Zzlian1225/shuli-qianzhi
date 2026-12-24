import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/operation-buffer.mjs").catch(() => ({}));
const { createOperationBuffer } = module;

function fakeClock() {
  let time = 0;
  let nextId = 0;
  const scheduled = new Map();
  return {
    now: () => time,
    setTimeout(callback, delay) { const id = ++nextId; scheduled.set(id, { callback, at: time + delay }); return id; },
    clearTimeout(id) { scheduled.delete(id); },
    advance(ms) {
      time += ms;
      while (true) {
        const due = [...scheduled.entries()].filter(([, timer]) => timer.at <= time).sort((left, right) => left[1].at - right[1].at || left[0] - right[0]);
        if (!due.length) break;
        for (const [id, timer] of due) { scheduled.delete(id); timer.callback(); }
      }
    },
    async settle() { for (let index = 0; index < 8; index += 1) await Promise.resolve(); },
    pending: () => [...scheduled.values()].map((timer) => timer.at - time).sort((a, b) => a - b),
  };
}

const tx = (id) => Object.freeze({ id, operations: Object.freeze([{ type: "object.put" }]) });

test("buffer flushes at exactly 800ms idle, 20 operations, and forced page leave", async () => {
  assert.equal(typeof createOperationBuffer, "function", "operation buffer must be implemented");
  const clock = fakeClock();
  const batches = [];
  const buffer = createOperationBuffer({ flush: async (items, meta) => batches.push({ items, meta }), timers: clock, now: clock.now });

  buffer.push(tx("idle"));
  clock.advance(799); await clock.settle();
  assert.equal(batches.length, 0);
  clock.advance(1); await clock.settle();
  assert.deepEqual(batches[0].items.map((item) => item.id), ["idle"]);
  assert.equal(batches[0].meta.reason, "idle");

  for (let index = 0; index < 20; index += 1) buffer.push(tx(`count-${index}`));
  await clock.settle();
  assert.equal(batches[1].items.length, 20);
  assert.equal(batches[1].meta.reason, "count");

  buffer.push(tx("leave"));
  await buffer.forceFlush("page-switch");
  assert.equal(batches[2].items[0].id, "leave");
  assert.equal(batches[2].meta.reason, "page-switch");
});

test("continuous input flushes at the exact 2000ms maximum wait", async () => {
  const clock = fakeClock();
  const batches = [];
  const buffer = createOperationBuffer({ flush: async (items, meta) => batches.push({ items, meta }), timers: clock, now: clock.now });
  buffer.push(tx("max-0"));
  clock.advance(700); buffer.push(tx("max-1"));
  clock.advance(700); buffer.push(tx("max-2"));
  clock.advance(599); await clock.settle();
  assert.equal(batches.length, 0);
  clock.advance(1); await clock.settle();
  assert.equal(batches.length, 1);
  assert.equal(batches[0].meta.reason, "max-wait");
  assert.equal(batches[0].meta.firstQueuedAt, 0);
  assert.deepEqual(batches[0].items.map((item) => item.id), ["max-0", "max-1", "max-2"]);
});

test("a failed local batch remains ordered and retries without duplicate IDs", async () => {
  const clock = fakeClock();
  const attempts = [];
  let fail = true;
  const buffer = createOperationBuffer({
    flush: async (items) => {
      attempts.push(items.map((item) => item.id));
      if (fail) { fail = false; throw new Error("disk unavailable"); }
    },
    timers: clock,
    now: clock.now,
  });
  assert.equal(buffer.push(tx("a")), true);
  assert.equal(buffer.push(tx("a")), false);
  buffer.push(tx("b"));
  await assert.rejects(() => buffer.forceFlush("manual"), /disk unavailable/);
  assert.equal(buffer.pendingCount(), 2);
  buffer.push(tx("c"));
  await buffer.forceFlush("retry");

  assert.deepEqual(attempts, [["a", "b"], ["a", "b", "c"]]);
  assert.equal(buffer.pendingCount(), 0);
});

test("close flushes once and rejects later writes", async () => {
  const clock = fakeClock();
  const batches = [];
  const buffer = createOperationBuffer({ flush: async (items) => batches.push(items), timers: clock, now: clock.now });
  buffer.push(tx("close"));
  await buffer.close();
  assert.equal(batches.length, 1);
  assert.throws(() => buffer.push(tx("late")), /closed/i);
  await buffer.close();
  assert.equal(batches.length, 1);
});
