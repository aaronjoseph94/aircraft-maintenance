/**
 * Responsibility: Pins what may start the release workflows: Nightly backup
 *   and First-time setup only by hand, Deploy an install only by hand or from
 *   another workflow, Deploy staging only after a green CI push to main, and
 *   no single-deployment Deploy workflow.
 * Layer: Test. Reads the workflow files as text; never contacts GitHub.
 * Dependencies: vitest, node:fs, node:path, tests/fixtures/workflowFile.ts,
 *   the files in .github/workflows.
 *
 * A push, pull-request or schedule trigger would export or deploy an install
 * without a person or a green CI run behind it. Deploy an install's own steps
 * hold a manual run to green CI and a customer's backup box; a caller vouches
 * for both. Only the staging install, which holds fictional data, deploys
 * itself. The old deploy.yml built on the runner and published that build;
 * every install now runs the build CI tested (ADR-0016).
 *
 * @vitest-environment node
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { blockUnder, readWorkflow } from "../tests/fixtures/workflowFile";

const WORKFLOWS = path.resolve(__dirname, "../.github/workflows");

describe.each([
  ["backup.yml", ["workflow_dispatch"]],
  ["deploy-install.yml", ["workflow_call", "workflow_dispatch"]],
])("%s", (file, triggers) => {
  it(`starts only on ${triggers.join(" and ")}`, () => {
    const workflow = readFileSync(path.join(WORKFLOWS, file), "utf8");

    expect(triggersOf(workflow)).toEqual(triggers);
  });
});

it("has no single-deployment deploy.yml beside Deploy an install", () => {
  expect(existsSync(path.join(WORKFLOWS, "deploy.yml"))).toBe(false);
});

describe("triggersOf", () => {
  it.each([
    ["a block", "on:\n  workflow_dispatch:\n  push:\n    branches: [main]\n"],
    ["an inline list", "on: [workflow_dispatch, push] # both\njobs:\n"],
    ["a comment line", "on:\n# manual\n    workflow_dispatch:\n    push:\n"],
  ])("finds a push trigger written as %s", (_form, workflow) => {
    expect(triggersOf(workflow)).toEqual(["workflow_dispatch", "push"]);
  });

  it("refuses a workflow without a top-level on: key", () => {
    expect(() => triggersOf("name: CI\n")).toThrow(/no top-level on:/);
  });
});

// It writes to the deployment of whichever install a person names.
describe("first-time-setup.yml", () => {
  it("runs only by hand: its on: block holds workflow_dispatch alone", () => {
    const workflow = readWorkflow("first-time-setup.yml").join("\n");

    expect(triggersOf(workflow)).toEqual(["workflow_dispatch"]);
  });
});

// A workflow_run job runs main's copy of staging.yml with the repository's
// secrets, whatever run finished: a fork's pull request included.
describe("staging.yml", () => {
  const staging = () => readWorkflow("staging.yml");
  const deployInstall = () => readWorkflow("deploy-install.yml");

  it("runs only when a CI run on main completes", () => {
    const ci = readWorkflow("ci.yml")
      .find((line) => line.startsWith("name: "))
      ?.slice("name: ".length);

    expect(triggersOf(staging().join("\n"))).toEqual(["workflow_run"]);
    expect(blockUnder(staging(), "on:")).toEqual([
      "  workflow_run:",
      `    workflows: [${ci}]`,
      "    types: [completed]",
      "    branches: [main]",
    ]);
  });

  // The job's `if`, one condition per entry; an `||` leaves two in one.
  const conditions = () =>
    blockUnder(staging(), "    if: >-")
      .map((line) => line.trim())
      .join(" ")
      .split("&&")
      .map((condition) => condition.trim());

  it("has one job, which deploys only for a green push run of CI on main in this repository", () => {
    expect(blockKeys(blockUnder(staging(), "jobs:"))).toEqual(["deploy"]);
    expect(conditions().sort()).toEqual([
      "github.event.workflow_run.conclusion == 'success'",
      "github.event.workflow_run.event == 'push'",
      "github.event.workflow_run.head_branch == 'main'",
      "github.event.workflow_run.head_repository.full_name == github.repository",
      "vars.STAGING_ENABLED == 'true'",
    ]);
  });

  // Until the staging wizard sets the repository variable, a green push runs
  // nothing: no failing deploys, and GitHub never creates the staging
  // environment without its main-only branch rule.
  it("stays inert until the staging install is switched on", () => {
    expect(conditions()).toContain("vars.STAGING_ENABLED == 'true'");
  });

  // An empty ci_run_id would make the deploy a manual one, which needs green
  // CI of its own. GitHub wants a string where Deploy an install declares
  // one, and the run id is a number.
  it("deploys the staging install from that CI run's release build and commit", () => {
    const lines = staging();

    expect(lines).toContain("    uses: ./.github/workflows/deploy-install.yml");
    expect(blockUnder(lines, "    with:")).toEqual([
      "      environment: staging",
      "      ci_run_id: ${{ format('{0}', github.event.workflow_run.id) }}",
      "      commit: ${{ github.event.workflow_run.head_sha }}",
    ]);
  });

  // secrets: inherit would pass every repository and organisation secret.
  // The staging environment's own values win over those of the same name.
  it("passes, by name, exactly the secrets Deploy an install declares", () => {
    const declared = blockUnder(deployInstall(), "  workflow_call:");
    const names = blockKeys(blockUnder(declared, "    secrets:"));

    expect(blockUnder(staging(), "    secrets:")).toEqual(
      names.map((name) => `      ${name}: \${{ secrets.${name} }}`),
    );
    expect(names).toHaveLength(4);
    expect(
      staging().filter(
        (line) => !line.trim().startsWith("#") && line.includes("inherit"),
      ),
    ).toEqual([]);
  });

  it("passes every input Deploy an install takes from a caller", () => {
    const passed = blockKeys(blockUnder(staging(), "    with:"));
    const declared = blockUnder(deployInstall(), "  workflow_call:");

    expect(blockKeys(blockUnder(declared, "    inputs:"))).toEqual(passed);
  });

  // A called job may narrow the caller's token, never widen it.
  it("grants the token exactly the permissions the deploy job asks for", () => {
    const granted = blockUnder(staging(), "    permissions:");

    expect(staging()).toContain("permissions: {}");
    expect(granted).toEqual(blockUnder(deployInstall(), "    permissions:"));
    expect(granted).toEqual(["      contents: read", "      actions: read"]);
  });

  // Deploy an install's own group serialises every deploy of staging.
  it("leaves concurrency to Deploy an install", () => {
    expect(staging().filter((line) => /^\s*concurrency:/.test(line))).toEqual(
      [],
    );
  });
});

/**
 * Names the events in a workflow's top-level `on:` key, in file order: an
 * inline value or list, or the keys one level under it. Comments are skipped.
 */
function triggersOf(workflow: string): string[] {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => /^["']?on["']?:/.test(line));
  if (start < 0) throw new Error("The workflow has no top-level on: key.");
  const inline = lines[start]
    .slice(lines[start].indexOf(":") + 1)
    .replace(/#.*/, "")
    .trim();
  if (inline !== "")
    return inline
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((event) => event.trim());
  return blockKeys(lines.slice(start + 1));
}

/** The keys at the first indentation of a block, up to its end. */
function blockKeys(body: readonly string[]): string[] {
  const content = (line: string) =>
    line.trim() !== "" && !line.trim().startsWith("#");
  const end = body.findIndex((line) => content(line) && !/^\s/.test(line));
  const block = body.slice(0, end < 0 ? body.length : end).filter(content);
  const indent = block[0]?.search(/\S/) ?? 0;
  return block
    .filter((line) => line.search(/\S/) === indent)
    .map((line) => line.trim().replace(/:.*/, ""));
}
