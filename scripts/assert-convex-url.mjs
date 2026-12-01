#!/usr/bin/env node
/**
 * Responsibility: Refuses a Convex deploy whose deploy key belongs to another
 *   deployment than the one INSTALL_SETTINGS names.
 * Layer: Script. Deploy guard; exits 1 on any refusal.
 * Dependencies: none.
 *
 * As `convex deploy --cmd`, it runs before the CLI pushes anything, with the
 * deployment's canonical URLs in CONVEX_URL (--cmd-url-env-var-name) and
 * VITE_CONVEX_SITE_URL (convex 1.49's name for a Vite project).
 * `--from-deploy-key` runs earlier, before any step changes anything, but can
 * check only a *.convex.cloud URL, whose first label is the key's deployment
 * name: a custom domain's deployment is known only to the CLI.
 */

const CLOUD_SUFFIX = ".convex.cloud";
const SITE_VARIABLES = ["VITE_CONVEX_SITE_URL", "CONVEX_SITE_URL"];
// A deployment key reads `<type>:<name>|<secret>`. Preview and project keys
// carry more `:` parts and name no single deployment, so they never match.
const DEPLOYMENT_KEY = /^[a-z]+:([^:|]+)\|/;

if (process.argv[2] === "--from-deploy-key") checkDeployKey();
else checkDeployedUrls();

function checkDeployedUrls() {
  const cloud = readUrl("CONVEX_URL").origin;
  const site = readUrl(siteVariable()).origin;
  const expectedCloud = readUrl("EXPECTED_CONVEX_URL").origin;
  const expectedSite = readUrl("EXPECTED_CONVEX_SITE_URL").origin;
  assertSameOrigin(cloud, expectedCloud);
  assertSameOrigin(site, expectedSite);
  console.log(`Convex deployment ${cloud} and ${site} match INSTALL_SETTINGS.`);
}

function checkDeployKey() {
  const expected = readUrl("EXPECTED_CONVEX_URL");
  const name = deploymentNameOf(readVariable("CONVEX_DEPLOY_KEY"));
  if (!expected.hostname.endsWith(CLOUD_SUFFIX)) {
    console.log(
      "A custom domain can be checked only while deploying; the Convex deploy step checks it.",
    );
    return;
  }
  if (name !== expected.hostname.split(".")[0])
    exitWithError(
      `The deploy key's deployment is ${name}, but INSTALL_SETTINGS names ${expected.origin}. Nothing was deployed.`,
    );
  console.log(
    `The deploy key's deployment, ${name}, matches INSTALL_SETTINGS.`,
  );
}

function assertSameOrigin(actual, expected) {
  if (actual === expected) return;
  exitWithError(
    `The deploy key's deployment is ${actual}, but INSTALL_SETTINGS names ${expected}. ` +
      `If ${expected} is a custom domain, make it the deployment's canonical URL in the Convex dashboard. ` +
      "Nothing was deployed.",
  );
}

// The message never quotes the key: everything after `|` is its secret.
function deploymentNameOf(key) {
  const name = key.match(DEPLOYMENT_KEY)?.[1];
  if (!name)
    exitWithError(
      "CONVEX_DEPLOY_KEY is not a deployment key (<type>:<name>|<secret>).",
    );
  return name;
}

function siteVariable() {
  const name = SITE_VARIABLES.find((variable) => process.env[variable]);
  if (!name) exitWithError(`Neither ${SITE_VARIABLES.join(" nor ")} is set.`);
  return name;
}

// Only https is compared: a URL of a scheme with no origin, such as `foo:bar`,
// reads as "null", so two of them would match.
function readUrl(name) {
  const text = readVariable(name);
  if (!URL.canParse(text)) exitWithError(`${name} is not a valid URL.`);
  const url = new URL(text);
  if (url.protocol !== "https:") exitWithError(`${name} must be an https URL.`);
  return url;
}

// An unset GitHub variable or step output expands to an empty string.
function readVariable(name) {
  const value = process.env[name];
  if (!value) exitWithError(`${name} is not set.`);
  return value;
}

function exitWithError(message) {
  console.error(message);
  process.exit(1);
}
