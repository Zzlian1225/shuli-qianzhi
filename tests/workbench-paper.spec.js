import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const paper = { shuliPaper: { kind: 'graph', spacing: 36 }, viewBackgroundColor: '#dcecff' };
const state = page => page.evaluate(() => window.ShuliWorkbench?.snapshot().appState);

async function ready(page) {
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.locator('#workbench .excalidraw')).toBeVisible();
}

async function edit(page, ...selectors) {
  await page.locator('[data-workbench-panel="paper"]').click();
  const panel = page.locator('#workbenchPaper');
  for (const selector of selectors) await panel.locator(selector).click();
  await panel.locator('[data-close-panel]').first().click();
  await expect(panel).toBeHidden();
}

async function check(page) {
  await expect(page.locator('#workbenchCanvas')).toHaveAttribute('data-paper', 'graph');
  await expect.poll(() => state(page)).toMatchObject(paper);
}

test('画纸随画板保存和导入，主题可独立切换', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('shuliTheme')) localStorage.setItem('shuliTheme', 'light');
  });
  await page.goto('/workspace.html?create=1');
  await ready(page);
  await edit(page, '[data-layout="graph"]', '[data-spacing="36"]', '[data-swatch="#dcecff"]');
  await check(page);
  await page.locator('#workbenchTheme').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#workbenchCanvas .excalidraw.theme--dark')).toBeVisible();
  await check(page);
  expect(await page.evaluate(() => window.ShuliWorkbench.save())).toBe(true);
  const url = page.url();
  await page.reload();
  await ready(page);
  await check(page);
  await expect(page.locator('#workbenchCanvas .excalidraw.theme--dark')).toBeVisible();

  const download = page.waitForEvent('download');
  await page.locator('#workbenchExport').click();
  const buffer = await readFile(await (await download).path());
  expect(JSON.parse(buffer.toString('utf8')).appState).toMatchObject(paper);
  await edit(page, '[data-layout="dot"]');
  await expect(page.locator('#workbenchCanvas')).toHaveAttribute('data-paper', 'dot');
  await page.locator('#workbenchImport').setInputFiles({
    name: 'paper.excalidraw', mimeType: 'application/json', buffer,
  });
  await expect(page).not.toHaveURL(url);
  await check(page);
  await page.locator('#workbenchTheme').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('#workbenchCanvas .excalidraw')).not.toHaveClass(/theme--dark/);
  await check(page);
});

test('手机上可以选择默认间距的点阵纸并返回画布', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/workspace.html?create=1');
  await ready(page);
  await edit(page, '[data-layout="dot"]');
  await expect(page.locator('#workbenchCanvas')).toHaveAttribute('data-paper', 'dot');
  await expect.poll(() => state(page)).toMatchObject({ shuliPaper: { kind: 'dot', spacing: 24 } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
