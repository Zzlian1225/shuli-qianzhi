import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeObsidianBatch,
  normalizeObsidianMaterial,
  parseObsidianFrontmatter,
  stableObsidianMaterialId,
} from "../src/materials/obsidian-normalizer.mjs";

const digest = (value) => `sha256:${String(value).length}`;

test("frontmatter normalizes learning fields, list syntax, aliases, and order", () => {
  const parsed = parseObsidianFrontmatter(`---\ntitle: 闭集判定\nchapter: 点集\ntags:\n  - 定理\n  - 重点\naliases: [闭集, closed set]\norder: 12\n---\n# 正文`);
  assert.equal(parsed.fields.title, "闭集判定");
  assert.deepEqual(parsed.fields.tags, ["定理", "重点"]);
  assert.deepEqual(parsed.fields.aliases, ["闭集", "closed set"]);
  assert.equal(parsed.fields.order, 12);
  assert.equal(parsed.body, "# 正文");
});

test("material ids depend on normalized allowlisted paths, never traversal order", () => {
  const first = stableObsidianMaterialId("实变函数复习/章节/闭集.md");
  assert.equal(first, stableObsidianMaterialId("实变函数复习\\章节\\闭集.md"));
  assert.notEqual(first, stableObsidianMaterialId("高数二轮/章节/闭集.md"));
  assert.match(first, /^obsidian-[\p{Letter}\p{Number}-]+-[0-9a-f]{8}$/u);
});

test("normalizer preserves source lineage and converts wikilinks, callouts, and safe embeds", () => {
  const result = normalizeObsidianMaterial({
    relativePath: "实变函数复习/章节/闭集.md",
    allowedFolder: "实变函数复习",
    folderName: "实变函数复习",
    course: "实变函数",
    hashContent: digest,
    markdown: `---\ntitle: 闭集判定\ntags: [定理, 重点]\naliases: [闭集]\n---\n> [!THEOREM] 闭集判定\n> 设 $E'\\subset E$。\n\n关联 [[开集#定义|开集定义]]。\n\n![[assets/diagram.png|320]]`,
  });
  assert.equal(result.material.schemaVersion, 2);
  assert.equal(result.material.contentHash, digest(result.material.contentMarkdown));
  assert.deepEqual(result.material.aliases, ["闭集"]);
  assert.match(result.material.contentMarkdown, /> \[!theorem\] 闭集判定/);
  assert.match(result.material.contentMarkdown, /\[开集定义\]\(material-reader\.html\?id=obsidian-/);
  assert.match(result.material.contentMarkdown, /!\[diagram\]\(\/assets\/obsidian\//);
  assert.equal(result.assets[0].sourcePath, "实变函数复习/章节/assets/diagram.png");
  assert.equal(result.material.sourceLocator.vaultRelativePath, "实变函数复习/章节/闭集.md");
  assert.deepEqual(result.diagnostics, []);
});

test("unsafe attachments become diagnostics without escaping the learning folder", () => {
  const result = normalizeObsidianMaterial({
    relativePath: "实变函数复习/闭集.md",
    allowedFolder: "实变函数复习",
    folderName: "实变函数复习",
    course: "实变函数",
    hashContent: digest,
    markdown: "# 闭集\n\n![[../../私人/a.png]]",
  });
  assert.equal(result.assets.length, 0);
  assert.equal(result.diagnostics[0].code, "attachment-outside-allowlist");
  assert.match(result.material.contentMarkdown, /附件已阻止/);
});

test("batch normalization reports invalid notes and keeps valid material output", () => {
  const result = normalizeObsidianBatch([
    { relativePath: "线代/矩阵.md", allowedFolder: "线代", folderName: "线代", course: "线性代数", markdown: "# 矩阵", hashContent: digest },
    { relativePath: "../私人.md", allowedFolder: "线代", folderName: "线代", course: "线性代数", markdown: "secret", hashContent: digest },
  ]);
  assert.equal(result.materials.length, 1);
  assert.equal(result.diagnostics.some((item) => item.code === "note-outside-allowlist"), true);
});

test("direct frontmatter and Windows paths produce canonical source metadata", () => {
  const result = normalizeObsidianMaterial({
    path: "实变函数复习\\测度笔记.md",
    frontmatter: {
      title: "测度笔记",
      subject: "实变函数",
      course: "实变函数",
      chapter: "集合与测度",
      tags: ["重点", "重点"],
      attachments: ["attachments/diagram.png"],
      customReviewState: "二轮",
    },
    markdown: "# 测度笔记\n\n正文",
    hashContent: digest,
  });

  assert.equal(result.material.schemaVersion, 2);
  assert.equal(result.material.subjectId, "real-analysis");
  assert.equal(result.material.course, "实变函数");
  assert.equal(result.material.chapter, "集合与测度");
  assert.equal(result.material.sourceType, "obsidian");
  assert.deepEqual(result.material.tags, ["实变函数", "实变函数复习", "重点"]);
  assert.deepEqual(result.material.attachments, ["实变函数复习/attachments/diagram.png"]);
  assert.equal(result.material.sourceMetadata.customReviewState, "二轮");
  assert.equal(result.material.sourceLocator.vaultRelativePath, "实变函数复习/测度笔记.md");
});

test("missing optional Obsidian metadata receives stable filterable defaults", () => {
  const result = normalizeObsidianMaterial({ path: "线代\\矩阵.md", markdown: "# 矩阵", hashContent: digest });
  assert.equal(result.material.title, "矩阵");
  assert.equal(result.material.course, "线代");
  assert.equal(result.material.subjectId, "linear-algebra");
  assert.deepEqual(result.material.attachments, []);
});
