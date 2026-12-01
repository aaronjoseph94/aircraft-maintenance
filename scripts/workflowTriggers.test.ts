/**
 * Responsibility: Pins the Deploy and Nightly backup workflows to manual
 *   runs: their `on:` block holds `workflow_dispatch` and nothing else.
 * Layer: Test. Reads the workflow files as text; never contacts GitHub.
 * Dependencies: vitest, node:fs, node:path, .github/workflows/deploy.yml and
 *   backup.yml.
 *
 * A push or schedule trigger would release or export production without a
 * person choosing to, and skip the backup confirmation a manual deploy asks
 * for. Automatic runs return only with the multi-install pipeline.
 *
 * @vitest-environment node
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOWS = path.resolve(__dirname, "../.github/workflows");

describe.each(["deploy.yml", "backup.yml"])("%s", (file) => {
  it("runs only by hand: its on: block holds workflow_dispatch alone", () => {
    const workflow = readFileSync(path.join(WORKFLOWS, file), "utf8");

    expect(triggersOf(workflow)).toEqual(["workflow_dispatch"]);
  });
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
