/**
 * Responsibility: Claims an empty local install in a real browser: no
 *   privacy or terms link before either is published, sign-in offers setup,
 *   a wrong setup code is refused, and the claim signs the first
 *   administrator in without keeping the code on the device.
 * Layer: Test. Playwright spec; skips itself without an empty local backend.
 * Dependencies: @playwright/test, node:fs, node:util, scripts/setupCode.ts,
 *   src/domain (legalTexts, setupCode), tests/fixtures/setupClaim.ts.
 *
 * CI's browser suite has no backend, so this runs only on a fresh
 * `npm run dev:local`. It saves the administrator where `npm run test:local`
 * and live.spec.ts look for one; live.spec.ts reads that file when the run
 * starts, so it skips in the run that claims and passes in a later run,
 * after `npm run test:local` seeds its TEST-* data.
 */
import { test, expect, type Page, type WebSocket } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { openSetupWithNewCode } from "../../scripts/setupCode";
import { LEGAL_KINDS } from "../../src/domain/legalTexts";
import { SETUP_INVALID } from "../../src/domain/setupCode";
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
const LEGAL_QUERY = "legalTexts:published";

interface SyncMessage {
  type?: string;
  modifications?: { type?: string; queryId: number; udfPath?: string }[];
}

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
  // "No link" also holds while the answers load, and an unpublished text
  // shows nothing, so each check first waits for both answers to arrive.
  for (const path of ["/", "/setup"]) {
    const answered = legalTextsAnswered(page);
    await page.goto(path);
    await answered;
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

// Resolves once the backend has answered both legal-text queries on the
// page's next connection, read from the sync protocol's frames: the screen
// shows nothing for an unpublished text, so only the answers can say they
// arrived. Call it before the page opens.
function legalTextsAnswered(page: Page): Promise<void> {
  return new Promise((resolve) => {
    const watch = (socket: WebSocket) => {
      const asked = new Set<number>();
      const answered = new Set<number>();
      socket.on("framesent", ({ payload }) => noteAsked(payload, asked));
      socket.on("framereceived", ({ payload }) => {
        noteAnswered(payload, asked, answered);
        if (answered.size < LEGAL_KINDS.length) return;
        page.off("websocket", watch);
        resolve();
      });
    };
    page.on("websocket", watch);
  });
}

function noteAsked(payload: string | Buffer, asked: Set<number>) {
  for (const change of syncMessage(payload)?.modifications ?? [])
    if (change.type === "Add" && change.udfPath === LEGAL_QUERY)
      asked.add(change.queryId);
}

function noteAnswered(
  payload: string | Buffer,
  asked: Set<number>,
  answered: Set<number>,
) {
  const message = syncMessage(payload);
  if (message?.type !== "Transition") return;
  for (const change of message.modifications ?? [])
    if (asked.has(change.queryId)) answered.add(change.queryId);
}

// Only the fields these checks read; other frames are ignored.
function syncMessage(payload: string | Buffer): SyncMessage | null {
  try {
    return JSON.parse(payload.toString()) as SyncMessage;
  } catch (error) {
    // A frame that is not JSON is not a sync message this check reads.
    if (error instanceof SyntaxError) return null;
    throw error;
  }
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
