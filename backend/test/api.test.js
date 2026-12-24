const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { createApp } = require("../lib/app");

function makeFixtureContent() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-content-"));
  fs.writeFileSync(
    path.join(dir, "questions.json"),
    JSON.stringify({
      questions: [
        {
          id: "base-1",
          course: "高等数学",
          chapter: "极限",
          difficulty: "基础",
          type: "single-choice",
          stem: "计算 $\\lim_{x\\to0}\\sin x/x$。",
          choices: ["0", "1"],
          answer: 1,
          explanation: "第一个重要极限。",
          tags: ["极限"],
        },
      ],
    }),
    "utf8",
  );
  return dir;
}

async function withServer(options, fn) {
  const app = createApp(options);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await app.close?.();
  }
}

async function request(baseUrl, pathName, options = {}) {
  const response = await fetch(`${baseUrl}${pathName}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  return { response, body };
}

async function loginAdmin(baseUrl) {
  const admin = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "admin@example.com", password: "admin-demo" },
  });
  assert.equal(admin.response.status, 200);
  assert.equal(admin.body.user.role, "admin");
  return admin;
}

async function createIssuedAccount(baseUrl, email = "student@example.com", password = "123456") {
  const admin = await loginAdmin(baseUrl);
  const created = await request(baseUrl, "/api/admin/accounts/batch", {
    method: "POST",
    token: admin.body.token,
    body: { accounts: [{ email, password }] },
  });
  assert.equal(created.response.status, 200);
  assert.equal(created.body.created, 1);
  const user = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email, password },
  });
  assert.equal(user.response.status, 200);
  assert.equal(user.body.user.role, "user");
  return user;
}

test("API requires login before returning questions", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const blocked = await request(baseUrl, "/api/questions");
      assert.equal(blocked.response.status, 401);

      const publicRegister = await request(baseUrl, "/api/auth/register", {
        method: "POST",
        body: { email: "student@example.com", password: "123456" },
      });
      assert.equal(publicRegister.response.status, 403);

      const issued = await createIssuedAccount(baseUrl);
      const questions = await request(baseUrl, "/api/questions", { token: issued.body.token });
      assert.equal(questions.response.status, 200);
      assert.equal(questions.body.questions[0].id, "base-1");
    },
  );
});

test("admin can import custom questions but ordinary users cannot", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const user = await createIssuedAccount(baseUrl);
      const forbidden = await request(baseUrl, "/api/questions/import", {
        method: "POST",
        token: user.body.token,
        body: { mode: "append", questions: [{ id: "custom-1" }] },
      });
      assert.equal(forbidden.response.status, 403);

      const admin = await loginAdmin(baseUrl);

      const imported = await request(baseUrl, "/api/questions/import", {
        method: "POST",
        token: admin.body.token,
        body: {
          mode: "append",
          questions: [
            {
              id: "custom-1",
              course: "实变函数",
              chapter: "测度",
              difficulty: "基础",
              type: "subjective",
              stem: "证明可测集补集可测。",
              answerText: "由 σ-代数定义可得。",
              explanation: "封闭性。",
              tags: ["测度"],
            },
          ],
        },
      });
      assert.equal(imported.response.status, 200);
      assert.equal(imported.body.imported, 1);
    },
  );
});

test("issued accounts can persist progress by user", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const user = await createIssuedAccount(baseUrl);
      const saved = await request(baseUrl, "/api/progress", {
        method: "PUT",
        token: user.body.token,
        body: {
          progress: {
            nickname: "  小鹤   同学  ",
            answered: { "base-1": { selected: 0, correct: false } },
            bookmarks: ["base-1"],
            currentRouteId: "linear-algebra",
            recentMaterials: ["material-1"],
            workspace: {
              avatar: { kind: "image", value: "data:image/webp;base64,AAAA" },
              notes: [{
                id: "note-1",
                title: "矩阵",
                body: "秩与初等变换",
                subjectId: "linear-algebra",
                courseId: "advanced-algebra",
                course: "高等代数",
                chapterId: "matrix",
                chapter: "矩阵",
                tags: ["线性代数", "矩阵", "", "矩阵"],
                updatedAt: 20,
              }],
              cards: [{ id: "card-1", front: "可逆条件", back: "det(A) ≠ 0", dueAt: 30 }],
              ignored: "server must drop this",
            },
          },
        },
      });
      assert.equal(saved.response.status, 200);
      assert.equal(saved.body.progress.bookmarks[0], "base-1");
      assert.equal(saved.body.progress.nickname, "小鹤 同学");

      const loaded = await request(baseUrl, "/api/progress", { token: user.body.token });
      assert.equal(loaded.response.status, 200);
      assert.equal(loaded.body.progress.answered["base-1"].correct, false);
      assert.equal(loaded.body.progress.nickname, "小鹤 同学");
      assert.deepEqual(loaded.body.progress.bookmarks, ["base-1"]);
      assert.equal(loaded.body.progress.currentRouteId, "linear-algebra");
      assert.deepEqual(loaded.body.progress.recentMaterials, ["material-1"]);
      assert.equal(loaded.body.progress.workspace.notes[0].title, "矩阵");
      assert.equal(loaded.body.progress.workspace.notes[0].subjectId, "linear-algebra");
      assert.equal(loaded.body.progress.workspace.notes[0].courseId, "advanced-algebra");
      assert.equal(loaded.body.progress.workspace.notes[0].chapterId, "matrix");
      assert.deepEqual(loaded.body.progress.workspace.notes[0].tags, ["线性代数", "矩阵"]);
      assert.equal(loaded.body.progress.workspace.cards[0].front, "可逆条件");
      assert.equal(loaded.body.progress.workspace.ignored, undefined);
    },
  );
});

test("issued users can submit materials and admin can approve them", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const user = await createIssuedAccount(baseUrl);
      const created = await request(baseUrl, "/api/materials", {
        method: "POST",
        token: user.body.token,
        body: {
          material: {
            title: "Real analysis compact notes",
            summary: "A short review note for measure and integration.",
            track: "undergraduate",
            course: "Real Analysis",
            authorName: "Student A",
            tags: ["measure", "integral"],
            content: "# Notes\n\nLet $E$ be measurable. This note explains key ideas.",
          },
        },
      });
      assert.equal(created.response.status, 200);
      assert.equal(created.body.material.status, "pending");
      assert.equal(created.body.material.authorEmail, "student@example.com");
      assert.deepEqual(created.body.material.tags, ["measure", "integral"]);

      const ownList = await request(baseUrl, "/api/materials", { token: user.body.token });
      assert.equal(ownList.response.status, 200);
      assert.equal(ownList.body.materials.length, 1);
      assert.equal(ownList.body.materials[0].status, "pending");

      const ownReader = await request(baseUrl, `/api/materials/${created.body.material.id}`, { token: user.body.token });
      assert.equal(ownReader.response.status, 200);
      assert.match(ownReader.body.material.content, /measurable/);

      const otherUser = await createIssuedAccount(baseUrl, "other@example.com", "123456");
      const otherList = await request(baseUrl, "/api/materials", { token: otherUser.body.token });
      assert.equal(otherList.response.status, 200);
      assert.equal(otherList.body.materials.length, 0);
      const hiddenReader = await request(baseUrl, `/api/materials/${created.body.material.id}`, { token: otherUser.body.token });
      assert.equal(hiddenReader.response.status, 404);

      const updated = await request(baseUrl, `/api/materials/${created.body.material.id}`, {
        method: "PUT",
        token: user.body.token,
        body: {
          material: {
            title: "Real analysis compact notes v2",
            summary: "Updated summary.",
            track: "undergraduate",
            course: "Real Analysis",
            authorName: "Student A",
            tags: "measure, lebesgue",
            content: "# Updated\n\nMore than twenty characters for the material body.",
          },
        },
      });
      assert.equal(updated.response.status, 200);
      assert.equal(updated.body.material.title, "Real analysis compact notes v2");
      assert.deepEqual(updated.body.material.tags, ["measure", "lebesgue"]);

      const admin = await loginAdmin(baseUrl);
      const approved = await request(baseUrl, `/api/materials/${created.body.material.id}`, {
        method: "PATCH",
        token: admin.body.token,
        body: { status: "approved" },
      });
      assert.equal(approved.response.status, 200);
      assert.equal(approved.body.material.status, "approved");
      assert.equal(approved.body.material.reviewerEmail, "admin@example.com");

      const visibleToOther = await request(baseUrl, "/api/materials", { token: otherUser.body.token });
      assert.equal(visibleToOther.body.materials.length, 1);
      assert.equal(visibleToOther.body.materials[0].status, "approved");
      const sharedReader = await request(baseUrl, `/api/materials/${created.body.material.id}`, { token: otherUser.body.token });
      assert.equal(sharedReader.response.status, 200);
      assert.equal(sharedReader.body.material.status, "approved");

      const saved = await request(baseUrl, "/api/progress", {
        method: "PUT",
        token: otherUser.body.token,
        body: {
          progress: {
            answered: {},
            bookmarks: [],
            materialBookmarks: [created.body.material.id],
          },
        },
      });
      assert.deepEqual(saved.body.progress.materialBookmarks, [created.body.material.id]);
    },
  );
});

test("admin material import is atomic, metadata-preserving, private and retry-safe", async () => {
  await withServer({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-import-")), contentDir: makeFixtureContent(), sessionSecret: "test-secret-with-enough-length", adminEmail: "admin@example.com", adminPassword: "admin-demo" }, async baseUrl => {
    const admin = await loginAdmin(baseUrl);
    const student = await createIssuedAccount(baseUrl);
    const material = { title: "数列极限学习单元", summary: "从定义出发练习量词和误差估计。", course: "数学分析", authorName: "课程编辑", chapter: "第二章 数列极限", book: "数学分析习题精编", order: 201, type: "精编习题课", sourceAttribution: "原书上册 §2.1；本站补充讲解", editorialStatus: "draft", content: "# 数列极限\n\n任取 $\\varepsilon>0$，存在一个控制整个尾段的正整数。" };
    const post = items => request(baseUrl, "/api/admin/materials/import", { method: "POST", token: admin.body.token, body: { materials: items } });
    const denied = await request(baseUrl, "/api/admin/materials/import", { method: "POST", token: student.body.token, body: { materials: [material] } });
    assert.equal(denied.response.status, 403);
    const created = await post([material, { ...material, title: "子列与完备性学习单元", chapter: "第三章 实数系", order: 303 }]);
    assert.equal(created.response.status, 200);
    assert.equal(created.body.createdCount, 2);
    assert.equal(created.body.materials[0].chapter, "第二章 数列极限");
    assert.equal(created.body.materials[0].book, "数学分析习题精编");
    assert.equal(created.body.materials[0].order, 201);
    assert.equal(created.body.materials[0].status, "pending");
    assert.equal(created.body.materials[0].sourceAttribution, material.sourceAttribution);
    const id = created.body.materials[0].id;
    const hidden = await request(baseUrl, `/api/materials/${id}`, { token: student.body.token });
    assert.equal(hidden.response.status, 404);
    await request(baseUrl, `/api/materials/${id}`, { method: "PATCH", token: admin.body.token, body: { status: "approved" } });
    const retry = await post([material]);
    assert.equal(retry.body.createdCount, 0);
    assert.equal(retry.body.existingCount, 1);
    assert.equal(retry.body.materials[0].id, id);
    assert.equal(retry.body.materials[0].status, "approved");
    const bad = await post([{ ...material, title: "本批不能留下的条目" }, { ...material, title: "错" }]);
    assert.equal(bad.response.status, 400);
    const invalidOrder = await post([{ ...material, order: -1 }]);
    assert.equal(invalidOrder.response.status, 400);
    const all = await request(baseUrl, "/api/materials", { token: admin.body.token });
    assert.equal(all.body.materials.length, 2);
    const edited = await request(baseUrl, `/api/materials/${id}`, { method: "PUT", token: admin.body.token, body: { material: { title: material.title, summary: material.summary, course: material.course, authorName: material.authorName, content: material.content + "\n\n新增编辑补充说明。" } } });
    assert.equal(edited.response.status, 200);
    assert.equal(edited.body.material.chapter, material.chapter);
    assert.equal(edited.body.material.book, material.book);
    assert.equal(edited.body.material.order, 201);
    assert.equal(edited.body.material.sourceAttribution, material.sourceAttribution);
  });
});

test("material creation cannot overwrite another draft or disclose unrelated private content", async () => {
  await withServer({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-material-auth-")), contentDir: makeFixtureContent(), sessionSecret: "test-secret-with-enough-length", adminEmail: "admin@example.com", adminPassword: "admin-demo" }, async baseUrl => {
    const admin = await loginAdmin(baseUrl);
    const student = await createIssuedAccount(baseUrl);
    const draft = { title: "编辑内部资料草稿", summary: "仅供编辑核对的尚未完成资料。", course: "数学分析", authorName: "编辑", content: "这份资料尚未校对完成，不应通过其他投稿接口暴露给学生。" };
    const created = await request(baseUrl, "/api/materials", { method: "POST", token: admin.body.token, body: { material: draft } });
    const original = created.body.material;
    const other = await request(baseUrl, "/api/materials", { method: "POST", token: student.body.token, body: { material: { ...draft, title: "学生自己的正常投稿", content: "学生提交的一份完整学习笔记，内容不包含他人的内部校订资料。" } } });
    assert.equal(JSON.stringify(other.body).includes(original.content), false);
    const forged = await request(baseUrl, "/api/materials", { method: "POST", token: student.body.token, body: { material: { ...draft, id: original.id, title: "尝试指定已有资料编号" } } });
    assert.equal(forged.response.status, 200);
    assert.notEqual(forged.body.material.id, original.id);
    const unchanged = await request(baseUrl, `/api/materials/${original.id}`, { token: admin.body.token });
    assert.deepEqual(unchanged.body.material, original);
  });
});

test("admin can publish reference books for issued users", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const user = await createIssuedAccount(baseUrl);
      const forbidden = await request(baseUrl, "/api/books", {
        method: "POST",
        token: user.body.token,
        body: {
          book: { title: "高等数学参考书", course: "高等数学", url: "https://pan.baidu.com/s/example" },
        },
      });
      assert.equal(forbidden.response.status, 403);

      const admin = await loginAdmin(baseUrl);
      const created = await request(baseUrl, "/api/books", {
        method: "POST",
        token: admin.body.token,
        body: {
          book: { title: "高等数学参考书", course: "高等数学", url: "https://pan.baidu.com/s/example" },
        },
      });
      assert.equal(created.response.status, 200);
      assert.equal(created.body.book.title, "高等数学参考书");

      const listed = await request(baseUrl, "/api/books", { token: user.body.token });
      assert.equal(listed.response.status, 200);
      assert.equal(listed.body.books[0].url, "https://pan.baidu.com/s/example");
    },
  );
});

test("submitted solutions stay pending until admin approval", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const user = await createIssuedAccount(baseUrl);
      const created = await request(baseUrl, "/api/discussions", {
        method: "POST",
        token: user.body.token,
        body: {
          questionId: "base-1",
          title: "一种极限证明",
          content: "使用夹逼定理可以证明这个重要极限，过程写在这里。",
        },
      });
      assert.equal(created.response.status, 200);
      assert.equal(created.body.discussion.status, "pending");

      const publicList = await request(baseUrl, "/api/discussions", { token: user.body.token });
      assert.equal(publicList.body.discussions.length, 1);
      assert.equal(publicList.body.discussions[0].status, "pending");

      const admin = await loginAdmin(baseUrl);
      const reviewed = await request(baseUrl, `/api/discussions/${created.body.discussion.id}`, {
        method: "PATCH",
        token: admin.body.token,
        body: { status: "approved" },
      });
      assert.equal(reviewed.response.status, 200);
      assert.equal(reviewed.body.discussion.status, "approved");
    },
  );
});

test("discussion replies and structured community reviews use moderation and safe public identity", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const user = await createIssuedAccount(baseUrl);
      const admin = await loginAdmin(baseUrl);
      const discussion = await request(baseUrl, "/api/discussions", {
        method: "POST",
        token: admin.body.token,
        body: {
          questionId: "base-1",
          title: "极限讨论",
          content: "这里给出夹逼定理的完整推导，并说明左右两侧估计如何得到。",
        },
      });
      const reply = await request(baseUrl, `/api/discussions/${discussion.body.discussion.id}/replies`, {
        method: "POST",
        token: user.body.token,
        body: { content: "我补充一点：还需要说明分母在去心邻域内不为零。" },
      });
      assert.equal(reply.response.status, 200);
      assert.equal(reply.body.reply.status, "approved");
      assert.doesNotMatch(reply.body.reply.nickname, /@|student/i);

      const blocked = await request(baseUrl, "/api/community/reviews", {
        method: "POST",
        token: user.body.token,
        body: {
          review: {
            objectType: "course",
            objectId: "course-real",
            objectName: "实变函数",
            dimensions: { 内容组织: 5, 难度梯度: 4, 作业负担: 3, 考核透明度: 4, 实际收获: 5 },
            content: "这个老师就是废物，长得也很丑，根本不配上课。",
          },
        },
      });
      assert.equal(blocked.response.status, 422);
      assert.match(blocked.body.error, /客观|教学行为/);

      const created = await request(baseUrl, "/api/community/reviews", {
        method: "POST",
        token: user.body.token,
        body: {
          review: {
            objectType: "course",
            objectId: "course-real",
            objectName: "实变函数",
            dimensions: { 内容组织: 5, 难度梯度: 4, 作业负担: 3, 考核透明度: 4, 实际收获: 5 },
            content: "章节顺序清楚，课堂例题和作业关联紧密，但期中前两周的任务量明显偏高。",
          },
        },
      });
      assert.equal(created.response.status, 200);
      assert.equal(created.body.review.status, "approved");
      assert.doesNotMatch(created.body.review.nickname, /@|student/i);

      const listed = await request(baseUrl, "/api/community/reviews", { token: user.body.token });
      assert.equal(listed.response.status, 200);
      assert.equal(listed.body.reviews.length, 1);
      assert.equal(listed.body.reviews[0].authorEmail, undefined);
    },
  );
});

test("community topics support independent publishing, one vote per user, comments and replies", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const user = await createIssuedAccount(baseUrl, "topic-user@example.com");
      const created = await request(baseUrl, "/api/community/topics", {
        method: "POST",
        token: user.body.token,
        body: { topic: { title: "如何安排第一轮复习时间？", category: "学习方法", content: "每天只有四小时，希望大家比较先听课和边学边刷题两种路线的收益。", tags: ["复习规划"] } },
      });
      assert.equal(created.response.status, 200);
      assert.equal(created.body.topic.category, "学习方法");
      assert.equal(created.body.topic.authorEmail, undefined);
      const topicId = created.body.topic.id;

      const firstVote = await request(baseUrl, `/api/community/topics/${topicId}/votes`, { method: "POST", token: user.body.token, body: { direction: "ham" } });
      assert.equal(firstVote.body.topic.votes.ham, 1);
      const changedVote = await request(baseUrl, `/api/community/topics/${topicId}/votes`, { method: "POST", token: user.body.token, body: { direction: "pull" } });
      assert.equal(changedVote.body.topic.votes.total, 1);
      assert.equal(changedVote.body.topic.votes.pull, 1);

      const comment = await request(baseUrl, `/api/community/topics/${topicId}/comments`, { method: "POST", token: user.body.token, body: { content: "建议先做一周时间记录，再决定哪条路线更合适。" } });
      assert.equal(comment.response.status, 200);
      const commentId = comment.body.topic.comments[0].id;
      const reply = await request(baseUrl, `/api/community/topics/${topicId}/comments`, { method: "POST", token: user.body.token, body: { content: "这个办法可行，我会记录有效学习时长。", parentId: commentId } });
      assert.equal(reply.body.topic.comments[1].parentId, commentId);
      assert.equal(reply.body.topic.comments[1].authorEmail, undefined);
    },
  );
});

test("issued users can create bounty questions and admin can resolve them", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const blocked = await request(baseUrl, "/api/bounties");
      assert.equal(blocked.response.status, 401);

      const user = await createIssuedAccount(baseUrl);
      const created = await request(baseUrl, "/api/bounties", {
        method: "POST",
        token: user.body.token,
        body: {
          title: "请问这个积分怎么估计",
          category: "完整解答",
          course: "实变函数",
          content: "我卡在控制函数这一步，希望有人能给一个完整思路。",
          reward: "10 经验",
          imageData: "data:image/png;base64,aGVsbG8=",
        },
      });
      assert.equal(created.response.status, 200);
      assert.equal(created.body.bounty.status, "open");
      assert.equal(created.body.bounty.authorEmail, "student@example.com");
      assert.equal(created.body.bounty.imageData, "data:image/png;base64,aGVsbG8=");

      const listed = await request(baseUrl, "/api/bounties", { token: user.body.token });
      assert.equal(listed.response.status, 200);
      assert.equal(listed.body.bounties.length, 1);
      assert.equal(listed.body.bounties[0].title, "请问这个积分怎么估计");

      const helper = await createIssuedAccount(baseUrl, "helper@example.com", "abcdef");
      const answer = await request(baseUrl, `/api/bounties/${created.body.bounty.id}/answers`, {
        method: "POST",
        token: helper.body.token,
        body: { content: "可以先找一个可积控制函数，再用控制收敛定理处理极限交换。" },
      });
      assert.equal(answer.response.status, 200);
      assert.equal(answer.body.answer.authorEmail, "helper@example.com");
      assert.equal(answer.body.bounty.answers.length, 1);

      const accepted = await request(baseUrl, `/api/bounties/${created.body.bounty.id}/answers/${answer.body.answer.id}`, {
        method: "PATCH",
        token: user.body.token,
        body: { accepted: true },
      });
      assert.equal(accepted.response.status, 200);
      assert.equal(accepted.body.bounty.status, "answered");
      assert.equal(accepted.body.bounty.acceptedAnswerId, answer.body.answer.id);
      assert.equal(accepted.body.answer.acceptedBy, "student@example.com");

      const admin = await loginAdmin(baseUrl);
      const resolved = await request(baseUrl, `/api/bounties/${created.body.bounty.id}`, {
        method: "PATCH",
        token: admin.body.token,
        body: { status: "answered" },
      });
      assert.equal(resolved.response.status, 200);
      assert.equal(resolved.body.bounty.status, "answered");
      assert.equal(resolved.body.bounty.reviewedBy, "admin@example.com");

      const board = "/api/bounties?view=board";
      const details = "/api/bounties/" + created.body.bounty.id + "?view=board";
      const owner = { token: user.body.token };
      const other = { token: helper.body.token };
      const moderator = { token: admin.body.token };
      const summaries = (await request(baseUrl, board, owner)).body.bounties;
      assert.equal(summaries.length, 1);
      assert.equal(summaries[0].category, "完整解答");
      assert.equal(summaries[0].isMine, true);
      assert.equal(summaries[0].hasImage, true);
      assert.equal(summaries[0].answerCount, 1);
      for (const key of ["imageData", "answers", "authorEmail", "reviewedBy"]) {
        assert.equal(key in summaries[0], false);
      }
      assert.equal((await request(baseUrl, details)).response.status, 401);
      const read = (await request(baseUrl, details, other)).body.bounty;
      assert.equal(read.isMine, false);
      assert.equal(read.imageData, created.body.bounty.imageData);
      assert.equal(read.answers[0].isMine, true);
      assert.equal(read.acceptedAnswerId, read.answers[0].id);
      assert.doesNotMatch(JSON.stringify(read), /@example\.com/);
      const invalid = await request(baseUrl, board, {
        ...owner, method: "POST", body: { ...created.body.bounty, category: "无效分区" },
      });
      assert.equal(invalid.response.status, 400);
      const hidden = await request(baseUrl, details, {
        ...moderator, method: "PATCH", body: { status: "hidden" },
      });
      assert.equal(hidden.body.bounty.status, "hidden");
      for (const viewer of [owner, other]) {
        assert.deepEqual((await request(baseUrl, board, viewer)).body.bounties, []);
        assert.equal((await request(baseUrl, details, viewer)).response.status, 404);
      }
      const replies = "/api/bounties/" + created.body.bounty.id + "/answers";
      assert.equal((await request(baseUrl, replies + "?view=board", {
        ...owner, method: "POST", body: {content: "我重新想过了，这一步可以这样计算。"},
      })).response.status, 404);
      assert.equal((await request(baseUrl, replies + "/" + answer.body.answer.id, {
        ...owner, method: "PATCH", body: {accepted: true},
      })).response.status, 404);
      assert.equal((await request(baseUrl, details, moderator)).body.bounty.status, "hidden");
    },
  );
});

test("ordinary issued users cannot bulk export ExBook data", async () => {
  await withServer(
    {
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-")),
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const user = await createIssuedAccount(baseUrl);
      const blocked = await request(baseUrl, "/api/export/exbook", {
        method: "POST",
        token: user.body.token,
        body: { questionIds: ["base-1"] },
      });
      assert.equal(blocked.response.status, 403);
      assert.match(blocked.body.error, /信任等级/);
    },
  );
});

test("admin export writes an audit entry", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-"));
  await withServer(
    {
      dataDir,
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const admin = await loginAdmin(baseUrl);
      const exported = await request(baseUrl, "/api/export/exbook", {
        method: "POST",
        token: admin.body.token,
        body: { questionIds: ["base-1"] },
      });
      assert.equal(exported.response.status, 200);
      const auditPath = path.join(dataDir, "export-audit.json");
      const audit = JSON.parse(fs.readFileSync(auditPath, "utf8"));
      assert.equal(audit.length, 1);
      assert.equal(audit[0].email, "admin@example.com");
      assert.equal(audit[0].questionCount, 1);
      assert.equal(audit[0].format, "exbook");
      assert.ok(audit[0].exportedAt);
    },
  );
});

test("admin export audits only resolved unique ExBook question ids", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-"));
  await withServer(
    {
      dataDir,
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const admin = await loginAdmin(baseUrl);
      const exported = await request(baseUrl, "/api/export/exbook", {
        method: "POST",
        token: admin.body.token,
        body: { questionIds: ["base-1", "missing", "base-1"] },
      });
      assert.equal(exported.response.status, 200);
      assert.equal(exported.body.exbook.summary.totalQuestions, 1);
      const auditPath = path.join(dataDir, "export-audit.json");
      const audit = JSON.parse(fs.readFileSync(auditPath, "utf8"));
      assert.equal(audit[0].questionCount, 1);
      assert.deepEqual(audit[0].questionIds, ["base-1"]);
    },
  );
});

test("admin export with unknown ids does not write an audit entry", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-"));
  await withServer(
    {
      dataDir,
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const admin = await loginAdmin(baseUrl);
      const exported = await request(baseUrl, "/api/export/exbook", {
        method: "POST",
        token: admin.body.token,
        body: { questionIds: ["missing", "also-missing"] },
      });
      assert.equal(exported.response.status, 403);
      assert.equal(fs.existsSync(path.join(dataDir, "export-audit.json")), false);
    },
  );
});

test("admin export audit order matches ExBook payload order", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-data-"));
  await withServer(
    {
      dataDir,
      contentDir: makeFixtureContent(),
      sessionSecret: "test-secret-with-enough-length",
      adminEmail: "admin@example.com",
      adminPassword: "admin-demo",
    },
    async (baseUrl) => {
      const admin = await loginAdmin(baseUrl);
      const imported = await request(baseUrl, "/api/questions/import", {
        method: "POST",
        token: admin.body.token,
        body: {
          mode: "append",
          questions: [
            {
              id: "base-2",
              course: "Calculus",
              chapter: "Derivatives",
              difficulty: "basic",
              type: "single-choice",
              stem: "Compute d/dx x^2.",
              choices: ["x", "2x"],
              answer: 1,
              explanation: "Power rule.",
              tags: ["derivative"],
            },
          ],
        },
      });
      assert.equal(imported.response.status, 200);

      const exported = await request(baseUrl, "/api/export/exbook", {
        method: "POST",
        token: admin.body.token,
        body: { questionIds: ["base-2", "base-1"] },
      });
      assert.equal(exported.response.status, 200);
      assert.deepEqual(exported.body.exbook.summary.selectedQuestionIds, ["base-1", "base-2"]);
      const auditPath = path.join(dataDir, "export-audit.json");
      const audit = JSON.parse(fs.readFileSync(auditPath, "utf8"));
      assert.deepEqual(audit[0].questionIds, exported.body.exbook.summary.selectedQuestionIds);
    },
  );
});

test("drawings follow solution visibility without exposing scenes or inline images in the feed", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-art-"));
  await withServer({
    dataDir, contentDir: makeFixtureContent(), sessionSecret: "test-secret-with-enough-length",
    adminEmail: "admin@example.com", adminPassword: "admin-demo",
  }, async baseUrl => {
    const admin = (await loginAdmin(baseUrl)).body.token;
    const author = (await createIssuedAccount(baseUrl)).body.token;
    const viewer = (await createIssuedAccount(baseUrl, "viewer@example.com")).body.token;
    const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    const parts = ["以两段曲线在原点附近的走势为例，", "结合图形可知左右极限不同。"];
    const figures = [{caption:"原点附近", image, scene:"private-draft"}];
    const body = {questionId:"base-1", content:parts.join("\n\n"), parts, figures};
    const post = changes => request(baseUrl, "/api/discussions", {method:"POST",token:author, body:{...body,...changes}});
    for (const invalid of ["https://example.com/p.png", "data:image/svg+xml;base64,AA==", image.slice(0,-8), image+"A".repeat(1400000)]) {
      assert.equal((await post({figures:[{image:invalid,caption:""}]})).response.status,400);
    }
    assert.equal((await post({parts:["wrong",""]})).response.status,400);
    const created = await post({});
    assert.equal(created.response.status, 200);
    const id = created.body.discussion.id;
    const url = "/api/discussions/" + id;
    const fetchFigure = token => request(baseUrl,url+"/figures/0",{token});
    const review = status => request(baseUrl,url,{token:admin,method:"PATCH",body:{status}});
    const feed = (await request(baseUrl, "/api/discussions",{token:author})).body;
    assert.deepEqual(feed.discussions[0].figures,[{caption:"原点附近"}]);
    assert.deepEqual(feed.discussions[0].parts,parts);
    assert.equal((await fetchFigure(author)).body.image,image);
    assert.equal((await fetchFigure(admin)).body.image,image);
    assert.equal((await fetchFigure(viewer)).response.status,404);
    await review("approved");
    assert.equal((await fetchFigure(viewer)).body.image,image);
    await review("rejected");
    assert.equal((await fetchFigure(viewer)).response.status,404);
    await request(baseUrl,url,{token:admin,method:"DELETE"});
    assert.equal((await fetchFigure(author)).response.status,404);
    assert.equal(fs.existsSync(path.join(dataDir,"solution-art-"+id+".json")),false);
  });
});
