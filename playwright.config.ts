/**
 * Responsibility: Runs the browser tests in tests/e2e against a production
 *   build served on a local port, as an install that offers the demo, beside
 *   the backend .env.local names, if any.
 * Layer: Config. Test runner only; the app and its build never load it.
 * Dependencies: @playwright/test, node:fs, scripts/browserSuiteInstall.ts,
 *   scripts/serve-dist.mjs, tests/csp-report.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { browserSuiteInstallFlag } from "./scripts/browserSuiteInstall";

const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ENV_FILE = new URL(".env.local", import.meta.url);
// The backend that npm run dev:local writes lets tests/e2e/live.spec.ts reach
// it; a demo-only or invalid file stops the run before the build.
const INSTALL = browserSuiteInstallFlag(
  existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : null,
);
// Sentry sends sessions only for a build with a release, so only such a build
// lets tests/e2e/error-reporting.spec.ts show that none leaves the device.
const RELEASE_ID = "browser-tests";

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
    env: { RELEASE_ID },
    timeout: 240000,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
  },
  globalTeardown: "./tests/csp-report.ts",
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
