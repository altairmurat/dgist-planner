// @ts-check
const { defineConfig, devices } = require("@playwright/test");

const PORT = +(process.env.E2E_PORT || 8001);
// E2E_URL lets you point the suite at an already running copy (e.g. http://localhost:8000/web/).
const URL = process.env.E2E_URL || `http://127.0.0.1:${PORT}/web/`;

module.exports = defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  // each page parses a 744 KB catalog and runs the planner engine; with 4+ browsers at once page loads stalled
  // for minutes on a Windows laptop, 2 is reliable. Override with E2E_WORKERS.
  workers: process.env.E2E_WORKERS ? +process.env.E2E_WORKERS : 2,
  // the first page load of a fresh worker sometimes stalls on Windows (CPU-bound catalog parse); one retry absorbs it.
  // A retried test is reported as "flaky" in the summary, so real failures still show up.
  retries: process.env.E2E_RETRIES ? +process.env.E2E_RETRIES : 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: URL,
    headless: true,
    viewport: { width: 1280, height: 860 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 } } }],
  webServer: process.env.E2E_URL ? undefined : {
    command: `node serve.js ${PORT}`,
    url: `http://127.0.0.1:${PORT}/web/`,
    reuseExistingServer: true,
    timeout: 15_000,
  },
});
