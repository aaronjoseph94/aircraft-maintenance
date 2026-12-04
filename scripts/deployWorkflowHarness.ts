/**
 * Responsibility: Runs deploy-install.yml's step scripts in a throwaway git
 *   repository with fake gh, npx and curl, and reads the workflow as text.
 * Layer: Test. Shared by the deploy workflow's test files; nothing else.
 * Dependencies: vitest, git, bash, jq, node:child_process, node:fs, node:os,
 *   node:path, .github/workflows/deploy-install.yml.
 *
 * The workflow only runs on GitHub, so this is where its steps run before a
 * deploy depends on them. `dir`, `older` and `newest` are live bindings: each
 * test sees its own repository through them.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "vitest";

/** The workflow under test. */
export const WORKFLOW = path.resolve(
  __dirname,
  "../.github/workflows/deploy-install.yml",
);
/** deploy-install.yml's steps, by the names the tests use. */
export const STEP_NAMES = {
  BACKUP_STEP: "Require a backup first",
  CHECKOUT_STEP: "Check out",
  COMMIT_STEP: "Require a commit on main",
  NEWEST_STEP: "Require the newest commit on main",
  GREEN_CI_STEP: "Require green CI for a manual run",
  FIND_STEP: "Find the release build",
  MAPS_STEP: "Download the release build's source maps",
  CHECK_STEP: "Check the release build",
  LEGAL_GATE_STEP: "Require approved error-report wording",
  OVERLAY_STEP: "Write the install's files",
  CONVEX_STEP: "Deploy Convex",
  UPLOAD_STEP: "Upload source maps to the vendor's Sentry",
  PUBLISH_STEP: "Publish the site to Cloudflare",
  SMOKE_STEP: "Smoke check the install",
  SUMMARY_STEP: "Summary",
} as const;
/** A commit id no fixture repository holds. */
export const OTHER_SHA = "f".repeat(40);
/** The indentation of a step's keys, such as `if:` and `with:`. */
export const STEP_KEY_INDENT = " ".repeat(8);
// deploy-install.yml's layout: a step's first line, and the indentation of
// the lines under a step's keys.
const STEP_START = "      - name: ";
const BLOCK_INDENT = " ".repeat(10);
const JOB_PART = "(job)";

// `gh api <url> --jq <filter>`: answers from runs.json, or a run's artifact
// list from artifacts.json, through the real jq, so the workflow's own filter
// is what selects. Without artifacts.json, jq fails as gh does when GitHub
// cannot answer.
const FAKE_GH = `#!/bin/sh
echo "$2" >> "$FAKE_DIR/gh-calls.log"
if [ -n "$FAKE_GH_FAILS" ]; then
  echo "HTTP 502: Bad Gateway" >&2
  exit 1
fi
case "$2" in
  */artifacts*) exec jq -r "$4" "$FAKE_DIR/artifacts.json" ;;
esac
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

/** Whether jq is installed; the fake `gh` runs the workflow's filters with it. */
export const jqInstalled = spawnSync("jq", ["--version"]).status === 0;

/** The current test's repository, the steps' working directory. */
export let dir: string;
/** The commit on main before the newest. */
export let older: string;
/** The newest commit on main. */
export let newest: string;

/**
 * Gives each test of the calling file a fresh repository in a temporary
 * folder: `older`, then `newest` on main, the fake `gh`, `npx` and `curl` in
 * its `bin/`, and its `scripts/` linked to this folder. Call it once, at the
 * top level of a test file.
 */
export function setUpDeployRepository(): void {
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
}

/**
 * Runs one step's `run: |` script in the repository with the fakes first on
 * `PATH`, as GitHub runs it under the workflow's `shell: bash`.
 *
 * @param name - The step's name.
 * @param env - Its variables; one named `PATH` replaces the fakes' path.
 * @returns The exit status, and stdout followed by stderr.
 */
export function runStep(name: string, env: NodeJS.ProcessEnv) {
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
export function stepOutput(): string {
  const file = path.join(dir, "github-output");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

/** The lines a fake wrote to a log in the repository; none if it wrote none. */
export function readLog(name: string): string[] {
  const file = path.join(dir, name);
  const text = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  return text === "" ? [] : text.split("\n");
}

/**
 * A release build in `dist/` that check-release-build.mjs passes: stamped,
 * with its hidden files and error-reporting chunk, and no maps.
 *
 * @param release - The release its page names.
 * @returns The build's folder.
 */
export function writeBuild(release: string): string {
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

/** An `index.html` stamped with the release, as vite.config.ts stamps it. */
export function page(release: string): string {
  return `<html><head>\n  <meta name="release" content="${release}" />\n</head></html>\n`;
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

/** deploy-install.yml's step names, in order. */
export function stepNames(): string[] {
  return workflowParts()
    .slice(1)
    .map(({ name }) => name);
}

/**
 * One step's lines, from its `- name:` line.
 *
 * @throws {Error} When no step has the name.
 */
export function stepLines(name: string): string[] {
  const step = workflowParts().find((part) => part.name === name);
  if (step === undefined || name === JOB_PART)
    throw new Error(`deploy-install.yml has no step "${name}".`);
  return step.lines;
}

/** The lines before the first step: the triggers and the job's settings. */
export function jobLines(): string[] {
  return workflowParts()[0].lines;
}

/**
 * The settings under a key line, trimmed, without blank lines or comments.
 *
 * @throws {Error} When the lines hold no such key.
 */
export function settingsUnder(lines: readonly string[], key: string): string[] {
  return linesUnder(lines, key)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/**
 * The steps whose lines mention the text outside comments, in order, and
 * "(job)" first when the lines before the steps do.
 */
export function partsReading(text: string): string[] {
  return workflowParts()
    .filter(({ lines }) =>
      lines.some((line) => !line.trim().startsWith("#") && line.includes(text)),
    )
    .map(({ name }) => name);
}

/** One step's `if:` expression, or "" when it has none. */
export function stepCondition(name: string): string {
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

/** The variable names one step's `env:` sets. */
export function stepEnvNames(name: string): string[] {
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

/** Makes an empty commit on the repository's branch and returns its id. */
export function commit(message: string): string {
  git("commit", "--quiet", "--allow-empty", "-m", message);
  return git("rev-parse", "HEAD").trim();
}

/**
 * Runs git in the repository, without the user's git configuration.
 *
 * @returns Its stdout.
 * @throws {Error} With git's stderr, when git fails.
 */
export function git(...args: string[]): string {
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
