/**
 * Responsibility: Pins legal-launch-gate.mjs, the setup and deploy step that
 *   refuses a customer install while the error-report wording waits for
 *   approval: its exit status and the problems it prints for the shipped
 *   facts.
 * Layer: Test. Runs the script in a child process, outside the repository.
 * Dependencies: vitest, node:child_process, node:os, node:path,
 *   scripts/legal-launch-gate.mjs, src/domain/legalTemplates.ts.
 *
 * @vitest-environment node
 */
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import {
  legalLaunchProblems,
  VENDOR_LEGAL_FACTS,
} from "../src/domain/legalTemplates";

const SCRIPT = path.resolve(__dirname, "legal-launch-gate.mjs");

// The step runs the script from the checkout's root; another folder shows it
// finds the facts by its own path.
function runGate() {
  return spawnSync(process.execPath, [SCRIPT], {
    cwd: tmpdir(),
    encoding: "utf8",
  });
}

it("exits 1 and prints each problem while the shipped facts have any", () => {
  const problems = legalLaunchProblems(VENDOR_LEGAL_FACTS);
  const run = runGate();

  expect(run.status).toBe(problems.length ? 1 : 0);
  expect(run.stderr.trim().split("\n")).toEqual(
    problems.length ? problems : [""],
  );
  expect(run.stdout).toBe("");
});
