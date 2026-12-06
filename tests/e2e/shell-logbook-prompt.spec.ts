/**
 * Responsibility: Pins that a flight saved from the shell's Log flight
 *   button offers the logbook-photo notice once, on any page, online or
 *   offline, as a polite status that Tab reaches, and that dismissing it
 *   returns focus to the main content.
 * Layer: Test. Playwright suite against the production build in demo mode.
 * Dependencies: @playwright/test, tests/fixtures/browserClock.ts,
 *   tests/fixtures/shell.ts.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { pinBrowserClock, pinnedFlightTime } from "../fixtures/browserClock";
import { logFlightButton, openScreen } from "../fixtures/shell";

const NOTICE = "Flight saved.";
// The top bar's controls lie between the closed form and the notice.
const MAX_TABS = 40;

test.beforeEach(async ({ page }) => {
  await pinBrowserClock(page);
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
});

test("a flight logged from the shell on the Overview offers the photo once", async ({
  page,
}) => {
  await logFlightFromShell(page);
  await dismissNoticeOnce(page);
});

test("a flight logged offline from the shell on Aircraft offers the photo once", async ({
  page,
  context,
}) => {
  await openScreen(page, "Aircraft");
  await expect(page).toHaveURL(/\/aircraft$/);
  await context.setOffline(true);
  await logFlightFromShell(page);
  await expect(page.getByText("1 entry waiting to send")).toBeVisible();
  await dismissNoticeOnce(page);
  await expect(page).toHaveURL(/\/aircraft$/);
});

async function logFlightFromShell(page: Page) {
  await logFlightButton(page).click();
  const start = page.getByLabel("Starting Hobbs (hours)");
  const ending = (Number(await start.inputValue()) + 1).toFixed(1);
  await page.getByLabel("Ending Hobbs *", { exact: true }).fill(ending);
  await page.getByLabel("Flight date & time").fill(pinnedFlightTime(5));
  await page.getByRole("button", { name: "Save flight", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function dismissNoticeOnce(page: Page) {
  const notice = page.getByRole("status").filter({ hasText: NOTICE });
  await expect(notice).toHaveCount(1);
  await expect(page.getByText(NOTICE, { exact: true })).toHaveCount(1);
  const done = notice.getByRole("button", { name: "Done", exact: true });
  await tabTo(page, done);
  await page.keyboard.press("Enter");
  await expect(notice).toHaveCount(0);
  await expect(page.locator("#main-content")).toBeFocused();
}

// The notice sits above the page's main landmark, so Tab from the closed
// form must still reach it.
async function tabTo(page: Page, target: Locator) {
  for (let step = 0; step < MAX_TABS; step++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}
