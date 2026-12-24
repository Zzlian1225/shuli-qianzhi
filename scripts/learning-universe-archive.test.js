const assert = require("node:assert/strict");
const test = require("node:test");

const {
  archiveCounts,
  archiveLinks,
  buildSubjectArchive,
  chooseRecentSubject,
  matchSubjectRecord,
  normalizeSubjectId,
  subjectSearchTerms,
  createUniverseArchiveController,
} = require("../learning-universe-archive.js");

const galaxy = {
  id: "real-analysis",
  title: "实变函数复习线",
  course: "实变函数",
  aliases: ["实分析"],
  chapters: [{ id: "measure", title: "集合与测度", aliases: ["测度论"] }],
};

test("subject identity and search terms retain stable course aliases", () => {
  assert.equal(normalizeSubjectId(" 实变函数 / 复习线 "), "实变函数-复习线");
  assert.deepEqual(subjectSearchTerms(galaxy, galaxy.chapters[0]), ["real-analysis", "实变函数复习线", "实变函数", "实分析", "measure", "集合与测度", "测度论"]);
  assert.equal(matchSubjectRecord({ course: "实分析", chapter: "测度论" }, { galaxy, chapter: galaxy.chapters[0] }), true);
  assert.equal(matchSubjectRecord({ course: "大学物理" }, { galaxy }), false);
});

test("archive joins notes, visible resources, journals, and progress without duplicating source entities", () => {
  const note = { id: "note-1", title: "测度速记", course: "实变函数", chapter: "集合与测度", updatedAt: "2026-07-17T12:00:00.000Z" };
  const unassigned = { id: "note-loose", title: "待归类灵感", body: "没有科目信息" };
  const resource = { id: "material-1", title: "实变函数复习指南", course: "实变函数", status: "approved", readerHref: "material-reader.html?id=material-1" };
  const rejected = { id: "material-rejected", title: "退回资料", course: "实变函数", status: "rejected" };
  const journal = { id: "journal-1", title: "实变函数手账", subjectId: "real-analysis", updatedAt: "2026-07-18T00:00:00.000Z" };
  const archive = buildSubjectArchive({ galaxy, chapter: galaxy.chapters[0], notes: [note, unassigned], materials: [resource, rejected], journals: [journal], progress: { answered: { q1: { correct: true } }, currentRouteId: "real-analysis" } });
  assert.deepEqual(archive.notes.map((item) => item.id), ["note-1"]);
  assert.deepEqual(archive.resources.map((item) => item.id), ["material-1"]);
  assert.deepEqual(archive.journals.map((item) => item.id), ["journal-1"]);
  assert.deepEqual(archive.unassignedNotes.map((item) => item.id), ["note-loose"]);
  assert.equal(archive.notes[0].record, note);
  assert.equal(archive.resources[0].record, resource);
  assert.equal(archive.journals[0].record, journal);
  assert.deepEqual(archiveCounts(archive), { notes: 1, resources: 1, journals: 1, total: 3 });
  assert.equal(archive.progress.current, true);
});

test("archive links preserve material IDs and provide stable journal entry points", () => {
  const links = archiveLinks({ galaxy, resource: { id: "material-1" }, journal: { id: "journal-1" } });
  assert.equal(links.resource, "material-reader.html?id=material-1");
  assert.equal(links.newJournal, "workspace.html?create=1&subject=real-analysis");
  assert.equal(links.journal, "magic-notebook.html?id=journal-1");
});

test("recent subject selection prefers the persisted route and then newest activity", () => {
  const archives = [
    { subject: { id: "physics" }, lastActivityAt: "2026-07-18T10:00:00.000Z" },
    { subject: { id: "real-analysis" }, lastActivityAt: "2026-07-17T10:00:00.000Z" },
  ];
  assert.equal(chooseRecentSubject(archives, { currentRouteId: "real-analysis" }).subject.id, "real-analysis");
  assert.equal(chooseRecentSubject(archives, {}).subject.id, "physics");
});

test("materials harbor exports subject-scoped collection helpers", () => {
  const harbor = require("../materials-harbor.js");
  assert.equal(typeof harbor.collectDomMaterials, "function");
  assert.equal(typeof harbor.collectCourses, "function");
  assert.equal(typeof harbor.materialsForSubject, "function");
  assert.deepEqual(harbor.materialsForSubject([
    { id: "m1", courseId: "analysis", courseTitle: "实变函数" },
    { id: "m2", courseId: "physics", courseTitle: "大学物理" },
  ], { courseIds: ["analysis"], terms: ["实变函数"] }).map((item) => item.id), ["m1"]);
});

test("archive controller factory is available to browser and server-side contracts", () => {
  assert.equal(typeof createUniverseArchiveController, "function");
});
