/**
 * Responsibility: Chooses the install the browser suite is served as: the
 *   backend .env.local names, beside the demo, or the fixture without one.
 * Layer: Script. Read by playwright.config.ts; nothing here ships.
 * Dependencies: node:util, scripts/devInstallConfig.ts.
 *
 * The specs open the demo from the sign-in or welcome screen, which only an
 * install that offers the demo shows.
 */
import { parseEnv } from "node:util";
import { devInstallConfig } from "./devInstallConfig";

/** Why the suite refuses a .env.local that opens only the demo. */
export const DEMO_ONLY_REFUSAL =
  "The browser suite needs the demo offered: unset VITE_DEMO_MODE in " +
  ".env.local (npm run dev:demo sets it for development).";

/**
 * The serve-dist flag that gives the browser suite its install.
 *
 * @param envText - The text of .env.local, or null when there is none.
 * @returns `--install-from-env .env.local` for a file, so the suite takes
 *   its backend; else `--install tests/fixtures/install-e2e.json`.
 * @throws {Error} {@link DEMO_ONLY_REFUSAL} for a file that opens only the
 *   demo, and {@link devInstallConfig}'s error for settings that are not
 *   valid.
 */
export function browserSuiteInstallFlag(envText: string | null): string {
  if (envText === null) return "--install tests/fixtures/install-e2e.json";
  if (devInstallConfig(parseEnv(envText)).demo === "only")
    throw new Error(DEMO_ONLY_REFUSAL);
  return "--install-from-env .env.local";
}
