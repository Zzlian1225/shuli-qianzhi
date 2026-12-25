import {test,expect} from '@playwright/test';

const open=async(page,lesson='')=>{
  await page.goto('/workspace.html?create=1&tool=surface&lesson='+lesson);
  await expect(page.locator('#spatialPlot')).toHaveAttribute('data-tool','surface',{timeout:30000});
  await expect(page.locator('#spatialSubmit')).toBeEnabled();
};
const area=page=>page.locator('#spatialPlot').evaluate(c=>Number(c.dataset.sectionArea));
const submit=async page=>{
  await page.locator('#spatialSubmit').click();
  await expect(page.locator('#workbenchMath')).toBeHidden();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
};
const source=page=>page.evaluate(()=>window.ShuliWorkbench.snapshot().elements.filter(e=>!e.isDeleted).map(e=>e.customData.shuli.source));
test('interactively change parallel and oblique sections, retaining the last valid preview',async({page})=>{
  await open(page);
  const c=page.locator('#spatialPlot');
  await page.click('[data-cut=y]');
  await expect(page.locator('#sectionLegend')).toContainText('xOz');
  await page.click('[data-cut=z]');
  await expect(c).toHaveAttribute('data-sections','2');
  await page.fill('#surfaceExpr','x^2+y^2');
  await page.fill('#sliceValue','3');
  await expect(page.locator('#surfaceSlice')).toHaveAttribute('max','8');
  await page.locator('[data-key=showFill]').check();
  await page.selectOption('[data-key=primarySide]','1');
  await expect.poll(()=>area(page)).toBeCloseTo(3*Math.PI,1);
  await page.locator('#surfaceSlice').press('ArrowRight');
  await expect(page.locator('#sliceValue')).toHaveValue('3.04');
  await page.click('[data-cut=oblique]');
  await page.fill('#planeA','0');await page.fill('#planeB','0');await page.fill('#planeC','0');
  await expect(page.locator('#spatialSubmit')).toBeDisabled();
  await expect(page.locator('#spatialError')).toContainText('不能为零');
  await page.fill('#planeA','1');
  await expect(c).not.toHaveAttribute('data-stale','true');
  await page.click('[data-view=yz]');
  await expect(c).toHaveAttribute('data-views','yz');
  await page.click('#allProjections');
  await expect(c).toHaveAttribute('data-views','xy,xz,yz');
  await page.click('#allProjections');
  await expect(c).toHaveAttribute('data-views','');
});

test('a saved two-surface solid reopens after Ctrl + right click and can be changed in place',async({page})=>{
  await open(page,'pair');
  const c=page.locator('#spatialPlot');
  await expect(c).toHaveAttribute('data-sections','2');
  await page.selectOption('#pairCut','oblique');
  await page.fill('#planeA','-.2');
  await page.fill('#sliceValue','0.1');
  await page.selectOption('#projectionMode','section');
  await expect.poll(()=>area(page)).toBeGreaterThan(3);
  await submit(page);
  expect((await source(page))[0]).toMatchObject({sliceMode:'pair',pairCut:'oblique',planeA:-.2,slice:.1,projectionMode:'section',xy:true,xz:true,yz:true,trim:true});
  const box=await page.locator('#workbenchCanvas').boundingBox();
  await page.keyboard.press('Escape');await page.keyboard.down('Control');
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2,{button:'right'});await page.keyboard.up('Control');
  await expect(page.locator('#planeA')).toHaveValue('-0.2');
  await expect(page.locator('#pairCut')).toHaveValue('oblique');
  await expect(page.locator('#spatialSubmit')).toHaveText('更新图形');
  await page.fill('#secondExpr','x^2+y^2=1');
  await page.selectOption('#projectionMode','curve');
  await page.click('#switchSurfaces');
  await expect(page.locator('#surfaceExpr')).toHaveValue('x^2+y^2=1');
  await page.click('#spatialUndo');
  await expect(page.locator('#secondExpr')).toHaveValue('x^2+y^2=1');
  await submit(page);
  const records=await source(page);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({secondExpression:'x^2+y^2=1',projectionMode:'curve'});
  await page.reload();
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true');
  await expect.poll(()=>source(page)).toEqual(records);
});

test('mobile can select a lesson, toggle all projections and edit its boundary',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  await open(page,'bowl');
  await expect(page.locator('#spatialPlot')).toHaveAttribute('data-views','xy,xz,yz');
  await page.selectOption('#sectionLesson','pair');
  await page.selectOption('#pairCut','y');
  await page.selectOption('#projectionMode','section');
  await page.fill('#sliceValue','0.2');
  await expect.poll(()=>area(page)).toBeGreaterThan(1);
  for(const width of [320,390,768,1024]){
    await page.setViewportSize({width,height:810});
    expect(await page.locator('#workbenchMath').evaluate(m=>m.scrollWidth-m.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.selectOption('#sectionLesson','bowl');
  await expect(page.locator('#planeA')).toHaveValue('-0.6');
  await submit(page);
  expect((await source(page))[0]).toMatchObject({primarySide:1,trim:true,showFill:true});
});
