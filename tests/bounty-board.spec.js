import { test, expect } from "@playwright/test";

const questions = [
  ["两点间距减半，割线斜率也会减半吗？","高等数学","思路提示","求几何解释",3],
  ["如何构造一个处处连续但不单调的函数？","数学分析","证明推导","",1],
  ["换元后积分上下限为什么反了？","高等数学","纠错答疑","核对第二步",0],
  ["二次型的正交变换能否分步写出？","高等代数","完整解答","",5],
  ["想找一份讲一致收敛的习题讲义","数学分析","资料求助","",0],
  ["几乎处处收敛可以交换积分次序吗？","实变函数","证明推导","希望给出反例",2],
  ["如何用几何直观理解投影矩阵？","线性代数","思路提示","",1],
  ["这个特征函数可以确定分布吗？","概率论与数理统计","证明推导","",0],
  ["插值误差的阶数是怎样得到的？","数值分析","完整解答","",2],
];
async function openBoard(page,{width=1340,solo=false,dark=false,large=false}={}) {
  await page.setViewportSize({width,height:width<700?820:900});
  await page.route("**/shuli-runtime-config.js*", r=>r.fulfill({contentType:"text/javascript",body:"window.SHULI_SITE_CONFIG={useApi:false}"}));
  await page.addInitScript(({questions,dark,large})=>{
    localStorage.setItem("mathStudySession",JSON.stringify({email:"student@example.test",role:"user"}));
    localStorage.setItem("shuliTheme",dark?"dark":"light");
    localStorage.setItem("shuliMotion","full");
    if (localStorage.getItem("mathStudyBounties")) return;
    const canvas=document.createElement("canvas");
    canvas.width=900; canvas.height=1400;
    const ctx=canvas.getContext("2d");ctx.fillStyle="#157061";ctx.fillRect(0,0,900,1400);
    const rows=questions.map(([title,course,category,reward,n],i)=>({
      id:"q"+i, title,course,category,reward,
      content:i===0?"固定曲线上的一点，考察差商怎样变化。":"请帮忙给出解题过程中的关键步骤。",
      imageData:i===0 || i===2?canvas.toDataURL():"",
      status:i===3||i===6?"answered":"open",
      authorEmail:i===0?"student@example.test":"peer@example.test",
      createdAt:new Date(1721000000000-i*1000).toISOString(),
      answers:Array.from({length:n},(_,j)=>({id:"a"+j,content:"先从定义出发，再观察边界情况。"}))
    }));
    rows.push({...rows[4],id:"hidden",course:"不可见课程",status:"hidden"});
    if(large) for(let i=0;i<21;i++)rows.push({...rows[7],id:"extra"+i,title:"X".repeat(80),course:"考研",category:undefined,content:"请求纠错，请检查第三步。"});
    localStorage.setItem("mathStudyBounties",JSON.stringify(rows));
  },{questions,dark,large});
  await page.goto(solo?"/bounty.html":"/index.html#bounty");
  await expect(page.locator("#bountyApp")).toBeVisible();
}
test("desktop sections intersect with text, status and subjects without losing drafts",async({page},info)=>{
  await openBoard(page,{width:1580});
  const rows=page.locator("#bountyList details");
  await expect(rows).toHaveCount(9);
  await expect(page.locator("#bountySubjects")).not.toContainText("不可见课程");
  await expect(page.locator("#bountyList img")).toHaveCount(0);
  await expect(page.locator("#bountyList .bounty-attachment")).toHaveCount(2);
  expect((await rows.first().boundingBox()).height).toBeLessThan(85);
  await page.locator("#bountyApp").screenshot({path:info.outputPath("board.png"),animations:"disabled"});
  await rows.first().locator("summary").click();
  await expect(page.locator(".bounty-card-image")).toBeVisible();
  expect((await page.locator(".bounty-card-image").boundingBox()).height).toBeLessThan(200);
  await page.locator(".bounty-photo").click();
  await expect(page.locator("#bountyZoom")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".bounty-answer-form textarea").fill("先写出差商表达式。");
  await page.locator('[data-category="证明推导"]').click();
  await expect(rows).toHaveCount(3);
  await page.locator('[data-course="数学分析"]').click();
  await expect(rows).toHaveCount(1);
  await page.locator("#bountyFilter").selectOption("unanswered");
  await expect(page.locator("#bountyList")).toContainText("没有匹配");
  await page.locator("#bountyReset").click();
  await page.locator("#bountySearch").fill("高等数学　差商");
  await expect(rows).toHaveCount(1);
  await expect(page.locator(".bounty-answer-form textarea")).toHaveValue("先写出差商表达式。");
  await page.locator("#bountySearch").fill("");
  await page.locator("#bountySort").selectOption("answers");
  await expect(rows.first()).toContainText("二次型");
  await page.locator("#bountyNavToggle").click();
  await expect(page.locator("#bountyNav")).toBeHidden();
  await page.reload();
  await expect(page.locator("#bountyNavToggle")).toHaveAttribute("aria-expanded","false");
  await page.locator("#bountyNavToggle").click();
  await expect(page.locator("#bountyNav")).toBeVisible();
});
test("standalone board supports legacy posts, pagination and category-aware creation",async({page},info)=>{
  await openBoard(page,{large:true,dark:true,solo:true});
  await expect(page.locator(".bounty-card")).toHaveCount(15);
  await page.locator("#bountyNext").click();
  await expect(page.locator("#bountyPage")).toHaveText("2 / 2");
  await page.locator('[data-course="考研"]').click();
  await expect(page.locator("#bountyPage")).toHaveText("1 / 2");
  await expect(page.locator('[data-category="纠错答疑"] small')).toHaveText("21");
  await page.locator('[data-category="思路提示"]').click();
  await page.locator("#bountyComposer > summary").click();
  await expect(page.locator("#bountyCourseInput")).toHaveValue("考研");
  await expect(page.locator("#bountyCategoryInput")).toHaveValue("思路提示");
  await page.locator("#bountyTitleInput").fill("如何拆分带参数的积分区间？");
  await page.locator("#bountyContentInput").fill("尝试代换时卡住，希望得到一个提示。");
  await page.locator("#bountyForm button[type=submit]").click();
  await expect(page.locator("#bountyForm")).toBeHidden();
  await page.locator("#bountyFilter").selectOption("mine");
  await page.locator('[data-category="思路提示"]').click();
  await expect(page.locator(".bounty-card").first()).toContainText("如何拆分");
  await page.locator("#bountyReset").click();
  await page.locator("#bountyApp").screenshot({path:info.outputPath("dark.png"),animations:"disabled"});
});
test("narrow screens keep search and drawer available at any scroll position",async({page},info)=>{
  await openBoard(page,{width:390,large:true});
  for (const width of [390,320,700,820]) {
    await page.setViewportSize({width,height:740});
    await expect(page.locator("#bountyNav")).toBeHidden();
    await page.evaluate(()=>window.scrollTo({top:400,behavior:"instant"}));
    await expect(page.locator("#bountyNavToggle")).toBeInViewport();
    await page.locator("#bountyNavToggle").click();
    await expect(page.locator("#bountyDrawer")).toBeVisible();
    await page.locator('[data-category="证明推导"]').click();
    await page.locator('[data-course="数学分析"]').click();
    await expect(page.locator("#bountyApply")).toContainText("1 条");
    await page.locator("#bountyApply").click();
    await expect(page.locator("#bountyDrawer")).toBeHidden();
    await expect(page.locator(".bounty-card")).toHaveCount(1);
    await page.locator("#bountyReset").click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
    await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
    if(width===390 || width===320)await page.screenshot({path:info.outputPath(width+".png"),animations:"disabled"});
    await page.locator("#bountyNavToggle").click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#bountyDrawer")).toBeHidden();
    await expect(page.locator("#bountyNavToggle")).toBeFocused();
  }
});


test("board only requests the image and answers on expansion, with retry", async ({page}) => {
  let requests = 0;
  const item = {
    id:"sample", title:"如何理解定积分的几何意义？", course:"高等数学",
    content:"可以用图形解释一下吗？$$\\int_0^1 x dx$$", category:"思路提示",
    status:"open", hasImage:true, answerCount:1, isMine:true,
  };
  await page.route("**/shuli-runtime-config.js*", r => r.fulfill({
    contentType:"text/javascript", body:"window.SHULI_SITE_CONFIG={useApi:true}",
  }));
  await page.addInitScript(() => localStorage.setItem("mathStudySession",
    JSON.stringify({email:"demo@example.test",role:"user",token:"demo"})));
  await page.route("**/api/bounties**", r => {
    const url = new URL(r.request().url());
    if (url.search !== "?view=board") return r.abort();
    if (url.pathname === "/api/bounties") return r.fulfill({json:{bounties:[item]}});
    if (url.pathname !== "/api/bounties/sample") return r.abort();
    if (++requests === 1) return r.fulfill({status:503, json:{error:"unavailable"}});
    return r.fulfill({json:{bounty:{...item,
      imageData:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9uQAAAAASUVORK5CYII=",
      answers:[{id:"answer",content:"先从矩形面积的和入手。",nickname:"同学"}],
    }}});
  });
  await page.goto("/bounty.html");
  const row = page.locator("#bountyList summary");
  await expect(row).toContainText("如何理解定积分");
  await page.locator("#bountySearch").fill("高等数学 图形");
  await expect(row).toBeVisible();
  expect(requests).toBe(0);
  await row.click();
  await page.locator("[data-detail-retry]").click();
  await expect(page.locator(".bounty-card-image")).toBeVisible();
  await expect(page.locator(".bounty-answer-list")).toContainText("矩形面积");
  await expect(page.locator("[data-bounty-accept]")).toBeVisible();
  await row.click();
  await row.click();
  await expect(page.locator(".bounty-answer-list")).toBeVisible();
  expect(requests).toBe(2);
});
