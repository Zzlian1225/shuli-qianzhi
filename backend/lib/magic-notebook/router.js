const repository = require("./repository");

class MagicNotebookHttpError extends Error {
  constructor(status, message, code = "magic_notebook_error") { super(message); this.status = status; this.code = code; }
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req, maximum = 1_048_576) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.byteLength; if (size > maximum) throw new MagicNotebookHttpError(413, "Request body is too large.", "body_too_large"); chunks.push(chunk); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new MagicNotebookHttpError(400, "Request body must be valid JSON.", "invalid_json"); }
}

function decodeId(value) {
  let decoded;
  try { decoded = decodeURIComponent(value); } catch { throw new MagicNotebookHttpError(400, "Invalid magic notebook path.", "invalid_path"); }
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/i.test(decoded)) throw new MagicNotebookHttpError(400, "Invalid magic notebook path.", "invalid_path");
  return decoded;
}

function createMagicNotebookRouter({ database, aiClient = null, clock = () => new Date(), randomUUID } = {}) {
  if (!database) throw new TypeError("magic notebook database is required");
  function matches(pathname) { return pathname === "/api/magic-notebooks" || /^\/api\/magic-notebooks\/[^/]+(?:\/(?:transactions|transaction-batches|answers))?$/.test(pathname); }
  async function dispatch(req, res, { url, method, user }) {
    const ownerId = user?.email;
    if (!ownerId) throw new MagicNotebookHttpError(401, "Login required.", "login_required");
    if (url.pathname === "/api/magic-notebooks" && method === "GET") return sendJson(res, 200, { notebooks: repository.listNotebooks(database, ownerId) });
    if (url.pathname === "/api/magic-notebooks" && method === "POST") return sendJson(res, 201, { notebook: repository.createNotebook(database, ownerId, await readJson(req), { clock, randomUUID }) });
    const match = url.pathname.match(/^\/api\/magic-notebooks\/([^/]+)(?:\/(transactions|transaction-batches|answers))?$/);
    if (!match) throw new MagicNotebookHttpError(404, "Not found.", "not_found");
    const notebookId = decodeId(match[1]);
    if (!match[2] && method === "GET") {
      const notebook = repository.loadNotebook(database, ownerId, notebookId);
      if (!notebook) throw new MagicNotebookHttpError(404, "Magic notebook not found.", "not_found");
      return sendJson(res, 200, { notebook });
    }
    if (match[2] === "transactions" && method === "POST") {
      const result = repository.applyTransaction(database, ownerId, notebookId, await readJson(req), { clock, randomUUID });
      if (!result) throw new MagicNotebookHttpError(404, "Magic notebook not found.", "not_found");
      return sendJson(res, 200, result);
    }
    if (match[2] === "transaction-batches" && method === "POST") {
      const result = repository.applyTransactionBatches(database, ownerId, notebookId, await readJson(req, 5_242_880), { clock, randomUUID });
      if (!result) throw new MagicNotebookHttpError(404, "Magic notebook not found.", "not_found");
      return sendJson(res, 200, result);
    }
    if (match[2] === "answers" && method === "POST") {
      if (!aiClient) throw new MagicNotebookHttpError(503, "Magic notebook AI is not configured.", "ai_not_configured");
      const notebook = repository.loadNotebook(database, ownerId, notebookId);
      if (!notebook) throw new MagicNotebookHttpError(404, "Magic notebook not found.", "not_found");
      const input = await readJson(req, 2_097_152);
      const page = notebook.pages.find((item) => item.id === input.pageId);
      if (!page) throw new MagicNotebookHttpError(400, "Answer source page does not belong to this notebook.", "invalid_page");
      if (input.pageRevision !== undefined && Number(input.pageRevision) !== page.revision) throw new MagicNotebookHttpError(409, "Answer source page revision is stale.", "stale_page_revision");
      const result = await aiClient.requestAnswer(input, { signal: req.signal });
      return sendJson(res, 200, result);
    }
    throw new MagicNotebookHttpError(405, "Method not allowed.", "method_not_allowed");
  }
  async function handle(req, res, context) {
    try { await dispatch(req, res, context); }
    catch (error) { sendJson(res, Number(error.status) || 400, { error: error.message || "Bad request.", code: error.code || "bad_request" }); }
  }
  return { matches, handle };
}

module.exports = { MagicNotebookHttpError, createMagicNotebookRouter };
