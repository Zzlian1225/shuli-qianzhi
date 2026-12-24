const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { createApp } = require("../lib/app");

const MATERIAL = "discussion-public";
const selection = { start: 2, end: 4, text: "原文", prefix: "这是", suffix: "段落" };
function anchor(materialId = MATERIAL, overrides = {}) {
  return { schemaVersion: 1, materialId, revision: "a".repeat(64), blockId: "b".repeat(64), fingerprint: "c".repeat(64), occurrences: 1, offset: 0.25, quote: "这是原文段落", ...overrides };
}
function comment(overrides = {}) {
  const materialId = overrides.materialId || MATERIAL;
  return { visibility: "public", materialId, anchor: anchor(materialId), body: "公开讨论", parentId: null, ...overrides };
}
function query(source = anchor(), cursor) {
  const fields = ["materialId", "revision", "blockId", "fingerprint", "occurrences"];
  const params = new URLSearchParams(fields.map(key => [key, String(source[key])]));
  if (cursor !== undefined) params.set("cursor", cursor);
  return `/api/reader/discussions?${params}`;
}
async function request(baseUrl, pathname, { method = "GET", token, body, rawBody } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  return { status: response.status, body: await response.json() };
}
async function withServer(run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-reader-discussions-"));
  const materials = [
    { id: MATERIAL, status: "approved", authorEmail: "alice@example.com" },
    { id: "discussion-other", status: "approved", authorEmail: "alice@example.com" },
    { id: "alice-pending", status: "pending", authorEmail: "alice@example.com" },
    { id: "alice-rejected", status: "rejected", authorEmail: "alice@example.com" },
    { id: "alice-hidden", status: "hidden", authorEmail: "alice@example.com" },
  ];
  fs.writeFileSync(path.join(dataDir, "materials.json"), JSON.stringify(materials));
  let now = Date.parse("2026-09-01T00:00:00.000Z");
  let app, server, baseUrl;
  const start = async () => {
    app = createApp({ dataDir, contentDir: path.resolve(__dirname, "../.."), sessionSecret: "discussion-tests-secret-at-least-24-chars", adminEmail: "admin@example.com", adminPassword: "admin-demo", clock: () => new Date(now) });
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  };
  const close = async () => { await new Promise(resolve => server.close(resolve)); await app.close(); };
  const api = (pathname, options) => request(baseUrl, pathname, options);
  await start();
  try {
    const adminLogin = await api("/api/auth/login", { method: "POST", body: { email: "admin@example.com", password: "admin-demo" } });
    assert.equal(adminLogin.status, 200);
    const admin = adminLogin.body.token;
    assert.equal((await api("/api/admin/accounts/batch", { method: "POST", token: admin, body: { accounts: ["alice", "bob"].map(name => ({ email: `${name}@example.com`, password: "reader-test" })) } })).status, 200);
    const login = async name => {
      const response = await api("/api/auth/login", { method: "POST", body: { email: `${name}@example.com`, password: "reader-test" } });
      assert.equal(response.status, 200);
      return response.body.token;
    };
    const alice = await login("alice"), bob = await login("bob");
    await run({ api, alice, bob, admin, dataDir, materials,
      put: (id, body = comment(), token = alice) => api(`/api/reader/discussions/${encodeURIComponent(id)}`, { method: "PUT", token, body }),
      remove: (id, token = alice) => api(`/api/reader/discussions/${encodeURIComponent(id)}`, { method: "DELETE", token }),
      list: (source = anchor(), token = alice, cursor) => api(query(source, cursor), { token }),
      summary: (materialId = MATERIAL, token = alice) => api(`/api/reader/discussions/summary?materialId=${encodeURIComponent(materialId)}`, { token }),
      advance: milliseconds => { now += milliseconds; },
      restart: async () => { await close(); await start(); },
      getApp: () => app,
    });
  } finally { await close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
}

test("discussion reads, writes and deletion require verified authentication", async () => {
  await withServer(async ({ api, alice }) => {
    for (const token of [undefined, `${alice.slice(0, -8)}tampered`]) {
      for (const pathname of [query(), `/api/reader/discussions/summary?materialId=${MATERIAL}`]) assert.equal((await api(pathname, { token })).status, 401);
      assert.equal((await api("/api/reader/discussions/one", { method: "PUT", token, body: comment() })).status, 401);
      assert.equal((await api("/api/reader/discussions/one", { method: "DELETE", token })).status, 401);
    }
  });
});

test("publishing is explicit, public responses omit account data, and private records stay private", async () => {
  await withServer(async ({ api, alice, bob, put, list, summary }) => {
    const privateResponse = await api("/api/reader/records/private-one", { method: "PUT", token: alice, body: { baseVersion: 0, mutationId: "private-one", kind: "annotation", materialId: MATERIAL, anchor: anchor(), body: "私人草稿", title: "", deleted: false } });
    assert.equal(privateResponse.status, 200);
    assert.deepEqual((await summary()).body.groups, []);
    for (const visibility of [undefined, "private", true]) assert.equal((await put("missing-visibility", comment({ visibility }))).status, 400);
    const created = await put("one", comment({ anchor: anchor(MATERIAL, { selection }), ownerEmail: "bob@example.com", authorName: "spoofed", role: "admin" }));
    assert.equal(created.status, 200);
    assert.deepEqual(created.body.comment.anchor.selection, selection);
    assert.equal(created.body.comment.canDelete, true);
    assert.match(created.body.comment.authorName, /^数理同学·/);
    const publicList = await list(anchor(), bob);
    assert.equal(publicList.status, 200);
    assert.equal(publicList.body.comments.length, 1);
    assert.equal(publicList.body.comments[0].body, "公开讨论");
    assert.equal(publicList.body.comments[0].canDelete, false);
    assert.equal(/example\.com|ownerEmail|authorEmail|spoofed/.test(JSON.stringify(publicList.body)), false);
    const counts = (await summary(MATERIAL, bob)).body.groups;
    assert.equal(counts.length, 1);
    assert.equal(counts[0].count, 1);
    assert.equal("selection" in counts[0].anchor, false);
    assert.deepEqual((await api(`/api/reader/records?materialId=${MATERIAL}`, { token: bob })).body.records, []);
  });
});

test("unshared materials cannot have public discussion even when their owner or admin can read them", async () => {
  await withServer(async ({ api, put, list, summary, alice, bob, admin, getApp }) => {
    assert.equal((await api("/api/reader/records?materialId=alice-pending", { token: alice })).status, 200);
    for (const materialId of ["alice-pending", "alice-rejected", "alice-hidden", "missing"]) {
      for (const token of [alice, bob, admin]) {
        assert.equal((await put(`unshared-${materialId}`, comment({ materialId }), token)).status, 404, `publish ${materialId}`);
        assert.equal((await list(anchor(materialId), token)).status, 404, `list ${materialId}`);
        assert.equal((await summary(materialId, token)).status, 404, `summary ${materialId}`);
      }
    }
    assert.equal(getApp().readerDiscussionsDatabase.prepare("SELECT COUNT(*) AS count FROM reader_discussions").get().count, 0);
  });
});

test("public discussion supports built-ins and rechecks visibility while keeping admin deletion available", async () => {
  await withServer(async ({ put, list, summary, remove, bob, admin, materials, dataDir }) => {
    const { BUILTIN_MATERIAL_CATALOG } = await import("../../src/materials/catalog.mjs");
    const builtInId = BUILTIN_MATERIAL_CATALOG[0].id;
    assert.equal((await put("builtin", comment({ materialId: builtInId }))).status, 200);
    assert.equal((await list(anchor(builtInId), bob)).body.comments[0].id, "builtin");
    assert.equal((await summary(builtInId, bob)).body.groups[0].count, 1);
    assert.equal((await put("visible", comment(), bob)).status, 200);
    fs.writeFileSync(path.join(dataDir, "materials.json"), JSON.stringify(materials.map(row => row.id === MATERIAL ? { ...row, status: "hidden" } : row)));
    for (const token of [bob, admin]) {
      assert.equal((await list(anchor(), token)).status, 404);
      assert.equal((await summary(MATERIAL, token)).status, 404);
      assert.equal((await put("visible", comment(), token)).status, 404);
      assert.equal((await put("new-hidden", comment(), token)).status, 404);
    }
    assert.equal((await remove("visible", bob)).status, 404);
    assert.equal((await remove("visible", admin)).status, 200);
  });
});

test("discussion lists require the exact revision, block and fingerprint even for unchanged unique paragraphs", async () => {
  await withServer(async ({ put, list, summary }) => {
    assert.equal((await put("original")).status, 200);
    assert.equal((await put("selected", comment({ anchor: anchor(MATERIAL, { selection, offset: 0.7 }) }))).status, 200);
    assert.equal((await list(anchor(MATERIAL, { occurrences: 2 }))).body.comments.length, 2);
    assert.equal((await list(anchor(MATERIAL, { blockId: "different" }))).body.comments.length, 0);
    assert.equal((await list(anchor(MATERIAL, { revision: "d".repeat(64) }))).body.comments.length, 0);
    assert.equal((await list(anchor(MATERIAL, { revision: "d".repeat(64), blockId: "moved" }))).body.comments.length, 0);
    assert.equal((await list(anchor(MATERIAL, { revision: "d".repeat(64), occurrences: 2 }))).body.comments.length, 0);
    assert.equal((await list(anchor(MATERIAL, { fingerprint: "f".repeat(64) }))).body.comments.length, 0);
    assert.equal((await put("duplicate", comment({ anchor: anchor(MATERIAL, { blockId: "duplicate", occurrences: 2 }) }))).status, 200);
    const nextRevision = anchor(MATERIAL, { revision: "e".repeat(64) });
    assert.equal((await put("new-version", comment({ anchor: nextRevision }))).status, 200);
    assert.deepEqual((await list()).body.comments.map(row => row.id), ["original", "selected"]);
    assert.deepEqual((await list(nextRevision)).body.comments.map(row => row.id), ["new-version"]);
    assert.deepEqual((await summary()).body.groups.map(row => ({ revision: row.anchor.revision, blockId: row.anchor.blockId, count: row.count })), [
      { revision: "a".repeat(64), blockId: "b".repeat(64), count: 2 },
      { revision: "a".repeat(64), blockId: "duplicate", count: 1 },
      { revision: "e".repeat(64), blockId: "b".repeat(64), count: 1 },
    ]);
  });
});

test("replies cannot cross revisions even when the paragraph fingerprint is unchanged", async () => {
  await withServer(async ({ put, list }) => {
    assert.equal((await put("parent")).status, 200);
    const nextRevision = anchor(MATERIAL, { revision: "d".repeat(64) });
    assert.equal((await put("cross-version-reply", comment({ parentId: "parent", anchor: nextRevision }))).status, 400);
    assert.equal((await put("moved-reply", comment({ parentId: "parent", anchor: { ...nextRevision, blockId: "moved" } }))).status, 400);
    assert.deepEqual((await list(nextRevision)).body.comments, []);
    assert.deepEqual((await list()).body.comments.map(row => row.id), ["parent"]);
  });
});

test("replies require a live parent in the same paragraph and survive parent removal", async () => {
  await withServer(async ({ put, list, summary, remove, bob, admin }) => {
    assert.equal((await put("parent")).status, 200);
    assert.equal((await put("reply", comment({ parentId: "parent", body: "回复" }), bob)).status, 200);
    assert.equal((await put("missing", comment({ parentId: "no-parent" }))).status, 404);
    assert.equal((await put("wrong-paragraph", comment({ parentId: "parent", anchor: anchor(MATERIAL, { blockId: "other" }) }))).status, 400);
    assert.equal((await put("wrong-fingerprint", comment({ parentId: "parent", anchor: anchor(MATERIAL, { fingerprint: "f".repeat(64) }) }))).status, 400);
    assert.equal((await put("wrong-material", comment({ materialId: "discussion-other", parentId: "parent" }))).status, 400);
    assert.equal((await summary()).body.groups[0].count, 2);
    assert.equal((await remove("parent", bob)).status, 403);
    assert.equal((await remove("parent")).status, 200);
    assert.equal((await remove("parent")).status, 200);
    const replies = (await list()).body.comments;
    assert.equal(replies.length, 1);
    assert.equal(replies[0].id, "reply");
    assert.equal(replies[0].parentId, "parent");
    assert.equal((await summary()).body.groups[0].count, 1);
    assert.equal((await put("late", comment({ parentId: "parent" }))).status, 404);
    assert.equal((await list(anchor(), admin)).body.comments[0].canDelete, true);
    assert.equal((await remove("reply", admin)).status, 200);
    assert.deepEqual((await summary()).body.groups, []);
  });
});

test("immutable public creates are idempotent under concurrent retry and deleted IDs stay deleted after restart", async () => {
  await withServer(async ({ put, list, summary, remove, restart, bob, dataDir }) => {
    const results = await Promise.all([put("one"), put("one")]);
    assert.deepEqual(results.map(row => row.status), [200, 200]);
    assert.deepEqual(results[0], results[1]);
    assert.equal((await summary()).body.groups[0].count, 1);
    assert.equal((await put("one", comment({ body: "edited" }))).status, 409);
    assert.equal((await put("one", comment(), bob)).status, 409);
    assert.equal((await remove("one")).status, 200);
    await restart();
    assert.equal((await put("one")).status, 410);
    assert.deepEqual((await list()).body.comments, []);
    const database = new DatabaseSync(path.join(dataDir, "reader-discussions.sqlite"));
    try {
      const row = database.prepare("SELECT body, deleted, anchor_json FROM reader_discussions WHERE id = ?").get("one");
      assert.equal(row.body, "");
      assert.equal(row.deleted, 1);
      assert.equal(row.anchor_json, "{}");
    } finally { database.close(); }
  });
});

test("keyset pagination remains stable while earlier comments are deleted and later ones added", async () => {
  await withServer(async ({ put, list, remove, advance }) => {
    for (let index = 0; index < 53; index++) {
      advance(60_001);
      assert.equal((await put(`comment-${index}`)).status, 200);
    }
    const first = await list();
    assert.equal(first.status, 200);
    assert.equal(first.body.comments.length, 50);
    assert.deepEqual(first.body.comments.map(row => row.id), Array.from({ length: 50 }, (_, index) => `comment-${index}`));
    assert.match(first.body.nextCursor, /^[1-9][0-9]*$/);
    assert.equal((await remove("comment-0")).status, 200);
    assert.equal((await put("comment-53")).status, 200);
    const second = await list(anchor(), undefined, first.body.nextCursor);
    assert.deepEqual(second.body.comments.map(row => row.id), ["comment-50", "comment-51", "comment-52", "comment-53"]);
    assert.equal(second.body.nextCursor, null);
  });
});

test("malformed anchors, queries, IDs, text and oversized requests are rejected before storage", async () => {
  await withServer(async ({ api, alice, put, list, summary }) => {
    const invalidSelections = [null, [], {}, { ...selection, start: -1 }, { ...selection, start: 2.5 }, { ...selection, end: 2 }, { ...selection, end: 1_000_001 }, { ...selection, text: "长短不符" }, { ...selection, text: "  " }, { ...selection, prefix: "x".repeat(65) }, { ...selection, suffix: 3 }, { start: 0, end: 1001, text: "x".repeat(1001), prefix: "", suffix: "" }];
    const badBodies = [null, [], comment({ body: "" }), comment({ body: " \n " }), comment({ body: 1 }), comment({ body: "x".repeat(5001) }), comment({ body: "a\u0000b" }), comment({ parentId: 123 }), comment({ parentId: "bad/id" }), comment({ anchor: anchor("different") }), ...invalidSelections.map(value => comment({ anchor: anchor(MATERIAL, { selection: value }) }))];
    for (const body of badBodies) assert.equal((await put("bad", body)).status, 400, JSON.stringify(body));
    for (const id of ["bad/id", "x".repeat(129)]) {
      assert.equal((await put(id)).status, 400);
      assert.equal((await api(`/api/reader/discussions/${encodeURIComponent(id)}`, { method: "DELETE", token: alice })).status, 400);
    }
    assert.equal((await api("/api/reader/discussions/bad", { method: "PUT", token: alice, rawBody: "{" })).status, 400);
    assert.equal((await api("/api/reader/discussions/bad", { method: "PUT", token: alice, body: comment({ extra: "x".repeat(70000) }) })).status, 413);
    for (const cursor of ["-1", "1.5", "01", "Infinity", "1 OR 1", "9007199254740992", ""]) assert.equal((await list(anchor(), alice, cursor)).status, 400, cursor);
    for (const pathname of ["/api/reader/discussions", "/api/reader/discussions/summary", `${query()}&materialId=${MATERIAL}`, `${query()}&cursor=1&cursor=2`, `/api/reader/discussions/summary?materialId=${MATERIAL}&materialId=${MATERIAL}`]) assert.equal((await api(pathname, { token: alice })).status, 400, pathname);
    assert.deepEqual((await summary()).body.groups, []);
  });
});

test("public creation rate limits are persistent per account and do not block retries or deletion", async () => {
  await withServer(async ({ put, remove, restart, bob, advance }) => {
    for (let index = 0; index < 20; index++) assert.equal((await put(`burst-${index}`)).status, 200);
    assert.equal((await put("overflow")).status, 429);
    assert.equal((await put("burst-0")).status, 200);
    assert.equal((await remove("burst-0")).status, 200);
    await restart();
    assert.equal((await put("after-restart")).status, 429);
    assert.equal((await put("bob", comment(), bob)).status, 200);
    advance(60_001);
    assert.equal((await put("after-window")).status, 200);
  });
});

test("account and material storage quotas include tombstones and leave retry and delete available", async () => {
  await withServer(async ({ put, remove, advance, bob, getApp }) => {
    assert.equal((await put("seed")).status, 200);
    const database = getApp().readerDiscussionsDatabase;
    const seed = database.prepare("SELECT * FROM reader_discussions WHERE id = 'seed'").get();
    const insert = database.prepare("INSERT INTO reader_discussions(id,owner_email,material_id,anchor_json,revision,block_id,fingerprint,occurrences,body,parent_id,created_at,created_ms,request_hash,deleted) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    for (let index = 1; index < 500; index++) insert.run(`quota-${index}`, seed.owner_email, seed.material_id, "{}", seed.revision, seed.block_id, seed.fingerprint, 1, "", null, seed.created_at, seed.created_ms, seed.request_hash, 1);
    advance(60_001);
    assert.equal((await put("account-overflow")).status, 429);
    assert.equal((await put("seed")).status, 200);
    assert.equal((await remove("seed")).status, 200);
    assert.equal((await put("account-still-full")).status, 429);
    assert.equal((await put("bob-seed", comment(), bob)).status, 200);
    for (let index = 501; index < 2000; index++) insert.run(`material-quota-${index}`, `fixture-${index}@example.com`, seed.material_id, "{}", seed.revision, seed.block_id, seed.fingerprint, 1, "", null, seed.created_at, seed.created_ms, seed.request_hash, 1);
    assert.equal((await put("material-overflow", comment(), bob)).status, 429);
  });
});

test("independent discussion storage survives restart without changing private schema and health hides paths", async () => {
  await withServer(async ({ put, list, restart, api, dataDir, getApp }) => {
    const created = await put("persistent");
    assert.equal(created.status, 200);
    assert.equal(fs.existsSync(path.join(dataDir, "reader-discussions.sqlite")), true);
    assert.equal(getApp().readerDatabase.prepare("PRAGMA user_version").get().user_version, 1);
    assert.deepEqual(getApp().readerDatabase.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row => row.name), ["reader_mutations", "reader_records"]);
    const previousDatabase = getApp().readerDiscussionsDatabase;
    await restart();
    assert.throws(() => previousDatabase.prepare("SELECT 1"), /not open|closed/i);
    assert.deepEqual((await list()).body.comments, [created.body.comment]);
    const health = await api("/api/health");
    assert.equal(health.body.readerDiscussions.ok, true);
    assert.equal(health.body.reader.ok, true);
    assert.equal(health.body.magicNotebook.ok, true);
    assert.equal(health.body.focus.ok, true);
    assert.equal(JSON.stringify(health.body).includes(dataDir), false);
    assert.equal(JSON.stringify(health.body).includes(".sqlite"), false);
  });
});

test("discussion database rejects outside paths and startup failure releases owned databases", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-discussion-path-"));
  let app;
  try {
    assert.throws(() => { app = createApp({ dataDir: path.join(root, "data"), readerDiscussionsDatabasePath: path.join(root, "outside.sqlite") }); }, /discussion database path must stay inside dataDir/);
    assert.equal(fs.existsSync(path.join(root, "outside.sqlite")), false);
    // On Windows an open WAL handle prevents directory removal; successful cleanup proves startup released it.
    fs.rmSync(path.join(root, "data"), { recursive: true, force: true });
  } finally { await app?.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
