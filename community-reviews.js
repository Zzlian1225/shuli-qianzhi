(function installCommunityReviews(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ShuliCommunityReviews = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createCommunityReviewsApi() {
  "use strict";

  const OBJECT_DIMENSIONS = Object.freeze({
    course: Object.freeze(["内容组织", "难度梯度", "作业负担", "考核透明度", "实际收获"]),
    book: Object.freeze(["证明严谨度", "自学友好度", "例题密度", "结构清晰度", "参考价值"]),
    project: Object.freeze(["目标清晰度", "协作体验", "实践价值", "时间投入", "文档完整度"]),
    teacher: Object.freeze(["教学清晰度", "课程组织", "反馈速度", "考核透明度", "答疑支持"]),
  });

  const THRESHOLDS = Object.freeze({
    course: Object.freeze({ valid: 8, verified: 3 }),
    book: Object.freeze({ valid: 8, verified: 3 }),
    project: Object.freeze({ valid: 8, verified: 3 }),
    teacher: Object.freeze({ valid: 12, verified: 5 }),
  });

  const BLOCKED_PATTERNS = [
    /废物|脑残|傻[逼比]|垃圾人|去死|滚开|不配做人/i,
    /长得|外貌|丑|颜值|身材/i,
    /私生活|家庭背景|家庭成员|健康状况|病史|政治立场|民族|宗教|性取向/i,
  ];
  const PENDING_PATTERNS = [
    /收钱|受贿|改分交易|买分|造假|性骚扰|猥亵|违法|犯罪|诈骗|学术不端/i,
  ];

  const TOPIC_CATEGORIES = Object.freeze(["学习方法", "课程体验", "教材工具", "校园生活", "观点讨论", "其他"]);
  const DEFAULT_COMMUNITY_TOPICS = Object.freeze([Object.freeze({
    id: "topic-study-route-2026",
    title: "第一轮复习应该先听课，还是边学边刷题？",
    category: "学习方法",
    content: "欢迎用自己的时间预算、基础和实际结果参与讨论。点击‘夯’或‘拉’表达判断，也可以在评论里补充适用条件。",
    tags: Object.freeze(["复习规划", "刷题", "经验讨论"]),
    imageUrl: "",
    nickname: "数理千知编辑部",
    status: "approved",
    createdAt: "2026-08-11T00:00:00.000Z",
    votes: Object.freeze([]),
    comments: Object.freeze([]),
  })]);

  function dimensionsForType(type) {
    return [...(OBJECT_DIMENSIONS[String(type || "").trim()] || [])];
  }

  function stableHash(value) {
    let hash = 2166136261;
    const text = String(value || "").trim().toLowerCase();
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function stableCommunityNickname(identity) {
    const code = stableHash(identity || "anonymous").toString(36).toUpperCase().padStart(6, "0").slice(-4);
    return `数理同学·${code}`;
  }

  function moderateCommunityText(content) {
    const text = String(content || "").trim();
    if (BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) {
      return {
        decision: "blocked",
        message: "请只描述可验证的教学行为或具体经历，并改写为客观表达。",
      };
    }
    if (PENDING_PATTERNS.some((pattern) => pattern.test(text))) {
      return {
        decision: "pending",
        message: "内容涉及严重指控，将转入人工核验，核验前不会公开。",
      };
    }
    return {
      decision: "approved",
      message: "表达具体、客观，可以发布。",
    };
  }

  function validateCommunityReview(input) {
    const review = input && typeof input === "object" ? input : {};
    const objectType = String(review.objectType || "").trim();
    const objectId = String(review.objectId || "").trim();
    const objectName = String(review.objectName || "").trim();
    const expectedDimensions = dimensionsForType(objectType);
    if (!expectedDimensions.length) throw new Error("请选择有效的评价对象类型。");
    if (!objectId || !objectName) throw new Error("请选择具体的评价对象。");

    const dimensions = {};
    expectedDimensions.forEach((dimension) => {
      const score = Number(review.dimensions?.[dimension]);
      if (!Number.isFinite(score) || score < 1 || score > 5) {
        throw new Error(`请为“${dimension}”维度填写 1–5 分。`);
      }
      dimensions[dimension] = Math.round(score);
    });

    const content = String(review.content || "").trim();
    if (content.length < 20) {
      throw new Error("请写下至少 20 个字的具体经历，说明发生了什么以及你的判断依据。");
    }
    if (content.length > 1200) throw new Error("评价内容请控制在 1200 字以内。");

    return {
      objectType,
      objectId,
      objectName,
      dimensions,
      content,
      moderation: moderateCommunityText(content),
    };
  }

  function trustWeight(level) {
    const normalized = String(level || "").toLowerCase();
    if (normalized === "trusted" || normalized === "admin" || normalized.includes("可信")) return 1.2;
    if (normalized === "known" || normalized.includes("活跃")) return 1.1;
    return 1;
  }

  function rankingSummary({ objectType, reviews = [] } = {}) {
    const dimensions = dimensionsForType(objectType);
    const approved = (Array.isArray(reviews) ? reviews : []).filter(
      (review) => review?.status === "approved" && dimensions.every((dimension) => Number.isFinite(Number(review.dimensions?.[dimension]))),
    );
    const threshold = THRESHOLDS[objectType] || { valid: 8, verified: 3 };
    const verifiedCount = approved.filter((review) => review.verified === true).length;
    const dimensionTotals = Object.fromEntries(dimensions.map((dimension) => [dimension, { sum: 0, weight: 0 }]));
    let weightedSum = 0;
    let totalWeight = 0;

    approved.forEach((review) => {
      const weight = trustWeight(review.trustLevel) * (review.verified ? 1.25 : 1);
      const score = dimensions.reduce((sum, dimension) => sum + Number(review.dimensions[dimension]), 0) / dimensions.length;
      weightedSum += score * weight;
      totalWeight += weight;
      dimensions.forEach((dimension) => {
        dimensionTotals[dimension].sum += Number(review.dimensions[dimension]) * weight;
        dimensionTotals[dimension].weight += weight;
      });
    });

    const score = totalWeight ? (weightedSum + 3 * 4) / (totalWeight + 4) : 3;
    const canConclude = approved.length >= threshold.valid && verifiedCount >= threshold.verified;
    const label = !canConclude ? "样本不足" : score >= 3.65 ? "偏夯" : score <= 2.35 ? "偏拉" : "中性";
    const dimensionScores = Object.fromEntries(
      dimensions.map((dimension) => {
        const total = dimensionTotals[dimension];
        return [dimension, total.weight ? Number((total.sum / total.weight).toFixed(2)) : 0];
      }),
    );

    return {
      objectType,
      label,
      canConclude,
      score: Number(score.toFixed(2)),
      validCount: approved.length,
      verifiedCount,
      verifiedRatio: approved.length ? Number((verifiedCount / approved.length).toFixed(2)) : 0,
      requiredValid: threshold.valid,
      requiredVerified: threshold.verified,
      dimensions: dimensionScores,
    };
  }

  function publicCommunityReview(review) {
    if (!review || typeof review !== "object") return review;
    const { authorEmail, reviewerEmail, ...safe } = review;
    return safe;
  }

  function normalizeTopicTags(tags) {
    return [...new Set((Array.isArray(tags) ? tags : String(tags || "").split(/[,，、\s]+/))
      .map((tag) => String(tag || "").trim().replace(/^#/, ""))
      .filter(Boolean))]
      .slice(0, 5)
      .map((tag) => tag.slice(0, 18));
  }

  function validateCommunityTopic(input) {
    const source = input && typeof input === "object" ? input : {};
    const title = String(source.title || "").trim();
    const category = String(source.category || "").trim();
    const content = String(source.content || "").trim();
    if (title.length < 4 || title.length > 80) throw new Error("话题标题请控制在 4–80 字以内。");
    if (!TOPIC_CATEGORIES.includes(category)) throw new Error("请选择有效的话题分类。");
    if (content.length < 20 || content.length > 2000) throw new Error("话题正文请控制在 20–2000 字以内，并说明讨论背景。");
    const moderation = moderateCommunityText(`${title}\n${content}`);
    return {
      title,
      category,
      content,
      tags: normalizeTopicTags(source.tags),
      imageUrl: String(source.imageUrl || "").trim().slice(0, 2_000),
      moderation,
    };
  }

  function validateCommunityTopicVote(input) {
    const direction = String(input?.direction || "").trim().toLowerCase();
    if (!['ham', 'pull'].includes(direction)) throw new Error("请选择‘夯’或‘拉’进行评分。");
    return { direction };
  }

  function validateCommunityTopicComment(input) {
    const content = String(input?.content || "").trim();
    if (content.length < 2 || content.length > 800) throw new Error("评论请控制在 2–800 字以内。");
    const moderation = moderateCommunityText(content);
    return {
      content,
      parentId: String(input?.parentId || "").trim() || null,
      moderation,
    };
  }

  function summarizeTopicVotes(votes = []) {
    const latestByVoter = new Map();
    (Array.isArray(votes) ? votes : []).forEach((vote, index) => {
      if (vote?.status && vote.status !== "approved") return;
      const voterId = String(vote?.voterId || vote?.authorId || vote?.authorEmail || `anonymous-${index}`);
      const direction = String(vote?.direction || "").toLowerCase();
      if (direction === "ham" || direction === "pull") latestByVoter.set(voterId, direction);
    });
    let ham = 0;
    let pull = 0;
    latestByVoter.forEach((direction) => { if (direction === "ham") ham += 1; else pull += 1; });
    const score = ham - pull;
    return { ham, pull, total: ham + pull, score, direction: score > 0 ? "夯" : score < 0 ? "拉" : "持平" };
  }

  function topicEngagement(topic) {
    const votes = summarizeTopicVotes(topic?.votes);
    const comments = (Array.isArray(topic?.comments) ? topic.comments : []).filter((comment) => !comment?.status || comment.status === "approved");
    return { votes, comments: comments.length };
  }

  function sortCommunityTopics(topics = [], mode = "hot", now = Date.now()) {
    const list = [...(Array.isArray(topics) ? topics : [])];
    const createdAt = (topic) => Number.isFinite(Date.parse(topic?.createdAt)) ? Date.parse(topic.createdAt) : 0;
    const ageHours = (topic) => Math.max(0, (Number(now) - createdAt(topic)) / 3_600_000);
    return list.sort((left, right) => {
      if (mode === "latest") return createdAt(right) - createdAt(left);
      const a = topicEngagement(left);
      const b = topicEngagement(right);
      if (mode === "controversial") {
        const controversy = (engagement) => Math.min(engagement.votes.ham, engagement.votes.pull) * 4 + engagement.comments * 1.5;
        return controversy(b) - controversy(a) || createdAt(right) - createdAt(left);
      }
      const heat = (topic, engagement) => engagement.votes.total * 2 + engagement.comments * 3 - ageHours(topic) * 0.08;
      return heat(right, b) - heat(left, a) || createdAt(right) - createdAt(left);
    });
  }

  function publicCommunityTopic(topic, viewerId = "") {
    if (!topic || typeof topic !== "object") return topic;
    const votes = Array.isArray(topic.votes) ? topic.votes : [];
    const summary = summarizeTopicVotes(votes);
    const myVote = votes.findLast?.((vote) => String(vote.voterId || vote.authorEmail || "") === String(viewerId || ""))?.direction || null;
    const comments = (Array.isArray(topic.comments) ? topic.comments : []).map(({ authorEmail, reviewerEmail, ...comment }) => comment);
    const { authorEmail, reviewerEmail, ...safe } = topic;
    return { ...safe, votes: summary, myVote, comments };
  }

  return Object.freeze({
    OBJECT_DIMENSIONS,
    dimensionsForType,
    stableCommunityNickname,
    moderateCommunityText,
    validateCommunityReview,
    rankingSummary,
    publicCommunityReview,
    TOPIC_CATEGORIES,
    DEFAULT_COMMUNITY_TOPICS,
    validateCommunityTopic,
    validateCommunityTopicVote,
    validateCommunityTopicComment,
    summarizeTopicVotes,
    sortCommunityTopics,
    publicCommunityTopic,
  });
});
