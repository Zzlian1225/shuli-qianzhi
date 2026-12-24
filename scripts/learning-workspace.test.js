const assert = require("node:assert/strict");
const test = require("node:test");

const workspace = require("../learning-workspace");

test("nickname normalization keeps a short readable display name", () => {
  assert.equal(workspace.normalizeNickname("  小鹤   同学  "), "小鹤 同学");
  assert.equal(workspace.normalizeNickname("星".repeat(20)), "星".repeat(12));
  assert.equal(workspace.normalizeNickname("\u0000  "), "");
});

test("workspace normalization keeps only safe avatar notes and cards", () => {
  const normalized = workspace.normalizeWorkspace({
    avatar: { kind: "image", value: "data:image/webp;base64,AAAA" },
    notes: [
      { id: " note-1 ", title: " 极限 ", body: " 记住夹逼准则 ", subjectId: "real-analysis", course: "实变函数", chapter: "集合与测度", tags: ["测度", "复习"], updatedAt: 12 },
      null,
    ],
    cards: [{ id: "card-1", front: "连续的定义", back: "ε-δ", dueAt: 30, intervalDays: 2 }],
  });
  assert.equal(normalized.avatar.kind, "image");
  assert.equal(normalized.notes[0].id, "note-1");
  assert.equal(normalized.notes[0].title, "极限");
  assert.equal(normalized.notes[0].subjectId, "real-analysis");
  assert.equal(normalized.notes[0].course, "实变函数");
  assert.equal(normalized.notes[0].chapter, "集合与测度");
  assert.deepEqual(normalized.notes[0].tags, ["测度", "复习"]);
  assert.equal(normalized.cards[0].front, "连续的定义");
  assert.equal(normalized.cards[0].intervalDays, 2);
});

test("workspace normalization rejects unsafe avatar payloads and caps content", () => {
  const normalized = workspace.normalizeWorkspace({
    avatar: { kind: "image", value: "javascript:alert(1)" },
    notes: Array.from({ length: 100 }, (_, index) => ({ id: `n${index}`, body: "x".repeat(900) })),
    cards: Array.from({ length: 140 }, (_, index) => ({ id: `c${index}`, front: "f", back: "b" })),
  });
  assert.equal(normalized.avatar.kind, "default");
  assert.equal(normalized.notes.length, 80);
  assert.equal(normalized.notes[0].body.length, 800);
  assert.equal(normalized.cards.length, 120);
});

test("toolbox position clamps to viewport and snaps to nearest horizontal edge", () => {
  assert.deepEqual(
    workspace.snapToolboxPosition({ x: 430, y: -20, width: 300, height: 380, viewportWidth: 760, viewportHeight: 640, margin: 12 }),
    { x: 448, y: 12, edge: "right" },
  );
  assert.deepEqual(
    workspace.snapToolboxPosition({ x: 42, y: 580, width: 300, height: 380, viewportWidth: 760, viewportHeight: 640, margin: 12 }),
    { x: 12, y: 248, edge: "left" },
  );
});

test("memory cards advance or return to the near review queue", () => {
  const remembered = workspace.reviewMemoryCard({ id: "c", front: "f", back: "b", intervalDays: 1, repetitions: 0 }, "remember", 1_000);
  assert.equal(remembered.repetitions, 1);
  assert.equal(remembered.intervalDays, 2);
  assert.equal(remembered.dueAt, 1_000 + 2 * 86_400_000);
  const later = workspace.reviewMemoryCard(remembered, "later", 2_000);
  assert.equal(later.repetitions, 0);
  assert.equal(later.dueAt, 2_000 + 10 * 60_000);
});
