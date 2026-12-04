/**
 * Responsibility: Pins the install's flight types in the browser: an
 *   administrator edits the list under Settings → Organization, the flight
 *   form offers only types in use, a flight queued offline keeps a type
 *   retired meanwhile, an open form keeps a type retired under it and is
 *   refused, and the block is read-only offline.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/localDateTime.
 *
 * Two tabs share the demo's stored state and outbox, so one tab stands in for
 * another administrator, or for a device that reconnects.
 */
import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { localDateTime } from "../fixtures/localDateTime";

const HOUR_MS = 3_600_000;
const SETTINGS = "/settings#organization-flight-types";
const BANNER = "Banner tow";
const RETIRED_REFUSAL =
  "“Banner tow” is retired. Choose a current type of operation.";

test("an administrator adds, retires and restores a flight type, and the flight form offers only active ones", async ({
  page,
}) => {
  await openDemo(page, SETTINGS);
  await addType(page, BANNER);
  await expect(typesStatus(page)).toHaveText("“Banner tow” added.");
  await expect(page.getByLabel("New flight type")).toBeFocused();
  await page.getByRole("button", { name: "Move up: Banner tow" }).click();
  await expect(page.locator("#flight-type-banner-tow")).toBeFocused();
  expect(await offeredTypes(page)).toEqual([
    "Private (Part 91)",
    "Training (Part 61/141)",
    "Commercial (Part 135)",
    BANNER,
    "Maintenance/ferry",
  ]);

  await page.goto(SETTINGS);
  await retireType(page, BANNER, "Banner contract ended");
  await expect(typesStatus(page)).toHaveText("“Banner tow” retired.");
  await expect(page.locator("#flight-type-banner-tow")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Retired" })).toBeVisible();
  expect(await offeredTypes(page)).not.toContain(BANNER);

  await page.goto(SETTINGS);
  await page.getByRole("button", { name: "Restore: Banner tow" }).click();
  await expect(
    page.getByRole("button", { name: "Retire: Banner tow" }),
  ).toBeVisible();
  expect(await offeredTypes(page)).toContain(BANNER);
});

test("a flight queued on an offline tab keeps a type another tab retires, and syncs", async ({
  page,
  context,
}) => {
  await openDemo(page, SETTINGS);
  await addType(page, BANNER);
  const offline = await offlineTab(context);
  await logFlight(offline, "QUEUED-BANNER", BANNER, 1);
  await expect(
    offline.getByText(
      "Entry saved on this device. It will sync when connected.",
    ),
  ).toBeVisible();

  // The retire re-shows this tab's view, whose sync sends the shared outbox.
  await retireType(page, BANNER, "Banner contract ended");
  await page.getByRole("link", { name: "Flight log", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: "QUEUED-BANNER" });
  await expect(row).toContainText(BANNER);
  await expect(row.getByRole("cell", { name: "accepted" })).toBeVisible();
  await page.getByRole("link", { name: /Sync center/ }).click();
  await expect(
    page.getByRole("heading", { name: "0 pending entries" }),
  ).toBeVisible();
  expect(await offeredTypes(page)).not.toContain(BANNER);
});

test("a type retired in another tab while a flight form is open stays chosen, and saving is refused", async ({
  page,
  context,
}) => {
  await openDemo(page, SETTINGS);
  await addType(page, BANNER);
  const tab = await offlineTab(context);
  await retireType(page, BANNER, "Banner contract ended");
  // An entry queued while offline, so reconnecting syncs it and shows the
  // stored list, with "Banner tow" retired, under the open form.
  await logFlight(tab, "QUEUED-FIRST", "Private (Part 91)", 3);
  const dialog = await openFlightForm(tab);
  await dialog.getByLabel("Type of operation").selectOption(BANNER);
  const waiting = tab.getByText(/1 entry waiting to send/);
  await expect(waiting).toHaveCount(1);
  await tab.evaluate(() => {
    (window as { offline?: boolean }).offline = false;
    window.dispatchEvent(new Event("online"));
  });
  await expect(waiting).toHaveCount(0);
  await expect(dialog.getByLabel("Type of operation")).toHaveValue(BANNER);
  await fillFlight(dialog, "REFUSED-BANNER", 1);
  await dialog
    .getByRole("button", { name: "Save flight", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toHaveText(RETIRED_REFUSAL);
});

test("Flight types are read-only offline", async ({ page, context }) => {
  await openDemo(page, SETTINGS);
  await expect(
    page.getByRole("heading", { level: 3, name: "Flight types" }),
  ).toBeVisible();
  await context.setOffline(true);
  const block = page.locator("#organization-flight-types");
  await expect(block.getByText("Reconnect to change.")).toBeVisible();
  for (const button of await block.getByRole("button").all())
    await expect(button).toBeDisabled();
  await expect(block.getByLabel("New flight type")).toBeDisabled();
});

// The block's own live region; the Details block above has one too.
function typesStatus(page: Page): Locator {
  return page.locator("#organization-flight-types").getByRole("status");
}

async function openDemo(page: Page, path: string) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(path);
}

// A second tab whose browser reports it offline until the test sets
// window.offline to false; only this tab, as the context stays online.
async function offlineTab(context: BrowserContext): Promise<Page> {
  const tab = await context.newPage();
  await tab.addInitScript(() => {
    const flags = window as { offline?: boolean };
    flags.offline = true;
    Object.defineProperty(Navigator.prototype, "onLine", {
      get: () => flags.offline !== true,
    });
  });
  await openDemo(tab, "/");
  return tab;
}

async function addType(page: Page, label: string) {
  await page.getByLabel("New flight type").fill(label);
  await page
    .getByRole("button", { name: "Add a flight type", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: `Retire: ${label}` }),
  ).toBeVisible();
}

async function retireType(page: Page, label: string, reason: string) {
  await page.getByRole("button", { name: `Retire: ${label}` }).click();
  const dialog = page.getByRole("dialog", { name: `Retire ${label}` });
  await dialog.getByLabel("Reason (optional)").fill(reason);
  await dialog.getByRole("button", { name: "Retire type" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: `Restore: ${label}` }),
  ).toBeVisible();
}

async function openFlightForm(page: Page) {
  await page.getByRole("link", { name: "Flight log", exact: true }).click();
  await page
    .getByRole("button", { name: "Log a completed flight", exact: true })
    .click();
  return page.getByRole("dialog");
}

async function offeredTypes(page: Page) {
  const dialog = await openFlightForm(page);
  const types = await dialog
    .getByLabel("Type of operation")
    .locator("option")
    .allTextContents();
  await dialog
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  return types;
}

async function logFlight(
  page: Page,
  origin: string,
  type: string,
  hoursAgo: number,
) {
  const dialog = await openFlightForm(page);
  await dialog.getByLabel("Type of operation").selectOption(type);
  await fillFlight(dialog, origin, hoursAgo);
  await dialog
    .getByRole("button", { name: "Save flight", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
}

// An hour on the meter, flown `hoursAgo` hours ago from the aircraft's
// current reading.
async function fillFlight(dialog: Locator, origin: string, hoursAgo: number) {
  await dialog
    .getByLabel("Flight date & time")
    .fill(localDateTime(Date.now() - hoursAgo * HOUR_MS));
  const starting = Number(
    await dialog.getByLabel("Starting Hobbs (hours)").inputValue(),
  );
  await dialog
    .getByLabel("Ending Hobbs", { exact: false })
    .fill((starting + 1).toFixed(1));
  await dialog.getByLabel("Origin", { exact: true }).fill(origin);
}
