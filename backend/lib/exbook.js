function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function fingerprint(questionId, recipient, exportedAt) {
  return Buffer.from(`${questionId}|${recipient}|${exportedAt}|数理千知`, "utf8")
    .toString("base64url")
    .slice(0, 28);
}

function choiceLetter(question, index) {
  const letter = question.choiceLabels?.[index];
  return /^[A-Z]$/.test(letter) ? letter : String.fromCharCode(65 + index);
}

function answerText(question) {
  if (question.type === "subjective") return question.answerText || "见解析";
  if (Array.isArray(question.answer)) {
    return question.answer.map((item) => choiceLetter(question, item)).join("、");
  }
  return choiceLetter(question, question.answer);
}

function groupQuestions(questions, recipient, exportedAt) {
  const courseMap = new Map();

  for (const question of questions) {
    if (!courseMap.has(question.course)) courseMap.set(question.course, new Map());
    const chapterMap = courseMap.get(question.course);
    if (!chapterMap.has(question.chapter)) chapterMap.set(question.chapter, []);
    chapterMap.get(question.chapter).push({
      id: question.id,
      type: question.type,
      difficulty: question.difficulty,
      stem: question.stem,
      choices: (question.choices || []).map((choice, index) => ({
        key: choiceLetter(question, index),
        text: choice,
      })),
      answer: answerText(question),
      explanation: question.explanation,
      tags: question.tags || [],
      source: question.source || "",
      watermark: {
        text: "数理千知 · 仅供学习交流",
        recipient,
        fingerprint: fingerprint(question.id, recipient, exportedAt),
        required: true,
      },
    });
  }

  return [...courseMap.entries()].map(([courseTitle, chapterMap]) => ({
    title: courseTitle,
    chapters: [...chapterMap.entries()].map(([chapterTitle, chapterQuestions]) => ({
      title: chapterTitle,
      questionCount: chapterQuestions.length,
      questions: chapterQuestions,
    })),
  }));
}

function buildExBookExport({ allQuestions, questionIds, recipient, origin = "", exportedAt = new Date().toISOString() }) {
  if (!Array.isArray(questionIds) || questionIds.length === 0) {
    throw new Error("Select at least one question.");
  }

  const selected = new Set(questionIds);
  const questions = allQuestions.filter((question) => selected.has(question.id));
  if (!questions.length) {
    throw new Error("Selected questions were not found.");
  }

  return {
    format: "ExBook",
    version: 1,
    book: {
      title: "数理千知题库",
      subtitle: "数学学习资料与刷题集",
      brand: "数理千知",
      source: origin,
    },
    watermark: {
      text: "数理千知 · 仅供学习交流",
      recipient,
      position: "diagonal-repeat",
      opacity: 0.18,
      visibleOnEveryPage: true,
      exportLocked: true,
      removalPolicy: "禁止去除、裁切、覆盖或二次分发无水印版本",
      exportedAt,
    },
    summary: {
      totalQuestions: questions.length,
      selectedQuestionIds: questions.map((question) => question.id),
      courses: unique(questions.map((question) => question.course)),
    },
    sections: groupQuestions(questions, recipient, exportedAt),
  };
}

module.exports = {
  buildExBookExport,
};
