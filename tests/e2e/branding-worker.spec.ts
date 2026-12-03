/**
 * Responsibility: Pins the organization's branding before sign-in, as the
 *   Worker reads it from the install's Convex, through Convex outages.
 * Layer: Test. Playwright spec against the production build, served through
 *   the install's Worker (scripts/serve-dist.mjs), with a fake Convex site.
 * Dependencies: @playwright/test, tests/fixtures/fakeConvexSite.ts,
 *   tests/fixtures/installControl.ts.
 *
 * A device must keep the organization's name when Convex is down or hangs:
 * the Worker answers from its edge copies, then a device from its own.
 */
import { test, expect, type Page } from "@playwright/test";
import {
  startFakeConvexSite,
  type FakeConvexSite,
} from "../fixtures/fakeConvexSite";
import {
  ageEdgeCache,
  resetInstall,
  setInstall,
} from "../fixtures/installControl";

const NAME = "Skyline Air Ops";
const SHORT_NAME = "Skyline";
const HOME = "Your fleet, at a glance.";
// Past the Worker's 60 s fresh copy, well inside its 7-day last good copy.
const PAST_FRESH_SECONDS = 61;
// The Worker gives up on Convex at 1.5 s; the rest is the server's own time.
const HANGING_CONFIG_LIMIT_MS = 2_000;

let site: FakeConvexSite;

test.beforeAll(async () => {
  site = await startFakeConvexSite();
});

test.afterAll(() => site.close());

test.beforeEach(() => {
  site.fail("ok");
  site.set({
    schemaVersion: 1,
    name: NAME,
    shortName: SHORT_NAME,
    accent: "plum",
  });
});

test.afterEach(({ request }) => resetInstall(request));

test("the sign-in screen, the title and the manifest carry the organization's name", async ({
  page,
  request,
}) => {
  await setInstall(request, { vars: withBackend() });

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Welcome back." }),
  ).toBeVisible();
  await expect(page).toHaveTitle(NAME);
  const answers = await page.evaluate(async () => {
    const read = async (path: string) => (await fetch(path)).json();
    return {
      manifest: await read("/manifest.webmanifest"),
      config: await read("/config.json"),
    };
  });
  expect(answers.manifest).toMatchObject({
    name: NAME,
    short_name: SHORT_NAME,
  });
  expect(answers.config).toMatchObject({ appName: NAME, accent: "plum" });
});

test("a device keeps the organization's name when Convex goes down, and /config.json answers within 2 s while Convex hangs", async ({
  page,
  request,
}) => {
  await setInstall(request, { vars: withBackend() });
  await page.goto("/");
  await expect(page).toHaveTitle(NAME);

  site.fail("down");
  await ageEdgeCache(request, PAST_FRESH_SECONDS);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Welcome back." }),
  ).toBeVisible();
  await expect(page).toHaveTitle(NAME);

  site.fail("slow");
  await ageEdgeCache(request, PAST_FRESH_SECONDS);
  const started = Date.now();
  const answer = await request.get("/config.json");
  expect(Date.now() - started).toBeLessThan(HANGING_CONFIG_LIMIT_MS);
  expect(answer.status()).toBe(200);
  expect(await answer.json()).toMatchObject({ appName: NAME });
});

test("an offline reload keeps the branded title", async ({
  page,
  context,
  request,
}) => {
  await setInstall(request, {
    vars: { DEMO: "offered", CONVEX_SITE_URL: site.url },
  });
  await openDemoWithWorker(page);
  await expect(page).toHaveTitle(`Overview · ${NAME}`);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
  await expect(page).toHaveTitle(`Overview · ${NAME}`);
  await context.setOffline(false);
});

// A backend makes the first screen the sign-in screen; none runs there.
function withBackend() {
  return {
    CONVEX_URL: "http://127.0.0.1:3210",
    DEMO: "offered",
    CONVEX_SITE_URL: site.url,
  };
}

async function openDemoWithWorker(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}
