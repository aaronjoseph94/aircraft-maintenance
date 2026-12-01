/**
 * Responsibility: Reads the parts of a GitHub workflow file that the workflow
 *   tests pin, by its text, and runs a step's script as the runner would.
 * Layer: Test. Vitest support; reads .github/workflows, never contacts GitHub.
 * Dependencies: node:child_process, node:fs, node:url, bash.
 *
 * Text, not a YAML parser: the repository has no YAML package, and every
 * workflow here keeps one layout (two-space indents, one key per line, a
 * job's steps at six spaces).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WORKFLOWS = fileURLToPath(
  new URL("../../.github/workflows/", import.meta.url),
);
// A step opens with `- ` at six spaces, whichever of its keys comes first.
const STEP_OPENER = "      - ";
const STEP_KEY_INDENT = " ".repeat(8);
const STEP_BLOCK_INDENT = " ".repeat(10);
const RUN_KEY = `${STEP_KEY_INDENT}run:`;
const ENV_ENTRY = /^ {10}([A-Z][A-Z0-9_]*): (.*)$/;
const STEPS_KEY = "    steps:";
const TRIGGERS_KEY = "on:";

/** The part of a workflow before its job's steps, in a `secretReach` map. */
export const BEFORE_STEPS = "(before the steps)";
/** A read of the whole secrets context, such as `toJSON(secrets)`. */
export const ALL_SECRETS = "(all)";

/** One step of a workflow's job, read from its text. */
export interface WorkflowStep {
  /** Its `name:`, or `(unnamed) <its first key>` for a step without one. */
  readonly name: string;
  /** Its `id:`, which other steps read its outputs by, or "" without one. */
  readonly id: string;
  /** Its `if:` expression as written, or "" when it always runs. */
  readonly condition: string;
  /** Its `env:` entries: each name and its value as written. */
  readonly env: Readonly<Record<string, string>>;
  /** Its `run:` script without the indentation, or "" for a `uses:` step. */
  readonly script: string;
  /** Its lines as written, up to the next step, comments included. */
  readonly lines: readonly string[];
}

/** How a step's script ended: its exit status, and stdout then stderr. */
export interface StepRun {
  readonly status: number | null;
  readonly output: string;
}

/**
 * One workflow file's lines, as written.
 *
 * @param file - Its name in .github/workflows, such as `ci.yml`.
 * @returns The file's lines, split on newlines.
 * @throws What the file system throws for a missing file.
 */
export function readWorkflow(file: string): string[] {
  return readFileSync(`${WORKFLOWS}${file}`, "utf8").split("\n");
}

/**
 * The lines under one key: those after the first line equal to `keyLine`, up
 * to the next content line indented no deeper.
 *
 * @param lines - A workflow's lines, or a part of them.
 * @param keyLine - The key's whole line, indentation included (`    with:`).
 * @returns The block's lines as written, without the blank lines that end it.
 * @throws Error when no line equals `keyLine`.
 */
export function blockUnder(
  lines: readonly string[],
  keyLine: string,
): string[] {
  const start = lines.indexOf(keyLine);
  if (start < 0) throw new Error(`The workflow has no line "${keyLine}".`);
  const depth = indentOf(keyLine);
  const body = lines.slice(start + 1);
  const end = body.findIndex(
    (line) => line.trim() !== "" && indentOf(line) <= depth,
  );
  const block = body.slice(0, end < 0 ? body.length : end);
  while (block.length > 0 && block[block.length - 1].trim() === "") block.pop();
  return block;
}

/**
 * The steps of a workflow's job, in file order.
 *
 * @param lines - The workflow's lines, from `readWorkflow`.
 * @returns One entry per step, named or not; a `run: >-` script is folded
 *   into one line, as YAML folds it.
 */
export function workflowSteps(lines: readonly string[]): WorkflowStep[] {
  const starts = lines.flatMap((line, at) =>
    line.startsWith(STEP_OPENER) ? [at] : [],
  );
  return starts.map((start, index) =>
    readStep(lines.slice(start, starts[index + 1] ?? lines.length)),
  );
}

/**
 * Each secret a one-job workflow reads, and the parts that read it: the lines
 * before the steps, then every step, named or not, through `env:`, `with:`,
 * `run:` or any other key. Comments and the triggers, where a reusable
 * workflow declares the secrets a caller may pass, are not reads.
 *
 * @param lines - The workflow's lines, from `readWorkflow`.
 * @returns Each secret's name, in the order first read, with its parts in
 *   file order; `secrets.NAME`, `secrets['NAME']` and `secrets["NAME"]` read
 *   NAME, and any other use of the context reads ALL_SECRETS.
 * @throws Error when the workflow has no `    steps:` line.
 */
export function secretReach(
  lines: readonly string[],
): Record<string, string[]> {
  const steps = lines.indexOf(STEPS_KEY);
  if (steps < 0) throw new Error(`The workflow has no line "${STEPS_KEY}".`);
  const parts = [
    { name: BEFORE_STEPS, lines: withoutTriggers(lines.slice(0, steps)) },
    ...workflowSteps(lines),
  ];
  const reach: Record<string, string[]> = {};
  for (const part of parts)
    for (const secret of new Set(secretsRead(part.lines)))
      (reach[secret] ??= []).push(part.name);
  return reach;
}

/**
 * Runs a step's script with the options GitHub's runner gives a step under
 * `shell: bash` (`bash --noprofile --norc -eo pipefail`).
 *
 * @param script - A step's `script`.
 * @param options - The working directory, and the whole environment the
 *   script sees, PATH included.
 * @returns Its exit status (null when a signal ended it) and its output.
 */
export function runStepScript(
  script: string,
  options: { cwd: string; env: NodeJS.ProcessEnv },
): StepRun {
  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", script],
    { cwd: options.cwd, env: options.env, encoding: "utf8" },
  );
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

function readStep(written: readonly string[]): WorkflowStep {
  // Read as a key, the first line's `- ` key sits with the step's others.
  const opener = `${STEP_KEY_INDENT}${written[0].slice(STEP_OPENER.length)}`;
  const lines = [opener, ...written.slice(1)];
  return {
    name: readKey(lines, "name") || `(unnamed) ${opener.trim()}`,
    id: readKey(lines, "id"),
    condition: readKey(lines, "if"),
    env: readEnv(lines),
    script: readScript(lines),
    lines: written,
  };
}

// A one-line key of the step, such as `if:`; "" when the step has none.
function readKey(lines: readonly string[], key: string): string {
  const prefix = `${STEP_KEY_INDENT}${key}: `;
  return (
    lines.find((line) => line.startsWith(prefix))?.slice(prefix.length) ?? ""
  );
}

function readEnv(lines: readonly string[]): Record<string, string> {
  const key = `${STEP_KEY_INDENT}env:`;
  if (!lines.includes(key)) return {};
  const entries = blockUnder(lines, key).map((line) => ENV_ENTRY.exec(line));
  return Object.fromEntries(
    entries.flatMap((entry) => (entry ? [[entry[1], entry[2]]] : [])),
  );
}

function readScript(lines: readonly string[]): string {
  const run = lines.find((line) => line.startsWith(RUN_KEY));
  if (run === undefined) return "";
  const value = run.slice(RUN_KEY.length).trim();
  if (value === "|")
    return blockUnder(lines, run)
      .map((line) => line.slice(STEP_BLOCK_INDENT.length))
      .join("\n");
  if (value === ">-")
    return blockUnder(lines, run)
      .map((line) => line.trim())
      .join(" ");
  return value;
}

function withoutTriggers(lines: readonly string[]): string[] {
  const start = lines.indexOf(TRIGGERS_KEY);
  if (start < 0) return [...lines];
  const end = start + 1 + blockUnder(lines, TRIGGERS_KEY).length;
  return [...lines.slice(0, start), ...lines.slice(end)];
}

function secretsRead(lines: readonly string[]): string[] {
  const code = lines.filter((line) => !line.trim().startsWith("#")).join("\n");
  const uses = code.matchAll(
    /\bsecrets\b(?:\.(\w+)|\[\s*(["'])(\w+)\2\s*\])?/g,
  );
  return [...uses].map((use) => use[1] ?? use[3] ?? ALL_SECRETS);
}

function indentOf(line: string): number {
  return line.search(/\S/);
}
