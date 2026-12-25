const fs = require("node:fs");
const path = require("node:path");

const QUESTION_FILES = [
  "questions.json",
  "real-analysis-questions.json",
  "data-analysis-questions.json",
  "postgraduate-math-questions.json",
  "question-bank-verified.json",
  "control-questions.json",
  "question-bank-review.json",
];

function loadQuestionFile(file) {
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  return Array.isArray(data) ? data : data.questions || [];
}

function loadBaseQuestions(contentDir) {
  const records = QUESTION_FILES.flatMap(file => loadQuestionFile(path.join(contentDir, file))).filter(Boolean);
  const lookup = path.join(contentDir, "materials", "question-bank", "legacy-figures.json");
  if (!fs.existsSync(lookup)) return records;
  const figures = JSON.parse(fs.readFileSync(lookup, "utf8"));
  for (const row of records) {
    if (!Array.isArray(row.images)) continue;
    row.images = row.images.map(image => Object.hasOwn(figures, image.src)
      ? { asset: figures[image.src], alt: image.alt }
      : image);
  }
  return records;
}

function mergeQuestions(baseQuestions, customQuestions) {
  const map = new Map();
  [...baseQuestions, ...customQuestions].forEach((question) => {
    if (question && question.id) map.set(question.id, question);
  });
  return [...map.values()];
}

function validateQuestion(input, index = 0) {
  const question = { ...input };
  if (!question.id) question.id = `custom-${Date.now()}-${index}`;
  if (!question.course) throw new Error(`Question ${index + 1} is missing course.`);
  if (!question.chapter) throw new Error(`Question ${index + 1} is missing chapter.`);
  if (!question.stem) throw new Error(`Question ${index + 1} is missing stem.`);
  if (!question.difficulty) question.difficulty = "基础";
  if (!question.type) question.type = question.choices?.length ? "single-choice" : "subjective";
  if (!Array.isArray(question.tags)) question.tags = String(question.tags || "").split(/[|,，、]/).filter(Boolean);
  if (!Array.isArray(question.choices)) question.choices = [];
  if (!question.explanation && question.answerMode !== "practice-only") question.explanation = "暂无解析。";
  return question;
}

module.exports = {
  loadBaseQuestions,
  mergeQuestions,
  validateQuestion,
};
