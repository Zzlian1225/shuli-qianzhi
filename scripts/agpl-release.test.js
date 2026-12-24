const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const root = path.join(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8").replace(/\r\n/g, "\n");
// Freeze the complete vendored text from production baseline bc052b1. Release checks
// must work in a clean checkout without an ignored, developer-local upstream clone.
const baselineHashes = {
  LICENSE: "4df3c306dddaaf4baffdff5ca820cc679ac8cd6dc263c6a74517783e42fa7a3b",
  NOTICE: "ad62f1aa825b8c2d13c2ad0bb343c8b71ef66ab118733697c393c92bed23aa16",
};
const hash = text => createHash("sha256").update(text.trimEnd()).digest("hex");

test("the release carries the complete upstream AGPL-3.0-only license", () => {
  const upstreamLicense = read("src", "magic-notebook", "penecho", "LICENSE");
  assert.equal(hash(upstreamLicense), baselineHashes.LICENSE);
  assert.equal(read("LICENSE").trimEnd(), upstreamLicense.trimEnd());
  assert.equal(read("src", "magic-notebook", "penecho", "LICENSE").trimEnd(), upstreamLicense.trimEnd());
  assert.match(upstreamLicense, /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(upstreamLicense, /Version 3, 19 November 2007/);
});

test("the PenEcho 0.6.0 notice is preserved beside the derivative implementation", () => {
  const upstreamNotice = read("src", "magic-notebook", "penecho", "NOTICE");
  assert.equal(hash(upstreamNotice), baselineHashes.NOTICE);
  assert.equal(read("src", "magic-notebook", "penecho", "NOTICE").trimEnd(), upstreamNotice.trimEnd());
  assert.match(upstreamNotice, /Copyright \(C\) 2026 PenEcho authors and contributors/);
  assert.match(upstreamNotice, /SPDX-License-Identifier: AGPL-3\.0-only/);
});

test("the product notice identifies modifications, source access, and independent branding", () => {
  const notice = read("NOTICE");
  assert.match(notice, /PenEcho 0\.6\.0/);
  assert.match(notice, /https:\/\/github\.com\/penecho\/penecho/);
  assert.match(notice, /2026-07-22/);
  assert.match(notice, /independent modified version/i);
  assert.match(notice, /not endorsed by|no endorsement/i);
  assert.match(notice, /\/source\.html/);

  const trademarks = read("TRADEMARKS.md");
  assert.match(trademarks, /数理千知/);
  assert.match(trademarks, /魔法笔记/);
  assert.match(trademarks, /PenEcho/);
  assert.match(trademarks, /not affiliated|not endorsed/i);
});

test("frontend and backend packages declare the derivative license", () => {
  assert.equal(JSON.parse(read("package.json")).license, "AGPL-3.0-only");
  assert.equal(JSON.parse(read("backend", "package.json")).license, "AGPL-3.0-only");
});
