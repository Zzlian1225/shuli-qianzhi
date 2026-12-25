import {test,expect} from '@playwright/test';

const open=async(page,tool)=>{
  await page.goto('/workspace.html?create=1&tool='+tool);
  await expect(page.locator('#spatialPlot')).toHaveAttribute('data-tool',tool,{timeout:30000});
  await expect(page.locator('#spatialSubmit')).toBeEnabled();
};
const save=async page=>{
  await page.click('#spatialSubmit');
  await expect(page.locator('#workbenchMath')).toBeHidden();
  await expect(page.locator('#workbenchSaveStatus')).toHaveText('已保存到本机');
};
const sources=page=>page.evaluate(()=>window.ShuliWorkbench.snapshot().elements
  .filter(e=>!e.isDeleted).map(e=>e.customData?.shuli?.source));
const area=page=>page.locator('#spatialPlot').evaluate(c=>Number(c.dataset.area));

test('implicit regions toggle independently, survive undo, save and update in place',async({page})=>{
  await open(page,'region');
  const lens=2*Math.PI/3-Math.sqrt(3)/2;
  await expect.poll(()=>area(page)).toBeCloseTo(lens,3);
  const plot=page.locator('#spatialPlot');
  const {width,height}=await plot.boundingBox();
  const scale=Math.min((width-36)/4,(height-56)/2.6);
  await plot.click({position:{x:width/2-scale,y:height/2}});
  await expect.poll(()=>area(page)).toBeCloseTo(Math.PI,3);
  await plot.click();
  await expect.poll(()=>area(page)).toBeCloseTo(Math.PI-lens,3);
  await page.click('#spatialUndo');
  await expect.poll(()=>area(page)).toBeCloseTo(Math.PI,3);
  await page.click('#regionClear');
  await expect.poll(()=>area(page)).toBe(0);
  await page.selectOption('#regionExample','ring');
  await expect.poll(()=>area(page)).toBeCloseTo(3*Math.PI,3);
  await page.fill('#regionExpr1','x^2+y^2=');
  await expect(page.locator('#spatialSubmit')).toBeDisabled();
  await expect(plot).toHaveAttribute('data-stale','true');
  await page.fill('#regionExpr1','x^2+y^2=4');
  await save(page);
  const [first]=await sources(page);
  expect(first).toMatchObject({kind:'region',expressions:['x^2+y^2=1','x^2+y^2=4'],seeds:[[1.5,0]]});
  await page.reload();
  await expect(page.locator('#workbench')).toHaveAttribute('data-ready','true');
  const box=await page.locator('#workbenchCanvas').boundingBox();
  await page.keyboard.down('Control');
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2,{button:'right'});
  await page.keyboard.up('Control');
  await expect(page.locator('#spatialSubmit')).toHaveText('更新图形');
  await expect.poll(()=>area(page)).toBeCloseTo(3*Math.PI,3);
  await page.selectOption('#regionExample','parabola');
  await save(page);
  const updated=await sources(page);
  expect(updated).toHaveLength(1);
  expect(updated[0].expressions).toEqual(['x^2','x']);
});

test('copy cartesian functions and distinguish signed integral from area',async({page})=>{
  await open(page,'region');
  await page.click('[data-math-kind=function]');
  await page.fill('#workbenchExpression','x^2');
  await page.click('#plotAdd');
  await page.getByLabel('g 的函数表达式').fill('x');
  await page.click('#plotToRegion');
  await expect(page.locator('#regionExpr1')).toHaveValue('x');
  await page.click('#regionInterval');
  await expect.poll(()=>area(page)).toBeCloseTo(1/6,4);
  await expect(page.locator('#spatialStats')).toContainText('-0.16667');
  await page.fill('#regionB','2');
  await expect.poll(()=>area(page)).toBeCloseTo(1,4);
  await expect(page.locator('#spatialWarning')).toContainText('超出');
  await page.fill('#regionY1','5');
  await expect(page.locator('#spatialWarning')).toBeHidden();
  await save(page);
  expect((await sources(page))[0].interval).toEqual({a:0,b:2,first:0,second:1});
});

test('camera rotation and panning are independent of the sampling domain',async({page})=>{
  await open(page,'surface');
  const plot=page.locator('#spatialPlot');
  const box=await plot.boundingBox();
  async function drag(x,y) {
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.down();await page.mouse.move(box.x+box.width/2+x,box.y+box.height/2+y,{steps:5});await page.mouse.up();
  }
  await drag(45,30);
  await expect(page.locator('#surfaceYaw')).not.toHaveValue('-38');
  await page.selectOption('#cameraPreset','xy');
  await expect(page.locator('#surfacePitch')).toHaveValue('-90');
  await page.click('#resetCamera');
  await page.click('#panSurface');
  await drag(65,30);
  await expect(page.locator('#surfaceYaw')).toHaveValue('-38');
  await page.click('#zoomInSurface');
  await expect(page.locator('#surfaceZoom')).toHaveText('125%');
  await page.locator('summary').filter({hasText:'精确视角'}).click();
  await page.check('[data-key=equalScale]');
  await save(page);
  const [s]=await sources(page);
  expect(s).toMatchObject({kind:'surface',equalScale:true,radius:2,zoom:1.25,yaw:-38});
  expect(s.panX).toBeGreaterThan(.04);expect(s.panY).toBeGreaterThan(.02);
  await page.click('[data-workbench-panel=math]');
  await expect(page.locator('#surfaceZoom')).toHaveText('125%');
  await page.click('#resetCamera');
  await save(page);
  expect((await sources(page))[0]).toMatchObject({panX:0,panY:0,zoom:1});
});

test('clipped sphere offers a larger domain without rewriting the equation',async({page})=>{
  await open(page,'surface');
  await page.selectOption('#sectionLesson','ball');
  await page.fill('#surfaceExpr','x^2+y^2+z^2=6.25');
  await expect(page.locator('#growSurface')).toBeVisible();
  await page.click('#growSurface');
  await expect(page.locator('#surfaceExpr')).toHaveValue('x^2+y^2+z^2=6.25');
  await expect(page.locator('#spatialPlot')).toHaveAttribute('data-clipped','false');
  expect(Number(await page.inputValue('#surfaceRadius'))).toBeGreaterThanOrEqual(2.5);
  await expect(page.locator('#clipActions')).toBeHidden();
});

test('Alt-drag orbits a placed plot, cancel leaves it untouched and undo restores it',async({page})=>{
  await open(page,'surface');
  await save(page);
  const [first]=await sources(page);
  const box=await page.locator('#workbenchCanvas').boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  const drag=async()=>{
    await page.keyboard.down('Alt');
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+64,y+30,{steps:6});
    await expect(page.locator('.board-orbit')).toBeVisible();
  };
  const up=async()=>{
    await page.mouse.up();await page.keyboard.up('Alt');
    await expect(page.locator('.board-orbit')).toHaveCount(0);
  };
  await drag();await page.keyboard.press('Escape');await up();
  expect(await sources(page)).toEqual([first]);
  await drag();await up();
  await expect.poll(async()=> (await sources(page))[0].yaw).not.toEqual(first.yaw);
  const after=await sources(page);
  expect(after).toHaveLength(1);
  expect(after[0].pitch).toBeCloseTo(first.pitch+10.5,0);
  await page.keyboard.press('Control+z');
  await expect.poll(()=>sources(page)).toEqual([first]);
});
