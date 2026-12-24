(function exposeExperience(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ShuliExperience = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function createExperience() {
  const PRACTICE_MODES = {
    random: {
      label: "随机练习",
      compactLabel: "随机",
      description: "按当前筛选生成推荐题目",
    },
    timed: {
      label: "限时训练",
      compactLabel: "限时",
      description: "限定题量和时间，适合阶段测验",
    },
    assemble: {
      label: "选题组卷",
      compactLabel: "组卷",
      description: "手动选择题目并生成练习册",
    },
    bookmarks: {
      label: "错题收藏",
      compactLabel: "复盘",
      description: "优先查看收藏和薄弱题目",
    },
  };

  const PAPER_STYLES = {
    modern: { label: "现代白纸", tone: "clean" },
    kraft: { label: "浅牛皮纸", tone: "warm" },
    manuscript: { label: "学术稿纸", tone: "structured" },
    night: { label: "低对比夜读纸", tone: "dark" },
    gray: { label: "护眼灰纸", tone: "soft" },
  };

  const DEFAULT_READER_PREFERENCES = {
    paperStyle: "modern",
    followTheme: true,
    fontScale: 1,
    lineHeight: 1.82,
    showToc: true,
    focusMode: false,
    readerZoom: 1,
    readerWidthMode: "comfortable",
    showProgress: true,
  };

  const TITLE_STEPS = [
    { minXp: 0, label: "入门观察者" },
    { minXp: 40, label: "章节整理者" },
    { minXp: 120, label: "证明修行者" },
    { minXp: 260, label: "路线维护者" },
    { minXp: 420, label: "资料勘校者" },
    { minXp: 640, label: "长线学习者" },
  ];

  function normalizePracticeMode(mode) {
    return Object.prototype.hasOwnProperty.call(PRACTICE_MODES, mode) ? mode : "random";
  }

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  function mergeReaderPreferences(input) {
    const source = input && typeof input === "object" ? input : {};
    const paperStyle = Object.prototype.hasOwnProperty.call(PAPER_STYLES, source.paperStyle)
      ? source.paperStyle
      : DEFAULT_READER_PREFERENCES.paperStyle;
    return {
      paperStyle,
      followTheme: typeof source.followTheme === "boolean" ? source.followTheme : DEFAULT_READER_PREFERENCES.followTheme,
      fontScale: clampNumber(source.fontScale, 0.9, 1.25, DEFAULT_READER_PREFERENCES.fontScale),
      lineHeight: clampNumber(source.lineHeight, 1.55, 2.2, DEFAULT_READER_PREFERENCES.lineHeight),
      showToc: typeof source.showToc === "boolean" ? source.showToc : DEFAULT_READER_PREFERENCES.showToc,
      focusMode: typeof source.focusMode === "boolean" ? source.focusMode : DEFAULT_READER_PREFERENCES.focusMode,
      readerZoom: clampNumber(source.readerZoom, 0.5, 3, DEFAULT_READER_PREFERENCES.readerZoom),
      readerWidthMode: ["comfortable", "wide", "page"].includes(source.readerWidthMode)
        ? source.readerWidthMode
        : DEFAULT_READER_PREFERENCES.readerWidthMode,
      showProgress:
        typeof source.showProgress === "boolean" ? source.showProgress : DEFAULT_READER_PREFERENCES.showProgress,
    };
  }

  function titleForXp(xp) {
    return [...TITLE_STEPS].reverse().find((step) => xp >= step.minXp) || TITLE_STEPS[0];
  }

  function computeLearningStats({ progress = {}, discussions = [], ownMaterials = [] } = {}) {
    const answered = progress.answered && typeof progress.answered === "object" ? progress.answered : {};
    const answeredValues = Object.values(answered);
    const correctCount = answeredValues.filter((item) => item && item.correct === true).length;
    const wrongCount = answeredValues.filter((item) => item && item.correct === false).length;
    const bookmarkCount = Array.isArray(progress.bookmarks) ? progress.bookmarks.length : 0;
    const materialBookmarkCount = Array.isArray(progress.materialBookmarks) ? progress.materialBookmarks.length : 0;
    const approvedDiscussions = discussions.filter((item) => item && item.status === "approved").length;
    const approvedMaterials = ownMaterials.filter((item) => item && item.status === "approved").length;
    const answeredCount = answeredValues.length;
    const xp =
      answeredCount * 12 +
      correctCount * 4 +
      wrongCount * 6 +
      bookmarkCount * 5 +
      materialBookmarkCount * 4 +
      approvedMaterials * 10;
    return {
      answeredCount,
      correctCount,
      wrongCount,
      bookmarkCount,
      materialBookmarkCount,
      approvedDiscussions,
      approvedMaterials,
      xp,
      title: titleForXp(xp),
    };
  }

  function deriveTrustLevel({ role = "user", accountAgeDays = 0, normalExports = 0, approvedContributions = 0 } = {}) {
    if (role === "admin") return "admin";
    if (accountAgeDays >= 30 && approvedContributions >= 2 && normalExports >= 0) return "trusted";
    if (accountAgeDays >= 7 || approvedContributions >= 1) return "known";
    return "new";
  }

  function canExportQuestions({ role = "user", trustLevel = "new", questionCount = 0, format = "exbook" } = {}) {
    const count = Math.max(0, Number(questionCount) || 0);
    if (role === "admin" || trustLevel === "admin") {
      return { allowed: true, watermark: false, maxQuestions: Infinity, reason: "管理员可导出完整内容。" };
    }
    if (format === "personal-record") {
      return { allowed: true, watermark: true, maxQuestions: Infinity, reason: "个人学习记录允许导出。" };
    }
    if (trustLevel === "trusted" && count <= 80) {
      return { allowed: true, watermark: true, maxQuestions: 80, reason: "高信任用户可导出受限水印题单。" };
    }
    if (trustLevel === "known" && count <= 20) {
      return { allowed: true, watermark: true, maxQuestions: 20, reason: "已知用户可导出少量水印题单。" };
    }
    return {
      allowed: false,
      watermark: true,
      maxQuestions: trustLevel === "known" ? 20 : 0,
      reason: "导出题库需要更高信任等级或管理员授权。",
    };
  }

  function buildPetState({ xp = 0, profile = {} } = {}) {
    const stage = xp >= 260 ? "advanced" : xp >= 80 ? "steady" : "seed";
    return {
      name: String(profile.name || "小千知").slice(0, 12),
      color: profile.color || "teal",
      expression: profile.expression || (stage === "seed" ? "curious" : "focus"),
      accessory: profile.accessory || "none",
      stage,
    };
  }

  function buildObservationSummary(input = {}) {
    const answered = input.answered && typeof input.answered === "object" ? input.answered : {};
    const answeredEntries = Object.entries(answered).filter(([, record]) => record && typeof record.correct === "boolean");
    const correctCount = answeredEntries.filter(([, record]) => record.correct).length;
    const normalizeId = (id) => (typeof id === "string" ? id.trim() : "");
    const reviewIds = new Set(
      answeredEntries.filter(([, record]) => !record.correct).map(([id]) => normalizeId(id)).filter(Boolean),
    );
    (Array.isArray(input.bookmarks) ? input.bookmarks : []).map(normalizeId).filter(Boolean).forEach((id) => reviewIds.add(id));
    const recentMaterialIds = new Set(
      (Array.isArray(input.recentMaterials) ? input.recentMaterials : []).map(normalizeId).filter(Boolean),
    );
    const currentRoute = input.routeId || null;
    return {
      currentRoute,
      continueTarget: currentRoute ? "practice" : "map",
      reviewCount: reviewIds.size,
      recentMaterialCount: recentMaterialIds.size,
      masteryPercent: answeredEntries.length ? Math.round((correctCount / answeredEntries.length) * 100) : null,
    };
  }

  function normalizeActionId(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function normalizeActionText(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function uniqueActionIds(values) {
    const seen = new Set();
    return (Array.isArray(values) ? values : [])
      .map(normalizeActionId)
      .filter((id) => id && !seen.has(id) && seen.add(id));
  }

  function actionChapterLabel(chapter) {
    if (typeof chapter === "string") return normalizeActionText(chapter);
    if (!chapter || typeof chapter !== "object") return "";
    return normalizeActionText(chapter.label || chapter.title || chapter.name || chapter.sourceLabel || chapter.id);
  }

  function actionCourse(route, chapter) {
    const routeCourse = route && typeof route === "object" ? route.course || route.subject || route.name : "";
    const chapterCourse = chapter && typeof chapter === "object" ? chapter.course || chapter.subject : "";
    return normalizeActionText(routeCourse || chapterCourse);
  }

  function actionKeywords(chapter) {
    if (!chapter || typeof chapter !== "object") return [];
    return uniqueActionIds([...(Array.isArray(chapter.aliases) ? chapter.aliases : []), ...(Array.isArray(chapter.keywords) ? chapter.keywords : [])]);
  }

  function actionAliases(chapter) {
    if (!chapter || typeof chapter !== "object") return [];
    return uniqueActionIds(Array.isArray(chapter.aliases) ? chapter.aliases : []);
  }

  function normalizedActionText(value) {
    return normalizeActionText(value).toLocaleLowerCase();
  }

  function actionExactMatches(value, targets) {
    const text = normalizedActionText(value);
    if (!text) return false;
    return uniqueActionIds(targets).some((target) => normalizedActionText(target) === text);
  }

  function actionChapterKeywordCounts(route) {
    const counts = new Map();
    const chapters = route && typeof route === "object" && Array.isArray(route.chapters) ? route.chapters : [];
    chapters.forEach((entry) => {
      const chapter = entry && typeof entry === "object" ? entry : { label: entry };
      const values = uniqueActionIds([
        chapter.label || chapter.title || chapter.name,
        ...(Array.isArray(chapter.aliases) ? chapter.aliases : []),
        ...(Array.isArray(chapter.keywords) ? chapter.keywords : []),
      ]);
      values.forEach((value) => {
        const key = normalizedActionText(value);
        if (key) counts.set(key, (counts.get(key) || 0) + 1);
      });
    });
    return counts;
  }

  function actionSiblingChapterLabels(route) {
    const labels = new Set();
    const chapters = route && typeof route === "object" && Array.isArray(route.chapters) ? route.chapters : [];
    chapters.forEach((entry) => {
      const chapter = entry && typeof entry === "object" ? entry : { label: entry };
      const label = normalizedActionText(chapter.label || chapter.title || chapter.name);
      if (label) labels.add(label);
    });
    return labels;
  }

  function actionFallbackMatches(item, chapter, route) {
    const content = normalizedActionText(actionFlattenText([item?.stem, item?.tags]));
    if (!content) return false;
    const keywords = actionKeywords(chapter);
    const matchedKeywords = uniqueActionIds(keywords).filter((keyword) => {
      const target = normalizedActionText(keyword);
      return target && (content === target || content.includes(target));
    });
    if (matchedKeywords.length !== 1) return false;
    const keywordCounts = actionChapterKeywordCounts(route);
    const matchedKey = normalizedActionText(matchedKeywords[0]);
    return !keywordCounts.has(matchedKey) || keywordCounts.get(matchedKey) === 1;
  }

  function actionExplicitKeywordMatches(value, chapter, route) {
    const text = normalizedActionText(value);
    if (!text) return false;
    const targetLabels = new Set(uniqueActionIds([
      actionChapterLabel(chapter),
      ...actionAliases(chapter),
      chapter?.id,
      chapter?.sourceKey,
      chapter?.sourceLabel,
    ]).map(normalizedActionText));
    const siblingLabels = actionSiblingChapterLabels(route);
    if (siblingLabels.has(text) && !targetLabels.has(text)) return false;
    const keywordCounts = actionChapterKeywordCounts(route);
    const matchedKeywords = uniqueActionIds(actionKeywords(chapter)).filter((keyword) => {
      const target = normalizedActionText(keyword);
      return target && (text === target || text.includes(target));
    });
    return matchedKeywords.some((keyword) => {
      const key = normalizedActionText(keyword);
      return !keywordCounts.has(key) || keywordCounts.get(key) === 1;
    });
  }

  function actionFlattenText(value) {
    if (Array.isArray(value)) return value.map(actionFlattenText).join(" ");
    if (value && typeof value === "object") return Object.values(value).map(actionFlattenText).join(" ");
    return String(value ?? "");
  }

  function actionCourseMatches(value, course, route) {
    const fields = value && typeof value === "object"
      ? [
          value.course,
          value.subject,
          value.subjectName,
          value.relatedQuestionFilters?.course,
          ...(Array.isArray(value.tags) ? value.tags : []),
        ].map(normalizeActionText).filter(Boolean)
      : [normalizeActionText(value)].filter(Boolean);
    const text = fields.join(" ").toLowerCase();
    const target = normalizeActionText(course).toLowerCase();
    if (!text || !target) return false;
    if (fields.some((field) => {
      const normalized = field.toLowerCase();
      return normalized === target || normalized.includes(target) || target.includes(normalized);
    })) return true;
    const aliases = route && typeof route === "object"
      ? [
          ...(Array.isArray(route.aliases) ? route.aliases : []),
          ...(Array.isArray(route.courseKeywords) ? route.courseKeywords : []),
          ...(Array.isArray(route.subjectKeywords) ? route.subjectKeywords : []),
        ]
      : [];
    return aliases.some((alias) => {
      const normalized = normalizeActionText(alias).toLowerCase();
      return normalized && fields.some((field) => {
        const candidate = field.toLowerCase();
        return candidate === normalized || candidate.includes(normalized) || normalized.includes(candidate);
      });
    });
  }

  function actionChapterMatches(item, chapter, route) {
    if (!item || typeof item !== "object") return false;
    const label = actionChapterLabel(chapter);
    if (!label) return false;
    const explicitTargets = [label, ...actionAliases(chapter), chapter?.id, chapter?.sourceKey, chapter?.sourceLabel];
    const explicitValues = [
      item.chapter,
      item.chapterId,
      item.section,
      item.topic,
      item.relatedQuestionFilters?.chapter,
    ];
    const explicit = explicitValues.map(normalizeActionText).find(Boolean);
    if (explicit) return actionExactMatches(explicit, explicitTargets) || actionExplicitKeywordMatches(explicit, chapter, route);
    return actionFallbackMatches(item, chapter, route);
  }

  function buildChapterAction(input, chapterInput, contextInput) {
    const positionalContext = contextInput && typeof contextInput === "object" && !Array.isArray(contextInput) ? contextInput : {};
    if (!(input && typeof input === "object" && Object.prototype.hasOwnProperty.call(input, "route")) && Array.isArray(contextInput)) {
      positionalContext.questions = contextInput;
      if (Array.isArray(arguments[3])) positionalContext.materials = arguments[3];
      if (arguments[4] && typeof arguments[4] === "object") positionalContext.progress = arguments[4];
    }
    const options = input && typeof input === "object" && Object.prototype.hasOwnProperty.call(input, "route")
      ? input
      : { ...positionalContext, route: input, chapter: chapterInput };
    const route = options.route && typeof options.route === "object" ? options.route : {};
    const chapter = options.chapter;
    const routeId = normalizeActionId(route.id);
    const chapterId = normalizeActionId(chapter && typeof chapter === "object" ? chapter.id || chapter.sourceKey || chapter.sourceLabel : chapter);
    const chapterLabel = actionChapterLabel(chapter);
    const course = actionCourse(route, chapter);
    const keywords = actionKeywords(chapter);
    const practiceFilter = { course, chapter: chapterLabel };
    if (keywords.length) practiceFilter.keywords = keywords;
    const questions = Array.isArray(options.questions) ? options.questions : [];
    const materials = Array.isArray(options.materials) ? options.materials : [];
    const progress = options.progress && typeof options.progress === "object" ? options.progress : {};
    const answered = progress.answered && typeof progress.answered === "object" ? progress.answered : {};
    const answeredById = Object.entries(answered).reduce((map, [key, value]) => {
      const id = normalizeActionId(key);
      if (id && !Object.prototype.hasOwnProperty.call(map, id)) map[id] = value;
      return map;
    }, {});
    const bookmarks = new Set(uniqueActionIds(progress.bookmarks));
    const reviewQuestionIds = [];
    const seenQuestions = new Set();
    questions.forEach((question) => {
      const id = normalizeActionId(question?.id);
      if (!id || !actionCourseMatches(question, course, route) || !actionChapterMatches(question, chapter, route)) return;
      seenQuestions.add(id);
      const answer = answeredById[id];
      if ((answer && answer.correct === false || bookmarks.has(id)) && !reviewQuestionIds.includes(id)) reviewQuestionIds.push(id);
    });
    const materialIds = [];
    const seenMaterials = new Set();
    (chapterLabel ? materials : []).forEach((material) => {
      const id = normalizeActionId(material?.id);
      const related = material.relatedQuestionFilters && typeof material.relatedQuestionFilters === "object"
        ? material.relatedQuestionFilters
        : null;
      const materialCourse = material?.course || related?.course;
      if (!id || seenMaterials.has(id) || !actionCourseMatches(material, course, route)) return;
      const hasChapter = normalizeActionText(material?.chapter || material?.chapterId || material?.section || material?.topic || related?.chapter);
      if (!hasChapter || !actionChapterMatches(material, chapter, route)) return;
      seenMaterials.add(id);
      materialIds.push(id);
    });
    const result = { routeId, chapterId, practiceFilter, materialIds, reviewQuestionIds };
    if (Array.isArray(route.chapters)) result.practiceQuestionIds = [...seenQuestions];
    if (options.includeCounts === true) {
      result.questionCount = seenQuestions.size;
      result.materialCount = materialIds.length;
      result.reviewCount = reviewQuestionIds.length;
    }
    return result;
  }

  function practiceStatusMessage({ type, result, count = 0, label = "", userInitiated = true } = {}) {
    if (type === "filter") return `筛选完成，共 ${Math.max(0, Number(count) || 0)} 道题。`;
    if (type === "mode") return userInitiated ? `已切换到${label}模式。` : "";
    if (type !== "answer") return "";
    const messages = {
      correct: "回答正确。",
      wrong: "回答错误，请查看解析。",
      reviewed: "已查看参考答案与解析。",
      missingSingle: "请先选择一个答案后再提交。",
      missingMultiple: "请至少选择一个答案后再提交。",
    };
    return messages[result] || "";
  }

  function practiceAnnouncementPlan(input = {}) {
    if (input.action === "filter") {
      return input.announce ? [practiceStatusMessage({ type: "filter", count: input.count })] : [];
    }
    if (input.action === "mode") {
      if (!input.userInitiated || input.previousMode === input.nextMode) return [];
      return [practiceStatusMessage({ type: "mode", label: input.label, userInitiated: true })];
    }
    return [];
  }

  return {
    PRACTICE_MODES,
    PAPER_STYLES,
    DEFAULT_READER_PREFERENCES,
    normalizePracticeMode,
    mergeReaderPreferences,
    computeLearningStats,
    deriveTrustLevel,
    canExportQuestions,
    buildPetState,
    buildObservationSummary,
    buildChapterAction,
    practiceStatusMessage,
    practiceAnnouncementPlan,
  };
});
