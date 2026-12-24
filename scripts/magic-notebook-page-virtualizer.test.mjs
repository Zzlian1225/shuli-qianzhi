import test from "node:test";
import assert from "node:assert/strict";

const module = await import("../src/magic-notebook/canvas/page-virtualizer.mjs").catch(() => ({}));
const { createPageVirtualizer } = module;

test("continuous pages mount only the current and adjacent stages", () => {
  assert.equal(typeof createPageVirtualizer, "function", "page virtualizer must be implemented");
  const virtualizer = createPageVirtualizer({ radius: 1 });
  assert.deepEqual(virtualizer.update(["p1", "p2", "p3", "p4", "p5"], "p3"), {
    mount: ["p2", "p3", "p4"],
    unmount: [],
    active: "p3",
  });
  assert.deepEqual(virtualizer.update(["p1", "p2", "p3", "p4", "p5"], "p5"), {
    mount: ["p4", "p5"],
    unmount: ["p2", "p3"],
    active: "p5",
  });
});

test("virtualizer validates page identity and returns immutable snapshots", () => {
  const virtualizer = createPageVirtualizer({ radius: 1 });
  assert.throws(() => virtualizer.update(["p1", "p1"], "p1"), /unique/i);
  assert.throws(() => virtualizer.update(["p1"], "missing"), /active/i);
  const result = virtualizer.update(["p1", "p2"], "p1");
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.mount), true);
  assert.deepEqual(virtualizer.mounted(), ["p1", "p2"]);
});
