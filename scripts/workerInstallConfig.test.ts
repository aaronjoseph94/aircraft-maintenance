/**
 * Responsibility: Pins how the Worker turns its variables into the install's
 *   browser config, failing closed, and a config back into variables.
 * Layer: Test. Vitest suite; calls the Worker module with plain objects.
 * Dependencies: vitest, worker/installConfig.ts, worker/brandingSource.ts,
 *   src/domain/installConfig.ts, src/domain/productIdentity.ts,
 *   tests/fixtures/install-config/.
 */
import { describe, expect, it } from "vitest";
import {
  installConfigSchema,
  type InstallConfig,
} from "../src/domain/installConfig";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import { brandingFor } from "../worker/brandingSource";
import {
  InstallVarsError,
  configFromVars,
  workerVarsFor,
  type Branding,
  type WorkerVars,
} from "../worker/installConfig";

const CONVEX_URL = "https://happy-otter-123.convex.cloud";
const SENTRY_DSN =
  "https://0123abcd@o4500000000000000.ingest.us.sentry.io/4500000000000001";
const LIVE_DEFAULTS = {
  schemaVersion: 1,
  convexUrl: CONVEX_URL,
  demo: "off",
  environment: "production",
  appName: PRODUCT_NAME,
  iconsVersion: "default",
  accent: "cobalt",
};
const BRANDING = {
  appName: "Acme Maintenance",
  accent: "cobalt",
  iconsVersion: "a1b2c3",
};
const SHIPPED_SHAPES = import.meta.glob<object>(
  "../tests/fixtures/install-config/*.json",
  { eager: true, import: "default" },
);

describe("configFromVars", () => {
  it("builds the config with defaults", async () => {
    expect(await configOf({ CONVEX_URL })).toStrictEqual(LIVE_DEFAULTS);
  });

  it("counts empty variables as unset", async () => {
    const empty = {
      DEMO: "",
      INSTALL_ENVIRONMENT: "",
      SENTRY_DSN: "",
      APP_NAME: "",
      INSTALL_ID: "",
    };
    expect(await configOf({ CONVEX_URL, ...empty })).toStrictEqual(
      LIVE_DEFAULTS,
    );
    expect(await configOf({ CONVEX_URL: "", DEMO: "only" })).toStrictEqual({
      schemaVersion: 1,
      demo: "only",
      environment: "production",
      appName: PRODUCT_NAME,
      iconsVersion: "default",
      accent: "cobalt",
    });
  });

  it.each([
    ["DEMO", "maybe", "demo"],
    ["APP_NAME", "A".repeat(61), "appName"],
    ["CONVEX_URL", "http://ops.example.org", "convexUrl"],
    ["INSTALL_ID", "Bad_Id", "installId"],
    ["INSTALL_ENVIRONMENT", "test", "environment"],
    ["SENTRY_DSN", "http://0123abcd@sentry.example/1", "sentryDsn"],
  ])("fails closed on an invalid %s", async (name, value, field) => {
    const vars = { CONVEX_URL, [name]: value };
    const branding = await brandingFor(vars);

    const error = thrownBy(() => configFromVars(vars, branding));

    expect(error).toBeInstanceOf(InstallVarsError);
    expect(error.message).toMatch(new RegExp(`^${field}: `));
    expect(error.message).not.toContain(value);
  });

  it("takes the name and icons version from the branding", () => {
    const vars = { CONVEX_URL, APP_NAME: "Acme Records" };

    expect(configFromVars(vars, BRANDING)).toStrictEqual({
      ...LIVE_DEFAULTS,
      appName: "Acme Maintenance",
      iconsVersion: "a1b2c3",
    });
  });

  it("maps accent and logoVersion into the config, and an unknown accent stays a valid string", () => {
    const branding = {
      ...BRANDING,
      accent: "teal-2",
      logoVersion: "0123456789abcdef",
    };

    expect(configFromVars({ CONVEX_URL }, branding)).toStrictEqual({
      ...LIVE_DEFAULTS,
      appName: "Acme Maintenance",
      iconsVersion: "a1b2c3",
      accent: "teal-2",
      logoVersion: "0123456789abcdef",
    });
  });

  it("reads nothing else from a wider branding", () => {
    const branding = {
      ...BRANDING,
      shortName: "Acme",
      aircraftPhotoVersion: "00112233445566ff",
      _id: "k57a9c2d4e6f8a0b1c3d5e7f9a1b3c5d",
      ownerEmail: "owner@example.org",
    };

    expect(configFromVars({ CONVEX_URL }, branding)).toStrictEqual({
      ...LIVE_DEFAULTS,
      appName: "Acme Maintenance",
      iconsVersion: "a1b2c3",
    });
  });

  it.each([
    { ...BRANDING, appName: "A".repeat(61) },
    { ...BRANDING, iconsVersion: "a b" },
    { ...BRANDING, accent: "Plum" },
    { ...BRANDING, logoVersion: "LOGO" },
  ])(
    "an invalid branding still gives way, whole, to the variables: %j",
    (branding) => {
      const vars = { CONVEX_URL, APP_NAME: "Acme Records" };

      expect(configFromVars(vars, branding)).toStrictEqual({
        ...LIVE_DEFAULTS,
        appName: "Acme Records",
      });
    },
  );

  // The branding fields come from Convex, not the variables, so each shape's
  // own branding stands in for it.
  it("round-trips every shipped shape through workerVarsFor", () => {
    expect(Object.keys(SHIPPED_SHAPES).length).toBeGreaterThanOrEqual(5);
    for (const shape of Object.values(SHIPPED_SHAPES)) {
      const config = installConfigSchema.parse(shape);
      expect(
        configFromVars(workerVarsFor(config), brandingOf(config)),
      ).toStrictEqual(config);
    }
  });
});

describe("workerVarsFor", () => {
  it("sets every variable from the config, optional ones only when present", () => {
    const live = installConfigSchema.parse({
      schemaVersion: 1,
      convexUrl: CONVEX_URL,
      environment: "staging",
      sentryDsn: SENTRY_DSN,
      appName: "Acme Records",
      installId: "acme-records",
    });
    const demo = installConfigSchema.parse({ schemaVersion: 1, demo: "only" });

    expect(workerVarsFor(live)).toStrictEqual({
      CONVEX_URL,
      DEMO: "off",
      INSTALL_ENVIRONMENT: "staging",
      SENTRY_DSN,
      APP_NAME: "Acme Records",
      INSTALL_ID: "acme-records",
    });
    expect(workerVarsFor(demo)).toStrictEqual({
      DEMO: "only",
      INSTALL_ENVIRONMENT: "production",
      APP_NAME: PRODUCT_NAME,
    });
  });
});

describe("brandingFor", () => {
  it("names the install from APP_NAME, trimmed", async () => {
    expect(await brandingFor({ APP_NAME: "  Acme Records " })).toEqual({
      appName: "Acme Records",
      accent: "cobalt",
      iconsVersion: "default",
    });
  });

  it.each([undefined, "", "   ", "A".repeat(61)])(
    "falls back to the product name for APP_NAME %j",
    async (appName) => {
      expect(await brandingFor({ APP_NAME: appName })).toEqual({
        appName: PRODUCT_NAME,
        accent: "cobalt",
        iconsVersion: "default",
      });
    },
  );
});

async function configOf(vars: WorkerVars) {
  return configFromVars(vars, await brandingFor(vars));
}

function brandingOf(config: InstallConfig): Branding {
  const { appName, accent, iconsVersion, logoVersion } = config;
  return { appName, accent, iconsVersion, logoVersion };
}

function thrownBy(action: () => unknown): Error {
  try {
    action();
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error(`Threw a non-Error: ${String(error)}`, { cause: error });
  }
  throw new Error("Expected the call to throw.");
}
