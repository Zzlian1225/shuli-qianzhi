const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { createApp } = require("../lib/app");

async function request(baseUrl, pathname, { method = "GET", token, body } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { response, body: text ? JSON.parse(text) : null };
}

async function account(baseUrl, email) {
  const admin = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: "admin@example.com", password: "admin-demo" } });
  await request(baseUrl, "/api/admin/accounts/batch", { method: "POST", token: admin.body.token, body: { accounts: [{ email, password: "123456" }] } });
  return (await request(baseUrl, "/api/auth/login", { method: "POST", body: { email, password: "123456" } })).body.token;
}

async function withServer(run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-magic-api-"));
  const contentDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-magic-content-"));
  fs.writeFileSync(path.join(contentDir, "questions.json"), '{"questions":[]}', "utf8");
  const app = createApp({ dataDir, contentDir, sessionSecret: "magic-test-secret-with-enough-length", adminEmail: "admin@example.com", adminPassword: "admin-demo", startJournalJobs: false });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`, app); }
  finally {
    await new Promise((resolve) => server.close(resolve));
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(contentDir, { recursive: true, force: true });
  }
}

test("magic notebook routes require authentication and isolate owners", async () => {
  await withServer(async (baseUrl) => {
    assert.equal((await request(baseUrl, "/api/magic-notebooks")).response.status, 401);
    const ownerToken = await account(baseUrl, "owner@example.com");
    const otherToken = await account(baseUrl, "other@example.com");
    const created = await request(baseUrl, "/api/magic-notebooks", { method: "POST", token: ownerToken, body: { title: "实变函数魔法笔记", subjectId: "real-analysis", pageSize: "A4", ownerId: "other@example.com" } });
    assert.equal(created.response.status, 201);
    assert.equal(created.body.notebook.title, "实变函数魔法笔记");
    assert.equal(created.body.notebook.pages.length, 1);
    assert.equal(created.body.notebook.pages[0].size.width, 595.28);
    assert.equal(created.body.notebook.ownerId, undefined);
    assert.equal((await request(baseUrl, `/api/magic-notebooks/${created.body.notebook.id}`, { token: otherToken })).response.status, 404);
    assert.equal((await request(baseUrl, "/api/magic-notebooks", { token: otherToken })).body.notebooks.length, 0);
  });
});

test("transactions are atomic, ordered, and idempotent", async () => {
  await withServer(async (baseUrl) => {
    const token = await account(baseUrl, "writer@example.com");
    const created = await request(baseUrl, "/api/magic-notebooks", { method: "POST", token, body: { title: "几何", subjectId: "geometry" } });
    const notebook = created.body.notebook;
    const transaction = {
      id: "tx-atomic-1",
      operations: [
        { type: "page.add", page: { id: "page-second", sizeName: "A5", orientation: "portrait", size: { width: 419.53, height: 595.28 }, template: { kind: "grid" }, objects: [] } },
        { type: "object.put", pageId: notebook.pages[0].id, object: { id: "answer-group-1", type: "answer", bounds: { x: 24, y: 200, width: 420, height: 160 }, style: { opacity: 1 }, content: { sourceObjectIds: ["ink-1"], answer: { conclusion: "成立", steps: [{ title: "验证", content: "条件满足" }] } } } },
      ],
    };
    const first = await request(baseUrl, `/api/magic-notebooks/${notebook.id}/transactions`, { method: "POST", token, body: transaction });
    assert.equal(first.response.status, 200);
    assert.equal(first.body.duplicate, false);
    assert.deepEqual(first.body.notebook.pages.map((page) => page.id), [notebook.pages[0].id, "page-second"]);
    assert.equal(first.body.notebook.pages[0].objects[0].type, "answer");
    const duplicate = await request(baseUrl, `/api/magic-notebooks/${notebook.id}/transactions`, { method: "POST", token, body: transaction });
    assert.equal(duplicate.response.status, 200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(duplicate.body.notebook.pages.length, 2);
    const invalid = await request(baseUrl, `/api/magic-notebooks/${notebook.id}/transactions`, { method: "POST", token, body: { id: "tx-bad", operations: [{ type: "object.put", pageId: "missing", object: { id: "x", type: "text" } }] } });
    assert.equal(invalid.response.status, 400);
    assert.equal((await request(baseUrl, `/api/magic-notebooks/${notebook.id}`, { token })).body.notebook.pages.length, 2);
  });
});

test("transaction batches apply once and reject sequence gaps without mutation", async () => {
  await withServer(async (baseUrl) => {
    const token = await account(baseUrl, "batch-writer@example.com");
    const created = await request(baseUrl, "/api/magic-notebooks", { method: "POST", token, body: { title: "Calculus", subjectId: "analysis" } });
    const notebook = created.body.notebook;
    const firstBatch = {
      reason: "idle",
      batches: [{
        batchId: "batch-notebook-1-1",
        notebookId: notebook.id,
        firstSequence: 1,
        lastSequence: 1,
        transactions: [{ id: "tx-batch-1", operations: [{ type: "notebook.patch", patch: { title: "Calculus I" } }] }],
      }],
    };

    const first = await request(baseUrl, `/api/magic-notebooks/${notebook.id}/transaction-batches`, { method: "POST", token, body: firstBatch });
    assert.equal(first.response.status, 200);
    assert.equal(first.body.duplicate, false);
    assert.equal(first.body.lastSequence, 1);
    assert.deepEqual(first.body.acknowledgedBatchIds, ["batch-notebook-1-1"]);
    assert.equal(first.body.notebook.title, "Calculus I");
    assert.equal(first.body.notebook.revision, 1);

    const duplicate = await request(baseUrl, `/api/magic-notebooks/${notebook.id}/transaction-batches`, { method: "POST", token, body: firstBatch });
    assert.equal(duplicate.response.status, 200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(duplicate.body.notebook.revision, 1);

    const gap = await request(baseUrl, `/api/magic-notebooks/${notebook.id}/transaction-batches`, {
      method: "POST",
      token,
      body: { reason: "max-wait", batches: [{ batchId: "batch-notebook-3-3", notebookId: notebook.id, firstSequence: 3, lastSequence: 3, transactions: [{ id: "tx-batch-3", operations: [{ type: "notebook.patch", patch: { title: "MUTATED" } }] }] }] },
    });
    assert.equal(gap.response.status, 409);
    assert.equal(gap.body.code, "sequence_gap");
    const unchanged = await request(baseUrl, `/api/magic-notebooks/${notebook.id}`, { token });
    assert.equal(unchanged.body.notebook.title, "Calculus I");
    assert.equal(unchanged.body.notebook.revision, 1);
  });
});

test("health reports the isolated magic database without exposing disk paths", async () => {
  await withServer(async (baseUrl) => {
    const result = await request(baseUrl, "/api/health");
    assert.equal(result.response.status, 200);
    assert.equal(result.body.magicNotebook.ok, true);
    assert.equal(JSON.stringify(result.body).includes("magic-notebook.sqlite"), false);
  });
});

test("legacy journal APIs are permanently retired with a clear replacement", async () => {
  await withServer(async (baseUrl) => {
    const result = await request(baseUrl, "/api/journals");
    assert.equal(result.response.status, 410);
    assert.equal(result.body.replacement, "/api/magic-notebooks");
  });
});
