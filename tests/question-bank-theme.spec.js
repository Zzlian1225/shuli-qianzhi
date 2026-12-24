import { expect, test } from "@playwright/test";

async function readHeader(page) {
  return page.locator(".practice-header").evaluate((header) => {
    const titleStyle = getComputedStyle(header.querySelector("h1"));
    return {
      titleColor: titleStyle.color,
      titleSize: Number.parseFloat(titleStyle.fontSize),
      height: header.getBoundingClientRect().height,
    };
  });
}

test("question-bank tools keep a compact readable header in either theme", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("shuliTheme", "light"));
  await page.goto("/index.html#practice");
  const light = await readHeader(page);
  await page.locator("[data-theme-toggle]").first().click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const dark = await readHeader(page);

  expect(light.titleColor).not.toBe(dark.titleColor);
  expect(Math.abs(light.height - dark.height)).toBeLessThan(1);
  expect(light.height).toBeLessThanOrEqual(100);
  expect(dark.height).toBeLessThanOrEqual(100);
  expect(dark.titleSize).toBeLessThanOrEqual(22);
});

test("light home scene reveals the qingshan day artwork instead of painting an opaque sky", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("shuliTheme", "light"));
  await page.goto("/index.html#home");
  await expect(page.locator("[data-home-space-scene]")).toHaveAttribute("data-appearance", "light");
  const dayLayer = await page.locator(".obs-shell").evaluate((shell) => ({
    image: getComputedStyle(shell, "::before").backgroundImage,
    canvasOpacity: Number.parseFloat(getComputedStyle(document.querySelector("[data-home-space-scene]")).opacity),
  }));
  const imageUrl = dayLayer.image.match(/url\(["']?([^"')]+)["']?\)/)?.[1];
  expect(new URL(imageUrl).pathname.split("/").at(-1)).toMatch(/^ambient-day-qingshan-v1(?:-[A-Za-z0-9_-]+)?\.webp$/);
  expect(dayLayer.canvasOpacity).toBeLessThanOrEqual(0.72);
});
