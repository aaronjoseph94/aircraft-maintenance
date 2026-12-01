/**
 * Responsibility: Pins the install the browser suite is served as, from
 *   .env.local or the fixture, and its refusal of a file the specs cannot
 *   run on.
 * Layer: Test. Calls the function on dotenv text; no server, no browser.
 * Dependencies: vitest, scripts/browserSuiteInstall.ts,
 *   src/domain/installConfig.ts.
 *
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import { BACKEND_URL_RULE } from "../src/domain/installConfig";
import {
  DEMO_ONLY_REFUSAL,
  LOCAL_BACKEND_ONLY_REFUSAL,
  browserSuiteInstallFlag,
} from "./browserSuiteInstall";

describe("browserSuiteInstallFlag", () => {
  it("serves the fixture when there is no .env.local", () => {
    expect(browserSuiteInstallFlag(null)).toBe(
      "--install tests/fixtures/install-e2e.json",
    );
  });

  it.each([
    "VITE_CONVEX_URL=http://127.0.0.1:3210\nVITE_DEMO_MODE=false\n",
    "VITE_CONVEX_URL=http://127.0.0.1:3210/\n",
    "VITE_CONVEX_URL=\n",
    "",
  ])("serves the install .env.local gives for %j", (envText) => {
    expect(browserSuiteInstallFlag(envText)).toBe(
      "--install-from-env .env.local",
    );
  });

  it("refuses a .env.local that opens only the demo", () => {
    const envText = "VITE_CONVEX_URL=\nVITE_DEMO_MODE=true # dev:demo\n";

    expect(() => browserSuiteInstallFlag(envText)).toThrow(
      new Error(DEMO_ONLY_REFUSAL),
    );
    expect(DEMO_ONLY_REFUSAL).toBe(
      "The browser suite needs the demo offered: unset VITE_DEMO_MODE in " +
        ".env.local (npm run dev:demo sets it for development).",
    );
  });

  it.each([
    "VITE_CONVEX_URL=https://happy-otter-123.convex.cloud\n",
    "VITE_CONVEX_URL=http://localhost:3210\n",
  ])("refuses a backend the suite's pinned policy blocks: %j", (envText) => {
    expect(() => browserSuiteInstallFlag(envText)).toThrow(
      new Error(LOCAL_BACKEND_ONLY_REFUSAL),
    );
    expect(LOCAL_BACKEND_ONLY_REFUSAL).toBe(
      "The browser suite reaches only the local backend at " +
        "http://127.0.0.1:3210 (npm run dev:local): its install's policy " +
        "allows no other. Point VITE_CONVEX_URL in .env.local there, or " +
        "move the file aside.",
    );
  });

  it("refuses a .env.local whose settings are not valid, saying why", () => {
    const envText = "VITE_CONVEX_URL=https://x.convex.cloud:8443\n";

    expect(() => browserSuiteInstallFlag(envText)).toThrow(
      new Error(
        "The development settings in .env.local are not valid: " +
          `convexUrl: ${BACKEND_URL_RULE}`,
      ),
    );
  });
});
