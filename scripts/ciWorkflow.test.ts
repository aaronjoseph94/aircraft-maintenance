/**
 * Responsibility: Pins CI's half of the release path: the one build it
 *   checks, tests and keeps, under the names and folders a deploy downloads,
 *   and the Worker bundled as a deploy bundles it.
 * Layer: Test. Reads ci.yml, deploy-install.yml and playwright.config.ts as
 *   text; never contacts GitHub.
 * Dependencies: vitest, node:fs, tests/fixtures/workflowFile.ts.
 *
 * Deploy an install publishes only a build a push run of CI kept, so a change
 * here that breaks a deploy would otherwise show only after it merged.
 *
 * @vitest-environment node
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  blockUnder,
  readWorkflow,
  type WorkflowStep,
  workflowSteps,
} from "../tests/fixtures/workflowFile";

const KEEP_SITE_STEP = "Keep the release build";
const KEEP_MAPS_STEP = "Keep the release build's source maps";
const PUSH_ONLY = "${{ github.event_name == 'push' }}";
const CHECK_JOB = "  check:";
const WITH_KEY = "        with:";
const INPUT = /^ {10}([\w-]+): (.*)$/;
const BUILD_STEP = "Typecheck, lint, unit tests and build";
// The release path's steps in order, each with its script ("" for `uses:`).
const RELEASE_PATH = [
  [BUILD_STEP, "npm run check"],
  [
    "Check the release build",
    'node scripts/check-release-build.mjs dist "$GITHUB_SHA"',
  ],
  [KEEP_SITE_STEP, ""],
  [KEEP_MAPS_STEP, ""],
  [
    "Browser tests (the release build, overlaid as an install)",
    "npx --no-install playwright test",
  ],
];
// A command that builds the site; npm run check:standards does not.
const BUILDS = /\bnpm run (build|check|test:e2e)(?![\w:-])|\bvite build\b/;
const PLAYWRIGHT_CONFIG = new URL("../playwright.config.ts", import.meta.url);
const COMMENT_LINE = /^\s*(\/\/|\/?\*)/;
const SECRET_IN_EXPRESSION = /\$\{\{[^}]*\bsecrets\b/;
const DRY_RUN_STEP = "Bundle the Worker with wrangler (dry run)";
const PUBLISH_STEP = "Publish the site to Cloudflare";
const DRY_RUN_SCRIPT = [
  "node scripts/install-overlay.mjs --kind vendor \\",
  "  --vendor-contact mailto:security@vendor.example.test \\",
  "  --settings-file tests/fixtures/install-e2e-settings.json",
  "npx --no-install wrangler deploy --dry-run -c .install/wrangler.json \\",
  '  --outdir "$RUNNER_TEMP/worker-bundle"',
  'test -s "$RUNNER_TEMP/worker-bundle/index.js"',
].join("\n");

describe("CI: the release build it keeps", () => {
  // A deploy ships only main's newest commit, from this build, so once it
  // expires no install can deploy until the next push.
  it("keeps the site with its hidden files, and its maps, 90 days, refusing an empty upload", () => {
    expect(inputsOf(checkStep(KEEP_SITE_STEP))).toEqual({
      name: "release-site",
      path: "dist/",
      "include-hidden-files": "true",
      "if-no-files-found": "error",
      "retention-days": "90",
    });
    expect(inputsOf(checkStep(KEEP_MAPS_STEP))).toEqual({
      name: "release-sourcemaps",
      path: "dist-sourcemaps/",
      "if-no-files-found": "error",
      "retention-days": "90",
    });
  });

  it("keeps each under the name and in the folder a deploy downloads it to", () => {
    const kept = [KEEP_SITE_STEP, KEEP_MAPS_STEP].map((name) =>
      inputsOf(checkStep(name)),
    );
    const downloaded = workflowSteps(readWorkflow("deploy-install.yml"))
      .filter((step) => usesAction(step, "actions/download-artifact"))
      .map(inputsOf);

    expect(kept.map(({ name, path }) => [name, withoutSlash(path)])).toEqual(
      downloaded.map(({ name, path }) => [name, path]),
    );
  });

  // A pull request's build may come from a fork, stamped with any release.
  it("keeps them only from a push", () => {
    expect(checkStep(KEEP_SITE_STEP).condition).toBe(PUSH_ONLY);
    expect(checkStep(KEEP_MAPS_STEP).condition).toBe(PUSH_ONLY);
  });
});

describe("CI: one build, checked and tested before a deploy uses it", () => {
  it("builds, checks the build against this commit, keeps it, then runs the browser tests on it", () => {
    const names = RELEASE_PATH.map(([name]) => name);
    const path = checkSteps().filter(({ name }) => names.includes(name));

    expect(path.map(({ name, script }) => [name, script])).toEqual(
      RELEASE_PATH,
    );
  });

  // A failing step that let the run go on would leave it green, and a deploy
  // would then ship a build whose checks or browser tests failed.
  it("stops at any failure, and runs every release step but the two uploads on each run", () => {
    const code = readWorkflow("ci.yml").filter(
      (line) => !line.trim().startsWith("#"),
    );
    const conditioned = checkSteps()
      .filter(({ name }) => RELEASE_PATH.some(([step]) => step === name))
      .filter(({ condition }) => condition !== "")
      .map(({ name }) => name);

    expect(code.filter((line) => line.includes("continue-on-error"))).toEqual(
      [],
    );
    expect(conditioned).toEqual([KEEP_SITE_STEP, KEEP_MAPS_STEP]);
  });

  // npm run test:e2e builds again, with another release.
  it("builds nothing after the build it keeps", () => {
    const steps = checkSteps();
    const built = steps.findIndex(({ name }) => name === BUILD_STEP);
    const rebuilding = steps
      .slice(built + 1)
      .filter(({ script }) => BUILDS.test(script));

    expect(built).toBeGreaterThanOrEqual(0);
    expect(rebuilding.map(({ name }) => name)).toEqual([]);
  });

  // The overlay copies dist/ unless --dist names another folder.
  it("serves the browser tests the build in dist/, without building", () => {
    const code = readFileSync(PLAYWRIGHT_CONFIG, "utf8")
      .split("\n")
      .filter((line) => !COMMENT_LINE.test(line))
      .join("\n");

    expect(code).toContain("node scripts/install-overlay.mjs ");
    expect(code).not.toContain("--dist");
    expect(code).not.toMatch(BUILDS);
  });

  // A pull request runs CI on code anyone can write. secretReach would count
  // the job named secrets, so this reads expressions and inheritance only.
  it("reads no secret", () => {
    const code = readWorkflow("ci.yml")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");

    expect(code).not.toMatch(SECRET_IN_EXPRESSION);
    expect(code).not.toContain("secrets: inherit");
  });
});

describe("CI: the Worker, bundled as a deploy bundles it", () => {
  // Without an account, on every run, from the overlay's default folder, so
  // the Worker's path in the generated config is the one a deploy uses.
  it("bundles the Worker with wrangler from the config a deploy publishes", () => {
    const publish = workflowSteps(readWorkflow("deploy-install.yml")).find(
      ({ name }) => name === PUBLISH_STEP,
    );
    const dryRun = checkStep(DRY_RUN_STEP);

    expect(dryRun.condition).toBe("");
    expect(dryRun.script).toBe(DRY_RUN_SCRIPT);
    expect(configOf(dryRun.script)).toBe(configOf(publish?.script ?? ""));
  });
});

// The steps of the job that builds, checks, keeps and tests the release.
function checkSteps(): WorkflowStep[] {
  return workflowSteps(blockUnder(readWorkflow("ci.yml"), CHECK_JOB));
}

function checkStep(name: string): WorkflowStep {
  const step = checkSteps().find((candidate) => candidate.name === name);
  if (step === undefined) throw new Error(`ci.yml has no step "${name}".`);
  return step;
}

// A `uses:` step's `with:` inputs, each value as written.
function inputsOf(step: WorkflowStep): Record<string, string> {
  const entries = blockUnder(step.lines, WITH_KEY).map((line) =>
    INPUT.exec(line),
  );
  return Object.fromEntries(
    entries.flatMap((entry) => (entry ? [[entry[1], entry[2]]] : [])),
  );
}

function usesAction(step: WorkflowStep, action: string): boolean {
  return step.lines.some((line) => line.trim().startsWith(`uses: ${action}@`));
}

// The wrangler config a `wrangler deploy` command names with -c.
function configOf(script: string): string {
  return / wrangler deploy .*?-c (\S+)/.exec(script)?.[1] ?? "(none)";
}

function withoutSlash(folder: string): string {
  return folder.replace(/\/$/, "");
}
