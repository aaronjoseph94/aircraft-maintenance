/**
 * Responsibility: Pins the install the browser suite is served as, from
 *   .env.local or the fixture, the notice for a cloud backend it leaves out,
 *   and its refusal of a file the specs cannot run on.
 * Layer: Test. Calls the function on dotenv text; no server, no browser.
 * Dependencies: vitest, scripts/browserSuiteInstall.ts,
 *   src/domain/installConfig.ts.
 *
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKEND_URL_RULE } from "../src/domain/installConfig";
import {
  CLOUD_BACKEND_NOTICE,
  DEMO_ONLY_REFUSAL,
  browserSuiteInstallFlag,
} from "./browserSuiteInstall";

const FIXTURE_FLAG = "--install tests/fixtures/install-e2e.json";

describe("browserSuiteInstallFlag", () => {
  let printed: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    printed = vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    printed.mockRestore();
    vi.unstubAllEnvs();
  });

  it("serves the fixture when there is no .env.local", () => {
    expect(browserSuiteInstallFlag(null)).toBe(FIXTURE_FLAG);
    expect(printed).not.toHaveBeenCalled();
  });

  it.each([
    "VITE_CONVEX_URL=http://127.0.0.1:3210\nVITE_DEMO_MODE=false\n",
    "VITE_CONVEX_URL=http://127.0.0.1:3210/\n",
    "VITE_CONVEX_URL=http://localhost:3210\n",
    "VITE_CONVEX_URL=http://[::1]:3210\n",
    "VITE_CONVEX_URL=\n",
    "",
  ])("serves the install .env.local gives for %j", (envText) => {
    expect(browserSuiteInstallFlag(envText)).toBe(
      "--install-from-env .env.local",
    );
    expect(printed).not.toHaveBeenCalled();
  });

  it.each([
    "VITE_CONVEX_URL=https://example-123.convex.cloud\n",
    'VITE_CONVEX_URL="https://convex.example.test" # custom domain\n',
  ])(
    "leaves out a cloud backend and runs as CI does, saying so: %j",
    (envText) => {
      expect(browserSuiteInstallFlag(envText)).toBe(FIXTURE_FLAG);
      expect(printed.mock.calls).toEqual([[CLOUD_BACKEND_NOTICE]]);
      expect(CLOUD_BACKEND_NOTICE).toBe(
        "The browser suite ignores the cloud backend in .env.local and runs " +
          "as CI does; live.spec.ts needs a local backend (npm run " +
          "dev:local).",
      );
    },
  );

  it("prints the notice once a run: not again in a test worker", () => {
    vi.stubEnv("TEST_WORKER_INDEX", "0");
    const envText = "VITE_CONVEX_URL=https://example-123.convex.cloud\n";

    expect(browserSuiteInstallFlag(envText)).toBe(FIXTURE_FLAG);
    expect(printed).not.toHaveBeenCalled();
  });

  it.each([
    "VITE_CONVEX_URL=\nVITE_DEMO_MODE=true # dev:demo\n",
    "VITE_CONVEX_URL=https://example-123.convex.cloud\nVITE_DEMO_MODE=true\n",
  ])("refuses a .env.local that opens only the demo: %j", (envText) => {
    expect(() => browserSuiteInstallFlag(envText)).toThrow(
      new Error(DEMO_ONLY_REFUSAL),
    );
    expect(DEMO_ONLY_REFUSAL).toBe(
      "The browser suite needs the demo offered: unset VITE_DEMO_MODE in " +
        ".env.local (npm run dev:demo sets it for development).",
    );
    expect(printed).not.toHaveBeenCalled();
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
