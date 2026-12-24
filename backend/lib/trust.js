const VALID_FORMATS = new Set(["exbook", "word", "personal-record"]);
const QUESTION_EXPORT_FORMATS = new Set(["exbook", "word"]);

const QUESTION_LIMITS = {
  known: 20,
  trusted: 80,
};

function normalizeRole(role) {
  return role === "admin" ? "admin" : "user";
}

function normalizeFormat(format) {
  return typeof format === "string" ? format.trim().toLowerCase() : "";
}

function sanitizeNonNegativeInteger(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function sanitizeQuestionCount(questionCount) {
  if (!Number.isFinite(questionCount) || !Number.isInteger(questionCount) || questionCount <= 0) {
    return null;
  }
  return questionCount;
}

function normalizeUserTrustLevel(trustLevel) {
  if (trustLevel === "trusted" || trustLevel === "known" || trustLevel === "new") return trustLevel;
  return null;
}

function deriveTrustLevel({ role, accountAgeDays = 0, approvedContributions = 0 } = {}) {
  if (normalizeRole(role) === "admin") return "admin";

  const ageDays = sanitizeNonNegativeInteger(accountAgeDays);
  const contributions = sanitizeNonNegativeInteger(approvedContributions);

  if (ageDays >= 30 && contributions >= 2) return "trusted";
  if (ageDays >= 7 || contributions >= 1) return "known";
  return "new";
}

function resolveTrustLevel(input) {
  const role = normalizeRole(input.role);
  if (role === "admin") return "admin";
  return normalizeUserTrustLevel(input.trustLevel) || deriveTrustLevel({ ...input, role });
}

function canExportQuestions(input = {}) {
  const format = normalizeFormat(input.format);
  if (!VALID_FORMATS.has(format)) {
    return {
      allowed: false,
      reason: "未知导出格式。",
      format,
    };
  }

  if (!QUESTION_EXPORT_FORMATS.has(format)) {
    return {
      allowed: true,
      watermark: true,
      maxQuestions: Infinity,
      questionExport: false,
      format,
    };
  }

  const questionCount = sanitizeQuestionCount(input.questionCount);
  if (questionCount === null) {
    return {
      allowed: false,
      reason: "题目数量必须是正的有限整数。",
      questionExport: true,
      format,
    };
  }

  const trustLevel = resolveTrustLevel(input);
  if (trustLevel === "admin") {
    return {
      allowed: true,
      watermark: false,
      maxQuestions: null,
      questionCount,
      questionExport: true,
      trustLevel,
      format,
    };
  }

  const maxQuestions = QUESTION_LIMITS[trustLevel];
  if (!maxQuestions) {
    return {
      allowed: false,
      reason: "信任等级不足，暂不能导出题库资料。",
      maxQuestions: 0,
      questionCount,
      questionExport: true,
      trustLevel,
      format,
    };
  }

  if (questionCount > maxQuestions) {
    return {
      allowed: false,
      reason: `导出题目数量超过当前信任等级上限（${maxQuestions}）。`,
      maxQuestions,
      questionCount,
      questionExport: true,
      trustLevel,
      format,
    };
  }

  return {
    allowed: true,
    watermark: true,
    maxQuestions,
    questionCount,
    questionExport: true,
    trustLevel,
    format,
  };
}

function sanitizeQuestionIds(questionIds) {
  if (!Array.isArray(questionIds)) return [];

  return questionIds
    .map((questionId) => {
      if (typeof questionId === "string") return questionId.trim();
      if (typeof questionId === "number" && Number.isFinite(questionId)) return String(questionId);
      return "";
    })
    .filter(Boolean);
}

function sanitizeAuditFormat(format) {
  return typeof format === "string" ? format.trim().toLowerCase() : "";
}

function createExportAuditEntry({ user = {}, questionIds = [], format = "", decision = {}, now } = {}) {
  const sanitizedQuestionIds = sanitizeQuestionIds(questionIds);
  const exportedAt = typeof now === "string" ? now : new Date().toISOString();

  return {
    email: typeof user.email === "string" ? user.email.trim() : "",
    role: normalizeRole(user.role),
    format: sanitizeAuditFormat(format),
    questionCount: sanitizedQuestionIds.length,
    questionIds: sanitizedQuestionIds,
    allowed: Boolean(decision.allowed),
    watermark: Boolean(decision.watermark),
    exportedAt,
    createdAt: exportedAt,
  };
}

module.exports = {
  canExportQuestions,
  deriveTrustLevel,
  createExportAuditEntry,
};
