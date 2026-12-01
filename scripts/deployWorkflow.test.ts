/**
 * Responsibility: Pins the Deploy an install workflow's guards: it deploys
 *   only the newest commit on main, only the release build CI kept and
 *   checked for it, and gives secrets only to the steps that need them.
 * Layer: Test. Runs steps' shell from deploy-install.yml against throwaway
 *   git repositories, fixture builds and fake `gh` and `npx`, and reads the
 *   steps' conditions and variables; never contacts GitHub.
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
const NEWEST_STEP = "Require the newest commit on main";
const GREEN_CI_STEP = "Require green CI for a manual run";
const FIND_STEP = "Find the release build";
const CHECK_STEP = "Check the release build";
const CONVEX_STEP = "Deploy Convex";
const UPLOAD_STEP = "Upload source maps to the vendor's Sentry";
const PUBLISH_STEP = "Publish the site to Cloudflare";
const SMOKE_STEP = "Smoke check the install";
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
// `npx --no-install sentry sourcemap upload <dir> ...`: records the call and
// what the directory held.
const FAKE_NPX = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/npx-calls.log"
ls -A "$5" >> "$FAKE_DIR/npx-staged.log"
if [ -n "$FAKE_NPX_FAILS" ]; then
  echo "error: upload refused" >&2
  exit 1
fi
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
  ]) {
    writeFileSync(path.join(dir, "bin", name), script);
    chmodSync(path.join(dir, "bin", name), 0o755);
  }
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
  beforeEach(() => {
    symlinkSync(__dirname, path.join(dir, "scripts"));
  });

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

  it("only warns when the source maps were not downloaded", () => {
    rmSync(path.join(dir, "dist-sourcemaps"), { recursive: true });
    const run = runUploadStep({ SENTRY_AUTH_TOKEN: "token" });

    expect(run.status).toBe(0);
    expect(run.output).toContain("::warning::");
    expect(readLog("npx-calls.log")).toEqual([]);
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

function runUploadStep(env: NodeJS.ProcessEnv) {
  mkdirSync(path.join(dir, "runner-temp"));
  return runStep(UPLOAD_STEP, {
    DEPLOY_SHA: newest,
    RUNNER_TEMP: path.join(dir, "runner-temp"),
    ...env,
  });
}

// GitHub runs a step's `run:` script with these bash options on Linux.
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

// The lines under one of a step's keys, up to the next line indented less.
function blockUnder(name: string, key: string): string[] {
  const lines = stepLines(name);
  const start = lines.indexOf(`${STEP_KEY_INDENT}${key}`);
  if (start < 0) throw new Error(`Step "${name}" has no ${key}.`);
  const body = lines.slice(start + 1);
  const end = body.findIndex(
    (line) => line.trim() !== "" && !line.startsWith(BLOCK_INDENT),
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
