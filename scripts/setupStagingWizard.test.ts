/**
 * Responsibility: Pins how the staging wizard gets staging its first
 *   administrator: through a setup code, claimed at the site's setup page.
 * Layer: Test. Sources scripts/setup-staging.sh without its last line, with
 *   fake `curl` and `gh`; never contacts GitHub, Convex or the site.
 * Dependencies: vitest, node:fs, node:os, node:path, bash,
 *   tests/fixtures/workflowFile.ts, scripts/setup-staging.sh.
 *
 * Staging claims like a customer's install, so no stage may keep a password
 * for the first administrator, and the wizard never reads the code.
 *
 * @vitest-environment node
 */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runStepScript, type StepRun } from "../tests/fixtures/workflowFile";

const WIZARD = path.resolve(import.meta.dirname, "setup-staging.sh");
// Everything but the last line, which runs the wizard.
const SOURCE_WIZARD = `source <(sed '$d' '${WIZARD}')`;
const STAGING_CONVEX_URL = "https://happy-otter-123.convex.cloud";
const OLD_PASSWORD = "FIRST_ADMIN_PASSWORD";
const EMAIL_ENV = {
  STAGING_WORKER_NAME: "records-staging",
  STAGING_WORKERS_SUBDOMAIN: "vendor",
};
// Logs each argument on its own line, then answers like `curl -f`: the
// body, or exit 22 when there is none.
const FAKE_CURL = `#!/usr/bin/env bash
printf '%s\\n' "$@" > "$CURL_LOG"
[[ -n "\${FAKE_ANSWER:-}" ]] || exit 22
printf '%s' "$FAKE_ANSWER"
`;
// Answers every listing with the names in FAKE_NAMES.
const FAKE_GH = `#!/usr/bin/env bash
printf '%s\\n' \${FAKE_NAMES:-}
`;

let fakes: string;

beforeEach(() => {
  fakes = mkdtempSync(path.join(tmpdir(), "staging-wizard-"));
  writeFileSync(path.join(fakes, "curl"), FAKE_CURL, { mode: 0o755 });
  writeFileSync(path.join(fakes, "gh"), FAKE_GH, { mode: 0o755 });
});

afterEach(() => {
  rmSync(fakes, { recursive: true, force: true });
});

describe("the staging wizard's first administrator", () => {
  it("keeps no FIRST_ADMIN_PASSWORD among the names only an install may hold", () => {
    expect(linesOf(runWizard(`printf '%s\\n' $INSTALL_NAMES`))).toEqual([
      "CONVEX_DEPLOY_KEY",
      "CLOUDFLARE_API_TOKEN",
      "CLOUDFLARE_ACCOUNT_ID",
      "INSTALL_SETTINGS",
    ]);
  });

  it("claims staging straight after its first deploy, and has no password stage", () => {
    const stages = linesOf(
      runWizard(`printf '%s\\n' "\${STAGE_FUNCTIONS[@]}"`),
    );
    const deploy = stages.indexOf("stage_first_deploy");
    expect(stages.indexOf("stage_first_time_setup")).toBeLessThan(deploy);
    expect(stages[deploy + 1]).toBe("stage_claim_staging");
    expect(stages).not.toContain("stage_admin_password");
    expect(runWizard("declare -F stage_admin_password").status).toBe(1);
  });

  it("counts staging as claimed only when setupCode:status answers ready", () => {
    expect(claimedWith(answer("ready")).status).toBe(0);
    expect(claimedWith(answer("open")).status).toBe(1);
    expect(claimedWith(answer("waiting")).status).toBe(1);
    expect(
      claimedWith('{"status":"error","errorMessage":"ready"}').status,
    ).toBe(1);
    expect(claimedWith("not json").status).toBe(1);
    expect(claimedWith(undefined).status).toBe(1);
  });

  it("lists staging as still to do when the claim stage finds it unclaimed", () => {
    expect(claimStageWith(answer("open"))).toEqual(["staging is set up"]);
    expect(claimStageWith(answer("ready"))).toEqual([]);
  });

  it("asks the deployment's query endpoint for setupCode:status", () => {
    claimedWith(answer("ready"));
    const args = linesOf({
      status: 0,
      output: readFileSync(curlLog(), "utf8"),
    });
    expect(args).toContain(`${STAGING_CONVEX_URL}/api/query`);
    expect(args).toContain("-fsS");
    const body = args[args.indexOf("-d") + 1];
    expect(JSON.parse(body)).toEqual({
      path: "setupCode:status",
      args: {},
      format: "json",
    });
  });

  it("still refuses a FIRST_ADMIN_PASSWORD left on staging by the old setup", () => {
    const check = "holds_no_old_admin_password staging";
    expect(
      runWizard(check, { FAKE_NAMES: `CONVEX_DEPLOY_KEY ${OLD_PASSWORD}` })
        .status,
    ).toBe(1);
    expect(runWizard(check, { FAKE_NAMES: "CONVEX_DEPLOY_KEY" }).status).toBe(
      0,
    );
    expect(bodyOf("stage_names_in_place")).toContain(
      "holds_no_old_admin_password",
    );
    expect(bodyOf("staging_ready")).toContain("holds_no_old_admin_password");
    expect(bodyOf("staging_ready")).toContain("setup_claimed");
  });

  it("has the vendor enter staging's Resend key in the app straight after the claim", () => {
    const stages = linesOf(
      runWizard(`printf '%s\\n' "\${STAGE_FUNCTIONS[@]}"`),
    );
    expect(stages[stages.indexOf("stage_claim_staging") + 1]).toBe(
      "stage_email_sending",
    );
    const body = bodyOf("stage_email_sending");
    expect(body).toContain('open_url "$(site_url)"');
    expect(body).toContain("Settings → System → Email sending");
    expect(body).toMatch(
      /verify "Email sending shows On with an accepted test"\s+confirm/,
    );
    expect(body).toContain("RESEND_");
  });

  it("keeps an earlier run's confirmed email sending, and asks no more", () => {
    const stage = `open_url() { echo "OPEN $1"; }\nstage_email_sending <<<'y'`;
    const first = runWizard(stage, EMAIL_ENV);
    expect(first.output).toContain("OPEN https://resend.com");
    expect(
      readFileSync(path.join(fakes, ".env.staging-wizard"), "utf8"),
    ).toContain("STAGING_EMAIL_ACCEPTED='yes'");
    const rerun = runWizard(stage, EMAIL_ENV);
    expect(rerun.status).toBe(0);
    expect(rerun.output).not.toContain("OPEN");
    expect(rerun.output).toContain("confirmed on an earlier run");
  });

  it("remembers nothing when the email check is skipped", () => {
    const run = runWizard(
      `open_url() { :; }\nstage_email_sending <<<'n'\necho\nprintf '%s\\n' "\${SKIPPED[@]}"`,
      EMAIL_ENV,
    );
    expect(run.output).toContain(
      "Email sending shows On with an accepted test",
    );
    expect(existsSync(path.join(fakes, ".env.staging-wizard"))).toBe(false);
  });

  it("never reads the setup code, a password or a key at the terminal", () => {
    for (const stage of [
      "stage_first_time_setup",
      "stage_claim_staging",
      "stage_email_sending",
    ]) {
      expect(bodyOf(stage)).not.toMatch(
        /^\s*(ask|ask_secret|ask_valid|read)\b/m,
      );
      expect(bodyOf(stage)).not.toContain("set_secret");
    }
  });
});

function runWizard(
  commands: string,
  env: Readonly<Record<string, string>> = {},
): StepRun {
  return runStepScript(`${SOURCE_WIZARD}\n${commands}`, {
    cwd: fakes,
    env: {
      PATH: `${fakes}:${process.env.PATH ?? ""}`,
      CURL_LOG: curlLog(),
      STAGING_CONVEX_URL,
      ...env,
    },
  });
}

function claimedWith(fakeAnswer: string | undefined): StepRun {
  return runWizard(
    "setup_claimed",
    fakeAnswer === undefined ? {} : { FAKE_ANSWER: fakeAnswer },
  );
}

// Runs the claim stage with no answer to its prompts, so a failed check is
// skipped, and returns what it left still to do. No browser opens; `echo`
// ends the unanswered prompt's line.
function claimStageWith(fakeAnswer: string): string[] {
  const run = runWizard(
    `open_url() { :; }\nstage_claim_staging\necho\nprintf '%s\\n' "\${SKIPPED[@]}"`,
    {
      FAKE_ANSWER: fakeAnswer,
      STAGING_WORKER_NAME: "records-staging",
      STAGING_WORKERS_SUBDOMAIN: "vendor",
    },
  );
  expect(run.status).toBe(0);
  return linesOf(run).filter((line) => line === "staging is set up");
}

// The shape Convex's HTTP API answers a query with.
function answer(value: string): string {
  return JSON.stringify({ status: "success", value });
}

function bodyOf(functionName: string): string {
  const run = runWizard(`declare -f ${functionName}`);
  expect(run.status).toBe(0);
  return run.output;
}

function curlLog(): string {
  return path.join(fakes, "curl.log");
}

function linesOf(run: StepRun): string[] {
  return run.output.split("\n").filter((line) => line !== "");
}
