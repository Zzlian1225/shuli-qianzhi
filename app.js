const PROGRESS_KEY = "mathStudyProgress";
const CUSTOM_QUESTIONS_KEY = "mathStudyCustomQuestions";
const DISCUSSIONS_KEY = "mathStudyDiscussions";
const AUTH_SESSION_KEY = "mathStudySession";
const BOOKS_KEY = "mathStudyReferenceBooks";
const MATERIALS_KEY = "mathStudySubmittedMaterials";
const COMMUNITY_TOPICS_KEY = "mathStudyCommunityTopics";
const SITE_CONFIG = window.SHULI_SITE_CONFIG || {};
const USE_API = SITE_CONFIG.useApi === true;
const API_BASE = String(SITE_CONFIG.apiBase || "").replace(/\/$/, "");
const {
  DEFAULT_COMMUNITY_TOPICS,
  stableCommunityNickname,
  moderateCommunityText,
  validateCommunityTopic,
  validateCommunityTopicVote,
  validateCommunityTopicComment,
  summarizeTopicVotes,
  sortCommunityTopics,
} = window.ShuliCommunityReviews || {};

let baseQuestions = [];
let customQuestions = [];
let questions = [];
let learningCosmosView = null;
let learningCosmosSearch = null;
let learningCosmosStarted = false;
let learningCosmosReadyListenerBound = false;
let learningUniverseArchiveController = null;
let materialsLibraryController = null;
let learningUniverseGalaxies = [];
let builtinMaterialCatalog = [];
let homeSceneView = null;
let homeSceneObserver = null;
let courierController = null;
let practiceLocationOwner = null;
// View state belongs to the signed-in author and survives filtering/reordering.
const communityRowUi = { topics: new Map(), discussions: new Map() };

function rememberCommunityRows(container, kind) {
  container?.querySelectorAll("[data-feed-row]").forEach((row) => {
    communityRowUi[kind].set(`${row.dataset.rowOwner}:${row.dataset.feedRow}`, {
      open: row.querySelector("details")?.open || false,
      content: row.querySelector("[data-feed-draft]")?.value || "",
      parentId: row.querySelector("input[name=parentId]")?.value || "",
    });
  });
}

function communityRowState(kind, id) {
  return communityRowUi[kind].get(`${state.user?.email || ""}:${id}`) || {};
}

const DEFAULT_REFERENCE_BOOKS = [
  { id: "book-real", title: "实变函数参考书目", course: "实变函数", note: "测度、可测函数与积分", url: "" },
  { id: "book-postgraduate", title: "考研数学参考书目", course: "考研数学", note: "数学一/二/三待补充", url: "" },
];

// Kept in sync with the material-reader JSON sources so every built-in reader target
// is available to the Cosmos even when the archive only renders a featured subset.
const COSMOS_BUILTIN_MATERIALS = [
  {
    "id": "postgrad-secant",
    "course": "高等数学",
    "chapter": "导数与微分",
    "title": "割线如何变成切线"
  },
  {
    "id": "real-countable",
    "course": "实变函数",
    "chapter": "集合与测度",
    "title": "稠密的集合也能很小吗"
  },
  {
    "id": "data-mean",
    "course": "数据分析",
    "chapter": "描述统计",
    "title": "一次离群值改变了什么"
  }
];

const state = {
  route: "home",
  currentId: null,
  questionIndexPage: 0,
  questionIndexFocusId: null,
  selectedIndex: null,
  selectedIndices: new Set(),
  selectedQuestionIds: new Set(),
  randomMode: false,
  randomQueue: [],
  training: {
    active: false,
    ids: [],
    startedAt: null,
    endsAt: null,
    timerId: null,
    baselineAnswered: {},
  },
  onlyBookmarks: false,
  filtered: [],
  progress: loadProgress(),
  user: loadSession(),
  discussions: loadDiscussions(),
  books: loadReferenceBooks(),
  materials: loadSubmittedMaterials(),
  communityTopics: loadCommunityTopics(),
  discussionFocusId: null,
  practiceMode: "random",
  cosmosReviewActive: false,
  cosmosReviewIds: [],
  cosmosPracticeFilter: null,
};

const els = {
  views: {
    home: document.querySelector("#homeView"),
    map: document.querySelector("#learningMapView"),
    practice: document.querySelector("#practiceView"),
    materials: document.querySelector("#materialsView"),
    discussion: document.querySelector("#discussionView"),
    bounty: document.querySelector("#bountyView"),
    focus: document.querySelector("#focusView"),
    profile: document.querySelector("#profileView"),
  },
  navLinks: document.querySelectorAll("[data-route-link]"),
  learningMapShell: document.querySelector("#learningMapShell"),
  learningCosmos: document.querySelector("#learningCosmos"),
  learningCosmosCanvas: document.querySelector("#learningCosmosCanvas"),
  learningCosmosGalaxyList: document.querySelector("#learningCosmosGalaxyList"),
  learningCosmosChapterList: document.querySelector("#learningCosmosChapterList"),
  learningCosmosDetail: document.querySelector("#learningCosmosDetail"),
  learningCosmosBack: document.querySelector("#learningCosmosBack"),
  learningCosmosReset: document.querySelector("#learningCosmosReset"),
  learningCosmosTooltip: document.querySelector("#learningCosmosTooltip"),
  learningCosmosActions: document.querySelector("#learningCosmosActions"),
  learningCosmosActionLabel: document.querySelector("[data-cosmos-actions-label]"),
  learningCosmosActionButtons: document.querySelectorAll("#learningCosmosActions [data-cosmos-action]"),
  learningCosmosFallback: document.querySelector("#learningCosmosFallback"),
  learningCosmosFallbackList: document.querySelector("#learningCosmosFallbackList"),
  learningCosmosLegacyFallback: document.querySelector("#learningCosmosLegacyFallback"),
  learningUniverseArchive: document.querySelector("#learningUniverseArchive"),
  learningUniverseResourceBay: document.querySelector("#learningUniverseResourceBay"),
  homeTitleBadge: document.querySelector("#homeTitleBadge"),
  homeRouteFocus: document.querySelector("#homeRouteFocus"),
  homeAnsweredMetric: document.querySelector("#homeAnsweredMetric"),
  homeReviewMetric: document.querySelector("#homeReviewMetric"),
  homeXpMetric: document.querySelector("#homeXpMetric"),
  homeRouteSummary: document.querySelector("#homeRouteSummary"),
  homeRecentSummary: document.querySelector("#homeRecentSummary"),
  homeMaterialSummary: document.querySelector("#homeMaterialSummary"),
  observationMastery: document.querySelector("#observationMastery"),
  observationProgressRing: document.querySelector("#observationProgressRing"),
  homeGreeting: document.querySelector("#homeGreeting"),
  homeActionSummary: document.querySelector("#homeActionSummary"),
  homeAvatarImage: document.querySelector("#homeAvatarImage"),
  homeAvatarDefault: document.querySelector("#homeAvatarDefault"),
  avatarFileInput: document.querySelector("#avatarFileInput"),
  avatarCropDialog: document.querySelector("#avatarCropDialog"),
  avatarCropCanvas: document.querySelector("#avatarCropCanvas"),
  avatarCropZoom: document.querySelector("#avatarCropZoom"),
  avatarCropX: document.querySelector("#avatarCropX"),
  avatarCropY: document.querySelector("#avatarCropY"),
  studyPet: document.querySelector("#studyPet"),
  search: document.querySelector("#searchInput"),
  course: document.querySelector("#courseFilter"),
  chapter: document.querySelector("#chapterFilter"),
  difficulty: document.querySelector("#difficultyFilter"),
  reset: document.querySelector("#resetFilters"),
  bookmarkToggle: document.querySelector("#showBookmarks"),
  questionPanel: document.querySelector("#questionPanel"),
  questionList: document.querySelector("#questionList"),
  matchCount: document.querySelector("#matchCount"),
  statTotal: document.querySelector("#statTotal"),
  statDone: document.querySelector("#statDone"),
  statRate: document.querySelector("#statRate"),
  importFile: document.querySelector("#questionImport"),
  importMode: document.querySelector("#importMode"),
  importStatus: document.querySelector("#importStatus"),
  importCount: document.querySelector("#importCount"),
  downloadTemplate: document.querySelector("#downloadTemplate"),
  exportQuestions: document.querySelector("#exportQuestions"),
  printQuestionBook: document.querySelector("#printQuestionBook"),
  exportWordBook: document.querySelector("#exportWordBook"),
  startRandomPractice: document.querySelector("#startRandomPractice"),
  selectAllVisible: document.querySelector("#selectAllVisible"),
  clearSelection: document.querySelector("#clearSelection"),
  selectionStatus: document.querySelector("#selectionStatus"),
  trainingTools: document.querySelector("#trainingTools"),
  trainingType: document.querySelector("#trainingType"),
  trainingCount: document.querySelector("#trainingCount"),
  trainingMinutes: document.querySelector("#trainingMinutes"),
  trainingTimer: document.querySelector("#trainingTimer"),
  trainingStatus: document.querySelector("#trainingStatus"),
  startTimedTraining: document.querySelector("#startTimedTraining"),
  finishTimedTraining: document.querySelector("#finishTimedTraining"),
  practiceControlToggle: document.querySelector("#practiceControlToggle"),
  practiceControlPanel: document.querySelector("#practiceControlPanel"),
  questionStatus: document.querySelector("#questionStatus"),
  practiceModeButtons: document.querySelectorAll("[data-practice-mode]"),
  clearImported: document.querySelector("#clearImported"),
  authButton: document.querySelector("#authButton"),
  authModal: document.querySelector("#authModal"),
  authClose: document.querySelector("#authClose"),
  authForm: document.querySelector("#authForm"),
  authEmail: document.querySelector("#authEmail"),
  authPassword: document.querySelector("#authPassword"),
  registerSubmit: document.querySelector("#registerSubmit"),
  accountPanel: document.querySelector("#accountPanel"),
  accountName: document.querySelector("#accountName"),
  accountRole: document.querySelector("#accountRole"),
  accountLevel: document.querySelector("#accountLevel"),
  accountUpgrade: document.querySelector("#upgradeAccount"),
  accountLogout: document.querySelector("#logoutAccount"),
  accountIssuerPanel: document.querySelector("#accountIssuerPanel"),
  accountBatchInput: document.querySelector("#accountBatchInput"),
  issueAccounts: document.querySelector("#issueAccounts"),
  authStatus: document.querySelector("#authStatus"),
  materialsGate: document.querySelector("#materialsGate"),
  materialSearch: document.querySelector("#materialSearchInput"),
  materialTrackChips: document.querySelectorAll(".material-track-chip[data-material-track-filter]"),
  materialCourseChips: document.querySelectorAll(".material-course-chip[data-material-course]"),
  materialCards: document.querySelectorAll(".material-card[data-material-course]"),
  materialColumns: document.querySelectorAll("[data-material-column]"),
  materialResultCount: document.querySelector("#materialResultCount"),
  materialEmpty: document.querySelector("#materialEmpty"),
  bookShelf: document.querySelector("#bookShelf"),
  materialAdminPanel: document.querySelector("#materialAdminPanel"),
  materialMarkdownImport: document.querySelector("#materialMarkdownImport"),
  materialUploadCourse: document.querySelector("#materialUploadCourse"),
  bookTitleInput: document.querySelector("#bookTitleInput"),
  bookCourseInput: document.querySelector("#bookCourseInput"),
  bookLinkInput: document.querySelector("#bookLinkInput"),
  addBookLink: document.querySelector("#addBookLink"),
  materialAdminStatus: document.querySelector("#materialAdminStatus"),
  materialSubmissionForm: document.querySelector("#materialSubmissionForm"),
  materialSubmissionId: document.querySelector("#materialSubmissionId"),
  materialTitleInput: document.querySelector("#materialTitleInput"),
  materialAuthorInput: document.querySelector("#materialAuthorInput"),
  materialTrackInput: document.querySelector("#materialTrackInput"),
  materialCourseInput: document.querySelector("#materialCourseInput"),
  materialTagsInput: document.querySelector("#materialTagsInput"),
  materialSummaryInput: document.querySelector("#materialSummaryInput"),
  materialContentInput: document.querySelector("#materialContentInput"),
  materialSubmissionStatus: document.querySelector("#materialSubmissionStatus"),
  cancelMaterialEdit: document.querySelector("#cancelMaterialEdit"),
  materialReviewPanel: document.querySelector("#materialReviewPanel"),
  materialReviewList: document.querySelector("#materialReviewList"),
  materialReviewCount: document.querySelector("#materialReviewCount"),
  communityMaterialList: document.querySelector("#communityMaterialList"),
  communityMaterialCount: document.querySelector("#communityMaterialCount"),
  practiceGate: document.querySelector("#practiceGate"),
  memberNotice: document.querySelector("#memberNotice"),
  memberTools: document.querySelector("#memberTools"),
  membershipLabel: document.querySelector("#membershipLabel"),
  upgradeFromTools: document.querySelector("#upgradeFromTools"),
  discussionGate: document.querySelector("#discussionGate"),
  discussionLayout: document.querySelector(".discussion-layout"),
  discussionList: document.querySelector("#discussionList"),
  discussionSearch: document.querySelector("#discussionSearch"),
  discussionCourseFilter: document.querySelector("#discussionCourseFilter"),
  discussionStatusFilter: document.querySelector("#discussionStatusFilter"),
  discussionStatusLabel: document.querySelector("#discussionStatusLabel"),
  discussionSummary: document.querySelector("#discussionSummary"),
  discussionFocus: document.querySelector("#discussionFocus"),
  clearDiscussionFocus: document.querySelector("#clearDiscussionFocus"),
  communityDiscussionPanel: document.querySelector("#communityDiscussionPanel"),
  communityRankingPanel: document.querySelector("#communityRankingPanel"),
  communityRankingSummary: document.querySelector("#communityRankingSummary"),
  communityRankingList: document.querySelector("#communityRankingList"),
  communityTopicSearch: document.querySelector("#communityTopicSearch"),
  communityTopicCategory: document.querySelector("#communityTopicCategory"),
  communityTopicSort: document.querySelector("#communityTopicSort"),
  communityTopicForm: document.querySelector("#communityTopicForm"),
  communityTopicFormCategory: document.querySelector("#communityTopicFormCategory"),
  communityTopicTitle: document.querySelector("#communityTopicTitle"),
  communityTopicTags: document.querySelector("#communityTopicTags"),
  communityTopicContent: document.querySelector("#communityTopicContent"),
  communityTopicStatus: document.querySelector("#communityTopicStatus"),
  profileGate: document.querySelector("#profileGate"),
  profileLayout: document.querySelector(".profile-layout"),
  profileEmail: document.querySelector("#profileEmail"),
  profileRole: document.querySelector("#profileRole"),
  profileNicknameForm: document.querySelector("#profileNicknameForm"),
  profileNickname: document.querySelector("#profileNickname"),
  profileNicknameStatus: document.querySelector("#profileNicknameStatus"),
  profileLevel: document.querySelector("#profileLevel"),
  profileXp: document.querySelector("#profileXp"),
  profileTitleBadge: document.querySelector("#profileTitleBadge"),
  profileTrustLevel: document.querySelector("#profileTrustLevel"),
  profileAnswered: document.querySelector("#profileAnswered"),
  profileQuestionBookmarks: document.querySelector("#profileQuestionBookmarks"),
  profileMaterialBookmarks: document.querySelector("#profileMaterialBookmarks"),
  profileContributions: document.querySelector("#profileContributions"),
  profileSubmissionCount: document.querySelector("#profileSubmissionCount"),
  profileSubmissionList: document.querySelector("#profileSubmissionList"),
  profileBookmarkList: document.querySelector("#profileBookmarkList"),
};

function normalizeNickname(value) {
  return window.ShuliLearningWorkspace?.normalizeNickname(value) || "";
}

function loadProgress() {
  const fallback = { answered: {}, bookmarks: [], materialBookmarks: [], recentMaterials: [], nickname: "", workspace: { avatar: { kind: "default", value: "" }, notes: [], cards: [] } };
  try {
    const progress = { ...fallback, ...(JSON.parse(localStorage.getItem(PROGRESS_KEY)) || {}) };
    progress.nickname = normalizeNickname(progress.nickname);
    progress.workspace = window.ShuliLearningWorkspace?.normalizeWorkspace(progress.workspace) || fallback.workspace;
    return progress;
  } catch {
    return fallback;
  }
}

function saveProgress() {
  ["bookmarks", "materialBookmarks", "recentMaterials"].forEach((key) => {
    state.progress[key] = [...new Set((Array.isArray(state.progress[key]) ? state.progress[key] : [])
      .map((id) => typeof id === "string" ? id.trim() : "")
      .filter(Boolean))];
  });
  state.progress.nickname = normalizeNickname(state.progress.nickname);
  state.progress.workspace = window.ShuliLearningWorkspace?.normalizeWorkspace(state.progress.workspace) || state.progress.workspace;
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(state.progress));
  syncRemoteProgress();
  refreshLearningCosmos({ recreate: false });
}

async function syncRemoteProgress() {
  if (!USE_API || !isLoggedIn()) return;
  try {
    await apiRequest("/api/progress", {
      method: "PUT",
      body: { progress: state.progress },
    });
  } catch {
    // 本地进度已经保存；网络失败时下次答题会再次尝试同步。
  }
}

async function refreshRemoteProgress() {
  if (!USE_API || !isLoggedIn()) return;
  try {
    const data = await apiRequest("/api/progress");
    const localWorkspace = window.ShuliLearningWorkspace?.normalizeWorkspace(state.progress.workspace);
    state.progress = data.progress || { answered: {}, bookmarks: [] };
    state.progress.nickname = normalizeNickname(state.progress.nickname);
    const remoteWorkspace = window.ShuliLearningWorkspace?.normalizeWorkspace(state.progress.workspace);
    const mergeById = (remote = [], local = []) => {
      const merged = new Map();
      [...remote, ...local].forEach((item) => {
        const previous = merged.get(item.id);
        if (!previous || Number(item.updatedAt || 0) >= Number(previous.updatedAt || 0)) merged.set(item.id, item);
      });
      return [...merged.values()];
    };
    state.progress.workspace = window.ShuliLearningWorkspace?.normalizeWorkspace({
      avatar: remoteWorkspace?.avatar?.kind === "image" ? remoteWorkspace.avatar : localWorkspace?.avatar,
      notes: mergeById(remoteWorkspace?.notes, localWorkspace?.notes),
      cards: mergeById(remoteWorkspace?.cards, localWorkspace?.cards),
    }) || remoteWorkspace;
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(state.progress));
    if ((localWorkspace?.notes?.length || localWorkspace?.cards?.length || localWorkspace?.avatar?.kind === "image") && JSON.stringify(localWorkspace) !== JSON.stringify(remoteWorkspace)) syncRemoteProgress();
    refreshLearningCosmos({ recreate: false });
  } catch {
    state.progress = loadProgress();
    refreshLearningCosmos({ recreate: false });
  }
}

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(AUTH_SESSION_KEY));
  } catch {
    return null;
  }
}

function saveSession(user) {
  if (state.user?.email !== user?.email) globalThis.ShuliSolutions?.clear();
  state.user = user;
  if (user) {
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(user));
  } else {
    localStorage.removeItem(AUTH_SESSION_KEY);
  }
}

function loadReferenceBooks() {
  try {
    const custom = JSON.parse(localStorage.getItem(BOOKS_KEY)) || [];
    return [...DEFAULT_REFERENCE_BOOKS, ...custom];
  } catch {
    return DEFAULT_REFERENCE_BOOKS;
  }
}

function saveCustomReferenceBooks(customBooks) {
  localStorage.setItem(BOOKS_KEY, JSON.stringify(customBooks));
  state.books = loadReferenceBooks();
}

function loadSubmittedMaterials() {
  if (USE_API) return [];
  try {
    return JSON.parse(localStorage.getItem(MATERIALS_KEY)) || [];
  } catch {
    return [];
  }
}

function saveSubmittedMaterials(nextMaterials) {
  state.materials = nextMaterials;
  if (!USE_API) localStorage.setItem(MATERIALS_KEY, JSON.stringify(state.materials));
  refreshLearningCosmos({ recreate: false });
}

function loadCustomQuestions() {
  if (USE_API) return [];
  try {
    return JSON.parse(localStorage.getItem(CUSTOM_QUESTIONS_KEY)) || [];
  } catch {
    return [];
  }
}

function saveCustomQuestions(nextQuestions) {
  customQuestions = nextQuestions;
  if (USE_API) return;
  localStorage.setItem(CUSTOM_QUESTIONS_KEY, JSON.stringify(customQuestions));
}

function loadDiscussions() {
  if (USE_API) return [];
  try {
    return JSON.parse(localStorage.getItem(DISCUSSIONS_KEY)) || [];
  } catch {
    return [];
  }
}

function saveDiscussions(nextDiscussions = state.discussions) {
  if (!USE_API) localStorage.setItem(DISCUSSIONS_KEY, JSON.stringify(nextDiscussions));
  state.discussions = nextDiscussions;
}

async function loadBuiltinMaterialCatalog() {
  if (builtinMaterialCatalog.length) return builtinMaterialCatalog;
  const readCatalog = () => {
    const catalog = window.ShuliMaterialCatalog?.BUILTIN_MATERIAL_CATALOG;
    if (!Array.isArray(catalog) || !catalog.length) return false;
    builtinMaterialCatalog = catalog.map((material) => ({
      ...material,
      source: "static",
      readerHref: material.readerHref || `material-reader.html?id=${encodeURIComponent(material.id)}`,
    }));
    return true;
  };
  if (readCatalog()) return builtinMaterialCatalog;
  if (typeof window !== "undefined") {
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.removeEventListener("shuli:material-catalog-ready", finish);
        resolve();
      };
      window.addEventListener("shuli:material-catalog-ready", finish, { once: true });
      window.setTimeout(finish, 2_000);
    });
  }
  if (readCatalog()) return builtinMaterialCatalog;
  // Keep a tiny metadata fallback for a direct static-file preview where the
  // Vite module has not been loaded yet. The full catalog is preferred.
  builtinMaterialCatalog = COSMOS_BUILTIN_MATERIALS.map((material) => ({
    ...material,
    source: "static",
    readerHref: `material-reader.html?id=${encodeURIComponent(material.id)}`,
  }));
  return builtinMaterialCatalog;
}

function loadCommunityTopics() {
  if (USE_API) return [];
  try {
    const stored = JSON.parse(localStorage.getItem(COMMUNITY_TOPICS_KEY)) || [];
    return stored.length ? stored : (DEFAULT_COMMUNITY_TOPICS || []).map((topic) => ({ ...topic, tags: [...topic.tags], votes: [], comments: [] }));
  } catch {
    return (DEFAULT_COMMUNITY_TOPICS || []).map((topic) => ({ ...topic, tags: [...topic.tags], votes: [], comments: [] }));
  }
}

function saveCommunityTopics(nextTopics = state.communityTopics) {
  state.communityTopics = nextTopics;
  if (USE_API) return;
  localStorage.setItem(COMMUNITY_TOPICS_KEY, JSON.stringify(state.communityTopics));
}

function plainText(value) {
  const div = document.createElement("div");
  div.innerHTML = escapeHtml(
    String(value ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/?p[^>]*>/gi, "\n"),
  );
  return div.textContent.trim();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function formatDateTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getQuestionById(id) {
  return questions.find((question) => question.id === id);
}

function shortQuestionLabel(question) {
  if (!question) return "题目已不存在";
  return `${question.course} · ${question.chapter} · ${plainText(question.stem).slice(0, 36)}`;
}

function discussionStatusLabel(status) {
  return {
    pending: "待审核",
    approved: "已公开",
    rejected: "已退回",
  }[status] || "未知";
}

function getDiscussionsForQuestion(questionId, options = {}) {
  const { includeOwn = false, includeAll = false } = options;
  return state.discussions
    .filter((item) => item.questionId === questionId)
    .filter((item) => {
      if (includeAll) return true;
      if (item.status === "approved") return true;
      return includeOwn && state.user?.email && item.authorEmail === state.user.email;
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function countApprovedSolutions(questionId) {
  return state.discussions.filter((item) => item.questionId === questionId && item.status === "approved").length;
}

function countPendingSolutions() {
  return state.discussions.filter((item) => item.status === "pending").length;
}

function renderSolutionBody(content) {
  return content ? `<div class="solution-text">${renderMathHtml(content)}</div>` : "";
}

function normalizeMathBreaks(value) {
  return String(value ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?p[^>]*>/gi, "\n")
    .replace(/&nbsp;/gi, " ")
    .trim();
}

function normalizeTexComparators(value) {
  // sanitizeHtml serializes text nodes. Restore TeX column separators before the final HTML escape.
  return String(value ?? "")
    .replace(/&(?:amp;)+(?:#0*38;|#x0*26;)?|&(?:#0*38;|#x0*26;)/gi, "&")
    .replace(/&lt;/gi, "\\lt ")
    .replace(/&gt;/gi, "\\gt ")
    .replace(/(^|[^\\])</g, "$1\\lt ")
    .replace(/(^|[^\\])>/g, "$1\\gt ")
    .replace(/(^|[^\\])_{2,}/g, "$1\\underline{\\qquad}");
}

function renderMathHtml(value) {
  const trustedTags = [];
  const protectTag = (html) => {
    const token = `@@SHULI_TRUSTED_TAG_${trustedTags.length}@@`;
    trustedTags.push(html);
    return token;
  };
  const normalized = String(value ?? "")
    .replace(/\$\$([\s\S]*?)\$\$/g, (_match, body) => `$$\n${normalizeTexComparators(normalizeMathBreaks(body))}\n$$`)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_match, body) => `\\[\n${normalizeTexComparators(normalizeMathBreaks(body))}\n\\]`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_match, body) => `\\(${normalizeTexComparators(body)}\\)`)
    .replace(/(^|[^\\$])\$(?!\$)([^$\n]*?)\$/g, (_match, prefix, body) => `${prefix}$${normalizeTexComparators(body)}$`);
  const protectedHtml = normalized
    .replace(/<br\s*\/?>/gi, () => protectTag("<br />"))
    .replace(/<p>/gi, () => protectTag("<p>"))
    .replace(/<\/p>/gi, () => protectTag("</p>"));
  return escapeHtml(protectedHtml).replace(/@@SHULI_TRUSTED_TAG_(\d+)@@/g, (_match, index) => trustedTags[Number(index)] || "");
}

function typesetMath(root, allowFallback = false) {
  if (!root) return;
  if (window.typesetSiteMath) {
    window
      .typesetSiteMath(root)
      .then(() => document.body.classList.add("math-ready"))
      .catch(() => {
        if (allowFallback && window.renderMathFallback) window.renderMathFallback(root);
      });
    return;
  }
  if (window.MathJax?.typesetPromise) {
    if (window.MathJax.typesetClear) window.MathJax.typesetClear([root]);
    window.MathJax
      .typesetPromise([root])
      .then(() => document.body.classList.add("math-ready"))
      .catch(() => {
        if (allowFallback && window.renderMathFallback) window.renderMathFallback(root);
      });
    return;
  }
  if (allowFallback && window.renderMathFallback) window.renderMathFallback(root);
}

const mathJobs = new WeakMap();
function scheduleMathTypeset(root) {
  if (!root) return;
  clearTimeout(mathJobs.get(root));
  const run = (attempt = 0) => {
    if (!root.isConnected) return;
    // Only retry while the runtime is loading. Typesetting the same MathJax
    // output again can create duplicate, nested tables in multi-line answers.
    if (window.typesetSiteMath || window.MathJax?.typesetPromise || attempt === 3) {
      mathJobs.delete(root);
      typesetMath(root, true);
    } else {
      mathJobs.set(root, setTimeout(() => run(attempt + 1), [500, 1300, 3400][attempt]));
    }
  };
  run();
}

function sanitizeHtml(value) {
  const allowedTags = new Set(["SPAN", "SUB", "SUP", "BR", "STRONG", "EM", "B", "I"]);
  const template = document.createElement("template");
  template.innerHTML = String(value ?? "");

  function clean(node) {
    [...node.childNodes].forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) return;
      if (child.nodeType !== Node.ELEMENT_NODE) {
        child.remove();
        return;
      }
      if (!allowedTags.has(child.tagName)) {
        child.replaceWith(document.createTextNode(child.textContent));
        return;
      }
      [...child.attributes].forEach((attr) => {
        const keepFormulaClass =
          child.tagName === "SPAN" && attr.name === "class" && attr.value === "formula";
        if (!keepFormulaClass) child.removeAttribute(attr.name);
      });
      clean(child);
    });
  }

  clean(template.content);
  return template.innerHTML.trim();
}

function unique(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function sessionToken() {
  return state.user?.token || "";
}

async function apiRequest(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (options.auth !== false && sessionToken()) {
    headers.Authorization = `Bearer ${sessionToken()}`;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });
  const text = await response.text();
  if (response.status === 429 && !response.headers.get("content-type")?.includes("json")) throw new Error("操作太频繁，请稍后再试。");
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw Object.assign(new Error(data.error || "服务器请求失败。"), {status:response.status});
  }
  return data;
}

async function refreshRemoteSession() {
  if (!USE_API || !sessionToken()) return;
  try {
    const data = await apiRequest("/api/auth/me");
    saveSession({ ...data.user, token: sessionToken() });
  } catch {
    saveSession(null);
  }
}

async function reloadQuestionData() {
  baseQuestions = await loadBaseQuestions();
  customQuestions = USE_API ? [] : loadCustomQuestions();
  rebuildQuestionSet();
}

async function refreshRemoteDiscussions() {
  if (!USE_API || !isLoggedIn()) {
    state.discussions = USE_API ? [] : loadDiscussions();
    return;
  }
  try {
    const data = await apiRequest("/api/discussions");
    state.discussions = data.discussions || [];
  } catch {
    state.discussions = [];
  }
}

async function refreshRemoteCommunityReviews() {
  if (!USE_API || !isLoggedIn()) {
    state.communityTopics = USE_API ? [] : loadCommunityTopics();
    return;
  }
  try {
    const data = await apiRequest("/api/community/topics");
    state.communityTopics = data.topics || [];
  } catch {
    state.communityTopics = [];
  }
}

async function refreshRemoteBooks() {
  if (!USE_API || !isLoggedIn()) {
    state.books = loadReferenceBooks();
    return;
  }
  try {
    const data = await apiRequest("/api/books");
    state.books = [...DEFAULT_REFERENCE_BOOKS, ...(data.books || [])];
  } catch {
    state.books = loadReferenceBooks();
  }
}

async function refreshRemoteMaterials() {
  if (!USE_API || !isLoggedIn()) {
    state.materials = loadSubmittedMaterials();
    refreshLearningCosmos({ recreate: false });
    return;
  }
  try {
    const data = await apiRequest("/api/materials");
    state.materials = data.materials || [];
    refreshLearningCosmos({ recreate: false });
  } catch {
    state.materials = [];
    refreshLearningCosmos({ recreate: false });
  }
}

function currentRole() {
  if (!state.user) return "guest";
  return state.user.role === "admin" ? "admin" : "user";
}

function roleLabel(role = currentRole()) {
  const labels = {
    guest: "访客",
    user: "普通用户",
    admin: "站长",
  };
  return labels[role] || "访客";
}

function userLevelLabel() {
  if (!state.user) return "未入门";
  if (state.user.role === "admin") return "宗主";
  const answered = Object.keys(state.progress.answered || {}).length;
  const scored = Object.values(state.progress.answered || {}).filter((item) => typeof item.correct === "boolean");
  const correct = scored.filter((item) => item.correct).length;
  const accuracy = scored.length ? correct / scored.length : 0;
  const approvedSolutions = state.discussions.filter(
    (item) => item.authorEmail === state.user.email && item.status === "approved",
  ).length;
  const score = answered + approvedSolutions * 8 + Math.round(accuracy * 20);
  if (score >= 220) return "隐世老怪";
  if (score >= 120) return "宗主";
  if (score >= 70) return "长老";
  if (score >= 28) return "执事";
  return "弟子";
}

function isLoggedIn() {
  return Boolean(state.user);
}

function hasFullAccess() {
  return isLoggedIn();
}

function isAdmin() {
  return currentRole() === "admin";
}

function getAccessibleQuestions() {
  if (!isLoggedIn()) return [];
  if (isAdmin()) return questions;
  return questions.filter((question) => question.reviewStatus !== "needs-review");
}

function option(label, value = label) {
  const node = document.createElement("option");
  node.value = value;
  node.textContent = label;
  return node;
}

function parseTags(tags) {
  if (Array.isArray(tags)) return tags.map(plainText).filter(Boolean);
  return String(tags || "")
    .split(/[|,，、]/)
    .map(plainText)
    .filter(Boolean);
}

function choiceLetter(question, index) {
  const letter = question.choiceLabels?.[index];
  return /^[A-Z]$/.test(letter) ? letter : String.fromCharCode(65 + index);
}

function parseAnswer(value, sourceType) {
  if (typeof value === "number" && sourceType === "json") return value;

  const raw = String(value ?? "").trim().toUpperCase();
  // Number("") is 0, which previously converted an unanswered practice-only
  // item into option A and made image-only questions fail validation.
  if (!raw) return Number.NaN;
  if (/^[A-H]$/.test(raw)) return raw.charCodeAt(0) - 65;

  const number = Number(raw);
  if (Number.isInteger(number)) {
    if (sourceType === "csv" && number >= 1 && number <= 8) return number - 1;
    if (number >= 0 && number <= 7) return number;
  }

  return Number.NaN;
}

function parseAnswerList(value, sourceType) {
  const rawItems = Array.isArray(value)
    ? value
    : String(value ?? "")
        .replace(/正确|对|√/g, "A")
        .replace(/错误|错|×/g, "B")
        .split(/[、,，;；\s]+/);
  return [...new Set(rawItems.map((item) => parseAnswer(item, sourceType)).filter(Number.isInteger))];
}

function makeQuestionId(question, index) {
  const course = plainText(question.course || "question").replace(/\s+/g, "-");
  const chapter = plainText(question.chapter || "chapter").replace(/\s+/g, "-");
  return `import-${course}-${chapter}-${Date.now()}-${index}`;
}

// Only opaque, server-issued filenames can use the authenticated figure endpoint.
const paperAsset = /^(?:cf-[a-f0-9]{16}\.png|qb-[a-f0-9]{16}\.jpg)$/;
function questionFigures(images) {
  if (!Array.isArray(images)) return [];
  return images.filter(Boolean).map(image => ({
    alt: String(image.alt || "题图"),
    asset: paperAsset.test(image.asset) ? image.asset : "",
    src: String(image.src || "").trim(),
    status: plainText(image.status) || "remote",
    line: Number.isInteger(image.line) ? image.line : null,
  })).filter(image => image.asset || image.src);
}

function figureMarkup(image) {
  const source = image.asset ? 'data-paper-image="' + image.asset + '"' : 'src="' + escapeAttribute(image.src) + '"';
  const caption = image.alt && image.alt !== "题图" ? "<figcaption>" + renderMathHtml(image.alt) + "</figcaption>" : "";
  return '<figure class="question-figure"><button class="question-zoom" type="button" aria-label="放大' +
    escapeAttribute(image.alt) + '"><img ' + source + ' alt="' + escapeAttribute(image.alt) +
    '" decoding="async" /></button>' + caption + "</figure>";
}

function renderPaperPart(text, images, renderFigure = figureMarkup) {
  const lines = text.split("\n");
  const renderLines = (from, to) => renderMathHtml(lines.slice(from, to).join("<br />")
    .replace(/(?:<br \/>)?(\$\$[\s\S]*?\$\$)(?:<br \/>)?/g, (_, math) => "\n" + math.replaceAll("<br />", "\n") + "\n"));
  const html = [];
  let start = 0;
  for (const image of images) {
    const end = image.line === null ? lines.length : Math.max(start, Math.min(lines.length, image.line));
    html.push(renderLines(start, end), renderFigure(image));
    start = end;
  }
  html.push(renderLines(start));
  return '<div class="paper-part">' + html.join("") + "</div>";
}

async function paperImageData(asset, signal) {
  if (!paperAsset.test(asset)) throw new Error("题图编号无效");
  const token = sessionToken();
  const response = await fetch(USE_API ? API_BASE + "/api/question-figures/" + asset : "materials/question-bank/figures/" + asset, {
    headers: USE_API ? {Authorization: "Bearer " + token} : {},
    signal, cache: USE_API ? "no-store" : "default",
  });
  if (!response.ok || !/^image\/(?:png|jpeg)\b/i.test(response.headers.get("content-type") || "")) throw new Error("题图加载失败");
  const blob = await response.blob();
  const src = await new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
  if (signal?.aborted || token !== sessionToken()) throw new Error("已切换题目或用户");
  return src;
}

function showQuestionFigure(img) {
  const dialog = document.createElement("dialog");
  dialog.className = "question-lightbox";
  dialog.setAttribute("aria-label", "查看题图");
  const close = document.createElement("button");
  close.type = "button";
  close.className = "button ghost small";
  close.textContent = "关闭";
  close.onclick = () => dialog.close();
  const photo = document.createElement("img");
  photo.alt = img.alt;
  photo.src = img.src;
  photo.onclick = () => photo.classList.toggle("actual-size");
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => dialog.remove(), {once:true});
  dialog.append(close, photo);
  document.body.append(dialog);
  dialog.showModal();
}

let activeFigures;
function bindQuestionFigures(root, signal) {
  for (const button of root.querySelectorAll(".question-zoom")) {
    const img = button.querySelector("img");
    const asset = img.dataset.paperImage;
    const load = async () => {
      button.disabled = true;
      button.replaceChildren(img);
      img.alt = "正在加载题图…";
      try {
        img.src = await paperImageData(asset, signal);
        img.alt = button.getAttribute("aria-label").slice(2);
        await img.decode();
        button.onclick = () => showQuestionFigure(img);
      } catch {
        if (signal.aborted) return;
        button.textContent = "题图加载失败，点击重试";
        button.onclick = load;
      } finally { button.disabled = false; }
    };
    if (asset) load();
    else button.onclick = () => showQuestionFigure(img);
  }
}

function normalizeQuestion(input, index, sourceType = "json") {
  const choices = Array.isArray(input.choices)
    ? input.choices
    : [input.choiceA, input.choiceB, input.choiceC, input.choiceD];
  const cleanedChoices = choices.map(sanitizeHtml).filter(Boolean);
  const explicitType = plainText(input.type).toLowerCase();
  const answerList = parseAnswerList(input.answer, sourceType);
  const isSubjective =
    explicitType === "subjective" ||
    explicitType === "proof" ||
    explicitType === "open" ||
    (!cleanedChoices.length && !Number.isInteger(parseAnswer(input.answer, sourceType)));
  const isMultiple =
    !isSubjective &&
    (explicitType === "multiple-choice" ||
      explicitType === "multi-choice" ||
      explicitType === "multiple" ||
      Array.isArray(input.answer) ||
      answerList.length > 1);
  const answer = isSubjective ? null : isMultiple ? answerList : parseAnswer(input.answer, sourceType);
  const answerMode = plainText(input.answerMode) || (input.answerText || input.referenceAnswer || Number.isInteger(answer) || answerList.length ? "reference" : "practice-only");

  const normalizedSubject = plainText(input.subject || input.course);
  const normalizedCourse = normalizedSubject === "考研高数" ? "高等数学" : normalizedSubject;
  const question = {
    id: plainText(input.id) || makeQuestionId(input, index),
    course: normalizedCourse,
    chapter: plainText(input.chapter),
    difficulty: plainText(input.difficulty) || "基础",
    type: isSubjective ? "subjective" : isMultiple ? "multiple-choice" : "single-choice",
    paperLabel: plainText(input.paperLabel),
    stem: input.paperLabel ? String(input.stem || "").trim() : sanitizeHtml(input.stem),
    choices: isSubjective ? [] : cleanedChoices,
    choiceLabels: Array.isArray(input.choiceLabels) ? input.choiceLabels : [],
    answer,
    answerMode,
    answerText: sanitizeHtml(input.answerText || input.referenceAnswer || (isSubjective ? input.answer : "")),
    explanation: (input.paperLabel ? String(input.explanation || "").trim() : sanitizeHtml(input.explanation)) || (answerMode === "practice-only" ? "" : "暂无解析。"),
    tags: parseTags(input.tags),
    source: plainText(input.source),
    teacher: plainText(input.teacher),
    subject: normalizedCourse,
    knowledgePoints: parseTags(input.knowledgePoints),
    images: questionFigures(input.images),
    answerImages: questionFigures(input.answerImages),
    reviewStatus: plainText(input.reviewStatus) || "verified",
    sourceNumber: Number.isInteger(input.sourceNumber) ? input.sourceNumber : null,
  };

  if (!question.course) throw new Error(`第 ${index + 1} 行缺少课程/学科`);
  if (!question.chapter) throw new Error(`第 ${index + 1} 行缺少章节`);
  if (!question.stem) throw new Error(`第 ${index + 1} 行缺少题干`);
  if (!isSubjective) {
    if (question.choices.length < 2) throw new Error(`第 ${index + 1} 行至少需要 2 个选项`);
    if (answerMode !== "practice-only") {
      const answers = Array.isArray(answer) ? answer : [answer];
      if (!answers.length || answers.some((item) => !Number.isInteger(item) || item < 0 || item >= question.choices.length)) {
        throw new Error(`第 ${index + 1} 行答案不在选项范围内`);
      }
    }
  }

  return question;
}

function isPracticeOnlyQuestion(question) {
  return question?.answerMode === "practice-only";
}

function mergeQuestions(baseList, customList) {
  const map = new Map();
  [...baseList, ...customList].forEach((question) => map.set(question.id, question));
  return [...map.values()];
}

function rebuildQuestionSet() {
  questions = mergeQuestions(baseQuestions, customQuestions);
  state.filtered = [...getAccessibleQuestions()];
  if (!questions.some((q) => q.id === state.currentId)) {
    state.currentId = getAccessibleQuestions()[0]?.id || null;
  }
  pruneProgress();
  refreshFilterOptions();
  renderImportSummary();
  renderAccessState();
}

function pruneProgress() {
  const ids = new Set(questions.map((q) => q.id));
  Object.keys(state.progress.answered).forEach((id) => {
    if (!ids.has(id)) delete state.progress.answered[id];
  });
  state.progress.bookmarks = state.progress.bookmarks.filter((id) => ids.has(id));
  state.selectedQuestionIds = new Set([...state.selectedQuestionIds].filter((id) => ids.has(id)));
  state.randomQueue = state.randomQueue.filter((id) => ids.has(id));
  saveProgress();
}

function getSelectedQuestions() {
  const selected = new Set(state.selectedQuestionIds);
  return questions.filter((question) => selected.has(question.id));
}

function renderBookShelf() {
  if (!els.bookShelf) return;
  const activeTrackChip = [...els.materialTrackChips].find((chip) => chip.classList.contains("is-active"));
  const activeTrack = activeTrackChip?.dataset.materialTrackFilter || "undergraduate";
  const books = state.books.filter((book) =>
    activeTrack === "postgraduate"
      ? /考研|数学一|数学二|数学三/.test(book.course || book.title || "")
      : !/考研|数学一|数学二|数学三/.test(book.course || book.title || ""),
  );

  els.bookShelf.innerHTML = books
    .map((book, index) => {
      const hasLink = /^https:\/\/pan\.baidu\.com\//.test(String(book.url || ""));
      const tag = hasLink ? "a" : "div";
      const href = hasLink ? ` href="${escapeAttribute(book.url)}" target="_blank" rel="noopener noreferrer"` : "";
      return `
        <${tag} class="book-card${hasLink ? "" : " is-pending"}"${href} style="--book-index:${index + 1}">
          <span class="book-cover-mark">${escapeHtml((book.course || "书").slice(0, 4))}</span>
          <strong>${escapeHtml(book.title)}</strong>
          <small>${escapeHtml(book.note || book.course || "待补充")}</small>
          <em>${hasLink ? "点击封面打开网盘" : "待站长添加网盘链接"}</em>
        </${tag}>
      `;
    })
    .join("");
}

function addBookFromForm() {
  if (!isAdmin()) {
    if (els.materialAdminStatus) els.materialAdminStatus.textContent = "只有站长账号可以添加书目。";
    return;
  }
  const title = plainText(els.bookTitleInput?.value || "");
  const course = plainText(els.bookCourseInput?.value || "");
  const url = String(els.bookLinkInput?.value || "").trim();
  if (!title || !course || !/^https:\/\/pan\.baidu\.com\//.test(url)) {
    if (els.materialAdminStatus) els.materialAdminStatus.textContent = "请填写书名、科目，并使用 https://pan.baidu.com/ 开头的网盘链接。";
    return;
  }
  if (USE_API) {
    apiRequest("/api/books", {
      method: "POST",
      body: { book: { title, course, url, note: "站长推荐" } },
    })
      .then(async () => {
        await refreshRemoteBooks();
        renderBookShelf();
        els.bookTitleInput.value = "";
        els.bookCourseInput.value = "";
        els.bookLinkInput.value = "";
        if (els.materialAdminStatus) els.materialAdminStatus.textContent = `已把《${title}》保存到服务器推荐书架。`;
      })
      .catch((error) => {
        if (els.materialAdminStatus) els.materialAdminStatus.textContent = error.message || "书目保存失败。";
      });
    return;
  }
  const custom = state.books.filter((book) => !DEFAULT_REFERENCE_BOOKS.some((item) => item.id === book.id));
  custom.push({
    id: `book-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    course,
    url,
    note: "站长推荐",
  });
  saveCustomReferenceBooks(custom);
  renderBookShelf();
  els.bookTitleInput.value = "";
  els.bookCourseInput.value = "";
  els.bookLinkInput.value = "";
  if (els.materialAdminStatus) els.materialAdminStatus.textContent = `已把《${title}》添加到推荐书架。`;
}

function materialStatusLabel(status) {
  return {
    pending: "待审核",
    approved: "已公开",
    rejected: "已退回",
    hidden: "已隐藏",
  }[status] || "待审核";
}

function normalizeMaterialInput() {
  return {
    title: plainText(els.materialTitleInput?.value || ""),
    authorName: plainText(els.materialAuthorInput?.value || ""),
    track: els.materialTrackInput?.value || "undergraduate",
    course: plainText(els.materialCourseInput?.value || ""),
    tags: parseTags(els.materialTagsInput?.value || ""),
    summary: plainText(els.materialSummaryInput?.value || ""),
    content: String(els.materialContentInput?.value || "").trim(),
  };
}

function materialMatchesCurrentFilters(material, activeTrack, activeCourse, search) {
  if ((material.track || "undergraduate") !== activeTrack) return false;
  if (!materialCourseMatches(activeCourse, material.course)) return false;
  const haystack = `${material.title || ""} ${material.summary || ""} ${material.course || ""} ${material.authorName || ""} ${(material.tags || []).join(" ")}`.toLowerCase();
  return !search || haystack.includes(search);
}

function materialCourseMatches(activeCourse, course) {
  if (activeCourse === "all") return true;
  if (activeCourse === course) return true;
  if (activeCourse === "考研数学") return ["考研数学", "考研高数", "数学一", "数学二", "数学三"].includes(course);
  return false;
}

function materialCoursesForTrack(track) {
  return {
    undergraduate: ["自动控制原理", "现代控制工程", "高等数学", "线性代数", "概率论", "实变函数", "数据分析", "大学物理", "近代史纲"],
    postgraduate: ["考研数学", "考研高数", "考研英语", "考研政治", "经验分享", "数学一", "数学二", "数学三"],
    cet: ["四六级"],
    modeling: ["数学建模"],
    "senior-talk": ["经验分享"],
  }[track] || [];
}

function syncMaterialCourseChips(activeTrack) {
  const allowed = new Set(["all", ...materialCoursesForTrack(activeTrack)]);
  els.materialCourseChips.forEach((chip) => {
    chip.hidden = !allowed.has(chip.dataset.materialCourse);
    if (chip.hidden) chip.classList.remove("is-active");
  });
  const active = [...els.materialCourseChips].find((chip) => chip.classList.contains("is-active") && !chip.hidden);
  if (!active) {
    const all = [...els.materialCourseChips].find((chip) => chip.dataset.materialCourse === "all");
    if (all) all.classList.add("is-active");
  }
}

function canSeeMaterial(material) {
  if (!material || typeof material !== "object") return false;
  if (material.status === "hidden" || material.status === "rejected") return false;
  if (isAdmin()) return true;
  if (material.status === "approved") return true;
  return material.authorEmail === state.user?.email;
}

function renderMaterialTags(tags = []) {
  return tags.map((tag) => `<span class="material-tag">${escapeHtml(tag)}</span>`).join("");
}

function materialPreview(content) {
  return plainText(String(content || "").replace(/[#>*_`-]/g, " ")).slice(0, 160);
}

function renderCommunityMaterialCard(material) {
  const bookmarked = (state.progress.materialBookmarks || []).includes(material.id);
  const own = material.authorEmail === state.user?.email;
  const status = materialStatusLabel(material.status);
  return `
    <article class="community-material-card" data-community-material-id="${escapeAttribute(material.id)}">
      <div class="material-card-meta">
        <span class="post-meta">${escapeHtml(material.course || "未分栏")} · ${escapeHtml(status)}</span>
        <span class="post-meta">作者：${escapeHtml(material.authorName || material.authorEmail || "未署名")}</span>
      </div>
      <h3>${escapeHtml(material.title)}</h3>
      <p>${escapeHtml(material.summary || materialPreview(material.content))}</p>
      <div class="material-tag-row">${renderMaterialTags(material.tags || [])}</div>
      <details>
        <summary>预览 Markdown 内容</summary>
        <pre>${escapeHtml(material.content || "")}</pre>
      </details>
      <div class="card-actions">
        <button class="button ${bookmarked ? "primary" : "ghost"} small" type="button" data-material-bookmark="${escapeAttribute(material.id)}">
          ${bookmarked ? "已收藏" : "收藏资料"}
        </button>
        ${own && material.status !== "approved" ? `<button class="button ghost small" type="button" data-material-edit="${escapeAttribute(material.id)}">编辑投稿</button>` : ""}
      </div>
    </article>
  `;
}

function renderCommunityMaterials(activeTrack, activeCourse, search) {
  if (!els.communityMaterialList) return 0;
  const visible = state.materials
    .filter(canSeeMaterial)
    .filter((material) => materialMatchesCurrentFilters(material, activeTrack, activeCourse, search));
  els.communityMaterialCount.textContent = `${visible.length} 份`;
  els.communityMaterialList.innerHTML = visible.length
    ? visible.map(renderCommunityMaterialCard).join("")
    : `<div class="empty-state material-empty"><div><h2>这个板块还没有同学投稿</h2><p>可以把 Obsidian 笔记整理成 Markdown 后提交审核。</p></div></div>`;
  bindMaterialCardActions();
  return visible.length;
}

function renderMaterialReviewPanel() {
  if (!els.materialReviewPanel || !els.materialReviewList) return;
  els.materialReviewPanel.hidden = !isAdmin();
  if (!isAdmin()) return;
  const pending = state.materials.filter((material) => material.status === "pending");
  els.materialReviewCount.textContent = `${pending.length} 份`;
  els.materialReviewList.innerHTML = pending.length
    ? pending
        .map(
          (material) => `
          <article class="material-review-card">
            <span class="post-meta">${escapeHtml(material.track)} · ${escapeHtml(material.course)} · ${escapeHtml(material.authorEmail)}</span>
            <h3>${escapeHtml(material.title)}</h3>
            <p>${escapeHtml(material.summary)}</p>
            <div class="material-tag-row">${renderMaterialTags(material.tags || [])}</div>
            <div class="card-actions">
              <button class="button primary small" type="button" data-material-review="approved" data-material-id="${escapeAttribute(material.id)}">通过</button>
              <button class="button ghost small" type="button" data-material-review="rejected" data-material-id="${escapeAttribute(material.id)}">退回</button>
              <button class="button ghost small" type="button" data-material-review="hidden" data-material-id="${escapeAttribute(material.id)}">隐藏</button>
            </div>
          </article>
        `,
        )
        .join("")
    : `<div class="empty-state material-empty"><div><h2>暂无待审资料</h2><p>同学投稿后会出现在这里。</p></div></div>`;
  document.querySelectorAll("[data-material-review]").forEach((button) => {
    button.addEventListener("click", () => reviewMaterial(button.dataset.materialId, button.dataset.materialReview));
  });
}

function renderMaterialsLibrary() {
  if (!els.materialCards.length) return;

  const search = (els.materialSearch?.value || "").trim().toLowerCase();
  const activeTrackChip = [...els.materialTrackChips].find((chip) => chip.classList.contains("is-active"));
  const activeTrack = activeTrackChip?.dataset.materialTrackFilter || "undergraduate";
  syncMaterialCourseChips(activeTrack);
  const activeChip = [...els.materialCourseChips].find((chip) => chip.classList.contains("is-active") && !chip.hidden);
  const activeCourse = activeChip?.dataset.materialCourse || "all";
  let visibleCount = 0;

  els.materialColumns.forEach((column) => {
    const course = column.dataset.materialColumn;
    const trackMatches = (column.dataset.materialTrack || "undergraduate") === activeTrack;
    const courseMatches = materialCourseMatches(activeCourse, course);
    let columnVisibleCount = 0;

    column.querySelectorAll(".material-card[data-material-course]").forEach((card) => {
      const haystack = `${card.dataset.materialCourse || ""} ${card.textContent}`.toLowerCase();
      const matches = trackMatches && courseMatches && (!search || haystack.includes(search));
      card.hidden = !matches;
      if (matches) columnVisibleCount += 1;
    });

    const isPlaceholder = column.classList.contains("material-placeholder-column");
    column.hidden = isPlaceholder ? !trackMatches : columnVisibleCount === 0;
    const count = column.querySelector(".material-column-head span");
    if (count && !isPlaceholder) count.textContent = `${columnVisibleCount} 份资料`;
    visibleCount += columnVisibleCount;
  });

  visibleCount += renderCommunityMaterials(activeTrack, activeCourse, search);
  if (els.materialResultCount) els.materialResultCount.textContent = `${visibleCount} 份资料`;
  if (els.materialEmpty) els.materialEmpty.hidden = visibleCount > 0 || activeTrack === "postgraduate";
  renderMaterialReviewPanel();
  renderBookShelf();
}

function setMaterialSubmissionStatus(message, type = "neutral") {
  if (!els.materialSubmissionStatus) return;
  els.materialSubmissionStatus.textContent = message;
  els.materialSubmissionStatus.dataset.type = type;
}

function clearMaterialSubmissionForm() {
  if (!els.materialSubmissionForm) return;
  els.materialSubmissionId.value = "";
  els.materialSubmissionForm.reset();
  if (els.cancelMaterialEdit) els.cancelMaterialEdit.hidden = true;
}

async function submitMaterial(event) {
  event.preventDefault();
  if (!isLoggedIn()) {
    setMaterialSubmissionStatus("请先登录后再投稿。", "error");
    return;
  }
  const material = normalizeMaterialInput();
  if (material.title.length < 4 || material.summary.length < 8 || !material.course || !material.authorName || material.content.length < 20) {
    setMaterialSubmissionStatus("请完整填写标题、作者、课程、摘要和至少 20 字内容。", "error");
    return;
  }
  const editingId = els.materialSubmissionId?.value || "";
  if (USE_API) {
    try {
      const path = editingId ? `/api/materials/${encodeURIComponent(editingId)}` : "/api/materials";
      const result = await apiRequest(path, { method: editingId ? "PUT" : "POST", body: { material } });
      state.materials = [result.material, ...state.materials.filter((item) => item.id !== result.material.id)];
      refreshLearningCosmos({ recreate: false });
      clearMaterialSubmissionForm();
      setMaterialSubmissionStatus(editingId ? "修改已提交，等待站长审核。" : "投稿已提交，等待站长审核。", "success");
      renderMaterialsLibrary();
      renderProfile();
    } catch (error) {
      setMaterialSubmissionStatus(error.message || "投稿失败。", "error");
    }
    return;
  }
  const now = new Date().toISOString();
  const existing = state.materials.find((item) => item.id === editingId);
  const nextMaterial = {
    ...(existing || {}),
    ...material,
    id: editingId || `material-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    authorEmail: existing?.authorEmail || state.user.email,
    authorRole: existing?.authorRole || currentRole(),
    status: "pending",
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    reviewedAt: existing?.reviewedAt || null,
    reviewerEmail: existing?.reviewerEmail || null,
    rejectReason: "",
  };
  saveSubmittedMaterials([nextMaterial, ...state.materials.filter((item) => item.id !== nextMaterial.id)]);
  clearMaterialSubmissionForm();
  setMaterialSubmissionStatus(editingId ? "本地修改已提交，等待审核。" : "本地投稿已提交，等待审核。", "success");
  renderMaterialsLibrary();
  renderProfile();
}

async function reviewMaterial(id, status) {
  if (!isAdmin()) return;
  if (USE_API) {
    try {
      const result = await apiRequest(`/api/materials/${encodeURIComponent(id)}`, { method: "PATCH", body: { status } });
      state.materials = state.materials.map((item) => (item.id === id ? result.material : item));
      refreshLearningCosmos({ recreate: false });
    } catch (error) {
      setMaterialSubmissionStatus(error.message || "审核失败。", "error");
      return;
    }
  } else {
    const now = new Date().toISOString();
    saveSubmittedMaterials(
      state.materials.map((item) =>
        item.id === id ? { ...item, status, reviewedAt: now, reviewerEmail: state.user.email, updatedAt: now } : item,
      ),
    );
  }
  renderMaterialsLibrary();
  renderProfile();
}

function editMaterial(id) {
  const material = state.materials.find((item) => item.id === id);
  if (!material) return;
  window.location.href = `material-submit.html?id=${encodeURIComponent(material.id)}`;
}

function toggleMaterialBookmark(id) {
  if (!isLoggedIn()) return;
  const bookmarks = new Set(state.progress.materialBookmarks || []);
  if (bookmarks.has(id)) {
    bookmarks.delete(id);
  } else {
    bookmarks.add(id);
  }
  state.progress.materialBookmarks = [...bookmarks];
  saveProgress();
  renderMaterialsLibrary();
  renderProfile();
}

function bindMaterialCardActions() {
  document.querySelectorAll("[data-material-bookmark]").forEach((button) => {
    button.addEventListener("click", () => toggleMaterialBookmark(button.dataset.materialBookmark));
  });
  document.querySelectorAll("[data-material-edit]").forEach((button) => {
    button.addEventListener("click", () => editMaterial(button.dataset.materialEdit));
  });
}

function renderSelectionStatus() {
  if (!els.selectionStatus) return;
  const count = state.selectedQuestionIds.size;
  els.selectionStatus.textContent = count
    ? `已选择 ${count} 道，可导出`
    : "已选择 0 道";
  els.exportQuestions.disabled = !isLoggedIn() || count === 0;
  if (els.printQuestionBook) els.printQuestionBook.disabled = !isLoggedIn() || count === 0;
  if (els.exportWordBook) els.exportWordBook.disabled = !isLoggedIn() || count === 0;
  renderPracticeControlSummary();
}

function shuffleQuestions(list) {
  const next = [...list];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

async function loadBaseQuestions() {
  if (USE_API) {
    if (!sessionToken()) return [];
    const data = await apiRequest("/api/questions");
    return (data.questions || []).map((question, index) => normalizeQuestion(question, index, "json"));
  }

  const files = [
    "questions.json",
    "real-analysis-questions.json",
    "data-analysis-questions.json",
    "postgraduate-math-questions.json",
    "question-bank-verified.json",
    "control-questions.json",
  ];
  const loaded = await Promise.all(
    files.map(async (file) => {
      const response = await fetch(file, { cache: "no-store" });
      if (!response.ok || response.headers?.get?.("content-type")?.includes("text/html")) {
        if (file === "questions.json") throw new Error("默认题库加载失败");
        return [];
      }
      const data = await response.json();
      const source = Array.isArray(data) ? data : data.questions;
      return source.map((question, index) => normalizeQuestion(question, index, "json"));
    }),
  );
  const entries = loaded.flat();
  const legacy = entries.filter(row => row.images.some(image => image.src?.startsWith("https://cdn.mathpix.com/")));
  if (legacy.length) {
    const response = await fetch("materials/question-bank/legacy-figures.json");
    if (response.ok && response.headers.get("content-type")?.includes("json")) {
      const available = await response.json();
      for (const row of legacy) for (const image of row.images) {
        if (paperAsset.test(available[image.src])) image.asset = available[image.src];
      }
    }
  }
  return entries;
}

function practiceLocationKey() {
  return state.user?.email ? `mathStudyPracticeLocation:${String(state.user.email).trim().toLowerCase()}` : null;
}

function rememberPracticeLocation() {
  const key = practiceLocationKey();
  if (!key || state.route !== "practice") return;
  try {
    localStorage.setItem(key, JSON.stringify({
      course: els.course.value, chapter: els.chapter.value, difficulty: els.difficulty.value,
      keyword: els.search.value, currentId: state.currentId,
    }));
  } catch { /* Practice remains usable if browser storage is unavailable. */ }
}

function restorePracticeLocation() {
  const key = practiceLocationKey();
  if (!key) return;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (!saved || ![...els.course.options].some(item => item.value === saved.course)) return;
    els.course.value = saved.course;
    refreshChapterOptions();
    if ([...els.chapter.options].some(item => item.value === saved.chapter)) els.chapter.value = saved.chapter;
    if ([...els.difficulty.options].some(item => item.value === saved.difficulty)) els.difficulty.value = saved.difficulty;
    els.search.value = typeof saved.keyword === "string" ? saved.keyword.slice(0, 500) : "";
    if (questions.some(question => question.id === saved.currentId)) state.currentId = saved.currentId;
  } catch { /* A stale or invalid location falls back to the available question set. */ }
}

function refreshFilterOptions() {
  const accessible = getAccessibleQuestions();
  const previousCourse = els.course.value || "all";
  const previousDifficulty = els.difficulty.value || "all";

  els.course.innerHTML = "";
  els.course.append(option("全部课程", "all"));
  const courseOptions = [
    ...accessible.map((q) => q.course),
    ...accessible.map((q) => q.subject),
    ...routeDefinitions().map((route) => route.course),
  ];
  unique(courseOptions).forEach((course) => els.course.append(option(course)));
  if ([...els.course.options].some((item) => item.value === previousCourse)) {
    els.course.value = previousCourse;
  }

  els.difficulty.innerHTML = "";
  els.difficulty.append(option("全部难度", "all"));
  unique([...accessible.map((q) => q.difficulty), "基础", "中等", "进阶"]).forEach((difficulty) =>
    els.difficulty.append(option(difficulty)),
  );
  if ([...els.difficulty.options].some((item) => item.value === previousDifficulty)) {
    els.difficulty.value = previousDifficulty;
  }

  refreshChapterOptions();
  const owner = practiceLocationKey();
  if (owner !== practiceLocationOwner) {
    practiceLocationOwner = owner;
    els.course.value = "all";
    els.difficulty.value = "all";
    els.search.value = "";
    refreshChapterOptions();
    els.chapter.value = "all";
    state.currentId = accessible[0]?.id || null;
    restorePracticeLocation();
  }
}

function refreshChapterOptions() {
  const accessible = getAccessibleQuestions();
  const currentCourse = els.course.value || "all";
  const previous = els.chapter.value;
  const chapters = accessible
    .filter((q) => currentCourse === "all" || courseMatches(q, currentCourse))
    .map((q) => q.chapter);

  els.chapter.innerHTML = "";
  els.chapter.append(option("全部章节", "all"));
  unique(chapters).forEach((chapter) => els.chapter.append(option(chapter)));

  if ([...els.chapter.options].some((item) => item.value === previous)) {
    els.chapter.value = previous;
  }
}

function applyFilters({ announce = false } = {}) {
  const source = getAccessibleQuestions();
  const keyword = els.search.value.trim().toLowerCase();
  const terms = keyword.split(/\s+/).filter(Boolean);
  const course = els.course.value;
  const chapter = els.chapter.value;
  const difficulty = els.difficulty.value;
  const bookmarks = new Set(state.progress.bookmarks);
  const cosmosReviewIds = new Set(Array.isArray(state.cosmosReviewIds) ? state.cosmosReviewIds : []);
  const cosmosReviewActive = state.cosmosReviewActive === true;
  const cosmosPracticeQuestionIds = Array.isArray(state.cosmosPracticeFilter?.practiceQuestionIds)
    ? new Set(state.cosmosPracticeFilter.practiceQuestionIds)
    : null;
  const cosmosKeywords = Array.isArray(state.cosmosPracticeFilter?.keywords)
    ? state.cosmosPracticeFilter.keywords.map((value) => String(value || "").trim().toLowerCase()).filter(Boolean)
    : [];

  state.filtered = source.filter((q) => {
    const text = `${q.course} ${q.subject} ${q.chapter} ${q.difficulty} ${plainText(q.stem)} ${q.tags.join(" ")} ${(q.knowledgePoints || []).join(" ")}`.toLowerCase();
    return (
      (!keyword ? (cosmosPracticeQuestionIds || !cosmosKeywords.length || cosmosKeywords.some((value) => text.includes(value))) : terms.every(term => text.includes(term))) &&
      (course === "all" || courseMatches(q, course)) &&
      (chapter === "all" || q.chapter === chapter) &&
      (difficulty === "all" || q.difficulty === difficulty) &&
      (cosmosPracticeQuestionIds ? cosmosPracticeQuestionIds.has(q.id) : true) &&
      (!state.onlyBookmarks || (cosmosReviewActive ? cosmosReviewIds.has(q.id) : bookmarks.has(q.id)))
    );
  });

  if (!state.filtered.some((q) => q.id === state.currentId)) {
    state.currentId = state.filtered[0]?.id || null;
  }
  state.questionIndexFocusId = null;
  state.selectedIndex = null;
  state.selectedIndices.clear();
  render();
  renderPracticeControlSummary();
  const messages = window.ShuliExperience?.practiceAnnouncementPlan?.({ action: "filter", count: state.filtered.length, announce }) || [];
  messages.forEach(updateQuestionStatus);
}

function updateQuestionStatus(message) {
  if (els.questionStatus) els.questionStatus.textContent = message;
}

function announceQuestionStatus(event) {
  if (event.result === "correct") courierController?.celebrate?.();
  const message = window.ShuliExperience?.practiceStatusMessage?.(event) || "";
  if (message) updateQuestionStatus(message);
}

function render() {
  rememberPracticeLocation();
  renderStats();
  renderQuestionList();
  renderQuestion();
  renderSelectionStatus();
}

function renderStats() {
  const answered = Object.entries(state.progress.answered);
  const scored = answered.filter(([id, item]) => {
    const question = questions.find((candidate) => candidate.id === id);
    return question?.type !== "subjective" && typeof item.correct === "boolean";
  });
  const correct = scored.filter(([, item]) => item.correct).length;
  const rate = scored.length ? Math.round((correct / scored.length) * 100) : 0;
  const accessible = getAccessibleQuestions();

  els.statTotal.textContent = isLoggedIn() ? accessible.length : questions.length;
  els.statDone.textContent = answered.length;
  els.statRate.textContent = `${rate}%`;
  els.matchCount.textContent = `${state.filtered.length} 道`;
}

// The index is a text outline. Keep typesetting and source markup in the question pane.
function questionIndexLabel(question) {
  if (question.paperLabel) return question.paperLabel + "　" + (question.tags[0] || question.chapter);
  const firstLine = plainText(question.stem).split(/\n/, 1)[0]
    .replace(/^\s*\d+\s*[.．、]\s*/, "").trim();
  const heading = firstLine.split(/[$\\]|<[^>]+>/, 1)[0].trim();
  if (heading.length > 2) return heading.slice(0, 52);
  const outline = firstLine
    .replace(/\$\$[^$]*\$\$|\$[^$]*\$|\\\([^)]*\\\)|\\\[[^\]]*\\\]/g, "…")
    .split(/[$\\]|<[^>]+>/, 1)[0].replace(/\s*…\s*/g, "…").trim();
  return outline.length > 6 ? outline.slice(0, 52) : (question.tags.find(isIndexTopic) || question.chapter);
}

function isIndexTopic(tag) {
  return tag.length > 1 && !/[$\\<>]|^\d+\s|^第\d+题$/.test(tag);
}

function renderQuestionList() {
  els.questionList.innerHTML = "";

  if (!isLoggedIn()) {
    const locked = document.createElement("div");
    locked.className = "empty-state";
    locked.textContent = "请先登录后查看题目列表。";
    els.questionList.append(locked);
    return;
  }

  if (!state.filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "没有匹配的题目，换个条件试试。";
    els.questionList.append(empty);
    return;
  }

  // Keep a large bank navigable without constructing thousands of DOM rows.
  const pageSize = 40;
  const pageCount = Math.ceil(state.filtered.length / pageSize);
  if (state.questionIndexFocusId !== state.currentId) {
    state.questionIndexPage = Math.floor(Math.max(0, state.filtered.findIndex(question => question.id === state.currentId)) / pageSize);
    state.questionIndexFocusId = state.currentId;
  }
  state.questionIndexPage = Math.min(Math.max(0, state.questionIndexPage || 0), pageCount - 1);
  const startIndex = state.questionIndexPage * pageSize;
  const pageQuestions = state.filtered.slice(startIndex, startIndex + pageSize);
  const byChapter = new Map();
  pageQuestions.forEach((question) => {
    const key = els.course.value === "all" ? `${question.course} · ${question.chapter || "未分章"}` : question.chapter || "未分章";
    if (!byChapter.has(key)) byChapter.set(key, []);
    byChapter.get(key).push(question);
  });

  [...byChapter.entries()].forEach(([chapter, chapterQuestions]) => {
    const group = document.createElement("section");
    group.className = "question-chapter-group";
    group.innerHTML = `
      <div class="question-chapter-head">
        <strong>${escapeHtml(chapter)}</strong>
        <span>${chapterQuestions.length} 道</span>
      </div>
    `;
    chapterQuestions.forEach((question, index) => {
      const item = document.createElement("div");
      const answerState = state.progress.answered[question.id];
      const statusClass = answerState ? (answerState.reviewed || answerState.correct ? "done" : "wrong") : "";
      const selected = state.selectedQuestionIds.has(question.id);
      item.className = [
        "question-item",
        question.id === state.currentId ? "is-active" : "",
        selected ? "is-selected" : "",
      ].filter(Boolean).join(" ");
      item.setAttribute("data-selected", String(selected));
      const preview = questionIndexLabel(question);
      const topic = question.tags.find(tag => isIndexTopic(tag) && tag !== preview);
      item.innerHTML = `
        <label class="question-select" title="${selected ? "取消选择这道题" : "选择这道题用于导出"}">
          <input
            type="checkbox"
            data-select-question="${question.id}"
            aria-label="${selected ? "取消选择这道题" : "选择这道题"}"
            ${selected ? "checked" : ""}
          />
          <span class="question-select-box" aria-hidden="true"></span>
        </label>
        <button class="question-open" type="button" aria-current="${question.id === state.currentId}">
          <strong><span class="status-dot ${statusClass}"></span>${index + 1}. ${escapeHtml(preview || (question.type === "subjective" ? "主观题" : "客观题"))}</strong>
          <small>${escapeHtml(question.difficulty)} · ${question.type === "subjective" ? "主观题" : "客观题"}${topic ? ` · ${escapeHtml(topic)}` : ""}</small>
        </button>
        <span class="question-selected-label" aria-hidden="true">✓ 已选</span>
      `;
      item.querySelector(".question-open").addEventListener("click", () => {
        state.currentId = question.id;
        state.selectedIndex = null;
        state.selectedIndices.clear();
        render();
      });
      item.querySelector("[data-select-question]").addEventListener("change", (event) => {
        if (event.target.checked) {
          state.selectedQuestionIds.add(question.id);
        } else {
          state.selectedQuestionIds.delete(question.id);
        }
        renderQuestionList();
        renderSelectionStatus();
      });
      group.append(item);
    });
    els.questionList.append(group);
  });
  if (pageCount > 1) {
    const pagination = document.createElement("nav");
    pagination.className = "question-index-pages";
    pagination.setAttribute("aria-label", "题目索引分页");
    pagination.innerHTML = `<button class="button ghost small" type="button" data-index-step="-1" ${state.questionIndexPage ? "" : "disabled"}>上一页</button><span>${state.questionIndexPage + 1} / ${pageCount}</span><button class="button ghost small" type="button" data-index-step="1" ${state.questionIndexPage < pageCount - 1 ? "" : "disabled"}>下一页</button>`;
    pagination.querySelectorAll("[data-index-step]").forEach(button => button.addEventListener("click", () => {
      state.questionIndexPage += Number(button.dataset.indexStep);
      renderQuestionList();
      els.questionList.closest(".question-list-panel")?.scrollTo({ top: 0 });
    }));
    els.questionList.append(pagination);
  }
}

function renderQuestion() {
  activeFigures?.abort();
  activeFigures = new AbortController();
  document.querySelector("dialog.question-lightbox[open]")?.close();
  const question = questions.find((q) => q.id === state.currentId);

  if (!isLoggedIn()) {
    els.questionPanel.innerHTML = `
      <div class="empty-state locked-state">
        <div>
          <h2>题库已锁定</h2>
          <p>登录后即可进入完整题库，支持随机练习、收藏和选题导出。</p>
          <button class="button primary" type="button" data-open-auth>登录</button>
        </div>
      </div>
    `;
    bindDynamicAccessButtons();
    return;
  }

  if (!question) {
    els.questionPanel.innerHTML = `
      <div class="empty-state">
        <div>
          <h2>暂时没有题目</h2>
          <p>调整筛选条件，或导入新的题目文件。</p>
        </div>
      </div>
    `;
    return;
  }

  const saved = state.progress.answered[question.id];
  const selected = state.selectedIndex ?? saved?.selected ?? null;
  const isAnswered = Boolean(saved);
  const isBookmarked = state.progress.bookmarks.includes(question.id);
  const isSubjective = question.type === "subjective";
  const isMultiple = question.type === "multiple-choice";
  const isPracticeOnly = isPracticeOnlyQuestion(question);
  const selectedSet = new Set(isMultiple ? (state.selectedIndices.size ? [...state.selectedIndices] : saved?.selected || []) : []);
  const feedbackTone = saved?.reviewed ? "neutral" : saved?.correct ? "correct" : "wrong";
  const approvedSolutionCount = countApprovedSolutions(question.id);
  const ownPendingCount = state.discussions.filter(
    (item) => item.questionId === question.id && (item.isMine || item.authorEmail === state.user?.email) && item.status === "pending",
  ).length;
  const knowledgePoints = Array.isArray(question.knowledgePoints) ? question.knowledgePoints.filter(Boolean) : [];
  const visibleKnowledgePoints = knowledgePoints.slice(0, 3);
  const extraKnowledgePoints = knowledgePoints.slice(3);
  const questionImages = question.paperLabel ? "" : question.images.map(figureMarkup).join("");

  els.questionPanel.innerHTML = `
    <div class="question-topline">
      <div class="tags">
        <span class="tag">${escapeHtml(question.course)}</span>
        ${question.subject && question.subject !== question.course ? `<span class="tag subject-tag">${escapeHtml(question.subject)}</span>` : ""}
        <span class="tag">${escapeHtml(question.chapter)}</span>
        <span class="tag difficulty">${escapeHtml(question.difficulty)}</span>
        ${question.paperLabel ? `<span class="tag source-tag">${escapeHtml(question.source)}</span>` : ""}
        ${question.teacher ? `<span class="tag source-tag">${escapeHtml(question.teacher)}</span>` : ""}
        ${question.reviewStatus === "needs-review" && isAdmin() ? `<span class="tag review-tag">待复核</span>` : ""}
        ${approvedSolutionCount ? `<span class="tag">公开解法 ${approvedSolutionCount}</span>` : ""}
        ${ownPendingCount ? `<span class="tag">我的待审 ${ownPendingCount}</span>` : ""}
      </div>
      <button id="bookmarkBtn" class="button ghost small" type="button">${isBookmarked ? "取消收藏" : "收藏题目"}</button>
    </div>
    ${visibleKnowledgePoints.length ? `
      <div class="question-knowledge" aria-label="知识点">
        <span class="question-knowledge-label">知识点</span>
        ${visibleKnowledgePoints.map((point) => `<span class="knowledge-chip">${escapeHtml(point)}</span>`).join("")}
        ${extraKnowledgePoints.length ? `<details class="knowledge-more"><summary>+${extraKnowledgePoints.length}</summary><div>${extraKnowledgePoints.map((point) => `<span class="knowledge-chip">${escapeHtml(point)}</span>`).join("")}</div></details>` : ""}
      </div>
    ` : ""}
    <div class="question-stem">${question.paperLabel ? renderPaperPart(question.stem, question.images) : renderMathHtml(question.stem)}</div>
    ${questionImages ? `<div class="question-figures" aria-label="题目配图">${questionImages}</div>` : ""}
    ${
      isSubjective
        ? `<div class="subjective-note">${isPracticeOnly ? "先独立写出证明或计算过程；本题不附参考答案。" : "先独立写出证明或计算过程，再查看参考答案与解析。"}</div>`
        : `<div class="choices">
            ${question.choices
              .map((choice, index) => {
                const checked = isMultiple
                  ? selectedSet.has(index)
                    ? " is-selected"
                    : ""
                  : selected === index
                    ? " is-selected"
                    : "";
                const verdict = isAnswered && !isPracticeOnly
                  ? (isMultiple ? question.answer.includes(index) : index === question.answer)
                    ? " is-correct"
                    : (isMultiple ? selectedSet.has(index) : selected === index)
                      ? " is-wrong"
                      : ""
                  : "";
                return `
                  <button class="choice${checked}${verdict}" type="button" data-choice="${index}">
                    <span class="choice-letter">${choiceLetter(question, index)}</span>
                    <span>${renderMathHtml(choice)}</span>
                  </button>
                `;
              })
              .join("")}
          </div>`
    }
    <div class="question-actions">
      <button id="checkBtn" class="button primary" type="button">${isPracticeOnly ? "完成自测" : isSubjective ? "查看参考答案" : "提交答案"}</button>
      <button id="nextBtn" class="button ghost" type="button">${state.randomMode ? "随机下一题" : "下一题"}</button>
      <details class="question-more">
        <summary>更多操作</summary>
        <div class="question-more-menu">
          <button id="solutionToggleBtn" class="button ghost" type="button">提交解法</button>
          <button id="viewDiscussionBtn" class="button ghost" type="button">查看讨论 ${approvedSolutionCount ? `(${approvedSolutionCount})` : ""}</button>
          <button id="clearOneBtn" class="button ghost" type="button">重练本题</button>
        </div>
      </details>
    </div>
    <div id="feedback" class="feedback ${isAnswered ? "is-visible" : ""} ${feedbackTone}">
      ${isAnswered ? buildFeedback(question, saved) : ""}
    </div>
    <div id="solutionSubmitBox" class="solution-submit" hidden>
      <div>
        <h3>提交你的解法</h3>
        <p>在光标处插入绘图，图文一同送审。正文至少 20 字。</p>
      </div>
      <label>
        解法标题
        <input id="solutionTitleInput" type="text" maxlength="80" placeholder="例如：用夹逼定理的一种更短做法" />
      </label>
      <div class="solution-toolbar">
        <label for="solutionContentInput">解法内容</label>
        <button type="button" class="button ghost small" data-illustrate>插入绘图</button>
        <button type="button" class="button ghost small" data-preview aria-pressed="false">预览解法</button>
      </div>
      <div class="solution-blocks">
        <textarea id="solutionContentInput" rows="6" placeholder="写下思路与推导…"></textarea>
      </div>
      <div class="solution-preview" hidden></div>
      <div class="card-actions">
        <button id="submitSolutionBtn" class="button primary small" type="button">提交待审核</button>
        <button id="cancelSolutionBtn" class="button ghost small" type="button">收起</button>
      </div>
      <p id="solutionStatus" class="import-status">${ownPendingCount ? `你已有 ${ownPendingCount} 条解法待审核。` : ""}</p>
    </div>
  `;

  if (!isSubjective) {
    document.querySelectorAll("[data-choice]").forEach((button) => {
      button.addEventListener("click", () => {
        const choiceIndex = Number(button.dataset.choice);
        if (isMultiple) {
          if (state.selectedIndices.has(choiceIndex)) {
            state.selectedIndices.delete(choiceIndex);
          } else {
            state.selectedIndices.add(choiceIndex);
          }
          state.selectedIndex = null;
        } else {
          state.selectedIndex = choiceIndex;
          state.selectedIndices.clear();
        }
        if (state.progress.answered[question.id]) {
          delete state.progress.answered[question.id];
          saveProgress();
        }
        renderQuestion();
        renderQuestionList();
        renderStats();
      });
    });
  }

  document.querySelector("#checkBtn").addEventListener("click", () => checkAnswer(question));
  document.querySelector("#solutionToggleBtn").addEventListener("click", () => toggleSolutionSubmit());
  document.querySelector("#viewDiscussionBtn").addEventListener("click", () => jumpToDiscussion(question.id));
  globalThis.ShuliSolutions?.bind(document.querySelector("#solutionSubmitBox"), question.id, renderSolutionBody, escapeHtml, scheduleMathTypeset);
  document.querySelector("#submitSolutionBtn").addEventListener("click", () => submitSolution(question));
  document.querySelector("#cancelSolutionBtn").addEventListener("click", () => toggleSolutionSubmit(false));
  document.querySelector("#nextBtn").addEventListener("click", goNext);
  document.querySelector("#clearOneBtn").addEventListener("click", () => {
    delete state.progress.answered[question.id];
    state.selectedIndex = null;
    state.selectedIndices.clear();
    saveProgress();
    render();
  });
  document.querySelector("#bookmarkBtn").addEventListener("click", () => toggleBookmark(question.id));
  bindQuestionFigures(els.questionPanel, activeFigures.signal);
  scheduleMathTypeset(els.questionPanel);
}

function buildFeedback(question, saved) {
  if (isPracticeOnlyQuestion(question)) {
    const selected = Array.isArray(saved?.selected) ? saved.selected : Number.isInteger(saved?.selected) ? [saved.selected] : [];
    const choiceText = selected.length ? ` 已记录你的选择：${selected.map((item) => choiceLetter(question, item)).join("、")}。` : "";
    return `<strong>本题为纯练习题，已记录完成。</strong>${choiceText}`;
  }
  if (question.type === "subjective") {
    if (question.paperLabel) return "<strong>参考解答</strong>" + renderPaperPart(question.explanation, question.answerImages);
    const answer = question.answerText
      ? `<strong>参考答案：</strong><br />${renderMathHtml(question.answerText)}<br /><br />`
      : "";
    return `${answer}<strong>解析：</strong><br />${renderMathHtml(question.explanation)}`;
  }

  const answerIndexes = Array.isArray(question.answer) ? question.answer : [question.answer];
  const selectedIndexes = Array.isArray(saved.selected) ? saved.selected : [saved.selected];
  const correctLetter = answerIndexes.map((item) => choiceLetter(question, item)).join("、");
  const selectedLetter = selectedIndexes.map((item) => choiceLetter(question, item)).join("、");
  const title = saved.correct ? "回答正确" : `回答错误，你选择了 ${selectedLetter}`;
  return `<strong>${title}。</strong> 正确答案：${correctLetter}。<br />${renderMathHtml(question.explanation)}`;
}

function checkAnswer(question) {
  if (!isLoggedIn()) {
    openAuthModal("登录后才能提交答案。");
    return;
  }

  if (isPracticeOnlyQuestion(question)) {
    const isMultiple = question.type === "multiple-choice";
    const selected = isMultiple ? [...state.selectedIndices].sort((a, b) => a - b) : state.selectedIndex;
    if (question.type !== "subjective" && (isMultiple ? !selected.length : selected === null)) {
      const feedback = document.querySelector("#feedback");
      feedback.className = "feedback is-visible wrong";
      feedback.innerHTML = isMultiple ? "请至少选择一个答案。" : "请先选择一个答案。";
      return;
    }
    state.progress.answered[question.id] = { reviewed: true, correct: null, ...(question.type === "subjective" ? {} : { selected }) };
    saveProgress();
    render();
    announceQuestionStatus({ type: "answer", result: "reviewed" });
    return;
  }

  if (question.type === "subjective") {
    state.progress.answered[question.id] = {
      reviewed: true,
      correct: null,
    };
    saveProgress();
    render();
    announceQuestionStatus({ type: "answer", result: "reviewed" });
    return;
  }

  if (question.type === "multiple-choice") {
    if (!state.selectedIndices.size) {
      const feedback = document.querySelector("#feedback");
      feedback.className = "feedback is-visible wrong";
      feedback.innerHTML = "请至少选择一个答案。";
      announceQuestionStatus({ type: "answer", result: "missingMultiple" });
      return;
    }

    const selected = [...state.selectedIndices].sort((a, b) => a - b);
    const answer = [...question.answer].sort((a, b) => a - b);
    state.progress.answered[question.id] = {
      selected,
      correct: selected.length === answer.length && selected.every((item, index) => item === answer[index]),
    };
    saveProgress();
    render();
    announceQuestionStatus({ type: "answer", result: state.progress.answered[question.id].correct ? "correct" : "wrong" });
    return;
  }

  if (state.selectedIndex === null) {
    const feedback = document.querySelector("#feedback");
    feedback.className = "feedback is-visible wrong";
    feedback.innerHTML = "请先选择一个答案。";
    announceQuestionStatus({ type: "answer", result: "missingSingle" });
    return;
  }

  state.progress.answered[question.id] = {
    selected: state.selectedIndex,
    correct: state.selectedIndex === question.answer,
  };
  saveProgress();
  render();
  announceQuestionStatus({ type: "answer", result: state.progress.answered[question.id].correct ? "correct" : "wrong" });
}

function toggleSolutionSubmit(forceOpen) {
  const box = document.querySelector("#solutionSubmitBox");
  if (!box) return;
  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : box.hidden;
  box.hidden = !shouldOpen;
  if (shouldOpen) {
    document.querySelector("#solutionTitleInput")?.focus();
  } else {
    document.querySelector(".question-more > summary")?.focus({preventScroll:true});
  }
}

async function submitSolution(question) {
  if (!isLoggedIn()) {
    openAuthModal("登录后才能提交解法。");
    return;
  }

  const titleInput = document.querySelector("#solutionTitleInput");
  const contentInput = document.querySelector("#solutionContentInput");
  const status = document.querySelector("#solutionStatus");
  const title = titleInput.value.trim() || `${question.chapter}的一种解法`;
  const editor = globalThis.ShuliSolutions?.controller(document.querySelector("#solutionSubmitBox"));
  const submission = editor?.read() || { content: contentInput.value.trim() };
  const { content } = submission;

  if (content.length < 20) {
    status.textContent = "解法内容至少写 20 个字，方便站长判断是否适合公开。";
    status.dataset.type = "error";
    return;
  }

  const box = document.querySelector("#solutionSubmitBox");
  if (box.inert) return;
  if (USE_API) {
    box.inert = true;
    try {
      const result = await apiRequest("/api/discussions", {
        method: "POST",
        body: {
          questionId: question.id,
          title,
          ...submission,
        },
      });
      editor?.reset();
      titleInput.value = "";
      contentInput.value = "";
      status.dataset.type = "success";
      status.textContent =
        result.discussion.status === "approved" ? "站长解法已直接公开。" : "已提交，等待站长审核公开。";
      await refreshRemoteDiscussions();
      renderQuestionList();
      renderDiscussion();
    } catch (error) {
      status.dataset.type = "error";
      status.textContent = error.message || "提交失败，请稍后再试。";
    } finally {
      box.inert = false;
    }
    return;
  }

  const createdAt = new Date().toISOString();
  const entry = {
    id: `solution-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    questionId: question.id,
    title,
    ...submission,
    authorEmail: state.user.email,
    authorRole: currentRole(),
    status: isAdmin() ? "approved" : "pending",
    createdAt,
    reviewedAt: isAdmin() ? createdAt : null,
    reviewerEmail: isAdmin() ? state.user.email : null,
  };

  try { saveDiscussions([entry, ...state.discussions]); }
  catch {
    status.dataset.type = "error";
    status.textContent = "本机存储空间不足，草稿仍在，请减少插图后重试。";
    return;
  }
  editor?.reset();
  titleInput.value = "";
  contentInput.value = "";
  status.dataset.type = "success";
  status.textContent = isAdmin() ? "站长解法已直接公开。" : "已提交，等待站长审核公开。";
  renderQuestionList();
  renderDiscussion();
}

function jumpToDiscussion(questionId) {
  if (!isLoggedIn()) {
    routeTo("discussion");
    openAuthModal("登录后才能查看题目讨论。");
    return;
  }

  state.discussionFocusId = questionId;
  routeTo("discussion");
}

function goNext() {
  if (!state.filtered.length) return;

  if (state.randomMode) {
    const currentIndex = state.randomQueue.indexOf(state.currentId);
    if (currentIndex >= 0) {
      state.randomQueue.splice(currentIndex, 1);
    }
    if (!state.randomQueue.length) {
      if (state.training.active) {
        finishTimedTraining();
        return;
      }
      const candidates = state.filtered.filter((question) => question.id !== state.currentId);
      state.randomQueue = shuffleQuestions(candidates.map((question) => question.id));
    }
    const nextId = state.randomQueue.shift();
    if (nextId) {
      state.currentId = nextId;
      state.selectedIndex = null;
      state.selectedIndices.clear();
      render();
    }
    return;
  }

  const index = state.filtered.findIndex((q) => q.id === state.currentId);
  const next = state.filtered[(index + 1) % state.filtered.length];
  state.currentId = next.id;
  state.selectedIndex = null;
  state.selectedIndices.clear();
  render();
}

function buildRecommendedQueue(sourceQuestions) {
  const wrongIds = new Set(
    Object.entries(state.progress.answered || {})
      .filter(([, item]) => item && item.correct === false)
      .map(([id]) => id),
  );
  const bookmarks = new Set(state.progress.bookmarks || []);
  const weakChapters = new Set();
  const weakTags = new Set();

  questions.forEach((question) => {
    if (!wrongIds.has(question.id) && !bookmarks.has(question.id)) return;
    if (question.chapter) weakChapters.add(question.chapter);
    (question.tags || []).forEach((tag) => weakTags.add(tag));
  });

  const scored = sourceQuestions.map((question) => {
    let score = 0;
    if (wrongIds.has(question.id)) score += 8;
    if (bookmarks.has(question.id)) score += 4;
    if (weakChapters.has(question.chapter)) score += 3;
    (question.tags || []).forEach((tag) => {
      if (weakTags.has(tag)) score += 2;
    });
    if (!state.progress.answered[question.id]) score += 1;
    return { question, score };
  });

  const priority = shuffleQuestions(scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score));
  const rest = shuffleQuestions(scored.filter((item) => item.score <= 0));
  return [...priority, ...rest].map((item) => item.question.id);
}

function startRandomPractice() {
  if (!isLoggedIn()) {
    openAuthModal("登录后才能开始随机练习。");
    return;
  }
  if (!state.filtered.length) {
    alert("当前筛选条件下没有题目，先放宽筛选再试试。");
    return;
  }

  state.randomMode = true;
  const queue = buildRecommendedQueue(state.filtered);
  state.currentId = queue.shift();
  state.randomQueue = queue;
  state.selectedIndex = null;
  state.selectedIndices.clear();
  render();
}

function updateTrainingTimer() {
  if (!state.training.active || !state.training.endsAt) {
    if (els.trainingTimer) els.trainingTimer.textContent = "未开始";
    return;
  }
  const remaining = Math.max(0, state.training.endsAt - Date.now());
  const minutes = Math.floor(remaining / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000);
  if (els.trainingTimer) {
    els.trainingTimer.textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  if (remaining <= 0) finishTimedTraining(true);
}

function startTimedTraining() {
  if (!isLoggedIn()) {
    openAuthModal("登录后才能开始限时训练。");
    return;
  }
  if (els.course.value === "all") {
    if (els.trainingStatus) els.trainingStatus.textContent = "请先选择一个学科，再开始限时训练。";
    return;
  }
  const type = els.trainingType?.value || "all";
  const count = Math.max(1, Math.min(80, Number(els.trainingCount?.value || 10)));
  const minutes = Math.max(1, Math.min(180, Number(els.trainingMinutes?.value || 20)));
  const candidates = state.filtered.filter((question) => type === "all" || question.type === type);
  if (!candidates.length) {
    if (els.trainingStatus) els.trainingStatus.textContent = "当前条件下没有符合题型的题目。";
    return;
  }
  const ids = buildRecommendedQueue(candidates).slice(0, count);
  state.training.active = true;
  state.training.ids = ids;
  state.training.startedAt = Date.now();
  state.training.endsAt = Date.now() + minutes * 60000;
  state.training.baselineAnswered = { ...(state.progress.answered || {}) };
  window.clearInterval(state.training.timerId);
  state.training.timerId = window.setInterval(updateTrainingTimer, 1000);
  state.randomMode = true;
  state.currentId = ids[0];
  state.randomQueue = ids.slice(1);
  state.selectedIndex = null;
  state.selectedIndices.clear();
  if (els.trainingStatus) els.trainingStatus.textContent = `训练已开始：${ids.length} 道题，${minutes} 分钟。`;
  if (els.startTimedTraining) els.startTimedTraining.disabled = true;
  if (els.finishTimedTraining) els.finishTimedTraining.disabled = false;
  updateTrainingTimer();
  render();
  renderPracticeControlSummary();
}

function finishTimedTraining(auto = false) {
  if (!state.training.active) return;
  window.clearInterval(state.training.timerId);
  const ids = new Set(state.training.ids);
  const baseline = state.training.baselineAnswered || {};
  const answered = [...ids].filter((id) => {
    if (!state.progress.answered[id]) return false;
    return JSON.stringify(state.progress.answered[id]) !== JSON.stringify(baseline[id] || null);
  });
  const scored = answered
    .map((id) => state.progress.answered[id])
    .filter((item) => typeof item.correct === "boolean");
  const correct = scored.filter((item) => item.correct).length;
  const wrong = scored.filter((item) => item.correct === false).length;
  const rate = scored.length ? Math.round((correct / scored.length) * 100) : 0;
  state.training.active = false;
  state.training.ids = [];
  state.training.startedAt = null;
  state.training.endsAt = null;
  state.training.timerId = null;
  state.training.baselineAnswered = {};
  state.randomMode = false;
  state.randomQueue = [];
  if (els.trainingTimer) els.trainingTimer.textContent = auto ? "时间到" : "已结束";
  if (els.trainingStatus) {
    els.trainingStatus.textContent = `本轮完成 ${answered.length} 道，客观题正确率 ${rate}%，错题 ${wrong} 道。`;
  }
  if (els.startTimedTraining) els.startTimedTraining.disabled = false;
  if (els.finishTimedTraining) els.finishTimedTraining.disabled = true;
  render();
  renderPracticeControlSummary();
}

function selectAllVisibleQuestions() {
  if (!isLoggedIn()) {
    openAuthModal("登录后才能选择题目。");
    return;
  }
  state.filtered.forEach((question) => state.selectedQuestionIds.add(question.id));
  renderQuestionList();
  renderSelectionStatus();
  renderPracticeControlSummary();
}

function clearSelectedQuestions() {
  state.selectedQuestionIds.clear();
  renderQuestionList();
  renderSelectionStatus();
  renderPracticeControlSummary();
}

function toggleBookmark(id) {
  if (!isLoggedIn()) {
    openAuthModal("登录后才能收藏题目。");
    return;
  }

  const bookmarks = new Set(state.progress.bookmarks);
  if (bookmarks.has(id)) {
    bookmarks.delete(id);
  } else {
    bookmarks.add(id);
  }
  state.progress.bookmarks = [...bookmarks];
  saveProgress();
  render();
}

function canonicalHeader(value) {
  const key = String(value || "").trim().toLowerCase().replace(/\s+/g, "");
  const aliases = {
    编号: "id",
    id: "id",
    课程: "course",
    学科: "course",
    course: "course",
    章节: "chapter",
    chapter: "chapter",
    难度: "difficulty",
    difficulty: "difficulty",
    题干: "stem",
    stem: "stem",
    选项a: "choiceA",
    choicea: "choiceA",
    a: "choiceA",
    选项b: "choiceB",
    choiceb: "choiceB",
    b: "choiceB",
    选项c: "choiceC",
    choicec: "choiceC",
    c: "choiceC",
    选项d: "choiceD",
    choiced: "choiceD",
    d: "choiceD",
    答案: "answer",
    answer: "answer",
    解析: "explanation",
    explanation: "explanation",
    标签: "tags",
    tags: "tags",
  };
  return aliases[key] || "";
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const source = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }

  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((item) => item.some((cell) => String(cell).trim()));
}

function parseCsvQuestions(text) {
  const rows = parseCsvRows(text);
  if (rows.length < 2) throw new Error("CSV 至少需要表头和 1 行题目");

  const headers = rows[0].map(canonicalHeader);
  return rows.slice(1).map((row, index) => {
    const input = {};
    headers.forEach((header, columnIndex) => {
      if (header) input[header] = row[columnIndex] || "";
    });
    return normalizeQuestion(input, index, "csv");
  });
}

function parseJsonQuestions(text) {
  const data = JSON.parse(text);
  const source = Array.isArray(data) ? data : data.questions;
  if (!Array.isArray(source)) throw new Error("JSON 需要是数组，或包含 questions 数组");
  return source.map((question, index) => normalizeQuestion(question, index, "json"));
}

function mergeById(existing, incoming) {
  const map = new Map();
  [...existing, ...incoming].forEach((question) => map.set(question.id, question));
  return [...map.values()];
}

async function handleImportFile(file) {
  if (!file) return;
  if (!isAdmin()) {
    setImportStatus("只有站长账号可以上传题库资源。", "error");
    return;
  }

  try {
    const text = await file.text();
    const isJson = file.name.toLowerCase().endsWith(".json");
    const imported = isJson ? parseJsonQuestions(text) : parseCsvQuestions(text);

    if (USE_API) {
      const result = await apiRequest("/api/questions/import", {
        method: "POST",
        body: {
          mode: els.importMode.value,
          questions: imported,
        },
      });
      await reloadQuestionData();
      state.currentId = imported[0]?.id || state.currentId;
      applyFilters();
      setImportStatus(`服务器已导入 ${result.imported} 道题。课程和章节筛选已自动更新。`, "success");
      return;
    }

    const nextCustom =
      els.importMode.value === "replace" ? imported : mergeById(customQuestions, imported);

    saveCustomQuestions(nextCustom);
    rebuildQuestionSet();
    state.currentId = imported[0]?.id || state.currentId;
    applyFilters();
    setImportStatus(`已导入 ${imported.length} 道题。课程和章节筛选已自动更新。`, "success");
  } catch (error) {
    setImportStatus(error.message || "导入失败，请检查文件格式。", "error");
  } finally {
    els.importFile.value = "";
  }
}

function setImportStatus(message, type = "neutral") {
  els.importStatus.textContent = message;
  els.importStatus.dataset.type = type;
}

function renderImportSummary() {
  if (USE_API) {
    els.importCount.textContent = "服务器题库";
    els.clearImported.disabled = true;
    return;
  }
  els.importCount.textContent = `${customQuestions.length} 道本地导入`;
  els.clearImported.disabled = customQuestions.length === 0;
}

function escapeCsvCell(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadText(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function downloadCsvTemplate() {
  if (!isAdmin()) {
    setImportStatus("只有站长账号可以下载上传模板。", "error");
    return;
  }

  const header = [
    "id",
    "course",
    "chapter",
    "difficulty",
    "stem",
    "choiceA",
    "choiceB",
    "choiceC",
    "choiceD",
    "answer",
    "explanation",
    "tags",
  ];
  const sample = [
    "middle-001",
    "初中数学",
    "一元二次方程",
    "基础",
    "方程 x²-5x+6=0 的两个根是？",
    "1 和 6",
    "2 和 3",
    "-2 和 -3",
    "0 和 6",
    "B",
    "因式分解为 (x-2)(x-3)=0。",
    "方程|因式分解",
  ];
  const csv = `\uFEFF${header.join(",")}\n${sample.map(escapeCsvCell).join(",")}\n`;
  downloadText("题库导入模板.csv", csv, "text/csv;charset=utf-8");
}

function getExportSelectionOrAlert(actionLabel = "导出") {
  if (!isLoggedIn()) {
    openAuthModal(`登录后才能${actionLabel}。`);
    return [];
  }

  const questionsToExport = getSelectedQuestions();
  if (!questionsToExport.length) {
    alert("请先在右侧题目列表勾选要导出的题目，或点击“全选当前筛选”。");
    return [];
  }
  return questionsToExport;
}

function questionAnswerText(question) {
  if (isPracticeOnlyQuestion(question)) return "纯练习题（不附答案）";
  if (question.type === "subjective") return question.answerText || "见解析";
  if (Array.isArray(question.answer)) {
    return question.answer.map((item) => choiceLetter(question, item)).join("、");
  }
  return choiceLetter(question, question.answer);
}

function isLongAnswerQuestion(question) {
  return question.type === "subjective" || !question.choices?.length;
}

// Only embed the selected exercises. Keep the authenticated images out of localStorage.
async function collectBookImages(selected) {
  const sources = new Map();
  for (const question of selected) {
    for (const { asset } of [...question.images, ...question.answerImages]) {
      if (asset && !sources.has(asset)) sources.set(asset, await paperImageData(asset));
    }
  }
  return sources;
}

function bookFigure(image, sources) {
  const src = sources.get(image.asset) || image.src;
  if (!src) throw new Error("题图缺失，请重试。");
  return '<figure><img src="' + escapeAttribute(src) + '" alt="' + escapeAttribute(image.alt) + '">' +
    (image.alt && image.alt !== "题图" ? "<figcaption>" + renderMathHtml(image.alt) + "</figcaption>" : "") + "</figure>";
}

function renderExerciseQuestion(question, index, sources) {
  const longAnswer = isLongAnswerQuestion(question);
  const choices = longAnswer
    ? ""
    : `<ol class="book-choices">
        ${question.choices
          .map((choice, choiceIndex) => `<li><span>${choiceLetter(question, choiceIndex)}.</span> ${renderMathHtml(choice)}</li>`)
          .join("")}
      </ol>`;
  const blankLines = longAnswer ? 10 : 3;

  return `
    <article class="book-question ${longAnswer ? "is-long-answer" : "is-choice"}">
      <div class="book-question-head">
        <strong>${index + 1}</strong>
        <span>${escapeHtml(question.course)} · ${escapeHtml(question.chapter)} · ${escapeHtml(question.difficulty)}</span>
      </div>
      <div class="book-stem">${renderPaperPart(question.stem, question.images, image => bookFigure(image, sources))}</div>
      ${choices}
      <div class="answer-space" style="--blank-lines:${blankLines}">
        <span>作答区</span>
      </div>
    </article>
  `;
}

function renderAnswerKey(questionsToExport, sources) {
  return `
    <section class="answer-key">
      <h2>参考答案</h2>
      ${questionsToExport
        .map(
          (question, index) => `
            <article>
              <strong>${index + 1}. ${escapeHtml(question.course)} · ${escapeHtml(question.chapter)}</strong>
              <p>答案：${renderMathHtml(questionAnswerText(question))}</p>
              ${question.explanation ? "<div>解析</div>" + renderPaperPart(question.explanation, question.answerImages, image => bookFigure(image, sources)) : ""}
            </article>
          `,
        )
        .join("")}
    </section>
  `;
}

async function buildExerciseBookHtml(questionsToExport, options = {}) {
  const exportedAt = new Date();
  const recipient = state.user?.email || "unknown";
  const title = `数理千知习题册（${questionsToExport.length}题）`;
  const grouped = groupQuestionsForExBook(questionsToExport, recipient, exportedAt.toISOString());
  const sources = await collectBookImages(questionsToExport);
  const questionIndex = new Map(questionsToExport.map((question, index) => [question.id, index]));
  const body = grouped
    .map(
      (section) => `
        <section class="book-section">
          <h2>${escapeHtml(section.title)}</h2>
          ${section.chapters
            .map(
              (chapter) => `
                <h3>${escapeHtml(chapter.title)}</h3>
                ${chapter.questions
                  .map((question) => renderExerciseQuestion(questionsToExport[questionIndex.get(question.id)], questionIndex.get(question.id), sources))
                  .join("")}
              `,
            )
            .join("")}
        </section>
      `,
    )
    .join("");
  const toolbar = options.toolbar
    ? `<div class="screen-toolbar">
        <strong>数理千知习题册预览</strong>
        <button onclick="window.print()">打印 / 另存为 PDF</button>
        <button onclick="window.close()">关闭</button>
      </div>`
    : "";

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4; margin: 18mm 16mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: #f5f7fb;
      color: #17203d;
      font-family: "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      line-height: 1.65;
    }
    .screen-toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      gap: 12px;
      align-items: center;
      padding: 12px 18px;
      background: #17203d;
      color: #fff;
    }
    .screen-toolbar button {
      border: 0;
      border-radius: 6px;
      background: #fff;
      color: #17203d;
      cursor: pointer;
      font-weight: 700;
      padding: 8px 12px;
    }
    .paper {
      position: relative;
      width: 210mm;
      min-height: 297mm;
      margin: 18px auto;
      padding: 18mm 16mm;
      background: #fff;
      box-shadow: 0 18px 50px rgba(23, 32, 61, .12);
    }
    .watermark {
      position: fixed;
      inset: 0;
      z-index: 0;
      display: grid;
      place-items: center;
      color: rgba(70, 82, 190, .08);
      font-size: 42px;
      font-weight: 900;
      letter-spacing: .2em;
      pointer-events: none;
      transform: rotate(-28deg);
    }
    .book-cover, .book-section, .answer-key { position: relative; z-index: 1; }
    .book-cover {
      border-bottom: 2px solid #dfe6ff;
      margin-bottom: 20px;
      padding-bottom: 16px;
    }
    h1 { margin: 0 0 8px; font-size: 30px; }
    h2 {
      break-after: avoid;
      margin: 26px 0 12px;
      color: #3948c6;
      font-size: 22px;
    }
    h3 {
      break-after: avoid;
      margin: 18px 0 10px;
      color: #52608a;
      font-size: 16px;
    }
    .book-meta { color: #66708f; font-size: 13px; }
    .book-question {
      break-inside: avoid;
      margin: 0 0 18px;
      border: 1px solid #e4e8f6;
      border-radius: 8px;
      padding: 14px 16px 16px;
    }
    .book-question-head {
      display: flex;
      gap: 10px;
      align-items: center;
      margin-bottom: 8px;
      color: #62708f;
      font-size: 13px;
    }
    .book-question-head strong {
      display: inline-grid;
      place-items: center;
      width: 26px;
      height: 26px;
      border-radius: 999px;
      background: #eef3ff;
      color: #3948c6;
    }
    .book-stem { font-size: 15px; }
    .paper-part figure { break-inside: avoid; margin: 8pt auto; text-align: center; }
    .paper-part img { max-width: 100%; max-height: 100mm; }
    .book-choices {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px 18px;
      margin: 12px 0;
      padding: 0;
      list-style: none;
    }
    .book-choices li span { font-weight: 800; color: #3948c6; }
    .answer-space {
      min-height: calc(var(--blank-lines) * 24px);
      margin-top: 12px;
      border: 1px dashed #c7d0eb;
      border-radius: 8px;
      background-image: repeating-linear-gradient(to bottom, transparent 0 23px, rgba(91, 103, 181, .18) 24px);
      color: #8791aa;
      font-size: 12px;
      padding: 8px 10px;
    }
    .answer-key {
      break-before: page;
      border-top: 2px solid #dfe6ff;
      margin-top: 28px;
      padding-top: 10px;
    }
    .answer-key article {
      break-inside: avoid;
      border-bottom: 1px solid #ecf0fb;
      padding: 8px 0;
    }
    @media print {
      body { background: #fff; }
      .screen-toolbar { display: none; }
      .paper {
        width: auto;
        min-height: auto;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }
    }
  </style>
  <script>
    window.MathJax = {
      tex: { inlineMath: [["$", "$"], ["\\\\(", "\\\\)"]], displayMath: [["$$", "$$"], ["\\\\[", "\\\\]"]], processEscapes: true },
      options: { skipHtmlTags: ["script", "noscript", "style", "textarea", "pre", "code"] }
    };
  </script>
  <script async src="${escapeAttribute(location.origin)}/vendor/mathjax/tex-mml-chtml.js"></script>
</head>
<body>
  ${toolbar}
  <div class="watermark">数理千知 · ${escapeHtml(recipient)}</div>
  <main class="paper">
    <section class="book-cover">
      <h1>${escapeHtml(title)}</h1>
      <div class="book-meta">
        生成时间：${exportedAt.toLocaleString("zh-CN")} · 使用者：${escapeHtml(recipient)} · 仅供学习交流
      </div>
    </section>
    ${body}
    ${renderAnswerKey(questionsToExport, sources)}
  </main>
</body>
</html>`;
}

async function openPrintableQuestionBook() {
  const questionsToExport = getExportSelectionOrAlert("生成打印版习题册");
  if (!questionsToExport.length) return;

  const decision = currentExportDecision(questionsToExport.length, "word");
  if (!decision.allowed) {
    showExportBlocked(decision);
    return;
  }

  const preview = window.open("", "_blank");
  try {
    if (preview) preview.document.body.textContent = "正在整理题目和配图…";
    const html = await buildExerciseBookHtml(questionsToExport, { toolbar: true });
    if (!preview) return downloadText("数理千知习题册.html", html, "text/html;charset=utf-8");
    if (preview.closed) return;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    preview.location.replace(url);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    preview?.close();
    alert(error.message || "生成习题册失败，请重试。");
  }
}

async function exportWordQuestionBook() {
  const questionsToExport = getExportSelectionOrAlert("导出 Word 习题册");
  if (!questionsToExport.length) return;

  const decision = currentExportDecision(questionsToExport.length, "word");
  if (!decision.allowed) {
    showExportBlocked(decision);
    return;
  }

  let html;
  try { html = await buildExerciseBookHtml(questionsToExport); }
  catch (error) { return alert(error.message || "生成习题册失败，请重试。"); }
  downloadText(`数理千知习题册-${questionsToExport.length}题.doc`, `\uFEFF${html}`, "application/msword;charset=utf-8");
}

function watermarkFingerprint(questionId, recipient, exportedAt) {
  return btoa(unescape(encodeURIComponent(`${questionId}|${recipient}|${exportedAt}|数理千知`))).slice(0, 28);
}

function groupQuestionsForExBook(questionsToExport, recipient, exportedAt) {
  const courseMap = new Map();

  questionsToExport.forEach((question) => {
    if (!courseMap.has(question.course)) {
      courseMap.set(question.course, new Map());
    }
    const chapterMap = courseMap.get(question.course);
    if (!chapterMap.has(question.chapter)) {
      chapterMap.set(question.chapter, []);
    }
    chapterMap.get(question.chapter).push({
      id: question.id,
      type: question.type,
      difficulty: question.difficulty,
      stem: question.stem,
      choices: question.choices.map((choice, index) => ({
        key: choiceLetter(question, index),
        text: choice,
      })),
      answer: questionAnswerText(question),
      explanation: question.explanation,
      tags: question.tags,
      source: question.source,
      watermark: {
        text: "数理千知 · 仅供学习交流",
        recipient,
        fingerprint: watermarkFingerprint(question.id, recipient, exportedAt),
        required: true,
      },
    });
  });

  return [...courseMap.entries()].map(([courseTitle, chapterMap]) => ({
    title: courseTitle,
    chapters: [...chapterMap.entries()].map(([chapterTitle, chapterQuestions]) => ({
      title: chapterTitle,
      questionCount: chapterQuestions.length,
      questions: chapterQuestions,
    })),
  }));
}

function currentExportDecision(questionCount, format = "exbook") {
  const stats = currentLearningStats();
  const trustLevel = currentTrustLevel(stats);
  const payload = {
    role: currentRole(),
    trustLevel,
    questionCount,
    format,
  };
  const canExportQuestions = window.ShuliExperience?.canExportQuestions;
  if (typeof canExportQuestions === "function") {
    try {
      const decision = canExportQuestions(payload);
      if (decision && typeof decision === "object") {
        return {
          ...decision,
          allowed: decision.allowed === true,
          reason: decision.reason || "",
        };
      }
      return {
        allowed: decision === true,
        reason: "",
      };
    } catch {
      // Fall through to the conservative local decision.
    }
  }
  if (payload.role === "admin") {
    return { allowed: true, reason: "" };
  }
  return {
    allowed: false,
    reason: "该导出能力需要更高信任等级或管理员授权。",
  };
}

function showExportBlocked(decision) {
  const message = decision.reason || "该导出能力需要更高信任等级或管理员授权。";
  if (els.selectionStatus) {
    els.selectionStatus.textContent = message;
    els.selectionStatus.dataset.type = "error";
  } else {
    alert(message);
  }
}

async function downloadExBook(book, selected) {
  const images = await collectBookImages(selected);
  const byId = new Map(selected.map(q => [q.id, q]));
  for (const section of book.sections) for (const chapter of section.chapters) {
    for (const item of chapter.questions) {
      const q = byId.get(item.id);
      for (const key of ["images", "answerImages"]) {
        if (q?.[key]?.length) item[key] = q[key].map(({src, asset, alt, line}) => ({
          src: images.get(asset) || src, alt, line,
        }));
      }
    }
  }
  downloadText(`数理千知题库-${selected.length}题.exbook.json`, JSON.stringify(book, null, 2), "application/json;charset=utf-8");
}

async function exportExBook() {
  if (!isLoggedIn()) {
    openAuthModal("登录后才能导出 ExBook。");
    return;
  }

  const questionsToExport = getSelectedQuestions();
  if (!questionsToExport.length) {
    alert("请先在右侧题目列表勾选要导出的题目，或点击“全选当前筛选”。");
    return;
  }

  const decision = currentExportDecision(questionsToExport.length, "exbook");
  if (!decision.allowed) {
    showExportBlocked(decision);
    return;
  }

  if (USE_API) {
    try {
      const result = await apiRequest("/api/export/exbook", {
        method: "POST",
        body: {
          questionIds: questionsToExport.map((question) => question.id),
          origin: location.origin + location.pathname,
        },
      });
      await downloadExBook(result.exbook, questionsToExport);
    } catch (error) {
      alert(error.message || "导出失败，请稍后再试。");
    }
    return;
  }

  const exportedAt = new Date().toISOString();
  const recipient = state.user?.email || "unknown";
  const book = {
      format: "ExBook",
      version: 1,
      book: {
        title: "数理千知题库",
        subtitle: "数学学习资料与刷题集",
        brand: "数理千知",
        source: location.origin + location.pathname,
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
        totalQuestions: questionsToExport.length,
        selectedQuestionIds: questionsToExport.map((question) => question.id),
        customQuestions: questionsToExport.filter((question) =>
          customQuestions.some((customQuestion) => customQuestion.id === question.id),
        ).length,
        courses: unique(questionsToExport.map((question) => question.course)),
      },
      sections: groupQuestionsForExBook(questionsToExport, recipient, exportedAt),
  };
  try { await downloadExBook(book, questionsToExport); }
  catch (error) { alert(error.message || "生成习题册失败，请重试。"); }
}

function clearImportedQuestions() {
  if (!isAdmin()) {
    setImportStatus("只有站长账号可以清空导入题库。", "error");
    return;
  }
  if (USE_API) {
    setImportStatus("服务器模式下请用“替换现有”上传新的题库文件来覆盖导入题库。", "neutral");
    return;
  }

  saveCustomQuestions([]);
  rebuildQuestionSet();
  applyFilters();
  setImportStatus("已清空本地导入题目，当前显示默认题库。", "success");
}

function communitySlug(value) {
  const normalized = String(value || "").trim().toLowerCase();
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function setCommunityTopicStatus(message, type = "neutral") {
  if (!els.communityTopicStatus) return;
  els.communityTopicStatus.textContent = message;
  els.communityTopicStatus.classList.toggle("is-error", type === "error");
  els.communityTopicStatus.classList.toggle("is-success", type === "success");
}

function approvedTopicComments(topic) {
  return (Array.isArray(topic?.comments) ? topic.comments : []).filter((comment) => !comment.status || comment.status === "approved");
}

function renderTopicComments(topic) {
  const comments = approvedTopicComments(topic);
  const roots = comments.filter((comment) => !comment.parentId);
  const item = (comment) => {
    const replies = comments.filter((reply) => reply.parentId === comment.id);
    return `<div class="topic-comment" data-topic-comment="${escapeAttribute(comment.id)}">
      <p>${escapeHtml(comment.content)}</p>
      <footer>${escapeHtml(comment.nickname || "数理同学")} · ${formatDateTime(comment.createdAt)} <button type="button" data-topic-reply="${escapeAttribute(comment.id)}">回复</button></footer>
      ${replies.length ? `<div class="topic-comment-replies">${replies.map(item).join("")}</div>` : ""}
    </div>`;
  };
  return roots.map(item).join("");
}

function renderCommunityRanking() {
  if (!els.communityRankingList || !sortCommunityTopics || !summarizeTopicVotes) return;
  rememberCommunityRows(els.communityRankingList, "topics");
  const query = String(els.communityTopicSearch?.value || "").trim().toLowerCase();
  const category = els.communityTopicCategory?.value || "all";
  const mode = els.communityTopicSort?.value || "hot";
  const visible = sortCommunityTopics(state.communityTopics.filter((topic) => {
    if (topic.status && topic.status !== "approved" && topic.authorEmail !== state.user?.email) return false;
    if (category !== "all" && topic.category !== category) return false;
    const haystack = `${topic.title} ${topic.content} ${(topic.tags || []).join(" ")}`.toLowerCase();
    return !query || haystack.includes(query);
  }), mode);
  els.communityRankingSummary.textContent = `${visible.length} 个话题 · ${visible.reduce((sum, topic) => sum + approvedTopicComments(topic).length, 0)} 条评论`;
  els.communityRankingList.innerHTML = visible.length ? visible.map((topic) => {
    const votes = topic.votes?.total == null ? summarizeTopicVotes(topic.votes) : topic.votes;
    const myVote = topic.myVote || (Array.isArray(topic.votes) ? topic.votes.findLast?.((vote) => vote.voterId === state.user?.id || vote.authorEmail === state.user?.email)?.direction : null);
    const comments = approvedTopicComments(topic);
    const rowUi = communityRowState("topics", topic.id);
    return `<article class="community-topic-card" data-topic-id="${escapeAttribute(topic.id)}" data-feed-row="${escapeAttribute(topic.id)}" data-row-owner="${escapeAttribute(state.user?.email || "")}">
      <div class="topic-score-row">
        <button type="button" data-topic-vote="ham" aria-pressed="${myVote === "ham"}">夯 <b>${votes.ham || 0}</b></button>
        <div class="topic-score" data-direction="${escapeAttribute(votes.direction || "持平")}"><strong>${votes.score > 0 ? "+" : ""}${votes.score || 0}</strong><span>${escapeHtml(votes.direction || "持平")}</span></div>
        <button type="button" data-topic-vote="pull" aria-pressed="${myVote === "pull"}">拉 <b>${votes.pull || 0}</b></button>
      </div>
      <details class="topic-entry" ${rowUi.open ? "open" : ""}>
        <summary>
          <h3>${escapeHtml(topic.title)}</h3>
          <span class="topic-preview">${escapeHtml(topic.content)}</span>
          <span class="topic-row-meta"><span class="topic-category">${escapeHtml(topic.category)}</span><time>${formatDateTime(topic.createdAt)}</time><span>${comments.length} 条评论 · 展开讨论</span></span>
        </summary>
        <p class="topic-content">${escapeHtml(topic.content)}</p>
        ${(topic.tags || []).length ? `<div class="topic-tags">${topic.tags.map((tag) => `<span>#${escapeHtml(tag)}</span>`).join("")}</div>` : ""}
        <section class="topic-discussion" aria-label="话题评论">
        <h4>${comments.length} 条评论</h4>
        <div class="topic-comments">${renderTopicComments(topic)}</div>
        <form data-topic-comment-form>
          <input name="content" data-feed-draft maxlength="800" aria-label="话题评论内容" placeholder="${rowUi.parentId ? "回复这条评论" : "写下你的观点或补充条件"}" value="${escapeAttribute(rowUi.content || "")}" required />
          <input name="parentId" type="hidden" value="${escapeAttribute(rowUi.parentId || "")}" />
          <button class="button small" type="submit">评论</button>
        </form>
        </section>
      </details>
    </article>`;
  }).join("") : `<div class="empty-state obs-empty"><div><h2>没有匹配话题</h2><p>调整筛选，或使用「发起话题」展开发布表单。</p></div></div>`;
}

function restoreCommunityTopicFocus(topicId, selector) {
  requestAnimationFrame(() => {
    const card = [...els.communityRankingList.querySelectorAll("[data-topic-id]")]
      .find((item) => item.dataset.topicId === topicId);
    card?.querySelector(selector)?.focus?.({ preventScroll: true });
  });
}

async function submitCommunityTopic(event) {
  event.preventDefault();
  if (!isLoggedIn()) return openAuthModal("登录后才能发布话题。");
  try {
    const validated = validateCommunityTopic({
      title: els.communityTopicTitle.value,
      category: els.communityTopicFormCategory.value,
      content: els.communityTopicContent.value,
      tags: els.communityTopicTags.value,
    });
    if (validated.moderation.decision === "blocked") throw new Error(validated.moderation.message);
    let topic;
    if (USE_API) {
      ({ topic } = await apiRequest("/api/community/topics", { method: "POST", body: { topic: validated } }));
      state.communityTopics = [topic, ...state.communityTopics];
    } else {
      topic = { id: `topic-${Date.now()}-${communitySlug(validated.title)}`, ...validated, nickname: stableCommunityNickname(state.user.email), authorEmail: state.user.email, status: validated.moderation.decision, createdAt: new Date().toISOString(), votes: [], comments: [] };
      saveCommunityTopics([topic, ...state.communityTopics]);
    }
    event.currentTarget.reset();
    renderCommunityRanking();
    setCommunityTopicStatus(validated.moderation.decision === "pending" ? "话题已进入人工核验。" : "话题已发布。", "success");
  } catch (error) { setCommunityTopicStatus(error.message || "话题发布失败。", "error"); }
}

async function voteCommunityTopic(topicId, direction) {
  if (!isLoggedIn()) return openAuthModal("登录后才能评分。");
  const validated = validateCommunityTopicVote({ direction });
  if (USE_API) {
    const { topic } = await apiRequest(`/api/community/topics/${encodeURIComponent(topicId)}/votes`, { method: "POST", body: validated });
    state.communityTopics = state.communityTopics.map((item) => item.id === topicId ? topic : item);
  } else {
    state.communityTopics = state.communityTopics.map((topic) => topic.id !== topicId ? topic : {
      ...topic,
      votes: [...(Array.isArray(topic.votes) ? topic.votes.filter((vote) => vote.voterId !== state.user.id && vote.authorEmail !== state.user.email) : []), { voterId: state.user.id || state.user.email, authorEmail: state.user.email, direction: validated.direction, status: "approved", createdAt: new Date().toISOString() }],
    });
    saveCommunityTopics();
  }
  renderCommunityRanking();
  restoreCommunityTopicFocus(topicId, `[data-topic-vote="${validated.direction}"]`);
}

async function commentCommunityTopic(topicId, input, form) {
  if (!isLoggedIn()) return openAuthModal("登录后才能评论。");
  const validated = validateCommunityTopicComment(input);
  if (validated.moderation.decision === "blocked") throw new Error(validated.moderation.message);
  if (USE_API) {
    const { topic } = await apiRequest(`/api/community/topics/${encodeURIComponent(topicId)}/comments`, { method: "POST", body: validated });
    state.communityTopics = state.communityTopics.map((item) => item.id === topicId ? topic : item);
  } else {
    const comment = { id: `topic-comment-${Date.now()}`, ...validated, nickname: stableCommunityNickname(state.user.email), authorEmail: state.user.email, status: validated.moderation.decision, createdAt: new Date().toISOString() };
    state.communityTopics = state.communityTopics.map((topic) => topic.id === topicId ? { ...topic, comments: [...(topic.comments || []), comment] } : topic);
    saveCommunityTopics();
  }
  if (form) { form.elements.content.value = ""; form.elements.parentId.value = ""; }
  renderCommunityRanking();
  restoreCommunityTopicFocus(topicId, `[data-topic-comment-form] input[name="content"]`);
}

function setCommunitySection(section) {
  const ranking = section === "ranking";
  const allowed = isLoggedIn();
  if (els.communityDiscussionPanel) els.communityDiscussionPanel.hidden = ranking || !allowed;
  if (els.communityRankingPanel) els.communityRankingPanel.hidden = !ranking || !allowed;
  document.querySelectorAll("[data-community-section]").forEach((link) => {
    const active = link.dataset.communitySection === section;
    link.classList.toggle("is-active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (ranking && allowed) {
    renderCommunityRanking();
  }
}

function refreshDiscussionFilters() {
  if (!els.discussionCourseFilter) return;
  const currentCourse = els.discussionCourseFilter.value || "all";
  const courses = unique(questions.map((question) => question.course));
  els.discussionCourseFilter.innerHTML = [
    `<option value="all">全部课程</option>`,
    ...courses.map((course) => `<option value="${course}">${course}</option>`),
  ].join("");
  els.discussionCourseFilter.value = courses.includes(currentCourse) ? currentCourse : "all";
}

function getVisibleDiscussions() {
  const admin = isAdmin();
  let status = els.discussionStatusFilter?.value || "approved";
  if (!admin && !["approved", "mine"].includes(status)) status = "approved";
  const course = els.discussionCourseFilter?.value || "all";
  const search = (els.discussionSearch?.value || "").trim().toLowerCase();

  return state.discussions
    .filter((item) => {
      if (state.discussionFocusId && item.questionId !== state.discussionFocusId) return false;
      if (status === "approved" && item.status !== "approved") return false;
      if (status === "mine" && !item.isMine && item.authorEmail !== state.user?.email) return false;
      if (status === "pending" && item.status !== "pending") return false;
      const question = getQuestionById(item.questionId);
      if (course !== "all" && question?.course !== course) return false;
      if (!search) return true;
      const haystack = [
        item.title,
        item.content,
        item.figures?.map(figure => figure.caption).join(" "),
        item.nickname,
        item.status,
        question?.course,
        question?.chapter,
        plainText(question?.stem),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(search);
    })
    .filter((item) => admin || item.status === "approved" || item.isMine || item.authorEmail === state.user?.email)
    .sort((a, b) => {
      const weight = { pending: 0, approved: 1, rejected: 2 };
      if (admin && weight[a.status] !== weight[b.status]) return weight[a.status] - weight[b.status];
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
}

function renderDiscussionCard(item) {
  const question = getQuestionById(item.questionId);
  const statusClass = `status-${item.status}`;
  const nickname = item.nickname || stableCommunityNickname?.(item.authorEmail) || "数理同学";
  const rowUi = communityRowState("discussions", item.id);
  const replies = (Array.isArray(item.replies) ? item.replies : []).filter(
    (reply) => reply.status === "approved" || reply.authorEmail === state.user?.email || isAdmin(),
  );
  const adminControls = isAdmin()
    ? `<div class="discussion-review-actions">
        ${
          item.status !== "approved"
            ? `<button class="button primary small" type="button" data-solution-action="approve" data-solution-id="${item.id}">公开</button>`
            : ""
        }
        ${
          item.status !== "rejected"
            ? `<button class="button ghost small" type="button" data-solution-action="reject" data-solution-id="${item.id}">退回</button>`
            : ""
        }
        <button class="button ghost small" type="button" data-solution-action="delete" data-solution-id="${item.id}">删除</button>
      </div>`
    : "";

  return `
    <article class="discussion-card ${statusClass}" data-feed-row="${escapeAttribute(item.id)}" data-row-owner="${escapeAttribute(state.user?.email || "")}">
      <details class="discussion-entry" ${rowUi.open ? "open" : ""}>
        <summary class="discussion-row">
          <span><h2>${escapeHtml(item.title)}</h2><span class="post-meta">${escapeHtml(question?.course || "题目讨论")} · ${escapeHtml(nickname)} · ${formatDateTime(item.createdAt)}</span><span class="topic-preview">${escapeHtml(plainText(item.content).slice(0, 100))}</span></span>
          <span class="bounty-row-status"><span class="discussion-status">${discussionStatusLabel(item.status)}</span><span>${item.figures?.length ? item.figures.length + " 幅图 · " : ""}${replies.length} 条回复 · 展开</span></span>
        </summary>
      <div class="discussion-detail">
      <div class="discussion-question">
        <strong>对应题目</strong>
        <p>${escapeHtml(plainText(question?.stem || "题目已不存在").slice(0, 180))}</p>
      </div>
      <div class="discussion-solution">${globalThis.ShuliSolutions?.render(item, renderSolutionBody, escapeHtml) ?? renderSolutionBody(item.content)}</div>
      <div class="card-actions">
        <button class="button ghost small" type="button" data-discussion-open-question="${escapeAttribute(item.questionId)}">去刷这道题</button>
        <span class="review-meta">${replies.length} 条回复</span>
      </div>
      <section class="discussion-replies" aria-label="讨论回复">
        ${replies.map((reply) => `
          <article class="discussion-reply">
            <div class="discussion-author">
              <span class="discussion-avatar" aria-hidden="true">${escapeHtml((reply.nickname || "同学").slice(-2))}</span>
              <span class="review-meta">${escapeHtml(reply.nickname || "数理同学")} · ${formatDateTime(reply.createdAt)}${reply.status === "pending" ? " · 待核验" : ""}</span>
            </div>
            <p>${escapeHtml(reply.content)}</p>
          </article>
        `).join("")}
        <form class="discussion-reply-form" data-discussion-reply-form data-discussion-id="${escapeAttribute(item.id)}">
          <textarea data-feed-draft rows="2" maxlength="800" placeholder="补充推导、指出条件或提出具体问题……" aria-label="回复内容" required>${escapeHtml(rowUi.content || "")}</textarea>
          <button class="button primary small" type="submit">回复</button>
        </form>
        <p class="community-review-status" data-discussion-reply-status></p>
      </section>
      ${adminControls}
      </div>
      </details>
    </article>
  `;
}

async function submitDiscussionReply(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const id = form.dataset.discussionId;
  const textarea = form.querySelector("textarea");
  const status = form.parentElement.querySelector("[data-discussion-reply-status]");
  const content = textarea.value.trim();
  const setStatus = (message, error = false) => {
    status.textContent = message;
    status.classList.toggle("is-error", error);
    status.classList.toggle("is-success", !error && Boolean(message));
  };
  try {
    if (content.length < 6) throw new Error("回复至少需要 6 个字，尽量写清具体条件。");
    const moderation = moderateCommunityText(content);
    if (moderation.decision === "blocked") throw new Error(moderation.message);
    if (USE_API) {
      await apiRequest(`/api/discussions/${encodeURIComponent(id)}/replies`, {
        method: "POST",
        body: { content },
      });
      await refreshRemoteDiscussions();
    } else {
      const reply = {
        id: `reply-${Date.now()}`,
        content,
        authorEmail: state.user.email,
        nickname: stableCommunityNickname(state.user.email),
        status: moderation.decision,
        createdAt: new Date().toISOString(),
      };
      saveDiscussions(state.discussions.map((discussion) =>
        discussion.id === id ? { ...discussion, replies: [...(discussion.replies || []), reply] } : discussion,
      ));
    }
    textarea.value = "";
    renderDiscussion();
  } catch (error) {
    setStatus(error.message || "回复失败。", true);
  }
}

function renderDiscussion() {
  if (!els.discussionList) return;
  rememberCommunityRows(els.discussionList, "discussions");
  const loggedIn = isLoggedIn();
  const admin = isAdmin();

  els.discussionGate.hidden = loggedIn;
  els.discussionLayout.hidden = !loggedIn;
  if (!loggedIn) {
    els.discussionList.innerHTML = "";
    return;
  }

  refreshDiscussionFilters();
  [...els.discussionStatusFilter.options].forEach((option) => {
    option.hidden = !admin && !["approved", "mine"].includes(option.value);
  });
  if (!admin && !["approved", "mine"].includes(els.discussionStatusFilter.value)) {
    els.discussionStatusFilter.value = "approved";
  }

  const visible = getVisibleDiscussions();
  const approved = state.discussions.filter((item) => item.status === "approved").length;
  const pending = countPendingSolutions();
  els.discussionSummary.textContent = admin ? `${approved} 条公开 · ${pending} 条待审` : `${approved} 条公开解法`;

  if (state.discussionFocusId) {
    const question = getQuestionById(state.discussionFocusId);
    els.discussionFocus.hidden = false;
    els.discussionFocus.innerHTML = `
      <strong>正在查看指定题目</strong>
      <span>${escapeHtml(shortQuestionLabel(question))}</span>
    `;
  } else {
    els.discussionFocus.hidden = true;
    els.discussionFocus.innerHTML = "";
  }

  els.discussionList.innerHTML = visible.length
    ? visible.map(renderDiscussionCard).join("")
    : `<div class="empty-state discussion-empty">
        <div>
          <h2>暂时没有匹配的解法</h2>
          <p>可以回到题库，打开一道题后提交你的解法。审核通过后会显示在这里。</p>
        </div>
      </div>`;

  document.querySelectorAll("[data-solution-action]").forEach((button) => {
    button.addEventListener("click", () => reviewSolution(button.dataset.solutionId, button.dataset.solutionAction));
  });
  document.querySelectorAll("[data-discussion-open-question]").forEach((button) => {
    button.addEventListener("click", () => openQuestionFromDiscussion(button.dataset.discussionOpenQuestion));
  });
  document.querySelectorAll("[data-discussion-reply-form]").forEach((form) => {
    form.addEventListener("submit", submitDiscussionReply);
  });
  globalThis.ShuliSolutions?.loadFigures(els.discussionList, apiRequest);
  scheduleMathTypeset(els.discussionList);
}

async function reviewSolution(id, action) {
  if (!isAdmin()) return;
  if (USE_API) {
    try {
      if (action === "delete") {
        await apiRequest(`/api/discussions/${encodeURIComponent(id)}`, { method: "DELETE" });
      } else {
        await apiRequest(`/api/discussions/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: { status: action === "approve" ? "approved" : "rejected" },
        });
      }
      await refreshRemoteDiscussions();
      renderDiscussion();
      renderQuestion();
    } catch (error) {
      alert(error.message || "审核操作失败。");
    }
    return;
  }

  if (action === "delete") {
    saveDiscussions(state.discussions.filter((item) => item.id !== id));
    renderDiscussion();
    renderQuestion();
    return;
  }

  const nextStatus = action === "approve" ? "approved" : "rejected";
  saveDiscussions(
    state.discussions.map((item) =>
      item.id === id
        ? {
            ...item,
            status: nextStatus,
            reviewedAt: new Date().toISOString(),
            reviewerEmail: state.user.email,
          }
        : item,
    ),
  );
  renderDiscussion();
  renderQuestion();
}

function openQuestionFromDiscussion(questionId) {
  const question = getQuestionById(questionId);
  if (!question) return;
  els.course.value = question.course;
  refreshChapterOptions();
  els.chapter.value = question.chapter;
  els.difficulty.value = "all";
  els.search.value = "";
  state.currentId = question.id;
  state.selectedIndex = null;
  state.selectedIndices.clear();
  state.discussionFocusId = question.id;
  routeTo("practice");
}

function routeDefinitions() {
  return [
    {
      id: "real-analysis",
      title: "实变函数复习线",
      course: "实变函数",
      chapters: ["集合与测度", "可测函数", "积分理论", "收敛定理"],
    },
    {
      id: "data-analysis",
      title: "数据分析基础线",
      course: "数据分析",
      chapters: ["描述统计", "假设检验", "方差分析", "回归模型"],
    },
    {
      id: "postgraduate-math",
      title: "高等数学星云",
      course: "高等数学",
      subjectKeywords: ["高等数学", "考研高数", "高数"],
      chapters: [
        { title: "函数、极限与连续", keywords: ["函数、极限与连续", "函数", "极限", "连续"] },
        { title: "数列极限", keywords: ["数列极限", "数列", "极限", "递推"] },
        { title: "导数与微分", aliases: ["泰勒与洛必达"], keywords: ["导数与微分", "导数", "微分", "求导", "偏导", "导函数"] },
        { title: "求导法则与高阶导数", keywords: ["求导法则与高阶导数", "求导法则", "高阶导数", "导数", "求导", "导函数"] },
        { title: "极值、拐点、渐近线与曲率", keywords: ["极值、拐点、渐近线与曲率", "极值", "拐点", "渐近线", "曲率", "导数", "求导"] },
        { title: "中值定理与微分等式", keywords: ["中值定理与微分等式", "中值定理", "微分等式", "微分", "导数"] },
      ],
    },
    {
      id: "linear-algebra",
      title: "线性代数星云",
      course: "线性代数",
      subjectKeywords: ["线性代数", "线代"],
      chapters: [
        { title: "行列式", aliases: ["行别式"], keywords: ["行列式", "行别式", "余子式", "代数余子式", "det"] },
        { title: "矩阵", aliases: ["造阵运算"], keywords: ["矩阵", "造阵", "矩阵运算", "逆矩阵", "矩阵的秩"] },
        { title: "向量组", aliases: ["白量组"], keywords: ["向量组", "白量组", "向量", "线性相关", "线性无关"] },
        { title: "线性方程组", aliases: ["线性方粩组"], keywords: ["线性方程组", "线性方粩组", "齐次方程组", "非齐次方程组"] },
        { title: "特征值与特征向量", keywords: ["特征值与特征向量", "特征值", "特征向量", "相似理论", "相似矩阵"] },
        { title: "二次型", keywords: ["二次型", "正定二次型", "合同变换"] },
      ],
    },
    {
      id: "probability",
      title: "概率论星云",
      course: "概率论",
      subjectKeywords: ["概率论", "概率论与数理统计", "概率统计"],
      chapters: [
        { title: "随机事件与概率", aliases: ["通机事件与概率", "随机事牪和栢率"], keywords: ["随机事件与概率", "通机事件与概率", "随机事牪和栢率", "事件", "概率"] },
        { title: "一维随机变量及其分布", aliases: ["－维随机变量及其分布", "－维随机变量及其兮布"], keywords: ["一维随机变量及其分布", "－维随机变量及其分布", "－维随机变量及其兮布", "一维随机变量", "分布函数"] },
        { title: "多维随机变量及其分布", aliases: ["多维通机变量及其分布"], keywords: ["多维随机变量及其分布", "多维通机变量及其分布", "多维随机变量", "联合分布"] },
        { title: "随机变量的数字特征", aliases: ["数字特征"], keywords: ["随机变量的数字特征", "数字特征", "数学期望", "方差", "协方差"] },
        { title: "大数定律与中心极限定理", keywords: ["大数定律与中心极限定理", "大数定律", "中心极限定理"] },
      ],
    },
    {
      id: "mathematical-statistics",
      title: "数理统计星云",
      course: "数理统计",
      subjectKeywords: ["数理统计", "概率论与数理统计", "概率统计"],
      chapters: [
        { title: "数理统计的基本概念", aliases: ["数理统计", "绕计量及其分布"], keywords: ["数理统计的基本概念", "数理统计", "绕计量及其分布", "统计量", "抽样分布"] },
        { title: "参数估计", aliases: ["参数佑计与微改检验"], keywords: ["参数估计", "参数佑计", "点估计", "区间估计", "估计量"] },
        { title: "假设检验", aliases: ["参数估计与假设检验", "参数佑计与微改检验"], keywords: ["假设检验", "微改检验", "显著性检验", "检验统计量"] },
      ],
    },
    {
      id: "automatic-control",
      title: "自动控制原理",
      course: "自动控制原理",
      subjectKeywords: ["自控", "自动控制理论", "经典控制", "自动控制原理"],
      chapters: [
        { title: "系统建模", keywords: ["传递函数", "信号流图", "数学模型", "电路建模"] },
        { title: "时域分析", keywords: ["稳态误差", "动态特性", "阶跃响应", "劳斯判据"] },
        { title: "根轨迹法", keywords: ["根轨迹", "分离点", "渐近线"] },
        { title: "频域分析", keywords: ["频率响应", "频域法", "伯德图", "奈奎斯特", "Nyquist", "Bode"] },
        { title: "离散控制系统", keywords: ["离散系统", "采样", "脉冲传递函数", "Z变换"] },
        { title: "非线性系统", keywords: ["相平面", "描述函数", "相轨迹"] },
      ],
    },
    {
      id: "modern-control",
      title: "现代控制工程",
      course: "现代控制工程",
      subjectKeywords: ["现代控制理论", "现控", "现代控制工程"],
      chapters: [
        { title: "状态空间法", keywords: ["状态空间", "状态转移矩阵", "极点配置", "能控性", "能观性", "观测器"] },
        { title: "李雅普诺夫稳定性", keywords: ["Lyapunov", "李雅普诺夫", "李亚普诺夫", "李雅普诺夫法"] },
        { title: "最优控制", keywords: ["变分法", "极大值原理", "二次型最优控制", "最优轨迹"] },
      ],
    },
  ];
}

function chapterTitle(chapter) {
  return typeof chapter === "string" ? chapter : chapter?.title || "";
}

function courseKeywords(course) {
  const aliases = {
    实变函数: ["实变函数", "实变"],
    数据分析: ["数据分析", "统计分析"],
    考研高数: ["考研高数", "高等数学", "高数"],
    线性代数: ["线性代数", "线代"],
    概率论与数理统计: ["概率论与数理统计", "概率统计", "概率论", "数理统计"],
  };
  return [...new Set([course, ...(aliases[course] || [])].filter(Boolean))];
}

function chapterKeywords(chapter) {
  const title = chapterTitle(chapter);
  const configuredKeywords = typeof chapter === "string" ? [] : [...(chapter?.aliases || []), ...(chapter?.keywords || [])];
  const aliases = {
    集合与测度: ["集合与测度", "集合", "点集", "测度", "可测集", "外测度"],
    可测函数: ["可测函数", "可测", "函数列", "收敛方式"],
    积分理论: ["积分理论", "Lebesgue", "勒贝格", "积分", "可积", "Fubini", "Tonelli", "Riemann"],
    收敛定理: ["收敛定理", "收敛", "单调收敛", "控制收敛", "Fatou"],
    描述统计: ["描述统计", "数据可视化", "统计量"],
    假设检验: ["假设检验", "置信区间", "参数估计"],
    方差分析: ["方差分析", "ANOVA"],
    回归模型: ["回归模型", "相关与回归", "回归", "线性回归", "模型"],
    行列式: ["行列式", "行别式", "余子式", "代数余子式"],
    矩阵: ["矩阵", "造阵", "矩阵运算", "逆矩阵"],
    向量组: ["向量组", "白量组", "线性相关", "线性无关"],
    线性方程组: ["线性方程组", "线性方粩组", "齐次方程组", "非齐次方程组"],
    特征值与特征向量: ["特征值与特征向量", "特征值", "特征向量", "相似理论", "相似矩阵"],
    二次型: ["二次型", "正定二次型", "合同变换"],
    "随机事件与概率": ["随机事件与概率", "通机事件与概率", "随机事牪和栢率", "事件", "概率"],
    "一维随机变量及其分布": ["一维随机变量及其分布", "－维随机变量及其分布", "－维随机变量及其兮布", "一维随机变量", "分布函数"],
    "多维随机变量及其分布": ["多维随机变量及其分布", "多维通机变量及其分布", "多维随机变量", "联合分布"],
    "随机变量的数字特征": ["随机变量的数字特征", "数字特征", "数学期望", "方差", "协方差"],
    "大数定律与中心极限定理": ["大数定律与中心极限定理", "大数定律", "中心极限定理"],
    "数理统计的基本概念": ["数理统计的基本概念", "数理统计", "绕计量及其分布", "统计量", "抽样分布"],
    参数估计: ["参数估计", "参数佑计", "点估计", "区间估计", "估计量"],
    极限: ["极限", "连续", "数列极限"],
    导数: ["导数", "微分", "求导", "偏导", "导函数"],
    积分: ["积分", "定积分", "不定积分", "重积分", "反常积分"],
    级数: ["级数", "数项级数", "幂级数", "泰勒", "傅里叶", "Fourier"],
  };
  return [...new Set([title, ...configuredKeywords, ...(aliases[title] || [])].filter(Boolean))];
}

function flattenSearchValue(value) {
  if (Array.isArray(value)) return value.map(flattenSearchValue).join(" ");
  if (value && typeof value === "object") return Object.values(value).map(flattenSearchValue).join(" ");
  return String(value ?? "");
}

function questionSearchText(question) {
  return [
    question.course,
    question.chapter,
    question.stem,
    question.answerText,
    question.explanation,
    question.source,
    question.teacher,
    question.subject,
    question.knowledgePoints,
    question.difficulty,
    question.type,
    question.answer,
    question.tags,
    question.choices,
  ]
    .map(flattenSearchValue)
    .join(" ");
}

function textMatchesKeywords(value, target, keywords) {
  const text = String(value || "").toLowerCase();
  const normalizedTarget = String(target || "").toLowerCase();
  if (!text || !normalizedTarget) return false;
  if (text === normalizedTarget || text.includes(normalizedTarget) || normalizedTarget.includes(text)) return true;
  return keywords.some((keyword) => {
    const normalizedKeyword = String(keyword || "").toLowerCase();
    return (
      normalizedKeyword &&
      (text === normalizedKeyword || text.includes(normalizedKeyword) || normalizedKeyword.includes(text))
    );
  });
}

function courseMatches(questionOrCourse, course) {
  const values = questionOrCourse && typeof questionOrCourse === "object"
    ? [questionOrCourse.course, questionOrCourse.subject]
    : [questionOrCourse];
  return values.some((value) => textMatchesKeywords(value, course, courseKeywords(course)));
}

function chapterMatches(searchText, chapter) {
  return textMatchesKeywords(searchText, chapterTitle(chapter), chapterKeywords(chapter));
}

function chapterProgress(course, chapter) {
  const chapterQuestions = questions.filter((question) => {
    const sameCourse = courseMatches(question, course);
    const sameChapter = chapterMatches(questionSearchText(question), chapter);
    return sameCourse && sameChapter;
  });
  const answered = chapterQuestions.filter((question) => state.progress.answered?.[question.id]);
  const correct = answered.filter((question) => state.progress.answered?.[question.id]?.correct === true);
  const mastery = chapterQuestions.length ? Math.round((correct.length / chapterQuestions.length) * 100) : 0;
  return {
    total: chapterQuestions.length,
    answered: answered.length,
    mastery,
  };
}

function fallbackLearningStats({ progress = {}, discussions = [], ownMaterials = [] } = {}) {
  const answered = progress.answered && typeof progress.answered === "object" ? progress.answered : {};
  const answeredValues = Object.values(answered);
  const correctCount = answeredValues.filter((item) => item && item.correct === true).length;
  const wrongCount = answeredValues.filter((item) => item && item.correct === false).length;
  const bookmarkCount = Array.isArray(progress.bookmarks) ? progress.bookmarks.length : 0;
  const materialBookmarkCount = Array.isArray(progress.materialBookmarks) ? progress.materialBookmarks.length : 0;
  const safeDiscussions = Array.isArray(discussions) ? discussions : [];
  const safeOwnMaterials = Array.isArray(ownMaterials) ? ownMaterials : [];
  const approvedDiscussions = safeDiscussions.filter((item) => item && item.status === "approved").length;
  const approvedMaterials = safeOwnMaterials.filter((item) => item && item.status === "approved").length;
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
    level: xp >= 80 ? "steady" : "seed",
    title: { label: "入门修习者" },
  };
}

function currentUserEmail() {
  return isLoggedIn() ? state.user?.email || "" : "";
}

function currentUserDiscussions() {
  if (!currentUserEmail()) return [];
  const discussions = Array.isArray(state.discussions) ? state.discussions : [];
  return discussions.filter((item) => item?.isMine || item?.authorEmail === currentUserEmail());
}

function currentAccountAgeDays() {
  const timestamp =
    state.user?.createdAt ||
    state.user?.registeredAt ||
    state.user?.joinedAt ||
    state.user?.accountCreatedAt ||
    state.user?.accountRegisteredAt;
  if (!timestamp) return 0;
  const accountTime = new Date(timestamp).getTime();
  if (!Number.isFinite(accountTime)) return 0;
  const ageMs = Date.now() - accountTime;
  if (ageMs <= 0) return 0;
  return Math.floor(ageMs / 86400000);
}

function currentLearningStats() {
  const userEmail = currentUserEmail();
  const ownMaterials = userEmail ? state.materials.filter((material) => material.authorEmail === userEmail) : [];
  const payload = {
    progress: state.progress,
    discussions: currentUserDiscussions(),
    ownMaterials,
  };
  const computeLearningStats = window.ShuliExperience?.computeLearningStats;
  return typeof computeLearningStats === "function" ? computeLearningStats(payload) : fallbackLearningStats(payload);
}

function trustLabel(level) {
  return {
    admin: "管理员",
    trusted: "高信任",
    known: "已知用户",
    new: "新用户",
  }[level] || "新用户";
}

function currentTrustLevel(stats) {
  const approvedContributions = Number(stats?.approvedDiscussions || 0) + Number(stats?.approvedMaterials || 0);
  const deriveTrustLevel = window.ShuliExperience?.deriveTrustLevel;
  const payload = {
    role: currentRole(),
    accountAgeDays: currentAccountAgeDays(),
    normalExports: 0,
    approvedContributions,
  };
  if (typeof deriveTrustLevel === "function") return deriveTrustLevel(payload);
  if (payload.role === "admin") return "admin";
  if (payload.accountAgeDays >= 30 && approvedContributions >= 2) return "trusted";
  if (payload.accountAgeDays >= 7 || approvedContributions >= 1) return "known";
  return "new";
}

function fallbackPetState({ xp = 0, profile = {} } = {}) {
  const stage = xp >= 260 ? "advanced" : xp >= 80 ? "steady" : "seed";
  return {
    name: String(profile.name || "小千知").slice(0, 12),
    color: profile.color || "teal",
    stage,
  };
}

function readPetProfile() {
  try {
    const profile = JSON.parse(localStorage.getItem("shuliPetProfile") || "{}");
    return profile && typeof profile === "object" ? profile : {};
  } catch {
    return {};
  }
}

function petColorClass(color) {
  return String(color || "teal")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "") || "teal";
}

function renderGrowthSurfaces() {
  const stats = currentLearningStats();
  const trust = currentTrustLevel(stats);
  if (els.profileXp) els.profileXp.textContent = String(Number(stats?.xp) || 0);
  if (els.profileTitleBadge) els.profileTitleBadge.textContent = stats?.title?.label || "入门观察者";
  if (els.profileTrustLevel) els.profileTrustLevel.textContent = trustLabel(trust);
  renderHomeDashboard();
}

function currentWorkspace() {
  const normalized = window.ShuliLearningWorkspace?.normalizeWorkspace(state.progress.workspace) || { avatar: { kind: "default", value: "" }, notes: [], cards: [] };
  state.progress.workspace = normalized;
  return normalized;
}

function workspaceId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function renderWorkspaceNotes(panel, workspace) {
  panel.innerHTML = `
    <form class="workspace-form" data-workspace-note-form>
      <input name="title" maxlength="80" placeholder="标题（可选）" aria-label="速记标题">
      <textarea name="body" maxlength="800" placeholder="记下公式、思路或下一步……" aria-label="速记内容" required></textarea>
      <button class="button primary small" type="submit">保存速记</button>
    </form>
    <div class="workspace-list">
      ${workspace.notes.length ? [...workspace.notes].sort((a, b) => b.updatedAt - a.updatedAt).map((note) => `
        <article class="workspace-item">
          ${note.title ? `<strong>${escapeHtml(note.title)}</strong>` : ""}
          <p>${escapeHtml(note.body)}</p>
          <button type="button" data-workspace-delete="note" data-workspace-id="${escapeAttribute(note.id)}" aria-label="删除这条速记">×</button>
        </article>`).join("") : '<p class="workspace-empty">还没有速记。遇到关键步骤时，随手记在这里。</p>'}
    </div>`;
  panel.querySelector("[data-workspace-note-form]")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    const body = String(form.get("body") || "").trim();
    if (!body) return;
    workspace.notes.unshift({ id: workspaceId("note"), title, body, updatedAt: Date.now() });
    saveProgress(); renderStudyToolbox();
  });
}

function renderWorkspaceCards(panel, workspace) {
  const now = Date.now();
  const cards = [...workspace.cards].sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
  panel.innerHTML = `
    <form class="workspace-form" data-workspace-card-form>
      <input name="front" maxlength="300" placeholder="正面：概念或问题" required aria-label="记忆卡正面">
      <textarea name="back" maxlength="600" placeholder="背面：答案或提示" required aria-label="记忆卡背面"></textarea>
      <button class="button primary small" type="submit">添加记忆卡</button>
    </form>
    <div class="workspace-list">
      ${cards.length ? cards.map((card) => `
        <article class="workspace-item workspace-memory-card" data-memory-card="${escapeAttribute(card.id)}">
          <strong>${escapeHtml(card.front)}</strong>
          <p class="workspace-card-answer" data-card-answer hidden>${escapeHtml(card.back)}</p>
          <p>${card.dueAt > now ? `下次复习 ${new Date(card.dueAt).toLocaleDateString("zh-CN")}` : "现在可以复习"}</p>
          <div class="workspace-card-actions">
            <button type="button" data-card-reveal>显示答案</button>
            <button type="button" data-card-review="later">稍后</button>
            <button type="button" data-card-review="remember">记住了</button>
          </div>
          <button type="button" data-workspace-delete="card" data-workspace-id="${escapeAttribute(card.id)}" aria-label="删除这张记忆卡">×</button>
        </article>`).join("") : '<p class="workspace-empty">还没有记忆卡。把易混概念做成一问一答。</p>'}
    </div>`;
  panel.querySelector("[data-workspace-card-form]")?.addEventListener("submit", (event) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const front = String(form.get("front") || "").trim(); const back = String(form.get("back") || "").trim();
    if (!front || !back) return;
    workspace.cards.unshift({ id: workspaceId("card"), front, back, dueAt: 0, intervalDays: 0, repetitions: 0, updatedAt: Date.now() });
    saveProgress(); renderStudyToolbox();
  });
  panel.querySelectorAll("[data-card-reveal]").forEach((button) => button.addEventListener("click", () => {
    const answer = button.closest("[data-memory-card]")?.querySelector("[data-card-answer]");
    if (!answer) return; answer.hidden = !answer.hidden; button.textContent = answer.hidden ? "显示答案" : "收起答案";
  }));
  panel.querySelectorAll("[data-card-review]").forEach((button) => button.addEventListener("click", () => {
    const id = button.closest("[data-memory-card]")?.dataset.memoryCard;
    const index = workspace.cards.findIndex((card) => card.id === id); if (index < 0) return;
    workspace.cards[index] = window.ShuliLearningWorkspace.reviewMemoryCard(workspace.cards[index], button.dataset.cardReview, Date.now());
    saveProgress(); renderStudyToolbox();
  }));
}

function renderWorkspaceQuick(panel) {
  panel.innerHTML = `<div class="workspace-quick-grid">
    <button type="button" data-toolbox-route="map">学习地图</button>
    <button type="button" data-toolbox-route="practice">继续做题</button>
    <button type="button" data-toolbox-route="review">收藏复盘</button>
    <button type="button" data-toolbox-route="materials">资料库</button>
    <button type="button" data-toolbox-route="profile">个人中心</button>
  </div>`;
  panel.querySelectorAll("[data-toolbox-route]").forEach((button) => button.addEventListener("click", () => {
    const target = button.dataset.toolboxRoute;
    if (target === "review") { state.onlyBookmarks = true; setPracticeMode("bookmarks", { userInitiated: true }); routeTo("practice"); }
    else routeTo(target);
    setToolboxOpen(false);
  }));
}

function renderStudyToolbox() {
  if (!els.studyPet) return;
  const workspace = currentWorkspace();
  els.studyPet.hidden = false;
  const notesPanel = els.studyPet.querySelector('[data-workspace-panel="notes"]');
  const cardsPanel = els.studyPet.querySelector('[data-workspace-panel="cards"]');
  if (notesPanel) renderWorkspaceNotes(notesPanel, workspace);
  if (cardsPanel) renderWorkspaceCards(cardsPanel, workspace);
  const timerPanel = els.studyPet.querySelector('[data-workspace-panel="timer"]');
  if (timerPanel) timerPanel.innerHTML = `
    <div class="workspace-focus-portal">
      <span class="eyebrow">TIME SAND</span>
      <strong>时之砂专注中心</strong>
      <p>任务、专注计时、热力图和时间记录已迁移到完整工作台。</p>
      <button type="button" class="is-primary" data-open-focus-center>进入时之砂</button>
    </div>`;
  timerPanel?.querySelector("[data-open-focus-center]")?.addEventListener("click", () => {
    closeCourierCabin();
    routeTo("focus");
    window.ShuliFocusCenter?.open?.();
  });
  els.studyPet.querySelectorAll("[data-workspace-delete]").forEach((button) => button.addEventListener("click", () => {
    const key = button.dataset.workspaceDelete === "card" ? "cards" : "notes";
    workspace[key] = workspace[key].filter((item) => item.id !== button.dataset.workspaceId);
    saveProgress(); renderStudyToolbox();
  }));
  const sync = els.studyPet.querySelector("[data-toolbox-sync]");
  if (sync) sync.textContent = isLoggedIn() ? "本地即时保存 · 已连接账户同步" : "本地即时保存 · 登录后同步到账户";
}

function closeCourierCabin({ restoreFocus = false, fromController = false } = {}) {
  const panel = els.studyPet?.querySelector("#studyToolboxPanel");
  if (panel) panel.hidden = true;
  if (!fromController) courierController?.close({ restoreFocus });
}

function openCourierCabin(action, trigger = null) {
  if (!els.studyPet) return;
  if (action === "pause" || action === "resume") {
    const timerAction = document.querySelector(`[data-focus-action="${action}"]`);
    if (timerAction) timerAction.click();
    else {
      routeTo("focus");
      window.ShuliFocusCenter?.open?.();
    }
    return;
  }
  if (action === "timer") {
    closeCourierCabin();
    routeTo("focus");
    window.ShuliFocusCenter?.open?.();
    return;
  }
  const normalized = ["notes", "cards", "timer", "account"].includes(action) ? action : "notes";
  renderStudyToolbox();
  const panel = els.studyPet.querySelector("#studyToolboxPanel");
  const title = els.studyPet.querySelector("[data-courier-cabin-title]");
  const labels = { notes: "随手笔记", cards: "记忆卡", timer: "时之砂专注", account: "个人与设置" };
  if (title) title.textContent = labels[normalized];
  els.studyPet.querySelectorAll("[data-workspace-panel]").forEach((section) => {
    section.hidden = section.dataset.workspacePanel !== normalized;
  });
  if (panel) panel.hidden = false;
  requestAnimationFrame(() => {
    const target = panel?.querySelector("input, textarea, button");
    target?.focus?.({ preventScroll: true });
  });
  if (trigger) trigger.setAttribute("aria-expanded", "true");
}

function setToolboxOpen(open) {
  if (open) courierController?.setOpen(true);
  else closeCourierCabin({ restoreFocus: false });
}

function updateMotionControls() {
  els.studyPet?.querySelectorAll("[data-motion-choice]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.motionChoice === document.documentElement.dataset.motionPreference));
  });
}

function setupStudyToolbox() {
  if (!els.studyPet) return;
  const canvas = document.querySelector("[data-home-space-scene]");
  if (canvas && window.ShuliHomeScene) {
    homeSceneView = window.ShuliHomeScene.createHomeScene({ canvas, root: document.documentElement });
    homeSceneView.setActive(state.route === "home");
    homeSceneObserver = new MutationObserver(() => {
      homeSceneView?.refresh?.();
      learningCosmosView?.setAppearance?.(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    });
    homeSceneObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-motion"] });
  }

  courierController = window.ShuliCourier?.createCourier({
    host: els.studyPet,
    storage: localStorage,
    route: state.route,
    onAction: openCourierCabin,
    onClose: () => closeCourierCabin({ fromController: true }),
  }) || null;

  els.studyPet.querySelector("[data-toolbox-collapse]")?.addEventListener("click", () => closeCourierCabin({ restoreFocus: true }));
  els.studyPet.querySelector("[data-toolbox-route='profile']")?.addEventListener("click", () => {
    closeCourierCabin();
    routeTo("profile");
  });
  els.studyPet.querySelectorAll("[data-motion-choice]").forEach((button) => button.addEventListener("click", () => {
    window.ShuliTheme?.createThemeController(window).setMotionPreference(button.dataset.motionChoice);
    updateMotionControls();
    homeSceneView?.refresh?.();
  }));
  els.studyPet.querySelectorAll("[data-courier-corner]").forEach((button) => button.addEventListener("click", () => {
    const rect = els.studyPet.getBoundingClientRect();
    const leftTop = button.dataset.courierCorner === "left-top";
    courierController?.setPosition(
      leftTop ? 12 : innerWidth - rect.width - 12,
      leftTop ? (innerWidth <= 820 ? 116 : 84) : innerHeight - rect.height - 12,
      true,
    );
    closeCourierCabin({ restoreFocus: true });
  }));
  updateMotionControls();
  renderStudyToolbox();
}

let avatarEditorImage = null;

function renderAvatarCrop() {
  const canvas = els.avatarCropCanvas; if (!canvas || !avatarEditorImage) return;
  const context = canvas.getContext("2d"); const size = canvas.width;
  context.clearRect(0, 0, size, size); context.fillStyle = "#07172f"; context.fillRect(0, 0, size, size);
  const zoom = Number(els.avatarCropZoom.value) || 1;
  const base = Math.max(size / avatarEditorImage.naturalWidth, size / avatarEditorImage.naturalHeight);
  const width = avatarEditorImage.naturalWidth * base * zoom; const height = avatarEditorImage.naturalHeight * base * zoom;
  const overflowX = Math.max(0, width - size); const overflowY = Math.max(0, height - size);
  const x = (size - width) / 2 + Number(els.avatarCropX.value) * overflowX / 2;
  const y = (size - height) / 2 + Number(els.avatarCropY.value) * overflowY / 2;
  context.drawImage(avatarEditorImage, x, y, width, height);
  context.strokeStyle = "rgba(130,235,255,.8)"; context.lineWidth = 2; context.beginPath(); context.arc(size / 2, size / 2, size / 2 - 3, 0, Math.PI * 2); context.stroke();
}

function openAvatarEditor(source) {
  const image = new Image(); image.onload = () => { avatarEditorImage = image; [els.avatarCropZoom, els.avatarCropX, els.avatarCropY].forEach((input, index) => { input.value = index === 0 ? "1" : "0"; }); els.avatarCropDialog.hidden = false; renderAvatarCrop(); els.avatarCropZoom.focus(); }; image.src = source;
}

function setupAvatarEditor() {
  if (!els.observationProgressRing || !els.avatarFileInput || !els.avatarCropDialog) return;
  els.observationProgressRing.addEventListener("click", () => {
    const avatar = currentWorkspace().avatar;
    if (avatar.kind === "image") openAvatarEditor(avatar.value); else els.avatarFileInput.click();
  });
  els.avatarFileInput.addEventListener("change", () => {
    const file = els.avatarFileInput.files?.[0]; if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 8 * 1024 * 1024) { alert("请选择 8MB 以内的 PNG、JPEG 或 WebP 图片。"); return; }
    const reader = new FileReader(); reader.onload = () => openAvatarEditor(String(reader.result)); reader.readAsDataURL(file); els.avatarFileInput.value = "";
  });
  [els.avatarCropZoom, els.avatarCropX, els.avatarCropY].forEach((input) => input.addEventListener("input", renderAvatarCrop));
  const close = () => { els.avatarCropDialog.hidden = true; avatarEditorImage = null; };
  els.avatarCropDialog.querySelector("[data-avatar-cancel]")?.addEventListener("click", close);
  els.avatarCropDialog.addEventListener("click", (event) => { if (event.target === els.avatarCropDialog) close(); });
  els.avatarCropDialog.querySelector("[data-avatar-reset]")?.addEventListener("click", () => { currentWorkspace().avatar = { kind: "default", value: "" }; saveProgress(); renderHomeDashboard(); close(); });
  els.avatarCropDialog.querySelector("[data-avatar-save]")?.addEventListener("click", () => {
    if (!avatarEditorImage) return;
    const output = document.createElement("canvas"); output.width = 256; output.height = 256; output.getContext("2d").drawImage(els.avatarCropCanvas, 0, 0, 256, 256);
    currentWorkspace().avatar = { kind: "image", value: output.toDataURL("image/webp", .86) };
    saveProgress(); renderHomeDashboard(); close();
  });
}

function ensureMaterialsLibrary() {
  if (materialsLibraryController) return materialsLibraryController;
  materialsLibraryController = window.ShuliMaterials?.mountMaterialsHarbor?.({ document, materials: cosmosMaterialSources() }) || null;
  return materialsLibraryController;
}

function applyMaterialsLibraryFilters(filters = {}) {
  const controller = ensureMaterialsLibrary();
  if (!controller) return null;
  const requestedCourse = String(filters.course || filters.courseId || filters.subjectId || "").trim().toLocaleLowerCase("zh-CN");
  if (requestedCourse) {
    const course = controller.courses.find((item) => [item.courseId, item.courseTitle].some((value) => String(value || "").toLocaleLowerCase("zh-CN") === requestedCourse))
      || controller.courses.find((item) => String(item.courseTitle || "").toLocaleLowerCase("zh-CN").includes(requestedCourse));
    if (course) controller.chooseCourse(course.courseId, false);
  }
  const search = document.querySelector("#materialHarborSearch");
  if (search) {
    search.value = String(filters.query || filters.chapter || "").trim();
    search.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return controller;
}

function openMaterialsLibrary(filters = {}) {
  routeTo("materials");
  return applyMaterialsLibraryFilters(filters);
}

if (typeof window !== "undefined") window.openMaterialsLibrary = openMaterialsLibrary;

function routeTo(route) {
  const resolved = window.ShuliNavigation?.resolveAppRoute(route)
    || { viewRoute: "home", primaryRoute: "home", hashRoute: "home" };
  const activeRoute = resolved.viewRoute;
  const previousRoute = state.route;
  state.route = activeRoute;
  document.body.dataset.activeRoute = activeRoute;
  if (previousRoute !== activeRoute) closeCourierCabin();
  courierController?.setRoute(activeRoute);
  homeSceneView?.setActive(activeRoute === "home");

  Object.entries(els.views).forEach(([key, view]) => {
    view.classList.toggle("is-active", key === activeRoute);
  });

  els.navLinks.forEach((link) => {
    const isCurrent = link.dataset.routeLink === resolved.primaryRoute;
    link.classList.toggle("is-active", isCurrent);
    if (isCurrent) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });

  if (location.hash.replace("#", "") !== resolved.hashRoute) {
    history.replaceState(null, "", `#${resolved.hashRoute}`);
  }

  if (activeRoute === "practice") applyFilters();
  if (activeRoute === "discussion") {
    renderDiscussion();
    setCommunitySection(resolved.hashRoute === "community-ranking" ? "ranking" : "discussion");
  }
  if (activeRoute === "bounty") {
    setCommunitySection("bounty");
    window.refreshBountyBoard?.();
  }
  if (activeRoute === "profile") renderProfile();
  if (activeRoute === "focus") window.ShuliFocusCenter?.activate?.();
  if (activeRoute === "home") renderHomeDashboard();
  if (activeRoute === "materials") {
    ensureMaterialsLibrary();
    renderMaterialsLibrary();
  }

  if (activeRoute === "map") {
    renderLearningMap();
    learningCosmosView?.resume?.();
    if (resolved.universePanel === "resources") {
      queueMicrotask(() => window.openUniverseResourceBay?.({ reason: resolved.legacyRoute || "route" }));
    }
  } else {
    learningCosmosView?.pause?.();
  }
}

function jumpToPractice(course, chapter, routeId = null, scope = null) {
  if (!isLoggedIn()) {
    routeTo("practice");
    openAuthModal("登录后才能进入题库。");
    return;
  }

  els.course.value = course || "all";
  refreshChapterOptions();
  els.chapter.value = [...els.chapter.options].some(option => option.value === chapter) ? chapter : "all";
  els.difficulty.value = "all";
  els.search.value = "";
  state.onlyBookmarks = false;
  state.cosmosReviewActive = false;
  state.cosmosReviewIds = [];
  state.cosmosPracticeFilter = scope;
  if (typeof routeId === "string" && routeId.trim() && state.progress.currentRouteId !== routeId.trim()) {
    state.progress.currentRouteId = routeId.trim();
    saveProgress();
  }
  state.selectedIndex = null;
  state.selectedIndices.clear();
  els.bookmarkToggle.textContent = "只看收藏";
  routeTo("practice");
}

function startWarpToPractice() {
  if (!isLoggedIn()) {
    routeTo("practice");
    openAuthModal("登录后才能进入题库。");
    return;
  }

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion) {
    routeTo("practice");
    return;
  }

  document.body.classList.remove("is-warp-fading");
  document.body.classList.add("is-warping");
  window.setTimeout(() => {
    routeTo("practice");
    document.body.classList.add("is-warp-fading");
    window.setTimeout(() => {
      document.body.classList.remove("is-warping", "is-warp-fading");
    }, 620);
  }, 840);
}

const accountAccess = window.createAccountAccess({
  apiRequest, setAuthStatus, sessionToken, isAdmin, isLoggedIn, useApi: USE_API,
});

function openAuthModal(message = "", inviteCode = null) {
  els.authModal.hidden = false;
  renderAuthPanel();
  accountAccess.open(inviteCode);
  setAuthStatus(message);
}

function resetCosmosPracticeState() {
  state.cosmosReviewActive = false;
  state.cosmosReviewIds = [];
  state.cosmosPracticeFilter = null;
  state.onlyBookmarks = false;
  state.practiceMode = "random";
  if (els.bookmarkToggle) els.bookmarkToggle.textContent = "只看收藏";
  els.practiceModeButtons?.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.practiceMode === state.practiceMode);
  });
  if (els.trainingTools) els.trainingTools.hidden = !isLoggedIn();
}

function closeAuthModal() {
  els.authModal.hidden = true;
  accountAccess.close();
}

function consumeLoginReturnTo() {
  const requested = new URLSearchParams(window.location.search).get("returnTo");
  const returnTo = window.ShuliMaterialDeepLink?.safeSameOriginReturnTo?.(requested, window.location.origin) || null;
  if (!returnTo) return false;
  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("returnTo");
  window.history.replaceState(null, "", `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
  window.location.assign(returnTo);
  return true;
}

function setAuthStatus(message, type = "neutral") {
  els.authStatus.textContent = message;
  els.authStatus.dataset.type = type;
}

async function loginUser(email, password, inviteCode = null) {
  const normalizedEmail = normalizeEmail(email);

  if (USE_API) {
    try {
      const data = await apiRequest(inviteCode === null ? "/api/auth/login" : "/api/auth/register", {
        method: "POST",
        auth: false,
        body: { email: normalizedEmail, password, ...(inviteCode === null ? {} : {inviteCode}) },
      });
      saveSession({ ...data.user, token: data.token });
      if (inviteCode !== null) {
        localStorage.removeItem(PROGRESS_KEY);
        state.progress = { answered: {}, bookmarks: [], materialBookmarks: [] };
      }
      resetCosmosPracticeState();
      await refreshRemoteProgress();
      await reloadQuestionData();
      await refreshRemoteDiscussions();
      await refreshRemoteCommunityReviews();
      await refreshRemoteBooks();
      await refreshRemoteMaterials();
      refreshLearningCosmos({ recreate: true });
      setAuthStatus(data.user.role === "admin" ? "已登录站长账号。上传入口已开启。" : "登录成功，资料和题库功能已开放。", "success");
      return true;
    } catch (error) {
      const message = error.message === "Email or password is incorrect." ? "邮箱或密码不正确。" : error.message;
      setAuthStatus(message || "登录失败，请稍后重试。", "error");
      return false;
    }
  }

  setAuthStatus("请使用本地体验入口，或启动完整服务进行登录。");
  return false;
}

function parseAccountBatch(raw) {
  return String(raw || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [emailPart, passwordPart] = line.split(/[,，\s]+/);
      return {
        email: normalizeEmail(emailPart),
        password: String(passwordPart || "").trim(),
      };
    });
}

async function issueAccountsFromBatch() {
  if (!isAdmin()) {
    setAuthStatus("只有站长账号可以发放账号。", "error");
    return;
  }
  const accounts = parseAccountBatch(els.accountBatchInput?.value);
  if (!accounts.length || accounts.some((item) => !item.email || !item.email.includes("@") || item.password.length < 6)) {
    setAuthStatus("请按“邮箱, 初始密码”格式输入，每个密码至少 6 位。", "error");
    return;
  }

  if (USE_API) {
    try {
      const data = await apiRequest("/api/admin/accounts/batch", {
        method: "POST",
        body: { accounts },
      });
      setAuthStatus(`已发放 ${data.created} 个新账号，重置 ${data.updated} 个已有账号。`, "success");
      if (els.accountBatchInput) els.accountBatchInput.value = "";
    } catch (error) {
      setAuthStatus(error.message || "账号发放失败。", "error");
    }
    return;
  }

  setAuthStatus("请先启动完整服务。");
}

function upgradeMembership() {
  if (!isLoggedIn()) {
    openAuthModal("请先登录。");
    return;
  }
  setAuthStatus("当前登录账号已经拥有阅读、刷题和选题导出权限。", "success");
  renderAccessState();
  refreshFilterOptions();
  applyFilters();
}

function logoutUser() {
  accountAccess.reset();
  saveSession(null);
  resetCosmosPracticeState();
  state.progress = { answered: {}, bookmarks: [], materialBookmarks: [] };
  localStorage.removeItem(PROGRESS_KEY);
  if (USE_API) {
    baseQuestions = [];
    customQuestions = [];
    questions = [];
    state.filtered = [];
    state.currentId = null;
    state.discussions = [];
    state.communityTopics = [];
    state.books = DEFAULT_REFERENCE_BOOKS;
    state.materials = [];
  }
  setAuthStatus("已退出登录。", "success");
  renderAccessState();
  refreshLearningCosmos({ recreate: true });
  refreshFilterOptions();
  applyFilters();
  window.refreshBountyBoard?.();
}

function renderProfile() {
  if (!els.profileGate || !els.profileLayout) return;
  const loggedIn = isLoggedIn();
  els.profileGate.hidden = loggedIn;
  els.profileLayout.hidden = !loggedIn;
  if (!loggedIn) return;
  const ownMaterials = state.materials.filter((material) => material.authorEmail === state.user.email);
  const materialBookmarkIds = new Set(state.progress.materialBookmarks || []);
  const questionBookmarkIds = new Set(state.progress.bookmarks || []);
  const materialBookmarks = state.materials.filter((material) => materialBookmarkIds.has(material.id));
  const questionBookmarks = questions.filter((question) => questionBookmarkIds.has(question.id));

  els.profileEmail.textContent = state.user.email;
  els.profileRole.textContent = roleLabel();
  if (els.profileNickname) els.profileNickname.value = normalizeNickname(state.progress.nickname);
  els.profileLevel.textContent = userLevelLabel();
  els.profileAnswered.textContent = Object.keys(state.progress.answered || {}).length;
  els.profileQuestionBookmarks.textContent = questionBookmarkIds.size;
  els.profileMaterialBookmarks.textContent = materialBookmarkIds.size;
  els.profileContributions.textContent = ownMaterials.length;
  els.profileSubmissionCount.textContent = `${ownMaterials.length} 份`;

  els.profileSubmissionList.innerHTML = ownMaterials.length
    ? ownMaterials
        .map(
          (material) => `
        <article class="profile-list-card">
          <span class="post-meta">${escapeHtml(material.course)} · ${materialStatusLabel(material.status)}</span>
          <h3>${escapeHtml(material.title)}</h3>
          <p>${escapeHtml(material.summary || materialPreview(material.content))}</p>
          <div class="material-tag-row">${renderMaterialTags(material.tags || [])}</div>
          ${
            material.status !== "approved"
              ? `<button class="button ghost small" type="button" data-material-edit="${escapeAttribute(material.id)}">编辑资料</button>`
              : ""
          }
        </article>
      `,
        )
        .join("")
    : `<div class="empty-state material-empty"><div><h2>还没有投稿</h2><p>去资料页提交你的第一份笔记。</p></div></div>`;

  els.profileBookmarkList.innerHTML =
    materialBookmarks.length || questionBookmarks.length
      ? [
          ...materialBookmarks.map(
            (material) => `
          <article class="profile-list-card">
            <span class="post-meta">资料 · ${escapeHtml(material.course)}</span>
            <h3>${escapeHtml(material.title)}</h3>
            <p>${escapeHtml(material.summary || materialPreview(material.content))}</p>
          </article>
        `,
          ),
          ...questionBookmarks.map(
            (question) => `
          <article class="profile-list-card">
            <span class="post-meta">题目 · ${escapeHtml(question.course)} · ${escapeHtml(question.chapter)}</span>
            <h3>${escapeHtml(plainText(question.stem).slice(0, 48))}</h3>
            <button class="button ghost small" type="button" data-open-profile-question="${escapeAttribute(question.id)}">去刷这道题</button>
          </article>
        `,
          ),
        ].join("")
      : `<div class="empty-state material-empty"><div><h2>还没有收藏</h2><p>收藏题目和资料后会出现在这里。</p></div></div>`;

  bindMaterialCardActions();
  document.querySelectorAll("[data-open-profile-question]").forEach((button) => {
    button.addEventListener("click", () => {
      state.currentId = button.dataset.openProfileQuestion;
      routeTo("practice");
      renderQuestion();
    });
  });
  renderGrowthSurfaces();
  renderStudyToolbox();
}

function renderPracticeControlSummary() {
  if (els.questionList) els.questionList.classList.toggle("is-assembling", state.practiceMode === "assemble");
  if (!els.practiceControlToggle) return;
  const modes = window.ShuliExperience?.PRACTICE_MODES || {};
  const mode = modes[state.practiceMode] || modes.random || { compactLabel: state.practiceMode || "random" };
  const label = mode.label || mode.compactLabel || state.practiceMode || "随机练习";
  els.practiceControlToggle.setAttribute("aria-label", `切换练习模式，当前${label}`);
  els.practiceControlToggle.title = `当前模式：${label}`;
}

function setPracticeMode(mode, { userInitiated = false } = {}) {
  const normalizePracticeMode = window.ShuliExperience?.normalizePracticeMode;
  const requestedMode = mode === "timed" ? "random" : mode;
  const fallbackPracticeMode = ["random", "assemble", "bookmarks"].includes(requestedMode) ? requestedMode : "random";
  const previousMode = state.practiceMode;
  const nextMode = normalizePracticeMode?.(requestedMode) || fallbackPracticeMode;
  state.practiceMode = nextMode === "timed" ? "random" : nextMode;
  els.practiceModeButtons?.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.practiceMode === state.practiceMode);
  });
  document.querySelectorAll("[data-practice-tool]").forEach((node) => {
    const target = node.dataset.practiceTool;
    node.hidden = target !== state.practiceMode;
  });
  if (els.trainingTools) els.trainingTools.hidden = true;
  if (state.practiceMode === "bookmarks" && !state.onlyBookmarks) {
    state.onlyBookmarks = true;
    if (els.bookmarkToggle) els.bookmarkToggle.textContent = "查看全部";
    applyFilters({ announce: false });
  }
  renderPracticeControlSummary();
  const activeMode = window.ShuliExperience?.PRACTICE_MODES?.[state.practiceMode]?.compactLabel || state.practiceMode;
  const messages = window.ShuliExperience?.practiceAnnouncementPlan?.({
    action: "mode",
    previousMode,
    nextMode,
    label: activeMode,
    userInitiated,
  }) || [];
  messages.forEach(updateQuestionStatus);
  if (els.practiceControlToggle && els.practiceControlPanel) {
    els.practiceControlToggle.setAttribute("aria-expanded", "false");
    els.practiceControlPanel.hidden = true;
  }
}

function renderAuthPanel() {
  const loggedIn = isLoggedIn();
  els.authForm.hidden = loggedIn;
  els.accountPanel.hidden = !loggedIn;

  if (loggedIn) {
    els.accountName.textContent = state.user.email;
    els.accountRole.textContent = roleLabel();
    if (els.accountLevel) els.accountLevel.textContent = `等级：${userLevelLabel()}`;
    els.accountUpgrade.hidden = true;
  }
  if (els.accountIssuerPanel) els.accountIssuerPanel.hidden = !USE_API || !isAdmin();
  if (!USE_API && SITE_CONFIG.demo) els.accountLogout.hidden = true;
  accountAccess.render();
}

function renderHomeDashboard() {
  if (!els.homeTitleBadge) return;
  const stats = currentLearningStats();
  const bookmarks = [...new Set((state.progress.bookmarks || []).map((id) => typeof id === "string" ? id.trim() : "").filter(Boolean))];
  const recentMaterials = [...new Set((state.progress.recentMaterials || []).map((id) => typeof id === "string" ? id.trim() : "").filter(Boolean))];
  const summary = window.ShuliExperience?.buildObservationSummary({
    routeId: state.progress.currentRouteId,
    answered: state.progress.answered,
    bookmarks,
    recentMaterials,
  });
  const hour = new Date().getHours();
  const greeting = hour < 6 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
  const displayName = isLoggedIn() ? normalizeNickname(state.progress.nickname) || state.user.email.split("@")[0] : "学习者";
  const currentRoute = routeDefinitions().find((route) => route.id === summary?.currentRoute);
  const currentCourse = currentRoute?.course || "";
  if (els.homeGreeting) els.homeGreeting.textContent = `${greeting}，${displayName}`;
  if (els.homeActionSummary) els.homeActionSummary.textContent = currentCourse
    ? `继续学习「${currentCourse}」，回看资料或处理待复盘的题目。`
    : "选择一条路线，系统会把题目、资料与复盘串联起来。";
  els.homeTitleBadge.textContent = stats.title.label;
  els.homeRouteFocus.textContent = currentCourse || "尚未选择课程";
  els.homeAnsweredMetric.textContent = String(stats.answeredCount);
  els.homeReviewMetric.textContent = String(summary?.reviewCount ?? 0);
  els.homeXpMetric.textContent = String(stats.xp);
  els.homeRouteSummary.textContent = currentCourse ? `${currentCourse} · ${currentRoute.title}` : "先从学习地图选择课程。";
  els.homeRecentSummary.textContent = summary?.reviewCount ? `${summary.reviewCount} 个真实错题或收藏待复盘。` : "当前没有待复盘记录。";
  const recentMaterialTitle = (id) => {
    const material = state.materials.find((item) => item?.id === id)
      || builtinMaterialCatalog.find((item) => item?.id === id)
      || window.ShuliMaterialCatalog?.BUILTIN_MATERIAL_CATALOG?.find((item) => item?.id === id);
    if (typeof material?.title === "string" && material.title.trim()) return material.title.trim();
    const link = [...document.querySelectorAll('a[href^="material-reader.html?id="]')]
      .find((item) => new URL(item.href, location.href).searchParams.get("id") === id);
    return link?.closest("article")?.querySelector("h2, h3")?.textContent?.trim() || "最近阅读的资料";
  };
  els.homeMaterialSummary.innerHTML = recentMaterials.length
    ? recentMaterials.slice(0, 5).map((id) => `<a class="observation-recent-item" href="material-reader.html?id=${encodeURIComponent(id)}">${escapeHtml(recentMaterialTitle(id))}</a>`).join("")
    : "<p>还没有最近打开的资料。</p>";
  if (els.observationMastery) els.observationMastery.textContent = summary?.masteryPercent == null ? "暂无作答" : `${summary.masteryPercent}%`;
  if (els.observationProgressRing) els.observationProgressRing.style.setProperty("--observation-progress", `${summary?.masteryPercent ?? 0}%`);
  const avatar = currentWorkspace().avatar;
  if (els.homeAvatarImage && els.homeAvatarDefault) {
    const hasImage = avatar.kind === "image" && avatar.value;
    els.homeAvatarImage.hidden = !hasImage;
    if (hasImage && els.homeAvatarImage.src !== avatar.value) els.homeAvatarImage.src = avatar.value;
    els.homeAvatarDefault.hidden = !!hasImage;
    els.homeAvatarDefault.textContent = (isLoggedIn() ? state.user.email.slice(0, 1) : "千").toUpperCase();
  }
}

function renderLearningMap() {
  if (!els.learningMapShell) return;
  const routes = routeDefinitions();
  els.learningMapShell.innerHTML = routes
    .map((route) => {
      const nodes = route.chapters
        .map((chapter, index) => {
          const progress = chapterProgress(route.course, chapter);
          const title = chapterTitle(chapter);
          return `
            <article class="learning-map-node obs-learning-station">
              <span class="post-meta">阶段 ${index + 1}</span>
              <h3>${escapeHtml(title)}</h3>
              <p>${progress.total ? `${progress.answered}/${progress.total} 已触达` : "题库待补"}</p>
              <strong>${progress.total ? `${progress.mastery}%` : "待开"}</strong>
            </article>
          `;
        })
        .join("");
      return `
        <article class="learning-map-card">
          <header>
            <span class="post-meta">${escapeHtml(route.course)}</span>
            <h2>${escapeHtml(route.title)}</h2>
            <p>资料 · 题目 · 复盘</p>
            <button class="button ghost small" type="button" data-map-course="${escapeAttribute(route.course)}" data-map-route="${escapeAttribute(route.id)}">进入题库</button>
          </header>
          <div class="learning-map-axis">${nodes}</div>
        </article>
      `;
    })
    .join("");
  els.learningMapShell.querySelectorAll("[data-map-course]").forEach((button) => {
    button.addEventListener("click", () => jumpToPractice(button.dataset.mapCourse, null, button.dataset.mapRoute));
  });
}

function cosmosMaterialSources() {
  const community = (Array.isArray(state.materials) ? state.materials : [])
    .filter((material) => canSeeMaterial(material))
    .map((material) => ({ ...material, source: "community" }));
  const staticIndex = (builtinMaterialCatalog.length ? builtinMaterialCatalog : COSMOS_BUILTIN_MATERIALS).map((material) => ({
    ...material,
    source: "static",
    readerHref: material.readerHref || `material-reader.html?id=${encodeURIComponent(material.id)}`,
  }));
  if (typeof document === "undefined") return [...community, ...staticIndex];
  const domBuiltIn = [...document.querySelectorAll('[data-material-course] a[href*="material-reader.html?id="]')].map((link) => {
    const card = link.closest("[data-material-course]");
    const href = link.getAttribute("href") || "";
    let id = "";
    try {
      id = new URL(href, location.href).searchParams.get("id") || "";
    } catch {
      id = href.match(/[?&]id=([^&]+)/)?.[1] || "";
    }
    return {
      id,
      course: card?.dataset.materialCourse || card?.closest("[data-material-column]")?.dataset.materialColumn || "",
      source: "static",
      readerHref: href,
    };
  }).filter((material) => material.id);
  return [...community, ...staticIndex, ...domBuiltIn].reduce((materials, material) => {
    if (!materials.some((item) => item.id === material.id)) materials.push(material);
    return materials;
  }, []);
}

function decorateUniverseGalaxies(galaxies, journals = []) {
  const buildArchive = window.ShuliUniverseArchive?.buildSubjectArchive;
  const countArchive = window.ShuliUniverseArchive?.archiveCounts;
  if (typeof buildArchive !== "function" || typeof countArchive !== "function") return galaxies;
  const workspace = currentWorkspace();
  const notes = Array.isArray(workspace.notes) ? workspace.notes : [];
  const materials = cosmosMaterialSources();
  return galaxies.map((galaxy) => {
    const archive = buildArchive({ galaxy, notes, materials, journals, progress: state.progress });
    const counts = countArchive(archive);
    const chapters = Array.isArray(galaxy.chapters) ? galaxy.chapters : [];
    const masteryPercent = chapters.length
      ? Math.round(chapters.reduce((sum, chapter) => sum + Number(chapter.masteryPercent || 0), 0) / chapters.length)
      : 0;
    return {
      ...galaxy,
      noteCount: counts.notes,
      materialCount: counts.resources,
      journalCount: counts.journals,
      masteryPercent,
      lastActivityAt: archive.lastActivityAt,
      hologram: { ...counts, masteryPercent, lastActivityAt: archive.lastActivityAt },
    };
  });
}

// Use the same chapter scope as the practice dropdown. Older course outlines
// can still find topics by alias when they have no exact chapter in the bank.
function chapterBank(courseQuestions, chapter) {
  const label = chapter?.label || chapterTitle(chapter);
  const exact = courseQuestions.filter(q => q.chapter === label);
  return exact.length ? exact : courseQuestions;
}

function buildCosmosRoutes(routes, materials) {
  const buildChapterAction = window.ShuliExperience?.buildChapterAction;
  if (typeof buildChapterAction !== "function") return routes;
  const accessible = getAccessibleQuestions();
  return (Array.isArray(routes) ? routes : []).map((route) => {
    const courseQuestions = accessible.filter(q => courseMatches(q, route.course));
    return {
      ...route,
      questionCount: courseQuestions.length,
      chapters: (Array.isArray(route.chapters) ? route.chapters : []).map((chapter) => {
        const source = typeof chapter === "string" ? { label: chapter, keywords: chapterKeywords(chapter) } : { ...(chapter || {}) };
        if (!source.label && source.title) source.label = source.title;
        const aliases = Array.isArray(source.aliases) ? source.aliases.filter((value) => typeof value === "string" && value.trim()) : [];
        const keywords = Array.isArray(source.keywords) ? source.keywords.filter((value) => typeof value === "string" && value.trim()) : [];
        source.aliases = [...new Set(aliases.map((value) => value.trim()))];
        source.keywords = [...new Set([...source.aliases, ...keywords.map((value) => value.trim())])];
        const action = buildChapterAction({
          route,
          chapter: source,
          questions: chapterBank(courseQuestions, source),
          materials,
          progress: state.progress,
          includeCounts: true,
        });
        return {
          ...source,
          questionCount: action.questionCount,
          materialCount: action.materialCount,
          reviewCount: action.reviewCount,
        };
      }),
    };
  });
}

function buildCosmosAction(payload, routes, materials) {
  const buildChapterAction = window.ShuliExperience?.buildChapterAction;
  if (typeof buildChapterAction !== "function") return null;
  const source = payload && typeof payload === "object" ? payload : {};
  const routeId = String(source.routeId || source.galaxyId || "").trim();
  const route = (Array.isArray(routes) ? routes : []).find((item) => item?.id === routeId) || { id: routeId };
  return buildChapterAction({
    route,
    chapter: source.chapter,
    questions: chapterBank(getAccessibleQuestions().filter(q => courseMatches(q, route.course)), source.chapter),
    materials,
    progress: state.progress,
  });
}

function persistCosmosRoute(action) {
  const routeId = typeof action?.routeId === "string" ? action.routeId.trim() : "";
  if (!routeId || !isLoggedIn() || routeId === state.progress.currentRouteId) return;
  state.progress.currentRouteId = routeId;
  saveProgress();
}

function openCosmosPractice(action) {
  if (!action) return routeTo("practice");
  const filter = action.practiceFilter || {};
  const course = typeof filter.course === "string" && filter.course.trim() ? filter.course.trim() : "all";
  const chapter = typeof filter.chapter === "string" && filter.chapter.trim() ? filter.chapter.trim() : "all";
  const keywords = Array.isArray(filter.keywords)
    ? filter.keywords.filter((value) => typeof value === "string" && value.trim())
    : [];
  const hasPracticeQuestionIds = Array.isArray(action.practiceQuestionIds);
  const scope = {
    course,
    chapter,
    keywords: keywords.length ? keywords : chapter !== "all" ? [chapter] : [],
    ...(hasPracticeQuestionIds ? { practiceQuestionIds: [...new Set(action.practiceQuestionIds.map((id) => String(id || "").trim()).filter(Boolean))] } : {}),
  };
  jumpToPractice(course, chapter, action.routeId, scope);
}

async function openCosmosMaterial(action) {
  if (!action) return openMaterialsLibrary();
  persistCosmosRoute(action);
  const materialSources = cosmosMaterialSources();
  const deepLink = window.ShuliMaterialDeepLink || await import("/src/materials/deep-link.mjs");
  const destination = deepLink.resolveMaterialOpen({
    action,
    materials: materialSources,
    subjectId: action.routeId || action.galaxyId || "",
  });
  if (destination.kind === "reader" && destination.href) {
    window.location.assign(destination.href);
    return;
  }
  return openMaterialsLibrary({
    subjectId: action.routeId || action.galaxyId || "",
    course: action.practiceFilter?.course || action.course || "",
    chapter: action.practiceFilter?.chapter || action.chapter?.title || action.chapter?.label || "",
  });
}

function openCosmosReview(action) {
  if (!action) return routeTo("practice");
  const filter = action.practiceFilter || {};
  jumpToPractice(filter.course || "all", "all", action.routeId);
  state.cosmosReviewIds = Array.isArray(action.reviewQuestionIds) ? [...action.reviewQuestionIds] : [];
  state.cosmosReviewActive = true;
  state.onlyBookmarks = false;
  setPracticeMode("bookmarks", { userInitiated: true });
}

async function loadUniverseJournals() {
  if (!isLoggedIn()) return [];
  try {
    const payload = await apiRequest("/api/magic-notebooks");
    return Array.isArray(payload?.notebooks) ? payload.notebooks : [];
  } catch {
    return [];
  }
}

function renderUniverseResourceFallback(host, archive) {
  if (!host) return null;
  host.replaceChildren();
  const records = Array.isArray(archive?.resources) ? archive.resources : [];
  if (!records.length) {
    const empty = document.createElement("p");
    empty.className = "learning-universe-archive-empty";
    empty.textContent = "这颗星球暂时没有资料。你仍可从手账开始整理，并在之后把资料补入同一学科档案。";
    host.append(empty);
    return null;
  }
  const list = document.createElement("div");
  list.className = "learning-universe-archive-list";
  records.forEach((item) => {
    const card = document.createElement("article");
    card.className = "learning-universe-archive-item";
    const copy = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = item.title;
    const summary = document.createElement("p");
    summary.textContent = item.summary || "已归档到当前学科星球";
    copy.append(title, summary);
    card.append(copy);
    if (item.href) {
      const link = document.createElement("a");
      link.className = "learning-universe-archive-link";
      link.href = item.href;
      link.textContent = "打开资料";
      card.append(link);
    }
    list.append(card);
  });
  host.append(list);
  return null;
}

function mountUniverseResourceBay(host, archive) {
  const mounted = window.ShuliMaterials?.mountMaterialsHarbor?.({
    document,
    host,
    subjectContext: archive.subject,
    materials: archive.resources.map((item) => item.record),
    embedded: true,
  });
  return mounted || renderUniverseResourceFallback(host, archive);
}

async function buildUniverseArchive(context = {}) {
  if (!window.ShuliUniverseArchive?.buildSubjectArchive || !context.galaxy) return null;
  const [journals] = await Promise.all([loadUniverseJournals()]);
  const workspace = currentWorkspace();
  const notes = Array.isArray(workspace.notes) ? workspace.notes : [];
  const domMaterials = window.ShuliMaterials?.collectDomMaterials?.(document) || [];
  const materials = [...cosmosMaterialSources(), ...domMaterials].reduce((records, record) => {
    if (!records.some((item) => item.id === record.id)) records.push(record);
    return records;
  }, []);
  return window.ShuliUniverseArchive.buildSubjectArchive({
    galaxy: context.galaxy,
    chapter: context.chapter || null,
    notes,
    materials,
    journals,
    progress: state.progress,
  });
}

function ensureUniverseArchiveController() {
  if (learningUniverseArchiveController || !els.learningUniverseArchive || !window.ShuliUniverseArchive?.createUniverseArchiveController) {
    return learningUniverseArchiveController;
  }
  learningUniverseArchiveController = window.ShuliUniverseArchive.createUniverseArchiveController({
    root: els.learningUniverseArchive,
    loadSubject: buildUniverseArchive,
    mountResourceBay: mountUniverseResourceBay,
    onPractice({ galaxy, chapter }) {
      if (learningCosmosView?.clearSelection) learningCosmosView.clearSelection({ reason: "practice" });
      else closeUniverseArchive("practice");
      setPracticeMode("random", { userInitiated: true });
      if (!chapter) return jumpToPractice(galaxy.course, "all", galaxy.id);
      openCosmosPractice(buildCosmosAction({ galaxyId: galaxy.id, chapter }, routeDefinitions(), cosmosMaterialSources()));
    },
    onClose({ reason }) {
      if (["button", "escape"].includes(reason)) learningCosmosView?.clearSelection?.({ reason: `archive-${reason}` });
    },
  });
  return learningUniverseArchiveController;
}

function openUniverseArchive(payload = {}, options = {}) {
  const galaxy = payload.galaxy || learningUniverseGalaxies.find((item) => item.id === payload.galaxyId || item.id === payload.routeId);
  if (!galaxy) return Promise.resolve(null);
  if (isLoggedIn() && state.progress.currentRouteId !== galaxy.id) {
    state.progress.currentRouteId = galaxy.id;
    saveProgress();
  }
  return ensureUniverseArchiveController()?.openSubject({
    galaxy,
    chapter: payload.chapter || null,
    tab: options.tab || payload.tab,
  }, options) || Promise.resolve(null);
}

function closeUniverseArchive(reason = "cosmos") {
  learningUniverseArchiveController?.close?.({ reason, restoreFocus: false, notify: false });
}

function refreshUniverseSearch(galaxies) {
  const catalog = { galaxies, materials: cosmosMaterialSources(), questions: getAccessibleQuestions() };
  if (learningCosmosSearch) return learningCosmosSearch.update(catalog);
  learningCosmosSearch = window.ShuliLearningCosmos?.mountSearch?.({
    root: els.learningCosmos,
    ...catalog,
    onOpenResult: async (result) => {
      if (result.kind === "material") {
        if (!cosmosMaterialSources().some(item => String(item.id) === result.materialId)) return;
        return openCosmosMaterial({ routeId: result.routeId, materialIds: [result.materialId] });
      }
      if (result.kind === "question") {
        const question = getAccessibleQuestions().find(item => String(item.id) === result.questionId);
        if (!question) return;
        setPracticeMode("random", { userInitiated: true });
        jumpToPractice(question.course, question.chapter, result.routeId);
        if (!state.filtered.some(item => item.id === question.id)) return;
        state.currentId = question.id;
        renderQuestionList();
        renderQuestion();
        rememberPracticeLocation();
        return;
      }
      const galaxy = learningUniverseGalaxies.find(item => item.id === result.routeId);
      if (!galaxy) return;
      const chapter = result.kind === "chapter" ? galaxy.chapters.find(item => item.id === result.chapterId) : null;
      if (learningCosmosView?.focusGalaxy) return learningCosmosView.focusGalaxy(galaxy.id, chapter?.id);
      return openUniverseArchive({ galaxy, chapter }, { tab: "overview" });
    },
  }) || null;
}

if (typeof window !== "undefined") {
  window.openUniverseResourceBay = async ({ reason = "legacy-route" } = {}) => {
    const deadline = Date.now() + 8_000;
    while (!learningUniverseGalaxies.length && Date.now() < deadline) {
      if (!learningCosmosStarted) setupLearningCosmos();
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const preferredId = state.progress?.currentRouteId;
    const galaxy = learningUniverseGalaxies.find((item) => item.id === preferredId) || learningUniverseGalaxies[0];
    if (!galaxy) return null;
    // Legacy #materials is a direct resource entry point. Focusing the 3D
    // node first also emits an overview archive callback after its animation;
    // on high-DPI/slower devices that callback can race this resources tab
    // request and leave the user in the wrong panel. Open the requested tab
    // atomically and let the archive own the active selection.
    return openUniverseArchive({ galaxy, reason }, { tab: "resources" });
  };
}

function setupLearningCosmos() {
  learningCosmosStarted = true;
  if (!els.learningCosmos || !els.learningCosmosFallback) return;
  els.learningCosmos.classList.remove("is-ready");
  els.learningCosmos.setAttribute("aria-busy", "true");
  els.learningCosmosFallback.hidden = true;
  let viewOptions = null;
  try {
    if (!els.learningCosmosCanvas || !window.ShuliLearningCosmos) return;
    const materials = cosmosMaterialSources();
    const routes = buildCosmosRoutes(routeDefinitions(), materials);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const baseGalaxies = window.ShuliLearningCosmos.buildGalaxyModel(routes, { masteryByChapter: state.progress?.chapterMastery || {} });
    const galaxies = decorateUniverseGalaxies(baseGalaxies);
    learningUniverseGalaxies = galaxies;
    refreshUniverseSearch(galaxies);
    const preferMobileStarfield = window.matchMedia?.("(max-width: 760px)").matches === true;
    if (!preferMobileStarfield && typeof window.ShuliLearningCosmos3D?.createView !== "function") {
      if (!learningCosmosReadyListenerBound) {
        learningCosmosReadyListenerBound = true;
        window.addEventListener("shuli:learning-cosmos-3d-ready", () => {
          learningCosmosReadyListenerBound = false;
          if (learningCosmosStarted && !learningCosmosView) setupLearningCosmos();
        }, { once: true });
      }
      return;
    }
    const currentAction = (payload) => buildCosmosAction(payload, routeDefinitions(), cosmosMaterialSources());
    const callbacks = {
      practice: (payload) => openCosmosPractice(currentAction(payload)),
      material: (payload) => openCosmosMaterial(currentAction(payload)),
      review: (payload) => openCosmosReview(currentAction(payload)),
    };
    viewOptions = {
      root: els.learningCosmos,
      canvas: els.learningCosmosCanvas,
      galaxies,
      elements: {
        root: els.learningCosmos,
        galaxyList: els.learningCosmosGalaxyList,
        chapterList: els.learningCosmosChapterList,
        detail: els.learningCosmosDetail,
        back: els.learningCosmosBack,
        reset: els.learningCosmosReset,
        fallback: els.learningCosmosFallback,
        fallbackList: els.learningCosmosFallbackList,
        legacyFallback: els.learningCosmosLegacyFallback,
        tooltip: els.learningCosmosTooltip,
        actions: els.learningCosmosActions,
        actionLabel: els.learningCosmosActionLabel,
        actionButtons: [...els.learningCosmosActionButtons],
      },
      onOpenPractice: callbacks.practice,
      onOpenMaterial: callbacks.material,
      onOpenReview: callbacks.review,
      onFocusGalaxy: (payload) => openUniverseArchive(payload, { tab: "overview" }),
      onSelectChapter: (payload) => openUniverseArchive(payload, { tab: "overview" }),
      onClearSelection: ({ reason }) => closeUniverseArchive(reason),
      reducedMotion,
      appearance: document.documentElement.dataset.theme === "light" ? "light" : "dark",
    };
    const viewFactory = preferMobileStarfield
      ? window.ShuliMobileStarfield?.createView
      : window.ShuliLearningCosmos3D?.createView;
    if (typeof viewFactory !== "function") throw new Error("No learning cosmos renderer is available.");
    const view = viewFactory(viewOptions);
    if (view) {
      learningCosmosView = view;
      if (state.route === "map") learningCosmosView.resume();
      else learningCosmosView.pause();
      void loadUniverseJournals().then((journals) => {
        if (learningCosmosView !== view) return;
        const decorated = decorateUniverseGalaxies(baseGalaxies, journals);
        learningUniverseGalaxies = decorated;
        view.update?.({ galaxies: decorated });
      });
    }
  } catch (error) {
    learningCosmosView = null;
    if (viewOptions && typeof window.ShuliMobileStarfield?.createView === "function") {
      try {
        const replacementCanvas = viewOptions.canvas.cloneNode(true);
        viewOptions.canvas.replaceWith(replacementCanvas);
        els.learningCosmosCanvas = replacementCanvas;
        viewOptions.canvas = replacementCanvas;
        learningCosmosView = window.ShuliMobileStarfield.createView(viewOptions);
        if (state.route === "map") learningCosmosView.resume?.();
        else learningCosmosView.pause?.();
        console.warn("Three.js learning cosmos initialization failed; using the interactive 2.5D starfield.", error);
        return;
      } catch (mobileError) {
        console.warn("The interactive 2.5D starfield also failed to initialize.", mobileError);
      }
    }
    els.learningCosmos.classList.remove("is-ready", "is-mobile-starfield");
    els.learningCosmos.setAttribute("aria-busy", "false");
    els.learningCosmosFallback.hidden = false;
  }
}

function destroyLearningCosmos() {
  closeUniverseArchive("destroy");
  learningCosmosSearch?.destroy?.();
  learningCosmosSearch = null;
  learningCosmosView?.destroy?.();
  learningCosmosView = null;
  if (els.learningCosmos) els.learningCosmos.classList.remove("is-ready", "is-mobile-starfield");
  if (els.learningCosmosFallback) els.learningCosmosFallback.hidden = true;
}

function refreshLearningCosmos({ recreate = false } = {}) {
  if (!learningCosmosStarted || !els.learningCosmos || !els.learningCosmosFallback || !window.ShuliLearningCosmos) return;
  const materials = cosmosMaterialSources();
  const routes = buildCosmosRoutes(routeDefinitions(), materials);
  const baseGalaxies = window.ShuliLearningCosmos.buildGalaxyModel(routes, { masteryByChapter: state.progress?.chapterMastery || {} });
  const galaxies = decorateUniverseGalaxies(baseGalaxies);
  learningUniverseGalaxies = galaxies;
  refreshUniverseSearch(galaxies);
  if (!recreate && learningCosmosView && typeof learningCosmosView.update === "function") {
    const view = learningCosmosView;
    view.update({ galaxies });
    void loadUniverseJournals().then((journals) => {
      if (learningCosmosView !== view) return;
      const decorated = decorateUniverseGalaxies(baseGalaxies, journals);
      learningUniverseGalaxies = decorated;
      view.update?.({ galaxies: decorated });
    });
    return;
  }
  destroyLearningCosmos();
  setupLearningCosmos();
}

if (typeof window !== "undefined") window.refreshLearningCosmos = refreshLearningCosmos;

function renderAccessState() {
  const loggedIn = isLoggedIn();
  const admin = isAdmin();

  document.body.dataset.role = currentRole();
  els.authButton.textContent = loggedIn ? state.user.email.split("@")[0] : "登录";
  if (loggedIn) {
    const role = document.createElement("span");
    role.className = "account-role";
    role.textContent = `${roleLabel()} · `;
    els.authButton.prepend(role);
  }
  els.authButton.title = els.authButton.textContent;
  els.materialsGate.hidden = loggedIn;
  document.querySelector(".material-layout").hidden = !loggedIn;
  els.practiceGate.hidden = loggedIn;
  document.querySelector(".practice-layout").hidden = !loggedIn;
  els.discussionGate.hidden = loggedIn;
  els.discussionLayout.hidden = !loggedIn;
  if (els.profileGate) els.profileGate.hidden = loggedIn;
  if (els.profileLayout) els.profileLayout.hidden = !loggedIn;
  els.memberNotice.hidden = true;
  els.memberTools.hidden = !loggedIn;
  els.importFile.closest(".import-tools").hidden = !admin;
  if (els.materialAdminPanel) els.materialAdminPanel.hidden = !admin;
  els.membershipLabel.textContent = loggedIn ? roleLabel() : "未登录";
  els.upgradeFromTools.hidden = true;
  renderSelectionStatus();
  setPracticeMode(state.practiceMode);
  renderMaterialsLibrary();

  renderHomeDashboard();
  renderLearningMap();
  renderAuthPanel();
  renderDiscussion();
  renderProfile();
  renderGrowthSurfaces();
  renderStudyToolbox();
}

function bindDynamicAccessButtons() {
  document.querySelectorAll("[data-open-auth]").forEach((button) => {
    button.addEventListener("click", () => openAuthModal());
  });
}

function setupEvents() {
  window.addEventListener("hashchange", handleLocation);
  setupStudyToolbox();
  setupAvatarEditor();
  const practiceLayout = document.querySelector("#practiceView .practice-layout");
  const practiceFilters = document.querySelector("#practiceFilters");
  const practiceIndex = document.querySelector("#practiceQuestionIndex");
  const practiceFiltersToggle = document.querySelector("#practiceFiltersToggle");
  const practiceIndexToggle = document.querySelector("#practiceIndexToggle");
  if (practiceIndex && practiceIndexToggle) {
    practiceIndex.hidden = window.matchMedia("(max-width: 1100px)").matches;
    practiceIndexToggle.setAttribute("aria-expanded", String(!practiceIndex.hidden));
    practiceLayout?.classList.toggle("is-index-hidden", practiceIndex.hidden);
    practiceIndexToggle.addEventListener("click", () => {
      practiceIndex.hidden = !practiceIndex.hidden;
      practiceIndexToggle.setAttribute("aria-expanded", String(!practiceIndex.hidden));
      practiceLayout?.classList.toggle("is-index-hidden", practiceIndex.hidden);
    });
  }
  practiceFiltersToggle?.addEventListener("click", () => {
    if (!practiceFilters) return;
    practiceFilters.hidden = !practiceFilters.hidden;
    practiceFiltersToggle.setAttribute("aria-expanded", String(!practiceFilters.hidden));
    if (!practiceFilters.hidden) els.search.focus();
  });

  els.profileNicknameForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const nickname = normalizeNickname(els.profileNickname?.value);
    state.progress.nickname = nickname;
    if (els.profileNickname) els.profileNickname.value = nickname;
    saveProgress();
    renderHomeDashboard();
    if (els.profileNicknameStatus) {
      els.profileNicknameStatus.textContent = nickname
        ? `昵称已保存：首页会向「${nickname}」问好。`
        : "已恢复使用账号名称问候。";
      els.profileNicknameStatus.dataset.state = "success";
    }
  });

  els.navLinks.forEach((link) => {
    link.addEventListener("click", () => routeTo(link.dataset.routeLink));
  });

  document.querySelectorAll("[data-home-action]").forEach((control) => {
    control.addEventListener("click", (event) => {
      if (event.target.closest("a[href^='material-reader.html']")) return;
      const action = control.dataset.homeAction;
      if (action === "review") {
        state.onlyBookmarks = true;
        setPracticeMode("bookmarks", { userInitiated: true });
        routeTo("practice");
      } else if (action === "materials") {
        routeTo("materials");
      } else {
        routeTo(state.progress.currentRouteId ? "practice" : "map");
      }
    });
  });

  [els.search, els.course, els.chapter, els.difficulty].forEach((control) => {
    const eventName = control.tagName === "SELECT" ? "change" : "input";
    control.addEventListener(eventName, () => {
      state.cosmosPracticeFilter = null;
      state.cosmosReviewActive = false;
      state.cosmosReviewIds = [];
      if (control === els.course) refreshChapterOptions();
      applyFilters({ announce: true });
    });
  });

  els.reset.addEventListener("click", () => {
    els.search.value = "";
    els.course.value = "all";
    refreshChapterOptions();
    els.chapter.value = "all";
    els.difficulty.value = "all";
    state.onlyBookmarks = false;
    state.cosmosPracticeFilter = null;
    state.cosmosReviewActive = false;
    state.cosmosReviewIds = [];
    els.bookmarkToggle.textContent = "只看收藏";
    applyFilters({ announce: true });
  });

  els.bookmarkToggle.addEventListener("click", () => {
    state.cosmosPracticeFilter = null;
    state.cosmosReviewActive = false;
    state.cosmosReviewIds = [];
    state.onlyBookmarks = !state.onlyBookmarks;
    els.bookmarkToggle.textContent = state.onlyBookmarks ? "查看全部" : "只看收藏";
    applyFilters({ announce: true });
  });

  els.importFile.addEventListener("change", () => handleImportFile(els.importFile.files[0]));
  els.downloadTemplate.addEventListener("click", downloadCsvTemplate);
  els.exportQuestions.addEventListener("click", exportExBook);
  els.printQuestionBook?.addEventListener("click", openPrintableQuestionBook);
  els.exportWordBook?.addEventListener("click", exportWordQuestionBook);
  els.startRandomPractice.addEventListener("click", startRandomPractice);
  els.startTimedTraining?.addEventListener("click", startTimedTraining);
  els.finishTimedTraining?.addEventListener("click", () => finishTimedTraining(false));
  els.practiceModeButtons?.forEach((button) => {
    button.addEventListener("click", () => {
      state.cosmosReviewActive = false;
      state.cosmosReviewIds = [];
      setPracticeMode(button.dataset.practiceMode, { userInitiated: true });
    });
  });
  if (els.practiceControlToggle) els.practiceControlToggle.setAttribute("aria-expanded", "false");
  if (els.practiceControlPanel) els.practiceControlPanel.hidden = true;
  function closePracticeMenu() {
    if (!els.practiceControlPanel || els.practiceControlPanel.hidden) return;
    els.practiceControlPanel.hidden = true;
    els.practiceControlToggle?.setAttribute("aria-expanded", "false");
  }
  document.addEventListener("pointerdown", event => {
    if (!event.target.closest("[data-practice-control]")) closePracticeMenu();
  });
  document.addEventListener("focusin", event => {
    if (!event.target.closest("[data-practice-control]")) closePracticeMenu();
  });
  els.practiceControlToggle?.addEventListener("click", () => {
    if (!els.practiceControlPanel) return;
    const expanded = els.practiceControlToggle.getAttribute("aria-expanded") === "true";
    els.practiceControlToggle.setAttribute("aria-expanded", String(!expanded));
    els.practiceControlPanel.hidden = expanded;
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !els.practiceControlPanel || els.practiceControlPanel.hidden) return;
    els.practiceControlPanel.hidden = true;
    els.practiceControlToggle?.setAttribute("aria-expanded", "false");
    els.practiceControlToggle?.focus();
  });
  els.selectAllVisible.addEventListener("click", selectAllVisibleQuestions);
  els.clearSelection.addEventListener("click", clearSelectedQuestions);
  els.clearImported.addEventListener("click", clearImportedQuestions);
  [els.discussionSearch, els.discussionCourseFilter, els.discussionStatusFilter].forEach((control) => {
    const eventName = control.tagName === "SELECT" ? "change" : "input";
    control.addEventListener(eventName, renderDiscussion);
  });
  els.clearDiscussionFocus.addEventListener("click", () => {
    state.discussionFocusId = null;
    renderDiscussion();
  });
  [els.communityTopicSearch, els.communityTopicCategory, els.communityTopicSort].filter(Boolean).forEach((control) => {
    control.addEventListener(control.tagName === "INPUT" ? "input" : "change", renderCommunityRanking);
  });
  els.communityTopicForm?.addEventListener("submit", submitCommunityTopic);
  els.communityRankingList?.addEventListener("click", (event) => {
    const card = event.target.closest("[data-topic-id]");
    const vote = event.target.closest("[data-topic-vote]");
    const reply = event.target.closest("[data-topic-reply]");
    if (vote && card) void voteCommunityTopic(card.dataset.topicId, vote.dataset.topicVote).catch((error) => setCommunityTopicStatus(error.message, "error"));
    if (reply && card) {
      const form = card.querySelector("[data-topic-comment-form]");
      if (form) {
        form.elements.parentId.value = reply.dataset.topicReply;
        form.elements.content.placeholder = "回复这条评论";
        form.elements.content.focus();
      }
    }
  });
  els.communityRankingList?.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-topic-comment-form]");
    const card = form?.closest("[data-topic-id]");
    if (!form || !card) return;
    event.preventDefault();
    void commentCommunityTopic(card.dataset.topicId, { content: form.elements.content.value, parentId: form.elements.parentId.value }, form)
      .catch((error) => setCommunityTopicStatus(error.message, "error"));
  });
  els.materialSearch?.addEventListener("input", renderMaterialsLibrary);
  els.materialTrackChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      els.materialTrackChips.forEach((item) => item.classList.toggle("is-active", item === chip));
      els.materialCourseChips.forEach((item) => item.classList.toggle("is-active", item.dataset.materialCourse === "all"));
      renderMaterialsLibrary();
    });
  });
  els.materialCourseChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      els.materialCourseChips.forEach((item) => item.classList.toggle("is-active", item === chip));
      renderMaterialsLibrary();
    });
  });
  els.addBookLink?.addEventListener("click", addBookFromForm);
  els.materialSubmissionForm?.addEventListener("submit", submitMaterial);
  els.cancelMaterialEdit?.addEventListener("click", () => {
    clearMaterialSubmissionForm();
    setMaterialSubmissionStatus("已取消编辑。", "neutral");
  });
  els.materialMarkdownImport?.addEventListener("change", () => {
    const file = els.materialMarkdownImport.files?.[0];
    if (!file || !els.materialAdminStatus) return;
    els.materialAdminStatus.textContent = `已选择 ${file.name}。Markdown 解析接口已预留，下一步可以把它转换为在线资料 JSON。`;
  });
  els.authButton.addEventListener("click", () => openAuthModal());
  els.authClose.addEventListener("click", closeAuthModal);
  els.authModal.addEventListener("click", (event) => {
    if (event.target === els.authModal) closeAuthModal();
  });
  els.authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (accountAccess.busy) return;
    const code = accountAccess.registration ? els.authForm.querySelector("#authInviteCode").value.trim() : null;
    accountAccess.busy = true;
    setAuthStatus(code === null ? "正在登录…" : "正在注册…");
    try {
      if (await loginUser(els.authEmail.value, els.authPassword.value, code)) {
        renderAccessState();
        refreshLearningCosmos({ recreate: true });
        refreshFilterOptions();
        applyFilters();
        window.refreshBountyBoard?.();
        closeAuthModal();
        consumeLoginReturnTo();
      }
    } finally { accountAccess.busy = false; }
  });
  els.issueAccounts?.addEventListener("click", issueAccountsFromBatch);
  els.accountUpgrade.addEventListener("click", upgradeMembership);
  els.accountLogout.addEventListener("click", logoutUser);
  els.upgradeFromTools.addEventListener("click", upgradeMembership);
  document.querySelectorAll("[data-upgrade-inline]").forEach((button) => {
    button.addEventListener("click", upgradeMembership);
  });
  document.querySelectorAll("[data-open-auth]").forEach((button) => {
    button.addEventListener("click", () => openAuthModal());
  });

  document.querySelectorAll("[data-warp-link]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      startWarpToPractice();
    });
  });

  document.querySelectorAll("[data-jump-course]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      jumpToPractice(link.dataset.jumpCourse, link.dataset.jumpChapter);
    });
  });
}

function handleLocation() {
  const hash = location.hash.slice(1);
  const register = hash === "register" || hash.startsWith("register?");
  const code = register ? new URLSearchParams(hash.split("?")[1] || "").get("code") || "" : null;
  const login = hash === "login";
  routeTo(register || login ? "home" : hash);
  if (register && isLoggedIn()) openAuthModal("你已登录。若要注册其他账号，请先退出。");
  else if (register) openAuthModal("", code);
  else if (login && !isLoggedIn()) openAuthModal(location.search.includes("returnTo=") ? "登录后将返回刚才的资料。" : "");
}

async function init() {
  try {
    await loadBuiltinMaterialCatalog();
    await refreshRemoteSession();
    await refreshRemoteProgress();
    baseQuestions = await loadBaseQuestions();
    customQuestions = USE_API ? [] : loadCustomQuestions();
    await refreshRemoteDiscussions();
    await refreshRemoteCommunityReviews();
    await refreshRemoteBooks();
    await refreshRemoteMaterials();
    rebuildQuestionSet();
    setupEvents();
    setImportStatus(USE_API ? "可上传 CSV/JSON。导入内容会保存到服务器。" : "可上传 CSV/JSON。导入内容会先保存在当前浏览器。");
    renderAccessState();
    setupLearningCosmos();
    handleLocation();
  } catch (error) {
    questions = [];
    setupEvents();
    setImportStatus(error.message || "题库加载失败。", "error");
    render();
  }
}

init();
