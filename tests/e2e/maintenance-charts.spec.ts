/**
 * Responsibility: Pins the charts on the maintenance screens: the status
 *   share of the listed inspections (a ring with no hover card) and
 *   Planning's twelve-month workload, each with its accessible name, its
 *   numbers as text and a drawn plot.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/viewport.ts.
 *
 * The demo holds four inspection schedules: two due soon and two scheduled.
 * It has no flights, so only its two annuals (due in 24 and 84 days) are
 * projected on Planning; both are inspections.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { resizeTo } from "../fixtures/viewport";

const PHONE = { width: 390, height: 844 };
const WORKLOAD_MONTHS = 12;

test("Inspections shows how many listed schedules hold each status", async ({
  page,
}) => {
  await openDemo(page, "/inspections");
  const chart = page.getByRole("figure", {
    name: "Inspection schedules by status",
    exact: true,
  });
  await expect(chart).toContainText("4schedules");
  const legend = chart.getByRole("listitem");
  await expect(legend).toHaveText([
    /^Overdue0\s*0%$/,
    /^Due soon2\s*50%$/,
    /^Scheduled2\s*50%$/,
  ]);
  await expect(chart.locator(".recharts-surface")).toBeVisible();
  // Overdue is 0: listed above, but no sliver in the ring.
  await expect(chart.locator(".recharts-pie-sector")).toHaveCount(2);
  // On track is the accent, not the green of airworthy.
  await expect(legend.nth(2).locator(".ds-chart-swatch")).toHaveCSS(
    "background-color",
    "rgb(31, 95, 207)",
  );

  // A ring has no hover card: the legend already lists every part.
  await hoverRing(page, chart);
  await expect(chart.locator(".recharts-tooltip-wrapper")).toHaveCount(0);
  await expect(page.locator(".ds-chart-tip")).toHaveCount(0);

  await page.getByLabel("Aircraft", { exact: true }).selectOption({
    label: "N208DF",
  });
  await expect(chart).toContainText("1schedule");
  await expect(legend.nth(2)).toHaveText(/^Scheduled1\s*100%$/);

  // Each row says its status, so a phone leaves the chart out.
  await resizeTo(page, PHONE);
  await expect(chart).toBeHidden();
  await expect(
    page.getByRole("row").filter({ hasText: "Scheduled" }),
  ).toHaveCount(1);
});

test("Planning charts the items due in each of the next twelve months", async ({
  page,
}) => {
  await openDemo(page, "/planning");
  const chart = page.getByRole("figure", {
    name: "Items projected to fall due in each of the next 12 months",
    exact: true,
  });
  await expect(chart.locator(".recharts-surface")).toBeVisible();
  const rows = chart.getByRole("row");
  // A header row, then one row per month.
  await expect(rows).toHaveCount(WORKLOAD_MONTHS + 1);
  await expect(rows.first()).toHaveText(
    /^Month\s*Inspections\s*Component requirements\s*Airworthiness directives$/,
  );
  expect(await inspectionsDue(page)).toBe(2);

  await page.getByLabel("Aircraft", { exact: true }).selectOption({
    label: "N206DF",
  });
  expect(await inspectionsDue(page)).toBe(1);
  await page.getByLabel("Item type", { exact: true }).selectOption({
    label: "Airworthiness directives",
  });
  await expect(rows.first()).toHaveText(/^Month\s*Airworthiness directives$/);

  await resizeTo(page, PHONE);
  await expect(chart).toBeVisible();
});

// Moves the pointer onto the ring's first part, a point on its outline that
// the stroke paints, then waits a frame for any hover card to draw.
async function hoverRing(page: Page, chart: Locator) {
  const outline = chart.locator(".recharts-pie-sector path").first();
  const point = await outline.evaluate((path: SVGPathElement) => {
    const onRing = path.getPointAtLength(path.getTotalLength() / 4);
    return new DOMPoint(onRing.x, onRing.y).matrixTransform(
      path.getScreenCTM() ?? undefined,
    );
  });
  await page.mouse.move(point.x - 2, point.y - 2);
  await page.mouse.move(point.x, point.y);
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => done(null))),
  );
}

async function openDemo(page: Page, route: string) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(route);
}

// The total of the Inspections column of the chart's data table.
async function inspectionsDue(page: Page) {
  const cells = page
    .getByRole("figure", { name: /^Items projected to fall due/ })
    .locator("tbody tr td:nth-of-type(1)");
  await expect(cells).toHaveCount(WORKLOAD_MONTHS);
  const counts = await cells.allTextContents();
  return counts.reduce((sum, text) => sum + Number(text), 0);
}
