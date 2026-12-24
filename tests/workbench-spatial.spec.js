import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const getShapes = page => page.evaluate(()=>window.ShuliWorkbench.snapshot().elements.filter(e=>!e.isDeleted).map(e=>e.customData?.shuli));
const open = async (page, tool='surface') => {
  await page.goto('/workspace.html?create=1&tool='+(tool==='geometry'?'triangle':tool));
  await expect(page.locator('#spatialPlot')).toHaveAttribute('data-tool',tool,{timeout:30000});
  await expect(page.locator('#spatialSubmit')).toBeEnabled();
};
const submit = async page=>{
  await page.locator('#spatialSubmit').click();
  await expect(page.locator('#workbenchMath')).toBeHidden();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
};
const tab=(page,name)=>page.locator('[data-math-kind="'+name+'"]').click();
const edit=page=>page.locator('[data-workbench-panel="math"]').click();
const drag=async(page,x,y,dx,dy)=>{
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+dx,y+dy,{steps:6});await page.mouse.up();
};
const shot=async(page,info,name)=>{
  await page.evaluate(()=>document.fonts.ready);
  await page.mouse.move(2,2);
  await page.locator('#workbenchMath').screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});
};
test.beforeEach(async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('shuliMotion','reduced'));
});

test('surface editor samples, rotates, zooms and preserves independent edits and the last valid preview',async({page},info)=>{
  await open(page);
  const canvas=page.locator('#spatialPlot');
  await expect(canvas).toHaveAttribute('data-faces','2304');
  await shot(page,info,'surface');
  await page.locator('#surfaceExpr').fill('sqrt(x)');
  await expect(page.locator('#spatialWarning')).toContainText('部分区域');
  await page.locator('#sliceValue').fill('-1');
  await expect(canvas).toHaveAttribute('data-sections','0');
  const prior=await canvas.evaluate(c=>c.toDataURL());
  await page.locator('#surfaceExpr').fill('sqrt(');
  await expect(page.locator('#spatialSubmit')).toBeDisabled();
  expect(await canvas.evaluate(c=>c.toDataURL())).toBe(prior);
  await page.locator('#surfaceExpr').fill('sqrt(-1)');
  await expect(page.locator('#spatialError')).toContainText('没有可绘制');
  await page.locator('#surfaceExpr').fill('z = x^2+y^2');
  await page.locator('#sliceValue').fill('0.75');
  await expect(canvas).toHaveAttribute('data-sections','1');
  await page.locator('[data-key=showSlice]').uncheck();
  await expect(page.locator('#sliceControl')).toBeHidden();
  await page.locator('[data-key=showSlice]').check();
  await canvas.scrollIntoViewIfNeeded();
  const box=await canvas.boundingBox();
  await drag(page,box.x+box.width/2,box.y+box.height/2,56,22);
  await expect(page.locator('#surfaceYaw')).not.toHaveValue('-38');
  await page.keyboard.down('Control');await page.mouse.wheel(0,-115);await page.keyboard.up('Control');
  await expect(page.locator('#surfaceZoom')).not.toHaveText('100%');
  await tab(page,'function');await page.locator('#workbenchExpression').fill('x^3');
  await tab(page,'geometry');await page.click('[data-geometry-mode=geometry]');await page.locator('#vertexX').fill('-2');
  await tab(page,'surface');await expect(page.locator('#sliceValue')).toHaveValue('0.75');
  await tab(page,'function');await expect(page.locator('#workbenchExpression')).toHaveValue('x^3');
  await tab(page,'geometry');await expect(page.locator('#vertexX')).toHaveValue('-2');
  await tab(page,'surface');await submit(page);
  await edit(page);await expect(page.locator('#surfaceExpr')).toHaveValue('z = x^2+y^2');
  await expect(page.locator('#spatialSubmit')).toHaveText('更新图形');
  await page.locator('#sliceValue').fill('1.25');await submit(page);
  expect((await getShapes(page)).map(x=>x.source.slice)).toEqual([1.25]);
  const live=()=>page.evaluate(()=>{
    const {elements,files}=window.ShuliWorkbench.snapshot();
    const image=elements.find(e=>!e.isDeleted);
    return [image?.customData?.shuli?.source?.slice,Boolean(files[image?.fileId])];
  });
  await page.keyboard.press('Control+z');
  await expect.poll(live).toEqual([.75,true]);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(live).toEqual([1.25,true]);
  const download=page.waitForEvent('download');
  await page.click('#workbenchExport');
  const file=JSON.parse(await readFile(await (await download).path(),'utf8'));
  expect(Object.keys(file.files)).toHaveLength(1);
  expect(Object.values(file.files)[0].dataURL).toMatch(/^data:image\/png;base64,/);
  await page.locator('#workbenchImport').setInputFiles({name:'曲面重开.excalidraw',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
  await expect(page.locator('#workbenchTitle')).toHaveValue('曲面重开');
  expect((await getShapes(page))[0].source.slice).toBe(1.25);
  await page.reload();
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true');
  expect((await getShapes(page))[0].source.expression).toBe('z = x^2+y^2');
  const area=await page.locator('#workbenchCanvas').boundingBox();
  await page.mouse.click(area.x+area.width/2,area.y+area.height/2);
  await edit(page);
  await expect(page.locator('#spatialSubmit')).toHaveText('更新图形');
  await expect(page.locator('#sliceValue')).toHaveValue('1.25');
});

test('a draggable triangle updates its centers, blocks degeneracy and can be updated or copied without overwriting the first',async({page},info)=>{
  await page.addInitScript(()=>localStorage.setItem('shuliTheme','dark'));
  await open(page,'geometry');
  const c=page.locator('#spatialPlot');
  await page.check('[data-key=heights]');
  const stats=page.locator('#spatialStats');
  await expect(stats).toContainText('垂心');
  await shot(page,info,'geometry');
  await c.scrollIntoViewIfNeeded();
  const box=await c.boundingBox(),scale=.455*Math.min(box.width,box.height)/3.6;
  await drag(page,box.x+box.width/2-3*scale,box.y+box.height/2+scale,24,-27);
  await expect(page.locator('#vertexX')).not.toHaveValue('-3');
  await page.click('#spatialUndo');await expect(page.locator('#vertexX')).toHaveValue('-3');
  await page.click('#spatialRedo');await expect(page.locator('#vertexX')).not.toHaveValue('-3');
  await page.click('#spatialUndo');
  await page.click('[data-vertex="2"]');await page.fill('#vertexY','-1.6');
  await expect(page.locator('#spatialWarning')).toContainText('共线');
  await expect(page.locator('#spatialSubmit')).toBeDisabled();await expect(stats).not.toContainText('圆心');
  await page.fill('#vertexX','3');await expect(page.locator('#spatialWarning')).toContainText('重合');
  await page.fill('#vertexY','2');await page.click('#fitTriangle');await submit(page);
  await edit(page);await expect(page.locator('[data-key=heights]')).toBeChecked();
  await page.click('#spatialNew');await expect(page.locator('#spatialSubmit')).toHaveText('插入图形');
  await submit(page);
  const [first,second]=await page.evaluate(()=>window.ShuliWorkbench.snapshot().elements.filter(e=>!e.isDeleted));
  expect(second.x).toBeGreaterThan(first.x+first.width);
  const shapes=await getShapes(page);
  expect(shapes.map(x=>x.source.points[2])).toEqual([[3,2],[-1,2.4]]);
});

test('small displays keep all controls reachable and support pinch and single-touch movement',async({browser,baseURL},info)=>{
  test.skip(info.project.name!=='desktop-chromium','One touch-screen pass');
  const page=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,baseURL});
  await open(page);
  const client=await page.context().newCDPSession(page);
  const touch=async(type,points)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))});
  const c=page.locator('#spatialPlot');
  for(const width of [320,360,736,1024]){
    await page.setViewportSize({width,height:800});
    for(const kind of ['surface','polar','geometry']){
      await tab(page,kind);
      expect(await page.locator('#workbenchMath').evaluate(m=>m.scrollWidth-m.clientWidth)).toBeLessThanOrEqual(1);
      if(width===360)await shot(page,info,kind+'-mobile');
    }
  }
  await page.setViewportSize({width:360,height:780});await tab(page,'surface');
  await c.scrollIntoViewIfNeeded();
  const r=await c.boundingBox(), x=r.x+r.width/2,y=r.y+r.height/2;
  await touch('touchStart',[[x-36,y],[x+36,y]]);
  await touch('touchMove',[[x-70,y],[x+70,y]]);await touch('touchEnd',[]);
  await expect(page.locator('#surfaceZoom')).not.toHaveText('100%');
  await touch('touchStart',[[x,y]]);await touch('touchMove',[[x+40,y+18]]);await touch('touchEnd',[]);
  await expect(page.locator('#surfaceYaw')).not.toHaveValue('-38');
  await tab(page,'geometry');
  await page.locator('[data-geo=segment]').tap();
  await expect(page.locator('[data-geo=segment]')).toHaveAttribute('aria-pressed','true');
  await c.scrollIntoViewIfNeeded();
  const g=await c.boundingBox();
  await page.touchscreen.tap(g.x+g.width*.25,g.y+g.height*.5);
  await page.touchscreen.tap(g.x+g.width*.75,g.y+g.height*.5);
  await expect(c).toHaveAttribute('data-objects','3');
  await shot(page,info,'geo-mobile');
  await submit(page);
  await page.locator('#editMathSelection').tap();
  await expect(c).toHaveAttribute('data-objects','3');
  await page.close();
});
