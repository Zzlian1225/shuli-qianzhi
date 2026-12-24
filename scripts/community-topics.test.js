const assert = require("node:assert/strict");
const test = require("node:test");

const {
  sortCommunityTopics,
  summarizeTopicVotes,
  validateCommunityTopic,
  validateCommunityTopicComment,
  validateCommunityTopicVote,
} = require("../community-reviews");

test("users can publish an independent topic instead of selecting a fixed course", () => {
  const topic = validateCommunityTopic({
    title: "考研复习是否应该先完成一轮题库？",
    category: "学习方法",
    content: "我目前每天有四小时复习时间，想比较先完整刷题与边学边刷两种路线的实际收益。",
    tags: ["考研", "复习规划", "题库"],
  });
  assert.equal(topic.title, "考研复习是否应该先完成一轮题库？");
  assert.equal(topic.category, "学习方法");
  assert.deepEqual(topic.tags, ["考研", "复习规划", "题库"]);
  assert.equal("objectType" in topic, false);
  assert.equal("objectId" in topic, false);
});

test("topic votes expose ham, pull and net score without duplicate voter inflation", () => {
  const votes = [
    { voterId: "a", direction: "ham", status: "approved" },
    { voterId: "b", direction: "pull", status: "approved" },
    { voterId: "a", direction: "pull", status: "approved" },
    { voterId: "c", direction: "ham", status: "pending" },
  ];
  assert.deepEqual(summarizeTopicVotes(votes), {
    ham: 0,
    pull: 2,
    total: 2,
    score: -2,
    direction: "拉",
  });
  assert.deepEqual(validateCommunityTopicVote({ direction: "ham" }), { direction: "ham" });
  assert.throws(() => validateCommunityTopicVote({ direction: "like" }), /夯|拉/);
});

test("topic comments support replies and topic sorting supports hot, latest and controversial", () => {
  const reply = validateCommunityTopicComment({ content: "这个时间预算很关键，我建议先做一周对照记录。", parentId: "comment-1" });
  assert.equal(reply.parentId, "comment-1");

  const topics = [
    { id: "old-hot", createdAt: "2026-08-10T00:00:00.000Z", votes: Array.from({ length: 9 }, (_, index) => ({ voterId: `h-${index}`, direction: "ham", status: "approved" })), comments: [{ status: "approved" }] },
    { id: "new", createdAt: "2026-08-11T08:00:00.000Z", votes: [], comments: [] },
    { id: "split", createdAt: "2026-08-11T02:00:00.000Z", votes: [
      ...Array.from({ length: 4 }, (_, index) => ({ voterId: `a-${index}`, direction: "ham", status: "approved" })),
      ...Array.from({ length: 4 }, (_, index) => ({ voterId: `b-${index}`, direction: "pull", status: "approved" })),
    ], comments: [] },
  ];
  assert.equal(sortCommunityTopics(topics, "latest", Date.parse("2026-08-11T09:00:00.000Z"))[0].id, "new");
  assert.equal(sortCommunityTopics(topics, "hot", Date.parse("2026-08-11T09:00:00.000Z"))[0].id, "old-hot");
  assert.equal(sortCommunityTopics(topics, "controversial", Date.parse("2026-08-11T09:00:00.000Z"))[0].id, "split");
});
