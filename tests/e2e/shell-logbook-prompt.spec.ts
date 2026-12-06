/**
 * Responsibility: Pins that a flight saved from the shell's Log flight
 *   button offers the logbook-photo notice once, on any page, online or
 *   offline, and that dismissing it returns focus to the main content.
 * Layer: Test. Playwright suite against the production build in demo mode.
 * Dependencies: @playwright/test, tests/fixtures/browserClock.ts,
 *   tests/fixtures/shell.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { pinBrowserClock, pinnedFlightTime } from "../fixtures/browserClock";
import { logFlightButton, openScreen } from "../fixtures/shell";

const NOTICE = "Flight saved.";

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
  const notice = page.locator(".lp-prompt");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText(NOTICE);
  await expect(page.getByText(NOTICE, { exact: true })).toHaveCount(1);
  await notice.getByRole("button", { name: "Done", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.locator("#main-content")).toBeFocused();
}
