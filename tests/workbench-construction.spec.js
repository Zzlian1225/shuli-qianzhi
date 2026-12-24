import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

async function open(page,tool){
  await page.goto('/workspace.html?create=1&tool='+tool);
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true',{timeout:30000});
  if(tool!=='function')await expect(page.locator('#spatialPlot')).toBeVisible();
}
const snapshot=page=>page.evaluate(()=>window.ShuliWorkbench.snapshot().elements.filter(e=>!e.isDeleted));
async function insert(page,id='#spatialSubmit'){
  await page.click(id);
  await expect(page.locator('#workbenchMath')).toBeHidden();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
}
async function shortcut(page,method='right'){
  const box=await page.locator('#workbenchCanvas').boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  if(method==='double')await page.mouse.dblclick(x,y);
  else{
    await page.keyboard.press('Escape');
    await page.keyboard.down('Control');
    await page.mouse.click(x,y,{button:'right'});
    await page.keyboard.up('Control');
  }
  await expect(page.locator('#workbenchMath')).toBeVisible();
  await expect(page.locator('.context-menu')).toHaveCount(0);
}
async function shot(page,info,name){
  await page.mouse.move(1,1);
  await page.locator('#workbenchMath').screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});
}
test('free construction draws shared objects, supports dragging, and reopens a portable copy via Ctrl + right click',async({page},info)=>{
  await open(page,'geometry');
  await expect(page.locator('#spatialSubmit')).toBeDisabled();
  await expect(page.locator('#geoTools button')).toHaveCount(16);
  await page.click('#geoExample');await expect(page.locator('#spatialPlot')).toHaveAttribute('data-objects','9');
  await shot(page,info,'construction');
  await page.click('#geoClear');
  const plot=page.locator('#spatialPlot');
  const tool=t=>page.click('[data-geo='+t+']');
  const at=async(x,y)=>{
    await plot.scrollIntoViewIfNeeded();
    const r=await plot.boundingBox(),k=.455*Math.min(r.width,r.height)/5;
    return [r.x+r.width/2+x*k,r.y+r.height/2-y*k];
  };
  const click=async(x,y)=>page.mouse.click(...await at(x,y));
  await tool('circle');await click(-1,0);await click(1,0);
  await expect(plot).toHaveAttribute('data-objects','3');
  await click(1,0);await click(-1,0);
  await expect(plot).toHaveAttribute('data-objects','4');
  await tool('intersection');await click(-1,2);await click(1,2);
  await expect(plot).toHaveAttribute('data-objects','6');
  await tool('polygon');await click(-1,0);await click(0,Math.sqrt(3));await click(1,0);await click(-1,0);
  await expect(plot).toHaveAttribute('data-objects','7');
  await tool('move');
  await page.mouse.move(...await at(-1,0));await page.mouse.down();
  const to=await at(-2,0);await page.mouse.move(...to,{steps:5});await page.mouse.up();
  await expect.poll(async()=>Number(await page.inputValue('#geoX'))).toBeLessThan(-1.8);
  await page.click('#spatialUndo');await page.click('#spatialRedo');
  await insert(page);
  const [shape]=await snapshot(page);
  expect(shape.customData.shuli.source.items[0].xy[0]).toBeLessThan(-1.8);
  expect(shape.customData.shuli.source.items[6].refs).toEqual([1,5,2]);
  const download=page.waitForEvent('download');
  await page.click('#workbenchExport');
  const buffer=await readFile(await (await download).path());
  await page.locator('#workbenchImport').setInputFiles({name:'组合.excalidraw',mimeType:'application/json',buffer});
  await expect(page.locator('#workbenchTitle')).toHaveValue('组合');
  await shortcut(page);
  await expect(plot).toHaveAttribute('data-objects','7');
  await page.selectOption('#geoList','1');await page.fill('#geoX','-2.5');await page.locator('#geoX').blur();
  await insert(page);
  const saved=await snapshot(page);
  expect(saved).toHaveLength(1);
  expect(saved[0].customData.shuli.source.items[0].xy[0]).toBe(-2.5);
});
test('implicit sphere, torus and double-click re-edit retain camera and source',async({page},info)=>{
  await page.addInitScript(()=>localStorage.setItem('shuliTheme','dark'));
  await open(page,'implicit');
  await expect(page.locator('#surfaceExpr')).toHaveValue('x^2+y^2+z^2=2.25');
  await page.fill('#surfaceExpr','x²+y²+z²=1');
  await expect(page.locator('#scaleLabel')).toContainText('三元隐式');
  await page.fill('#sliceValue','1.5');
  await expect(page.locator('#spatialPlot')).toHaveAttribute('data-sections','0');
  await page.getByRole('button',{name:'圆环面'}).click();
  await page.fill('#sliceValue','0');
  await page.locator('#sliceValue').blur();
  await expect(page.locator('#spatialPlot')).not.toHaveAttribute('data-sections','0');
  await shot(page,info,'implicit');
  await insert(page);
  await shortcut(page,'double');
  await expect(page.locator('#surfaceExpr')).toHaveValue('(x^2+y^2+z^2+1)^2=5(x^2+y^2)');
  await page.fill('#surfaceExpr','x^2+y^2+z^2=1');
  await insert(page);
  await shortcut(page);
  await expect(page.locator('#surfaceExpr')).toHaveValue('x^2+y^2+z^2=1');
  expect(await snapshot(page)).toHaveLength(1);
});
test('polar graph can be edited from the selected-figure action and the right-click shortcut',async({page},info)=>{
  await open(page,'polar');
  await expect(page.locator('#spatialPlot')).toHaveAttribute('data-segments','1');
  await shot(page,info,'polar');
  await page.fill('#polarExpr','r=1+cos(theta)');
  await insert(page);
  await page.click('#editMathSelection');
  await expect(page.locator('#polarExpr')).toHaveValue('r=1+cos(theta)');
  await page.click('[data-turns="4"]');
  await insert(page);
  await page.reload();
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true');
  await shortcut(page);
  await expect(page.locator('#polarEnd')).toHaveValue('4');
  await expect(page.locator('#polarExpr')).toHaveValue('r = θ/4');
});
test('Ctrl + right click edits an unselected 2D plot and keeps a duplicated group independent',async({page})=>{
  await open(page,'function');await page.click('[data-workbench-panel=math]');
  await page.fill('#workbenchExpression','cos(x)');await insert(page,'#workbenchMathInsert');
  await shortcut(page);
  await expect(page.locator('#workbenchExpression')).toHaveValue('cos(x)');
  await page.fill('#workbenchExpression','sin(x)');await insert(page,'#workbenchMathInsert');
  await page.keyboard.press('Control+d');
  const bounds=async()=> (await snapshot(page)).filter(e=>e.customData?.shuli?.role==='bounds');
  await expect.poll(async()=>(await bounds()).length).toBe(2);
  await page.click('#editMathSelection');await page.fill('#workbenchExpression','x/3');
  await insert(page,'#workbenchMathInsert');
  expect((await bounds()).map(e=>e.customData.shuli.source.expression).sort()).toEqual(['sin(x)','x/3']);
});
