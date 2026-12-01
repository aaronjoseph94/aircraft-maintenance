/**
 * Responsibility: Pins First-time setup's guards: it sets up only the Convex
 *   deployment its install's settings name, on that install's environment.
 * Layer: Test. Runs steps' shell from first-time-setup.yml against the real
 *   overlay and Convex URL check, with a fake `npx`; never contacts GitHub.
 * Dependencies: vitest, bash, tests/fixtures/workflowFile.ts,
 *   tests/fixtures/install-settings, scripts/install-overlay.mjs,
 *   scripts/assert-convex-url.mjs, first-time-setup.yml, deploy-install.yml.
 *
 * Setup writes sign-in keys, the site address, functions and the first
 * administrator to whichever deployment the key reaches, so a key for another
 * install's deployment must stop it first.
 *
 * @vitest-environment node
 */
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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  blockUnder,
  readWorkflow,
  runStepScript,
  type StepRun,
  type WorkflowStep,
  workflowSteps,
} from "../tests/fixtures/workflowFile";

const SETTINGS_STEP = "Read the install settings";
const PROD_KEY_STEP = "Check the production deploy key";
const KEY_STEP = "Check the deploy key's deployment";
const USERS_STEP = "Refuse a deployment that already has users";
const AUTH_STEP = "Configure sign-in keys and the site address";
const CONVEX_STEP = "Deploy the Convex functions and schema";
const ADMIN_STEP = "Create the first system administrator";
const CLEANUP_STEP = "Remove the temporary password from the deployment";
const SUMMARY_STEP = "Summary";
const DEPLOY_KEY = "${{ secrets.CONVEX_DEPLOY_KEY }}";
const VENDOR_CONTACT = "mailto:security@vendor.example.test";
const STAGING_CONVEX_URL = "https://calm-heron-456.eu-west-1.convex.cloud";
const CUSTOMER_CONVEX_URL = "https://happy-otter-123.convex.cloud";
const CUSTOM_DOMAIN = "https://api.records.acme.example.test";
const KEY_SECRET = "s3cret-part-of-the-key";
const REPOSITORY_URL = "https://github.com/example-org/example-repo";
// `npx --no-install convex deploy --cmd <cmd> --cmd-url-env-var-name <name>`:
// records the call, runs --cmd with the key's deployment's URLs
// (FAKE_CONVEX_URL and FAKE_CONVEX_SITE_URL), and pushes only if it passes.
// Any other call fails, so no real tool runs.
const FAKE_NPX = String.raw`#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const dir = process.env.FAKE_DIR;
const args = process.argv.slice(2);
appendFileSync(dir + "/npx-calls.log", args.join(" ") + "\n");
if (!args.includes("--cmd") || !args.includes("--cmd-url-env-var-name")) {
  console.error("The fake npx has no answer for: " + args.join(" "));
  process.exit(127);
}
const env = { ...process.env };
env[args[args.indexOf("--cmd-url-env-var-name") + 1]] = env.FAKE_CONVEX_URL;
env.VITE_CONVEX_SITE_URL = env.FAKE_CONVEX_SITE_URL;
const cmd = args[args.indexOf("--cmd") + 1];
if (spawnSync("sh", ["-c", cmd], { env, stdio: "inherit" }).status !== 0)
  process.exit(1);
appendFileSync(dir + "/convex-pushed.log", "pushed\n");
`;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "first-time-setup-"));
  mkdirSync(path.join(dir, "bin"));
  writeFileSync(path.join(dir, "bin", "npx"), FAKE_NPX);
  chmodSync(path.join(dir, "bin", "npx"), 0o755);
  // Steps run scripts/*.mjs from the repository root.
  symlinkSync(__dirname, path.join(dir, "scripts"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("First-time setup: the install it sets up", () => {
  it("asks for the install's GitHub environment, and runs on it from main only", () => {
    const lines = readWorkflow("first-time-setup.yml");
    const inputs = blockUnder(lines, "    inputs:");

    expect(blockUnder(inputs, "      environment:")).toEqual(
      expect.arrayContaining([
        "        type: environment",
        "        required: true",
      ]),
    );
    expect(lines).toContain("    environment: ${{ inputs.environment }}");
    expect(lines).toContain("    if: ${{ github.ref == 'refs/heads/main' }}");
  });

  // Both change the install's deployment, so they must never overlap.
  it("waits in the same group as Deploy an install for that install", () => {
    const group = blockUnder(
      readWorkflow("deploy-install.yml"),
      "    concurrency:",
    );

    expect(
      blockUnder(readWorkflow("first-time-setup.yml"), "concurrency:"),
    ).toEqual(group.map((line) => line.slice("    ".length)));
    expect(group).toEqual([
      "      group: deploy-${{ inputs.environment }}",
      "      cancel-in-progress: false",
    ]);
  });

  it("holds a customer install to the customer rules, as Deploy an install does", () => {
    const deployJob = blockUnder(
      readWorkflow("deploy-install.yml"),
      "    env:",
    );
    const kind = deployJob
      .find((line) => line.startsWith("      INSTALL_KIND: "))
      ?.slice("      INSTALL_KIND: ".length);

    expect(kind).toContain("'customer'");
    expect(step(SETTINGS_STEP).env.INSTALL_KIND).toBe(kind);
  });
});

describe("First-time setup: reading the install's settings", () => {
  it("gives the later steps the addresses the settings name, and writes no files", () => {
    const run = runSettingsStep(fixture("staging"), "vendor");

    expect(run.status).toBe(0);
    expect(stepOutput()).toBe(
      [
        `convex-url=${STAGING_CONVEX_URL}`,
        "convex-site-url=https://calm-heron-456.eu-west-1.convex.site",
        "site-url=https://records-staging.vendor.workers.dev",
        "",
      ].join("\n"),
    );
    expect(existsSync(path.join(dir, ".install"))).toBe(false);
    expect(step(SETTINGS_STEP).id).toBe("settings");
  });

  it("passes a customer's settings under the customer rules", () => {
    expect(runSettingsStep(fixture("customer"), "customer").status).toBe(0);
    expect(stepOutput()).toContain(`convex-url=${CUSTOMER_CONVEX_URL}\n`);
  });

  it.each([
    [
      "staging's settings on a customer install",
      fixture("staging"),
      "customer",
      "A customer install never offers the demo",
    ],
    [
      "settings that are not JSON",
      "{ convexUrl",
      "vendor",
      "INSTALL_SETTINGS is not JSON.",
    ],
    [
      "a demo-only install, which has no deployment to set up",
      fixture("demo"),
      "vendor",
      "::error::INSTALL_SETTINGS names no convexUrl",
    ],
  ])("refuses %s before anything changes", (_case, settings, kind, problem) => {
    const run = runSettingsStep(settings, kind);

    expect(run.status).toBe(1);
    expect(run.output).toContain(problem);
    expect(stepOutput()).toBe("");
  });
});

// Every step after these reads or writes the deployment the key reaches.
describe("First-time setup: the deploy key", () => {
  it("passes the production key of the deployment the settings name", () => {
    const run = runKeyStep(
      `prod:calm-heron-456|${KEY_SECRET}`,
      STAGING_CONVEX_URL,
    );

    expect(run.status).toBe(0);
    expect(run.output).toContain("calm-heron-456, matches INSTALL_SETTINGS");
  });

  it("refuses another deployment's key, without printing it", () => {
    const run = runKeyStep(`prod:calm-fox-9|${KEY_SECRET}`, STAGING_CONVEX_URL);

    expect(run.status).toBe(1);
    expect(run.output).toContain(
      `The deploy key's deployment is calm-fox-9, but INSTALL_SETTINGS names ${STAGING_CONVEX_URL}.`,
    );
    expect(run.output).not.toContain(KEY_SECRET);
  });

  it("leaves a custom domain to the Convex deploy's check, and says so", () => {
    const run = runKeyStep(`prod:calm-fox-9|${KEY_SECRET}`, CUSTOM_DOMAIN);

    expect(run.status).toBe(0);
    expect(run.output).toContain(
      "A custom domain can be checked only while deploying",
    );
  });

  it("refuses a development key", () => {
    const run = runStep(PROD_KEY_STEP, {
      CONVEX_DEPLOY_KEY: `dev:calm-heron-456|${KEY_SECRET}`,
    });

    expect(run.status).toBe(1);
    expect(run.output).toContain("must be a production deploy key");
  });

  it("checks the key, always, before any step hands it to Convex", () => {
    const given = workflowSteps(readWorkflow("first-time-setup.yml"))
      .filter(({ env }) => env.CONVEX_DEPLOY_KEY === DEPLOY_KEY)
      .map(({ name }) => name);

    expect(given).toEqual([
      PROD_KEY_STEP,
      KEY_STEP,
      USERS_STEP,
      AUTH_STEP,
      CONVEX_STEP,
      ADMIN_STEP,
      CLEANUP_STEP,
    ]);
    for (const name of [SETTINGS_STEP, PROD_KEY_STEP, KEY_STEP])
      expect(step(name).condition, name).toBe("");
    expect(step(KEY_STEP).env.EXPECTED_CONVEX_URL).toBe(
      "${{ steps.settings.outputs.convex-url }}",
    );
  });

  // npm ci runs dependencies' install scripts, so no secret sits on the job.
  it("hands secrets to steps only, never to the whole job", () => {
    const lines = readWorkflow("first-time-setup.yml");
    const beforeSteps = lines.slice(0, lines.indexOf("    steps:"));

    expect(
      beforeSteps.filter(
        (line) => !line.trim().startsWith("#") && line.includes("secrets."),
      ),
    ).toEqual([]);
  });
});

describe("First-time setup: the Convex deploy", () => {
  it("pushes once convex deploy's --cmd hook confirms the deployment", () => {
    const run = runConvexStep(CUSTOMER_CONVEX_URL, "happy-otter-123");

    expect(run.status).toBe(0);
    expect(readLog("npx-calls.log")).toEqual([
      "--no-install convex deploy --cmd node scripts/assert-convex-url.mjs --cmd-url-env-var-name CONVEX_URL",
    ]);
    expect(readLog("convex-pushed.log")).toEqual(["pushed"]);
  });

  // Only convex deploy knows which deployment a custom domain belongs to.
  it("pushes nothing to a deployment the settings' custom domain does not name", () => {
    const run = runConvexStep(CUSTOM_DOMAIN, "calm-fox-9");

    expect(run.status).toBe(1);
    expect(run.output).toContain(`If ${CUSTOM_DOMAIN} is a custom domain`);
    expect(readLog("convex-pushed.log")).toEqual([]);
  });

  // assert-convex-url.mjs reads the site URL the Convex CLI sets; one set by
  // the workflow would be read instead if the CLI ever set another name.
  it("expects the settings' addresses, and sets no site URL of its own", () => {
    expect(step(CONVEX_STEP).env).toEqual({
      CONVEX_DEPLOY_KEY: DEPLOY_KEY,
      EXPECTED_CONVEX_URL: "${{ steps.settings.outputs.convex-url }}",
      EXPECTED_CONVEX_SITE_URL: "${{ steps.settings.outputs.convex-site-url }}",
    });
    expect(readWorkflow("first-time-setup.yml")).not.toContainEqual(
      expect.stringMatching(/^\s*(VITE_)?CONVEX_SITE_URL:/),
    );
  });
});

describe("First-time setup: the install's site address", () => {
  it("gives Convex the site address from the settings, not a variable of its own", () => {
    const lines = readWorkflow("first-time-setup.yml");

    expect(step(AUTH_STEP).env.SITE_URL).toBe(
      "${{ steps.settings.outputs.site-url }}",
    );
    expect(
      lines.filter(
        (line) =>
          !line.trim().startsWith("#") && line.includes("PRODUCTION_URL"),
      ),
    ).toEqual([]);
  });

  it("sends the person on to Deploy an install for the same install", () => {
    const summary = path.join(dir, "summary.md");
    const run = runStep(SUMMARY_STEP, {
      JOB_STATUS: "success",
      ADMIN_OUTCOME: "success",
      CLEANUP_OUTCOME: "success",
      DEPLOY_ENVIRONMENT: "staging",
      SITE_URL: "https://records-staging.vendor.workers.dev",
      REPOSITORY_URL,
      GITHUB_STEP_SUMMARY: summary,
    });
    const text = readFileSync(summary, "utf8");

    expect(run.status).toBe(0);
    expect(text).toContain(
      `Run [Deploy an install](${REPOSITORY_URL}/actions/workflows/deploy-install.yml) for staging`,
    );
    expect(text).toContain(
      "Sign in at https://records-staging.vendor.workers.dev",
    );
    expect(step(SUMMARY_STEP).env).toMatchObject({
      DEPLOY_ENVIRONMENT: "${{ inputs.environment }}",
      SITE_URL: "${{ steps.settings.outputs.site-url }}",
    });
  });
});

function step(name: string): WorkflowStep {
  const found = workflowSteps(readWorkflow("first-time-setup.yml")).find(
    (candidate) => candidate.name === name,
  );
  if (found === undefined)
    throw new Error(`first-time-setup.yml has no step "${name}".`);
  return found;
}

function runStep(name: string, env: NodeJS.ProcessEnv): StepRun {
  return runStepScript(step(name).script, {
    cwd: dir,
    env: {
      PATH: `${path.join(dir, "bin")}${path.delimiter}${process.env.PATH}`,
      FAKE_DIR: dir,
      GITHUB_OUTPUT: path.join(dir, "github-output"),
      ...env,
    },
  });
}

function runSettingsStep(settings: string, kind: string): StepRun {
  return runStep(SETTINGS_STEP, {
    INSTALL_SETTINGS: settings,
    INSTALL_KIND: kind,
    VENDOR_SECURITY_CONTACT: VENDOR_CONTACT,
  });
}

function runKeyStep(key: string, expectedUrl: string): StepRun {
  return runStep(KEY_STEP, {
    CONVEX_DEPLOY_KEY: key,
    EXPECTED_CONVEX_URL: expectedUrl,
  });
}

// The deployment `convex deploy` reaches with the key: `name`.
function runConvexStep(expectedUrl: string, name: string): StepRun {
  return runStep(CONVEX_STEP, {
    CONVEX_DEPLOY_KEY: `prod:${name}|${KEY_SECRET}`,
    EXPECTED_CONVEX_URL: expectedUrl,
    EXPECTED_CONVEX_SITE_URL: siteUrlOf(expectedUrl),
    FAKE_CONVEX_URL: `https://${name}.convex.cloud`,
    FAKE_CONVEX_SITE_URL: `https://${name}.convex.site`,
  });
}

function siteUrlOf(convexUrl: string): string {
  return convexUrl.endsWith(".convex.cloud")
    ? convexUrl.replace(".convex.cloud", ".convex.site")
    : convexUrl.replace("//api.", "//files.");
}

function fixture(name: string): string {
  return readFileSync(
    path.resolve(__dirname, `../tests/fixtures/install-settings/${name}.json`),
    "utf8",
  );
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
