/**
 * Responsibility: Pins the Overview's charts: hours flown by week once a
 *   flight is accepted and an aircraft's hours by month in its detail, each
 *   with its accessible name and text table, and the hover card of a chart
 *   inside a dialog.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/shell.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { logFlightButton } from "../fixtures/shell";

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const WEEKLY = "Hours flown by week, last 8 weeks";
// A share of the plot's width that falls in its last column of six.
const LAST_COLUMN = 0.93;

test("charts the hours of an accepted flight", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await expect(
    page.getByText("No accepted flights in the last 8 weeks."),
  ).toBeVisible();
  await expect(page.getByRole("figure", { name: WEEKLY })).toHaveCount(0);

  // N206DF starts at 2,341.2 h on the Hobbs: a 1.3 hour flight, today.
  await logFlightButton(page).click();
  await page.getByLabel("Ending Hobbs *", { exact: true }).fill("2342.5");
  await page.getByRole("button", { name: "Save flight", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Log a flight" }),
  ).not.toBeVisible();

  const weekly = page.getByRole("figure", { name: WEEKLY });
  await expect(weekly.locator(".recharts-surface")).toBeVisible();
  const thisWeek = weekly.getByRole("row").last();
  await expect(thisWeek).toContainText("1.3 h");
  await expect(
    weekly.getByRole("columnheader", { name: "N206DF" }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("article", { name: "N206DF" }).getByText("This week"),
  ).toBeVisible();

  await page
    .getByRole("article", { name: "N206DF" })
    .getByRole("button", { name: /View aircraft/ })
    .click();
  const monthly = page
    .getByRole("dialog", { name: "N206DF" })
    .getByRole("figure", {
      name: "N206DF hours flown by month, last 6 months",
    });
  await expect(monthly.locator(".recharts-surface")).toBeVisible();
  await expect(monthly.getByRole("row").last()).toContainText("1.3 h");

  // A dialog is in the top layer; the hover card must open above it. This
  // month is the last column.
  const plot = monthly.locator(".recharts-surface");
  const box = await plot.boundingBox();
  if (!box) throw new Error("The monthly plot is not on screen.");
  const [x, y] = [box.x + box.width * LAST_COLUMN, box.y + box.height / 2];
  await page.mouse.move(x - 2, y - 2);
  await page.mouse.move(x, y);
  const card = page.locator(".ds-chart-tip");
  await expect(card).toContainText("1.3 h");
  expect(await card.evaluate((el) => el.matches(":popover-open"))).toBe(true);
});

test("a phone shows the hours card within its width", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  await expect(
    page.getByRole("heading", { name: "Hours flown", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(PHONE.width);
});

async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}
