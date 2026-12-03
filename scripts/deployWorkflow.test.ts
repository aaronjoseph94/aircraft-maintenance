/**
 * Responsibility: Pins the Deploy an install workflow's guards: it deploys
 *   only the newest commit on main, only the release build CI kept and
 *   checked for it, and gives secrets only to the steps that need them.
 * Layer: Test. Runs guard steps against a throwaway repository and fake
 *   `gh`, and reads the job's settings and the steps' conditions; never
 *   contacts GitHub.
 * Dependencies: vitest, scripts/deployWorkflowHarness.ts,
 *   tests/fixtures/workflowFile.ts, scripts/check-release-build.mjs,
 *   scripts/legal-launch-gate.mjs, src/domain/legalTemplates.ts.
 *
 * The suites that read CI runs are skipped where jq is missing; CI's runner
 * has it. The deploy steps themselves: deployInstallSteps.test.ts.
 *
 * @vitest-environment node
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  OTHER_SHA,
  STEP_KEY_INDENT,
  STEP_NAMES,
  WORKFLOW,
  commit,
  dir,
  git,
  jobLines,
  jqInstalled,
  newest,
  older,
  partsReading,
  readLog,
  runStep,
  settingsUnder,
  stepCondition,
  stepEnvNames,
  stepLines,
  stepNames,
  stepOutput,
  setUpDeployRepository,
  writeBuild,
} from "./deployWorkflowHarness";
import {
  legalLaunchProblems,
  VENDOR_LEGAL_FACTS,
} from "../src/domain/legalTemplates";
import { readWorkflow, secretReach } from "../tests/fixtures/workflowFile";

const {
  BACKUP_STEP,
  CHECKOUT_STEP,
  COMMIT_STEP,
  NEWEST_STEP,
  GREEN_CI_STEP,
  FIND_STEP,
  MAPS_STEP,
  CHECK_STEP,
  LEGAL_GATE_STEP,
  OVERLAY_STEP,
  CONVEX_STEP,
  UPLOAD_STEP,
  PUBLISH_STEP,
  SMOKE_STEP,
  SUMMARY_STEP,
} = STEP_NAMES;
const SUPERSEDED_SKIPS = "steps.newest.outputs.superseded != 'true'";
// The steps whose condition is not exactly "not superseded"; "" means none,
// so the step always runs.
const OWN_CONDITIONS: Readonly<Record<string, string>> = {
  [BACKUP_STEP]:
    "${{ env.INSTALL_KIND == 'customer' && env.CALLED != 'true' && !inputs.backup_taken }}",
  [CHECKOUT_STEP]: "",
  [COMMIT_STEP]: "",
  [NEWEST_STEP]: "",
  [GREEN_CI_STEP]: `\${{ env.CALLED != 'true' && ${SUPERSEDED_SKIPS} }}`,
  [LEGAL_GATE_STEP]: `\${{ env.INSTALL_KIND == 'customer' && ${SUPERSEDED_SKIPS} }}`,
  [CONVEX_STEP]: `\${{ ${SUPERSEDED_SKIPS} && steps.overlay.outputs.convex-url != '' }}`,
  [SUMMARY_STEP]: `\${{ always() && ${SUPERSEDED_SKIPS} }}`,
};
// Shared with First-time setup, whose gate runs the same script.
const GATE_REFUSAL =
  "::error::A customer install is neither set up nor deployed until a lawyer has approved the error-report wording in its privacy notice and the facts it names are settled (docs/error-reports.md). This run stopped before changing the install.";
const REPOSITORY = "example-org/example-repo";
const WORKFLOW_FILE = path.basename(WORKFLOW);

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

/** One build a CI run kept, as GitHub lists the run's artifacts. */
interface KeptBuild {
  readonly name: string;
  readonly expired: boolean;
}
/** A run's kept builds; null when GitHub cannot list them. */
type KeptBuilds = readonly KeptBuild[] | null;
type GitHubRun = ReturnType<typeof runAgainstGitHub>;

// What a green push run of ci.yml keeps.
const KEPT_BY_CI: KeptBuilds = [
  { name: "release-site", expired: false },
  { name: "release-sourcemaps", expired: false },
];

setUpDeployRepository();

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
      expect(run.ghCalls).toEqual([
        `repos/${REPOSITORY}/actions/runs/4242`,
        `repos/${REPOSITORY}/actions/runs/4242/artifacts?name=release-site`,
      ]);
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
        `repos/${REPOSITORY}/actions/runs/13/artifacts?name=release-site`,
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

// GitHub deletes a kept build after ci.yml's retention, and download-artifact
// then fails with a bare "artifact not found".
describe.skipIf(!jqInstalled)(
  "Deploy an install: a release build GitHub no longer keeps",
  () => {
    const findWays: [string, (kept: KeptBuilds) => GitHubRun][] = [
      ["a caller names", (kept) => runGivenRun(givenRun({}), {}, kept)],
      ["a manual run finds", (kept) => runFindStep([ciRun({})], {}, kept)],
    ];

    it.each(findWays)(
      "stops, saying what to do, when the build %s has expired",
      (_way, find) => {
        const run = find([
          { name: "release-site", expired: true },
          { name: "playwright-report", expired: false },
        ]);

        expect(run.status).toBe(1);
        expect(run.output).toContain(
          `::error::The release build for ${newest.slice(0, 12)} has expired; push a commit to main so CI builds it again.`,
        );
        expect(stepOutput()).toBe("");
      },
    );

    // An emergency deploy can pick a run that failed before it kept one.
    it.each(findWays)(
      "stops when the run %s kept no release build",
      (_way, find) => {
        const run = find([{ name: "release-sourcemaps", expired: false }]);

        expect(run.status).toBe(1);
        expect(run.output).toContain(
          `kept no release build of ${newest.slice(0, 12)}, so nothing was deployed.`,
        );
        expect(stepOutput()).toBe("");
      },
    );

    it("stops when GitHub cannot list the run's kept builds", () => {
      const run = runFindStep([ciRun({})], {}, null);

      expect(run.status).toBe(1);
      expect(run.output).toContain(
        "::error::Could not read the kept builds of CI run 1",
      );
      expect(stepOutput()).toBe("");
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

  // An `if: false`, an `always()` or an inverted test would switch a guard off.
  it("runs each step under exactly its own condition", () => {
    const names = stepNames();
    const expected = names.map(
      (name) => OWN_CONDITIONS[name] ?? `\${{ ${SUPERSEDED_SKIPS} }}`,
    );

    expect(names.map(stepCondition)).toEqual(expected);
  });

  it("lets only the source-map download fail without stopping the deploy", () => {
    expect(partsReading("continue-on-error:")).toEqual([MAPS_STEP]);
  });

  // An output read through an id no earlier step sets reads as "".
  it("reads only the outputs of earlier steps, by ids they set", () => {
    const names = stepNames();
    const ids = names.map(stepId);

    for (const [at, name] of names.entries())
      for (const id of outputsRead(name))
        expect(ids.slice(0, at), `${name} reads steps.${id}`).toContain(id);
    expect(ids.filter(Boolean)).toEqual([
      "newest",
      "release",
      "maps",
      "overlay",
      "smoke",
    ]);
  });

  it("deploys under the install's own environment, whose rules and secrets apply", () => {
    expect(jobLines()).toContain("    environment: ${{ inputs.environment }}");
  });

  // npm ci runs dependencies' install scripts in the checkout.
  it("keeps the checkout's token out of the repository", () => {
    expect(
      settingsUnder(stepLines(CHECKOUT_STEP), `${STEP_KEY_INDENT}with:`),
    ).toContain("persist-credentials: false");
  });

  // An install environment cannot shadow a name it is never given.
  it.each(["vars.VENDOR_SENTRY_DSN", "vars.VENDOR_SECURITY_CONTACT"])(
    "reads %s in the overlay step alone",
    (name) => {
      expect(partsReading(name)).toEqual([OVERLAY_STEP]);
    },
  );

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

// Every customer's privacy notice shows the vendor's error-report paragraph.
describe("Deploy an install: the legal launch gate", () => {
  it("refuses a customer release until the error-report wording is approved, and never stops a vendor one", () => {
    const names = stepNames();

    expect(stepCondition(LEGAL_GATE_STEP)).toBe(
      `\${{ env.INSTALL_KIND == 'customer' && ${SUPERSEDED_SKIPS} }}`,
    );
    expect(names.indexOf(LEGAL_GATE_STEP)).toBe(
      names.indexOf(OVERLAY_STEP) - 1,
    );
  });

  // The gate bundles TypeScript with esbuild, which npm ci installs.
  it("runs after the dependencies are installed, with no variables of its own", () => {
    const names = stepNames();

    expect(names.indexOf(LEGAL_GATE_STEP)).toBeGreaterThan(
      names.indexOf("Install dependencies"),
    );
    expect(() => stepEnvNames(LEGAL_GATE_STEP)).toThrow(/has no "env:"/);
  });

  it("stops the deploy and names each problem while the shipped facts have any", () => {
    const problems = legalLaunchProblems(VENDOR_LEGAL_FACTS);
    const run = runStep(LEGAL_GATE_STEP, {});

    expect(run.status).toBe(problems.length ? 1 : 0);
    for (const problem of problems) expect(run.output).toContain(problem);
    if (problems.length) expect(run.output).toContain(GATE_REFUSAL);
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

describe("Deploy an install: secrets", () => {
  // npm ci runs dependencies' install scripts, so no secret sits on the job.
  // Any form counts: secrets.NAME, secrets['NAME'], or toJSON(secrets).
  it("hands each secret only to the steps that deploy, upload or smoke-check", () => {
    expect(secretReach(readWorkflow(WORKFLOW_FILE))).toEqual({
      CONVEX_DEPLOY_KEY: [CONVEX_STEP],
      VENDOR_SENTRY_AUTH_TOKEN: [UPLOAD_STEP],
      CLOUDFLARE_API_TOKEN: [PUBLISH_STEP, SMOKE_STEP],
      CLOUDFLARE_ACCOUNT_ID: [PUBLISH_STEP, SMOKE_STEP],
    });
  });

  it.each(["vars.VENDOR_SENTRY_ORG", "vars.VENDOR_SENTRY_PROJECT"])(
    "gives %s to the source-map upload alone",
    (name) => {
      expect(partsReading(name)).toEqual([UPLOAD_STEP]);
    },
  );

  // A called run sees only the secrets its caller passes by name, an
  // environment-only one included, and GitHub refuses a passed one that is
  // not declared here. Every install publishes; a demo-only one has no Convex.
  it("declares every secret it reads, so a caller can pass each by name", () => {
    const read = Object.keys(secretReach(readWorkflow(WORKFLOW_FILE)));

    expect(settingsUnder(jobLines(), "    secrets:")).toEqual([
      "CONVEX_DEPLOY_KEY:",
      "required: false",
      "VENDOR_SENTRY_AUTH_TOKEN:",
      "required: false",
      "CLOUDFLARE_API_TOKEN:",
      "required: true",
      "CLOUDFLARE_ACCOUNT_ID:",
      "required: true",
    ]);
    expect(read).toEqual([
      "CONVEX_DEPLOY_KEY",
      "VENDOR_SENTRY_AUTH_TOKEN",
      "CLOUDFLARE_API_TOKEN",
      "CLOUDFLARE_ACCOUNT_ID",
    ]);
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

// The `id:` a step sets, or "" when it sets none.
function stepId(name: string): string {
  const prefix = `${STEP_KEY_INDENT}id: `;
  const line = stepLines(name).find((text) => text.startsWith(prefix));
  return line?.slice(prefix.length) ?? "";
}

// The ids of the steps whose outputs a step reads, comments aside.
function outputsRead(name: string): string[] {
  const code = stepLines(name).filter((line) => !line.trim().startsWith("#"));
  const reads = code.join("\n").matchAll(/steps\.([\w-]+)\./g);
  return [...reads].map((read) => read[1]);
}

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

function runFindStep(
  runs: readonly CiRun[],
  env: NodeJS.ProcessEnv = {},
  kept: KeptBuilds = KEPT_BY_CI,
) {
  const answer = { workflow_runs: runs };
  return runAgainstGitHub(FIND_STEP, answer, { CI_RUN_ID: "", ...env }, kept);
}

function runGivenRun(
  run: GivenRun,
  env: NodeJS.ProcessEnv = {},
  kept: KeptBuilds = KEPT_BY_CI,
) {
  const given = { CI_RUN_ID: "4242", ...env };
  return runAgainstGitHub(FIND_STEP, run, given, kept);
}

// The fake `gh` answers a run's artifact list with `kept`, and every other
// call with `answer`.
function runAgainstGitHub(
  name: string,
  answer: object,
  env: NodeJS.ProcessEnv,
  kept: KeptBuilds = KEPT_BY_CI,
) {
  writeFileSync(path.join(dir, "runs.json"), JSON.stringify(answer));
  if (kept !== null)
    writeFileSync(
      path.join(dir, "artifacts.json"),
      JSON.stringify({ total_count: kept.length, artifacts: kept }),
    );
  const run = runStep(name, {
    DEPLOY_SHA: newest,
    GITHUB_REPOSITORY: REPOSITORY,
    WITHOUT_GREEN_CI: "false",
    ...env,
  });
  return { ...run, ghCalls: readLog("gh-calls.log") };
}
