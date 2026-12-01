/**
 * Responsibility: Pins error reporting in the browser: an offline start never
 *   needs its code, and nothing but error reports leaves the device.
 * Layer: Test. Playwright spec against the demo in a production build,
 *   served through the install's Worker (scripts/serve-dist.mjs).
 * Dependencies: @playwright/test, tests/fixtures/installControl.ts.
 *
 * The install names a DSN on a .test host, which never resolves, and every
 * request to it or to sentry.io is answered here, so no real Sentry is ever
 * contacted.
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { resetInstall, setInstall } from "../fixtures/installControl";

const HOME = "Your fleet, at a glance.";
const REPORTS_HOST = "errors.e2e.test";
const REPORTING = {
  schemaVersion: 1,
  demo: "offered",
  sentryDsn: `https://public@${REPORTS_HOST}/1`,
} as const;
const REPORTS_TRAFFIC = /^https:\/\/([^/]*\.)?(sentry\.io|e2e\.test)\//;
// What src/data/errorReporting.ts logs when its code cannot load.
const REPORTING_OFF = "Error reporting is off for this visit.";
// The release scripts/releaseBuild.ts gives a build without a release id.
// Sentry sends no session for it whatever the app allows, so a check that
// none leaves would pass on such a build without showing anything.
const NO_RELEASE = "development";

test.beforeEach(async ({ page, context, request }) => {
  await setInstall(request, { config: REPORTING });
  await context.route(REPORTS_TRAFFIC, (route) => route.abort());
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
});
test.afterEach(({ request }) => resetInstall(request));

// The reporting code is not precached, and the worker keeps it only once a
// page it controls has used it, which the first visit is not. The browser's
// HTTP cache would still hold it; clearing that leaves it nowhere.
test("an offline start after one online visit opens without the reporting code", async ({
  page,
  context,
}) => {
  const pageErrors: string[] = [];
  const warnings: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "warning") warnings.push(message.text());
  });
  await openWithReporting(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const browser = await context.newCDPSession(page);
  await browser.send("Network.clearBrowserCache");
  await context.setOffline(true);
  await page.reload();

  await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
  // The start asked for the code and went on without it.
  await expect
    .poll(() => warnings.some((text) => text.startsWith(REPORTING_OFF)))
    .toBe(true);
  expect(pageErrors).toEqual([]);
});

test.describe("online", () => {
  // The suite's policy names no DSN host (the deploy pins the install's, in
  // scripts/installOverlay.ts), and would stop each report before the route.
  test.use({ bypassCSP: true });

  test("only error reports are sent: no session, on a build with a release", async ({
    page,
    context,
    request,
  }) => {
    expect(
      releaseOf(await (await request.get("/")).text()),
      "a build with a release: npm run test:e2e makes one",
    ).not.toBe(NO_RELEASE);
    const sent = await recordReports(context);
    await openWithReporting(page);
    // A session would be sent as Sentry starts, before this report.
    await page.evaluate(() =>
      setTimeout(() => {
        throw new Error("A fault the reporter sends");
      }),
    );

    await expect.poll(() => itemTypes(sent)).toContain("event");
    expect(itemTypes(sent)).toEqual(["event"]);
  });
});

/** Opens the demo and waits until the error reporter has started. */
async function openWithReporting(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => "__SENTRY__" in globalThis))
    .toBe(true);
}

/** Answers every request to the DSN's host, keeping each body in order. */
async function recordReports(context: BrowserContext): Promise<string[]> {
  const bodies: string[] = [];
  await context.route(`https://${REPORTS_HOST}/**`, (route) => {
    bodies.push(route.request().postData() ?? "");
    return route.fulfill({ status: 200, body: "{}" });
  });
  return bodies;
}

// An envelope is its header line, then each item's header line and payload.
function itemTypes(bodies: string[]): string[] {
  return bodies.flatMap((body) =>
    body
      .split("\n")
      .filter((line) => line !== "")
      .slice(1)
      .filter((_, index) => index % 2 === 0)
      .map((line) => (JSON.parse(line) as { type: string }).type),
  );
}

// The build's release, which index.html carries (vite.config.ts); a page
// without one counts as a build without a release.
function releaseOf(shell: string): string {
  return (
    shell.match(/<meta name="release" content="([^"]*)"/)?.[1] ?? NO_RELEASE
  );
}
