/**
 * Responsibility: Claims an empty local install in a real browser: no
 *   privacy or terms link before either is published, sign-in offers setup,
 *   a wrong setup code is refused, and the claim signs the first
 *   administrator in without keeping the code on the device.
 * Layer: Test. Playwright spec; skips itself without an empty local backend.
 * Dependencies: @playwright/test, node:fs, node:util, scripts/setupCode.ts,
 *   src/domain/setupCode.ts, tests/fixtures/setupClaim.ts.
 *
 * CI's browser suite has no backend, so this runs only on a fresh
 * `npm run dev:local`. It saves the administrator where `npm run test:local`
 * and live.spec.ts look for one; live.spec.ts reads that file when the run
 * starts, so it skips in the run that claims and passes in a later run,
 * after `npm run test:local` seeds its TEST-* data.
 */
import { test, expect, type Page } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { openSetupWithNewCode } from "../../scripts/setupCode";
import { SETUP_INVALID, SETUP_WAITING } from "../../src/domain/setupCode";
import { FIRST_ADMIN, wrongVerifier } from "../fixtures/setupClaim";

const ENV_FILE = ".env.local";
// Read by npm run test:local and live.spec.ts.
const LOCAL_ADMIN_FILE = ".env.local-admin.json";
const OVERVIEW_HEADING = "Your fleet, at a glance.";
// Never a real deployment: only the loopback backend npm run dev:local serves.
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
// A code's selector, the first 15 of its 25 characters, never leaves the
// claim; finding it on the device would mean the code was kept.
const SELECTOR_LENGTH = 15;
const LEGAL_LINK = /Privacy notice|Terms of use/;

// Runs before the claim (one worker, in file order); an install with no
// administrator cannot have published either text.
test("sign-in and /setup show no privacy or terms link while neither is published, and /privacy says it is not published yet", async ({
  page,
}) => {
  const status = await localSetupStatus();
  test.skip(
    status !== "waiting" && status !== "open",
    "Needs an empty local backend: run npm run dev:local on a fresh deployment.",
  );
  // "No link" also holds while the answers load, so each check first waits
  // for the setup status, which the screen asks for beside the legal texts.
  for (const path of ["/", "/setup"]) {
    await page.goto(path);
    await expect(answeredSetupStatus(page, path, status)).toBeVisible();
    await expect(page.getByRole("link", { name: LEGAL_LINK })).toHaveCount(0);
  }
  await page.goto("/privacy");
  await expect(
    page.getByText(/has not published its privacy notice yet\./),
  ).toBeVisible();
  await expect(page.getByText("[[")).toHaveCount(0);
});

test("sign-in offers setup, a wrong code is refused, and a claim signs the first administrator in", async ({
  page,
}) => {
  const status = await localSetupStatus();
  test.skip(
    status !== "waiting",
    "Needs an empty local backend: run npm run dev:local on a fresh deployment.",
  );
  const { code } = await openSetupWithNewCode();
  await page.goto("/");
  await page.getByRole("button", { name: "Set up this install" }).click();
  await expect(page).toHaveURL(/\/setup$/);
  await fillClaim(page, wrongVerifier(code));
  await expect(page.getByText(SETUP_INVALID)).toBeVisible();
  await fillClaim(page, code);
  await expect(
    page.getByRole("heading", { name: OVERVIEW_HEADING }),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
  const kept = await page.evaluate(() =>
    JSON.stringify({ ...localStorage, ...sessionStorage }),
  );
  expect(kept).not.toContain(code.replace(/-/g, "").slice(0, SELECTOR_LENGTH));
  const { name, email, password } = FIRST_ADMIN;
  writeFileSync(LOCAL_ADMIN_FILE, JSON.stringify({ email, name, password }), {
    mode: 0o600,
  });
});

// What a screen shows once the setup status has answered: the waiting
// notice, or the offer to set up on sign-in. /setup's form shows before
// the answer, so there an open status has no signal of its own.
function answeredSetupStatus(page: Page, path: string, status: unknown) {
  if (status === "waiting") return page.getByText(SETUP_WAITING).first();
  if (path === "/")
    return page.getByRole("button", { name: "Set up this install" });
  return page.getByRole("button", { name: "Create administrator" });
}

// The setup status of the loopback backend .env.local names; null without one.
async function localSetupStatus(): Promise<unknown> {
  if (!existsSync(ENV_FILE)) return null;
  const url = parseEnv(readFileSync(ENV_FILE, "utf8")).VITE_CONVEX_URL;
  if (!url || !LOOPBACK_HOSTS.has(new URL(url).hostname)) return null;
  const response = await fetch(`${url}/api/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: "setupCode:status",
      args: {},
      format: "json",
    }),
  });
  if (!response.ok)
    throw new Error(`The local backend answered ${response.status}.`);
  const answer: { status: string; value?: unknown } = await response.json();
  return answer.value;
}

async function fillClaim(page: Page, code: string) {
  await page.getByLabel("Setup code").fill(code);
  await page.getByLabel("Your name").fill(FIRST_ADMIN.name);
  await page.getByLabel("Email").fill(FIRST_ADMIN.email);
  await page.getByLabel("Password", { exact: true }).fill(FIRST_ADMIN.password);
  await page.getByLabel("Confirm password").fill(FIRST_ADMIN.password);
  await page.getByRole("button", { name: "Create administrator" }).click();
}
