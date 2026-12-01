/**
 * Responsibility: Runs the browser tests in tests/e2e against a production
 *   build served on a local port, as an install that offers the demo.
 * Layer: Config. Test runner only; the app and its build never load it.
 * Dependencies: @playwright/test, node:fs, scripts/serve-dist.mjs,
 *   tests/csp-report.ts, tests/fixtures/install-e2e.json.
 */
import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;
// The demo the specs sign in to is offered either way. A .env.local, which
// npm run dev:local writes, adds its backend, so tests/e2e/live.spec.ts can
// reach it; without one, as in CI, the install has no backend.
const INSTALL = existsSync(new URL(".env.local", import.meta.url))
  ? "--install-from-env .env.local"
  : "--install tests/fixtures/install-e2e.json";

/** One Chromium worker against the production build, served with the demo. */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45000,
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: BASE_URL, trace: "retain-on-failure" },
  webServer: {
    // Served with the Cloudflare headers in public/_headers. The teardown
    // fails the run on any Content-Security-Policy violation.
    command: `npm run build && node scripts/serve-dist.mjs --report-csp ${INSTALL} --port ${PORT}`,
    timeout: 240000,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
  },
  globalTeardown: "./tests/csp-report.ts",
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
