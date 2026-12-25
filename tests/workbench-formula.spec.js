import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const snapshot=page=>page.evaluate(()=>window.ShuliWorkbench.snapshot());
const open=async page=>{
  await page.goto('/workspace.html?create=1&tool=formula');
  await expect(page.locator('#workbenchFormula')).toBeVisible({timeout:30000});
  await expect(page.locator('#formulaInsert')).toBeEnabled();
};
async function edit(page,method) {
  const box=await page.locator('#workbenchCanvas').boundingBox();
  const x=box.x+box.width/2, y=box.y+box.height/2;
  if (method==='double') await page.mouse.dblclick(x,y);
  else {
    await page.keyboard.down('Control');
    await page.mouse.click(x,y,{button:'right'});
    await page.keyboard.up('Control');
  }
  await expect(page.locator('#workbenchFormula')).toBeVisible();
  await expect(page.locator('#workbenchMath')).toBeHidden();
  await expect(page.locator('#formulaInsert')).toHaveText('更新公式');
}

test('standalone local formula preview validates input and never inserts stale math',async({page},info)=>{
  await open(page);
  const input=page.locator('#formulaInput'), submit=page.locator('#formulaInsert');
  await input.fill('\\href{https://invalid.example/}{x}');
  await expect(page.locator('#formulaError')).toContainText('链接');
  await expect(submit).toBeDisabled();
  await input.fill('\\frac{1}{');
  await expect(page.locator('#formulaError')).toBeVisible();
  await expect(submit).toBeDisabled();
  await input.fill('\\doesnotexist');
  await expect(page.locator('#formulaError')).toBeVisible();
  await expect(submit).toBeDisabled();
  await input.fill('');
  await page.getByRole('button',{name:'分段函数'}).click();
  await expect(submit).toBeEnabled();
  await expect(page.locator('#formulaPreview img')).toHaveAttribute('alt',/cases/);
  await page.locator('#workbenchFormula').screenshot({path:info.outputPath('cases.png')});
  await page.keyboard.press('Escape');
  await expect(page.locator('#workbenchFormula')).toBeHidden();
  expect((await snapshot(page)).elements).toHaveLength(0);
  await page.locator('[data-workbench-panel="math"]').click();
  await expect(page.locator('#workbenchMath')).toBeVisible();
});

test('transparent equations remain editable after update, undo, import and reload in dark mode',async({page},info)=>{
  await page.addInitScript(()=>localStorage.setItem('shuliTheme','dark'));
  await open(page);
  const input=page.locator('#formulaInput'), submit=page.locator('#formulaInsert');
  const first='$$\\iint_D(x^2+y^2)\\,dx\\,dy=\\frac{\\pi}{2}$$';
  await input.fill(first);
  await page.selectOption('#formulaSize','36');
  await expect(submit).toBeEnabled();
  await page.locator('#workbenchFormula').screenshot({path:info.outputPath('editor.png')});
  await input.press('Control+Enter');
  await expect(page.locator('#workbenchFormula')).toBeHidden();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
  const image=(await snapshot(page)).elements[0];
  expect(image.customData.shuli.source.latex).toBe(first);
  expect(image.customData.shuli.source.size).toBe(36);
  await page.keyboard.press('Escape');
  await page.screenshot({path:info.outputPath('canvas.png')});
  await edit(page,'right');
  await expect(input).toHaveValue(first);
  const second='\\sqrt{2}';
  await input.fill(second);
  await submit.click();
  await expect(page.locator('#workbenchFormula')).toBeHidden();
  const figure=page=>snapshot(page).then(scene=>scene.elements.find(e=>!e.isDeleted));
  const next=await figure(page);
  expect(next.id).toBe(image.id);
  expect(next.fileId).not.toBe(image.fileId);
  expect(next.width).toBeLessThan(image.width);
  expect(next.x+next.width/2).toBeCloseTo(image.x+image.width/2);
  await page.keyboard.press('Control+z');
  await expect.poll(async()=>(await figure(page))?.fileId).toBe(image.fileId);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async()=>(await figure(page))?.fileId).toBe(next.fileId);
  const download=page.waitForEvent('download');
  await page.click('#workbenchExport');
  const buffer=await readFile(await (await download).path());
  const file=JSON.parse(buffer);
  expect(Object.keys(file.files)).toHaveLength(1);
  expect(file.files[next.fileId].dataURL).toMatch(/^data:image\/png;base64,/);
  await page.locator('#workbenchImport').setInputFiles({name:'公式.excalidraw',mimeType:'application/json',buffer});
  await expect(page.locator('#workbenchTitle')).toHaveValue('公式');
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
  await page.reload();
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true');
  await expect.poll(async()=>(await snapshot(page)).files[next.fileId]?.mimeType).toBe('image/png');
  await edit(page,'double');
  await expect(input).toHaveValue(second);
  await page.click('#formulaNew');
  await input.fill('x');
  await submit.click();
  await expect(page.locator('#workbenchFormula')).toBeHidden();
  expect((await snapshot(page)).elements.filter(e=>!e.isDeleted)).toHaveLength(2);
});

test('compact formula panel accepts a quick submission without leaking a cancelled render',async({page},info)=>{
  await page.setViewportSize({width:390,height:760});
  await page.goto('/workspace.html?create=1');
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true',{timeout:30000});
  expect(await page.evaluate(()=>!!window.MathJax)).toBe(false);
  await page.locator('[data-workbench-panel="formula"]').click();
  const input=page.locator('#formulaInput');
  await expect(page.locator('#formulaInsert')).toBeEnabled();
  await page.locator('#workbenchFormula').screenshot({path:info.outputPath('compact.png')});
  expect(await page.locator('#workbenchFormula').evaluate(p=>p.scrollWidth<=p.clientWidth)).toBe(true);
  await input.fill('x^2');
  await input.press('Control+Enter');
  await expect(page.locator('#workbenchFormula')).toBeHidden();
  expect((await snapshot(page)).elements[0].customData.shuli.source.latex).toBe('x^2');
  await page.locator('[data-workbench-panel="formula"]').click();
  await expect(input).toHaveValue('x^2');
  await input.fill('\\frac{a}{b}');
  await page.keyboard.press('Escape');
  await expect(page.locator('#workbenchFormula')).toBeHidden();
  expect((await snapshot(page)).elements[0].customData.shuli.source.latex).toBe('x^2');
});
