import { test, expect } from '@playwright/test';

test('from the secant reading to an editable figure and an exercise', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  await page.setViewportSize({width: 1340, height: 840});
  await page.addInitScript(() => {
    localStorage.setItem('shuliTheme', 'light');
    localStorage.setItem('shuliMotion', 'reduced');
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const capture = async (name, target = page) => {
    await page.evaluate(() => document.fonts.ready);
    await target.screenshot({path:testInfo.outputPath(name+'.png'), animations:'disabled'});
  };
  await page.goto('/material-reader.html?id=postgrad-secant');
  await expect(page.locator('.note-chapter mjx-mfrac').first()).toBeVisible({timeout:15000});
  await page.locator('#readerFocusToggle').click();
  await page.locator('#readerFitWidth').click();
  await expect(page.locator('#readerCutter')).toBeEnabled();
  await capture('reading',page.locator('#readerViewport'));

  await page.goto('/workspace.html?create=1');
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true',{timeout:30000});
  await page.locator('#workbenchTitle').fill('从割线到切线');
  await page.locator('[data-workbench-panel=math]').click();
  await page.getByLabel('函数表达式').fill('x^2');
  for (const [name, value] of Object.entries({ XMin:'-3', XMax:'3', YMin:'-2', YMax:'6' })) {
    await page.locator('#workbench'+name).fill(value);
  }
  await page.locator('#plotTangent').click();
  await expect(page.locator('#plotReadout')).toContainText('斜率 ≈ 2');
  await page.locator('#plotSecant').click();
  await page.getByLabel('横坐标 b').fill('2');
  await page.getByLabel('横坐标 a').fill('1');
  await page.getByLabel('横坐标 a').blur();
  await expect(page.locator('#plotReadout')).toContainText('斜率 ≈ 3');
  await page.locator('.plot-domain summary').click();
  await capture('calculus', page.locator('#workbenchMath'));
  await page.getByLabel('横坐标 b').fill('1.5');
  await expect(page.locator('#plotReadout')).toContainText('斜率 ≈ 2.5');
  await page.locator('#workbenchMathInsert').click();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
  await page.goto('/#practice');
  await expect(page.locator('.question-stem')).toContainText('割线斜率');
  await page.locator('[data-choice="2"]').click();
  await page.locator('#checkBtn').click();
  await expect(page.locator('#feedback')).toContainText('回答正确');
  await expect(page.locator('#feedback mjx-container').first()).toBeVisible();
  await capture('practice');
  await page.locator('[data-theme-toggle]').first().click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.goto('/#map');
  await expect(page.locator('#learningCosmos')).toHaveClass(/is-ready|is-fallback/);
  await expect(page.locator('#learningCosmos input').first()).toBeVisible();
  await page.locator('#learningCosmos input').first().fill('割线');
  await expect(page.locator('#learningCosmos')).toContainText('割线如何变成切线');
  await capture('search');
  expect(errors).toEqual([]);
});
