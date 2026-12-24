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

test('visible paper stays behind ink, responds to zoom and keeps drawing history across themes', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('shuliTheme','light'));
  await page.goto('/workspace.html?create=1');
  await ready(page);
  const canvas = page.locator('#workbenchCanvas canvas.interactive');
  const box = await canvas.boundingBox();
  const x = Math.floor(box.x + box.width * .42), y = Math.floor(box.y + box.height * .51);
  // Sample composited pixels, not just style attributes or storage metadata.
  async function pixels() {
    const data = await page.screenshot({clip:{x,y,width:96,height:64},scale:'css'});
    return page.evaluate(async base64 => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + base64;
      await img.decode();
      const sample = document.createElement('canvas');
      sample.width=img.width; sample.height=img.height;
      const ctx=sample.getContext('2d');
      ctx.drawImage(img,0,0);
      const rgba=ctx.getImageData(0,0,img.width,img.height).data;
      const red=[], blue=[];
      for (let i=0;i<rgba.length;i+=4) {red.push(rgba[i]);blue.push(rgba[i+2]);}
      return {r: Math.max(...red), b:Math.max(...blue), span:Math.max(...red)-Math.min(...red)};
    }, data.toString('base64'));
  }
  await edit(page, '[data-layout="grid"]', '[data-swatch="#dcecff"]');
  const grid = await pixels();
  expect(grid.b - grid.r).toBeGreaterThan(22);
  expect(grid.span).toBeGreaterThan(8);
  await page.keyboard.press('r');
  await page.mouse.move(x - 70, y - 100);
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 80, {steps:7});
  await page.mouse.up();
  const live = () => page.evaluate(() => window.ShuliWorkbench.snapshot().elements.filter(e => !e.isDeleted).map(e=>e.id));
  await expect.poll(async ()=>(await live()).length).toBe(1);
  const ids = await live();
  await page.locator('#workbenchTheme').click();
  await expect(page.locator('#workbenchCanvas .excalidraw.theme--dark')).toBeVisible();
  expect(await live()).toEqual(ids);
  const dark = await pixels();
  expect(dark.r).toBeLessThan(110);
  expect(dark.span).toBeGreaterThan(6);
  await expect(page.locator('#workbenchCanvas .excalidraw[tabindex]')).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect.poll(live).toEqual([]);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(live).toEqual(ids);
  const tile = () => page.locator('#workbenchCanvas').evaluate(e=>e.style.getPropertyValue('--paper-step'));
  expect(await tile()).toBe('24px');
  await page.mouse.move(x,y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0,-180);
  await page.keyboard.up('Control');
  await expect.poll(tile).not.toBe('24px');
});
