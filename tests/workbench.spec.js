import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openWorkbench(page, url = '/workspace.html?create=1') {
  await page.goto(url);
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.locator('#workbench .excalidraw')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('mathStudySession')) localStorage.setItem('mathStudySession', JSON.stringify({ email: 'workbench@example.com', token: 'workbench-test' }));
    localStorage.setItem('shuliTheme', 'dark');
  });
});

test('official canvas inserts real function curves, edits their source, reopens and exports the complete scene', async ({ page }) => {
  await openWorkbench(page);
  await page.getByRole('button', { name: '函数绘图', exact: true }).click();
  await page.getByLabel('函数表达式').fill('x^2');
  await page.locator('#workbenchXMin').fill('-2'); await page.locator('#workbenchXMax').fill('2');
  await page.locator('#workbenchYMin').fill('-1'); await page.locator('#workbenchYMax').fill('4');
  await page.getByRole('button', { name: '插入图形', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.ShuliWorkbench.snapshot().elements.filter((element) => !element.isDeleted && element.customData?.shuli?.role === 'curve').length)).toBeGreaterThan(0);
  await page.getByRole('button', { name: '函数绘图', exact: true }).click();
  await expect(page.getByLabel('函数表达式')).toHaveValue('x^2');
  await page.getByLabel('函数表达式').fill('sin(x)');
  await page.getByRole('button', { name: '更新图形', exact: true }).click();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
  const boardId = await page.evaluate(() => window.ShuliWorkbench.currentBoard().id);
  await page.reload();
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready', 'true');
  expect(await page.evaluate(() => window.ShuliWorkbench.currentBoard().id)).toBe(boardId);
  expect(await page.evaluate(() => window.ShuliWorkbench.snapshot().elements.filter((element) => !element.isDeleted && element.customData?.shuli?.role === 'curve').map((element) => element.customData.shuli.source.expression))).toEqual(['sin(x)']);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(exported.type).toBe('excalidraw');
  expect(exported.elements.some((element) => !element.isDeleted && element.customData?.shuli?.source?.expression === 'sin(x)')).toBe(true);
  const beforeImport = await page.evaluate(() => window.ShuliWorkbench.currentBoard().id);
  await page.locator('#workbenchImport').setInputFiles({ name: '重开.excalidraw', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
  await expect(page.locator('#workbenchTitle')).toHaveValue('重开');
  await expect.poll(() => page.evaluate(() => window.ShuliWorkbench.currentBoard().id)).not.toBe(beforeImport);
  expect(await page.evaluate(() => window.ShuliWorkbench.snapshot().elements.filter((element) => !element.isDeleted && element.customData?.shuli?.role === 'curve').length)).toBe(1);
});

test('historical reader clips enter the official canvas with full image data and a durable source link', async ({ page }) => {
  await openWorkbench(page);
  await page.evaluate(async () => {
    const encoded = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGccAAAAASUVORK5CYII=';
    const image = new Blob([Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))], { type: 'image/png' });
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('shuli-reader-clips-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('clips', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = database.transaction('clips', 'readwrite');
      transaction.objectStore('clips').put({ id: 'analysis-clip', title: '极限的定义', sourceTitle: '数学分析', sourceDocumentId: 'analysis-source', sourceUrl: 'material-reader.html?id=analysis-source&page=3', sourcePage: 3, snapshotBlob: image, pixelSize: { width: 320, height: 180 }, createdAt: new Date().toISOString() });
      transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error);
    });
    database.close();
  });
  await page.getByRole('button', { name: '裁片素材', exact: true }).click();
  await expect(page.getByRole('heading', { name: '极限的定义' })).toBeVisible();
  await page.getByRole('button', { name: '插入画布', exact: true }).click();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
  await page.reload(); await expect(page.locator('#workbench')).toHaveAttribute('data-ready', 'true');
  const result = await page.evaluate(() => {
    const scene = window.ShuliWorkbench.snapshot();
    const clip = scene.elements.find((element) => !element.isDeleted && element.type === 'image');
    return { source: clip.customData.shuli.sourceClipId, href: clip.customData.shuli.sourceLocator.href, data: scene.files[clip.fileId].dataURL };
  });
  expect(result.source).toBe('analysis-clip');
  expect(result.href).toContain('analysis-source&page=3');
  expect(result.data).toMatch(/^data:image\/png;base64,/);
});

test('account switching hides the former account canvas and a new owner cannot reopen its local board', async ({ page }) => {
  await openWorkbench(page);
  await page.locator('#workbenchTitle').fill('账号 A 私人笔记');
  await page.evaluate(() => window.ShuliWorkbench.save());
  const oldUrl = page.url();
  await page.evaluate(() => {
    localStorage.setItem('mathStudySession', JSON.stringify({ email: 'another@example.com', token: 'second' }));
    dispatchEvent(new StorageEvent('storage', { key: 'mathStudySession' }));
  });
  await expect(page.locator('#workbench')).toHaveAttribute('data-owner-changed', 'true');
  await expect(page.locator('.workbench-stage')).toBeHidden();
  await openWorkbench(page, oldUrl);
  await expect(page.locator('#workbenchTitle')).toHaveValue('未命名画板');
  await page.getByRole('button', { name: '我的画板', exact: true }).click();
  await expect(page.locator('#workbenchBoardList')).not.toContainText('账号 A 私人笔记');
});

test('official mouse tools draw, select and directly drag an object with undo', async ({ page }) => {
  await openWorkbench(page);
  const box = await page.locator('#workbenchCanvas').boundingBox();
  const x = box.x + Math.min(280, box.width * .3); const y = box.y + Math.min(200, box.height * .35);
  await page.keyboard.press('r');
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 120, y + 80, { steps: 8 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.ShuliWorkbench.snapshot().elements.filter((element) => !element.isDeleted && element.type === 'rectangle').length)).toBe(1);
  const before = await page.evaluate(() => window.ShuliWorkbench.snapshot().elements.find((element) => !element.isDeleted && element.type === 'rectangle').x);
  await page.keyboard.press('v');
  await page.mouse.move(x + 60, y + 2); await page.mouse.down(); await page.mouse.move(x + 110, y + 52, { steps: 8 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.ShuliWorkbench.snapshot().elements.find((element) => !element.isDeleted && element.type === 'rectangle').x)).toBeGreaterThan(before + 30);
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.ShuliWorkbench.snapshot().elements.find((element) => !element.isDeleted && element.type === 'rectangle').x)).toBeCloseTo(before, 0);
});

test('graph editor binds multiple curves, draggable points and secants to editable source', async ({ page }) => {
  await openWorkbench(page);
  await page.locator('[data-workbench-panel=math]').click();
  await page.locator('#workbenchExpression').fill('x^2');
  await page.locator('#plotTangent').click();
  await expect(page.locator('#plotReadout')).toContainText('斜率 ≈ 2');
  const dot = page.locator('[data-guide="0"] circle').last();
  const { x,y,width,height } = await dot.boundingBox();
  await page.mouse.move(x+width/2,y+height/2);
  await page.mouse.down();
  await page.mouse.move(x+width/2-20,y+height/2,{ steps:5 });
  await page.mouse.up();
  await expect(page.getByLabel('切点横坐标')).not.toHaveValue('1');
  await page.locator('#plotAdd').click();
  await page.locator('#plotSecant').click();
  await page.getByLabel('横坐标 b').fill('0');
  await expect(page.locator('#workbenchMathError')).toContainText('重合');
  await expect(page.locator('#workbenchMathInsert')).toBeDisabled();
  await page.getByLabel('横坐标 b').fill('1');
  await page.locator('#workbenchMathInsert').click();
  await expect(page.locator('#workbenchMath')).toBeHidden();
  await page.locator('[data-workbench-panel=math]').click();
  await expect(page.getByLabel('g 的函数表达式')).toHaveValue('cos(x)');
  await expect(page.locator('#plotGuides section')).toHaveCount(2);
  await expect(page.locator('#plotGuides section').last()).toContainText('g(x)');
  await page.getByLabel('切点横坐标').fill('0');
  await page.locator('#workbenchExpression').fill('abs(x)');
  await expect(page.locator('#workbenchMathError')).toContainText('导数');
  await page.locator('#workbenchExpression').fill('sin(x)');
  await page.locator('#workbenchMathInsert').click();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
  await page.reload();
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true');
  const elements = await page.evaluate(()=>window.ShuliWorkbench.snapshot().elements.filter(e=>!e.isDeleted));
  const source = elements.find(e=>e.customData.shuli.role==='tangent').customData.shuli.source;
  expect(source.expression).toBe('sin(x)');
  expect(source.constructions).toEqual([{type:'tangent',curve:0,a:0},{type:'secant',curve:1,a:0,b:1}]);
  expect(elements.filter(e=>e.type==='ellipse')).toHaveLength(3);
});
