import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./tests/global-setup.mjs",
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL: "http://127.0.0.1:4173",
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } },
    },
    {
      name: "tablet-chromium",
      use: { browserName: "chromium", viewport: { width: 1024, height: 1366 }, hasTouch: true, isMobile: false },
    },
    {
      name: "compact-tablet-chromium",
      use: { browserName: "chromium", viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: false },
    },
    {
      name: "high-dpi-chromium",
      use: { browserName: "chromium", viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 },
    },
  ],
});
