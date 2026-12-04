/**
 * Responsibility: Pins the install overlay: the CSP pin, the install epoch in
 *   sw.js, the security files, the generated wrangler config, the settings
 *   refusals, the command line, and Deploy an install publishing its output.
 * Layer: Test. Calls scripts/installOverlay.ts, and runs
 *   scripts/install-overlay.mjs on temporary release builds.
 * Dependencies: vitest, scripts/installOverlay.ts, scripts/install-overlay.mjs,
 *   src/domain/installConfig.ts, src/domain/productIdentity.ts,
 *   worker/installConfig.ts, public/_headers, public/.well-known/,
 *   tests/fixtures/install-settings/, tests/fixtures/published-csp.json,
 *   .github/workflows/deploy-install.yml.
 *
 * @vitest-environment node
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  SECURITY_CONTACTS_RULE,
  cspSourcesFor,
  installSettingsSchema,
  type InstallSettings,
} from "../src/domain/installConfig";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import { workerVarsFor } from "../worker/installConfig";
import {
  InstallOverlayError,
  installConfigFor,
  installEpochFor,
  pinContentSecurityPolicy,
  readInstallSettings,
  securityPolicyFor,
  securityTxtFor,
  stampInstallEpoch,
  wranglerConfigFor,
  type DeployInputs,
  type RawWranglerConfig,
} from "./installOverlay";

const ROOT = path.resolve(__dirname, "..");
const LAUNCHER = path.join(ROOT, "scripts/install-overlay.mjs");
const FIXTURES = path.join(ROOT, "tests/fixtures/install-settings");
const PUBLISHED_POLICIES: Record<string, string> = JSON.parse(
  readText(ROOT, "tests/fixtures/published-csp.json"),
);
const SHIPPED_HEADERS = readText(ROOT, "public/_headers");
const SHIPPED_SECURITY_TXT = readText(ROOT, "public/.well-known/security.txt");
const POLICY_TEMPLATE = readText(
  ROOT,
  "public/.well-known/security-policy.txt",
);
const VENDOR_CONTACT = "mailto:security@vendor.example.test";
const CUSTOMER: DeployInputs = {
  kind: "customer",
  vendorContact: VENDOR_CONTACT,
};
const VENDOR: DeployInputs = { kind: "vendor", vendorContact: VENDOR_CONTACT };
const SENTRY_DSN =
  "https://0123abcd@o4500000000000000.ingest.us.sentry.io/4500000000000001";
const SENTRY_ORIGIN = "https://o4500000000000000.ingest.us.sentry.io";
const OTTER_CONNECT =
  "https://happy-otter-123.convex.cloud wss://happy-otter-123.convex.cloud " +
  "https://happy-otter-123.convex.site";
const WILDCARD_CONNECT =
  "https://*.convex.cloud wss://*.convex.cloud https://*.convex.site";
// The shape vite-plugin-pwa's injectManifest writes into the built sw.js: one
// JSON entry per precached file; `index.html` also appears outside it.
const INDEX_REVISION = "fb094a7d6b0ee0708bab135987b9f98a";
const SW =
  "const n={directoryIndex:`index.html`};A([" +
  '{"revision":"d045b579861863f0f154764511e3b9df","url":"theme-init.js"},' +
  `{"revision":"${INDEX_REVISION}","url":"index.html"},` +
  '{"revision":null,"url":"assets/index-Cx1.js"}]);';
const TEMPLATE: RawWranglerConfig = {
  $schema: "https://unpkg.com/wrangler@4.168.0/config-schema.json",
  name: "maintenance-records",
  compatibility_date: "2026-10-01",
  main: "./worker/index.ts",
  assets: {
    directory: "./dist",
    binding: "ASSETS",
    not_found_handling: "single-page-application",
  },
  preview_urls: false,
  routes: [{ pattern: "app.example.com", custom_domain: true }],
  workers_dev: false,
};
const DAY_MS = 86_400_000;
// A run bundles the module, and a write also loads wrangler.
const CLI_TIMEOUT_MS = 60_000;

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "install-overlay-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("pinContentSecurityPolicy", () => {
  it("pins the four wildcard sources of the real public/_headers to exact hosts and changes nothing else", () => {
    const expected = SHIPPED_HEADERS.replace(
      "img-src 'self' data: blob: https://*.convex.site;",
      "img-src 'self' data: blob: https://happy-otter-123.convex.site;",
    ).replace(WILDCARD_CONNECT, OTTER_CONNECT);
    expect(expected).not.toContain("*.convex.");

    expect(pin(settingsOf("customer"))).toBe(expected);
  });

  // The fixture holds the policy the retired single-deployment deploy
  // published for each deployment, as written by its own pin script. Unlike
  // the case above, it does not derive the answer from _headers, so any change
  // to the published policy shows here.
  it.each(Object.entries(PUBLISHED_POLICIES))(
    "publishes the single-deployment deploy's policy for %s",
    (convexUrl, published) => {
      const settings = installSettingsSchema.parse({
        schemaVersion: 1,
        convexUrl,
        workerName: "records",
        host: "records.example.test",
        securityContacts: [VENDOR_CONTACT],
      });

      expect(policyOf(pin(settings))).toBe(published);
    },
  );

  // A comment taken for the policy would leave the real one unpinned.
  it("pins the header line and leaves a comment naming the policy as it was", () => {
    const comment = `# Content-Security-Policy: connect-src ${WILDCARD_CONNECT}\n`;
    const settings = settingsOf("customer");

    const pinned = pinContentSecurityPolicy(
      comment + SHIPPED_HEADERS,
      cspSourcesFor(settings),
      { noindex: false },
    );

    expect(pinned).toBe(comment + pin(settings));
  });

  it("keeps a regional deployment's region, and uses a custom domain's explicit site", () => {
    const regional = directivesOf(pin(settingsOf("staging")));
    const custom = directivesOf(
      pin({
        ...settingsOf("customer"),
        convexUrl: "https://api.records.acme.example.test",
        convexSiteUrl: "https://files.records.acme.example.test",
      }),
    );

    expect(regional.get("connect-src")).toEqual([
      "'self'",
      "blob:",
      "https://calm-heron-456.eu-west-1.convex.cloud",
      "wss://calm-heron-456.eu-west-1.convex.cloud",
      "https://calm-heron-456.eu-west-1.convex.site",
    ]);
    expect(regional.get("img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://calm-heron-456.eu-west-1.convex.site",
    ]);
    expect(custom.get("connect-src")).toEqual([
      "'self'",
      "blob:",
      "https://api.records.acme.example.test",
      "wss://api.records.acme.example.test",
      "https://files.records.acme.example.test",
    ]);
    expect(custom.get("img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://files.records.acme.example.test",
    ]);
  });

  // A device held on the old address must still reach it after the deploy
  // that switches convexUrl (ADR-0016's three deploys).
  it("keeps every additional deployment's hosts in connect-src and img-src", () => {
    const csp = directivesOf(pin(settingsOf("custom-domain-change")));

    expect(csp.get("connect-src")).toEqual([
      "'self'",
      "blob:",
      "https://api.records.acme.example.test",
      "wss://api.records.acme.example.test",
      "https://files.records.acme.example.test",
      "https://happy-otter-123.convex.cloud",
      "wss://happy-otter-123.convex.cloud",
      "https://happy-otter-123.convex.site",
    ]);
    expect(csp.get("img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://files.records.acme.example.test",
      "https://happy-otter-123.convex.site",
    ]);
  });

  it("adds the Sentry ingest host to connect-src only", () => {
    const settings = settingsOf("customer");

    expect(pin(settings, SENTRY_DSN)).toBe(
      pin(settings).replace(
        `${OTTER_CONNECT};`,
        `${OTTER_CONNECT} ${SENTRY_ORIGIN};`,
      ),
    );
  });

  it("drops every Convex source for a demo-only install", () => {
    expect(pin(settingsOf("demo"))).toBe(
      SHIPPED_HEADERS.replace(
        "img-src 'self' data: blob: https://*.convex.site;",
        "img-src 'self' data: blob:;",
      ).replace(` ${WILDCARD_CONNECT};`, ";"),
    );
  });

  it.each([
    ["img-src", "https://*.convex.site"],
    ["connect-src", "https://*.convex.cloud"],
    ["connect-src", "wss://*.convex.cloud"],
    ["connect-src", "https://*.convex.site"],
  ])("refuses a policy whose %s has no %s to pin", (directive, wildcard) => {
    const headers = withoutSource(SHIPPED_HEADERS, directive, wildcard);
    expect(headers).not.toBe(SHIPPED_HEADERS);

    expect(
      refusalOf(() => pin(settingsOf("customer"), undefined, headers)),
    ).toBe(
      `The Content-Security-Policy's ${directive} has no ${wildcard} to pin.`,
    );
  });

  it.each([
    ["img-src", "https://*.convex.site"],
    ["connect-src", "https://*.convex.cloud"],
  ])("refuses a policy with no %s at all", (directive, wildcard) => {
    const headers = SHIPPED_HEADERS.replace(
      new RegExp(` ${directive} [^;]+;`),
      "",
    );
    expect(headers).not.toContain(directive);

    expect(
      refusalOf(() => pin(settingsOf("customer"), undefined, headers)),
    ).toBe(
      `The Content-Security-Policy's ${directive} has no ${wildcard} to pin.`,
    );
  });

  // Browsers apply only the first of a repeated directive.
  it("leaves a repeated directive without wildcards as it was", () => {
    const repeated = (headers: string) =>
      headers.replace(
        "frame-ancestors 'none'",
        "frame-ancestors 'none'; connect-src 'self'",
      );

    expect(
      pin(settingsOf("customer"), undefined, repeated(SHIPPED_HEADERS)),
    ).toBe(repeated(pin(settingsOf("customer"))));
  });

  it.each([
    [
      "another directive",
      SHIPPED_HEADERS.replace(
        "frame-src 'self';",
        "frame-src 'self' https://*.convex.cloud;",
      ),
      "https://*.convex.cloud",
    ],
    [
      "another path's policy",
      `${SHIPPED_HEADERS}/admin/*\n  Content-Security-Policy: connect-src wss://*.convex.cloud\n`,
      "wss://*.convex.cloud",
    ],
    // HTTP header names are case-insensitive, so no spelling may escape.
    [
      "a policy whose header name is in lower case",
      `${SHIPPED_HEADERS}/admin/*\n  content-security-policy: connect-src https://*.convex.cloud\n`,
      "https://*.convex.cloud",
    ],
    [
      "a policy with a space before its colon",
      `${SHIPPED_HEADERS}/admin/*\n  Content-Security-Policy : connect-src https://*.convex.cloud\n`,
      "https://*.convex.cloud",
    ],
    [
      "a scheme source",
      SHIPPED_HEADERS.replace("font-src 'self';", "font-src 'self' https:;"),
      "https:",
    ],
    [
      "a bare wildcard",
      SHIPPED_HEADERS.replace("frame-src 'self';", "frame-src *;"),
      "*",
    ],
  ])(
    "refuses a release policy that keeps a host wildcard in %s",
    (_where, headers, source) => {
      expect(
        refusalOf(() => pin(settingsOf("customer"), undefined, headers)),
      ).toBe(sourceRefusal(source));
    },
  );

  // URL keeps each of these in a hostname. Any of them pinned would widen the
  // policy to other hosts, split it into new directives, or name an IP.
  it.each([
    ["a bare wildcard", "https://*"],
    ["a wildcard host", "https://*.cloud"],
    ["a wildcard socket host", "wss://*.cloud"],
    ["a ; that starts a new directive", "https://x;script-src;a.convex.cloud"],
    ["a comma", "https://a,b.example.test"],
    ["a quote", "https://a'b.example.test"],
    ["an IPv4 address", "https://203.0.113.7"],
    ["an IPv6 address", "https://[2001:db8::1]"],
    ["a port", "https://a.example.test:8443"],
    ["a path", "https://a.example.test/"],
    ["plain http", "http://a.example.test"],
    ["a scheme alone", "https:"],
    ["a keyword", "'unsafe-eval'"],
    ["a line break", "https://a.example.test\n  X-Robots-Tag: all"],
  ])("refuses to pin a source with %s", (_case, source) => {
    const sources = cspSourcesFor(settingsOf("customer"));

    expect(
      refusalOf(() =>
        pinContentSecurityPolicy(
          SHIPPED_HEADERS,
          { ...sources, connect: [...sources.connect, source] },
          { noindex: false },
        ),
      ),
    ).toBe(sourceRefusal(source));
    expect(
      refusalOf(() =>
        pinContentSecurityPolicy(
          SHIPPED_HEADERS,
          { ...sources, img: [source] },
          { noindex: false },
        ),
      ),
    ).toBe(sourceRefusal(source));
  });

  it("refuses headers with no Content-Security-Policy line", () => {
    const headers = "/*\n  X-Content-Type-Options: nosniff\n";

    expect(
      refusalOf(() => pin(settingsOf("customer"), undefined, headers)),
    ).toBe("_headers has no Content-Security-Policy line to pin.");
  });

  it("adds X-Robots-Tag: noindex beside the policy for staging", () => {
    const settings = settingsOf("staging");
    const plain = pin(settings);
    const policyLine = plain.match(/^ *Content-Security-Policy: .+$/m)?.[0];

    const staged = pinContentSecurityPolicy(
      SHIPPED_HEADERS,
      cspSourcesFor(settings),
      { noindex: true },
    );

    expect(plain).not.toContain("X-Robots-Tag");
    expect(staged).toBe(
      plain.replace(
        `${policyLine}\n`,
        `${policyLine}\n  X-Robots-Tag: noindex\n`,
      ),
    );
  });
});

describe("installEpochFor and stampInstallEpoch", () => {
  it("changes the index entry's revision, and nothing else in sw.js", () => {
    const revision = createHash("sha256")
      .update(`${INDEX_REVISION}|an epoch`)
      .digest("hex")
      .slice(0, 32);

    expect(stampInstallEpoch(SW, "an epoch")).toBe(
      SW.replace(INDEX_REVISION, revision),
    );
  });

  it("is the same for the same inputs", () => {
    const epoch = installEpochFor(pin(settingsOf("customer")), false);

    expect(installEpochFor(pin(settingsOf("customer")), false)).toBe(epoch);
    expect(stampInstallEpoch(SW, epoch)).toBe(stampInstallEpoch(SW, epoch));
  });

  it("differs when a CSP source or noindex differs", () => {
    const settings = settingsOf("customer");
    const base = stamped(pin(settings), false);

    expect(stamped(pin(settings, SENTRY_DSN), false)).not.toBe(base);
    expect(stamped(pin(settingsOf("custom-domain-change")), false)).not.toBe(
      base,
    );
    expect(stamped(pin(settings), true)).not.toBe(base);
  });

  it.each([
    ["no index entry", SW.replace('"url":"index.html"', '"url":"home.html"')],
    [
      "two index entries",
      SW.replace(
        "A([",
        `A([{"revision":"${INDEX_REVISION}","url":"index.html"},`,
      ),
    ],
  ])("refuses a sw.js with %s", (_case, sw) => {
    expect(refusalOf(() => stampInstallEpoch(sw, "an epoch"))).toBe(
      "sw.js must precache index.html exactly once to carry the install epoch.",
    );
  });
});

describe("securityTxtFor", () => {
  it("lists the contacts in order and expires 364 days after the deploy", () => {
    const now = new Date("2026-12-01T09:30:00.000Z");

    expect(securityTxtFor(settingsOf("customer"), now)).toBe(
      "Contact: mailto:security@vendor.example.test\n" +
        "Contact: mailto:security@acme.example.test\n" +
        "Expires: 2027-11-30T09:30:00.000Z\n" +
        "Preferred-Languages: en\n" +
        "Canonical: https://records.acme.example.test/.well-known/security.txt\n" +
        "Policy: https://records.acme.example.test/.well-known/security-policy.txt\n",
    );
  });

  it("refuses an install with no security contacts", () => {
    expect(
      refusalOf(() => securityTxtFor(settingsOf("demo"), new Date())),
    ).toBe("An install without security contacts publishes no security.txt.");
  });

  it("writes each contact as the normalised URL it was read as", () => {
    const settings = readInstallSettings(
      JSON.stringify({
        ...fixture("customer"),
        securityContacts: [
          VENDOR_CONTACT,
          "https://ACME.example.test/security",
        ],
      }),
      CUSTOMER,
    );

    expect(securityTxtFor(settings, new Date())).toContain(
      "\nContact: https://acme.example.test/security\n",
    );
  });

  // The settings schema refuses these already; this pins the file's own
  // guard, for settings that never went through it.
  it.each([
    ["a line feed", "\n"],
    ["a carriage return", "\r"],
    ["a NUL", "\u0000"],
  ])("refuses to write a value with %s", (_case, character) => {
    const contact = `mailto:security@acme.example.test${character}Policy: x`;
    const settings = {
      ...settingsOf("customer"),
      securityContacts: [VENDOR_CONTACT, contact],
    };

    expect(refusalOf(() => securityTxtFor(settings, new Date()))).toBe(
      `security.txt cannot hold ${JSON.stringify(contact)}: it has a ` +
        "control character or line break.",
    );
  });
});

describe("securityPolicyFor", () => {
  it("names the first email contact and the install's address, and drops the template's note", () => {
    const policy = securityPolicyFor(POLICY_TEMPLATE, settingsOf("customer"));

    expect(policy).toMatch(/^SECURITY POLICY\n\nThis service keeps aircraft/);
    expect(policy).toContain(
      'Email security@vendor.example.test with "Security" in the subject.',
    );
    expect(policy).toContain(
      "In scope: the web app at https://records.acme.example.test and its Convex",
    );
    expect(policy).not.toContain("example.com");
    expect(policy.split("\n")).toHaveLength(
      POLICY_TEMPLATE.split("\n").length - 2,
    );
  });

  it("takes the email from the first mailto: contact", () => {
    const settings = {
      ...settingsOf("customer"),
      securityContacts: [
        "https://vendor.example.test/security",
        "mailto:security@acme.example.test",
      ],
    };

    expect(securityPolicyFor(POLICY_TEMPLATE, settings)).toContain(
      "Email security@acme.example.test with",
    );
  });

  // The settings schema already requires a mailto: contact; this pins the
  // policy's own guard against an empty address.
  it("refuses contacts with no email address", () => {
    const settings = {
      ...settingsOf("customer"),
      securityContacts: ["https://vendor.example.test/security"],
    };

    expect(refusalOf(() => securityPolicyFor(POLICY_TEMPLATE, settings))).toBe(
      "The security policy needs a mailto: security contact.",
    );
  });

  it("refuses to write a host with a line break into the policy", () => {
    const settings = {
      ...settingsOf("customer"),
      host: "records.acme.example.test\nSCOPE",
    };

    expect(refusalOf(() => securityPolicyFor(POLICY_TEMPLATE, settings))).toBe(
      'security-policy.txt cannot hold "https://records.acme.example.test\\nSCOPE": ' +
        "it has a control character or line break.",
    );
  });

  it.each([
    "security@example.com",
    "https://app.example.com",
    "Each install replaces",
  ])("refuses a template that lost %s", (marker) => {
    const template = POLICY_TEMPLATE.replace(marker, "something else");

    expect(
      refusalOf(() => securityPolicyFor(template, settingsOf("customer"))),
    ).toMatch(/^The security policy template has no ".+" to replace\.$/);
  });
});

describe("installConfigFor", () => {
  it("adds the deploy's Sentry DSN, and the Worker name as the install id", () => {
    const inputs = { ...CUSTOMER, sentryDsn: SENTRY_DSN };

    expect(installConfigFor(settingsOf("customer"), inputs)).toStrictEqual({
      schemaVersion: 1,
      convexUrl: "https://happy-otter-123.convex.cloud",
      demo: "off",
      environment: "production",
      appName: "Acme Maintenance",
      iconsVersion: "default",
      accent: "cobalt",
      sentryDsn: SENTRY_DSN,
      installId: "acme-records",
    });
  });

  it("leaves reporting off without a DSN, and gives a demo-only install no backend", () => {
    expect(installConfigFor(settingsOf("demo"), VENDOR)).toStrictEqual({
      schemaVersion: 1,
      demo: "only",
      environment: "production",
      appName: PRODUCT_NAME,
      iconsVersion: "default",
      accent: "cobalt",
      installId: "records-demo",
    });
  });

  it.each([
    ["plain http", "http://key@sentry.example.test/1"],
    ["a wildcard host, which would open connect-src", "https://k@*/1"],
    ["an IP address", "https://k@203.0.113.7/1"],
    ["a port", "https://k@sentry.example.test:8443/1"],
    ["a secret key", "https://public:secret@sentry.example.test/1"],
    ["a line break", "https://k@sentry.example.test/1\n"],
    ["text that is not a URL", "publickey"],
  ])("refuses a Sentry DSN with %s", (_case, sentryDsn) => {
    const inputs = { ...CUSTOMER, sentryDsn };

    expect(
      refusalOf(() => installConfigFor(settingsOf("customer"), inputs)),
    ).toBe(
      "The install's browser config is not valid: sentryDsn: Use an https " +
        "URL on a DNS name and the default port, with no secret key.",
    );
  });
});

describe("installConfigFor's app name", () => {
  // The name is the shell's on every page; a reading-direction override
  // would make it read differently from what is deployed.
  it("refuses an app name with hidden reading-direction characters", () => {
    const settings = {
      ...settingsOf("customer"),
      appName: "Acme \u202Eriaper Air",
    };
    expect(refusalOf(() => installConfigFor(settings, CUSTOMER))).toBe(
      "The install's app name cannot hold hidden characters, such as " +
        "reading-direction marks.",
    );
  });
});

describe("wranglerConfigFor", () => {
  it("routes a custom domain and turns workers.dev off", () => {
    const config = wranglerConfigFor(
      { ...TEMPLATE, workers_dev: true },
      settingsOf("customer"),
      CUSTOMER,
      ".install",
    );

    expect(config.routes).toEqual([
      { pattern: "records.acme.example.test", custom_domain: true },
    ]);
    expect(config.workers_dev).toBe(false);
  });

  it("serves a workers.dev host with no routes", () => {
    const config = wranglerConfigFor(
      TEMPLATE,
      settingsOf("staging"),
      VENDOR,
      ".install",
    );

    expect(config.workers_dev).toBe(true);
    expect(config).not.toHaveProperty("routes");
  });

  it("sets the variables the Worker answers /config.json from", () => {
    const settings = settingsOf("customer");
    const inputs = { ...CUSTOMER, sentryDsn: SENTRY_DSN };

    const { vars } = wranglerConfigFor(TEMPLATE, settings, inputs, ".install");

    expect(vars).toStrictEqual({
      ...workerVarsFor(installConfigFor(settings, inputs)),
      CONVEX_SITE_URL: "https://happy-otter-123.convex.site",
    });
    expect(vars).toStrictEqual({
      CONVEX_URL: "https://happy-otter-123.convex.cloud",
      DEMO: "off",
      INSTALL_ENVIRONMENT: "production",
      SENTRY_DSN,
      APP_NAME: "Acme Maintenance",
      INSTALL_ID: "acme-records",
      CONVEX_SITE_URL: "https://happy-otter-123.convex.site",
    });
  });

  it("gives the Worker a custom domain's own site URL, and a demo-only install none", () => {
    const custom = settingsOf("custom-domain-change");
    const demo = settingsOf("demo");

    expect(
      wranglerConfigFor(TEMPLATE, custom, CUSTOMER, ".install").vars,
    ).toMatchObject({
      CONVEX_SITE_URL: "https://files.records.acme.example.test",
    });
    expect(
      wranglerConfigFor(TEMPLATE, demo, VENDOR, ".install").vars,
    ).not.toHaveProperty("CONVEX_SITE_URL");
  });

  // wrangler resolves both against the directory of the config file.
  it("points main and the assets at paths relative to the generated config", () => {
    const config = wranglerConfigFor(
      TEMPLATE,
      settingsOf("customer"),
      CUSTOMER,
      ".install",
    );

    expect(config.main).toBe("../worker/index.ts");
    expect(config.assets?.directory).toBe("./site");
  });

  it("names the Worker, turns previews off and keeps the template's other fields", () => {
    const config = wranglerConfigFor(
      { ...TEMPLATE, preview_urls: true },
      settingsOf("customer"),
      CUSTOMER,
      ".install",
    );

    expect(config).toStrictEqual({
      $schema: "https://unpkg.com/wrangler@4.168.0/config-schema.json",
      name: "acme-records",
      compatibility_date: "2026-10-01",
      main: "../worker/index.ts",
      assets: {
        directory: "./site",
        binding: "ASSETS",
        not_found_handling: "single-page-application",
      },
      preview_urls: false,
      routes: [{ pattern: "records.acme.example.test", custom_domain: true }],
      workers_dev: false,
      vars: {
        ...workerVarsFor(installConfigFor(settingsOf("customer"), CUSTOMER)),
        CONVEX_SITE_URL: "https://happy-otter-123.convex.site",
      },
    });
  });
});

describe("readInstallSettings", () => {
  it("reads a vendor's staging install offering the demo, and a demo-only one without contacts", () => {
    expect(readInstallSettings(fixtureText("staging"), VENDOR)).toStrictEqual(
      settingsOf("staging"),
    );
    expect(readInstallSettings(fixtureText("demo"), VENDOR)).toStrictEqual(
      settingsOf("demo"),
    );
  });

  it.each([
    ["text that is not JSON", "{", CUSTOMER, "INSTALL_SETTINGS is not JSON."],
    [
      "an unknown key",
      { ...fixture("customer"), convexURL: "https://x.convex.cloud" },
      CUSTOMER,
      'INSTALL_SETTINGS is not valid: (root): Unrecognized key: "convexURL"',
    ],
    [
      "a sentryDsn, which the deploy sets",
      { ...fixture("customer"), sentryDsn: SENTRY_DSN },
      CUSTOMER,
      'INSTALL_SETTINGS is not valid: (root): Unrecognized key: "sentryDsn"',
    ],
    [
      "a customer offering the demo",
      { ...fixture("customer"), demo: "offered" },
      CUSTOMER,
      'A customer install never offers the demo: set demo to "off".',
    ],
    [
      "a demo-only customer",
      fixture("demo"),
      CUSTOMER,
      'A customer install never offers the demo: set demo to "off".',
    ],
    [
      "a customer on staging",
      { ...fixture("customer"), environment: "staging" },
      CUSTOMER,
      'A customer install cannot use environment "staging".',
    ],
    [
      "a customer listing its own contact first",
      {
        ...fixture("customer"),
        securityContacts: ["mailto:security@acme.example.test", VENDOR_CONTACT],
      },
      CUSTOMER,
      `The first security contact must be the vendor's (${VENDOR_CONTACT}).`,
    ],
    [
      "a vendor install without the vendor's contact",
      {
        ...fixture("staging"),
        securityContacts: ["mailto:qa@vendor.example.test"],
      },
      VENDOR,
      `The first security contact must be the vendor's (${VENDOR_CONTACT}).`,
    ],
    [
      "a workers.dev host named after another Worker",
      { ...fixture("staging"), host: "records-qa.vendor.workers.dev" },
      VENDOR,
      "A workers.dev host must be records-staging.<subdomain>.workers.dev.",
    ],
  ])("refuses %s", (_case, settings, inputs, message) => {
    const text =
      typeof settings === "string" ? settings : JSON.stringify(settings);

    expect(refusalOf(() => readInstallSettings(text, inputs))).toBe(message);
  });

  // Each of these was once pinned as written into connect-src or img-src,
  // opening the policy to every https host.
  it.each([
    [
      "a wildcard backend with a wildcard site",
      { convexUrl: "https://*.cloud", convexSiteUrl: "https://*" },
      /^INSTALL_SETTINGS is not valid: convexUrl: .+; convexSiteUrl: /,
    ],
    [
      "a wildcard additional deployment",
      {
        additionalConvexDeployments: [{ convexUrl: "https://*.example.test" }],
      },
      /^INSTALL_SETTINGS is not valid: additionalConvexDeployments\.0\.convexUrl: /,
    ],
    [
      "a ; inside the backend's host",
      { convexUrl: "https://x;script-src;a.convex.cloud" },
      /^INSTALL_SETTINGS is not valid: convexUrl: /,
    ],
  ])("refuses %s", (_case, fields, message) => {
    const text = JSON.stringify({ ...fixture("customer"), ...fields });

    expect(refusalOf(() => readInstallSettings(text, CUSTOMER))).toMatch(
      message,
    );
  });

  // The pinned policy names each host over https on its default port, so a
  // backend it could not name must stop the deploy before anything changes.
  it.each([
    ["plain http", "http://happy-otter-123.convex.cloud"],
    ["a port", "https://happy-otter-123.convex.cloud:8443"],
    ["text that is not a URL", "happy-otter-123"],
  ])("refuses a backend with %s", (_case, convexUrl) => {
    const text = JSON.stringify({ ...fixture("customer"), convexUrl });

    expect(refusalOf(() => readInstallSettings(text, CUSTOMER))).toBe(
      "INSTALL_SETTINGS is not valid: convexUrl: Use an https origin on a " +
        "DNS name and the default port, with no path, query or credentials.",
    );
  });

  it("reads a backend with its default port written out as the origin", () => {
    const text = JSON.stringify({
      ...fixture("customer"),
      convexUrl: "https://happy-otter-123.convex.cloud:443",
    });

    expect(readInstallSettings(text, CUSTOMER).convexUrl).toBe(
      "https://happy-otter-123.convex.cloud",
    );
  });

  // A second contact with a line break would add lines to security.txt.
  it.each([
    ["a line feed", "\nPolicy: https://evil.example.test/"],
    ["a carriage return", "\rExpires: 2099-01-01T00:00:00.000Z"],
    ["a tab", "\t"],
    ["a NUL", "\u0000"],
  ])("refuses a security contact with %s", (_case, tail) => {
    const text = JSON.stringify({
      ...fixture("customer"),
      securityContacts: [
        VENDOR_CONTACT,
        `mailto:security@acme.example.test${tail}`,
      ],
    });

    expect(refusalOf(() => readInstallSettings(text, CUSTOMER))).toBe(
      `INSTALL_SETTINGS is not valid: securityContacts: ${SECURITY_CONTACTS_RULE}`,
    );
  });

  it("compares the first contact with the vendor's as normalised URLs", () => {
    const vendor = {
      ...VENDOR,
      vendorContact: "MAILTO:security@vendor.example.test",
    };

    expect(
      readInstallSettings(fixtureText("staging"), vendor).securityContacts,
    ).toEqual([VENDOR_CONTACT]);
  });

  // The policy's email is the first mailto: contact, and the vendor's comes
  // first, so only a mailto: vendor contact keeps the vendor's address there.
  it.each([
    ["an https page", "https://vendor.example.test/security"],
    ["a mailto: with a trailing line break", `${VENDOR_CONTACT}\n`],
    ["a mailto: with no address", "mailto:security"],
    ["an empty value", ""],
  ])("refuses %s as the vendor contact", (_case, vendorContact) => {
    const settings = {
      ...fixture("staging"),
      securityContacts: [vendorContact, VENDOR_CONTACT],
    };

    for (const text of [JSON.stringify(settings), fixtureText("demo")])
      expect(
        refusalOf(() =>
          readInstallSettings(text, { ...VENDOR, vendorContact }),
        ),
      ).toBe(
        "The vendor's security contact must be a mailto: address, not " +
          `${JSON.stringify(vendorContact)}.`,
      );
  });
});

describe("install-overlay.mjs", { timeout: CLI_TIMEOUT_MS }, () => {
  // One run over an earlier run's site; each case below reads its output.
  describe("writing a customer install with a Sentry DSN", () => {
    let run: ReturnType<typeof overlay>;
    let dist: string;
    let out: string;
    let site: string;
    let startedAt: number;

    beforeAll(() => {
      dist = releaseBuild();
      out = path.join(path.dirname(dist), ".install");
      site = path.join(out, "site");
      mkdirSync(site, { recursive: true });
      writeFileSync(path.join(site, "stale.js"), "an earlier run");
      startedAt = Date.now();
      run = overlay([
        ...deployArgs("customer", "--sentry-dsn", SENTRY_DSN),
        "--settings-file",
        fixturePath("customer"),
        "--dist",
        dist,
        "--out",
        out,
      ]);
    }, CLI_TIMEOUT_MS);

    it("prints the install's addresses, and only them", () => {
      expect(run.status).toBe(0);
      expect(run.stdout).toBe(
        "convex-url=https://happy-otter-123.convex.cloud\n" +
          "convex-site-url=https://happy-otter-123.convex.site\n" +
          "site-url=https://records.acme.example.test\n",
      );
    });

    it("replaces the earlier site with a copy of the release", () => {
      expect(filesIn(site)).toEqual(filesIn(dist));
      expect(readText(site, "assets/index-Cx1.js")).toBe("console.log(1);");
    });

    it("writes the pinned _headers and the epoch-stamped sw.js", () => {
      const headers = readText(site, "_headers");

      expect(headers).toBe(
        pinContentSecurityPolicy(
          SHIPPED_HEADERS,
          cspSourcesFor(settingsOf("customer"), SENTRY_DSN),
          { noindex: false },
        ),
      );
      expect(readText(site, "sw.js")).toBe(
        stampInstallEpoch(SW, installEpochFor(headers, false)),
      );
    });

    it("writes both security files, expiring 364 days after the run", () => {
      const securityTxt = readText(site, ".well-known/security.txt");
      const expires = Date.parse(
        securityTxt.match(/^Expires: (.+)$/m)?.[1] ?? "",
      );

      expect(readText(site, ".well-known/security-policy.txt")).toBe(
        securityPolicyFor(POLICY_TEMPLATE, settingsOf("customer")),
      );
      expect(securityTxt).toMatch(
        /^Contact: mailto:security@vendor\.example\.test\nContact: mailto:security@acme\.example\.test\n/,
      );
      expect(expires).toBeGreaterThanOrEqual(startedAt + 364 * DAY_MS);
      expect(expires).toBeLessThanOrEqual(Date.now() + 364 * DAY_MS);
    });

    it("writes a wrangler config whose paths resolve from its own folder", () => {
      const config = JSON.parse(readText(out, "wrangler.json"));

      expect(path.resolve(out, config.main)).toBe(
        path.join(ROOT, "worker/index.ts"),
      );
      expect(path.resolve(out, config.assets.directory)).toBe(site);
      expect(config).toMatchObject({
        name: "acme-records",
        routes: [{ pattern: "records.acme.example.test", custom_domain: true }],
        workers_dev: false,
        preview_urls: false,
        vars: { SENTRY_DSN, INSTALL_ID: "acme-records" },
      });
      expect(config.assets).not.toHaveProperty("run_worker_first");
    });
  });

  it("marks a staging install noindex, in _headers and in its epoch", () => {
    const dist = releaseBuild();
    const out = path.join(path.dirname(dist), ".install");

    const run = overlay([
      ...deployArgs("vendor"),
      "--settings-file",
      fixturePath("staging"),
      "--dist",
      dist,
      "--out",
      out,
    ]);

    expect(run.status).toBe(0);
    const headers = readText(out, "site/_headers");
    expect(headers).toContain("\n  X-Robots-Tag: noindex\n");
    expect(readText(out, "site/sw.js")).toBe(
      stampInstallEpoch(SW, installEpochFor(headers, true)),
    );
  });

  it("leaves both security files out of a demo-only install without contacts", () => {
    const dist = releaseBuild();
    const out = path.join(path.dirname(dist), ".install");

    const run = overlay([
      ...deployArgs("vendor"),
      "--settings-file",
      fixturePath("demo"),
      "--dist",
      dist,
      "--out",
      out,
    ]);

    expect(run.status).toBe(0);
    const site = path.join(out, "site");
    expect(existsSync(path.join(site, ".well-known/security.txt"))).toBe(false);
    expect(existsSync(path.join(site, ".well-known/security-policy.txt"))).toBe(
      false,
    );
    expect(readText(site, "_headers")).not.toContain("convex");
  });

  it("validates and prints with --check, and writes nothing", () => {
    const out = path.join(dir, crypto.randomUUID(), ".install");

    const run = overlay([
      "--check",
      ...deployArgs("vendor"),
      "--settings-file",
      fixturePath("demo"),
      "--dist",
      path.join(dir, "no-build-here"),
      "--out",
      out,
    ]);

    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      "convex-url=\nconvex-site-url=\nsite-url=https://records-demo.vendor.workers.dev\n",
    );
    expect(existsSync(path.dirname(out))).toBe(false);
  });

  it("reads the settings from stdin with --settings-file -", () => {
    const run = overlay(
      ["--check", ...deployArgs("vendor"), "--settings-file", "-"],
      {
        input: fixtureText("staging"),
      },
    );

    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      "convex-url=https://calm-heron-456.eu-west-1.convex.cloud\n" +
        "convex-site-url=https://calm-heron-456.eu-west-1.convex.site\n" +
        "site-url=https://records-staging.vendor.workers.dev\n",
    );
  });

  it("reads INSTALL_SETTINGS when no settings file is named", () => {
    const run = overlay(["--check", ...deployArgs("customer")], {
      env: { INSTALL_SETTINGS: fixtureText("customer") },
    });

    expect(run.status).toBe(0);
    expect(run.stdout).toContain(
      "site-url=https://records.acme.example.test\n",
    );
  });

  it("exits 1 on refused settings, with the reason, and leaves no --out", () => {
    const dist = releaseBuild();
    const out = path.join(path.dirname(dist), ".install");
    const offered = JSON.stringify({ ...fixture("customer"), demo: "offered" });

    const run = overlay(
      [
        ...deployArgs("customer"),
        "--settings-file",
        "-",
        "--dist",
        dist,
        "--out",
        out,
      ],
      { input: offered },
    );

    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain(
      'A customer install never offers the demo: set demo to "off".\n',
    );
    expect(existsSync(out)).toBe(false);
  });

  it("exits 1 on a release build it cannot pin, and leaves no --out", () => {
    const dist = releaseBuild();
    const out = path.join(path.dirname(dist), ".install");
    writeFileSync(
      path.join(dist, "_headers"),
      withoutSource(SHIPPED_HEADERS, "connect-src", "wss://*.convex.cloud"),
    );

    const run = overlay([
      ...deployArgs("customer"),
      "--settings-file",
      fixturePath("customer"),
      "--dist",
      dist,
      "--out",
      out,
    ]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      "The Content-Security-Policy's connect-src has no wss://*.convex.cloud to pin.",
    );
    expect(existsSync(out)).toBe(false);
  });

  it("refuses an unknown install kind with the usage", () => {
    const run = overlay([
      "--check",
      "--kind",
      "partner",
      "--vendor-contact",
      VENDOR_CONTACT,
    ]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Usage: node scripts/install-overlay.mjs");
  });

  // Replacing <out>/site would delete a release inside it, or copy a release
  // into its own subdirectory.
  it.each([
    ["the release as the site it replaces", "/.install/site", "/.install"],
    ["the release inside that site", "/.install/site/dist", "/.install"],
    ["the output inside the release", "/dist", "/dist/.install"],
  ])("refuses %s and leaves the release as it was", (_case, distAt, outAt) => {
    const base = path.join(dir, crypto.randomUUID());
    const dist = releaseBuild(base + distAt);
    const out = base + outAt;
    const before = filesIn(dist);

    const run = overlay([
      ...deployArgs("customer"),
      "--settings-file",
      fixturePath("customer"),
      "--dist",
      dist,
      "--out",
      out,
    ]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      `--dist (${dist}) and the site it writes (${path.join(out, "site")}) ` +
        "must not contain each other.",
    );
    expect(filesIn(dist)).toEqual(before);
    expect(readText(dist, "_headers")).toBe(SHIPPED_HEADERS);
  });

  // A pasted command with a second --kind must not downgrade a customer's
  // checks to a vendor's.
  it("refuses an option given twice", () => {
    const run = overlay([
      "--check",
      ...deployArgs("customer"),
      "--kind",
      "vendor",
      "--settings-file",
      fixturePath("customer"),
    ]);

    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("--kind is given more than once.\nUsage:");
  });

  it("exits 1 on a Sentry DSN that would open the policy, and leaves no --out", () => {
    const dist = releaseBuild();
    const out = path.join(path.dirname(dist), ".install");

    const run = overlay([
      ...deployArgs("customer", "--sentry-dsn", "https://k@*/1"),
      "--settings-file",
      fixturePath("customer"),
      "--dist",
      dist,
      "--out",
      out,
    ]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      "The install's browser config is not valid: sentryDsn:",
    );
    expect(existsSync(out)).toBe(false);
  });

  // Deploy an install passes an unset VENDOR_SENTRY_DSN as an empty value.
  it("leaves error reporting off for an empty --sentry-dsn", () => {
    const dist = releaseBuild();
    const out = path.join(path.dirname(dist), ".install");

    const run = overlay([
      ...deployArgs("customer", "--sentry-dsn", ""),
      "--settings-file",
      fixturePath("customer"),
      "--dist",
      dist,
      "--out",
      out,
    ]);

    expect(run.status).toBe(0);
    expect(readText(out, "site/_headers")).toBe(pin(settingsOf("customer")));
    expect(JSON.parse(readText(out, "wrangler.json")).vars).not.toHaveProperty(
      "SENTRY_DSN",
    );
  });

  it("refuses --sentry-dsn without a value, with the usage", () => {
    const run = overlay([
      "--check",
      ...deployArgs("customer"),
      "--settings-file",
      fixturePath("customer"),
      "--sentry-dsn",
    ]);

    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("Usage: node scripts/install-overlay.mjs");
  });
});

// The pin protects an install only if the deploy publishes the files the
// overlay wrote, never the release build it read.
describe("Deploy an install", () => {
  it("publishes the overlay's wrangler config, after the overlay wrote it", () => {
    const workflow = readText(ROOT, ".github/workflows/deploy-install.yml");
    const writeAt = workflow.indexOf("node scripts/install-overlay.mjs");
    const publishAt = workflow.indexOf(
      "wrangler deploy -c .install/wrangler.json",
    );

    expect(writeAt).toBeGreaterThan(-1);
    expect(publishAt).toBeGreaterThan(writeAt);
  });
});

function pin(
  settings: InstallSettings,
  sentryDsn?: string,
  headers = SHIPPED_HEADERS,
): string {
  return pinContentSecurityPolicy(headers, cspSourcesFor(settings, sentryDsn), {
    noindex: false,
  });
}

function sourceRefusal(source: string): string {
  return (
    `The Content-Security-Policy would allow ${JSON.stringify(source)}: ` +
    "name only exact https or wss DNS hosts."
  );
}

function stamped(headers: string, noindex: boolean): string {
  return stampInstallEpoch(SW, installEpochFor(headers, noindex));
}

function refusalOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof InstallOverlayError) return error.message;
    throw error;
  }
  throw new Error("Expected an InstallOverlayError.");
}

/** The value of the first Content-Security-Policy line of a _headers file. */
function policyOf(headers: string): string {
  const policy = headers.match(/^\s*Content-Security-Policy: (.+)$/m)?.[1];
  if (policy === undefined) throw new Error("No policy in the headers.");
  return policy;
}

/** A CSP's directives by name, each with its sources in order. */
function directivesOf(headers: string): Map<string, string[]> {
  return new Map(
    policyOf(headers)
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .map(([name, ...sources]) => [name, sources]),
  );
}

function withoutSource(
  headers: string,
  directive: string,
  source: string,
): string {
  const policy = policyOf(headers);
  const edited = policy
    .split(";")
    .map((part) =>
      part.trim().startsWith(`${directive} `)
        ? part.replace(` ${source}`, "")
        : part,
    )
    .join(";");
  return headers.replace(policy, edited);
}

function fixturePath(name: string): string {
  return path.join(FIXTURES, `${name}.json`);
}

function fixtureText(name: string): string {
  return readFileSync(fixturePath(name), "utf8");
}

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(fixtureText(name));
}

function settingsOf(name: string): InstallSettings {
  return installSettingsSchema.parse(fixture(name));
}

function readText(base: string, file: string): string {
  return readFileSync(path.join(base, file), "utf8");
}

function filesIn(base: string): string[] {
  return readdirSync(base, { recursive: true, encoding: "utf8" }).sort();
}

/** A minimal release build: the files the overlay reads, and two it copies. */
function releaseBuild(
  dist = path.join(dir, crypto.randomUUID(), "dist"),
): string {
  mkdirSync(path.join(dist, ".well-known"), { recursive: true });
  mkdirSync(path.join(dist, "assets"));
  writeFileSync(path.join(dist, "_headers"), SHIPPED_HEADERS);
  writeFileSync(path.join(dist, "sw.js"), SW);
  writeFileSync(path.join(dist, "index.html"), '<div id="root"></div>');
  writeFileSync(path.join(dist, "assets/index-Cx1.js"), "console.log(1);");
  writeFileSync(
    path.join(dist, ".well-known/security.txt"),
    SHIPPED_SECURITY_TXT,
  );
  writeFileSync(
    path.join(dist, ".well-known/security-policy.txt"),
    POLICY_TEMPLATE,
  );
  return dist;
}

function deployArgs(kind: DeployInputs["kind"], ...more: string[]): string[] {
  return ["--kind", kind, "--vendor-contact", VENDOR_CONTACT, ...more];
}

function overlay(
  args: string[],
  options: { input?: string; env?: { INSTALL_SETTINGS: string } } = {},
) {
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env };
  if (options.env === undefined) delete env.INSTALL_SETTINGS;
  return spawnSync(process.execPath, [LAUNCHER, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    input: options.input,
    env,
  });
}
