import { expect, test } from "@playwright/test";

async function openMap(page, width, height, theme, reducedMotion = "reduce") {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion });
  await page.route("**/shuli-runtime-config.js*", route => route.fulfill({
    contentType: "application/javascript", body: "window.SHULI_SITE_CONFIG={useApi:false};",
  }));
  await page.addInitScript(theme => {
    localStorage.setItem("mathStudySession", JSON.stringify({ email: "orbit@example.test", role: "user" }));
    localStorage.setItem("shuliTheme", theme);
  }, theme);
  await page.goto("/index.html?qa-cosmos=1#map");
  await expect(page.locator("#learningCosmos")).toHaveClass(/is-ready/, { timeout: 12000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator("#learningCosmos")).toHaveAttribute("data-appearance", "dark");
  const planets = page.locator(".orbit-caption[data-kind=galaxy]:visible");
  await expect(planets).toHaveCount(8);
  const clear = await planets.evaluateAll(buttons => buttons.every(button => {
    const rect = button.getBoundingClientRect();
    return rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
      button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }));
  expect(clear).toBe(true);
}

test("day mode keeps the night sky, controls and open course when toggling the site theme", async ({ page }) => {
  await openMap(page, 1280, 800, "light");
  const sky = page.locator("#learningCosmos");
  const archive = page.locator("#learningUniverseArchiveTitle");
  await page.locator('[data-orbit-id="automatic-control"]').click();
  await expect(archive).toHaveText("自动控制原理");
  const colors = () => sky.evaluate(root => {
    const style = selector => getComputedStyle(root.querySelector(selector));
    return {
      sky: getComputedStyle(root).backgroundImage,
      mode: getComputedStyle(root).colorScheme,
      label: style(".orbit-caption[data-kind=chapter]").color,
      search: style(".cosmos-search-input").color,
      archive: style("#learningUniverseArchive").backgroundColor,
      practice: style(".archive-practice button").backgroundColor,
      resources: style(".learning-universe-archive-quick-actions .ghost").backgroundColor,
    };
  });
  const original = await colors();
  expect(original.mode).toBe("dark");
  expect(original.sky).toContain("rgb(2, 8, 21)");
  for (const theme of ["dark", "light"]) {
    await page.locator(".theme-toggle[data-theme-toggle]").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(sky).toHaveAttribute("data-appearance", "dark");
    await expect(archive).toBeVisible();
    await expect.poll(colors).toEqual(original);
  }
});

test("course catalogue, chapter focus and search share the same galaxy", async ({ page }) => {
  await openMap(page, 1280, 800, "dark");
  const toggle = page.locator(".orbit-picker");
  const back = page.locator("#learningCosmosBack");
  await toggle.click();
  await expect(page.locator("#learningCosmosGalaxyList button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.locator("#learningCosmosGalaxyList button").filter({ hasText: "自动控制原理" }).click();
  await expect(page.locator("#learningUniverseArchiveTitle")).toHaveText("自动控制原理");
  await expect(page.locator(".orbit-caption[data-kind=chapter]:visible")).toHaveCount(6);
  await page.locator("#learningUniverseArchiveClose").click();
  await page.locator(".orbit-caption").filter({ hasText: "根轨迹法" }).click();
  await expect(page.locator("#learningUniverseArchiveMeta")).toContainText("根轨迹法");
  await back.click();
  await expect(page.locator(".orbit-caption:visible")).toHaveCount(8);
  const search = page.getByRole("combobox", { name: "搜索课程、章节、资料或题目" });
  await search.fill("李雅普诺夫");
  await page.locator(".cosmos-search-kind").filter({ hasText: "章节" }).click();
  await page.getByRole("option").filter({ hasText: "李雅普诺夫稳定性" }).first().click();
  await expect(page.locator("#learningUniverseArchiveMeta")).toContainText("李雅普诺夫稳定性");
  await expect(page.locator(".orbit-caption[data-kind=chapter]:visible")).toHaveCount(3);
});

test.describe("phone starfield", () => {
  test.use({ hasTouch: true });
  test("a tap opens a course, a chapter and the overview with reduced motion", async ({ page }) => {
    await openMap(page, 320, 568, "light");
    await expect(page.locator("#learningCosmos")).toHaveClass(/is-mobile-starfield/);
    const canvasReady = await page.locator("#learningCosmos canvas").first().evaluate(c => c.width >= 320 && c.height > 300);
    expect(canvasReady).toBe(true);
    await page.locator(".orbit-caption").filter({ hasText: "现代控制工程" }).tap();
    await expect(page.locator("#learningUniverseArchiveTitle")).toHaveText("现代控制工程");
    await page.locator("#learningUniverseArchiveClose").tap();
    await page.locator(".orbit-caption").filter({ hasText: "最优控制" }).tap();
    await expect(page.locator("#learningUniverseArchiveMeta")).toContainText("最优控制");
    await page.locator("#learningCosmosBack").tap();
    await expect(page.locator("#learningUniverseArchive")).toBeHidden();
    await expect(page.locator(".orbit-caption:visible")).toHaveCount(8);
  });
});

test("animated focus and return leave the atlas usable", async ({ page }) => {
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  page.on("console", msg => {
    if (msg.type() === "error" && /shader|gl_invalid/i.test(msg.text())) errors.push(msg.text());
  });
  await openMap(page, 1366, 768, "dark", "no-preference");
  const state = () => page.evaluate(() => window.__learningCosmosQA?.state);
  await expect.poll(state).toBe("overview");
  await page.locator('[data-orbit-id="modern-control"]').click();
  await expect.poll(state, { timeout: 12000 }).toBe("chapters");
  await expect(page.locator("#learningUniverseArchiveTitle")).toHaveText("现代控制工程");
  await expect(page.locator(".orbit-caption[data-kind=chapter]:visible")).toHaveCount(3);
  await page.locator("#learningCosmosBack").click();
  await expect.poll(state, { timeout: 12000 }).toBe("overview");
  await expect(page.locator(".orbit-caption:visible")).toHaveCount(8);
  expect(errors).toEqual([]);
});
