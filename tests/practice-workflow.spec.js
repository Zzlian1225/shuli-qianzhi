import { expect, test } from "@playwright/test";

async function seed(page, { count = 3, bookmarks = [] } = {}) {
  await page.route("**/shuli-runtime-config.js*", route => route.fulfill({ contentType: "application/javascript", body: "window.SHULI_SITE_CONFIG={useApi:false};" }));
  await page.route(/\/(questions|real-analysis-questions|data-analysis-questions|postgraduate-math-questions|control-questions|question-bank-verified)\.json(?:\?.*)?$/, route => route.fulfill({ json: { questions: new URL(route.request().url()).pathname === "/questions.json" ? Array.from({ length: count }, (_, i) => ({ id: `workflow-${i + 1}`, course: i % 2 ? "高等代数" : "数学分析", chapter: "第一章", difficulty: "基础", type: "single-choice", stem: `第${i + 1}题：数列极限测试`, choices: ["1", "2"], answer: 0, explanation: "观察收敛条件。", tags: [] })) : [] } }));
  await page.addInitScript(({ bookmarks }) => {
    localStorage.setItem("mathStudySession", JSON.stringify({ email: "practice-fixture@example.test", role: "user" }));
    localStorage.setItem("mathStudyProgress", JSON.stringify({ answered: {}, bookmarks }));
    localStorage.setItem("shuliMotion", "reduced");
    localStorage.setItem("shuliTheme", "dark");
  }, { bookmarks });
}

test("entering the question bank shows a usable question before opening filters", async ({ page }) => {
  await seed(page); await page.goto("/index.html#practice");
  await expect(page.locator(".question-stem")).toContainText("第1题");
  await expect(page.locator("#practiceFilters")).toBeHidden();
  await expect(page.locator("#checkBtn")).toBeVisible();
  expect(await page.locator(".question-stem").evaluate(node => node.getBoundingClientRect().top)).toBeLessThan(380);
  await page.locator("[data-choice='0']").click(); await page.locator("#checkBtn").click();
  await expect(page.locator("#feedback")).toContainText("回答正确");
  await page.locator("#nextBtn").click(); await expect(page.locator(".question-stem")).toContainText("第2题");
});

test("course and question are restored after reload without requiring course selection", async ({ page }) => {
  await seed(page); await page.goto("/index.html#practice");
  await page.locator("#practiceFiltersToggle").click();
  await page.locator("#courseFilter").selectOption("数学分析");
  await page.locator("#nextBtn").click(); await expect(page.locator(".question-stem")).toContainText("第3题");
  await page.reload();
  await expect(page.locator("#courseFilter")).toHaveValue("数学分析");
  await expect(page.locator(".question-stem")).toContainText("第3题");
});

test("an empty bookmarks mode stays empty and the index toggle preserves the active question", async ({ page }) => {
  await seed(page); await page.goto("/index.html#practice");
  const stem = await page.locator(".question-stem").textContent();
  await page.locator("#practiceIndexToggle").click();
  await expect(page.locator(".question-stem")).toHaveText(stem);
  await page.locator("#practiceControlToggle").click();
  await page.locator("[data-practice-mode=bookmarks]").click();
  await expect(page.locator(".question-stem")).toHaveCount(0);
  await expect(page.locator("#questionPanel")).toContainText("暂时没有题目");
});

test("a large index is paged while assemble selects the complete matching set", async ({ page }) => {
  await seed(page, { count: 81 }); await page.goto("/index.html#practice");
  if (await page.locator("#practiceIndexToggle").getAttribute("aria-expanded") === "false") await page.locator("#practiceIndexToggle").click();
  await expect(page.locator("#questionList .question-item")).toHaveCount(40);
  await page.locator(".question-index-pages [data-index-step='1']").click();
  await expect(page.locator(".question-stem")).toContainText("第1题");
  await expect(page.locator(".question-index-pages span")).toHaveText("2 / 3");
  await page.locator("#practiceControlToggle").click(); await page.locator("[data-practice-mode=assemble]").click();
  await page.locator("#practiceFiltersToggle").click(); await page.locator("#selectAllVisible").click();
  await expect(page.locator("#selectionStatus")).toContainText("81");
});

test("phone prioritizes the question and exposes filters and the index on demand", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page); await page.goto("/index.html#practice");
  await expect(page.locator(".question-stem")).toBeInViewport();
  await expect(page.locator("#practiceQuestionIndex")).toBeHidden();
  await page.locator("#practiceIndexToggle").click(); await expect(page.locator("#practiceQuestionIndex")).toBeVisible();
  await page.locator("#practiceFiltersToggle").click(); await expect(page.locator("#searchInput")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
