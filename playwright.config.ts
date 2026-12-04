import { defineConfig, devices } from "@playwright/test";

/**
 * Runs the history/Back-button suite in Chromium, WebKit and Firefox,
 * always with a phone-sized viewport.
 *
 *   npx playwright install chromium webkit firefox
 *   npx playwright test
 */
const PORT = 4173;

export default defineConfig({
  testDir: "./tests",
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  retries: 0, // a flaky Back button is a bug, don't hide it behind retries
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
  projects: [
    // Android Chrome
    { name: "chromium-mobile", use: { ...devices["Pixel 7"] } },
    // iOS Safari engine
    { name: "webkit-mobile", use: { ...devices["iPhone 14"] } },
    // Firefox has no `isMobile` emulation; use a phone viewport + touch instead
    {
      name: "firefox-mobile",
      use: { browserName: "firefox", viewport: { width: 390, height: 844 }, hasTouch: true },
    },
  ],
});
