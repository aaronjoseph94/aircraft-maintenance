/**
 * Responsibility: Pins CI's half of the release path: the one build it
 *   checks, tests and keeps, under the names and folders a deploy downloads.
 * Layer: Test. Reads ci.yml and deploy-install.yml as text; never contacts
 *   GitHub.
 * Dependencies: vitest, tests/fixtures/workflowFile.ts.
 *
 * Deploy an install publishes only a build a push run of CI kept, so a change
 * here that breaks a deploy would otherwise show only after it merged.
 *
 * @vitest-environment node
 */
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

function withoutSlash(folder: string): string {
  return folder.replace(/\/$/, "");
}
