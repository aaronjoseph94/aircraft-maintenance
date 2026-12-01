/**
 * Responsibility: Runs the browser tests in tests/e2e against the production
 *   build in dist/, overlaid as the e2e install and served on a local port,
 *   offering the demo beside the backend .env.local names, if any.
 * Layer: Config. Test runner only; the app and its build never load it.
 * Dependencies: @playwright/test, node:fs, scripts/browserSuiteInstall.ts,
 *   scripts/install-overlay.mjs, scripts/serve-dist.mjs,
 *   tests/fixtures/install-e2e-settings.json, tests/csp-report.ts.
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
// The build as a deploy publishes it: the CSP pinned to the install's hosts,
// its own security.txt, and the install epoch in sw.js. The settings name no
// backend, so the pinned policy allows none; --report-csp adds the loopback
// one that npm run dev:local serves.
const INSTALL_DIR = ".install/e2e";
const OVERLAY =
  "node scripts/install-overlay.mjs --kind vendor " +
  "--vendor-contact mailto:security@vendor.example.test " +
  `--settings-file tests/fixtures/install-e2e-settings.json --out ${INSTALL_DIR}`;

/** One Chromium worker against the production build, served with the demo. */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45000,
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: BASE_URL, trace: "retain-on-failure" },
  webServer: {
    // Serves the build already in dist/, so CI tests the build it keeps.
    // Build first: npm run test:e2e does, with a release, which
    // tests/e2e/error-reporting.spec.ts needs (Sentry sends sessions only for
    // a build with one). The teardown fails the run on any
    // Content-Security-Policy violation.
    command: `${OVERLAY} && node scripts/serve-dist.mjs --dir ${INSTALL_DIR}/site --report-csp ${INSTALL} --port ${PORT}`,
    timeout: 240000,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
  },
  globalTeardown: "./tests/csp-report.ts",
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
