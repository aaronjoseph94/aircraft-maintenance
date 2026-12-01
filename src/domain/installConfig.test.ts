/**
 * Responsibility: Pins the install config and install settings rules, the
 *   Convex site derivation and the CSP sources an install allows.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/installConfig.ts, src/domain/productIdentity.ts,
 *   tests/fixtures/install-config/ (shipped config shapes).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ADDITIONAL_DEPLOYMENT_DUPLICATE,
  BACKEND_URL_RULE,
  CONVEX_SITE_URL_REQUIRED,
  CONVEX_URL_FORBIDDEN,
  CONVEX_URL_REQUIRED,
  SECURITY_CONTACTS_RULE,
  convexSiteUrlOf,
  cspSourcesFor,
  describeIssues,
  installConfigSchema,
  installSettingsSchema,
} from "./installConfig";
import { PRODUCT_NAME } from "./productIdentity";

const CLOUD_URL = "https://happy-otter-123.eu-west-1.convex.cloud";
const SITE_URL = "https://happy-otter-123.eu-west-1.convex.site";
const OTHER_CLOUD_URL = "https://calm-heron-456.convex.cloud";
const OTHER_SITE_URL = "https://calm-heron-456.convex.site";
const CUSTOM_URL = "https://api.records.example";
const CUSTOM_SITE_URL = "https://files.records.example";
const SENTRY_DSN =
  "https://0123abcd@o4500000000000000.ingest.us.sentry.io/4500000000000001";
const SENTRY_HOST = "https://o4500000000000000.ingest.us.sentry.io";

const LIVE_CONFIG = { schemaVersion: 1, convexUrl: CLOUD_URL };
const SETTINGS = {
  schemaVersion: 1,
  convexUrl: CLOUD_URL,
  workerName: "acme-records",
  host: "records.acme.example",
  securityContacts: [
    "mailto:security@vendor.example",
    "mailto:it@acme.example",
  ],
};
const DEMO_SETTINGS = {
  schemaVersion: 1,
  demo: "only",
  workerName: "vendor-demo",
  host: "vendor-demo.vendor.workers.dev",
};

// Add a fixture for each new config shape a release ships, and never edit
// one: a device keeps the copy an older Worker served and every later release
// starts from it. Fields a later release adds with defaults are allowed.
const SHIPPED_SHAPES = import.meta.glob<object>(
  "../../tests/fixtures/install-config/*.json",
  { eager: true, import: "default" },
);

describe("installConfigSchema", () => {
  it("fills a live config's defaults", () => {
    expect(installConfigSchema.parse(LIVE_CONFIG)).toEqual({
      schemaVersion: 1,
      convexUrl: CLOUD_URL,
      demo: "off",
      environment: "production",
      appName: PRODUCT_NAME,
      iconsVersion: "default",
    });
  });

  it.each([
    [
      "the demo offered with a backend",
      { demo: "offered", convexUrl: CLOUD_URL },
    ],
    ["the demo offered without a backend", { demo: "offered" }],
    ["the demo only", { demo: "only" }],
  ])("accepts %s", (_case, fields) => {
    expect(
      issuesOf(installConfigSchema, { schemaVersion: 1, ...fields }),
    ).toEqual([]);
  });

  it.each([
    "http://127.0.0.1:3210",
    "http://localhost:3210",
    "http://[::1]:3210",
  ])("accepts plain http on this computer: %s", (convexUrl) => {
    expect(
      installConfigSchema.parse({ ...LIVE_CONFIG, convexUrl }).convexUrl,
    ).toBe(convexUrl);
  });

  it.each([
    ["plain http elsewhere", "http://ops.example.org"],
    ["a port on https", "https://happy-otter-123.convex.cloud:8443"],
    ["a path", "https://happy-otter-123.convex.cloud/api"],
    ["a query", "https://happy-otter-123.convex.cloud/?region=eu"],
    ["credentials", "https://user:secret@happy-otter-123.convex.cloud"],
    ["no scheme", "happy-otter-123.convex.cloud"],
  ])("refuses a backend with %s", (_case, convexUrl) => {
    expect(
      issuesOf(installConfigSchema, { ...LIVE_CONFIG, convexUrl }),
    ).toEqual([["convexUrl", BACKEND_URL_RULE]]);
  });

  it.each([
    "https://Happy-Otter-123.EU-West-1.convex.cloud/",
    "https://happy-otter-123.eu-west-1.convex.cloud:443",
  ])("stores the backend as its origin: %s", (convexUrl) => {
    expect(
      installConfigSchema.parse({ ...LIVE_CONFIG, convexUrl }).convexUrl,
    ).toBe(CLOUD_URL);
  });

  it("needs a backend unless the demo is only, and refuses one then", () => {
    expect(issuesOf(installConfigSchema, { schemaVersion: 1 })).toEqual([
      ["convexUrl", CONVEX_URL_REQUIRED],
    ]);
    expect(
      issuesOf(installConfigSchema, { ...LIVE_CONFIG, demo: "only" }),
    ).toEqual([["convexUrl", CONVEX_URL_FORBIDDEN]]);
  });

  it("reports only the URL rule for a refused backend", () => {
    expect(
      issuesOf(installConfigSchema, {
        schemaVersion: 1,
        demo: "only",
        convexUrl: "nope",
      }),
    ).toEqual([["convexUrl", BACKEND_URL_RULE]]);
  });

  it.each([
    ["an unknown", { ...LIVE_CONFIG, schemaVersion: 2 }],
    ["a missing", { convexUrl: CLOUD_URL }],
  ])("refuses %s schema version", (_case, input) => {
    expect(pathsOf(installConfigSchema, input)).toEqual(["schemaVersion"]);
  });

  it("strips fields it does not know, so an older release reads a newer config", () => {
    const parsed = installConfigSchema.parse({ ...LIVE_CONFIG, logoUrl: "x" });
    expect(parsed).not.toHaveProperty("logoUrl");
  });

  it("trims the app name and keeps it to 1-60 characters", () => {
    const named = (appName: string) => ({ ...LIVE_CONFIG, appName });
    expect(installConfigSchema.parse(named("  Acme Records ")).appName).toBe(
      "Acme Records",
    );
    expect(pathsOf(installConfigSchema, named("a".repeat(60)))).toEqual([]);
    expect(pathsOf(installConfigSchema, named("a".repeat(61)))).toEqual([
      "appName",
    ]);
    expect(pathsOf(installConfigSchema, named("   "))).toEqual(["appName"]);
  });

  it("keeps the icons version to 1-64 letters, digits and dashes", () => {
    const versioned = (iconsVersion: string) => ({
      ...LIVE_CONFIG,
      iconsVersion,
    });
    expect(pathsOf(installConfigSchema, versioned("a1-B2"))).toEqual([]);
    expect(pathsOf(installConfigSchema, versioned("a".repeat(64)))).toEqual([]);
    for (const iconsVersion of ["a b", "a".repeat(65), ""])
      expect(pathsOf(installConfigSchema, versioned(iconsVersion))).toEqual([
        "iconsVersion",
      ]);
  });

  it("takes a Sentry DSN only over https on the default port", () => {
    const reporting = (sentryDsn: string) => ({ ...LIVE_CONFIG, sentryDsn });
    expect(pathsOf(installConfigSchema, reporting(SENTRY_DSN))).toEqual([]);
    for (const sentryDsn of [
      "http://0123abcd@o1.ingest.us.sentry.io/1",
      "https://0123abcd@o1.ingest.us.sentry.io:8443/1",
      "not a url",
    ])
      expect(pathsOf(installConfigSchema, reporting(sentryDsn))).toEqual([
        "sentryDsn",
      ]);
  });

  it("takes the install id as a lowercase DNS label", () => {
    const named = (installId: string) => ({ ...LIVE_CONFIG, installId });
    expect(pathsOf(installConfigSchema, named("acme-records"))).toEqual([]);
    for (const installId of ["My_Install", "-acme", "acme-"])
      expect(pathsOf(installConfigSchema, named(installId))).toEqual([
        "installId",
      ]);
  });

  it("parses every shipped shape", () => {
    expect(Object.keys(SHIPPED_SHAPES)).toEqual(
      expect.arrayContaining(
        [
          "v1-demo-only",
          "v1-live",
          "v1-offered-no-backend",
          "v1-offered-with-backend",
        ].map((name) => `../../tests/fixtures/install-config/${name}.json`),
      ),
    );
    for (const shape of Object.values(SHIPPED_SHAPES))
      expect(installConfigSchema.parse(shape)).toMatchObject(shape);
  });
});

describe("installSettingsSchema", () => {
  it("accepts a live install and fills its defaults", () => {
    expect(installSettingsSchema.parse(SETTINGS)).toEqual({
      ...SETTINGS,
      demo: "off",
      environment: "production",
      appName: PRODUCT_NAME,
    });
  });

  it.each([
    ["a misspelt key", { convexURL: CLOUD_URL }, ["convexURL"]],
    [
      "the Sentry DSN, which the deploy sets",
      { sentryDsn: SENTRY_DSN },
      ["sentryDsn"],
    ],
    [
      "the install id, which the deploy sets",
      { installId: "acme" },
      ["installId"],
    ],
  ])("refuses %s", (_case, extra, keys) => {
    const result = installSettingsSchema.safeParse({ ...SETTINGS, ...extra });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ code: "unrecognized_keys", path: [], keys }),
    ]);
  });

  it("refuses a misspelt key in an additional deployment", () => {
    const result = installSettingsSchema.safeParse({
      ...SETTINGS,
      additionalConvexDeployments: [
        { convexUrl: OTHER_CLOUD_URL, convexSiteURL: OTHER_SITE_URL },
      ],
    });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        code: "unrecognized_keys",
        path: ["additionalConvexDeployments", 0],
      }),
    ]);
  });

  it("needs a Worker name and a host", () => {
    const { workerName: _name, host: _host, ...rest } = SETTINGS;
    expect(pathsOf(installSettingsSchema, rest).sort()).toEqual([
      "host",
      "workerName",
    ]);
  });

  it("needs security contacts unless the demo is only", () => {
    const { securityContacts: _contacts, ...rest } = SETTINGS;
    expect(issuesOf(installSettingsSchema, rest)).toEqual([
      ["securityContacts", SECURITY_CONTACTS_RULE],
    ]);
    expect(issuesOf(installSettingsSchema, DEMO_SETTINGS)).toEqual([]);
  });

  it("takes the host as a lowercase domain name without scheme or port", () => {
    const hosted = (host: string) => ({ ...SETTINGS, host });
    expect(pathsOf(installSettingsSchema, hosted("a.example"))).toEqual([]);
    for (const host of [
      "https://a.example",
      "a.example:443",
      "Records.Acme.Example",
      "example",
    ])
      expect(pathsOf(installSettingsSchema, hosted(host))).toEqual(["host"]);
  });

  it("takes the Worker name as a lowercase DNS label of up to 63 characters", () => {
    const named = (workerName: string) => ({ ...SETTINGS, workerName });
    expect(pathsOf(installSettingsSchema, named("a".repeat(63)))).toEqual([]);
    for (const workerName of ["My_Worker", "a".repeat(64)])
      expect(pathsOf(installSettingsSchema, named(workerName))).toEqual([
        "workerName",
      ]);
  });

  it.each([
    [["mailto:security@vendor.example"]],
    [["https://vendor.example/security", "mailto:security@vendor.example"]],
  ])("accepts the security contacts %j", (securityContacts) => {
    expect(
      issuesOf(installSettingsSchema, { ...SETTINGS, securityContacts }),
    ).toEqual([]);
  });

  it.each([
    [[]],
    [
      [
        "mailto:a@vendor.example",
        "mailto:b@vendor.example",
        "mailto:c@acme.example",
      ],
    ],
    [["https://vendor.example/security"]],
    [["security@vendor.example"]],
    [["mailto:security"]],
    [["mailto:security@vendor.example", "http://acme.example/security"]],
  ])("refuses the security contacts %j", (securityContacts) => {
    expect(
      issuesOf(installSettingsSchema, { ...SETTINGS, securityContacts }),
    ).toEqual([["securityContacts", SECURITY_CONTACTS_RULE]]);
  });

  it.each(["http://127.0.0.1:3210", "not a url"])(
    "takes the backend over https only, so refuses %s alone",
    (convexUrl) => {
      expect(
        pathsOf(installSettingsSchema, { ...SETTINGS, convexUrl }),
      ).toEqual(["convexUrl"]);
      expect(
        pathsOf(installSettingsSchema, {
          ...SETTINGS,
          additionalConvexDeployments: [{ convexUrl }],
        }),
      ).toEqual(["additionalConvexDeployments.0.convexUrl"]);
    },
  );

  it("keeps at most two additional deployments", () => {
    const deployments = [
      { convexUrl: OTHER_CLOUD_URL },
      { convexUrl: CUSTOM_URL, convexSiteUrl: CUSTOM_SITE_URL },
      { convexUrl: "https://quiet-lynx-789.convex.cloud" },
    ];
    const listing = (count: number) => ({
      ...SETTINGS,
      additionalConvexDeployments: deployments.slice(0, count),
    });
    expect(pathsOf(installSettingsSchema, listing(2))).toEqual([]);
    expect(pathsOf(installSettingsSchema, listing(3))).toEqual([
      "additionalConvexDeployments",
    ]);
  });

  it("refuses an additional deployment that repeats convexUrl", () => {
    expect(
      issuesOf(installSettingsSchema, {
        ...SETTINGS,
        additionalConvexDeployments: [{ convexUrl: `${CLOUD_URL}/` }],
      }),
    ).toEqual([
      [
        "additionalConvexDeployments.0.convexUrl",
        ADDITIONAL_DEPLOYMENT_DUPLICATE,
      ],
    ]);
  });

  it("needs a site URL for each Convex custom domain", () => {
    expect(
      issuesOf(installSettingsSchema, { ...SETTINGS, convexUrl: CUSTOM_URL }),
    ).toEqual([["convexSiteUrl", CONVEX_SITE_URL_REQUIRED]]);
    expect(
      issuesOf(installSettingsSchema, {
        ...SETTINGS,
        convexUrl: CUSTOM_URL,
        convexSiteUrl: CUSTOM_SITE_URL,
      }),
    ).toEqual([]);
    expect(
      issuesOf(installSettingsSchema, {
        ...SETTINGS,
        additionalConvexDeployments: [{ convexUrl: CUSTOM_URL }],
      }),
    ).toEqual([
      ["additionalConvexDeployments.0.convexSiteUrl", CONVEX_SITE_URL_REQUIRED],
    ]);
  });

  it("refuses a site URL without convexUrl, which nothing would use", () => {
    expect(
      issuesOf(installSettingsSchema, {
        ...DEMO_SETTINGS,
        convexSiteUrl: CUSTOM_SITE_URL,
      }),
    ).toEqual([
      ["convexSiteUrl", "Leave out convexSiteUrl without convexUrl."],
    ]);
  });
});

describe("convexSiteUrlOf", () => {
  it("derives the site of a <name>.convex.cloud deployment", () => {
    expect(convexSiteUrlOf({ convexUrl: CLOUD_URL })).toBe(SITE_URL);
  });

  it("prefers the site URL it is given", () => {
    expect(
      convexSiteUrlOf({ convexUrl: CLOUD_URL, convexSiteUrl: CUSTOM_SITE_URL }),
    ).toBe(CUSTOM_SITE_URL);
  });

  it("refuses to guess a custom domain's site", () => {
    expect(() => convexSiteUrlOf({ convexUrl: CUSTOM_URL })).toThrow(
      CONVEX_SITE_URL_REQUIRED,
    );
  });
});

describe("cspSourcesFor", () => {
  const settings = (fields: object) => installSettingsSchema.parse(fields);

  it("allows the cloud host over https and wss and the site host", () => {
    expect(cspSourcesFor(settings(SETTINGS))).toEqual({
      connect: [
        CLOUD_URL,
        "wss://happy-otter-123.eu-west-1.convex.cloud",
        SITE_URL,
      ],
      img: [SITE_URL],
    });
  });

  it("uses a custom domain's own site host", () => {
    const custom = {
      ...SETTINGS,
      convexUrl: CUSTOM_URL,
      convexSiteUrl: CUSTOM_SITE_URL,
    };
    expect(cspSourcesFor(settings(custom))).toEqual({
      connect: [CUSTOM_URL, "wss://api.records.example", CUSTOM_SITE_URL],
      img: [CUSTOM_SITE_URL],
    });
  });

  it("appends each additional deployment in order, then the Sentry host", () => {
    const changing = {
      ...SETTINGS,
      additionalConvexDeployments: [
        { convexUrl: OTHER_CLOUD_URL },
        { convexUrl: CUSTOM_URL, convexSiteUrl: CUSTOM_SITE_URL },
      ],
    };
    expect(cspSourcesFor(settings(changing), SENTRY_DSN)).toEqual({
      connect: [
        CLOUD_URL,
        "wss://happy-otter-123.eu-west-1.convex.cloud",
        SITE_URL,
        OTHER_CLOUD_URL,
        "wss://calm-heron-456.convex.cloud",
        OTHER_SITE_URL,
        CUSTOM_URL,
        "wss://api.records.example",
        CUSTOM_SITE_URL,
        SENTRY_HOST,
      ],
      img: [SITE_URL, OTHER_SITE_URL, CUSTOM_SITE_URL],
    });
  });

  it("allows no Convex host for a demo-only install", () => {
    expect(cspSourcesFor(settings(DEMO_SETTINGS))).toEqual({
      connect: [],
      img: [],
    });
    expect(cspSourcesFor(settings(DEMO_SETTINGS), SENTRY_DSN)).toEqual({
      connect: [SENTRY_HOST],
      img: [],
    });
  });

  it("keeps listing additional deployments without a convexUrl", () => {
    const draining = {
      ...DEMO_SETTINGS,
      additionalConvexDeployments: [{ convexUrl: OTHER_CLOUD_URL }],
    };
    expect(cspSourcesFor(settings(draining))).toEqual({
      connect: [
        OTHER_CLOUD_URL,
        "wss://calm-heron-456.convex.cloud",
        OTHER_SITE_URL,
      ],
      img: [OTHER_SITE_URL],
    });
  });
});

describe("describeIssues", () => {
  it("joins each issue's path and message, naming an empty path (root)", () => {
    const error = new z.ZodError([
      { code: "custom", path: [], message: "Unrecognized key." },
      {
        code: "custom",
        path: ["additionalConvexDeployments", 0, "convexUrl"],
        message: "Repeats convexUrl.",
      },
    ]);
    expect(describeIssues(error)).toBe(
      "(root): Unrecognized key.; additionalConvexDeployments.0.convexUrl: Repeats convexUrl.",
    );
  });
});

function issuesOf(schema: z.ZodType, input: unknown): string[][] {
  const result = schema.safeParse(input);
  return (result.error?.issues ?? []).map((issue) => [
    issue.path.join("."),
    issue.message,
  ]);
}

function pathsOf(schema: z.ZodType, input: unknown): string[] {
  return issuesOf(schema, input).map(([path]) => path);
}
