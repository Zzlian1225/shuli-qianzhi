import { createApp } from '../backend/lib/app.js';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const sample = {
  id: 'diagram-1', course: '数学分析', chapter: '极限', difficulty: '基础', type: 'subjective',
  stem: '试用图形解释下列分段函数。', choices: [],
  answerText: String.raw`$\begin{cases}0,& x\lt 0\\1,& x\ge 0\end{cases}$`,
  explanation: String.raw`$$\begin{aligned}y&amp;=1\\x&amp;=0\end{aligned}$$`,
  knowledgePoints: ['极限','分段','连续','左极限','右极限'],
};

async function open(page, route, motion='full') {
  await page.route("**/shuli-runtime-config.js*", r=>r.fulfill({contentType:'text/javascript',body:'window.SHULI_SITE_CONFIG={useApi:false};'}));
  await page.route(/\/(questions|[\w-]+-questions|question-bank-verified)\.json(?:\?.*)?$/, r=>r.fulfill({json:{questions:new URL(r.request().url()).pathname==='/questions.json' ? [sample]:[]}}));
  await page.addInitScript(m=>{
    localStorage.setItem('mathStudySession',JSON.stringify({email:'learner@example.test',role:'user'}));
    localStorage.setItem('shuliTheme','light');
    localStorage.setItem('shuliMotion',m);
  },motion);
  await page.goto('/index.html#'+route);
  await expect(page.locator('body')).toHaveAttribute('data-active-route',route);
}

test('the learning sky meets both viewport edges and leaves ordinary page spacing intact',async({page})=>{
  await open(page,'map');
  for (const [width,height,theme] of [[1366,800,'light'],[390,844,'light'],[1024,768,'dark']]) {
    await page.setViewportSize({width,height});
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    await expect.poll(()=>page.evaluate(()=>{
      const header=document.querySelector('.obs-topbar').getBoundingClientRect();
      const rect=document.querySelector('#learningCosmos').getBoundingClientRect();
      return Math.max(Math.abs(rect.top-header.bottom),Math.abs(rect.bottom-innerHeight),Math.abs(rect.width-innerWidth));
    }),{timeout:2500}).toBeLessThan(1);
  }
  await page.locator('[data-primary-nav="home"]').click();
  await expect(page.locator('.obs-main')).toHaveCSS('padding-top','24px');
});

test('math alignments retain column breaks through sanitizing, rendering and typesetting',async({page})=>{
  await open(page,'practice','reduced');
  await page.locator('#checkBtn').click();
  await expect(page.locator('#feedback mjx-mtable')).toHaveCount(2,{timeout:12000});
  await expect(page.locator('#feedback mjx-merror')).toHaveCount(0);
  const aligned=await page.evaluate(()=>Array.from(MathJax.startup.document.math).filter(m=>m.typesetRoot?.closest('#feedback')).map(m=>m.math));
  expect(aligned.join('')).toContain('& x');
  expect(aligned.join('')).not.toContain('amp;');
  expect(aligned.join('')).toContain('y&=1');
  expect(await page.evaluate(()=>renderMathHtml(String.raw`$\begin{matrix}a&amp;b\\c&d\end{matrix}$ &amp; <script>`))).toBe(String.raw`$\begin{matrix}a&amp;b\\c&amp;d\end{matrix}$ &amp;amp; &lt;script&gt;`);
});

test('More animates its actual menu, closes on outside click or Escape and respects reduced motion',async({page})=>{
  await open(page,'practice');
  const button=page.locator('.question-more > summary');
  const popup=page.locator('.question-more-menu');
  await button.focus();
  await page.evaluate(()=>{
    window.effects=[];
    for(const type of ['transitionrun','animationstart']) document.addEventListener(type,e=>{
      if(e.target.matches('.question-more-menu, .question-more, #practiceControlPanel, #solutionSubmitBox, #practiceFilters, .auth-modal')) window.effects.push([e.target.className,e.pseudoElement,e.propertyName||e.animationName]);
    },true);
  });
  await button.press('Enter');
  await expect(popup).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>effects.some(([name,pseudo])=>name==='question-more-menu'||pseudo==='::details-content'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(button).toBeFocused();
  await button.click();
  await page.locator('.practice-header h1').click();
  await expect(popup).toBeHidden();
  await page.locator('#practiceControlToggle').click();
  await expect.poll(()=>page.evaluate(()=>effects.some(([name])=>name.includes('practice-control-panel')))).toBe(true);
  await button.click();
  await expect(page.locator('#practiceControlPanel')).toBeHidden();
  await page.locator('#solutionToggleBtn').click();
  await expect(popup).toBeHidden();
  await expect(page.locator('#solutionTitleInput')).toBeFocused();
  await page.evaluate(()=>{ document.documentElement.dataset.motion='reduced'; window.effects=[]; });
  await button.click();
  await expect(popup).toBeVisible();
  expect(await popup.evaluate(m=>m.parentElement.getAnimations({subtree:true}).length)).toBe(0);
});

test('the companion performs a turn, a sword flourish and a celebration without blocking controls', async ({page})=>{
  await open(page,'home');
  const pet=page.locator('#studyPet');
  const toggle=pet.locator('[data-courier-toggle]');
  await pet.locator('[data-yaoguang-actions]').evaluate(img=>img.decode());
  await toggle.click();
  await expect(pet).toHaveAttribute('data-pose','turn');
  await expect(pet.locator('.yaoguang-action-strip')).toBeVisible();
  await expect(pet.locator('.yaoguang-action-strip img')).toHaveCSS('animation-name','yaoguang-poses');
  await expect(toggle).toHaveAttribute('aria-expanded','true');
  await toggle.click();
  await expect(pet).toHaveAttribute('data-pose','sword');
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('shuli:focus-state',{detail:{timer:{mode:'focus-ended'}}})));
  await expect(pet).toHaveAttribute('data-pose','flowers');
  await page.evaluate(()=>{document.documentElement.dataset.motion='reduced';document.dispatchEvent(new Event('shuli:motionchange'));});
  await toggle.click();
  await expect(pet).not.toHaveAttribute('data-pose',/.+/);
  await expect(pet.locator('.yaoguang-companion-art.is-full')).toBeVisible();
});

test('the solution editor keeps a diagram between two paragraphs and submits only the raster', async({page},info)=>{
  test.setTimeout(90000);
  await open(page,'practice','reduced');
  await page.locator('.question-more > summary').click();
  await page.locator('#solutionToggleBtn').click();
  const first = '在原点附近画出函数 $y=\\sin x$ 的图形。';
  const last = '对比左右两侧可以看到函数连续。';
  const input=page.locator('#solutionContentInput');
  await input.fill(first+last);
  await input.evaluate((el,n)=>el.setSelectionRange(n,n),first.length);
  await page.locator('[data-illustrate]').click();
  const frame=page.frameLocator('[data-solution-frame]');
  const dialog=page.locator('.solution-drawing-dialog');
  const insert=dialog.getByRole('button',{name:'插入解法'});
  await expect(insert).toBeEnabled({timeout:25000});
  await insert.click();
  await expect(dialog.getByRole('status')).toHaveText('请先在画布上绘图。');
  await frame.locator('[data-workbench-panel=math]').click();
  await frame.locator('#workbenchExpression').fill('sin(x)');
  await frame.locator('#workbenchMathInsert').click();
  await expect(frame.locator('#workbenchMath')).toBeHidden();
  await insert.click();
  await expect(dialog).toHaveCount(0);
  await expect(input).toHaveValue(first);
  await expect(page.locator('.solution-blocks textarea').last()).toHaveValue(last);
  await page.locator('.solution-figure input').fill('正弦曲线');
  await page.locator('.solution-figure').getByText('编辑').click();
  await expect(dialog.getByRole('button',{name:'更新插图'})).toBeEnabled({timeout:20000});
  await expect.poll(()=>frame.locator('body').evaluate(()=>window.ShuliWorkbench.snapshot().elements.length)).toBeGreaterThan(0);
  await dialog.getByRole('button',{name:'更新插图'}).click();
  await expect(dialog).toHaveCount(0);
  await page.locator('[data-preview]').click();
  await expect(page.locator('.solution-preview img')).toBeVisible();
  await expect(page.locator('.solution-preview .solution-text + figure + .solution-text')).toHaveText(last);
  await expect(page.locator('.solution-preview figcaption')).toContainText('正弦曲线');
  await expect(page.locator('.solution-preview mjx-container')).toHaveCount(1);
  if (info.project.name === 'desktop-chromium') await page.locator('#solutionSubmitBox').screenshot({path:info.outputPath('solution-preview.png')});
  await page.locator('#submitSolutionBtn').click();
  await expect(page.locator('#solutionStatus')).toContainText('等待站长审核');
  const saved = await page.evaluate(()=>state.discussions[0]);
  expect(saved.parts).toEqual([first,last]);
  expect(Object.keys(saved.figures[0]).sort()).toEqual(['caption','image']);
  expect(saved.figures[0].image).toMatch(/^data:image\/png;base64,/);
  await page.evaluate(()=>location.hash='community');
  await page.locator('#discussionStatusFilter').selectOption('mine');
  await page.locator('.discussion-entry summary').first().click();
  await expect(page.locator('.discussion-solution figure img')).toBeVisible();
});

// The app and the actual API run against temporary synthetic data only.
test('hand drawing, removal, approval and lazy image retrieval work together', async ({page},info)=>{
  test.skip(info.project.name!=='desktop-chromium','one real HTTP integration pass');
  test.setTimeout(75000);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shuli-solution-e2e-'));
  const app = createApp({dataDir,contentDir:dataDir,sessionSecret:'local-solution-test-fixture-secret',adminEmail:'admin@example.test',adminPassword:'fixture-admin'});
  const server = http.createServer(app);
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    const post = async (route,body,token,method='POST')=>{
      const res=await fetch(base+'/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
      expect(res.ok).toBeTruthy();
      return res.json();
    };
    const admin=await post('auth/login',{email:'admin@example.test',password:'fixture-admin'});
    const person={email:'math@example.test',password:'sample-password'};
    await post('admin/accounts/batch',{accounts:[person]},admin.token);
    const session=await post('auth/login',person);
    await page.addInitScript(session=>{
      localStorage.setItem('mathStudySession', JSON.stringify({...session.user, token:session.token}));
      localStorage.setItem('shuliTheme','dark');
    },session);
    await page.route('**/shuli-runtime-config.js*',r=>r.fulfill({contentType:'text/javascript',body:'window.SHULI_SITE_CONFIG={useApi:true,apiBase:""};'}));
    await page.route('**/api/**',async route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/api/questions')return route.fulfill({json:{questions:[sample]}});
      await route.fulfill({response:await route.fetch({url:base+url.pathname+url.search})});
    });
    await page.goto('/index.html#practice');
    await page.locator('.question-more > summary').click();
    await page.locator('#solutionToggleBtn').click();
    await page.locator('#solutionContentInput').fill('在区间内任选两点，分别计算对应的函数值，作出这两点之间的割线。');
    const draw = async () => {
      await page.locator('[data-illustrate]').click();
      const frame=page.frameLocator('[data-solution-frame]');
      const dialog=page.locator('.solution-drawing-dialog');
      const canvas=frame.locator('canvas.excalidraw__canvas:not(.static)');
      await expect(canvas).toBeVisible({timeout:20000});
      await canvas.click({position:{x:200,y:180}});
      await frame.getByTestId('toolbar-freedraw').locator('..').click({ timeout: 5000 });
      const rect=await canvas.boundingBox();
      await page.mouse.move(rect.x+490,rect.y+402);
      await page.mouse.down();
      await page.mouse.move(rect.x+760,rect.y+302,{steps:18});
      await page.mouse.up();
      await expect.poll(()=>frame.locator('body').evaluate(()=>window.ShuliWorkbench.snapshot().elements.some(e=>e.type==='freedraw'))).toBe(true);
      await dialog.getByRole('button',{name:'插入解法'}).click();
      await expect(dialog).toHaveCount(0);
    };
    await draw();
    await page.locator('.solution-blocks textarea').last().fill('观察割线与曲线的交点。');
    await draw();
    await expect(page.locator('.solution-figure.is-draft')).toHaveCount(2);
    await page.locator('.solution-figure.is-draft').first().getByText('移除').click();
    await expect(page.locator('#solutionContentInput')).toHaveValue(/观察割线/);
    const submitted=page.waitForResponse(res=>res.request().method()==='POST' && res.url().endsWith('/api/discussions'));
    await page.locator('#submitSolutionBtn').click();
    const result=await submitted;
    expect(result.status()).toBe(200);
    const {discussion}=await result.json();
    expect(discussion.status).toBe('pending');
    expect(discussion.figures).toEqual([{caption:''}]);
    await expect(page.locator('#solutionStatus')).toContainText('等待站长审核');
    await post('discussions/'+discussion.id,{status:'approved'},admin.token,'PATCH');
    await page.goto('/index.html#community');
    await page.reload();
    const card=page.locator('[data-feed-row="'+discussion.id+'"]');
    await expect(card.locator('.discussion-solution img')).not.toHaveAttribute('src',/.+/);
    await card.locator('summary').first().click();
    await expect.poll(()=>card.locator('.discussion-solution img').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await app.close?.();
    if(path.dirname(dataDir)===path.resolve(os.tmpdir()) && path.basename(dataDir).startsWith('shuli-solution-e2e-')) fs.rmSync(dataDir,{recursive:true,force:true});
  }
});
