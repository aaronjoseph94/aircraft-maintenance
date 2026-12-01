/**
 * Responsibility: Pins assert-convex-url.mjs, the deploy guard that refuses a
 *   Convex deploy key for another install's deployment: both modes' passes,
 *   refusals and exact messages, and the variables each requires.
 * Layer: Test. Runs the script in a child process with only the given
 *   variables set.
 * Dependencies: vitest, scripts/assert-convex-url.mjs.
 *
 * @vitest-environment node
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "assert-convex-url.mjs");
const CLOUD = "https://happy-otter-123.convex.cloud";
const SITE = "https://happy-otter-123.convex.site";
const OTHER_CLOUD = "https://calm-fox-9.convex.cloud";
const OTHER_SITE = "https://calm-fox-9.convex.site";
const KEY_SECRET = "s3cr3t-admin-key";
// What `convex deploy --cmd` hands the script for a Vite project, plus the
// URLs the deploy step reads from INSTALL_SETTINGS.
const DEPLOYING = {
  CONVEX_URL: CLOUD,
  VITE_CONVEX_SITE_URL: SITE,
  EXPECTED_CONVEX_URL: CLOUD,
  EXPECTED_CONVEX_SITE_URL: SITE,
};
const KEY_CHECK = {
  CONVEX_DEPLOY_KEY: `prod:happy-otter-123|${KEY_SECRET}`,
  EXPECTED_CONVEX_URL: CLOUD,
};

describe("assert-convex-url.mjs while deploying", () => {
  it("passes when the deployment and its site are the ones INSTALL_SETTINGS names", () => {
    const run = assertUrls(DEPLOYING);

    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      `Convex deployment ${CLOUD} and ${SITE} match INSTALL_SETTINGS.\n`,
    );
  });

  it("compares origins, so a trailing slash on either side still matches", () => {
    const run = assertUrls({
      ...DEPLOYING,
      CONVEX_URL: `${CLOUD}/`,
      EXPECTED_CONVEX_SITE_URL: `${SITE}/`,
    });

    expect(run.status).toBe(0);
  });

  it("reads CONVEX_SITE_URL only when VITE_CONVEX_SITE_URL is not set", () => {
    const fallback = { VITE_CONVEX_SITE_URL: undefined, CONVEX_SITE_URL: SITE };

    expect(assertUrls({ ...DEPLOYING, ...fallback }).status).toBe(0);
    expect(
      assertUrls({ ...DEPLOYING, CONVEX_SITE_URL: OTHER_SITE }).status,
    ).toBe(0);
  });

  it("refuses another deployment, naming both", () => {
    const run = assertUrls({ ...DEPLOYING, CONVEX_URL: OTHER_CLOUD });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      `The deploy key's deployment is ${OTHER_CLOUD}, but INSTALL_SETTINGS names ${CLOUD}. ` +
        `If ${CLOUD} is a custom domain, make it the deployment's canonical URL in the Convex dashboard. ` +
        "Nothing was deployed.\n",
    );
    expect(run.stdout).toBe("");
  });

  it("refuses another site, as for a custom domain that is not canonical", () => {
    const custom = "https://actions.example.org";
    const run = assertUrls({
      ...DEPLOYING,
      VITE_CONVEX_SITE_URL: OTHER_SITE,
      EXPECTED_CONVEX_SITE_URL: custom,
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      `The deploy key's deployment is ${OTHER_SITE}, but INSTALL_SETTINGS names ${custom}. ` +
        `If ${custom} is a custom domain, make it the deployment's canonical URL in the Convex dashboard. ` +
        "Nothing was deployed.\n",
    );
  });

  it.each(["CONVEX_URL", "EXPECTED_CONVEX_URL", "EXPECTED_CONVEX_SITE_URL"])(
    "refuses without %s, naming it",
    (name) => {
      const run = assertUrls({ ...DEPLOYING, [name]: undefined });

      expect(run.status).toBe(1);
      expect(run.stderr).toBe(`${name} is not set.\n`);
    },
  );

  // An unset GitHub variable or step output expands to an empty string.
  it("counts an empty variable as not set", () => {
    const run = assertUrls({ ...DEPLOYING, EXPECTED_CONVEX_URL: "" });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe("EXPECTED_CONVEX_URL is not set.\n");
  });

  it("refuses without either site variable, naming both", () => {
    const run = assertUrls({ ...DEPLOYING, VITE_CONVEX_SITE_URL: undefined });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      "Neither VITE_CONVEX_SITE_URL nor CONVEX_SITE_URL is set.\n",
    );
  });

  it("refuses a value that is not a URL, naming the variable", () => {
    const run = assertUrls({
      ...DEPLOYING,
      EXPECTED_CONVEX_URL: "happy-otter-123",
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe("EXPECTED_CONVEX_URL is not a valid URL.\n");
  });

  it.each([
    ["CONVEX_URL", "http://happy-otter-123.convex.cloud"],
    ["VITE_CONVEX_SITE_URL", "http://happy-otter-123.convex.site"],
    ["EXPECTED_CONVEX_URL", "http://happy-otter-123.convex.cloud"],
    ["EXPECTED_CONVEX_SITE_URL", "http://happy-otter-123.convex.site"],
  ])("refuses %s when it is not https, naming it", (name, url) => {
    const run = assertUrls({ ...DEPLOYING, [name]: url });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(`${name} must be an https URL.\n`);
  });

  // Both origins would read "null", and so compare equal.
  it("refuses two URLs of a scheme with no origin", () => {
    const run = assertUrls({
      ...DEPLOYING,
      CONVEX_URL: "foo:bar",
      EXPECTED_CONVEX_URL: "foo:bar",
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe("CONVEX_URL must be an https URL.\n");
  });
});

describe("assert-convex-url.mjs --from-deploy-key", () => {
  it("passes a deploy key for the deployment INSTALL_SETTINGS names", () => {
    const run = checkKey(KEY_CHECK);

    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      "The deploy key's deployment, happy-otter-123, matches INSTALL_SETTINGS.\n",
    );
  });

  it("compares the key's name with the host's first label, region and all", () => {
    const regional = "https://happy-otter-123.eu-west-1.convex.cloud/";

    expect(
      checkKey({ ...KEY_CHECK, EXPECTED_CONVEX_URL: regional }).status,
    ).toBe(0);
  });

  it("refuses a key for another deployment without printing the key's secret", () => {
    const run = checkKey({ ...KEY_CHECK, EXPECTED_CONVEX_URL: OTHER_CLOUD });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      `The deploy key's deployment is happy-otter-123, but INSTALL_SETTINGS names ${OTHER_CLOUD}. Nothing was deployed.\n`,
    );
    expect(run.stderr + run.stdout).not.toContain(KEY_SECRET);
  });

  it("passes a custom domain with a notice that the deploy step checks it", () => {
    const run = checkKey({
      ...KEY_CHECK,
      EXPECTED_CONVEX_URL: "https://api.example.org",
    });

    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      "A custom domain can be checked only while deploying; the Convex deploy step checks it.\n",
    );
  });

  it("refuses an EXPECTED_CONVEX_URL that is not https", () => {
    const run = checkKey({
      ...KEY_CHECK,
      EXPECTED_CONVEX_URL: "http://happy-otter-123.convex.cloud",
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe("EXPECTED_CONVEX_URL must be an https URL.\n");
  });

  it.each(["CONVEX_DEPLOY_KEY", "EXPECTED_CONVEX_URL"])(
    "refuses without %s, naming it",
    (name) => {
      const run = checkKey({ ...KEY_CHECK, [name]: undefined });

      expect(run.status).toBe(1);
      expect(run.stderr).toBe(`${name} is not set.\n`);
    },
  );

  // A preview or project key names a project, not one deployment.
  it.each([
    ["a preview key", `preview:team:project|${KEY_SECRET}`],
    ["a bare admin key", KEY_SECRET],
  ])("refuses %s, which names no single deployment", (_kind, key) => {
    const run = checkKey({ ...KEY_CHECK, CONVEX_DEPLOY_KEY: key });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      "CONVEX_DEPLOY_KEY is not a deployment key (<type>:<name>|<secret>).\n",
    );
    expect(run.stderr).not.toContain(KEY_SECRET);
  });
});

function assertUrls(variables: NodeJS.ProcessEnv) {
  return runScript([], variables);
}

function checkKey(variables: NodeJS.ProcessEnv) {
  return runScript(["--from-deploy-key"], variables);
}

// Only the given variables reach the script, so the runner's own Convex
// settings can never satisfy a check.
function runScript(args: string[], variables: NodeJS.ProcessEnv) {
  const env = Object.fromEntries(
    Object.entries(variables).filter(([, value]) => value !== undefined),
  );
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env,
  });
}
