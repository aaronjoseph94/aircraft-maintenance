/**
 * Responsibility: Chooses the install the browser suite is served as: the
 *   local backend .env.local names, beside the demo, or else the fixture.
 * Layer: Script. Test tooling; reads no file, and nothing here ships.
 * Dependencies: node:util, scripts/devInstallConfig.ts.
 *
 * The specs open the demo from the sign-in or welcome screen, which only an
 * install that offers the demo shows. Only tests/e2e/live.spec.ts uses a
 * backend, and only a local one, so a cloud backend (what npx convex dev
 * writes by default) is left out: the tests never reach a real deployment.
 */
import { parseEnv } from "node:util";
import { devInstallConfig } from "./devInstallConfig";

// The schema allows plain http only on these, URL's spelling of loopback.
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const FIXTURE_FLAG = "--install tests/fixtures/install-e2e.json";

/** Why the suite refuses a .env.local that opens only the demo. */
export const DEMO_ONLY_REFUSAL =
  "The browser suite needs the demo offered: unset VITE_DEMO_MODE in " +
  ".env.local (npm run dev:demo sets it for development).";

/** What the suite prints when it leaves out .env.local's cloud backend. */
export const CLOUD_BACKEND_NOTICE =
  "The browser suite ignores the cloud backend in .env.local and runs as " +
  "CI does; live.spec.ts needs a local backend (npm run dev:local).";

/**
 * The serve-dist flag that gives the browser suite its install.
 *
 * @param envText - The text of .env.local, or null when there is none.
 * @returns `--install-from-env .env.local` for a file that names no backend
 *   or a loopback one; else `--install tests/fixtures/install-e2e.json`,
 *   after printing {@link CLOUD_BACKEND_NOTICE} for any other backend
 *   (once a run: not in a test worker).
 * @throws {Error} {@link DEMO_ONLY_REFUSAL} for a file that opens only the
 *   demo, and {@link devInstallConfig}'s error for settings that are not
 *   valid.
 */
export function browserSuiteInstallFlag(envText: string | null): string {
  if (envText === null) return FIXTURE_FLAG;
  const { demo, convexUrl } = devInstallConfig(parseEnv(envText));
  if (demo === "only") throw new Error(DEMO_ONLY_REFUSAL);
  if (convexUrl === undefined || isLoopback(convexUrl))
    return "--install-from-env .env.local";
  // Each Playwright worker loads the config again, and sets this.
  if (process.env.TEST_WORKER_INDEX === undefined)
    console.log(CLOUD_BACKEND_NOTICE);
  return FIXTURE_FLAG;
}

function isLoopback(url: string): boolean {
  return LOOPBACK_HOSTS.has(new URL(url).hostname);
}
