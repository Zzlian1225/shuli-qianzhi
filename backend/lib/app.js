const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createHash, randomUUID } = require("node:crypto");

const { buildExBookExport } = require("./exbook");
const { loadBaseQuestions, mergeQuestions, validateQuestion } = require("./content");
const { hashPassword, verifyPassword } = require("./password");
const { prepareDrawings, removeDrawings } = require("./solution-drawings");
const { JsonStore } = require("./json-store");
const { createRegistrationInvitations, readAccounts } = require("./registration-invitations");
const { signSession, verifySession } = require("./session-token");
const { deriveTrustLevel, canExportQuestions, createExportAuditEntry } = require("./trust");
const {
  closeMagicNotebookDatabase,
  magicNotebookDatabaseHealth,
  openMagicNotebookDatabase,
} = require("./magic-notebook/database");
const { createMagicNotebookRouter } = require("./magic-notebook/router");
const { createMagicNotebookAiClient } = require("./magic-notebook/ai-client");
const {
  openWorkbenchProjectsDatabase,
  closeWorkbenchProjectsDatabase,
  createWorkbenchProjectsRouter,
} = require("./workbench-projects");
const {
  closeFocusDatabase,
  focusDatabaseHealth,
  openFocusDatabase,
} = require("./focus/database");
const { applyFocusSync } = require("./focus/sync");
const {
  closeReaderRecordsDatabase,
  createReaderRecordsRepository,
  openReaderRecordsDatabase,
  readerRecordsDatabaseHealth,
} = require("./reader-records");
const {
  closeReaderDiscussionsDatabase,
  createReaderDiscussionsRepository,
  openReaderDiscussionsDatabase,
  readerDiscussionsDatabaseHealth,
  readDiscussionQuery,
} = require("./reader-discussions");
const {
  stableCommunityNickname,
  moderateCommunityText,
  validateCommunityReview,
  publicCommunityReview,
  DEFAULT_COMMUNITY_TOPICS,
  validateCommunityTopic,
  validateCommunityTopicVote,
  validateCommunityTopicComment,
  publicCommunityTopic,
} = require("../../community-reviews");

const DEFAULT_SESSION_TTL = 60 * 60 * 24 * 7;

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

async function readJson(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  return size ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function publicUser(user) {
  const stats = user.stats && typeof user.stats === "object" ? user.stats : {};
  return {
    email: user.email,
    role: user.role === "admin" ? "admin" : "user",
    level: user.level || (user.role === "admin" ? "宗主" : "弟子"),
    stats: {
      answered: Number(stats.answered || 0),
      correct: Number(stats.correct || 0),
      approvedSolutions: Number(stats.approvedSolutions || 0),
      contributions: Number(stats.contributions || 0),
    },
  };
}

function tokenFor(user, sessionSecret) {
  return signSession(publicUser(user), sessionSecret, DEFAULT_SESSION_TTL);
}

function findUser(store, email) {
  return store.read("users", []).find((user) => user.email === email);
}

function cleanProgress(input) {
  const progress = input && typeof input === "object" ? input : {};
  const answered = progress.answered && typeof progress.answered === "object" ? progress.answered : {};
  const bookmarks = Array.isArray(progress.bookmarks) ? progress.bookmarks.map(String).filter(Boolean) : [];
  const materialBookmarks = Array.isArray(progress.materialBookmarks)
    ? progress.materialBookmarks.map(String).filter(Boolean)
    : [];
  const recentMaterials = Array.isArray(progress.recentMaterials)
    ? progress.recentMaterials.map((value) => String(value).trim()).filter(Boolean).slice(0, 20)
    : [];
  const currentRouteId = String(progress.currentRouteId || "").trim().slice(0, 100);
  const nickname = Array.from(String(progress.nickname || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .replace(/\s+/g, " ")).slice(0, 12).join("");
  const workspaceSource = progress.workspace && typeof progress.workspace === "object" ? progress.workspace : {};
  const avatarValue = String(workspaceSource.avatar?.value || "").trim().slice(0, 280000);
  const avatar = workspaceSource.avatar?.kind === "image" && /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(avatarValue)
    ? { kind: "image", value: avatarValue }
    : { kind: "default", value: "" };
  const cleanText = (value, maxLength) => String(value ?? "").trim().slice(0, maxLength);
  const workspace = {
    avatar,
    notes: (Array.isArray(workspaceSource.notes) ? workspaceSource.notes : []).slice(0, 80).map((note, index) => ({
      id: cleanText(note?.id, 80) || `note-${index}`,
      title: cleanText(note?.title, 80),
      body: cleanText(note?.body, 800),
      subjectId: cleanText(note?.subjectId, 128),
      courseId: cleanText(note?.courseId, 128),
      course: cleanText(note?.course, 80),
      chapterId: cleanText(note?.chapterId, 128),
      chapter: cleanText(note?.chapter, 80),
      tags: [...new Set((Array.isArray(note?.tags) ? note.tags : [])
        .map((tag) => cleanText(tag, 40))
        .filter(Boolean))].slice(0, 12),
      updatedAt: Math.max(0, Number(note?.updatedAt) || 0),
    })).filter((note) => note.title || note.body),
    cards: (Array.isArray(workspaceSource.cards) ? workspaceSource.cards : []).slice(0, 120).map((card, index) => ({
      id: cleanText(card?.id, 80) || `card-${index}`,
      front: cleanText(card?.front, 300),
      back: cleanText(card?.back, 600),
      dueAt: Math.max(0, Number(card?.dueAt) || 0),
      intervalDays: Math.max(0, Math.min(3650, Number(card?.intervalDays) || 0)),
      repetitions: Math.max(0, Math.min(999, Math.trunc(Number(card?.repetitions) || 0))),
      updatedAt: Math.max(0, Number(card?.updatedAt) || 0),
    })).filter((card) => card.front || card.back),
  };
  return {
    answered,
    bookmarks: [...new Set(bookmarks)],
    materialBookmarks: [...new Set(materialBookmarks)],
    recentMaterials: [...new Set(recentMaterials)],
    currentRouteId,
    nickname,
    workspace,
  };
}

function readUserProgress(store, email) {
  const progressByUser = store.read("progress", {});
  return cleanProgress(progressByUser[email]);
}

function writeUserProgress(store, email, progress) {
  const progressByUser = store.read("progress", {});
  const next = { ...progressByUser, [email]: cleanProgress(progress) };
  store.write("progress", next);
  return next[email];
}

function approvedContributionCount(store, email) {
  const materials = store.read("materials", []).filter((item) => item.authorEmail === email && item.status === "approved");
  const discussions = store.read("discussions", []).filter((item) => item.authorEmail === email && item.status === "approved");
  return materials.length + discussions.length;
}

function publicDiscussion(item, user) {
  const { authorEmail, reviewerEmail, ...safeItem } = item;
  const replies = (Array.isArray(item.replies) ? item.replies : [])
    .filter((reply) => user.role === "admin" || reply.status === "approved" || reply.authorEmail === user.email)
    .map(({ authorEmail, reviewerEmail, ...reply }) => reply);
  return {
    ...safeItem,
    isMine: item.authorEmail === user.email,
    nickname: item.nickname || stableCommunityNickname(item.authorEmail),
    replies,
  };
}

function accountAgeDays(store, user) {
  if (user.role === "admin") return 3650;
  const stored = findUser(store, user.email);
  const createdAt = new Date(stored?.createdAt || 0).getTime();
  return createdAt ? Math.max(0, Math.floor((Date.now() - createdAt) / 86400000)) : 0;
}

function communityTrustLevel(store, user) {
  if (user.role === "admin") return "trusted";
  return deriveTrustLevel({
    role: user.role,
    accountAgeDays: accountAgeDays(store, user),
    approvedContributions: approvedContributionCount(store, user.email),
  });
}

function hasVerifiedCommunityExperience(store, contentDir, user, review) {
  if (user.role === "admin") return true;
  const progress = readUserProgress(store, user.email);
  if (review.objectType === "course") {
    const questions = mergeQuestions(loadBaseQuestions(contentDir), store.read("custom-questions", []));
    return questions.some(
      (question) => question.course === review.objectName && progress.answered?.[String(question.id)],
    );
  }
  if (review.objectType === "book") {
    return progress.materialBookmarks.includes(review.objectId) || progress.recentMaterials.includes(review.objectId);
  }
  if (review.objectType === "project") {
    return store.read("materials", []).some(
      (material) => material.id === review.objectId && material.authorEmail === user.email && material.status === "approved",
    );
  }
  return false;
}

function cleanQuestionId(id) {
  if (typeof id === "string") return id.trim();
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return "";
}

function resolveExportQuestionIds(questionIds, questions) {
  const availableIds = new Set(questions.map((question) => cleanQuestionId(question.id)).filter(Boolean));
  const resolvedIds = [];
  const seenIds = new Set();
  if (!Array.isArray(questionIds)) return resolvedIds;

  for (const questionId of questionIds) {
    const id = cleanQuestionId(questionId);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    if (availableIds.has(id)) resolvedIds.push(id);
  }

  return resolvedIds;
}

function validateBook(input) {
  const book = input && typeof input === "object" ? input : {};
  const title = String(book.title || "").trim();
  const course = String(book.course || "").trim();
  const url = String(book.url || "").trim();
  if (!title) throw new Error("Book title is required.");
  if (!course) throw new Error("Book course is required.");
  if (!/^https:\/\/pan\.baidu\.com\//.test(url)) {
    throw new Error("Book URL must be a Baidu Netdisk HTTPS link.");
  }
  return {
    id: String(book.id || `book-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    title,
    course,
    url,
    note: String(book.note || "站长推荐").trim(),
    createdAt: book.createdAt || new Date().toISOString(),
  };
}

function cleanTags(tags) {
  const raw = Array.isArray(tags) ? tags : String(tags || "").split(/[|,，、]/);
  return [...new Set(raw.map((tag) => String(tag).trim()).filter(Boolean))].slice(0, 12);
}

function validateMaterialSubmission(input, user, existing = {}) {
  const material = input && typeof input === "object" ? input : {};
  const title = String(material.title || "").trim();
  const summary = String(material.summary || "").trim();
  const track = String(material.track || "").trim() || "undergraduate";
  const course = String(material.course || "").trim();
  const authorName = String(material.authorName || "").trim();
  const content = String(material.content || "").trim();
  if (title.length < 4) throw new Error("Material title must be at least 4 characters.");
  if (summary.length < 8) throw new Error("Material summary must be at least 8 characters.");
  if (!course) throw new Error("Material course is required.");
  if (!authorName) throw new Error("Material author is required.");
  if (content.length < 20) throw new Error("Material content must be at least 20 characters.");
  if (Buffer.byteLength(content, "utf8") > 1024 * 1024) throw new Error("Material content is too large.");
  const metadataText = (key, limit, fallback = "") => {
    const value = String(material[key] ?? existing[key] ?? fallback).trim();
    if (value.length > limit) throw new Error(`Material ${key} is too long.`);
    return value;
  };
  const order = Number(material.order ?? existing.order ?? 0);
  if (!Number.isSafeInteger(order) || order < 0 || order > 1000000) throw new Error("Material order must be an integer between 0 and 1000000.");
  const now = new Date().toISOString();
  return {
    ...existing,
    id: String(existing.id || `material-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    title,
    summary,
    track,
    course,
    schemaVersion: 2,
    chapter: metadataText("chapter", 120, "综合"),
    book: metadataText("book", 160),
    type: metadataText("type", 60, "Markdown 笔记"),
    sourceAttribution: metadataText("sourceAttribution", 500),
    editorialStatus: metadataText("editorialStatus", 60, "draft"),
    order,
    sourceType: "community",
    authorName,
    authorEmail: existing.authorEmail || user.email,
    authorRole: existing.authorRole || user.role,
    tags: cleanTags(material.tags),
    content,
    status: existing.status === "approved" && user.role === "admin" ? "approved" : "pending",
    createdAt: existing.createdAt || now,
    updatedAt: now,
    reviewedAt: existing.reviewedAt || null,
    reviewerEmail: existing.reviewerEmail || null,
    rejectReason: "",
  };
}

// Keep attachments and answer bodies out of the browse response.
function boardEntry(item, user, detail = false) {
  const answers = Array.isArray(item.answers) ? item.answers : [];
  const { id, title, course, category, content, reward, status, createdAt, updatedAt, reviewedAt } = item;
  const entry = {
    id, title, course, category, content, reward, status, createdAt, updatedAt, reviewedAt,
    isMine: item.authorEmail === user.email, hasImage: Boolean(item.imageData), answerCount: answers.length,
  };
  if (detail) Object.assign(entry, {
    nickname: stableCommunityNickname(item.authorEmail),
    imageData: item.imageData,
    acceptedAnswerId: item.acceptedAnswerId,
    answers: answers.map(a => ({
      id: a.id, content: a.content, createdAt: a.createdAt, acceptedAt: a.acceptedAt,
      nickname: stableCommunityNickname(a.authorEmail), isMine: a.authorEmail === user.email,
    })),
  });
  return entry;
}

function validateBounty(input, user) {
  const bounty = input && typeof input === "object" ? input : {};
  const title = String(bounty.title || "").trim();
  const course = String(bounty.course || "").trim();
  const content = String(bounty.content || "").trim();
  const reward = String(bounty.reward || "").trim();
  const imageData = String(bounty.imageData || "").trim();
  const category = String(bounty.category || "").trim();
  if (category && !["思路提示", "完整解答", "证明推导", "纠错答疑", "资料求助", "其他"].includes(category)) throw new Error("请选择有效的悬赏分区。");
  if (title.length < 4) throw new Error("Bounty title must be at least 4 characters.");
  if (!course) throw new Error("Bounty course is required.");
  if (content.length < 10) throw new Error("Bounty content must be at least 10 characters.");
  if (imageData && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imageData)) {
    throw new Error("Bounty image must be a PNG, JPEG, or WEBP data URL.");
  }
  if (imageData.length > 4 * Math.ceil(850 * 1024 / 3) + 32) throw new Error("Bounty image is too large.");
  const now = new Date().toISOString();
  return {
    id: "bounty-" + randomUUID(),
    category,
    title,
    course,
    content,
    reward: reward || category || "求完整思路",
    imageData,
    authorEmail: user.email,
    authorRole: user.role,
    status: "open",
    answers: [],
    acceptedAnswerId: "",
    createdAt: now,
    reviewedAt: null,
    reviewedBy: null,
  };
}

function validateBountyAnswer(input, user) {
  const answer = input && typeof input === "object" ? input : {};
  const content = String(answer.content || "").trim();
  if (content.length < 10) throw new Error("Answer content must be at least 10 characters.");
  if (Buffer.byteLength(content, "utf8") > 512 * 1024) throw new Error("Answer content is too large.");
  const now = new Date().toISOString();
  return {
    id: `answer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    content,
    authorEmail: user.email,
    authorRole: user.role,
    createdAt: now,
    acceptedAt: null,
    acceptedBy: null,
  };
}

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}

function authenticate(req, sessionSecret) {
  const token = getBearerToken(req);
  if (!token) return null;
  try {
    return verifySession(token, sessionSecret);
  } catch {
    return null;
  }
}

function requireUser(req, res, sessionSecret) {
  const user = authenticate(req, sessionSecret);
  if (!user) {
    sendError(res, 401, "Login required.");
    return null;
  }
  return user;
}

function requireAdmin(req, res, sessionSecret) {
  const user = requireUser(req, res, sessionSecret);
  if (!user) return null;
  if (user.role !== "admin") {
    sendError(res, 403, "Admin permission required.");
    return null;
  }
  return user;
}

function createApp(options = {}) {
  const dataDir = options.dataDir || process.env.SHULI_DATA_DIR || "server-data";
  const contentDir = options.contentDir || process.env.SHULI_CONTENT_DIR || process.cwd();
  const sessionSecret = options.sessionSecret || process.env.SHULI_SESSION_SECRET || require("node:crypto").randomBytes(32).toString("hex");
  const adminEmail = normalizeEmail(options.adminEmail || process.env.SHULI_ADMIN_EMAIL || "");
  const adminPassword = options.adminPassword || process.env.SHULI_ADMIN_PASSWORD || "";
  const store = new JsonStore(dataDir);
  const registration = createRegistrationInvitations({
    store, adminEmail, sessionSecret, readJson, sendJson, requireUser, requireAdmin,
    now: options.now, loginResult: user => ({user:publicUser(user), token:tokenFor(user,sessionSecret)}),
  });
  const configuredMagicPath = options.magicNotebookDatabasePath
    || process.env.SHULI_MAGIC_NOTEBOOK_DB
    || path.join(dataDir, "magic-notebook.sqlite");
  const magicPath = path.resolve(configuredMagicPath);
  const ownsMagicNotebookDatabase = !options.magicNotebookDatabase;
  const magicNotebookDatabase = options.magicNotebookDatabase || openMagicNotebookDatabase({
    dataDir: path.dirname(magicPath),
    filename: path.basename(magicPath),
  });
  const configuredFocusPath = options.focusDatabasePath
    || process.env.SHULI_FOCUS_DB
    || path.join(dataDir, "focus.sqlite");
  const focusPath = path.resolve(configuredFocusPath);
  const ownsFocusDatabase = !options.focusDatabase;
  let focusDatabase;
  try {
    focusDatabase = options.focusDatabase || openFocusDatabase({
      dataDir: path.dirname(focusPath),
      filename: path.basename(focusPath),
    });
  } catch (error) {
    if (ownsMagicNotebookDatabase) closeMagicNotebookDatabase(magicNotebookDatabase);
    throw error;
  }
  const configuredReaderPath = options.readerDatabasePath
    || process.env.SHULI_READER_DB
    || path.join(dataDir, "reader.sqlite");
  const readerPath = path.resolve(configuredReaderPath);
  const ownsReaderDatabase = !options.readerDatabase;
  let readerDatabase;
  try {
    readerDatabase = options.readerDatabase || openReaderRecordsDatabase({
      dataDir: path.resolve(dataDir),
      filename: readerPath,
    });
  } catch (error) {
    if (ownsMagicNotebookDatabase) closeMagicNotebookDatabase(magicNotebookDatabase);
    if (ownsFocusDatabase) closeFocusDatabase(focusDatabase);
    throw error;
  }
  const configuredDiscussionsPath = options.readerDiscussionsDatabasePath
    || process.env.SHULI_READER_DISCUSSIONS_DB
    || path.join(dataDir, "reader-discussions.sqlite");
  const ownsReaderDiscussionsDatabase = !options.readerDiscussionsDatabase;
  let readerDiscussionsDatabase;
  try {
    readerDiscussionsDatabase = options.readerDiscussionsDatabase || openReaderDiscussionsDatabase({
      dataDir: path.resolve(dataDir), filename: path.resolve(configuredDiscussionsPath),
    });
  } catch (error) {
    if (ownsMagicNotebookDatabase) closeMagicNotebookDatabase(magicNotebookDatabase);
    if (ownsFocusDatabase) closeFocusDatabase(focusDatabase);
    if (ownsReaderDatabase) closeReaderRecordsDatabase(readerDatabase);
    throw error;
  }
  const ownsWorkbenchProjectsDatabase = !options.workbenchProjectsDatabase;
  let workbenchProjectsDatabase;
  try {
    workbenchProjectsDatabase = options.workbenchProjectsDatabase || openWorkbenchProjectsDatabase({ dataDir: path.resolve(dataDir) });
  } catch (error) {
    if (ownsMagicNotebookDatabase) closeMagicNotebookDatabase(magicNotebookDatabase);
    if (ownsFocusDatabase) closeFocusDatabase(focusDatabase);
    if (ownsReaderDatabase) closeReaderRecordsDatabase(readerDatabase);
    if (ownsReaderDiscussionsDatabase) closeReaderDiscussionsDatabase(readerDiscussionsDatabase);
    throw error;
  }
  const workbenchProjectsRouter = createWorkbenchProjectsRouter({
    database: workbenchProjectsDatabase,
    isKnownUser: email => email === adminEmail || Boolean(findUser(store, email)),
    clock: options.clock,
  });
  const magicAiClient = options.disableExternalAi ? null : options.magicAiClient || (String(process.env.AI_PROVIDER || "").trim() && String(process.env.AI_API_KEY || "").trim()
    ? createMagicNotebookAiClient({ env: options.aiEnv || process.env, fetchImpl: options.aiFetch || globalThis.fetch })
    : null);
  const magicNotebookRouter = createMagicNotebookRouter({
    database: magicNotebookDatabase,
    aiClient: magicAiClient,
    clock: options.clock,
    randomUUID: options.randomUUID,
  });
  let builtInMaterialIdsPromise;
  const builtInReaderMaterialIds = () => {
    if (!builtInMaterialIdsPromise) {
      builtInMaterialIdsPromise = import(pathToFileURL(path.join(contentDir, "src/materials/catalog.mjs")).href)
        .then(({ BUILTIN_MATERIAL_CATALOG }) => new Set((BUILTIN_MATERIAL_CATALOG || []).map((item) => String(item.id))))
        .catch(() => new Set());
    }
    return builtInMaterialIdsPromise;
  };
  const isVisibleReaderMaterial = async (materialId, user) => {
    if ((await builtInReaderMaterialIds()).has(materialId)) return true;
    const material = store.read("materials", []).find((item) => item.id === materialId);
    return Boolean(material && (user.role === "admin" || material.status === "approved" || (material.authorEmail === user.email && material.status !== "hidden")));
  };
  const canDiscussReaderMaterial = async materialId => {
    if ((await builtInReaderMaterialIds()).has(materialId)) return true;
    return store.read("materials", []).some(material => material.id === materialId && material.status === "approved");
  };
  const app = async function app(req, res) {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const method = req.method || "GET";

      if (method === "GET" && url.pathname === "/api/health") {
        sendJson(res, 200, {
          ok: true,
          service: "shuli-qianzhi-api",
          registration: "invite-only",
          magicNotebook: magicNotebookDatabaseHealth(magicNotebookDatabase),
          focus: focusDatabaseHealth(focusDatabase),
          reader: readerRecordsDatabaseHealth(readerDatabase),
          readerDiscussions: readerDiscussionsDatabaseHealth(readerDiscussionsDatabase),
          workbench: { ok: workbenchProjectsDatabase.prepare(
            "SELECT count(*) AS tables FROM sqlite_schema WHERE type='table' AND name IN ('workbench_projects','workbench_members','workbench_invitations')"
          ).get().tables === 3 && workbenchProjectsDatabase.prepare("PRAGMA user_version").get().user_version === 1 },
        });
        return;
      }

      if (registration.matches(url.pathname)) {
        await registration.handle(req, res, { method, url });
        return;
      }

      if (method === "POST" && url.pathname === "/api/admin/accounts/batch") {
        const admin = requireAdmin(req, res, sessionSecret);
        if (!admin) return;
        const input = await readJson(req, 1024 * 1024);
        const accounts = Array.isArray(input.accounts) ? input.accounts : [];
        if (!accounts.length) {
          sendError(res, 400, "At least one account is required.");
          return;
        }
        if (accounts.length > 200) {
          sendError(res, 400, "A single batch can issue at most 200 accounts.");
          return;
        }

        const now = new Date().toISOString();
        const prepared = [];
        for (const [index, account] of accounts.entries()) {
          const email = normalizeEmail(account.email);
          const password = String(account.password || "");
          if (!email || !email.includes("@")) {
            sendError(res, 400, `Account ${index + 1} has an invalid email.`);
            return;
          }
          if (adminEmail && email === adminEmail) {
            sendError(res, 400, `Account ${index + 1} uses the reserved admin email.`);
            return;
          }
          if (password.length < 6) {
            sendError(res, 400, `Account ${index + 1} password must be at least 6 characters.`);
            return;
          }

          prepared.push({ email, role:account.role, passwordHash:await hashPassword(password) });
        }

        // Merge into the latest accounts after all asynchronous hashing has finished.
        const byEmail = new Map(readAccounts(store).map(user => [user.email, user]));
        let created = 0;
        let updated = 0;
        for (const account of prepared) {
          const {email,passwordHash} = account;
          const existing = byEmail.get(email);
          byEmail.set(email, {
            ...(existing || {}),
            email,
            role: account.role === "admin" ? "admin" : "user",
            level: existing?.level || "弟子",
            stats: existing?.stats || { answered: 0, correct: 0, approvedSolutions: 0, contributions: 0 },
            passwordHash,
            createdAt: existing?.createdAt || now,
            issuedAt: now,
            issuedBy: admin.email,
          });
          if (existing) {
            updated += 1;
          } else {
            created += 1;
          }
        }

        const nextUsers = [...byEmail.values()].sort((a, b) => a.email.localeCompare(b.email));
        store.write("users", nextUsers);
        sendJson(res, 200, { created, updated, totalUsers: nextUsers.length, users: nextUsers.map(publicUser) });
        return;
      }

      if (method === "POST" && url.pathname === "/api/auth/login") {
        const input = await readJson(req);
        const email = normalizeEmail(input.email);
        if (adminEmail && adminPassword && email === adminEmail && input.password === adminPassword) {
          const admin = { email, role: "admin" };
          sendJson(res, 200, { user: admin, token: tokenFor(admin, sessionSecret) });
          return;
        }
        const user = findUser(store, email);
        if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
          sendError(res, 401, "Email or password is incorrect.");
          return;
        }
        sendJson(res, 200, { user: publicUser(user), token: tokenFor(user, sessionSecret) });
        return;
      }

      if (method === "GET" && url.pathname === "/api/auth/me") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        sendJson(res, 200, { user: publicUser(user) });
        return;
      }

      if (method === "POST" && url.pathname === "/api/focus/sync") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 1024 * 1024);
        const result = applyFocusSync(focusDatabase, user.email, input, { now: options.now || Date.now });
        sendJson(res, 200, result);
        return;
      }

      if (workbenchProjectsRouter.matches(url.pathname)) {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        await workbenchProjectsRouter.handle(req, res, { url, method, user });
        return;
      }

      if (magicNotebookRouter.matches(url.pathname)) {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        await magicNotebookRouter.handle(req, res, { url, method, user });
        return;
      }

      if (/^\/api\/(?:journals|journal-assets|personal-assets|source-documents|ocr)(?:\/|$)/.test(url.pathname)) {
        sendJson(res, 410, {
          error: "The legacy journal service has been permanently retired.",
          replacement: "/api/magic-notebooks",
        });
        return;
      }

      // Private teaching figures live outside the static web root. No paths or
      // account tokens are embedded in the question list or image URLs.
      const figure = url.pathname.match(/^\/api\/question-figures\/((?:cf-[a-f0-9]{16}\.png|qb-[a-f0-9]{16}\.jpg))$/);
      if (method === "GET" && figure) {
        if (!requireUser(req, res, sessionSecret)) return;
        const file = path.join(contentDir, "materials", "question-bank", "figures", figure[1]);
        try {
          const bytes = await require("node:fs/promises").readFile(file);
          res.writeHead(200, {
            "Content-Type": file.endsWith(".png") ? "image/png" : "image/jpeg",
            "Content-Length": bytes.length,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end(bytes);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          sendError(res, 404, "题图不存在。");
        }
        return;
      }

      if (method === "GET" && url.pathname === "/api/questions") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const questions = mergeQuestions(loadBaseQuestions(contentDir), store.read("custom-questions", []));
        sendJson(res, 200, { questions });
        return;
      }

      if (method === "GET" && url.pathname === "/api/progress") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        sendJson(res, 200, { progress: readUserProgress(store, user.email) });
        return;
      }

      if (method === "PUT" && url.pathname === "/api/progress") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 1024 * 1024);
        const progress = writeUserProgress(store, user.email, input.progress);
        sendJson(res, 200, { progress });
        return;
      }

      if (method === "GET" && url.pathname === "/api/materials") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const materials = store.read("materials", []).filter((item) => {
          if (user.role === "admin") return true;
          if (item.status === "approved") return true;
          return item.authorEmail === user.email && item.status !== "hidden";
        });
        sendJson(res, 200, { materials });
        return;
      }

      if (method === "POST" && url.pathname === "/api/materials") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 2 * 1024 * 1024);
        const material = validateMaterialSubmission(input.material || input, user);
        const next = [material, ...store.read("materials", []).filter((item) => item.id !== material.id)];
        store.write("materials", next);
        sendJson(res, 200, { material });
        return;
      }

      const readerListPath = url.pathname === "/api/reader/records";
      const readerRecordMatch = url.pathname.match(/^\/api\/reader\/records\/([^/]+)$/);
      if (readerListPath && method === "GET") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const materialValues = url.searchParams.getAll("materialId");
        if (materialValues.length !== 1 || !materialValues[0] || materialValues[0].length > 256) {
          sendError(res, 400, "A single materialId is required.");
          return;
        }
        const materialId = materialValues[0];
        if (!(await isVisibleReaderMaterial(materialId, user))) {
          sendError(res, 404, "Material not found.");
          return;
        }
        const repository = createReaderRecordsRepository(readerDatabase, { ownerEmail: user.email, canReadMaterial: id => isVisibleReaderMaterial(id, user) });
        sendJson(res, 200, { records: repository.list(materialId) });
        return;
      }
      if (readerRecordMatch && method === "PUT") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        let id;
        try { id = decodeURIComponent(readerRecordMatch[1]); } catch { sendError(res, 400, "Invalid record ID."); return; }
        const input = await readJson(req, 64 * 1024);
        const repository = createReaderRecordsRepository(readerDatabase, { ownerEmail: user.email, canReadMaterial: materialId => isVisibleReaderMaterial(materialId, user) });
        const result = await repository.write({ ...input, id });
        sendJson(res, 200, result);
        return;
      }

      const readerDiscussionSummary = url.pathname === "/api/reader/discussions/summary";
      const readerDiscussionList = url.pathname === "/api/reader/discussions";
      const readerDiscussionMatch = url.pathname.match(/^\/api\/reader\/discussions\/([^/]+)$/);
      if (((readerDiscussionSummary || readerDiscussionList) && method === "GET") || (readerDiscussionMatch && (method === "PUT" || method === "DELETE"))) {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const repository = createReaderDiscussionsRepository(readerDiscussionsDatabase, {
          user, canDiscussMaterial: canDiscussReaderMaterial,
          canReadMaterial: materialId => isVisibleReaderMaterial(materialId, user), clock: options.clock,
        });
        if (method === "GET") {
          const query = readDiscussionQuery(url.searchParams, { summary: readerDiscussionSummary });
          sendJson(res, 200, readerDiscussionSummary ? await repository.summary(query.materialId) : await repository.list(query));
        } else {
          let id;
          try { id = decodeURIComponent(readerDiscussionMatch[1]); } catch { sendError(res, 400, "Invalid discussion ID."); return; }
          if (method === "DELETE") sendJson(res, 200, await repository.remove(id));
          else {
            const input = await readJson(req, 64 * 1024);
            sendJson(res, 200, await repository.create({ ...input, id }));
          }
        }
        return;
      }

      if (method === "POST" && url.pathname === "/api/admin/materials/import") {
        const user = requireAdmin(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 4 * 1024 * 1024);
        if (!Array.isArray(input.materials) || !input.materials.length || input.materials.length > 26) {
          throw new Error("Import requires between 1 and 26 materials.");
        }
        // Validate the entire batch before touching storage. Imported IDs,
        // roles and approval flags never grant authority or replace records.
        const drafts = input.materials.map(item => {
          const draft = validateMaterialSubmission(item, user);
          const canonical = [user.email, draft.title, draft.summary, draft.course, draft.track, draft.chapter, draft.book, draft.type, draft.order, draft.authorName, draft.tags, draft.sourceAttribution, draft.editorialStatus, draft.content];
          return { ...draft, id: `material-import-${createHash("sha256").update(JSON.stringify(canonical)).digest("hex")}`, status: "pending" };
        });
        const existing = store.read("materials", []);
        const byId = new Map(existing.map(item => [item.id, item]));
        const additions = [];
        const materials = drafts.map(draft => {
          if (byId.has(draft.id)) return byId.get(draft.id);
          byId.set(draft.id, draft);
          additions.push(draft);
          return draft;
        });
        if (additions.length) store.write("materials", [...additions, ...existing]);
        sendJson(res, 200, { materials, createdCount: additions.length, existingCount: drafts.length - additions.length });
        return;
      }

      const materialMatch = url.pathname.match(/^\/api\/materials\/([^/]+)$/);
      if (materialMatch && method === "GET") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const materialId = decodeURIComponent(materialMatch[1]);
        const material = store.read("materials", []).find((item) => item.id === materialId);
        const visible = material && (user.role === "admin" || material.status === "approved" || (material.authorEmail === user.email && material.status !== "hidden"));
        if (!visible) {
          sendError(res, 404, "Material not found.");
          return;
        }
        sendJson(res, 200, { material });
        return;
      }
      if (materialMatch && method === "PUT") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const materials = store.read("materials", []);
        const existing = materials.find((item) => item.id === materialMatch[1]);
        if (!existing) {
          sendError(res, 404, "Material not found.");
          return;
        }
        if (user.role !== "admin" && existing.authorEmail !== user.email) {
          sendError(res, 403, "Only the author or admin can edit this material.");
          return;
        }
        if (user.role !== "admin" && existing.status === "approved") {
          sendError(res, 403, "Approved materials need admin review before editing.");
          return;
        }
        const input = await readJson(req, 2 * 1024 * 1024);
        const material = validateMaterialSubmission(input.material || input, user, existing);
        const next = materials.map((item) => (item.id === existing.id ? material : item));
        store.write("materials", next);
        sendJson(res, 200, { material });
        return;
      }

      if (materialMatch && method === "PATCH") {
        const user = requireAdmin(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req);
        const status =
          input.status === "approved" ? "approved" : input.status === "rejected" ? "rejected" : input.status === "hidden" ? "hidden" : "pending";
        const materials = store.read("materials", []);
        const now = new Date().toISOString();
        const next = materials.map((item) =>
          item.id === materialMatch[1]
            ? {
                ...item,
                status,
                reviewedAt: now,
                reviewerEmail: user.email,
                rejectReason: status === "rejected" ? String(input.rejectReason || "").trim() : "",
                updatedAt: now,
              }
            : item,
        );
        store.write("materials", next);
        const material = next.find((item) => item.id === materialMatch[1]);
        if (!material) {
          sendError(res, 404, "Material not found.");
          return;
        }
        sendJson(res, 200, { material });
        return;
      }

      if (method === "GET" && url.pathname === "/api/books") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        sendJson(res, 200, { books: store.read("books", []) });
        return;
      }

      if (method === "POST" && url.pathname === "/api/books") {
        const user = requireAdmin(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 1024 * 1024);
        const book = validateBook(input.book);
        const books = store.read("books", []);
        const next = [book, ...books.filter((item) => item.id !== book.id)];
        store.write("books", next);
        sendJson(res, 200, { book, books: next });
        return;
      }

      const boardView = url.searchParams.get("view") === "board";
      if (method === "GET" && url.pathname === "/api/bounties") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const bounties = store.readStrict("bounties", []).filter(item => user.role === "admin" || item.status !== "hidden");
        sendJson(res, 200, { bounties: boardView ? bounties.map(item => boardEntry(item, user)) : bounties });
        return;
      }

      if (method === "POST" && url.pathname === "/api/bounties") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 2 * 1024 * 1024);
        const bounty = validateBounty(input.bounty || input, user);
        const next = [bounty, ...store.readStrict("bounties", [])];
        store.write("bounties", next);
        sendJson(res, 200, { bounty: boardView ? boardEntry(bounty, user, true) : bounty });
        return;
      }

      const bountyMatch = url.pathname.match(/^\/api\/bounties\/([^/]+)$/);
      if (bountyMatch && method === "GET") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const bounty = store.readStrict("bounties", []).find(item => item.id === decodeURIComponent(bountyMatch[1]));
        if (!bounty || (bounty.status === "hidden" && user.role !== "admin")) {
          sendError(res, 404, "悬赏已隐藏或不存在。");
          return;
        }
        sendJson(res, 200, { bounty: boardEntry(bounty, user, true) });
        return;
      }
      if (bountyMatch && method === "PATCH") {
        const user = requireAdmin(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req);
        const status = input.status === "answered" ? "answered" : input.status === "hidden" ? "hidden" : "open";
        const bounties = store.readStrict("bounties", []);
        const next = bounties.map((item) =>
          item.id === bountyMatch[1]
            ? { ...item, status, reviewedAt: new Date().toISOString(), reviewedBy: user.email }
            : item,
        );
        store.write("bounties", next);
        const bounty = next.find((item) => item.id === bountyMatch[1]);
        if (!bounty) {
          sendError(res, 404, "Bounty not found.");
          return;
        }
        sendJson(res, 200, { bounty: boardView ? boardEntry(bounty, user, true) : bounty });
        return;
      }

      const bountyAnswerMatch = url.pathname.match(/^\/api\/bounties\/([^/]+)\/answers$/);
      if (bountyAnswerMatch && method === "POST") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 768 * 1024);
        const answer = validateBountyAnswer(input.answer || input, user);
        const bounties = store.readStrict("bounties", []);
        let found = false;
        const next = bounties.map((item) => {
          if (item.id !== bountyAnswerMatch[1]) return item;
          if (item.status === "hidden" && user.role !== "admin") return item;
          found = true;
          return {
            ...item,
            answers: [...(Array.isArray(item.answers) ? item.answers : []), answer],
            updatedAt: new Date().toISOString(),
          };
        });
        if (!found) {
          sendError(res, 404, "Bounty not found.");
          return;
        }
        store.write("bounties", next);
        const updated = next.find(item => item.id === bountyAnswerMatch[1]);
        sendJson(res, 200, boardView ? { bounty: boardEntry(updated, user, true) } : { bounty: updated, answer });
        return;
      }

      const bountyAnswerStatusMatch = url.pathname.match(/^\/api\/bounties\/([^/]+)\/answers\/([^/]+)$/);
      if (bountyAnswerStatusMatch && method === "PATCH") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const bounties = store.readStrict("bounties", []);
        let found = false;
        let forbidden = false;
        const now = new Date().toISOString();
        const [_, bountyId, answerId] = bountyAnswerStatusMatch;
        const next = bounties.map((item) => {
          if (item.id !== bountyId || (item.status === "hidden" && user.role !== "admin")) return item;
          found = true;
          const canAccept = user.role === "admin" || item.authorEmail === user.email;
          if (!canAccept) {
            forbidden = true;
            return item;
          }
          const answers = (Array.isArray(item.answers) ? item.answers : []).map((answer) =>
            answer.id === answerId
              ? { ...answer, acceptedAt: now, acceptedBy: user.email }
              : { ...answer, acceptedAt: null, acceptedBy: null },
          );
          return {
            ...item,
            answers,
            acceptedAnswerId: answerId,
            status: "answered",
            reviewedAt: now,
            reviewedBy: user.email,
            updatedAt: now,
          };
        });
        if (!found) {
          sendError(res, 404, "Bounty not found.");
          return;
        }
        if (forbidden) {
          sendError(res, 403, "Only the bounty author or admin can accept an answer.");
          return;
        }
        const bounty = next.find((item) => item.id === bountyId);
        const answer = (bounty.answers || []).find((item) => item.id === answerId);
        if (!answer) {
          sendError(res, 404, "Answer not found.");
          return;
        }
        store.write("bounties", next);
        sendJson(res, 200, boardView ? { bounty: boardEntry(bounty, user, true) } : { bounty, answer });
        return;
      }

      if (method === "POST" && url.pathname === "/api/questions/import") {
        const user = requireAdmin(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 5 * 1024 * 1024);
        const incoming = (Array.isArray(input.questions) ? input.questions : []).map(validateQuestion);
        if (!incoming.length) {
          sendError(res, 400, "At least one valid question is required.");
          return;
        }
        const current = store.read("custom-questions", []);
        const next = input.mode === "replace" ? incoming : mergeQuestions(current, incoming);
        store.write("custom-questions", next);
        sendJson(res, 200, { imported: incoming.length, totalCustomQuestions: next.length });
        return;
      }

      if (method === "POST" && url.pathname === "/api/export/exbook") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req);
        const questions = mergeQuestions(loadBaseQuestions(contentDir), store.read("custom-questions", []));
        const resolvedIds = resolveExportQuestionIds(input.questionIds, questions);
        const trustLevel = deriveTrustLevel({
          role: user.role,
          accountAgeDays: 0,
          approvedContributions: approvedContributionCount(store, user.email),
        });
        const decision = canExportQuestions({
          role: user.role,
          trustLevel,
          questionCount: resolvedIds.length,
          format: "exbook",
        });
        if (!decision.allowed) {
          sendError(res, 403, decision.reason);
          return;
        }
        const exbook = buildExBookExport({
          allQuestions: questions,
          questionIds: resolvedIds,
          recipient: user.email,
          origin: input.origin || "",
        });
        const exportedQuestionIds = Array.isArray(exbook.summary?.selectedQuestionIds)
          ? exbook.summary.selectedQuestionIds
          : resolvedIds;
        const audit = store.read("export-audit", []);
        store.write("export-audit", [
          ...audit,
          createExportAuditEntry({ user, questionIds: exportedQuestionIds, format: "exbook", decision }),
        ]);
        sendJson(res, 200, { exbook });
        return;
      }

      const figureMatch = url.pathname.match(/^\/api\/discussions\/(solution-[\w-]+)\/figures\/([0-3])$/);
      if (figureMatch && method === "GET") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const [, id, index] = figureMatch;
        const item = store.readStrict("discussions", []).find(entry => entry.id === id);
        const allowed = item && (user.role === "admin" || item.status === "approved" || item.authorEmail === user.email);
        const image = allowed && item.figures?.[index] && store.readStrict("solution-art-" + id, [])[index];
        if (!image) return sendError(res, 404, "插图不可用");
        return sendJson(res, 200, { image });
      }

      if (method === "GET" && url.pathname === "/api/discussions") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const discussions = store.read("discussions", []).filter((item) => {
          if (user.role === "admin") return true;
          return item.status === "approved" || item.authorEmail === user.email;
        });
        sendJson(res, 200, { discussions: discussions.map((item) => publicDiscussion(item, user)) });
        return;
      }

      if (method === "POST" && url.pathname === "/api/discussions") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req, 6 * 1024 * 1024);
        const content = String(input.content || "").trim();
        if (!input.questionId || content.length < 20) {
          sendError(res, 400, "Question and solution content are required.");
          return;
        }
        const { metadata, images } = prepareDrawings(input, content);
        const now = new Date().toISOString();
        const discussion = {
          id: `solution-${randomUUID()}`,
          questionId: String(input.questionId),
          title: String(input.title || "一种解法").trim(),
          content,
          ...metadata,
          authorEmail: user.email,
          authorRole: user.role,
          status: user.role === "admin" ? "approved" : "pending",
          createdAt: now,
          reviewedAt: user.role === "admin" ? now : null,
          reviewerEmail: user.role === "admin" ? user.email : null,
          nickname: stableCommunityNickname(user.email),
          replies: [],
        };
        const next = [discussion, ...store.readStrict("discussions", [])];
        if (images.length) store.write("solution-art-" + discussion.id, images);
        try { store.write("discussions", next); }
        catch (error) {
          if (images.length) removeDrawings(store, discussion.id);
          throw error;
        }
        sendJson(res, 200, { discussion });
        return;
      }

      const discussionReplyMatch = url.pathname.match(/^\/api\/discussions\/([^/]+)\/replies$/);
      if (discussionReplyMatch && method === "POST") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req);
        const content = String(input.content || "").trim();
        if (content.length < 6 || content.length > 800) {
          sendError(res, 400, "回复请控制在 6–800 字以内。");
          return;
        }
        const moderation = moderateCommunityText(content);
        if (moderation.decision === "blocked") {
          sendError(res, 422, moderation.message);
          return;
        }
        const discussions = store.read("discussions", []);
        const discussion = discussions.find((item) => item.id === discussionReplyMatch[1]);
        if (!discussion) {
          sendError(res, 404, "Discussion not found.");
          return;
        }
        const now = new Date().toISOString();
        const reply = {
          id: `reply-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          content,
          authorEmail: user.email,
          nickname: stableCommunityNickname(user.email),
          status: user.role === "admin" ? "approved" : moderation.decision,
          createdAt: now,
        };
        store.write(
          "discussions",
          discussions.map((item) =>
            item.id === discussion.id ? { ...item, replies: [...(item.replies || []), reply] } : item,
          ),
        );
        const { authorEmail, ...publicReply } = reply;
        sendJson(res, 200, { reply: publicReply });
        return;
      }

      if (method === "GET" && url.pathname === "/api/community/topics") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        let topics = store.read("community-topics", []);
        if (!topics.length) {
          topics = JSON.parse(JSON.stringify(DEFAULT_COMMUNITY_TOPICS || []));
          store.write("community-topics", topics);
        }
        sendJson(res, 200, {
          topics: topics
            .filter((topic) => user.role === "admin" || topic.status === "approved" || topic.authorEmail === user.email)
            .map((topic) => publicCommunityTopic(topic, user.email)),
        });
        return;
      }

      if (method === "POST" && url.pathname === "/api/community/topics") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req);
        const validated = validateCommunityTopic(input.topic);
        if (validated.moderation.decision === "blocked") {
          sendError(res, 422, validated.moderation.message);
          return;
        }
        const now = new Date().toISOString();
        const topic = {
          id: `topic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: validated.title,
          category: validated.category,
          content: validated.content,
          tags: validated.tags,
          imageUrl: validated.imageUrl,
          authorEmail: user.email,
          nickname: stableCommunityNickname(user.email),
          status: user.role === "admin" ? "approved" : validated.moderation.decision,
          createdAt: now,
          updatedAt: now,
          votes: [],
          comments: [],
        };
        store.write("community-topics", [topic, ...store.read("community-topics", [])]);
        sendJson(res, 200, { topic: publicCommunityTopic(topic, user.email) });
        return;
      }

      const communityVoteMatch = url.pathname.match(/^\/api\/community\/topics\/([^/]+)\/votes$/);
      if (communityVoteMatch && method === "POST") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const validated = validateCommunityTopicVote(await readJson(req));
        const topics = store.read("community-topics", []);
        const topic = topics.find((item) => item.id === communityVoteMatch[1]);
        if (!topic) { sendError(res, 404, "Topic not found."); return; }
        const vote = { voterId: user.email, direction: validated.direction, status: "approved", createdAt: new Date().toISOString() };
        const nextTopic = { ...topic, votes: [...(topic.votes || []).filter((item) => item.voterId !== user.email), vote], updatedAt: vote.createdAt };
        store.write("community-topics", topics.map((item) => item.id === nextTopic.id ? nextTopic : item));
        sendJson(res, 200, { topic: publicCommunityTopic(nextTopic, user.email) });
        return;
      }

      const communityCommentMatch = url.pathname.match(/^\/api\/community\/topics\/([^/]+)\/comments$/);
      if (communityCommentMatch && method === "POST") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const validated = validateCommunityTopicComment(await readJson(req));
        if (validated.moderation.decision === "blocked") { sendError(res, 422, validated.moderation.message); return; }
        const topics = store.read("community-topics", []);
        const topic = topics.find((item) => item.id === communityCommentMatch[1]);
        if (!topic) { sendError(res, 404, "Topic not found."); return; }
        if (validated.parentId && !(topic.comments || []).some((comment) => comment.id === validated.parentId)) {
          sendError(res, 400, "Reply target not found.");
          return;
        }
        const now = new Date().toISOString();
        const comment = { id: `topic-comment-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, content: validated.content, parentId: validated.parentId, authorEmail: user.email, nickname: stableCommunityNickname(user.email), status: user.role === "admin" ? "approved" : validated.moderation.decision, createdAt: now };
        const nextTopic = { ...topic, comments: [...(topic.comments || []), comment], updatedAt: now };
        store.write("community-topics", topics.map((item) => item.id === nextTopic.id ? nextTopic : item));
        sendJson(res, 200, { topic: publicCommunityTopic(nextTopic, user.email) });
        return;
      }

      if (method === "GET" && url.pathname === "/api/community/reviews") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const reviews = store.read("community-reviews", [])
          .filter((review) => user.role === "admin" || review.status === "approved" || review.authorEmail === user.email)
          .map(publicCommunityReview);
        sendJson(res, 200, { reviews });
        return;
      }

      if (method === "POST" && url.pathname === "/api/community/reviews") {
        const user = requireUser(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req);
        const validated = validateCommunityReview(input.review);
        if (validated.moderation.decision === "blocked") {
          sendError(res, 422, validated.moderation.message);
          return;
        }
        const now = new Date().toISOString();
        const review = {
          id: `review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          objectType: validated.objectType,
          objectId: validated.objectId,
          objectName: validated.objectName,
          dimensions: validated.dimensions,
          content: validated.content,
          authorEmail: user.email,
          nickname: stableCommunityNickname(user.email),
          verified: hasVerifiedCommunityExperience(store, contentDir, user, validated),
          trustLevel: communityTrustLevel(store, user),
          status: user.role === "admin" ? "approved" : validated.moderation.decision,
          createdAt: now,
        };
        store.write("community-reviews", [review, ...store.read("community-reviews", [])]);
        sendJson(res, 200, { review: publicCommunityReview(review) });
        return;
      }

      const discussionMatch = url.pathname.match(/^\/api\/discussions\/([^/]+)$/);
      if (discussionMatch && method === "PATCH") {
        const user = requireAdmin(req, res, sessionSecret);
        if (!user) return;
        const input = await readJson(req);
        const status = input.status === "approved" ? "approved" : "rejected";
        const discussions = store.read("discussions", []);
        const next = discussions.map((item) =>
          item.id === discussionMatch[1]
            ? { ...item, status, reviewedAt: new Date().toISOString(), reviewerEmail: user.email }
            : item,
        );
        store.write("discussions", next);
        const discussion = next.find((item) => item.id === discussionMatch[1]);
        if (!discussion) {
          sendError(res, 404, "Discussion not found.");
          return;
        }
        sendJson(res, 200, { discussion });
        return;
      }

      if (discussionMatch && method === "DELETE") {
        const user = requireAdmin(req, res, sessionSecret);
        if (!user) return;
        const discussions = store.read("discussions", []);
        store.write(
          "discussions",
          discussions.filter((item) => item.id !== discussionMatch[1]),
        );
        if (discussions.some(item => item.id === discussionMatch[1] && item.figures)) removeDrawings(store, discussionMatch[1]);
        sendJson(res, 200, { ok: true });
        return;
      }

      sendError(res, 404, "Not found.");
    } catch (error) {
      const status = Number(error.status) || (error.message === "Request body is too large." ? 413 : 400);
      if (error && Object.prototype.hasOwnProperty.call(error, "current")) {
        sendJson(res, status, { error: error.message || "Conflict.", current: error.current });
      } else {
        sendError(res, status, error.message || "Bad request.");
      }
    }
  };

  app.magicNotebookDatabase = magicNotebookDatabase;
  app.focusDatabase = focusDatabase;
  app.readerDatabase = readerDatabase;
  app.readerDiscussionsDatabase = readerDiscussionsDatabase;
  app.workbenchProjectsDatabase = workbenchProjectsDatabase;
  app.stopWorkbenchStreams = workbenchProjectsRouter.close;
  app.close = async () => {
    workbenchProjectsRouter.close();
    if (ownsMagicNotebookDatabase) closeMagicNotebookDatabase(magicNotebookDatabase);
    if (ownsFocusDatabase) closeFocusDatabase(focusDatabase);
    if (ownsReaderDatabase) closeReaderRecordsDatabase(readerDatabase);
    if (ownsReaderDiscussionsDatabase) closeReaderDiscussionsDatabase(readerDiscussionsDatabase);
    if (ownsWorkbenchProjectsDatabase) closeWorkbenchProjectsDatabase(workbenchProjectsDatabase);
  };
  return app;
}

module.exports = {
  createApp,
};
