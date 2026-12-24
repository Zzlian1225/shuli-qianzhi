import { test, expect } from '@playwright/test';

async function drawRectangle(page, x, y) {
  await page.keyboard.press('r');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 60, { steps: 6 });
  await page.mouse.up();
}

async function openBoard(page) {
  await page.goto('/workspace.html?create=1');
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready', 'true', { timeout: 30000 });
  const surface = page.locator('#workbenchCanvas canvas.interactive');
  await expect(surface).toBeVisible();
  const box = await surface.boundingBox();
  const x = Math.round(box.x + Math.max(262, box.width * .34));
  const y = Math.round(box.y + 230);
  await drawRectangle(page, x, y);
  await drawRectangle(page, x + 220, y + 108);
  await page.keyboard.press('v');
  const gap = () => page.evaluate(() => {
    const rectangles = window.ShuliWorkbench.snapshot().elements
      .filter(el => !el.isDeleted && el.type === 'rectangle').sort((a, b) => a.x - b.x);
    return rectangles[1]?.y - rectangles[0]?.y;
  });
  // Read the blank space between the rectangles, where only the native
  // red alignment guide can draw a continuous horizontal stroke.
  const guide = () => surface.evaluate((canvas, { x, y }) => {
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const data = canvas.getContext('2d').getImageData(
      (x + 102 - rect.x) * scale, (y - 2 - rect.y) * scale, 80 * scale, 5 * scale,
    ).data;
    let red = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 190 && data[i + 1] < 140 && data[i + 2] < 140 && data[i + 3] > 10) red++;
    }
    return red > 32 * scale;
  }, { x, y });
  await expect.poll(gap).toBeCloseTo(108, 0);
  return { x: x + 260, y: y + 2, gap, guide };
}

test('holding Ctrl before a drag snaps the top edge, paints a guide and keeps one undo step', async ({ page }) => {
  const { x, y, gap, guide } = await openBoard(page);
  await page.mouse.move(x, y + 108);
  await page.keyboard.down('Control');
  await page.mouse.down();
  await page.mouse.move(x, y + 4, { steps: 9 });
  await expect.poll(gap).toBeCloseTo(0, 1);
  await expect.poll(guide).toBe(true);
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect.poll(guide).toBe(false);
  await expect.poll(gap).toBeCloseTo(0, 1);
  await page.keyboard.press('Control+z');
  await expect.poll(gap).toBeCloseTo(108, 0);
});

test('Ctrl and Meta can be pressed and released without moving the pointer during a free drag', async ({ page }) => {
  const { x, y, gap, guide } = await openBoard(page);
  await page.mouse.move(x, y + 108);
  await page.mouse.down();
  await page.mouse.move(x, y + 4, { steps: 9 });
  await expect.poll(gap).toBeCloseTo(4, 1);
  await expect.poll(guide).toBe(false);
  for (const key of ['Control', 'Meta']) {
    await page.keyboard.down(key);
    await expect.poll(gap, {message: key+' press should engage object snapping'}).toBeCloseTo(0, 1);
    await expect.poll(guide).toBe(true);
    await page.keyboard.up(key);
    await expect.poll(gap).toBeCloseTo(4, 1);
    await expect.poll(guide).toBe(false);
  }
  await page.mouse.up();
  await expect.poll(gap).toBeCloseTo(4, 1);
});
