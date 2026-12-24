import test from "node:test";
import assert from "node:assert/strict";
import { applyNotebookTransaction, createNotebook } from "../src/magic-notebook/model.mjs";

const module = await import("../src/magic-notebook/canvas/legacy-migration.mjs").catch(() => ({}));
const { migrateNotebookToCanvasV1, validateMigratedNotebook, notebookSemanticDigest } = module;

function fixtureNotebook() {
  return createNotebook({
    id: "legacy-notebook",
    title: "高等数学错题本",
    subjectId: "calculus",
    revision: 8,
    pages: [
      {
        id: "page-a4",
        size: "A4",
        template: { kind: "grid" },
        revision: 4,
        objects: [
          { id: "ink-1", pageId: "page-a4", type: "ink", bounds: { x: 12.5, y: 20.25, width: 190, height: 88 }, style: { width: 2.5, color: "#1f2d3d", opacity: 1 }, content: { points: [{ x: 12.5, y: 20.25, pressure: 0.6, time: 1 }], outline: [{ x: 11, y: 19 }, { x: 14, y: 22 }] } },
          { id: "pdf-1", pageId: "page-a4", type: "pdf-page", bounds: { x: 100, y: 200, width: 240, height: 320 }, transform: { scaleX: 1, scaleY: 1, rotation: 8, flipX: false, flipY: false }, locked: true, content: { sourceDocumentId: "asset:pdf-1", sourcePageIndex: 3 } },
          { id: "clip-1", pageId: "page-a4", type: "material", bounds: { x: 40, y: 520, width: 210, height: 120 }, groupId: "group-1", content: { assetId: "asset:clip-1", sourceMaterialId: "material-42", sourceClipId: "reader-clip-8", sourceLocator: { href: "https://example.test/book", page: 12 }, sourceBlockIds: ["b1", "b2"], crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } } },
        ],
      },
      { id: "page-letter", size: "Letter", orientation: "landscape", template: { kind: "cornell" }, objects: [] },
    ],
  });
}

test("migration preserves every page-space object and leaves the source untouched", () => {
  assert.equal(typeof migrateNotebookToCanvasV1, "function", "legacy migration must be implemented");
  const source = fixtureNotebook();
  const before = JSON.stringify(source);
  const migrated = migrateNotebookToCanvasV1(source);
  const validation = validateMigratedNotebook(source, migrated);

  assert.equal(validation.ok, true);
  assert.equal(migrated.canvasEngineVersion, 1);
  assert.equal(migrated.migratedFromRevision, 8);
  assert.deepEqual(migrated.pages.map(({ id, size, objects }) => ({ id, size, objects })), source.pages.map(({ id, size, objects }) => ({ id, size, objects })));
  assert.equal(JSON.stringify(source), before);
  assert.equal(source.canvasEngineVersion, undefined);
  assert.equal(Object.isFrozen(migrated), true);
});

test("migration is idempotent and the semantic digest ignores renderer metadata only", () => {
  const source = fixtureNotebook();
  const once = migrateNotebookToCanvasV1(source);
  const twice = migrateNotebookToCanvasV1(once);

  assert.equal(validateMigratedNotebook(once, twice).ok, true);
  assert.equal(notebookSemanticDigest(source), notebookSemanticDigest(once));
  assert.equal(twice.migratedFromRevision, once.migratedFromRevision);
  const changed = { ...once, pages: once.pages.map((page, index) => index ? page : { ...page, objects: page.objects.slice(1) }) };
  assert.equal(validateMigratedNotebook(once, changed).ok, false);
});

test("normal notebook transactions retain the canvas migration marker", () => {
  const migrated = migrateNotebookToCanvasV1(fixtureNotebook());
  const changed = applyNotebookTransaction(migrated, {
    id: "tx-after-migration",
    operations: [{ type: "notebook.patch", patch: { title: "迁移后继续书写" } }],
  }).notebook;

  assert.equal(changed.canvasEngineVersion, 1);
  assert.equal(changed.migratedFromRevision, 8);
});

test("migration rejects corrupted notebooks before any upgrade marker is produced", () => {
  assert.throws(() => migrateNotebookToCanvasV1({ id: "broken", pages: [] }), /page|notebook/i);
  assert.throws(() => migrateNotebookToCanvasV1({ id: "broken", pages: [{ id: "p1", size: { width: -1, height: 100 } }] }), /positive|dimension/i);
  assert.throws(() => validateMigratedNotebook(fixtureNotebook(), { id: "broken" }), /page|notebook/i);
});
