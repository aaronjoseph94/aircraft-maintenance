/**
 * Responsibility: Pins First-time setup's guards: it sets up only the Convex
 *   deployment its install's settings name, on that install's environment,
 *   and a customer install only once the error-report wording is approved.
 * Layer: Test. Runs steps' shell from first-time-setup.yml against the real
 *   overlay and Convex URL check, with a fake `npx`; never contacts GitHub.
 * Dependencies: vitest, node:fs, node:os, node:path, bash,
 *   tests/fixtures/workflowFile.ts, tests/fixtures/install-settings,
 *   src/domain/setupCode.ts, src/domain/legalTemplates.ts,
 *   scripts/install-overlay.mjs, scripts/legal-launch-gate.mjs,
 *   scripts/assert-convex-url.mjs, scripts/setup-code.mjs,
 *   first-time-setup.yml, deploy-install.yml.
 *
 * Setup writes sign-in keys, the site address and functions, and opens
 * first-administrator setup, on whichever deployment the key reaches, so a key
 * for another install's deployment must stop it first.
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
  legalLaunchProblems,
  VENDOR_LEGAL_FACTS,
} from "../src/domain/legalTemplates";
import {
  FINGERPRINT_INVALID,
  fingerprintOf,
  setupCodeHashes,
} from "../src/domain/setupCode";
import {
  ALL_SECRETS,
  BEFORE_STEPS,
  blockUnder,
  readWorkflow,
  runStepScript,
  secretReach,
  type StepRun,
  type WorkflowStep,
  workflowSteps,
} from "../tests/fixtures/workflowFile";

const CONFIRM_STEP = "Require confirmation";
const CHECKOUT_STEP = "Check out";
const NODE_STEP = "Set up Node.js 22";
const INSTALL_STEP = "Install dependencies";
const LEGAL_GATE_STEP = "Require approved error-report wording";
const SETTINGS_STEP = "Read the install settings";
const PROD_KEY_STEP = "Check the production deploy key";
const KEY_STEP = "Check the deploy key's deployment";
const FINGERPRINT_STEP = "Check the setup-code fingerprint";
const USERS_STEP = "Refuse a deployment that already has users";
const AUTH_STEP = "Configure sign-in keys and the site address";
const CONVEX_STEP = "Deploy the Convex functions and schema";
const OPEN_STEP = "Open first-administrator setup";
const SUMMARY_STEP = "Summary";
// Every check, the setup-code fingerprint included, comes before setup:auth,
// the first step that writes to the deployment; setup opens only once the
// functions that hold it are deployed. The legal gate comes first of all, so
// a refused customer install never opens a setup window it cannot use.
const STEPS_IN_ORDER = [
  CONFIRM_STEP,
  CHECKOUT_STEP,
  NODE_STEP,
  INSTALL_STEP,
  LEGAL_GATE_STEP,
  PROD_KEY_STEP,
  SETTINGS_STEP,
  KEY_STEP,
  FINGERPRINT_STEP,
  USERS_STEP,
  AUTH_STEP,
  CONVEX_STEP,
  OPEN_STEP,
  SUMMARY_STEP,
];
// The steps with a condition; every other step runs only after every step
// before it passed.
const OWN_CONDITIONS: Readonly<Record<string, string>> = {
  [CONFIRM_STEP]: "${{ !inputs.empty_deployment }}",
  [LEGAL_GATE_STEP]: "${{ env.INSTALL_KIND == 'customer' }}",
  [SUMMARY_STEP]: "${{ always() }}",
};
const DEPLOY_KEY = "${{ secrets.CONVEX_DEPLOY_KEY }}";
const FINGERPRINT_INPUT = "${{ inputs.setup_code_fingerprint }}";
// A code made from the bytes 0 to 15 (src/domain/setupCode.test.ts).
const SETUP_CODE = "000G4-0R40M-30E20-9185G-R38E1";
const EXPIRES_AT = 1_765_000_000_000;
const VENDOR_CONTACT = "mailto:security@vendor.example.test";
const STAGING_CONVEX_URL = "https://calm-heron-456.eu-west-1.convex.cloud";
const CUSTOMER_CONVEX_URL = "https://happy-otter-123.convex.cloud";
const CUSTOM_DOMAIN = "https://api.records.acme.example.test";
const KEY_SECRET = "s3cret-part-of-the-key";
const REPOSITORY_URL = "https://github.com/example-org/example-repo";
// What `convex data users --format jsonLines` prints for one account.
const USER_DOCUMENT =
  '{"_id":"k17abc","email":"pilot@acme.example.test","name":"A Pilot"}\n';
// `npx --no-install convex …`, as the steps call it; records each call.
// - `convex data` lists FAKE_TABLES, and `convex data users --limit 1
//   --format jsonLines` prints FAKE_FIRST_USER; FAKE_CONVEX_FAILS fails both.
// - `convex deploy --cmd <cmd> --cmd-url-env-var-name <name>` runs --cmd with
//   the key's deployment's URLs (FAKE_CONVEX_URL and FAKE_CONVEX_SITE_URL),
//   and pushes only if it passes.
// - `convex run setupCode:open <args>` prints FAKE_OPEN_ANSWER, or fails with
//   FAKE_OPEN_REFUSAL.
// Any other call fails, so no real tool runs.
const FAKE_NPX = String.raw`#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const dir = process.env.FAKE_DIR;
const args = process.argv.slice(2);
const call = args.join(" ");
appendFileSync(dir + "/npx-calls.log", call + "\n");
const answers = {
  "--no-install convex data": process.env.FAKE_TABLES,
  "--no-install convex data users --limit 1 --format jsonLines":
    process.env.FAKE_FIRST_USER,
};
if (call in answers) {
  if (process.env.FAKE_CONVEX_FAILS) {
    console.error("Error: Unable to reach the deployment");
    process.exit(1);
  }
  process.stdout.write(answers[call] || "");
  process.exit(0);
}
if (call.startsWith("--no-install convex deploy ") &&
    args.includes("--cmd") && args.includes("--cmd-url-env-var-name")) {
  const env = { ...process.env };
  env[args[args.indexOf("--cmd-url-env-var-name") + 1]] = env.FAKE_CONVEX_URL;
  env.VITE_CONVEX_SITE_URL = env.FAKE_CONVEX_SITE_URL;
  const cmd = args[args.indexOf("--cmd") + 1];
  if (spawnSync("sh", ["-c", cmd], { env, stdio: "inherit" }).status !== 0)
    process.exit(1);
  appendFileSync(dir + "/convex-pushed.log", "pushed\n");
  process.exit(0);
}
if (args[2] === "run" && args[3] === "setupCode:open") {
  if (process.env.FAKE_OPEN_REFUSAL) {
    console.error(process.env.FAKE_OPEN_REFUSAL);
    process.exit(1);
  }
  process.stdout.write(process.env.FAKE_OPEN_ANSWER || "");
  process.exit(0);
}
console.error("The fake npx has no answer for: " + call);
process.exit(127);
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

  // The job sets it, so the settings check and the legal gate read one value.
  it("holds a customer install to the customer rules, as Deploy an install does", () => {
    const kind = jobInstallKind("first-time-setup.yml");

    expect(kind).toContain("'customer'");
    expect(kind).toBe(jobInstallKind("deploy-install.yml"));
    expect(step(SETTINGS_STEP).env).not.toHaveProperty("INSTALL_KIND");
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

// Every customer's privacy notice shows the vendor's error-report paragraph,
// and setup opens for only 7 days, so a customer install waits for approval
// before anything here changes it.
describe("First-time setup: the legal launch gate", () => {
  const deployGate = () =>
    workflowSteps(readWorkflow("deploy-install.yml")).find(
      ({ name }) => name === LEGAL_GATE_STEP,
    );

  it("runs Deploy an install's gate on a customer install, never on staging or the demo", () => {
    expect(step(LEGAL_GATE_STEP).condition).toBe(
      "${{ env.INSTALL_KIND == 'customer' }}",
    );
    expect(step(LEGAL_GATE_STEP).script).toBe(deployGate()?.script);
  });

  // The gate bundles TypeScript with esbuild, which npm ci installs.
  it("runs right after the dependencies are installed, with no variables of its own", () => {
    const names = workflowSteps(readWorkflow("first-time-setup.yml")).map(
      ({ name }) => name,
    );

    expect(names.indexOf(LEGAL_GATE_STEP)).toBe(
      names.indexOf(INSTALL_STEP) + 1,
    );
    expect(step(LEGAL_GATE_STEP).env).toEqual({});
  });

  it("stops setup and names each problem while the shipped facts have any", () => {
    const problems = legalLaunchProblems(VENDOR_LEGAL_FACTS);
    const run = runStep(LEGAL_GATE_STEP, {});

    expect(run.status).toBe(problems.length ? 1 : 0);
    for (const problem of problems) expect(run.output).toContain(problem);
    if (problems.length)
      expect(run.output).toContain(
        "::error::A customer install is neither set up nor deployed until a lawyer has approved the error-report wording in its privacy notice and the facts it names are settled (docs/error-reports.md). This run stopped before changing the install.",
      );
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

  it("checks the key against the address the settings name", () => {
    expect(step(KEY_STEP).env.EXPECTED_CONVEX_URL).toBe(
      "${{ steps.settings.outputs.convex-url }}",
    );
  });
});

// GitHub reads these from the YAML; no step's shell can show them working.
describe("First-time setup: how its guard steps are wired", () => {
  const steps = () => workflowSteps(readWorkflow("first-time-setup.yml"));

  it("runs every check before the first step that writes to the deployment", () => {
    expect(steps().map(({ name }) => name)).toEqual(STEPS_IN_ORDER);
  });

  // An `if: false` or an `always()` would switch a check off, or let a write
  // run after a check failed.
  it("runs each step under exactly its own condition", () => {
    expect(steps().map(({ condition }) => condition)).toEqual(
      STEPS_IN_ORDER.map((name) => OWN_CONDITIONS[name] ?? ""),
    );
  });

  // With continue-on-error, a refused key fails its step and the job goes on.
  it("lets no step fail without stopping the job", () => {
    expect(
      readWorkflow("first-time-setup.yml").filter((line) =>
        /^\s*continue-on-error:/.test(line),
      ),
    ).toEqual([]);
  });

  // An output read through an id no earlier step sets reads as "".
  it("reads only the outputs of earlier steps, by ids they set", () => {
    const all = steps();
    const ids = all.map(({ id }) => id);

    for (const [at, { name, lines }] of all.entries())
      for (const id of outputsRead(lines))
        expect(ids.slice(0, at), `${name} reads steps.${id}`).toContain(id);
    expect(ids.filter(Boolean)).toEqual(["settings", "open"]);
  });

  // npm ci runs dependencies' install scripts in the checkout.
  it("keeps the checkout's token out of the repository", () => {
    expect(blockUnder(step(CHECKOUT_STEP).lines, "        with:")).toContain(
      "          persist-credentials: false",
    );
  });
});

// npm ci runs dependencies' install scripts, and anyone who can read the run
// reads the Summary: each secret goes only to the steps the header names.
describe("First-time setup: where each secret goes", () => {
  it("hands each secret to exactly the steps that use it, and to nothing else", () => {
    expect(secretReach(readWorkflow("first-time-setup.yml"))).toEqual({
      CONVEX_DEPLOY_KEY: [
        PROD_KEY_STEP,
        KEY_STEP,
        USERS_STEP,
        AUTH_STEP,
        CONVEX_STEP,
        OPEN_STEP,
      ],
    });
  });

  it("hands the open step no secret but the deploy key", () => {
    expect(step(OPEN_STEP).env).toEqual({
      CONVEX_DEPLOY_KEY: DEPLOY_KEY,
      SETUP_CODE_FINGERPRINT: FINGERPRINT_INPUT,
    });
  });
});

// The reach maps of First-time setup and Deploy an install rest on this scan.
describe("secretReach", () => {
  // A reusable workflow declaring TOKEN, and one job whose first step reads
  // nothing; `extra` lines follow it.
  const workflow = (...extra: string[]) => [
    "on:",
    "  workflow_call:",
    "    secrets:",
    "      TOKEN:",
    "        required: true",
    "jobs:",
    "  run:",
    "    steps:",
    "      - name: First",
    "        run: echo",
    ...extra,
  ];

  it.each([
    ["dot form", "${{ secrets.TOKEN }}", "TOKEN"],
    ["bracket form, single quotes", "${{ secrets['TOKEN'] }}", "TOKEN"],
    ["bracket form, double quotes", '${{ secrets[ "TOKEN" ] }}', "TOKEN"],
    ["toJSON(secrets)", "${{ toJSON(secrets) }}", ALL_SECRETS],
    ["the whole context", "${{ secrets }}", ALL_SECRETS],
  ])("finds a step reading a secret in %s", (_form, value, secret) => {
    const lines = workflow(
      "      - run: x",
      "        env:",
      `          A: ${value}`,
    );

    expect(secretReach(lines)).toEqual({ [secret]: ["(unnamed) run: x"] });
  });

  it("reads neither comments nor the secrets a reusable workflow declares", () => {
    expect(secretReach(workflow("      # ${{ secrets.TOKEN }}"))).toEqual({});
  });

  it("finds a secret on the job, before its steps", () => {
    const lines = workflow();
    lines.splice(
      lines.indexOf("    steps:"),
      0,
      "    env:",
      "      A: ${{ secrets.TOKEN }}",
    );

    expect(secretReach(lines)).toEqual({ TOKEN: [BEFORE_STEPS] });
  });
});

// The key check cannot see a custom domain's deployment, a known gap, so
// this read-only check is what stops setup:auth from writing to a deployment
// that already has accounts.
describe("First-time setup: a deployment that already has users", () => {
  it.each([
    ["it has no users table", "There are no tables in the deployment.\n", ""],
    ["its users table is empty", "authAccounts\nusers\n", ""],
  ])("goes on when %s", (_case, tables, firstUser) => {
    const run = runUsersStep(tables, firstUser);

    expect(run.status).toBe(0);
    expect(run.output).not.toContain("::error::");
  });

  it("stops before anything changes, without printing the account it found", () => {
    const run = runUsersStep("authAccounts\nusers\n", USER_DOCUMENT);

    expect(run.status).toBe(1);
    expect(run.output).toContain(
      "::error::This production deployment already has users",
    );
    expect(run.output).not.toContain("pilot@acme.example.test");
    expect(readLog("npx-calls.log")).toEqual([
      "--no-install convex data",
      "--no-install convex data users --limit 1 --format jsonLines",
    ]);
  });

  it("stops when it cannot read the deployment", () => {
    const run = runStep(USERS_STEP, { FAKE_CONVEX_FAILS: "yes" });

    expect(run.status).not.toBe(0);
    expect(run.output).not.toContain("it is empty");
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
});

// The customer makes the code on their own device and sends only its
// fingerprint, so neither the operator nor the run's log ever holds the code.
describe("First-time setup: opening first-administrator setup", () => {
  it("asks for the customer's fingerprint, and no administrator's details", () => {
    const inputs = blockUnder(
      readWorkflow("first-time-setup.yml"),
      "    inputs:",
    );

    expect(blockUnder(inputs, "      setup_code_fingerprint:")).toEqual(
      expect.arrayContaining([
        "        type: string",
        "        required: true",
      ]),
    );
    expect(inputs.join("\n")).not.toMatch(/admin_name|admin_email/);
  });

  it("passes the fingerprint through the environment, never into a run script", () => {
    const steps = workflowSteps(readWorkflow("first-time-setup.yml"));

    for (const { name, script } of steps)
      expect(script, name).not.toContain("inputs.setup_code_fingerprint");
    expect(step(FINGERPRINT_STEP).env).toEqual({
      SETUP_CODE_FINGERPRINT: FINGERPRINT_INPUT,
    });
  });

  it("passes a well-formed fingerprint without contacting the deployment", async () => {
    const run = runStep(FINGERPRINT_STEP, {
      SETUP_CODE_FINGERPRINT: await fingerprint(),
    });

    expect(run.status).toBe(0);
    expect(readLog("npx-calls.log")).toEqual([]);
  });

  it.each([
    ["a damaged fingerprint", "sc1.not-a-fingerprint", FINGERPRINT_INVALID],
    ["a pasted setup code", SETUP_CODE, "holds a setup code"],
  ])("stops on %s before any Convex step", (_case, value, problem) => {
    const run = runStep(FINGERPRINT_STEP, { SETUP_CODE_FINGERPRINT: value });

    expect(run.status).toBe(1);
    expect(run.output).toContain(problem);
    expect(run.output).not.toContain(value);
    expect(readLog("npx-calls.log")).toEqual([]);
  });

  it("opens setup with the fingerprint and hands on when it closes", async () => {
    const value = await fingerprint();
    const run = runStep(OPEN_STEP, {
      SETUP_CODE_FINGERPRINT: value,
      FAKE_OPEN_ANSWER: JSON.stringify({ expiresAt: EXPIRES_AT }),
    });

    expect(run.status).toBe(0);
    expect(readLog("npx-calls.log")).toEqual([
      `--no-install convex run setupCode:open ${JSON.stringify({ fingerprint: value })}`,
    ]);
    expect(stepOutput()).toBe(
      `expires-at=${new Date(EXPIRES_AT).toISOString()}\n`,
    );
  });

  it("fails when the deployment refuses to open setup", async () => {
    const run = runStep(OPEN_STEP, {
      SETUP_CODE_FINGERPRINT: await fingerprint(),
      FAKE_OPEN_REFUSAL:
        "This install already has accounts; setup stays closed.",
    });

    expect(run.status).toBe(1);
    expect(run.output).toContain("setup stays closed");
    expect(stepOutput()).toBe("");
  });

  it("tells the operator where the customer claims, and never prints the fingerprint in the summary", async () => {
    const value = await fingerprint();
    const text = runSummary({
      OPEN_OUTCOME: "success",
      EXPIRES_AT: "2025-12-06T05:46:40.000Z",
      SETUP_CODE_FINGERPRINT: value,
    });

    expect(text).toContain(
      "Setup is open until 2025-12-06T05:46:40.000Z. Next: " +
        `[Deploy an install](${REPOSITORY_URL}/actions/workflows/deploy-install.yml) for staging, ` +
        "then tell the customer to claim at https://records-staging.vendor.workers.dev/setup. " +
        "You never receive their code. If it is lost or expires, ask for a new fingerprint and run First-time setup again.",
    );
    expect(text).not.toContain(value);
    expect(step(SUMMARY_STEP).env).toMatchObject({
      OPEN_OUTCOME: "${{ steps.open.outcome }}",
      EXPIRES_AT: "${{ steps.open.outputs.expires-at }}",
      DEPLOY_ENVIRONMENT: "${{ inputs.environment }}",
      SITE_URL: "${{ steps.settings.outputs.site-url }}",
    });
    expect(step(SUMMARY_STEP).env).not.toHaveProperty("SETUP_CODE_FINGERPRINT");
  });

  it("says setup did not open when the open step did not succeed", () => {
    const text = runSummary({ OPEN_OUTCOME: "skipped", EXPIRES_AT: "" });

    expect(text).toContain("Setup was not opened.");
    expect(text).not.toContain("claim at");
  });
});

// The job's INSTALL_KIND expression in a workflow.
function jobInstallKind(file: string): string | undefined {
  return blockUnder(readWorkflow(file), "    env:")
    .find((line) => line.startsWith("      INSTALL_KIND: "))
    ?.slice("      INSTALL_KIND: ".length);
}

function step(name: string): WorkflowStep {
  const found = workflowSteps(readWorkflow("first-time-setup.yml")).find(
    (candidate) => candidate.name === name,
  );
  if (found === undefined)
    throw new Error(`first-time-setup.yml has no step "${name}".`);
  return found;
}

// The ids of the steps whose outputs these lines read, comments aside.
function outputsRead(lines: readonly string[]): string[] {
  const code = lines.filter((line) => !line.trim().startsWith("#")).join("\n");
  return [...code.matchAll(/steps\.([\w-]+)\./g)].map((read) => read[1]);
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

function runUsersStep(tables: string, firstUser: string): StepRun {
  return runStep(USERS_STEP, {
    FAKE_TABLES: tables,
    FAKE_FIRST_USER: firstUser,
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

// The fingerprint of SETUP_CODE, as the customer's setup-code page shows it.
async function fingerprint(): Promise<string> {
  return fingerprintOf(await setupCodeHashes(SETUP_CODE.replace(/-/g, "")));
}

// Runs the Summary for staging after a run whose open step ended as given.
function runSummary(env: NodeJS.ProcessEnv): string {
  const summary = path.join(dir, "summary.md");
  const run = runStep(SUMMARY_STEP, {
    JOB_STATUS: "success",
    DEPLOY_ENVIRONMENT: "staging",
    SITE_URL: "https://records-staging.vendor.workers.dev",
    REPOSITORY_URL,
    GITHUB_STEP_SUMMARY: summary,
    ...env,
  });
  expect(run.status).toBe(0);
  return readFileSync(summary, "utf8");
}

function readLog(name: string): string[] {
  const file = path.join(dir, name);
  const text = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  return text === "" ? [] : text.split("\n");
}
