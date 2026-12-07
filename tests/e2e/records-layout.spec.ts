/**
 * Responsibility: Pins the record lists' layout: flight-log status filters,
 *   pending flights linked to the Sync center, cards on phones, and the
 *   discrepancy counts, resolved filter and change-history aircraft filter.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";
import { pinBrowserClock, pinnedFlightTime } from "../fixtures/browserClock";
import { openScreen } from "../fixtures/shell";

const PHONE = { width: 390, height: 844 };
// The route column's cap in records.css, plus a pixel of rounding.
const MAX_ROUTE_WIDTH = 281;

test("a 100-character route wraps in its column instead of widening the table", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await pinBrowserClock(page);
  await demo(page);
  await openScreen(page, "Flight log");
  const long = "X".repeat(100);
  await logFlight(page, "2342.2", pinnedFlightTime(5), [long, long]);
  const route = page.locator(".rec-route").first();
  await expect(route).toBeVisible();
  // The text itself, not its box, must stay in the cell: unwrapped text
  // overflows the box and paints over the neighbouring columns.
  const { textRight, cellRight } = await route.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return {
      textRight: range.getBoundingClientRect().right,
      cellRight: el.closest("td")!.getBoundingClientRect().right,
    };
  });
  expect(textRight).toBeLessThanOrEqual(cellRight);
  // And the column keeps its cap, so the route can't widen the table either.
  expect((await route.boundingBox())!.width).toBeLessThanOrEqual(
    MAX_ROUTE_WIDTH,
  );
});

test("flight log filters by status, links pending entries to Sync center and stacks cards on phones", async ({
  page,
  context,
}) => {
  await pinBrowserClock(page);
  await demo(page);
  await openScreen(page, "Flight log");
  await expect(page.getByText("No flights in this view")).toBeVisible();
  // One hour on from N206DF's 2,341.2 Hobbs.
  await logFlight(page, "2342.2", pinnedFlightTime(5));
  const filters = page.getByRole("group", { name: "Flight status" });
  await expect(
    filters.getByRole("button", { name: "All flights", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  // The flight table: the weekly charts below it have data tables too.
  const rows = page.locator(".rec-table tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("KSEA");
  // The flights come first and the charts that summarise them follow.
  const table = (await page.locator(".rec-table").boundingBox())!;
  const charts = (await page.locator(".rec-charts").boundingBox())!;
  expect(table.y + table.height).toBeLessThanOrEqual(charts.y);
  // Start flight is the quieter button, so one primary button leads the page.
  const primary = page.locator("main .button.primary:visible");
  await expect(primary).toHaveCount(1);
  await expect(primary).toContainText("Log a completed flight");
  await filters
    .getByRole("button", { name: "Needs review", exact: true })
    .click();
  await expect(
    filters.getByRole("button", { name: "Needs review", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("No flights in this view")).toBeVisible();
  await filters.getByRole("button", { name: "Accepted", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "Accepted", exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Correct", exact: true }),
  ).toBeVisible();

  // Offline, the flight waits in the outbox and syncs on reconnect.
  await context.setOffline(true);
  await logFlight(page, "2343.2", pinnedFlightTime(4));
  const chip = page.getByRole("link", {
    name: /1 flight entry awaiting sync/,
  });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(
    page.getByRole("heading", { name: "1 pending entry", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Awaiting sync", { exact: true })).toHaveCount(1);
  await context.setOffline(false);
  await expect(
    page.getByRole("heading", { name: "0 pending entries", exact: true }),
  ).toBeVisible();

  await page.setViewportSize(PHONE);
  await page.goto("/flights");
  await expect(page.locator("table")).toHaveCount(0);
  await expect(
    page.locator("article").filter({ hasText: "N206DF" }),
  ).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Correct", exact: true }),
  ).toHaveCount(2);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(PHONE.width);
});

test("discrepancy counts, resolved filter and history filter follow recorded data", async ({
  page,
}) => {
  await demo(page);
  await openScreen(page, "Discrepancies");
  await expect(figure(page, "Open")).toHaveText("1");
  await expect(figure(page, "Deferred")).toHaveText("0");
  await expect(figure(page, "Resolved this month")).toHaveText("0");
  const show = page.getByRole("group", { name: "Show", exact: true });
  const open = show.getByRole("button", { name: "Open", exact: true });
  const all = show.getByRole("button", { name: "All", exact: true });
  await expect(open).toHaveAttribute("aria-pressed", "true");
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Record resolution" }).click();
  await page
    .getByLabel("What fixed the problem?")
    .fill("Reseated the landing light connector.");
  await page.getByRole("button", { name: "Mark resolved" }).click();
  await expect(figure(page, "Open")).toHaveText("0");
  await expect(figure(page, "Resolved this month")).toHaveText("1");
  await expect(page.getByText("No open reports")).toBeVisible();
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByText("Reseated the landing light connector.", { exact: true }),
  ).toBeVisible();

  await openScreen(page, "Change history");
  const reason = page.getByText("Reseated the landing light connector.", {
    exact: true,
  });
  await expect(reason).toBeVisible();
  // The demo's one open report is on N208DF.
  const aircraft = page.getByLabel("Aircraft", { exact: true });
  await aircraft.selectOption({ label: "N206DF" });
  await expect(reason).toHaveCount(0);
  await aircraft.selectOption({ label: "N208DF" });
  await expect(reason).toBeVisible();
});

/** The value of the Discrepancies summary figure with this label. */
function figure(page: Page, label: string) {
  return page
    .locator(".disc-stats .ds-stat-tile")
    .filter({ hasText: label })
    .locator(".ds-stat-value");
}

/** Opens the demo with the service worker controlling the page. */
async function demo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  const home = page.getByRole("heading", { name: "Fleet overview" });
  await expect(home).toBeVisible();
  // The service worker controls only pages loaded after it activates.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(home).toBeVisible();
}

/** Logs a flight (KSEA to KBFI unless told) at a Hobbs reading. */
async function logFlight(
  page: Page,
  ending: string,
  time: string,
  route: [string, string] = ["KSEA", "KBFI"],
) {
  await page
    .getByRole("button", { name: "Log a completed flight", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Log a flight" });
  await dialog.getByLabel("Ending Hobbs *", { exact: true }).fill(ending);
  await dialog.getByLabel("Flight date & time").fill(time);
  await dialog.getByLabel("Origin", { exact: true }).fill(route[0]);
  await dialog.getByLabel("Destination", { exact: true }).fill(route[1]);
  await dialog
    .getByRole("button", { name: "Save flight", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
}
