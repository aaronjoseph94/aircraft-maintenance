/**
 * Responsibility: Pins the setup-code page in a real browser: opened offline
 *   from a saved file, its policy lets its own script run and it makes a code
 *   and fingerprint while making no request it can see; and a page restored
 *   from the back-forward cache shows the code no more.
 * Layer: Test. Playwright spec against docs/guide/setup-code.html, as a file
 *   and from a loopback server; it needs neither the build's server nor a
 *   backend.
 * Dependencies: @playwright/test, node:crypto, node:fs, node:http, node:path,
 *   node:url.
 *
 * scripts/setupCodeGenerator.test.ts pins the policy's hashes to the inline
 * text; only a browser shows that it accepts them and that Web Crypto runs
 * on a page opened from a file. A navigation is the one exit the page's
 * policy cannot block, so the test clicks every button, runs timers forward
 * and waits, to catch a delayed one. A longer delay that is not a timer is
 * left to the word list in that unit test and the published hash.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test, expect } from "@playwright/test";

const PAGE_FILE = path.resolve("docs/guide/setup-code.html");
const PAGE_URL = pathToFileURL(PAGE_FILE).href;
const CODE_SHAPE = /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/;
// Longer than a person would watch the page for a code to leave it.
const TIMERS_RUN_MS = 10 * 60_000;
// Real time for a delay that is not a JS timer (a meta refresh, a message
// loop) to run out and its request to reach the route.
const SETTLE_MS = 4_000;
// Playwright launches Chromium with the back-forward cache off.
const BACK_FORWARD_CACHE_OFF = "--disable-back-forward-cache";

test("makes a code and its fingerprint offline from a saved file, making no request it can see", async ({
  page,
  context,
}) => {
  await context.setOffline(true);
  const requests: string[] = [];
  const problems: string[] = [];
  // On the context, so a popup's or a worker's requests count too.
  context.on("request", (request) => requests.push(request.url()));
  context.on("page", (opened) => problems.push(`opened ${opened.url()}`));
  // Anything but the page itself, service workers' requests included.
  await context.route("**/*", (route) =>
    route.request().url() === PAGE_URL ? route.continue() : route.abort(),
  );
  page.on("console", (line) => {
    if (line.type() === "error") problems.push(line.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  await page.clock.install();
  await page.goto(PAGE_URL);
  await expect(page.getByRole("alert")).toBeHidden();
  await page.getByRole("button", { name: "Make a setup code" }).click();
  const code = (await page.locator("#code").textContent()) ?? "";
  expect(code).toMatch(CODE_SHAPE);
  await expect(page.locator("#fingerprint")).toHaveText(fingerprintOf(code));
  await expect(
    page.getByRole("button", { name: "Make a setup code" }),
  ).toBeHidden();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  for (const name of ["Copy the code", "Copy the fingerprint"])
    await page.getByRole("button", { name }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    fingerprintOf(code),
  );
  await page.clock.runFor(TIMERS_RUN_MS);
  await new Promise((settled) => setTimeout(settled, SETTLE_MS));
  expect(requests).toEqual([PAGE_URL]);
  expect(problems).toEqual([]);
  expect(context.pages()).toEqual([page]);
  expect(page.url()).toBe(PAGE_URL);
  expect(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
  ).toBe(0);
});

test("shows no code when Back restores the page from the back-forward cache", async ({
  playwright,
}) => {
  const server = await serveOnLoopback();
  const browser = await playwright.chromium.launch({
    ...test.info().project.use.launchOptions,
    ignoreDefaultArgs: [BACK_FORWARD_CACHE_OFF],
  });
  try {
    const page = await browser.newPage();
    const origin = `http://127.0.0.1:${portOf(server)}`;
    await page.goto(`${origin}/`);
    await page.getByRole("button", { name: "Make a setup code" }).click();
    await expect(page.locator("#code")).toHaveText(CODE_SHAPE);
    // A window property survives a restore from the cache, not a reload.
    await page.evaluate(() => Object.assign(window, { cached: true }));
    await page.goto(`${origin}/elsewhere`);
    await page.goBack({ waitUntil: "commit" });
    await expect.poll(() => page.evaluate(() => "cached" in window)).toBe(true);
    await expect(page.locator("#gone")).toBeVisible();
    await expect(page.locator("#code")).toHaveText("");
  } finally {
    await browser.close();
    server.close();
  }
});

// The same digests as src/domain/setupCode.ts, from Node's own SHA-256.
function fingerprintOf(code: string): string {
  const plain = code.replace(/-/g, "");
  const digest = (text: string) =>
    createHash("sha256").update(text).digest("base64url");
  return `sc1.${digest(`selector|${plain.slice(0, 15)}`)}.${digest(`code|${plain}`)}`;
}

// The page at "/", and a blank page anywhere else to navigate away to.
async function serveOnLoopback(): Promise<Server> {
  const page = readFileSync(PAGE_FILE);
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(
      request.url === "/" ? page : "<!doctype html><title>x</title>",
    );
  });
  await new Promise<void>((listening) =>
    server.listen(0, "127.0.0.1", listening),
  );
  return server;
}

function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("The loopback server has no port.");
  return address.port;
}
