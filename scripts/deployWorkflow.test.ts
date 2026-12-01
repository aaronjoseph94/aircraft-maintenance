/**
 * Responsibility: Pins the Deploy an install workflow's guards: it deploys
 *   only the newest commit on main, only the release build CI kept and
 *   checked for it, and gives secrets only to the steps that need them.
 * Layer: Test. Runs steps' shell from deploy-install.yml against throwaway
 *   git repositories, fixture builds and fake `gh`, `npx`, `curl` and `node`,
 *   and reads the job's settings and the steps' conditions; never contacts
 *   GitHub.
 * Dependencies: vitest, git, bash, jq, scripts/check-release-build.mjs,
 *   .github/workflows/deploy-install.yml.
 *
 * The workflow itself only runs on GitHub, so this is the one place its
 * guards are exercised before a deploy depends on them. The suites that read
 * CI runs are skipped where jq is missing; CI's runner has it.
 *
 * @vitest-environment node
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const WORKFLOW = path.resolve(
  __dirname,
  "../.github/workflows/deploy-install.yml",
);
const BACKUP_STEP = "Require a backup first";
const COMMIT_STEP = "Require a commit on main";
const NEWEST_STEP = "Require the newest commit on main";
const GREEN_CI_STEP = "Require green CI for a manual run";
const FIND_STEP = "Find the release build";
const CHECK_STEP = "Check the release build";
const OVERLAY_STEP = "Write the install's files";
const CONVEX_STEP = "Deploy Convex";
const UPLOAD_STEP = "Upload source maps to the vendor's Sentry";
const PUBLISH_STEP = "Publish the site to Cloudflare";
const SMOKE_STEP = "Smoke check the install";
const SUMMARY_STEP = "Summary";
const SUPERSEDED_SKIPS = "steps.newest.outputs.superseded != 'true'";
const REPOSITORY = "example-org/example-repo";
const OTHER_SHA = "f".repeat(40);
// deploy-install.yml's layout: a step's first line, and the indentation of
// a step's keys and of the lines under them.
const STEP_START = "      - name: ";
const STEP_KEY_INDENT = " ".repeat(8);
const BLOCK_INDENT = " ".repeat(10);
const JOB_PART = "(job)";

// `gh api <url> --jq <filter>`: answers from runs.json through the real jq,
// so the workflow's own filter is what selects the runs.
const FAKE_GH = `#!/bin/sh
echo "$2" >> "$FAKE_DIR/gh-calls.log"
if [ -n "$FAKE_GH_FAILS" ]; then
  echo "HTTP 502: Bad Gateway" >&2
  exit 1
fi
exec jq -r "$4" "$FAKE_DIR/runs.json"
`;
// `npx --no-install <tool> ...`: records the call, then acts as the tool
// does for the step under test. `convex deploy` runs --cmd with the key's
// deployment's URLs (FAKE_CONVEX_URL and FAKE_CONVEX_SITE_URL), and pushes
// only if it passes.
const FAKE_NPX = String.raw`#!/usr/bin/env node
const { appendFileSync, readdirSync, readFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const dir = process.env.FAKE_DIR;
const args = process.argv.slice(2);
const [, tool, command, subcommand] = args;
appendFileSync(dir + "/npx-calls.log", args.join(" ") + "\n");
if (tool === "sentry") {
  const staged = readdirSync(args[4]).sort();
  appendFileSync(dir + "/npx-staged.log", staged.join("\n") + "\n");
  if (process.env.FAKE_NPX_FAILS) {
    console.error("error: upload refused");
    process.exit(1);
  }
} else if (tool === "convex" && command === "deploy") {
  const cmd = args[args.indexOf("--cmd") + 1];
  const env = { ...process.env };
  env[args[args.indexOf("--cmd-url-env-var-name") + 1]] = env.FAKE_CONVEX_URL;
  env.VITE_CONVEX_SITE_URL = env.FAKE_CONVEX_SITE_URL;
  if (spawnSync("sh", ["-c", cmd], { env, stdio: "inherit" }).status !== 0)
    process.exit(1);
  appendFileSync(dir + "/convex-pushed.log", "pushed\n");
} else if (tool === "wrangler" && command === "deployments" && subcommand === "status") {
  process.stdout.write(readFileSync(dir + "/deployment.txt", "utf8"));
} else {
  console.error("The fake npx has no answer for: " + args.join(" "));
  process.exit(127);
}
`;
// `curl` as the smoke check calls it: answers from site.json, keyed by
// "<Sec-Fetch-Mode, or none> <path>", with "*" for any other request.
const FAKE_CURL = String.raw`#!/usr/bin/env node
const { readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const site = JSON.parse(readFileSync(process.env.FAKE_DIR + "/site.json", "utf8"));
const at = args.indexOf("-H");
const mode = at < 0 ? "none" : args[at + 1].replace("Sec-Fetch-Mode: ", "");
const key = mode + " " + new URL(args[args.length - 1]).pathname;
const answer = site[key] || site["*"] || { status: 404 };
const status = answer.status || 200;
if (args.includes("-w")) {
  process.stdout.write(String(status));
  process.exit(0);
}
if (status >= 400 && args.some((arg) => /^-[a-zA-Z]*f/.test(arg))) {
  console.error("curl: (22) The requested URL returned error: " + status);
  process.exit(22);
}
if (args.includes("-D")) {
  const headers = Object.entries(answer.headers || {}).map((h) => h.join(": "));
  process.stdout.write(["HTTP/2 " + status, ...headers, "", ""].join("\r\n"));
}
if (!args.includes("-o")) process.stdout.write(answer.body || "");
`;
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

/** What GitHub answers for one workflow run, reduced to what the step reads. */
interface GivenRun {
  readonly path: string;
  readonly head_repository: { readonly full_name: string };
  readonly event: string;
  readonly head_branch: string;
  readonly head_sha: string;
  readonly conclusion: string | null;
}

/** One answer of the fake `curl`. */
interface Answer {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}
type Site = Record<string, Answer>;

interface CiRun {
  readonly id: number;
  readonly created_at: string;
  readonly head_sha: string;
  readonly event: string;
  readonly head_branch: string;
  readonly conclusion: string | null;
}

const jqInstalled = spawnSync("jq", ["--version"]).status === 0;

let dir: string;
let older: string;
let newest: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "deploy-workflow-"));
  mkdirSync(path.join(dir, "bin"));
  for (const [name, script] of [
    ["gh", FAKE_GH],
    ["npx", FAKE_NPX],
    ["curl", FAKE_CURL],
  ]) {
    writeFileSync(path.join(dir, "bin", name), script);
    chmodSync(path.join(dir, "bin", name), 0o755);
  }
  // Steps run scripts/*.mjs from the repository root.
  symlinkSync(__dirname, path.join(dir, "scripts"));
  git("init", "--quiet");
  older = commit("older release");
  newest = commit("newest release");
  git("update-ref", "refs/remotes/origin/main", newest);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("Deploy an install: only the newest commit on main", () => {
  it("releases the newest commit", () => {
    const run = runStep(NEWEST_STEP, { DEPLOY_SHA: newest, CALLED: "true" });

    expect(run.status).toBe(0);
    expect(stepOutput()).toBe("");
  });

  it("stops for an older commit, as a re-run of an old CI or Deploy run names", () => {
    const run = runStep(NEWEST_STEP, { DEPLOY_SHA: older, CALLED: "false" });

    expect(run.status).toBe(1);
    expect(run.output).toContain(
      `::error::Commit ${older.slice(0, 12)} is not the newest commit on main (${newest.slice(0, 12)})`,
    );
    expect(stepOutput()).toBe("");
  });

  it("lets a called run that a newer commit superseded deploy nothing, without failing", () => {
    const run = runStep(NEWEST_STEP, { DEPLOY_SHA: older, CALLED: "true" });

    expect(run.status).toBe(0);
    expect(run.output).toContain(
      `::notice::Commit ${older.slice(0, 12)} was superseded by ${newest.slice(0, 12)}`,
    );
    expect(stepOutput()).toBe("superseded=true\n");
  });

  it("skips every later step of a superseded run", () => {
    const names = stepNames();
    const later = names.slice(names.indexOf(NEWEST_STEP) + 1);

    expect(later).toEqual(
      expect.arrayContaining([CONVEX_STEP, PUBLISH_STEP, SMOKE_STEP]),
    );
    for (const name of later)
      expect(stepCondition(name), name).toContain(SUPERSEDED_SKIPS);
  });
});

describe.skipIf(!jqInstalled)(
  "Deploy an install: a manual run needs green CI",
  () => {
    it("passes when CI passed for this commit's push to main", () => {
      const run = runGreenCiStep([ciRun({})]);

      expect(run.status).toBe(0);
      expect(run.ghCalls).toEqual([
        `repos/${REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${newest}&per_page=100`,
      ]);
    });

    it.each<[string, Partial<CiRun>]>([
      ["CI failed", { conclusion: "failure" }],
      ["CI is still running", { conclusion: null }],
      ["only a pull-request run passed", { event: "pull_request" }],
      ["the green run was for another branch", { head_branch: "topic" }],
      ["the green run was for another commit", { head_sha: OTHER_SHA }],
    ])("stops when %s", (_case, difference) => {
      const result = runGreenCiStep([ciRun(difference)]);

      expect(result.status).toBe(1);
      expect(result.output).toContain(
        `::error::CI has not passed for commit ${newest.slice(0, 12)}`,
      );
    });

    it("stops when CI never ran for this commit", () => {
      expect(runGreenCiStep([]).status).toBe(1);
    });

    it("stops when the CI runs cannot be read", () => {
      const run = runGreenCiStep([ciRun({})], { FAKE_GH_FAILS: "yes" });

      expect(run.status).toBe(1);
      expect(run.output).toContain("::error::Could not read the CI runs");
    });

    it("deploys without green CI only with the emergency override, and says so", () => {
      const run = runGreenCiStep([ciRun({ conclusion: "failure" })], {
        WITHOUT_GREEN_CI: "true",
      });

      expect(run.status).toBe(0);
      expect(run.output).toContain("::warning::Emergency override");
      expect(run.ghCalls).toEqual([]);
    });
  },
);

// A caller could name any run of this repository, a fork's pull request
// included, whose build carries whatever release stamp its author wrote.
describe.skipIf(!jqInstalled)(
  "Deploy an install: the release build a caller names",
  () => {
    it("uses the caller's run once GitHub shows it is a green push of the commit to main", () => {
      const run = runGivenRun(givenRun({}));

      expect(run.status).toBe(0);
      expect(run.ghCalls).toEqual([`repos/${REPOSITORY}/actions/runs/4242`]);
      expect(stepOutput()).toBe("run_id=4242\n");
    });

    it.each<[string, Partial<GivenRun>]>([
      ["another workflow's run", { path: ".github/workflows/backup.yml" }],
      ["a fork's run", { head_repository: { full_name: "someone/fork" } }],
      ["a pull request's run", { event: "pull_request" }],
      ["a run on another branch", { head_branch: "topic" }],
      ["a run of another commit", { head_sha: OTHER_SHA }],
      ["a failed run", { conclusion: "failure" }],
      ["a run still going", { conclusion: null }],
    ])("refuses %s", (_case, difference) => {
      const run = runGivenRun(givenRun(difference));

      expect(run.status).toBe(1);
      expect(run.output).toContain(
        `::error::CI run 4242 is not a green push of commit ${newest.slice(0, 12)} to main of ${REPOSITORY}`,
      );
      expect(stepOutput()).toBe("");
    });

    // The override is a manual run's input; a caller cannot pass it.
    it("refuses a failed run even beside the emergency override", () => {
      const run = runGivenRun(givenRun({ conclusion: "failure" }), {
        WITHOUT_GREEN_CI: "true",
      });

      expect(run.status).toBe(1);
      expect(stepOutput()).toBe("");
    });

    it("refuses a run id that is not a number, without asking GitHub", () => {
      const run = runGivenRun(givenRun({}), {
        CI_RUN_ID: "4242\nrun_id=7",
      });

      expect(run.status).toBe(1);
      expect(run.output).toContain("::error::ci_run_id must be a number");
      expect(run.ghCalls).toEqual([]);
      expect(stepOutput()).toBe("");
    });

    it("stops when the run cannot be read", () => {
      const run = runGivenRun(givenRun({}), { FAKE_GH_FAILS: "yes" });

      expect(run.status).toBe(1);
      expect(run.output).toContain("::error::Could not read CI run 4242");
    });
  },
);

describe.skipIf(!jqInstalled)(
  "Deploy an install: finding the release build",
  () => {
    // Out of order, so the step cannot rely on GitHub listing newest first.
    const runs = () => [
      ciRun({ id: 11, created_at: "2026-12-01T09:00:00Z" }),
      ciRun({ id: 13, created_at: "2026-12-01T11:00:00Z" }),
      ciRun({ id: 12, created_at: "2026-12-01T10:00:00Z" }),
      ciRun({ id: 14, created_at: "2026-12-01T12:00:00Z", conclusion: null }),
      ciRun({
        id: 15,
        created_at: "2026-12-01T13:00:00Z",
        event: "pull_request",
      }),
      ciRun({ id: 16, created_at: "2026-12-01T14:00:00Z", head_branch: "x" }),
      ciRun({
        id: 17,
        created_at: "2026-12-01T15:00:00Z",
        head_sha: OTHER_SHA,
      }),
    ];

    it("picks the newest successful push run on main for the commit", () => {
      const run = runFindStep(runs());

      expect(run.status).toBe(0);
      expect(run.ghCalls).toEqual([
        `repos/${REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${newest}&per_page=100`,
      ]);
      expect(stepOutput()).toBe("run_id=13\n");
    });

    it("with the emergency override, picks the newest push run on main whatever its conclusion", () => {
      const run = runFindStep(runs(), { WITHOUT_GREEN_CI: "true" });

      expect(run.status).toBe(0);
      expect(stepOutput()).toBe("run_id=14\n");
    });

    it("stops when no green CI run on main built the commit", () => {
      const run = runFindStep(runs().filter(({ id }) => id > 13));

      expect(run.status).toBe(1);
      expect(run.output).toContain(
        `::error::No CI run on main can supply the release build of commit ${newest.slice(0, 12)}`,
      );
      expect(stepOutput()).toBe("");
    });

    it("stops when the CI runs cannot be read", () => {
      const run = runFindStep(runs(), { FAKE_GH_FAILS: "yes" });

      expect(run.status).toBe(1);
      expect(run.output).toContain("::error::Could not read the CI runs");
    });
  },
);

// Each refusal is pinned in checkReleaseBuild.test.ts; these pin what the
// step hands the script.
describe("Deploy an install: checking the release build", () => {
  it("passes the commit's own build", () => {
    writeBuild(newest);

    expect(runStep(CHECK_STEP, { DEPLOY_SHA: newest }).status).toBe(0);
  });

  // In a called run, GITHUB_SHA is the caller's commit, not the one deployed.
  it("stops on another commit's build, even one GITHUB_SHA names", () => {
    writeBuild(OTHER_SHA);
    const run = runStep(CHECK_STEP, {
      DEPLOY_SHA: newest,
      GITHUB_SHA: OTHER_SHA,
    });

    expect(run.status).toBe(1);
    expect(run.output).toContain(
      `The build is release ${OTHER_SHA}, not ${newest}.`,
    );
  });

  it("stops on a build downloaded without its hidden files", () => {
    const site = writeBuild(newest);
    rmSync(path.join(site, ".well-known"), { recursive: true });
    rmSync(path.join(site, ".assetsignore"));
    const run = runStep(CHECK_STEP, { DEPLOY_SHA: newest });

    expect(run.status).toBe(1);
    expect(run.output).toContain("The build has no .assetsignore");
    expect(run.output).toContain("The build has no .well-known/security.txt");
  });
});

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

  it("uploads each JS file beside its map, for the commit, outside the site", () => {
    const run = runUploadStep({ SENTRY_AUTH_TOKEN: "token" });
    const staged = path.join(dir, "runner-temp", "sourcemaps", "assets");

    expect(run.status).toBe(0);
    expect(readLog("npx-calls.log")).toEqual([
      `--no-install sentry sourcemap upload ${staged} --release ${newest} --no-rewrite --url-prefix ~/assets/`,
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
    // Cloudflare runs the Worker first for a navigation (review S6).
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

// GitHub reads these from the YAML; no step's shell can show them working.
describe("Deploy an install: the guards the job's settings hold", () => {
  it("runs every step's script in bash with pipefail, as these tests do", () => {
    expect(settingsUnder(jobLines(), "defaults:")).toEqual([
      "run:",
      "shell: bash",
    ]);
  });

  it("gives the token nothing by default, and the job read access only", () => {
    expect(jobLines()).toContain("permissions: {}");
    expect(settingsUnder(jobLines(), "    permissions:")).toEqual([
      "contents: read",
      "actions: read",
    ]);
  });

  it("runs one deploy of an install at a time, in a group no caller shares", () => {
    expect(settingsUnder(jobLines(), "    concurrency:")).toEqual([
      "group: deploy-${{ inputs.environment }}",
      "cancel-in-progress: false",
    ]);
  });

  it("deploys the caller's commit, treats only staging and demo as the vendor's, and counts a run as called only with a CI run", () => {
    expect(settingsUnder(jobLines(), "    env:")).toEqual([
      "DEPLOY_SHA: ${{ inputs.commit || github.sha }}",
      "INSTALL_KIND: ${{ (inputs.environment == 'staging' || inputs.environment == 'demo') && 'vendor' || 'customer' }}",
      "CALLED: ${{ inputs.ci_run_id && 'true' || 'false' }}",
    ]);
  });

  it("asks a manual customer deploy for a backup, and any manual deploy for green CI", () => {
    expect(stepCondition(BACKUP_STEP)).toBe(
      "${{ env.INSTALL_KIND == 'customer' && env.CALLED != 'true' && !inputs.backup_taken }}",
    );
    expect(stepCondition(GREEN_CI_STEP)).toBe(
      `\${{ env.CALLED != 'true' && ${SUPERSEDED_SKIPS} }}`,
    );
  });

  // With --keep-vars, a variable edited in the Cloudflare dashboard survives.
  it("publishes the Worker with the settings' variables only", () => {
    expect(partsReading("--keep-vars")).toEqual([]);
  });

  it("downloads the source maps beside the site, never into it, before the build is checked", () => {
    const names = stepNames();
    const downloads = names.filter((name) =>
      stepLines(name).some((line) =>
        line.includes("uses: actions/download-artifact@"),
      ),
    );

    expect(
      downloads.map((name) =>
        settingsUnder(stepLines(name), `${STEP_KEY_INDENT}with:`).filter(
          (setting) => /^(name|path):/.test(setting),
        ),
      ),
    ).toEqual([
      ["name: release-site", "path: dist"],
      ["name: release-sourcemaps", "path: dist-sourcemaps"],
    ]);
    for (const name of downloads)
      expect(names.indexOf(name)).toBeLessThan(names.indexOf(CHECK_STEP));
  });
});

describe("Deploy an install: a commit on main", () => {
  it("passes a commit on main", () => {
    expect(runStep(COMMIT_STEP, { DEPLOY_SHA: older }).status).toBe(0);
  });

  it("stops for a commit main does not hold", () => {
    git("checkout", "--quiet", "-b", "topic");
    const side = commit("not merged");
    const run = runStep(COMMIT_STEP, { DEPLOY_SHA: side });

    expect(run.status).toBe(1);
    expect(run.output).toContain(
      `::error::Commit ${side.slice(0, 12)} is not on main`,
    );
  });

  // Git resolves either, but the newest-commit check would read it as
  // superseded and let a called run end green, deploying nothing.
  it.each<[string, () => string]>([
    ["a short commit id", () => newest.slice(0, 12)],
    ["a branch name", () => "origin/main"],
  ])("stops for %s", (_case, commitId) => {
    const run = runStep(COMMIT_STEP, { DEPLOY_SHA: commitId() });

    expect(run.status).toBe(1);
    expect(run.output).toContain(
      "::error::The commit to deploy must be a full 40-character commit id",
    );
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

describe("Deploy an install: secrets", () => {
  // npm ci runs dependencies' install scripts, so no secret sits on the job.
  it("hands secrets only to the steps that deploy, upload or smoke-check", () => {
    expect(partsReading("secrets.")).toEqual([
      CONVEX_STEP,
      UPLOAD_STEP,
      PUBLISH_STEP,
      SMOKE_STEP,
    ]);
  });

  it.each([
    "VENDOR_SENTRY_AUTH_TOKEN",
    "VENDOR_SENTRY_ORG",
    "VENDOR_SENTRY_PROJECT",
  ])("gives %s to the source-map upload alone", (name) => {
    expect(partsReading(name)).toEqual([UPLOAD_STEP]);
  });

  // assert-convex-url.mjs reads the site URL the Convex CLI sets; one set by
  // the workflow would be read instead if the CLI ever set another name.
  it("gives the Convex deploy no Sentry credentials and no site URL", () => {
    const names = stepEnvNames(CONVEX_STEP);

    expect(names).toContain("CONVEX_DEPLOY_KEY");
    expect(names.filter((name) => name.startsWith("SENTRY_"))).toEqual([]);
    expect(readFileSync(WORKFLOW, "utf8")).not.toMatch(
      /^\s*(VITE_)?CONVEX_SITE_URL:/m,
    );
  });
});

function ciRun(overrides: Partial<CiRun>): CiRun {
  return {
    id: 1,
    created_at: "2026-12-01T08:00:00Z",
    head_sha: newest,
    event: "push",
    head_branch: "main",
    conclusion: "success",
    ...overrides,
  };
}

function givenRun(overrides: Partial<GivenRun>): GivenRun {
  return {
    path: ".github/workflows/ci.yml",
    head_repository: { full_name: REPOSITORY },
    event: "push",
    head_branch: "main",
    head_sha: newest,
    conclusion: "success",
    ...overrides,
  };
}

function runGreenCiStep(runs: readonly CiRun[], env: NodeJS.ProcessEnv = {}) {
  return runAgainstGitHub(GREEN_CI_STEP, { workflow_runs: runs }, env);
}

function runFindStep(runs: readonly CiRun[], env: NodeJS.ProcessEnv = {}) {
  const answer = { workflow_runs: runs };
  return runAgainstGitHub(FIND_STEP, answer, { CI_RUN_ID: "", ...env });
}

function runGivenRun(run: GivenRun, env: NodeJS.ProcessEnv = {}) {
  return runAgainstGitHub(FIND_STEP, run, { CI_RUN_ID: "4242", ...env });
}

// The fake `gh` answers every call with this JSON.
function runAgainstGitHub(
  name: string,
  answer: object,
  env: NodeJS.ProcessEnv,
) {
  writeFileSync(path.join(dir, "runs.json"), JSON.stringify(answer));
  const run = runStep(name, {
    DEPLOY_SHA: newest,
    GITHUB_REPOSITORY: REPOSITORY,
    WITHOUT_GREEN_CI: "false",
    ...env,
  });
  return { ...run, ghCalls: readLog("gh-calls.log") };
}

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

// deploy-install.yml sets `shell: bash`, which GitHub runs with these options.
function runStep(name: string, env: NodeJS.ProcessEnv) {
  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", stepScript(name)],
    {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: `${path.join(dir, "bin")}${path.delimiter}${process.env.PATH}`,
        FAKE_DIR: dir,
        GITHUB_OUTPUT: path.join(dir, "github-output"),
        ...env,
      },
    },
  );
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** What the steps run so far wrote to `$GITHUB_OUTPUT`. */
function stepOutput(): string {
  const file = path.join(dir, "github-output");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function readLog(name: string): string[] {
  const file = path.join(dir, name);
  const text = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  return text === "" ? [] : text.split("\n");
}

/**
 * A release build in `dist/` that check-release-build.mjs passes: stamped,
 * with its hidden files and error-reporting chunk, and no maps.
 */
function writeBuild(release: string): string {
  const site = path.join(dir, "dist");
  mkdirSync(path.join(site, ".well-known"), { recursive: true });
  mkdirSync(path.join(site, "assets"));
  writeFileSync(path.join(site, "index.html"), page(release));
  writeFileSync(path.join(site, ".assetsignore"), "SOURCE.md\n");
  writeFileSync(path.join(site, ".well-known", "security.txt"), "Contact: x\n");
  writeFileSync(path.join(site, "assets", "index-abc.js"), "app();\n");
  writeFileSync(path.join(site, "assets", "sentry-abc.js"), "report();\n");
  writeFileSync(path.join(site, "sw.js"), "precache();\n");
  return site;
}

// vite.config.ts stamps the release into the page this way.
function page(release: string): string {
  return `<html><head>\n  <meta name="release" content="${release}" />\n</head></html>\n`;
}

function filesUnder(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" });
}

/**
 * deploy-install.yml's steps in order, each with its lines. The lines before
 * the first step (the triggers and the job's settings) are the job's part.
 */
function workflowParts(): { name: string; lines: string[] }[] {
  const parts = [{ name: JOB_PART, lines: [] as string[] }];
  for (const line of readFileSync(WORKFLOW, "utf8").split("\n")) {
    if (line.startsWith(STEP_START))
      parts.push({ name: line.slice(STEP_START.length), lines: [] });
    parts[parts.length - 1].lines.push(line);
  }
  return parts;
}

function stepNames(): string[] {
  return workflowParts()
    .slice(1)
    .map(({ name }) => name);
}

function stepLines(name: string): string[] {
  const step = workflowParts().find((part) => part.name === name);
  if (step === undefined || name === JOB_PART)
    throw new Error(`deploy-install.yml has no step "${name}".`);
  return step.lines;
}

// The lines before the first step: the triggers and the job's settings.
function jobLines(): string[] {
  return workflowParts()[0].lines;
}

// The settings under a key, trimmed, without blank lines or comments.
function settingsUnder(lines: readonly string[], key: string): string[] {
  return linesUnder(lines, key)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

// The parts whose lines, comments aside, mention the text.
function partsReading(text: string): string[] {
  return workflowParts()
    .filter(({ lines }) =>
      lines.some((line) => !line.trim().startsWith("#") && line.includes(text)),
    )
    .map(({ name }) => name);
}

function stepCondition(name: string): string {
  const prefix = `${STEP_KEY_INDENT}if: `;
  const line = stepLines(name).find((text) => text.startsWith(prefix));
  return line?.slice(prefix.length) ?? "";
}

/** One step's `run: |` script, without its indentation. */
function stepScript(name: string): string {
  return blockUnder(name, "run: |")
    .map((line) => line.slice(BLOCK_INDENT.length))
    .join("\n");
}

function stepEnvNames(name: string): string[] {
  return blockUnder(name, "env:")
    .map((line) => /^ {10}([A-Z][A-Z0-9_]*):/.exec(line)?.[1])
    .filter((key): key is string => key !== undefined);
}

function blockUnder(name: string, key: string): string[] {
  return linesUnder(stepLines(name), `${STEP_KEY_INDENT}${key}`);
}

// The lines under a key line, up to the next line indented no deeper.
function linesUnder(lines: readonly string[], key: string): string[] {
  const start = lines.indexOf(key);
  if (start < 0) throw new Error(`deploy-install.yml has no "${key.trim()}".`);
  const inner = " ".repeat(key.search(/\S/) + 2);
  const body = lines.slice(start + 1);
  const end = body.findIndex(
    (line) => line.trim() !== "" && !line.startsWith(inner),
  );
  return body.slice(0, end < 0 ? body.length : end);
}

function commit(message: string): string {
  git("commit", "--quiet", "--allow-empty", "-m", message);
  return git("rev-parse", "HEAD").trim();
}

function git(...args: string[]): string {
  const result = spawnSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.test", ...args],
    {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" },
    },
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}
