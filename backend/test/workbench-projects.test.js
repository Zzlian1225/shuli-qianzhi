const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createApp } = require("../lib/app");
const { signSession } = require("../lib/session-token");

const BASE = "/api/workbench/projects";
const SECRET = "workbench-tests-secret-at-least-24-characters";
const SCENE = { elements: [{ id: "rect-1", type: "rectangle", x: 2, y: 3, width: 20, height: 10 }], files: {} };

async function withServer(run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shuli-workbench-projects-"));
  const users = ["alice", "bob", "carol", "dana", "eli"].map(name => ({ email: `${name}@example.com`, role: "user" }));
  fs.writeFileSync(path.join(dataDir, "users.json"), JSON.stringify(users));
  const tokens = Object.fromEntries([...users, { email: "admin@example.com", role: "admin" }].map(user => [user.email.split("@")[0], signSession(user, SECRET, 3600)]));
  let app, server, baseUrl;
  async function start() {
    app = createApp({ dataDir, contentDir: path.resolve(__dirname, "../.."), sessionSecret: SECRET, adminEmail: "admin@example.com", adminPassword: "test-admin" });
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    await app.close();
    await new Promise(resolve => server.close(resolve));
  }
  const api = async (pathname, { method = "GET", token = tokens.alice, body, rawBody } = {}) => {
    const response = await fetch(`${baseUrl}${pathname}`, { method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    return { status: response.status, body: await response.json() };
  };
  const create = async (body = { title: "数分共建", scene: SCENE }, token = tokens.alice) => {
    const result = await api(BASE, { method: "POST", token, body });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return result.body.project;
  };
  const invite = async (project, email = "bob@example.com", role = "editor") => {
    const result = await api(`${BASE}/${project.id}/invitations`, { method: "POST", body: { email, role } });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return result.body.invitation;
  };
  const accept = (invitation, token = tokens.bob) => api(`/api/workbench/invitations/${invitation.id}/accept`, { method: "POST", token });
  await start();
  const openStream = (projectId, token) => fetch(`${baseUrl}${BASE}/${projectId}/events`, { headers: { Authorization: `Bearer ${token}` } });
  try { await run({ api, create, invite, accept, tokens, dataDir, getApp: () => app, openStream, restart: async () => { await stop(); await start(); } }); }
  finally { await stop(); fs.rmSync(dataDir, { recursive: true, force: true }); }
}

// Dropping verified authentication or accepting invented members must fail this real HTTP boundary.
test("workbench APIs require a verified, existing internal account", async () => {
  await withServer(async ({ api, tokens }) => {
    for (const token of [null, `${tokens.alice}tampered`, signSession({ email: "outsider@example.com", role: "admin" }, SECRET, 3600)]) {
      for (const pathname of [BASE, "/api/workbench/invitations", `${BASE}/missing`, `${BASE}/missing/events`]) assert.equal((await api(pathname, { token })).status, 401);
      assert.equal((await api(BASE, { method: "POST", token, body: { title: "无权创建" } })).status, 401);
    }
    assert.equal((await api(BASE, { token: tokens.admin })).status, 200, "configured admin is an internal account");
  });
});

test("projects start private and list only the current member without trusting supplied roles", async () => {
  await withServer(async ({ api, create, tokens }) => {
    const project = await create({ title: "  数分共建  ", scene: SCENE, owner: "bob@example.com", role: "owner", visibility: "public", members: [{ email: "bob@example.com", role: "editor" }] });
    assert.equal(project.title, "数分共建");
    assert.equal(project.owner, "alice@example.com");
    assert.equal(project.role, "owner");
    assert.equal(project.revision, 1);
    assert.deepEqual(project.scene, SCENE);
    assert.deepEqual(project.members.map(row => [row.email, row.role]), [["alice@example.com", "owner"]]);
    assert.deepEqual((await api(BASE, { token: tokens.bob })).body.projects, []);
    assert.equal((await api(`${BASE}/${project.id}`, { token: tokens.bob })).status, 404);
    assert.equal((await api(`${BASE}/${project.id}`, { token: tokens.admin })).status, 404, "admin is not an implicit project member");
    const summaries = (await api(BASE)).body.projects;
    assert.deepEqual(summaries.map(row => row.id), [project.id]);
    assert.equal(Object.hasOwn(summaries[0], "scene"), false, "project list must not download every drawing attachment");
    const empty = await create({ title: "空画板" });
    assert.deepEqual(empty.scene, { elements: [], files: {} });
  });
});

test("invitation does not grant access until its exact recipient accepts", async () => {
  await withServer(async ({ api, create, invite, accept, tokens }) => {
    const project = await create();
    assert.equal((await api(`${BASE}/${project.id}/invitations`, { method: "POST", token: tokens.bob, body: { email: "carol@example.com", role: "editor" } })).status, 404);
    assert.equal((await api(`${BASE}/${project.id}/invitations`, { method: "POST", body: { email: "missing@example.com", role: "editor" } })).status, 400);
    assert.equal((await api(`${BASE}/${project.id}/invitations`, { method: "POST", body: { email: "bob@example.com", role: "owner" } })).status, 400);
    const invitation = await invite(project, " BOB@example.com ");
    assert.equal(invitation.role, "editor");
    assert.equal((await api(`${BASE}/${project.id}`, { token: tokens.bob })).status, 404);
    assert.deepEqual((await api("/api/workbench/invitations")).body.invitations, []);
    assert.deepEqual((await api("/api/workbench/invitations", { token: tokens.bob })).body.invitations.map(row => row.id), [invitation.id]);
    assert.equal((await accept(invitation, tokens.carol)).status, 404);
    const accepted = await accept(invitation);
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.project.role, "editor");
    assert.equal((await api(`${BASE}/${project.id}`, { token: tokens.bob })).status, 200);
    assert.deepEqual((await api("/api/workbench/invitations", { token: tokens.bob })).body.invitations, []);
    assert.equal((await accept(invitation)).status, 200, "accept retry is idempotent");
    const adminInvitation = await invite(project, "admin@example.com", "viewer");
    assert.equal((await accept(adminInvitation, tokens.admin)).status, 200);
  });
});

test("viewers can read, while editors write using compare-and-swap and conflicts return current scene", async () => {
  await withServer(async ({ api, create, invite, accept, tokens }) => {
    const project = await create();
    await accept(await invite(project, "bob@example.com", "viewer"));
    const save = (baseRevision, scene, token) => api(`${BASE}/${project.id}/scene`, { method: "PUT", token, body: { baseRevision, scene, owner: "bob@example.com", role: "owner" } });
    assert.equal((await save(1, SCENE, tokens.carol)).status, 404);
    assert.equal((await save(1, SCENE, tokens.bob)).status, 403);
    assert.equal((await api(`${BASE}/${project.id}/members/${encodeURIComponent("bob@example.com")}`, { method: "PATCH", body: { role: "editor" } })).status, 200);
    const next = { elements: [{ ...SCENE.elements[0], x: 90 }], files: {}, appState: { viewBackgroundColor: "#101727" } };
    const saved = await save(1, next, tokens.bob);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.project.revision, 2);
    assert.equal(saved.body.project.owner, "alice@example.com");
    const conflict = await save(1, SCENE, tokens.alice);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.current.revision, 2);
    assert.deepEqual(conflict.body.current.scene, next);
    assert.equal(conflict.body.current.role, "owner");
    assert.equal((await save(-1, SCENE, tokens.alice)).status, 400);
    assert.equal((await save("2", SCENE, tokens.alice)).status, 400);
  });
});

test("concurrent saves never silently overwrite the winning revision", async () => {
  await withServer(async ({ api, create }) => {
    const project = await create();
    const results = await Promise.all([10, 20].map(x => api(`${BASE}/${project.id}/scene`, { method: "PUT", body: { baseRevision: 1, scene: { ...SCENE, elements: [{ ...SCENE.elements[0], x }] } } })));
    assert.deepEqual(results.map(row => row.status).sort(), [200, 409]);
    const winner = results.find(row => row.status === 200).body.project;
    assert.deepEqual(results.find(row => row.status === 409).body.current.scene, winner.scene);
    assert.equal((await api(`${BASE}/${project.id}`)).body.project.revision, 2);
  });
});

test("only owner manages members and revocation immediately removes all access including old invitations", async () => {
  await withServer(async ({ api, create, invite, accept, tokens }) => {
    const project = await create();
    const invitation = await invite(project);
    await accept(invitation);
    const member = `${BASE}/${project.id}/members/${encodeURIComponent("bob@example.com")}`;
    assert.equal((await api(member, { method: "PATCH", token: tokens.bob, body: { role: "viewer" } })).status, 403);
    assert.equal((await api(member, { method: "DELETE", token: tokens.bob })).status, 403);
    assert.equal((await api(`${BASE}/${project.id}/invitations`, { method: "POST", token: tokens.bob, body: { email: "carol@example.com", role: "editor" } })).status, 403);
    assert.equal((await api(`${BASE}/${project.id}/members/${encodeURIComponent("alice@example.com")}`, { method: "DELETE" })).status, 400);
    assert.equal((await api(member, { method: "PATCH", body: { role: "owner" } })).status, 400);
    assert.equal((await api(member, { method: "DELETE" })).status, 200);
    assert.equal((await api(`${BASE}/${project.id}`, { token: tokens.bob })).status, 404);
    assert.equal((await api(`${BASE}/${project.id}/scene`, { method: "PUT", token: tokens.bob, body: { baseRevision: 1, scene: SCENE } })).status, 404);
    assert.equal((await accept(invitation)).status, 404, "accepted invitation cannot regrant revoked access");
    assert.deepEqual((await api(BASE, { token: tokens.bob })).body.projects, []);
    await accept(await invite(project));
    assert.equal((await api(`${BASE}/${project.id}`, { token: tokens.bob })).status, 200, "owner may explicitly invite again");
  });
});

test("pending invitations can be cancelled before acceptance and stay cancelled after restart", async () => {
  await withServer(async ({ api, create, invite, accept, restart, tokens }) => {
    const project = await create();
    const invitation = await invite(project);
    assert.equal((await api(`${BASE}/${project.id}/members/${encodeURIComponent("bob@example.com")}`, { method: "DELETE" })).status, 200);
    await restart();
    assert.deepEqual((await api("/api/workbench/invitations", { token: tokens.bob })).body.invitations, []);
    assert.equal((await accept(invitation)).status, 404);
  });
});

test("scene and membership persist across a real SQLite restart", async () => {
  await withServer(async ({ api, create, invite, accept, restart, tokens }) => {
    const project = await create();
    await accept(await invite(project));
    const next = { ...SCENE, elements: [{ ...SCENE.elements[0], x: 42 }] };
    assert.equal((await api(`${BASE}/${project.id}/scene`, { method: "PUT", token: tokens.bob, body: { baseRevision: 1, scene: next } })).status, 200);
    await restart();
    const restored = await api(`${BASE}/${project.id}`, { token: tokens.bob });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.project.revision, 2);
    assert.deepEqual(restored.body.project.scene, next);
    assert.equal(restored.body.project.role, "editor");
  });
});

test("malformed scenes, unsafe files, object floods and excess bytes do not mutate projects", async () => {
  await withServer(async ({ api, create }) => {
    const project = await create();
    const invalidScenes = [null, [], "text", {}, { elements: {}, files: {} }, { elements: [], files: [] },
      { elements: Array.from({ length: 20001 }, (_, index) => ({ id: `e-${index}`, type: "rectangle" })), files: {} },
      { elements: [], files: { remote: { dataURL: "https://example.com/image.png" } } },
      { elements: [], files: { unsafe: { dataURL: "data:text/html;base64,PHNjcmlwdD4=", mimeType: "text/html" } } },
      { elements: [], files: { fake: { dataURL: "data:image/png;base64,PHNjcmlwdD4=" } } },
      { elements: [], files: { fake: { dataURL: "data:image/png;base64,iVBORw0KGgo=", mimeType: "image/jpeg" } } },
      { elements: [{ id: "external", type: "embeddable", link: "https://example.com" }], files: {} },
      { elements: [{ id: "external", type: "text", link: "javascript:alert(1)" }], files: {} },
      { elements: [{ id: "missing-image", type: "image", fileId: "none" }], files: {} },
      JSON.parse('{"elements":[],"files":{"__proto__":{"dataURL":"data:image/png;base64,iVBORw0KGgo="}}}'),
      { elements: [], files: { unsafe: { dataURL: `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')}`, mimeType: "image/svg+xml" } } },
      { elements: [], files: { unsafe: { dataURL: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/a"/></svg>').toString("base64")}`, mimeType: "image/svg+xml" } } },
    ];
    for (const scene of invalidScenes) assert.equal((await api(`${BASE}/${project.id}/scene`, { method: "PUT", body: { baseRevision: 1, scene } })).status, 400, JSON.stringify(scene).slice(0, 100));
    const tooLarge = { elements: [], files: {}, appState: { oversized: "x".repeat(12 * 1024 * 1024) } };
    assert.equal((await api(`${BASE}/${project.id}/scene`, { method: "PUT", body: { baseRevision: 1, scene: tooLarge } })).status, 413);
    assert.equal((await api(`${BASE}/${project.id}/scene`, { method: "PUT", rawBody: `{"padding":"${"x".repeat(16 * 1024 * 1024)}"}` })).status, 413);
    assert.equal((await api(`${BASE}/${project.id}/scene`, { method: "PUT", rawBody: "{broken" })).status, 400);
    assert.equal((await api(`${BASE}/${project.id}`)).body.project.revision, 1);
  });
});

async function readStreamChunk(reader) {
  let timer;
  try {
    return await Promise.race([reader.read(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Project stream did not respond.")), 3000); })]);
  } finally { clearTimeout(timer); }
}
async function readRevision(reader) {
  let text = "";
  while (!text.includes("\n\n")) {
    const chunk = await readStreamChunk(reader);
    assert.equal(chunk.done, false, "stream must remain open for project members");
    text += Buffer.from(chunk.value).toString("utf8");
  }
  assert.match(text, /^event: revision\ndata: /);
  return JSON.parse(text.split("data: ")[1].split("\n")[0]);
}

test("authenticated revision streams notify viewers of saves and close immediately on revocation", async () => {
  await withServer(async ({ api, create, invite, accept, openStream, tokens }) => {
    const project = await create();
    assert.equal((await openStream(project.id, tokens.bob)).status, 404);
    await accept(await invite(project, "bob@example.com", "viewer"));
    const stream = await openStream(project.id, tokens.bob);
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get("content-type"), /text\/event-stream/);
    const reader = stream.body.getReader();
    try {
      assert.deepEqual(await readRevision(reader), { projectId: project.id, revision: 1 });
      assert.equal((await api(`${BASE}/${project.id}/scene`, { method: "PUT", body: { baseRevision: 1, scene: { elements: [], files: {} } } })).status, 200);
      assert.deepEqual(await readRevision(reader), { projectId: project.id, revision: 2 });
      assert.equal((await api(`${BASE}/${project.id}/members/${encodeURIComponent("bob@example.com")}`, { method: "DELETE" })).status, 200);
      assert.equal((await readStreamChunk(reader)).done, true);
      assert.equal((await openStream(project.id, tokens.bob)).status, 404);
    } finally { await reader.cancel(); }
  });
});

test("closing the app terminates outstanding project streams without keeping server shutdown alive", async () => {
  await withServer(async ({ create, openStream, getApp, tokens }) => {
    const project = await create();
    const stream = await openStream(project.id, tokens.alice);
    const reader = stream.body.getReader();
    try {
      await readRevision(reader);
      await getApp().close();
      assert.equal((await readStreamChunk(reader)).done, true);
    } finally { await reader.cancel(); }
  });
});

test("self-contained raster attachments round trip while even passive SVG is rejected", async () => {
  await withServer(async ({ api, create }) => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M 0 0 L 20 20" stroke="#eee"/></svg>';
    const scene = { elements: [{ id: "pic", type: "image", fileId: "png" }], files: {
      png: { id: "png", mimeType: "image/png", dataURL: "data:image/png;base64,iVBORw0KGgo=" },
    } };
    const project = await create({ title: "函数素材", scene });
    assert.deepEqual((await api(`${BASE}/${project.id}`)).body.project.scene, scene);
    assert.equal((await api(BASE, { method: "POST", body: { title: "SVG 暂不共建", scene: { elements: [], files: { svg: { id: "svg", mimeType: "image/svg+xml", dataURL: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` } } } } })).status, 400);
  });
});

test("project creation quota is enforced for the owner without blocking another account", async () => {
  await withServer(async ({ api, create, tokens }) => {
    for (let index = 0; index < 100; index += 1) await create({ title: `工程 ${index}` });
    assert.equal((await api(BASE, { method: "POST", body: { title: "第 101 个" } })).status, 429);
    assert.equal((await api(BASE)).body.projects.length, 100);
    assert.equal((await api(BASE, { method: "POST", token: tokens.bob, body: { title: "Bob 的工程" } })).status, 201);
    for (const title of ["", "   ", "x".repeat(201), 25]) assert.equal((await api(BASE, { method: "POST", token: tokens.bob, body: { title } })).status, 400);
  });
});

test("five distinct editors saving one base revision converge on exactly one accepted scene", async () => {
  await withServer(async ({ api, create, invite, accept, tokens }) => {
    const project = await create();
    const names = ["alice", "bob", "carol", "dana", "eli"];
    for (const name of names.slice(1)) {
      const invitation = await invite(project, name + "@example.com", "editor");
      assert.equal((await accept(invitation, tokens[name])).status, 200);
    }
    const saves = await Promise.all(names.map((name, index) => api(BASE + "/" + project.id + "/scene", {
      method: "PUT", token: tokens[name],
      body: { baseRevision: 1, scene: { ...SCENE, elements: [{ ...SCENE.elements[0], x: index + 10 }] } },
    })));
    assert.deepEqual(saves.map(result => result.status).sort(), [200, 409, 409, 409, 409]);
    const current = (await api(BASE + "/" + project.id)).body.project;
    assert.equal(current.revision, 2);
    assert.equal(current.scene.elements[0].x, 10 + saves.findIndex(result => result.status === 200));
    for (const result of saves.filter(row => row.status === 409)) {
      assert.equal(result.body.current.revision, 2);
      assert.deepEqual(result.body.current.scene, current.scene);
    }
  });
});
