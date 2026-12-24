import { test, expect } from '@playwright/test';
import { createApp } from '../backend/lib/app.js';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PROJECTS = '/api/workbench/projects';

async function withWorkbenchService(browser, run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shuli-workbench-e2e-'));
  const contexts = [];
  let app, server, base;
  try {
    app = createApp({ dataDir, contentDir: process.cwd(), sessionSecret: 'local-workbench-e2e-secret-at-least-24', adminEmail: 'admin@example.test', adminPassword: 'fixture-admin' });
    // An actual same-origin HTTP reverse proxy preserves streaming SSE. A
    // Playwright route.fetch() response buffers its entire body, so using it
    // for an endless event stream would prevent any notification from arriving.
    server = http.createServer((req, res) => {
      if (new URL(req.url, 'http://localhost').pathname.startsWith('/api/')) { void app(req, res); return; }
      const upstream = http.request({ hostname: '127.0.0.1', port: 4173, path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1:4173' } }, response => {
        res.writeHead(response.statusCode || 502, response.headers);
        response.pipe(res);
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); if (!res.writableEnded) res.end('The local preview server is unavailable.'); });
      req.on('aborted', () => upstream.destroy());
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    const api = async (pathname, { method = 'GET', body, token } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    const admin = await api('/api/auth/login', { method: 'POST', body: { email: 'admin@example.test', password: 'fixture-admin' } });
    expect(admin.status).toBe(200);
    expect((await api('/api/admin/accounts/batch', { method: 'POST', token: admin.body.token, body: { accounts: ['alice', 'bob'].map(name => ({ email: `${name}@example.test`, password: 'fixture-password' })) } })).status).toBe(200);
    const sessions = {};
    for (const name of ['alice', 'bob']) {
      const login = await api('/api/auth/login', { method: 'POST', body: { email: `${name}@example.test`, password: 'fixture-password' } });
      expect(login.status).toBe(200);
      sessions[name] = login.body;
    }
    const open = async (name, suffix = '/workspace.html?create=1') => {
      const context = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' });
      contexts.push(context);
      await context.addInitScript(session => {
        if (!location.protocol.startsWith('http')) return;
        localStorage.setItem('mathStudySession', JSON.stringify({ ...session.user, token: session.token }));
        localStorage.setItem('shuliTheme', 'dark');
        localStorage.setItem('shuliMotion', 'reduced');
      }, sessions[name]);
      await context.route('**/shuli-runtime-config.js*', route => route.fulfill({ contentType: 'application/javascript', body: 'window.SHULI_SITE_CONFIG={useApi:true,apiBase:""};' }));
      await context.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/events')) { await route.continue(); return; }
        // REST payloads also come from the real createApp and SQLite, with
        // the browser's real authorization header forwarded unchanged.
        await route.fulfill({ response: await route.fetch({ url: `${base}${url.pathname}${url.search}` }) });
      });
      const page = await context.newPage();
      const sharedConnection = new URL(suffix, base).searchParams.has('project') ? page.waitForResponse(response => response.status() === 200 && new URL(response.url()).pathname.endsWith('/events')) : null;
      await page.goto(suffix);
      await expect(page.locator('#workbench')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
      await expect(page.locator('#workbench .excalidraw')).toBeVisible();
      if (sharedConnection) await sharedConnection;
      return page;
    };
    await run({ api, open, sessions });
  } finally {
    for (const context of contexts.reverse()) await context.close();
    await app?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    if (path.dirname(dataDir) !== path.resolve(os.tmpdir()) || !path.basename(dataDir).startsWith('shuli-workbench-e2e-')) throw new Error('Unsafe workbench fixture cleanup path.');
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

async function openSharedPanel(page) {
  if (!(await page.locator('#workbenchShared').isVisible())) await page.getByRole('button', { name: '共建', exact: true }).click();
  await expect(page.locator('#workbenchShared')).toBeVisible();
}

async function addFunction(page, expression) {
  await page.getByRole('button', { name: '函数绘图', exact: true }).click();
  if (await page.locator('#workbenchMathNew').isVisible()) await page.locator('#workbenchMathNew').click();
  await page.getByLabel('函数表达式').fill(expression);
  await page.locator('#workbenchXMin').fill('-2');
  await page.locator('#workbenchXMax').fill('2');
  await page.locator('#workbenchYMin').fill('-1');
  await page.locator('#workbenchYMax').fill('4');
  await page.getByRole('button', { name: '插入图形', exact: true }).click();
  await expect(page.locator('#workbenchMath')).toBeHidden();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
}

const expressions = page => page.evaluate(() => window.ShuliWorkbench.snapshot().elements.filter(element => !element.isDeleted && element.customData?.shuli?.role === 'curve').map(element => element.customData.shuli.source.expression).sort());

async function syncProject(page, expectedStatus = 200) {
  await openSharedPanel(page);
  await expect(page.locator('#workbenchSharedSync')).toBeEnabled();
  const response = page.waitForResponse(candidate => candidate.request().method() === 'PUT' && new URL(candidate.url()).pathname.endsWith('/scene'));
  await page.locator('#workbenchSharedSync').click();
  const saved = await response;
  expect(saved.status()).toBe(expectedStatus);
  return saved.json();
}

test('a shared link never rewrites the last private board even with an unrelated board parameter', async ({ browser }) => {
  await withWorkbenchService(browser, async ({ api, open, sessions }) => {
    const page = await open('alice');
    await page.locator('#workbenchTitle').fill('独立私人原稿');
    await addFunction(page, 'x^2');
    const original = page.url();
    const privateId = new URL(original).searchParams.get('board');
    const { body } = await api(PROJECTS, { method: 'POST', token: sessions.alice.token, body: { title: '另一份共建画布', scene: { elements: [], files: {} } } });
    for (const extra of ['', '&board=' + privateId]) {
      const connected = page.waitForResponse(r => r.url().endsWith('/events') && r.ok());
      await page.goto('/workspace.html?project=' + body.project.id + extra);
      await connected;
      expect(await expressions(page)).toEqual([]);
      expect(new URL(page.url()).searchParams.get('board')).not.toBe(privateId);
      await page.goto(original);
      await expect(page.locator('#workbenchTitle')).toHaveValue('独立私人原稿');
      await expect.poll(() => expressions(page)).toEqual(['x^2']);
    }
  });
});

test('real shared workbench creates an official function scene, accepts a private viewer invitation and receives saved revisions', async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'The authenticated service lifecycle runs once; canvas layout has a separate device matrix.');
  test.setTimeout(90_000);
  await withWorkbenchService(browser, async ({ api, open, sessions }) => {
    const alice = await open('alice');
    await alice.locator('#workbenchTitle').fill('函数共建 · 真实接口');
    await addFunction(alice, 'x^2');
    expect(await expressions(alice)).toEqual(['x^2']);
    await openSharedPanel(alice);
    const ownerConnection = alice.waitForResponse(response => response.status() === 200 && new URL(response.url()).pathname.endsWith('/events'));
    await alice.locator('#workbenchSharedCreate').click();
    await ownerConnection;
    await expect.poll(() => new URL(alice.url()).searchParams.get('project')).not.toBeNull();
    const projectId = new URL(alice.url()).searchParams.get('project');
    const created = await api(`${PROJECTS}/${projectId}`, { token: sessions.alice.token });
    expect(created.status).toBe(200);
    expect(created.body.project.owner).toBe('alice@example.test');
    expect(created.body.project.scene.elements.some(element => element.customData?.shuli?.role === 'curve' && element.customData.shuli.source.expression === 'x^2')).toBe(true);
    expect((await api(`${PROJECTS}/${projectId}`, { token: sessions.bob.token })).status).toBe(404);

    await openSharedPanel(alice);
    await expect(alice.locator('#workbenchSharedVersion')).toContainText('v1 · 创建者');
    await alice.locator('#workbenchInviteEmail').fill('bob@example.test');
    await alice.locator('#workbenchInviteRole').selectOption('viewer');
    await alice.locator('#workbenchInviteForm').getByRole('button', { name: '创建邀请', exact: true }).click();
    await expect(alice.locator('#workbenchInviteStatus')).toContainText('等待 bob@example.test 接受');
    expect((await api(`${PROJECTS}/${projectId}`, { token: sessions.bob.token })).status).toBe(404, 'pending invitation must not grant access');

    const bob = await open('bob');
    await openSharedPanel(bob);
    const viewerConnection = bob.waitForResponse(response => response.status() === 200 && new URL(response.url()).pathname.endsWith('/events'));
    await bob.locator('#workbenchInvitationList').getByRole('button').filter({ hasText: '接受邀请 · 函数共建 · 真实接口' }).click();
    await viewerConnection;
    await expect.poll(() => new URL(bob.url()).searchParams.get('project')).toBe(projectId);
    await openSharedPanel(bob);
    await expect(bob.locator('#workbenchSharedVersion')).toContainText('v1 · 仅查看');
    await expect(bob.locator('#workbenchSharedSync')).toBeHidden();
    await expect(bob.locator('#workbenchInviteForm')).toBeHidden();
    expect(await expressions(bob)).toEqual(['x^2']);
    const deniedWrite = await api(`${PROJECTS}/${projectId}/scene`, { method: 'PUT', token: sessions.bob.token, body: { baseRevision: 1, scene: { elements: [], files: {} } } });
    expect(deniedWrite.status).toBe(403);
    await bob.getByRole('button', { name: '函数绘图', exact: true }).click();
    await bob.getByLabel('函数表达式').fill('sin(x)');
    await bob.locator('#workbenchMathInsert').click();
    await expect(bob.locator('#workbenchNoticeText')).toContainText('只能查看');
    expect(await expressions(bob)).toEqual(['x^2']);
    await bob.getByRole('button', { name: '关闭函数面板', exact: true }).click();
    await openSharedPanel(bob);

    await addFunction(alice, 'cos(x)');
    const saved = await syncProject(alice);
    expect(saved.project.revision).toBe(2);
    await expect.poll(() => expressions(bob)).toEqual(['cos(x)', 'x^2']);
    await expect(bob.locator('#workbenchSharedVersion')).toContainText('v2 · 仅查看');
    await expect(bob.locator('#workbenchSharedSync')).toBeHidden();
    const stored = await api(`${PROJECTS}/${projectId}`, { token: sessions.bob.token });
    expect(stored.body.project.revision).toBe(2);
    expect(stored.body.project.role).toBe('viewer');
  });
});

test('real shared workbench preserves an editor conflict through reload and blocks later reads and edits after revocation', async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'The authenticated conflict and revocation lifecycle runs once.');
  test.setTimeout(90_000);
  await withWorkbenchService(browser, async ({ api, open, sessions }) => {
    const creation = await api(PROJECTS, { method: 'POST', token: sessions.alice.token, body: { title: '冲突保护工程', scene: { elements: [], files: {} } } });
    expect(creation.status).toBe(201);
    const projectId = creation.body.project.id;
    const invitation = await api(`${PROJECTS}/${projectId}/invitations`, { method: 'POST', token: sessions.alice.token, body: { email: 'bob@example.test', role: 'viewer' } });
    expect(invitation.status).toBe(201);
    expect((await api(`/api/workbench/invitations/${invitation.body.invitation.id}/accept`, { method: 'POST', token: sessions.bob.token })).status).toBe(200);
    const alice = await open('alice', `/workspace.html?project=${projectId}`);
    const bob = await open('bob', `/workspace.html?project=${projectId}`);
    await openSharedPanel(alice); await openSharedPanel(bob);
    await expect(bob.locator('#workbenchSharedVersion')).toContainText('v1 · 仅查看');

    await alice.getByLabel('bob@example.test 的权限').selectOption('editor');
    await expect(bob.locator('#workbenchSharedVersion')).toContainText('v1 · 可编辑');
    await addFunction(bob, 'x^2');
    await openSharedPanel(bob);
    await expect(bob.locator('#workbenchSharedVersion')).toContainText('有待同步修改');

    await addFunction(alice, 'sin(x)');
    expect((await syncProject(alice)).project.revision).toBe(2);
    await expect(bob.locator('#workbenchSharedStatus')).toContainText('工程有新版本，本机修改已保留');
    expect(await expressions(bob)).toEqual(['x^2']);
    const conflict = await syncProject(bob, 409);
    expect(conflict.current.revision).toBe(2);
    await expect(bob.locator('#workbenchNoticeText')).toContainText('本机修改已保留');
    expect(await expressions(bob)).toEqual(['x^2']);
    const winner = await api(`${PROJECTS}/${projectId}`, { token: sessions.alice.token });
    expect(winner.body.project.scene.elements.filter(element => !element.isDeleted && element.customData?.shuli?.role === 'curve').map(element => element.customData.shuli.source.expression)).toEqual(['sin(x)']);

    const resumedConnection = bob.waitForResponse(response => response.status() === 200 && new URL(response.url()).pathname.endsWith('/events'));
    await bob.reload();
    await expect(bob.locator('#workbench')).toHaveAttribute('data-ready', 'true');
    await resumedConnection;
    await openSharedPanel(bob);
    await expect(bob.locator('#workbenchSharedVersion')).toContainText('v1 · 可编辑');
    await expect(bob.locator('#workbenchSharedVersion')).toContainText('有待同步修改');
    expect(await expressions(bob)).toEqual(['x^2']);
    await bob.locator('#workbenchSharedRead').click();
    await expect(bob.locator('#workbenchSharedVersion')).toContainText('v2 · 可编辑');
    await expect.poll(() => expressions(bob)).toEqual(['sin(x)']);
    await expect(bob.locator('#workbenchSharedStatus')).toContainText('本机修改另存为恢复稿');
    await bob.getByRole('button', { name: '我的画板', exact: true }).click();
    await expect(bob.locator('#workbenchBoardList')).toContainText('冲突保护工程（本机恢复稿）');
    await openSharedPanel(bob);

    alice.once('dialog', dialog => dialog.accept());
    await alice.getByRole('button', {name:'移除 bob@example.test'}).click();
    await expect(bob.locator('#workbenchSharedStatus')).toContainText('已没有访问权限');
    await expect(bob.locator('#workbenchSharedSync')).toBeDisabled();
    expect((await api(`${PROJECTS}/${projectId}`, { token: sessions.bob.token })).status).toBe(404);
    expect((await api(`${PROJECTS}/${projectId}/scene`, { method: 'PUT', token: sessions.bob.token, body: { baseRevision: 2, scene: { elements: [], files: {} } } })).status).toBe(404);
    await addFunction(alice, 'cos(x)');
    expect((await syncProject(alice)).project.revision).toBe(3);
    await bob.locator('#workbenchSharedRead').click();
    await expect(bob.locator('#workbenchSharedStatus')).toContainText('已没有访问权限');
    expect(await expressions(bob)).toEqual(['sin(x)']);
    await bob.getByRole('button', { name: '函数绘图', exact: true }).click();
    await bob.getByLabel('函数表达式').fill('cos(x)');
    await bob.locator('#workbenchMathInsert').click();
    await expect(bob.locator('#workbenchNoticeText')).toContainText('只能查看');
    expect(await expressions(bob)).toEqual(['sin(x)']);
  });
});

test('spatial render and editable source survive server revision, second account edit and SSE refresh', async ({browser}, info) => {
  test.skip(info.project.name!=='desktop-chromium','One pair of accounts');
  test.setTimeout(90000);
  await withWorkbenchService(browser, async ({api,open,sessions})=>{
    const creation=await api(PROJECTS,{method:'POST',token:sessions.alice.token,body:{title:'空间图形',scene:{elements:[],files:{}}}});
    const id=creation.body.project.id;
    const invite=await api(PROJECTS+'/'+id+'/invitations',{method:'POST',token:sessions.alice.token,body:{email:'bob@example.test',role:'editor'}});
    expect((await api('/api/workbench/invitations/'+invite.body.invitation.id+'/accept',{method:'POST',token:sessions.bob.token})).status).toBe(200);
    const a=await open('alice','/workspace.html?project='+id);
    const b=await open('bob','/workspace.html?project='+id);
    const probe=p=>p.evaluate(()=>Object.values(window.ShuliWorkbench.snapshot().elements).filter(e=>!e.isDeleted).map(e=>e.customData?.shuli?.source?.slice));
    await a.click('[data-workbench-panel=math]');
    await a.click('[data-math-kind=surface]');
    await a.fill('#sliceValue','0.6');
    await a.click('#spatialSubmit');
    await expect(a.locator('#workbenchMath')).toBeHidden();
    expect((await syncProject(a)).project.revision).toBe(2);
    await expect.poll(()=>probe(b)).toEqual([0.6]);
    await a.click('[data-workbench-panel=math]');
    await expect(a.locator('#spatialSubmit')).toHaveText('更新图形');
    await a.fill('#sliceValue','1.5');
    const rect=await b.locator('#workbenchCanvas').boundingBox();
    await b.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2);
    await b.click('[data-workbench-panel=math]');
    await expect(b.locator('#spatialSubmit')).toHaveText('更新图形');
    await expect(b.locator('#sliceValue')).toHaveValue('0.6');
    await b.fill('#sliceValue','-1.25');
    await b.click('#spatialSubmit');
    await expect(b.locator('#workbenchMath')).toBeHidden();
    expect((await syncProject(b)).project.revision).toBe(3);
    await expect.poll(()=>probe(a)).toEqual([-1.25]);
    const saved=(await api(PROJECTS+'/'+id,{token:sessions.bob.token})).body.project;
    expect(Object.keys(saved.scene.files)).toHaveLength(1);
    expect(Object.values(saved.scene.files)[0].mimeType).toBe('image/png');
    await a.click('#spatialSubmit');
    await expect(a.locator('#spatialSubmit')).toHaveText('另存为新图');
    await expect(a.locator('#sliceValue')).toHaveValue('1.5');
    await a.click('#spatialSubmit');
    expect((await syncProject(a)).project.revision).toBe(4);
    await expect.poll(()=>probe(b)).toEqual([-1.25,1.5]);
  });
});
