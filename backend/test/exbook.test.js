const assert = require("node:assert/strict");
const test = require("node:test");

const { buildExBookExport } = require("../lib/exbook");

const sampleQuestions = [
  {
    id: "q-1",
    course: "实变函数",
    chapter: "测度",
    difficulty: "基础",
    type: "single-choice",
    stem: "若 $E$ 可测，则 $E^c$ 是否可测？",
    choices: ["是", "否"],
    answer: 0,
    explanation: "可测集关于补集封闭。",
    tags: ["测度"],
    source: "unit",
  },
];

test("buildExBookExport returns selected questions with recipient watermark", () => {
  const exported = buildExBookExport({
    allQuestions: sampleQuestions,
    questionIds: ["q-1"],
    recipient: "student@example.com",
    origin: "https://example.com",
    exportedAt: "2026-06-20T00:00:00.000Z",
  });

  assert.equal(exported.format, "ExBook");
  assert.equal(exported.summary.totalQuestions, 1);
  assert.equal(exported.watermark.recipient, "student@example.com");
  assert.equal(exported.sections[0].title, "实变函数");
  assert.equal(exported.sections[0].chapters[0].questions[0].watermark.required, true);
});

test("buildExBookExport rejects empty selections", () => {
  assert.throws(
    () =>
      buildExBookExport({
        allQuestions: sampleQuestions,
        questionIds: [],
        recipient: "student@example.com",
      }),
    /select at least one/i,
  );
});
