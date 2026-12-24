const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { createMagicNotebookAiClient } = require("../lib/magic-notebook/ai-client");
const { createApp } = require("../lib/app");

const VALID_ANSWER = { conclusion: "极限等于 1。", steps: [{ title: "使用重要极限", content: "当 x 趋于 0 时，sin(x)/x 趧于 1。", latex: "\\lim_{x\\to0}\\frac{\\sin x}{x}=1" }], verification: { status: "verified", summary: "由重要极限核验。" }, mathChecks: [] };

function openAiResponse(answer) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
}

test("AI configuration permits API mode only and resolves safe provider endpoints", () => {
  assert.throws(() => createMagicNotebookAiClient({ env: { AI_PROVIDER: "codex-cli" }, fetchImpl: async () => {} }), /AI_PROVIDER must be api/);
  assert.throws(() => createMagicNotebookAiClient({ env: { AI_PROVIDER: "api", AI_API_FORMAT: "openai", AI_API_URL: "https://user:secret@example.test/v1", AI_API_KEY: "key", AI_API_MODEL: "model" }, fetchImpl: async () => {} }), /credentials/);
});

test("OpenAI-compatible requests enforce structured concise answers without returning credentials", async () => {
  let captured;
  const client = createMagicNotebookAiClient({
    env: { AI_PROVIDER: "api", AI_API_FORMAT: "openai", AI_API_URL: "https://example.test/v1", AI_API_KEY: "top-secret", AI_API_MODEL: "math-model", AI_TIMEOUT_SECONDS: "2" },
    fetchImpl: async (url, options) => { captured = { url, options }; return openAiResponse(VALID_ANSWER); },
  });
  const result = await client.requestAnswer({ promptText: "求 sin x / x 在 0 处的极限", promptMode: "solution", sourceObjectIds: ["ink-1"], sourceBox: { x: 20, y: 30, width: 200, height: 80 }, sourceImageData: "data:image/png;base64,iVBORw0KGgo=" });
  assert.equal(captured.url, "https://example.test/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, "Bearer top-secret");
  const body = JSON.parse(captured.options.body);
  assert.equal(body.response_format.type, "json_object");
  assert.match(body.messages[0].content, /原始笔迹始终保留/);
  assert.match(body.messages[0].content, /1–5/);
  assert.equal(body.messages[1].content[1].type, "image_url");
  assert.equal(body.messages[1].content[1].image_url.url, "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(result.answer.conclusion, VALID_ANSWER.conclusion);
  assert.equal(result.quality.ok, true);
  assert.equal(JSON.stringify(result).includes("top-secret"), false);
  assert.equal(result.provider.format, "openai");
});

test("one constrained repair is attempted, while repeated quality failure returns no renderable answer", async () => {
  let calls = 0;
  const client = createMagicNotebookAiClient({
    env: { AI_PROVIDER: "api", AI_API_FORMAT: "openai", AI_API_URL: "https://example.test/v1", AI_API_KEY: "secret", AI_API_MODEL: "model" },
    fetchImpl: async () => { calls += 1; return calls === 1 ? openAiResponse({ conclusion: "", steps: [] }) : openAiResponse(VALID_ANSWER); },
  });
  const repaired = await client.requestAnswer({ promptText: "求极限" });
  assert.equal(calls, 2);
  assert.equal(repaired.repaired, true);

  const broken = createMagicNotebookAiClient({
    env: { AI_PROVIDER: "api", AI_API_FORMAT: "openai", AI_API_URL: "https://example.test/v1", AI_API_KEY: "secret", AI_API_MODEL: "model" },
    fetchImpl: async () => openAiResponse({ conclusion: "", steps: [] }),
  });
  await assert.rejects(() => broken.requestAnswer({ promptText: "求极限" }), (error) => error.status === 422 && error.answer === undefined && error.code === "answer_quality_failed");
});

test("AI requests time out through AbortController", async () => {
  const client = createMagicNotebookAiClient({
    env: { AI_PROVIDER: "api", AI_API_FORMAT: "anthropic", AI_API_URL: "https://example.test", AI_API_KEY: "secret", AI_API_MODEL: "model", AI_TIMEOUT_SECONDS: "0.01" },
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true })),
  });
  await assert.rejects(() => client.requestAnswer({ promptText: "求极限" }), (error) => error.status === 504 && error.code === "ai_timeout");
});

async function apiRequest(baseUrl, pathname, { method = "GET", token, body } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text(); return { response, body: text ? JSON.parse(text) : null };
}

test("answer route is owner scoped and never returns a rejected answer", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-magic-ai-api-"));
  const contentDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-magic-ai-content-"));
  fs.writeFileSync(path.join(contentDir, "questions.json"), '{"questions":[]}', "utf8");
  const magicAiClient = { requestAnswer: async () => ({ answer: VALID_ANSWER, quality: { ok: true, warnings: [], checks: [] }, provider: { format: "openai", model: "model" }, repaired: false }) };
  const app = createApp({ dataDir, contentDir, sessionSecret: "magic-ai-test-secret-with-length", adminEmail: "admin@example.com", adminPassword: "admin-demo", startJournalJobs: false, magicAiClient });
  const server = http.createServer(app); await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)); const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const admin = await apiRequest(baseUrl, "/api/auth/login", { method: "POST", body: { email: "admin@example.com", password: "admin-demo" } });
    const token = admin.body.token;
    const created = await apiRequest(baseUrl, "/api/magic-notebooks", { method: "POST", token, body: { title: "AI", subjectId: "analysis" } });
    const result = await apiRequest(baseUrl, `/api/magic-notebooks/${created.body.notebook.id}/answers`, { method: "POST", token, body: { pageId: created.body.notebook.pages[0].id, pageRevision: 0, promptText: "求极限", sourceBox: { x: 20, y: 30, width: 200, height: 80 } } });
    assert.equal(result.response.status, 200);
    assert.equal(result.body.answer.conclusion, VALID_ANSWER.conclusion);
    assert.equal(JSON.stringify(result.body).includes("owner_id"), false);
  } finally {
    await new Promise((resolve) => server.close(resolve)); await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(contentDir, { recursive: true, force: true });
  }
});
