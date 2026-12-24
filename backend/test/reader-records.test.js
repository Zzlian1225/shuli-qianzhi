const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createApp } = require("../lib/app");

const MATERIAL = "reader-public";
function anchor(materialId = MATERIAL, overrides = {}) {
  return { schemaVersion: 1, materialId, revision: "a".repeat(64), blockId: "b".repeat(64), fingerprint: "c".repeat(64), occurrences: 1, offset: 0.25, quote: "原文段落", ...overrides };
}
function mutation(overrides = {}) {
  const materialId = overrides.materialId || MATERIAL;
  return { baseVersion: 0, mutationId: "mutation-create", kind: "annotation", materialId, anchor: anchor(materialId), body: "我的私人批注", title: "思考", deleted: false, ...overrides };
}
async function request(baseUrl, pathname, { method = "GET", token, body, rawBody } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  return { status: response.status, body: await response.json() };
}
async function startServer(dataDir) {
  const app = createApp({ dataDir, contentDir: path.resolve(__dirname, "../.."), sessionSecret: "reader-records-secret-at-least-24-chars", adminEmail: "admin@example.com", adminPassword: "admin-demo" });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { app, baseUrl: `http://127.0.0.1:${server.address().port}`, async close() { await new Promise(resolve => server.close(resolve)); await app.close(); } };
}
async function withServer(run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-reader-records-"));
  const materials = [
    { id: MATERIAL, status: "approved", authorEmail: "alice@example.com" },
    { id: "reader-private-alice", status: "pending", authorEmail: "alice@example.com" },
    { id: "reader-private-bob", status: "pending", authorEmail: "bob@example.com" },
    { id: "reader-hidden-alice", status: "hidden", authorEmail: "alice@example.com" },
  ];
  fs.writeFileSync(path.join(dataDir, "materials.json"), JSON.stringify(materials));
  let server = await startServer(dataDir);
  const api = (pathname, options) => request(server.baseUrl, pathname, options);
  try {
    const adminLogin = await api("/api/auth/login", { method: "POST", body: { email: "admin@example.com", password: "admin-demo" } });
    assert.equal(adminLogin.status, 200);
    const admin = adminLogin.body.token;
    const issued = await api("/api/admin/accounts/batch", { method: "POST", token: admin, body: { accounts: ["alice", "bob"].map(name => ({ email: `${name}@example.com`, password: "reader-test" })) } });
    assert.equal(issued.status, 200);
    const login = async name => {
      const response = await api("/api/auth/login", { method: "POST", body: { email: `${name}@example.com`, password: "reader-test" } });
      assert.equal(response.status, 200);
      return response.body.token;
    };
    const alice = await login("alice");
    const bob = await login("bob");
    await run({ api, alice, bob, admin, dataDir, materials,
      put: (id, body, token = alice) => api(`/api/reader/records/${encodeURIComponent(id)}`, { method: "PUT", token, body }),
      list: (materialId = MATERIAL, token = alice) => api(`/api/reader/records?materialId=${encodeURIComponent(materialId)}`, { token }),
      restart: async () => { await server.close(); server = await startServer(dataDir); },
    });
  } finally {
    await server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

test("reader records require verified login for reads and writes", async () => {
  await withServer(async ({ api, alice }) => {
    for (const token of [undefined, `${alice.slice(0, -8)}tampered`]) {
      assert.equal((await api(`/api/reader/records?materialId=${MATERIAL}`, { token })).status, 401);
      assert.equal((await api("/api/reader/records/note-1", { method: "PUT", token, body: mutation({ owner: "alice@example.com" }) })).status, 401);
    }
  });
});

test("same record IDs and client owner fields cannot cross account boundaries", async () => {
  await withServer(async ({ put, list, alice, bob, admin }) => {
    const first = await put("note-1", mutation({ owner: "bob@example.com", userEmail: "bob@example.com", role: "admin" }));
    assert.equal(first.status, 200);
    assert.equal(first.body.record.version, 1);
    assert.equal(first.body.record.id, "note-1");
    assert.equal(Number.isFinite(Date.parse(first.body.record.updatedAt)), true);
    assert.equal("owner" in first.body.record, false);
    assert.deepEqual((await list(MATERIAL, bob)).body.records, []);
    assert.deepEqual((await list(MATERIAL, admin)).body.records, []);
    assert.equal((await put("note-1", mutation({ body: "Bob private", mutationId: "mutation-create" }), bob)).status, 200);
    assert.equal((await list(MATERIAL, alice)).body.records[0].body, "我的私人批注");
    assert.equal((await list(MATERIAL, bob)).body.records[0].body, "Bob private");
  });
});

test("record access follows built-in and submitted material read permissions", async () => {
  await withServer(async ({ put, list, alice, bob, admin }) => {
    assert.equal((await put("alice-note", mutation({ materialId: "reader-private-alice" }))).status, 200);
    assert.equal((await list("reader-private-alice", bob)).status, 404);
    assert.equal((await put("stolen-note", mutation({ materialId: "reader-private-alice" }), bob)).status, 404);
    assert.equal((await list("reader-private-bob", alice)).status, 404);
    assert.equal((await list("reader-hidden-alice", alice)).status, 404);
    assert.equal((await list("reader-hidden-alice", admin)).status, 200);
    assert.equal((await list("does-not-exist", admin)).status, 404);
    const { BUILTIN_MATERIAL_CATALOG } = await import("../../src/materials/catalog.mjs");
    const builtInId = BUILTIN_MATERIAL_CATALOG[0].id;
    assert.equal((await put("built-in-note", mutation({ materialId: builtInId, mutationId: "built-in-write" }))).status, 200);
    assert.equal((await list(builtInId)).body.records[0].materialId, builtInId);
  });
});

test("revoked material permission blocks reads, updates, retries and material reassignment", async () => {
  await withServer(async ({ put, list, dataDir, materials, bob }) => {
    const original = mutation();
    assert.equal((await put("note-1", original, bob)).status, 200);
    fs.writeFileSync(path.join(dataDir, "materials.json"), JSON.stringify(materials.map(row => row.id === MATERIAL ? { ...row, status: "hidden" } : row)));
    assert.equal((await list(MATERIAL, bob)).status, 404);
    assert.equal((await put("note-1", original, bob)).status, 404);
    assert.equal((await put("note-1", mutation({ baseVersion: 1, mutationId: "update", body: "changed" }), bob)).status, 404);
    assert.equal((await put("note-1", mutation({ baseVersion: 1, mutationId: "move", materialId: "reader-private-bob" }), bob)).status, 404);
  });
});

test("optimistic updates preserve the winner and return current record on conflict", async () => {
  await withServer(async ({ put, list }) => {
    assert.equal((await put("note-1", mutation())).status, 200);
    const updates = await Promise.all([
      put("note-1", mutation({ baseVersion: 1, mutationId: "update-a", body: "device A" })),
      put("note-1", mutation({ baseVersion: 1, mutationId: "update-b", body: "device B" })),
    ]);
    assert.deepEqual(updates.map(row => row.status).sort(), [200, 409]);
    const winner = updates.find(row => row.status === 200).body.record;
    assert.equal(winner.version, 2);
    assert.deepEqual(updates.find(row => row.status === 409).body.current, winner);
    assert.deepEqual((await list()).body.records, [winner]);
    assert.equal((await put("missing", mutation({ baseVersion: 7, mutationId: "missing-update" }))).status, 409);
    assert.equal((await put("note-1", mutation({ baseVersion: 2, mutationId: "move", materialId: "reader-private-alice" }))).status, 409);
  });
});

test("duplicate mutations are idempotent across later writes and reject altered payloads", async () => {
  await withServer(async ({ put, list }) => {
    const original = mutation();
    const created = await put("note-1", original);
    assert.equal(created.status, 200);
    assert.deepEqual(await put("note-1", original), created);
    const changed = await put("note-1", mutation({ baseVersion: 1, mutationId: "update", body: "新版" }));
    assert.equal(changed.status, 200);
    const retry = await put("note-1", original);
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.body.record, changed.body.record);
    assert.equal((await put("note-1", { ...original, body: "reused mutation with altered text" })).status, 409);
    assert.equal((await put("note-2", original)).status, 409);
    assert.deepEqual((await list()).body.records, [changed.body.record]);
  });
});

test("invalid record fields, anchors and oversized bodies cannot create records", async () => {
  await withServer(async ({ api, put, list, alice }) => {
    const invalid = [null, [], mutation({ kind: "public" }), mutation({ baseVersion: -1 }), mutation({ baseVersion: "0" }), mutation({ baseVersion: 0.5 }),
      mutation({ mutationId: "../bad" }), mutation({ mutationId: "x".repeat(129) }), mutation({ body: "x".repeat(5001) }), mutation({ title: "x".repeat(301) }),
      mutation({ body: {} }), mutation({ deleted: "false" }), mutation({ anchor: null }), mutation({ anchor: anchor("another-material") }),
      ...[{ schemaVersion: 2 }, { revision: "bad" }, { blockId: "" }, { fingerprint: "bad" }, { occurrences: 0 }, { offset: -0.1 }, { offset: 1.01 }, { quote: "x".repeat(1001) }].map(value => mutation({ anchor: anchor(MATERIAL, value) })),
    ];
    for (const body of invalid) assert.equal((await put("note-1", body)).status, 400, JSON.stringify(body));
    assert.equal((await put("bad/id", mutation())).status, 400);
    assert.equal((await put("x".repeat(129), mutation())).status, 400);
    assert.equal((await api("/api/reader/records", { token: alice })).status, 400);
    assert.equal((await api(`/api/reader/records?materialId=${MATERIAL}&materialId=${MATERIAL}`, { token: alice })).status, 400);
    assert.equal((await api("/api/reader/records/note-1", { method: "PUT", token: alice, rawBody: "{" })).status, 400);
    assert.equal((await api("/api/reader/records/note-1", { method: "PUT", token: alice, body: mutation({ extra: "x".repeat(70000) }) })).status, 413);
    assert.deepEqual((await list()).body.records, []);
  });
});

test("deletions retain sync tombstones with cleared note text and support position records", async () => {
  await withServer(async ({ put, list }) => {
    assert.equal((await put("note-1", mutation())).status, 200);
    const deleted = await put("note-1", mutation({ baseVersion: 1, mutationId: "delete", deleted: true }));
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.record.deleted, true);
    assert.equal(deleted.body.record.body, "");
    assert.equal(deleted.body.record.title, "");
    assert.equal(deleted.body.record.version, 2);
    assert.deepEqual((await list()).body.records, [deleted.body.record]);
    const position = await put("position-1", mutation({ kind: "position", mutationId: "position", body: "", title: "", anchor: anchor(MATERIAL, { offset: 0.9 }) }));
    assert.equal(position.status, 200);
    assert.equal(position.body.record.anchor.offset, 0.9);
    assert.equal((await list()).body.records.length, 2);
  });
});

test("record and mutation persistence survives restart and health exposes no private paths", async () => {
  await withServer(async ({ put, list, restart, api, dataDir }) => {
    const created = await put("note-1", mutation());
    assert.equal(created.status, 200);
    assert.equal(fs.existsSync(path.join(dataDir, "reader.sqlite")), true);
    await restart();
    assert.deepEqual((await list()).body.records, [created.body.record]);
    assert.deepEqual(await put("note-1", mutation()), created);
    const health = await api("/api/health");
    assert.equal(health.body.reader.ok, true);
    assert.equal(JSON.stringify(health.body).includes(dataDir), false);
    assert.equal(JSON.stringify(health.body).includes("reader.sqlite"), false);
  });
});

test("per-account material quota bounds list size including tombstones and permits updates", async () => {
  await withServer(async ({ put, list, bob }) => {
    for (let index = 0; index < 500; index++) {
      const response = await put(`note-${index}`, mutation({ mutationId: `create-${index}`, deleted: index === 0 }));
      assert.equal(response.status, 200);
    }
    assert.equal((await put("overflow", mutation({ mutationId: "overflow" }))).status, 429);
    assert.equal((await list()).body.records.length, 500);
    assert.equal((await put("note-1", mutation({ baseVersion: 1, mutationId: "update-at-quota", body: "仍可编辑" }))).status, 200);
    assert.equal((await put("note-1", mutation(), bob)).status, 200);
    assert.equal((await list(MATERIAL, bob)).body.records.length, 1);
  });
});

test("reader database configuration cannot escape its data directory", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-reader-path-"));
  let app;
  try {
    assert.throws(() => {
      app = createApp({ dataDir: path.join(root, "data"), readerDatabasePath: path.join(root, "outside.sqlite") });
    }, /reader database path must stay inside dataDir/);
    assert.equal(fs.existsSync(path.join(root, "outside.sqlite")), false);
  } finally {
    await app?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("private selected-text anchors persist exact UTF-16 coordinates and reject malformed selections", async () => {
  await withServer(async ({ put, list, restart }) => {
    const selection = { start: 3, end: 7, text: "😀原文", prefix: "这里是", suffix: "的后文" };
    const created = await put("selected", mutation({ anchor: anchor(MATERIAL, { selection }) }));
    assert.equal(created.status, 200);
    assert.deepEqual(created.body.record.anchor.selection, selection);
    await restart();
    assert.deepEqual((await list()).body.records[0].anchor.selection, selection);
    const invalid = [null, [], {}, { ...selection, start: -1 }, { ...selection, start: 3.5 }, { ...selection, end: 3 }, { ...selection, end: 1_000_001 }, { ...selection, text: "原文" }, { ...selection, text: "    " }, { ...selection, prefix: "x".repeat(65) }, { ...selection, suffix: false }, { start: 0, end: 1001, text: "x".repeat(1001), prefix: "", suffix: "" }];
    for (let index = 0; index < invalid.length; index++) assert.equal((await put(`invalid-${index}`, mutation({ mutationId: `invalid-${index}`, anchor: anchor(MATERIAL, { selection: invalid[index] }) }))).status, 400, JSON.stringify(invalid[index]));
    assert.equal((await list()).body.records.length, 1);
  });
});
