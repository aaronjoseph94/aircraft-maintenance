/**
 * Responsibility: Chooses the install the browser suite is served as: the
 *   local backend .env.local names, beside the demo, or the fixture without
 *   one.
 * Layer: Script. Read by playwright.config.ts; nothing here ships.
 * Dependencies: node:util, scripts/devInstallConfig.ts.
 *
 * The specs open the demo from the sign-in or welcome screen, which only an
 * install that offers the demo shows. The suite runs under the e2e install's
 * pinned policy, which names no backend; serve-dist's --report-csp adds only
 * the local one, so the app could reach no other.
 */
import { parseEnv } from "node:util";
import { devInstallConfig } from "./devInstallConfig";

// What npm run dev:local serves, and serve-dist's --report-csp allows.
const LOCAL_BACKEND_URL = "http://127.0.0.1:3210";

/** Why the suite refuses a .env.local that opens only the demo. */
export const DEMO_ONLY_REFUSAL =
  "The browser suite needs the demo offered: unset VITE_DEMO_MODE in " +
  ".env.local (npm run dev:demo sets it for development).";

/** Why the suite refuses a .env.local that names any other backend. */
export const LOCAL_BACKEND_ONLY_REFUSAL =
  `The browser suite reaches only the local backend at ${LOCAL_BACKEND_URL} ` +
  "(npm run dev:local): its install's policy allows no other. Point " +
  "VITE_CONVEX_URL in .env.local there, or move the file aside.";

/**
 * The serve-dist flag that gives the browser suite its install.
 *
 * @param envText - The text of .env.local, or null when there is none.
 * @returns `--install-from-env .env.local` for a file, so the suite takes
 *   its backend; else `--install tests/fixtures/install-e2e.json`.
 * @throws {Error} {@link DEMO_ONLY_REFUSAL} for a file that opens only the
 *   demo; {@link LOCAL_BACKEND_ONLY_REFUSAL} for a file that names a
 *   backend other than the local one; and {@link devInstallConfig}'s error
 *   for settings that are not valid.
 */
export function browserSuiteInstallFlag(envText: string | null): string {
  if (envText === null) return "--install tests/fixtures/install-e2e.json";
  const { demo, convexUrl } = devInstallConfig(parseEnv(envText));
  if (demo === "only") throw new Error(DEMO_ONLY_REFUSAL);
  if (convexUrl !== undefined && convexUrl !== LOCAL_BACKEND_URL)
    throw new Error(LOCAL_BACKEND_ONLY_REFUSAL);
  return "--install-from-env .env.local";
}
