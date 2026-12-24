const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const MAX_REQUEST_BYTES = 16 * 1024 * 1024;
const MAX_SCENE_BYTES = 12 * 1024 * 1024;
const MAX_ELEMENTS = 10000;
const MAX_OWNED_PROJECTS = 100;
const ELEMENT_TYPES = new Set(["rectangle", "diamond", "ellipse", "line", "arrow", "text", "image", "freedraw", "frame", "magicframe"]);
const MEMBER_ROLES = new Set(["viewer", "editor"]);
const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const closedDatabases = new WeakSet();

function failure(status, message, current) {
  const error = Object.assign(new Error(message), { status });
  if (current !== undefined) error.current = current;
  return error;
}
function transaction(database, callback) {
  database.exec("BEGIN IMMEDIATE");
  try { const result = callback(); database.exec("COMMIT"); return result; }
  catch (error) { try { database.exec("ROLLBACK"); } catch { /* preserve original failure */ } throw error; }
}

function openWorkbenchProjectsDatabase({ dataDir, filename = "workbench-projects.sqlite" } = {}) {
  if (!dataDir) throw new TypeError("dataDir is required");
  const root = path.resolve(dataDir), target = path.resolve(root, filename);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new RangeError("Workbench database must stay inside dataDir.");
  fs.mkdirSync(root, { recursive: true });
  const database = new DatabaseSync(target, { timeout: 5000 });
  try {
    database.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    const version = Number(database.prepare("PRAGMA user_version").get().user_version);
    if (version > 1) throw new Error("Workbench database schema is newer than supported.");
    if (version < 1) transaction(database, () => database.exec(`
      CREATE TABLE workbench_projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        owner_email TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision >= 1),
        scene_json TEXT NOT NULL CHECK(json_valid(scene_json)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_workbench_projects_owner ON workbench_projects(owner_email);
      CREATE TABLE workbench_members (
        project_id TEXT NOT NULL REFERENCES workbench_projects(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('viewer','editor')),
        joined_at TEXT NOT NULL,
        PRIMARY KEY(project_id,email)
      );
      CREATE INDEX idx_workbench_members_email ON workbench_members(email,project_id);
      CREATE TABLE workbench_invitations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES workbench_projects(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('viewer','editor')),
        status TEXT NOT NULL CHECK(status IN ('pending','accepted','revoked')),
        created_at TEXT NOT NULL,
        accepted_at TEXT
      );
      CREATE INDEX idx_workbench_invitations_recipient ON workbench_invitations(email,status);
      CREATE UNIQUE INDEX idx_workbench_invitations_pending ON workbench_invitations(project_id,email) WHERE status='pending';
      PRAGMA user_version = 1;
    `));
    return database;
  } catch (error) { database.close(); throw error; }
}
function closeWorkbenchProjectsDatabase(database) {
  if (!database || closedDatabases.has(database)) return;
  closedDatabases.add(database);
  database.close();
}

function plainObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function emailValue(value) {
  if (typeof value !== "string") throw failure(400, "An internal account email is required.");
  const email = value.trim().toLowerCase();
  if (!/^[^\s@\u0000-\u001f]{1,128}@[^\s@\u0000-\u001f]{1,128}$/.test(email)) throw failure(400, "An internal account email is required.");
  return email;
}
function decodePath(value) {
  try { return decodeURIComponent(value); }
  catch { throw failure(400, "Invalid workbench path."); }
}
function validId(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value) || DANGEROUS_KEYS.has(value)) throw failure(400, "Invalid workbench identifier.");
  return value;
}
function roleValue(value) {
  if (!MEMBER_ROLES.has(value)) throw failure(400, "Member role must be viewer or editor.");
  return value;
}
function validateJsonTree(value) {
  const stack = [[value, 0]];
  while (stack.length) {
    const [node, depth] = stack.pop();
    if (depth > 64) throw failure(400, "Scene nesting is too deep.");
    if (typeof node === "number" && !Number.isFinite(node)) throw failure(400, "Scene numbers must be finite.");
    if (node && typeof node === "object") {
      for (const [key, child] of Object.entries(node)) {
        if (DANGEROUS_KEYS.has(key)) throw failure(400, "Scene contains an unsafe object key.");
        stack.push([child, depth + 1]);
      }
    }
  }
}
function validateRasterFile(id, file) {
  validId(id);
  if (!plainObject(file) || (file.id !== undefined && file.id !== id) || typeof file.dataURL !== "string") throw failure(400, "Image attachment is invalid.");
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(file.dataURL);
  if (!match || match[2].length % 4 !== 0) throw failure(400, "Only self-contained PNG, JPEG, WebP or GIF attachments are supported.");
  const kind = match[1].toLowerCase();
  if (file.mimeType !== undefined && file.mimeType !== `image/${kind}`) throw failure(400, "Image attachment MIME type does not match its content.");
  const bytes = Buffer.from(match[2], "base64");
  const correctSignature = kind === "png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : kind === "jpeg" ? bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : kind === "gif" ? ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii"))
        : bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  if (!correctSignature || bytes.toString("base64") !== match[2]) throw failure(400, "Image attachment signature is invalid.");
}
function validateScene(scene) {
  if (!plainObject(scene) || !Array.isArray(scene.elements) || !plainObject(scene.files)) throw failure(400, "A scene requires an elements array and files object.");
  if (scene.elements.length > MAX_ELEMENTS) throw failure(400, "Scene exceeds 10,000 elements.");
  validateJsonTree(scene);
  const json = JSON.stringify(scene);
  if (Buffer.byteLength(json, "utf8") > MAX_SCENE_BYTES) throw failure(413, "Scene exceeds the 12 MB storage limit.");
  if (scene.appState !== undefined && !plainObject(scene.appState)) throw failure(400, "Scene appState must be an object.");
  for (const [id, file] of Object.entries(scene.files)) validateRasterFile(id, file);
  const ids = new Set();
  for (const element of scene.elements) {
    if (!plainObject(element) || !ELEMENT_TYPES.has(element.type)) throw failure(400, "Unsupported scene element.");
    validId(element.id);
    if (ids.has(element.id)) throw failure(400, "Scene element IDs must be unique.");
    ids.add(element.id);
    for (const key of ["x", "y", "width", "height", "angle"]) if (element[key] !== undefined && (typeof element[key] !== "number" || !Number.isFinite(element[key]))) throw failure(400, "Scene element coordinates must be finite numbers.");
    if (element.link && (typeof element.link !== "string" || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(element.link.trim()))) throw failure(400, "Scene links must stay within the application.");
    if (element.type === "image" && !element.isDeleted && (!Object.hasOwn(scene.files, element.fileId) || typeof element.fileId !== "string")) throw failure(400, "Scene image attachment is missing.");
  }
  return json;
}
async function readJson(req) {
  const chunks = []; let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.byteLength;
    if (bytes > MAX_REQUEST_BYTES) throw failure(413, "Request body exceeds 16 MB.");
    chunks.push(chunk);
  }
  let input;
  try { input = bytes ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}; }
  catch { throw failure(400, "Request body must be valid JSON."); }
  if (!plainObject(input)) throw failure(400, "Request body must be an object.");
  return input;
}
function sendJson(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function createWorkbenchProjectsRouter({ database, isKnownUser, clock = () => new Date() } = {}) {
  if (!database || typeof isKnownUser !== "function") throw new TypeError("Workbench database and internal account lookup are required.");
  const streams = new Set();
  let isClosed = false;
  const now = () => new Date(clock()).toISOString();
  const rowFor = id => database.prepare("SELECT * FROM workbench_projects WHERE id=?").get(id);
  const summaryFor = database.prepare("SELECT id,owner_email,revision FROM workbench_projects WHERE id=?");
  function access(id, email, summary = false) {
    const row = summary ? summaryFor.get(id) : rowFor(id);
    if (!row) throw failure(404, "Workbench project not found.");
    const role = row.owner_email === email ? "owner" : database.prepare("SELECT role FROM workbench_members WHERE project_id=? AND email=?").get(id, email)?.role;
    if (!role) throw failure(404, "Workbench project not found.");
    return { row, role };
  }
  function projectValue(row, email, { summary = false } = {}) {
    const role = row.owner_email === email ? "owner" : database.prepare("SELECT role FROM workbench_members WHERE project_id=? AND email=?").get(row.id, email)?.role;
    if (!role) throw failure(404, "Workbench project not found.");
    const result = { id: row.id, title: row.title, revision: row.revision, owner: row.owner_email, role, createdAt: row.created_at, updatedAt: row.updated_at };
    if (!summary) {
      result.scene = JSON.parse(row.scene_json);
      result.members = [{ email: row.owner_email, role: "owner" }, ...database.prepare("SELECT email,role FROM workbench_members WHERE project_id=? ORDER BY joined_at,email").all(row.id).map(member => ({ email: member.email, role: member.role }))];
    }
    return result;
  }
  function requireOwner(id, email) {
    const current = access(id, email);
    if (current.role !== "owner") throw failure(403, "Only the project owner may manage members.");
    return current.row;
  }
  function invitationValue(row) {
    const project = rowFor(row.project_id);
    return { id: row.id, projectId: row.project_id, title: project.title, owner: project.owner_email, email: row.email, role: row.role, status: row.status, createdAt: row.created_at };
  }
  function notify(projectId) {
    for (const stream of streams) {
      if (stream.projectId !== projectId) continue;
      try {
        if (!isKnownUser(stream.email) || stream.expiresAt <= Date.now()) throw failure(401, "Session expired.");
        const { row } = access(projectId, stream.email, true);
        if (!stream.res.write(`event: revision\ndata: ${JSON.stringify({ projectId, revision: row.revision })}\n\n`)) stream.close();
      } catch { stream.close(); }
    }
  }
  function subscribe(req, res, projectId, user) {
    access(projectId, user.email, true);
    if ([...streams].filter(stream => stream.email === user.email).length >= 8 || streams.size >= 128) throw failure(429, "Too many active project streams.");
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    const stream = { projectId, email: user.email, expiresAt: Number(user.expiresAt) || Date.now(), res, close: null };
    let stopped = false;
    const close = () => {
      if (stopped) return;
      stopped = true;
      streams.delete(stream);
      clearInterval(heartbeat);
      clearTimeout(expiry);
      if (!res.writableEnded) res.end();
    };
    stream.close = close;
    const heartbeat = setInterval(() => {
      try {
        if (!isKnownUser(user.email) || stream.expiresAt <= Date.now()) return close();
        access(projectId, user.email, true);
        if (!res.write(": heartbeat\n\n")) close();
      } catch { close(); }
    }, 25000);
    heartbeat.unref();
    const expiry = setTimeout(close, Math.max(1, Math.min(2147483647, stream.expiresAt - Date.now())));
    expiry.unref();
    res.once("close", close);
    req.once("aborted", close);
    streams.add(stream);
    notify(projectId);
  }
  const matches = pathname => /^\/api\/workbench(?:\/|$)/.test(pathname);
  async function handle(req, res, { url, method, user }) {
    if (isClosed) throw failure(503, "Workbench service is closing.");
    if (!user?.email || !isKnownUser(user.email)) throw failure(401, "An internal account is required.");
    const email = user.email;
    if (url.pathname === "/api/workbench/projects") {
      if (method === "GET") {
        const rows = database.prepare("SELECT p.id,p.title,p.owner_email,p.revision,p.created_at,p.updated_at FROM workbench_projects p WHERE p.owner_email=? OR EXISTS(SELECT 1 FROM workbench_members m WHERE m.project_id=p.id AND m.email=?) ORDER BY p.updated_at DESC,p.id").all(email, email);
        return sendJson(res, 200, { projects: rows.map(row => projectValue(row, email, { summary: true })) });
      }
      if (method === "POST") {
        const input = await readJson(req);
        if (typeof input.title !== "string" || !input.title.trim() || input.title.trim().length > 200 || /[\u0000-\u001f]/.test(input.title)) throw failure(400, "Project title must contain 1 to 200 characters.");
        const sceneJson = validateScene(input.scene === undefined ? { elements: [], files: {} } : input.scene);
        const project = transaction(database, () => {
          if (Number(database.prepare("SELECT COUNT(*) AS count FROM workbench_projects WHERE owner_email=?").get(email).count) >= MAX_OWNED_PROJECTS) throw failure(429, "An account may own at most 100 projects.");
          const id = randomUUID(), timestamp = now();
          database.prepare("INSERT INTO workbench_projects(id,title,owner_email,revision,scene_json,created_at,updated_at) VALUES(?,?,?,1,?,?,?)").run(id, input.title.trim(), email, sceneJson, timestamp, timestamp);
          return projectValue(rowFor(id), email);
        });
        return sendJson(res, 201, { project });
      }
      throw failure(405, "Method not allowed.");
    }
    if (url.pathname === "/api/workbench/invitations" && method === "GET") {
      const rows = database.prepare("SELECT * FROM workbench_invitations WHERE email=? AND status='pending' ORDER BY created_at,id").all(email);
      return sendJson(res, 200, { invitations: rows.map(invitationValue) });
    }
    const acceptMatch = url.pathname.match(/^\/api\/workbench\/invitations\/([^/]+)\/accept$/);
    if (acceptMatch && method === "POST") {
      const id = validId(decodePath(acceptMatch[1]));
      const project = transaction(database, () => {
        const invitation = database.prepare("SELECT * FROM workbench_invitations WHERE id=? AND email=?").get(id, email);
        if (!invitation || invitation.status === "revoked") throw failure(404, "Invitation not found.");
        if (invitation.status === "accepted") return projectValue(access(invitation.project_id, email).row, email);
        const row = rowFor(invitation.project_id);
        if (!row) throw failure(404, "Invitation not found.");
        if (row.owner_email !== email) database.prepare("INSERT INTO workbench_members(project_id,email,role,joined_at) VALUES(?,?,?,?) ON CONFLICT(project_id,email) DO UPDATE SET role=excluded.role").run(row.id, email, invitation.role, now());
        database.prepare("UPDATE workbench_invitations SET status='accepted',accepted_at=? WHERE id=? AND status='pending'").run(now(), id);
        return projectValue(row, email);
      });
      notify(project.id);
      return sendJson(res, 200, { project });
    }
    const projectMatch = url.pathname.match(/^\/api\/workbench\/projects\/([^/]+)(?:\/(scene|invitations|events|members)(?:\/([^/]+))?)?$/);
    if (!projectMatch) throw failure(404, "Workbench endpoint not found.");
    const projectId = validId(decodePath(projectMatch[1]));
    const resource = projectMatch[2];
    if (!resource && method === "GET") return sendJson(res, 200, { project: projectValue(access(projectId, email).row, email) });
    if (resource === "events" && method === "GET" && !projectMatch[3]) return subscribe(req, res, projectId, user);
    if (resource === "scene" && method === "PUT" && !projectMatch[3]) {
      const permission = access(projectId, email, true);
      if (permission.role === "viewer") throw failure(403, "Viewers cannot edit this project.");
      const input = await readJson(req);
      if (!Number.isSafeInteger(input.baseRevision) || input.baseRevision < 1) throw failure(400, "A positive integer baseRevision is required.");
      const sceneJson = validateScene(input.scene);
      const project = transaction(database, () => {
        const { row, role } = access(projectId, email);
        if (role === "viewer") throw failure(403, "Viewers cannot edit this project.");
        if (row.revision !== input.baseRevision) throw failure(409, "Project changed; load the current revision before saving.", projectValue(row, email));
        database.prepare("UPDATE workbench_projects SET scene_json=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?").run(sceneJson, now(), projectId, input.baseRevision);
        return projectValue(rowFor(projectId), email);
      });
      notify(projectId);
      return sendJson(res, 200, { project });
    }
    if (resource === "invitations" && method === "POST" && !projectMatch[3]) {
      requireOwner(projectId, email);
      const input = await readJson(req), recipient = emailValue(input.email), role = roleValue(input.role);
      if (!isKnownUser(recipient)) throw failure(400, "Invite an existing internal account.");
      const invitation = transaction(database, () => {
        const row = requireOwner(projectId, email);
        if (recipient === row.owner_email || database.prepare("SELECT 1 FROM workbench_members WHERE project_id=? AND email=?").get(projectId, recipient)) throw failure(400, "Account is already a project member.");
        const pending = Number(database.prepare("SELECT COUNT(*) AS count FROM workbench_invitations WHERE project_id=? AND status='pending' AND email<>?").get(projectId, recipient).count);
        if (pending >= 100) throw failure(429, "A project may have at most 100 pending invitations.");
        database.prepare("UPDATE workbench_invitations SET status='revoked' WHERE project_id=? AND email=? AND status='pending'").run(projectId, recipient);
        const id = randomUUID();
        database.prepare("INSERT INTO workbench_invitations(id,project_id,email,role,status,created_at) VALUES(?,?,?,?,'pending',?)").run(id, projectId, recipient, role, now());
        return invitationValue(database.prepare("SELECT * FROM workbench_invitations WHERE id=?").get(id));
      });
      return sendJson(res, 201, { invitation });
    }
    if (resource === "members" && projectMatch[3] && ["PATCH", "DELETE"].includes(method)) {
      const target = emailValue(decodePath(projectMatch[3]));
      requireOwner(projectId, email);
      const input = method === "PATCH" ? await readJson(req) : {};
      const nextRole = method === "PATCH" ? roleValue(input.role) : null;
      const project = transaction(database, () => {
        const row = requireOwner(projectId, email);
        if (target === row.owner_email) throw failure(400, "The project owner cannot be changed or removed.");
        if (method === "PATCH") {
          const result = database.prepare("UPDATE workbench_members SET role=? WHERE project_id=? AND email=?").run(nextRole, projectId, target);
          if (!result.changes) throw failure(404, "Project member not found.");
        } else {
          database.prepare("DELETE FROM workbench_members WHERE project_id=? AND email=?").run(projectId, target);
          database.prepare("UPDATE workbench_invitations SET status='revoked' WHERE project_id=? AND email=?").run(projectId, target);
        }
        return projectValue(row, email);
      });
      notify(projectId);
      return sendJson(res, 200, { project });
    }
    access(projectId, email);
    throw failure(405, "Method not allowed.");
  }
  function close() { isClosed = true; for (const stream of [...streams]) stream.close(); }
  return { matches, handle, close };
}

module.exports = { openWorkbenchProjectsDatabase, closeWorkbenchProjectsDatabase, createWorkbenchProjectsRouter };
