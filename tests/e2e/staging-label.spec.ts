/**
 * Responsibility: Pins the staging label: a staging install says so on its
 *   sign-in and welcome screens and on every workspace screen, above the demo
 *   banner, on a 390 px phone in both themes and with larger text; screen
 *   readers meet it once, in place; a production install carries none.
 * Layer: Test. Playwright spec against a production build.
 * Dependencies: @playwright/test, tests/fixtures/installControl.ts.
 *
 * CI has no Convex backend, so sign-in comes from an install with a loopback
 * backend and the demo off, and the workspace from the demo a staging
 * install offers.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { resetInstall, setInstall } from "../fixtures/installControl";
import { openScreen } from "../fixtures/shell";

const LABEL = "Staging · test data only";
const DEMO_BANNER =
  "Demo workspace · Fictional aircraft and local browser data.";
const HOME = "Your fleet, at a glance.";
const SIGN_IN = "Welcome back.";
const WELCOME = /start here/;
const PHONE = { width: 390, height: 844 };
const STAGING = { schemaVersion: 1, environment: "staging" } as const;
const STAGING_SIGN_IN = {
  ...STAGING,
  demo: "off",
  convexUrl: "http://127.0.0.1:3210",
} as const;
const STAGING_DEMO = { ...STAGING, demo: "offered" } as const;
const LOOKS = (["light", "dark"] as const).flatMap((theme) =>
  [false, true].map((largeText) => ({ theme, largeText })),
);

type Look = (typeof LOOKS)[number];

test.afterEach(({ request }) => resetInstall(request));

for (const look of LOOKS) {
  test(`a staging install's sign-in says so on a 390 px phone ${lookName(look)}`, async ({
    page,
    request,
  }) => {
    await setInstall(request, { config: STAGING_SIGN_IN });
    await openOnPhone(page, look);
    await expect(page.getByRole("heading", { name: SIGN_IN })).toBeVisible();
    await expect(label(page)).toBeInViewport({ ratio: 1 });
    expect(await scrollsSideways(page)).toBe(false);
  });

  test(`a staging install's demo says so above its banner on a 390 px phone ${lookName(look)}`, async ({
    page,
    request,
  }) => {
    await setInstall(request, { config: STAGING_DEMO });
    await openOnPhone(page, look);
    await expect(page.getByRole("heading", { name: WELCOME })).toBeVisible();
    await expect(label(page)).toBeInViewport({ ratio: 1 });
    await openDemo(page);
    await expect(label(page)).toBeInViewport({ ratio: 1 });
    expect(await bottomOf(label(page))).toBeLessThanOrEqual(
      await topOf(page.getByText(DEMO_BANNER)),
    );
    expect(await scrollsSideways(page)).toBe(false);
  });
}

// A note is no live region: screen readers read it where it stands. The
// shell keeps it as the screens change, so it is never added again.
test("screen readers meet the label once, in place, as the screens change", async ({
  page,
  request,
}) => {
  await setInstall(request, { config: STAGING_DEMO });
  await page.goto("/");
  await openDemo(page);
  const note = await label(page).elementHandle();
  expect(
    await note!.evaluate((element) =>
      element.closest("[aria-live], [role=status], [role=alert], [role=log]"),
    ),
  ).toBeNull();

  await openScreen(page, "Discrepancies");
  await expect(
    page.getByRole("heading", { level: 1, name: "Discrepancies" }),
  ).toBeVisible();
  expect(await note!.evaluate((element) => element.isConnected)).toBe(true);
  await expect(page.getByRole("note")).toHaveCount(1);
});

test("a production install carries no staging label", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: WELCOME })).toBeVisible();
  await expect(page.getByText(LABEL)).toHaveCount(0);
  await openDemo(page);
  await expect(page.getByText(DEMO_BANNER)).toBeVisible();
  await expect(page.getByText(LABEL)).toHaveCount(0);
});

function label(page: Page): Locator {
  return page.getByRole("note").filter({ hasText: LABEL });
}

async function openOnPhone(page: Page, { theme, largeText }: Look) {
  await page.addInitScript(
    ({ t, large }) => {
      localStorage.setItem("mr-theme", t);
      if (large) localStorage.setItem("mr-large-text", "on");
    },
    { t: theme, large: largeText },
  );
  await page.setViewportSize(PHONE);
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveClass(
    theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
  );
  if (largeText) await expect(html).toHaveClass(/\blarge-text\b/);
}

async function openDemo(page: Page) {
  await page.getByRole("button", { name: /Explore the local demo/ }).click();
  await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
}

// Measured against clientWidth, in the page's own pixels like scrollWidth:
// the "Larger text" zoom makes them differ from the window's.
function scrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
}

async function topOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  return box!.y;
}

async function bottomOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  return box!.y + box!.height;
}

function lookName({ theme, largeText }: Look): string {
  return `in the ${theme} theme${largeText ? " with larger text" : ""}`;
}
