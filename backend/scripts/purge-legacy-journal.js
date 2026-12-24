"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CONFIRMATION = "DELETE-LEGACY-JOURNAL";
const LEGACY_FILES = Object.freeze(["journal.sqlite", "journal.sqlite-wal", "journal.sqlite-shm"]);
const LEGACY_ASSET_ROOT = "journal-assets";

function assertAbsoluteDataDir(dataDir) {
  if (typeof dataDir !== "string" || !path.isAbsolute(dataDir)) throw new TypeError("--data-dir must be an absolute path");
  const root = path.resolve(dataDir);
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TypeError("dataDir must be a real directory, not a symbolic link or reparse point");
  return root;
}

function exactChild(root, name) {
  const target = path.resolve(root, name);
  if (path.dirname(target) !== root || path.basename(target) !== name) throw new RangeError("legacy purge target escaped dataDir");
  return target;
}

function targetRecord(root, name, expectedKind) {
  const target = exactChild(root, name);
  if (!fs.existsSync(target)) return null;
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink()) throw new TypeError(`${name} is a symbolic link or reparse point`);
  if (expectedKind === "file" && !stat.isFile()) throw new TypeError(`${name} is not an approved legacy file`);
  if (expectedKind === "directory" && !stat.isDirectory()) throw new TypeError(`${name} is not an approved legacy directory`);
  return { name, path: target, kind: expectedKind, bytes: expectedKind === "file" ? stat.size : null };
}

function planLegacyJournalPurge({ dataDir } = {}) {
  const root = assertAbsoluteDataDir(dataDir);
  const targets = [
    ...LEGACY_FILES.map((name) => targetRecord(root, name, "file")),
    targetRecord(root, LEGACY_ASSET_ROOT, "directory"),
  ].filter(Boolean);
  const targetNames = new Set(targets.map((item) => item.name));
  const preserved = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => !targetNames.has(entry.name))
    .map((entry) => ({ name: entry.name, kind: entry.isDirectory() ? "directory" : "file" }))
    .sort((left, right) => left.name.localeCompare(right.name));
  return { dataDir: root, targets, preserved, backupCreated: false };
}

function purgeLegacyJournal({ dataDir, confirm } = {}) {
  if (confirm !== CONFIRMATION) throw new TypeError(`Permanent deletion requires --confirm ${CONFIRMATION}`);
  const plan = planLegacyJournalPurge({ dataDir });
  for (const target of plan.targets) {
    if (target.kind === "directory") fs.rmSync(target.path, { recursive: true, force: false });
    else fs.rmSync(target.path, { force: false });
  }
  const remaining = plan.targets.filter((target) => fs.existsSync(target.path));
  if (remaining.length) throw new Error(`Legacy purge verification failed: ${remaining.map((item) => item.name).join(", ")}`);
  return { ...plan, deleted: plan.targets, verified: true };
}

function readArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--data-dir") result.dataDir = argv[++index];
    else if (argv[index] === "--confirm") result.confirm = argv[++index];
    else throw new TypeError(`Unknown argument: ${argv[index]}`);
  }
  return result;
}

if (require.main === module) {
  try {
    const options = readArgs(process.argv.slice(2));
    const plan = planLegacyJournalPurge(options);
    process.stdout.write(`${JSON.stringify({ phase: "before", ...plan }, null, 2)}\n`);
    const result = purgeLegacyJournal(options);
    process.stdout.write(`${JSON.stringify({ phase: "after", verified: result.verified, deleted: result.deleted, preserved: result.preserved, backupCreated: false }, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { CONFIRMATION, LEGACY_FILES, LEGACY_ASSET_ROOT, planLegacyJournalPurge, purgeLegacyJournal };
