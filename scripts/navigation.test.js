const assert = require("node:assert/strict");
const test = require("node:test");

const { resolveAppRoute } = require("../navigation.js");

test("primary routes resolve to their matching legacy views", () => {
  assert.deepEqual(resolveAppRoute("home"), {
    viewRoute: "home",
    primaryRoute: "home",
    hashRoute: "home",
  });
  assert.deepEqual(resolveAppRoute("map"), {
    viewRoute: "map",
    primaryRoute: "map",
    hashRoute: "map",
  });
  assert.deepEqual(resolveAppRoute("practice"), {
    viewRoute: "practice",
    primaryRoute: "practice",
    hashRoute: "practice",
  });
  assert.deepEqual(resolveAppRoute("materials"), {
    viewRoute: "materials",
    primaryRoute: "materials",
    hashRoute: "materials",
  });
});

test("community opens the current discussion view", () => {
  assert.deepEqual(resolveAppRoute("community"), {
    viewRoute: "discussion",
    primaryRoute: "community",
    hashRoute: "community",
  });
});

test("legacy community deep links remain addressable", () => {
  assert.deepEqual(resolveAppRoute("discussion"), {
    viewRoute: "discussion",
    primaryRoute: "community",
    hashRoute: "discussion",
  });
  assert.deepEqual(resolveAppRoute("bounty"), {
    viewRoute: "bounty",
    primaryRoute: "community",
    hashRoute: "bounty",
  });
});

test("profile remains a non-primary deep link", () => {
  assert.deepEqual(resolveAppRoute("focus"), {
    viewRoute: "focus",
    primaryRoute: null,
    hashRoute: "focus",
  });
  assert.deepEqual(resolveAppRoute("profile"), {
    viewRoute: "profile",
    primaryRoute: null,
    hashRoute: "profile",
  });
});

test("unknown and non-string routes resolve to home", () => {
  ["", "unknown", null, undefined, 42].forEach((input) => {
    assert.deepEqual(resolveAppRoute(input), {
      viewRoute: "home",
      primaryRoute: "home",
      hashRoute: "home",
    });
  });
});
