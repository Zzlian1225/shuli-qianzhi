const assert = require("node:assert/strict");
const test = require("node:test");
const cosmos = require("../learning-cosmos.js");

function fixture() {
  return {
    galaxies: cosmos.buildGalaxyModel([
      { id: "analysis", course: "数学分析", title: "数学分析进阶", chapters: [{ id: "limits", label: "函数极限", aliases: ["收敛性"] }] },
      { id: "calculus", course: "高等数学", title: "高等数学", chapters: [{ id: "limits", label: "函数极限" }] },
    ]),
    materials: [
      { id: "pdf-1", title: "函数极限讲义", course: "数学分析", chapter: "函数极限", tags: ["ε-δ"] },
      { id: "pdf-1", title: "重复记录", course: "数学分析" },
      { id: "private-allowed", title: "自己的读书笔记", course: "数学分析", visibility: "private" },
      { id: "hidden", title: "隐藏的资料", status: "hidden" },
      { id: "deleted", title: "已删除资料", deletedAt: "2026-10-30" },
    ],
    questions: [
      { id: "q-1", course: "数学分析", chapter: "函数极限", stem: "<p>证明 <strong>函数极限</strong>的唯一性</p>", explanation: "不能从解答中泄露的关键词", tags: ["证明题"] },
      { id: "q-2", course: "高等数学", chapter: "函数极限", stem: "求 $\\lim_{x\\to0} \\sin(x)/x$", tags: ["三角函数"] },
    ],
  };
}

test("catalog only indexes supplied records, keeps allowed private material and drops hidden or deleted records", () => {
  const source = fixture();
  const before = JSON.stringify(source);
  const index = cosmos.buildSearchIndex(source);
  assert.deepEqual(index.filter(item => item.kind === "material").map(item => item.materialId), ["pdf-1", "private-allowed"]);
  assert.equal(cosmos.searchCatalog(index, "隐藏").length, 0);
  assert.equal(cosmos.searchCatalog(index, "解答中泄露").length, 0);
  assert.equal(cosmos.searchCatalog(index, "自己的读书")[0].materialId, "private-allowed");
  assert.equal(JSON.stringify(source), before);
});

test("same chapter names in different courses keep distinct destinations and readable context", () => {
  const results = cosmos.searchCatalog(cosmos.buildSearchIndex(fixture()), "函数极限", { kind: "chapter" });
  assert.equal(results.length, 2);
  assert.deepEqual(results.map(item => [item.routeId, item.chapterId, item.course]), [["analysis", "limits", "数学分析"], ["calculus", "limits", "高等数学"]]);
  assert.equal(new Set(results.map(item => item.key)).size, 2);
});

test("search combines course and topic terms and retains chapter aliases", () => {
  const index = cosmos.buildSearchIndex(fixture());
  assert.equal(cosmos.searchCatalog(index, "高等数学 函数极限", { kind: "chapter" })[0].routeId, "calculus");
  assert.equal(cosmos.searchCatalog(index, "收敛性", { kind: "chapter" })[0].routeId, "analysis");
  assert.equal(cosmos.searchCatalog(index, "证明题", { kind: "question" })[0].questionId, "q-1");
});

test("question search produces safe plain text and points to the exact question", () => {
  const [result] = cosmos.searchCatalog(cosmos.buildSearchIndex(fixture()), "唯一性", { kind: "question" });
  assert.equal(result.questionId, "q-1");
  assert.equal(result.title, "证明 函数极限 的唯一性");
  assert.equal(result.routeId, "analysis");
  assert.equal(result.chapterId, "limits");
  assert.equal(result.title.includes("<"), false);
});

test("empty and unmatched queries stay empty and result limits are bounded", () => {
  const index = cosmos.buildSearchIndex(fixture());
  assert.deepEqual(cosmos.searchCatalog(index, "  "), []);
  assert.deepEqual(cosmos.searchCatalog(index, "不存在的物理课程"), []);
  assert.equal(cosmos.searchCatalog(index, "函数", { limit: 2 }).length, 2);
});

test("search ranks exact titles before body-only matches and normalizes full width Latin input", () => {
  const index = cosmos.buildSearchIndex({ materials: [
    { id: "body", title: "附录", description: "ANOVA 的使用说明" },
    { id: "exact", title: "ANOVA" },
  ] });
  assert.deepEqual(cosmos.searchCatalog(index, "ａｎｏｖａ").map(item => item.materialId), ["exact", "body"]);
});

test("course aliases map imported material to its canonical route without replacing the original course label", () => {
  const galaxies = cosmos.buildGalaxyModel([{ id: "calculus", course: "高等数学", subjectKeywords: ["考研高数"], chapters: [] }]);
  const index = cosmos.buildSearchIndex({ galaxies, materials: [{ id: "alias-pdf", title: "微积分示例讲义", course: "考研高数" }] });
  const [result] = cosmos.searchCatalog(index, "微积分示例讲义");
  assert.equal(result.routeId, "calculus");
  assert.equal(result.course, "考研高数");
});
