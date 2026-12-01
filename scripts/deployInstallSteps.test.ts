/**
 * Responsibility: Pins what Deploy an install's deploy steps do: the Convex
 *   deploy's key checks, the overlay's inputs, the source-map upload, the
 *   smoke check and the Summary.
 * Layer: Test. Runs the steps' scripts against a throwaway repository and
 *   fake `npx`, `curl` and `node`; never contacts Convex, Cloudflare or
 *   Sentry.
 * Dependencies: vitest, scripts/deployWorkflowHarness.ts,
 *   scripts/assert-convex-url.mjs.
 *
 * The guards that decide whether to deploy: deployWorkflow.test.ts.
 *
 * @vitest-environment node
 */
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  OTHER_SHA,
  STEP_NAMES,
  dir,
  newest,
  older,
  page,
  readLog,
  runStep,
  stepOutput,
  setUpDeployRepository,
  writeBuild,
} from "./deployWorkflowHarness";

const { OVERLAY_STEP, CONVEX_STEP, UPLOAD_STEP, SMOKE_STEP, SUMMARY_STEP } =
  STEP_NAMES;
const CONVEX_URL = "https://happy-otter-123.convex.cloud";
const SITE_URL = "https://records.acme.example.test";
// public/_headers' policy for the app's pages, and the Worker's own.
const SHELL_HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
};
const WORKER_HEADERS = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};
const DEPLOYER = "deployer@vendor.example.test";
const KEY_SECRET = "s3cret-part-of-the-key";
const VENDOR_CONTACT = "mailto:security@vendor.example.test";
const SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
// What install-overlay.mjs prints for a customer install.
const OVERLAY_LINES = `convex-url=${CONVEX_URL}\nconvex-site-url=https://happy-otter-123.convex.site\nsite-url=https://records.acme.example.test\n`;
// `node scripts/install-overlay.mjs ...`: records the call and prints the
// overlay's three lines.
const FAKE_NODE = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/node-calls.log"
printf '%s' '${OVERLAY_LINES}'
`;

/** One answer of the fake `curl`. */
interface Answer {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}
type Site = Record<string, Answer>;

setUpDeployRepository();

describe("Deploy an install: source maps for the vendor's Sentry", () => {
  beforeEach(() => {
    writeBuild(newest);
    const maps = path.join(dir, "dist-sourcemaps", "assets");
    mkdirSync(maps, { recursive: true });
    writeFileSync(path.join(maps, "index-abc.js.map"), "{}");
  });

  it("uploads nothing without the vendor's token, and says so", () => {
    const run = runUploadStep({ SENTRY_AUTH_TOKEN: "" });

    expect(run.status).toBe(0);
    expect(run.output).toContain("::notice::");
    expect(readLog("npx-calls.log")).toEqual([]);
  });

  // No --no-rewrite: with it, the CLI uploads every file without the debug
  // ID the build stamped on it, and only the release then matches the maps.
  it("uploads each JS file beside its map, for the commit, outside the site", () => {
    const run = runUploadStep({ SENTRY_AUTH_TOKEN: "token" });
    const staged = path.join(dir, "runner-temp", "sourcemaps", "assets");

    expect(run.status).toBe(0);
    expect(readLog("npx-calls.log")).toEqual([
      `--no-install sentry sourcemap upload ${staged} --release ${newest} --url-prefix ~/assets/`,
    ]);
    expect(readLog("npx-staged.log")).toEqual([
      "index-abc.js",
      "index-abc.js.map",
      "sentry-abc.js",
    ]);
    expect(filesUnder(path.join(dir, "dist"))).not.toContainEqual(
      expect.stringMatching(/\.map$/),
    );
  });

  it("only warns when the upload fails", () => {
    const run = runUploadStep({
      SENTRY_AUTH_TOKEN: "token",
      FAKE_NPX_FAILS: "yes",
    });

    expect(run.status).toBe(0);
    expect(run.output).toContain("::warning::");
  });

  it("only warns when the source maps were not downloaded, and says so", () => {
    rmSync(path.join(dir, "dist-sourcemaps"), { recursive: true });
    const run = runUploadStep({
      SENTRY_AUTH_TOKEN: "token",
      MAPS_DOWNLOAD: "failure",
    });

    expect(run.status).toBe(0);
    expect(run.output).toContain("::warning::");
    expect(run.output).toContain("(source-map download: failure)");
    expect(readLog("npx-calls.log")).toEqual([]);
  });
});

// The guards that keep an install's site off another install's backend.
describe("Deploy an install: the Convex deploy", () => {
  it("deploys with a production key for the deployment the settings name", () => {
    const run = runConvexStep(`prod:happy-otter-123|${KEY_SECRET}`, CONVEX_URL);

    expect(run.status).toBe(0);
    expect(readLog("npx-calls.log")).toEqual([
      "--no-install convex deploy --cmd node scripts/assert-convex-url.mjs --cmd-url-env-var-name CONVEX_URL",
    ]);
    expect(readLog("convex-pushed.log")).toEqual(["pushed"]);
  });

  it.each([
    [
      "a development key",
      `dev:happy-otter-123|${KEY_SECRET}`,
      "::error::CONVEX_DEPLOY_KEY must be a production deploy key",
    ],
    [
      "another deployment's key",
      `prod:calm-fox-9|${KEY_SECRET}`,
      "The deploy key's deployment is calm-fox-9, but INSTALL_SETTINGS names",
    ],
  ])("refuses %s before running convex", (_case, key, problem) => {
    const run = runConvexStep(key, CONVEX_URL);

    expect(run.status).toBe(1);
    expect(run.output).toContain(problem);
    expect(run.output).not.toContain(KEY_SECRET);
    expect(readLog("npx-calls.log")).toEqual([]);
  });

  // Only convex deploy knows which deployment a custom domain belongs to.
  it("refuses, before anything is pushed, a deployment the settings' custom domain does not name", () => {
    const run = runConvexStep(
      `prod:calm-fox-9|${KEY_SECRET}`,
      "https://records-api.acme.example.test",
    );

    expect(run.status).toBe(1);
    expect(run.output).toContain(
      "If https://records-api.acme.example.test is a custom domain",
    );
    expect(run.output).not.toContain(KEY_SECRET);
    expect(readLog("convex-pushed.log")).toEqual([]);
  });
});

describe("Deploy an install: the smoke check", () => {
  it("passes an install that serves this release, its backend and the Worker's paths", () => {
    const run = runSmokeStep(goodSite());

    expect(run.output).not.toContain("::");
    expect(run.status).toBe(0);
    expect(stepOutput()).toBe("");
  });

  it("passes a demo-only install, whose config names no backend", () => {
    const site = goodSite();
    site["cors /config.json"] = configAnswer({ schemaVersion: 1 });

    expect(runSmokeStep(site, { EXPECTED_CONVEX_URL: "" }).status).toBe(0);
  });

  it.each<[string, (site: Site) => void, string]>([
    [
      "/config.json names another backend",
      (site) => {
        site["cors /config.json"] = configAnswer({
          convexUrl: "https://calm-fox-9.convex.cloud",
        });
      },
      `/config.json does not name ${CONVEX_URL}`,
    ],
    // A navigation to /config.json must get the app shell: this stands in
    // for the Worker answering it.
    [
      "a navigation to /config.json reaches the Worker",
      (site) => {
        site["navigate /config.json"] = site["cors /config.json"];
      },
      'GET /config.json (navigate) has no "content-type: text/html" header.',
    ],
    [
      "the manifest comes from the static site",
      (site) => {
        site["cors /manifest.webmanifest"] = site["navigate /"];
      },
      "GET /manifest.webmanifest (cors) has no",
    ],
    [
      "the icon carries the page's policy",
      (site) => {
        site["no-cors /icons/192.png"] = {
          headers: { "content-type": "image/png", ...SHELL_HEADERS },
        };
      },
      `GET /icons/192.png (no-cors) has no "content-security-policy: default-src 'none'" header.`,
    ],
    // As another account's site would, if the publish had gone there.
    [
      "the site serves another release",
      (site) => {
        site["navigate /"] = shellAnswer(OTHER_SHA);
      },
      `${SITE_URL} is not release `,
    ],
  ])("fails when %s", (_case, spoil, problem) => {
    const site = goodSite();
    spoil(site);
    const run = runSmokeStep(site);

    expect(run.status).toBe(1);
    expect(run.output).toContain(`::error::${problem}`);
  });

  it("fails when the active deployment is not this commit's", () => {
    const run = runSmokeStep(goodSite(), {}, older.slice(0, 12));

    expect(run.status).toBe(1);
    expect(run.output).toContain(
      `::error::The active Cloudflare deployment does not carry tag ${newest.slice(0, 12)}.`,
    );
  });

  // CONSTRAINTS.md §6: wrangler's listing names who deployed.
  it.each([
    ["carries", true],
    ["lacks", false],
  ])(
    "never prints the deploying account's email when the deployment %s the tag",
    (_case, current) => {
      const tag = (current ? newest : older).slice(0, 12);

      expect(runSmokeStep(goodSite(), {}, tag).output).not.toContain(DEPLOYER);
    },
  );

  it("only warns, and records that it skipped, when Cloudflare answers this runner 403", () => {
    const run = runSmokeStep({ "*": { status: 403 } });

    expect(run.status).toBe(0);
    expect(run.output).toContain(`::warning::${SITE_URL} returned 403`);
    expect(stepOutput()).toBe("public-checks=skipped\n");
  });
});

describe("Deploy an install: writing the install's files", () => {
  it("hands the overlay the job's install kind and the vendor's names", () => {
    const run = runOverlayStep("customer", SENTRY_DSN);

    expect(run.status).toBe(0);
    expect(run.output).not.toContain("::warning::");
    expect(readLog("node-calls.log")).toEqual([
      `scripts/install-overlay.mjs --kind customer --vendor-contact ${VENDOR_CONTACT} --sentry-dsn ${SENTRY_DSN}`,
    ]);
    expect(stepOutput()).toBe(OVERLAY_LINES);
  });

  // An unset repository variable would stop every install's error reports.
  it("warns, and tells the Summary, when VENDOR_SENTRY_DSN is empty", () => {
    const run = runOverlayStep("vendor", "");

    expect(run.status).toBe(0);
    expect(run.output).toContain(
      "::warning::Error reporting is off: VENDOR_SENTRY_DSN is empty.",
    );
    expect(stepOutput()).toBe(`error-reporting=off\n${OVERLAY_LINES}`);
  });
});

describe("Deploy an install: the Summary", () => {
  it("says when error reporting is off and when the public checks were skipped", () => {
    const summary = runSummaryStep({
      ERROR_REPORTING: "off",
      PUBLIC_CHECKS: "skipped",
    });

    expect(summary).toContain(
      "- Error reporting is off: VENDOR_SENTRY_DSN is empty.",
    );
    expect(summary).toContain("- The public checks were skipped:");
  });

  it("says neither otherwise", () => {
    const summary = runSummaryStep({ ERROR_REPORTING: "", PUBLIC_CHECKS: "" });

    expect(summary).toContain(`### Deploy ${newest.slice(0, 12)} to staging`);
    expect(summary).not.toContain("Error reporting is off");
    expect(summary).not.toContain("public checks were skipped");
  });
});

// A fake `node` ahead of the real one, for this step's script only.
function runOverlayStep(kind: string, sentryDsn: string) {
  const bin = path.join(dir, "node-bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "node"), FAKE_NODE);
  chmodSync(path.join(bin, "node"), 0o755);
  return runStep(OVERLAY_STEP, {
    PATH: [bin, path.join(dir, "bin"), process.env.PATH].join(path.delimiter),
    INSTALL_KIND: kind,
    VENDOR_SECURITY_CONTACT: VENDOR_CONTACT,
    VENDOR_SENTRY_DSN: sentryDsn,
  });
}

function runSummaryStep(env: NodeJS.ProcessEnv): string {
  const summary = path.join(dir, "summary.md");
  const run = runStep(SUMMARY_STEP, {
    GITHUB_STEP_SUMMARY: summary,
    DEPLOY_SHA: newest,
    DEPLOY_ENVIRONMENT: "staging",
    JOB_STATUS: "success",
    ...env,
  });
  expect(run.status).toBe(0);
  return readFileSync(summary, "utf8");
}

// The deployment `convex deploy` reaches with the key: named in the key.
function runConvexStep(key: string, expectedUrl: string) {
  const name = key.slice(key.indexOf(":") + 1, key.indexOf("|"));
  return runStep(CONVEX_STEP, {
    CONVEX_DEPLOY_KEY: key,
    EXPECTED_CONVEX_URL: expectedUrl,
    EXPECTED_CONVEX_SITE_URL: expectedUrl.replace(
      ".convex.cloud",
      ".convex.site",
    ),
    FAKE_CONVEX_URL: `https://${name}.convex.cloud`,
    FAKE_CONVEX_SITE_URL: `https://${name}.convex.site`,
  });
}

function runSmokeStep(
  site: Site,
  env: NodeJS.ProcessEnv = {},
  activeTag = newest.slice(0, 12),
) {
  writeFileSync(path.join(dir, "site.json"), JSON.stringify(site));
  writeFileSync(
    path.join(dir, "deployment.txt"),
    [
      "Created:     2026-12-01T19:00:00.000Z",
      `Author:      ${DEPLOYER}`,
      "Source:      Upload",
      "Version(s):  (100%) 0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
      `                 Tag:  ${activeTag}`,
      "",
    ].join("\n"),
  );
  return runStep(SMOKE_STEP, {
    DEPLOY_SHA: newest,
    SITE_URL,
    EXPECTED_CONVEX_URL: CONVEX_URL,
    ...env,
  });
}

// What a correctly deployed install answers, by Sec-Fetch-Mode and path.
function goodSite(): Site {
  const shell = shellAnswer(newest);
  return {
    "none /": shell,
    "navigate /": shell,
    "navigate /work-orders": shell,
    "navigate /config.json": shell,
    "cors /config.json": configAnswer({
      schemaVersion: 1,
      convexUrl: CONVEX_URL,
    }),
    "cors /manifest.webmanifest": {
      headers: {
        "content-type": "application/manifest+json",
        ...WORKER_HEADERS,
      },
    },
    "no-cors /icons/192.png": {
      headers: { "content-type": "image/png", ...WORKER_HEADERS },
    },
  };
}

function shellAnswer(release: string): Answer {
  return {
    headers: { "content-type": "text/html", ...SHELL_HEADERS },
    body: `${page(release)}<div id="root"></div>\n`,
  };
}

function configAnswer(config: object): Answer {
  return {
    headers: { "content-type": "application/json", ...WORKER_HEADERS },
    body: JSON.stringify(config),
  };
}

function runUploadStep(env: NodeJS.ProcessEnv) {
  mkdirSync(path.join(dir, "runner-temp"));
  return runStep(UPLOAD_STEP, {
    DEPLOY_SHA: newest,
    RUNNER_TEMP: path.join(dir, "runner-temp"),
    MAPS_DOWNLOAD: "success",
    ...env,
  });
}

function filesUnder(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" });
}
