const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { planLegacyJournalPurge, purgeLegacyJournal } = require("../scripts/purge-legacy-journal");

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-purge-journal-"));
  fs.writeFileSync(path.join(root, "journal.sqlite"), "old-db");
  fs.writeFileSync(path.join(root, "journal.sqlite-wal"), "old-wal");
  fs.writeFileSync(path.join(root, "journal.sqlite-shm"), "old-shm");
  fs.writeFileSync(path.join(root, "magic-notebook.sqlite"), "new-db");
  fs.writeFileSync(path.join(root, "users.json"), "accounts");
  fs.mkdirSync(path.join(root, "journal-assets"));
  fs.writeFileSync(path.join(root, "journal-assets", "old.png"), "old-asset");
  fs.mkdirSync(path.join(root, "materials"));
  fs.writeFileSync(path.join(root, "materials", "real-analysis.md"), "keep-material");
  return root;
}

test("purge refuses missing confirmation and non-absolute data directories", () => {
  const root = fixture();
  try {
    assert.throws(() => purgeLegacyJournal({ dataDir: root, confirm: "wrong" }), /DELETE-LEGACY-JOURNAL/);
    assert.throws(() => planLegacyJournalPurge({ dataDir: "relative/server-data" }), /absolute/);
    assert.equal(fs.existsSync(path.join(root, "journal.sqlite")), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("purge deletes only exact legacy database files and the exact legacy asset root", () => {
  const root = fixture();
  try {
    const plan = planLegacyJournalPurge({ dataDir: root });
    assert.deepEqual(plan.targets.map((item) => path.basename(item.path)).sort(), ["journal-assets", "journal.sqlite", "journal.sqlite-shm", "journal.sqlite-wal"]);
    const result = purgeLegacyJournal({ dataDir: root, confirm: "DELETE-LEGACY-JOURNAL" });
    assert.equal(result.verified, true);
    assert.equal(fs.existsSync(path.join(root, "journal.sqlite")), false);
    assert.equal(fs.existsSync(path.join(root, "journal-assets")), false);
    assert.equal(fs.readFileSync(path.join(root, "magic-notebook.sqlite"), "utf8"), "new-db");
    assert.equal(fs.readFileSync(path.join(root, "users.json"), "utf8"), "accounts");
    assert.equal(fs.readFileSync(path.join(root, "materials", "real-analysis.md"), "utf8"), "keep-material");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("purge refuses a linked legacy asset root", (context) => {
  const root = fixture();
  const external = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-purge-external-"));
  fs.rmSync(path.join(root, "journal-assets"), { recursive: true, force: true });
  try {
    fs.symlinkSync(external, path.join(root, "journal-assets"), process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(external, { recursive: true, force: true });
    context.skip(`symlinks unavailable: ${error.code}`); return;
  }
  try {
    assert.throws(() => planLegacyJournalPurge({ dataDir: root }), /symbolic link|reparse point/);
    assert.equal(fs.existsSync(external), true);
  } finally { fs.rmSync(path.join(root, "journal-assets"), { force: true }); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(external, { recursive: true, force: true }); }
});
