/**
 * Responsibility: Pins the charts on the maintenance screens: the status
 *   share of the listed inspections (a ring with no hover card), with its
 *   accessible name, its numbers as text and a drawn plot; and that Planning
 *   has no workload chart.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/viewport.ts.
 *
 * The demo holds four inspection schedules: two due soon and two scheduled.
 * It has no flights, so only its two annuals are projected on Planning.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { resizeTo } from "../fixtures/viewport";

const PHONE = { width: 390, height: 844 };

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

test("Planning lists the forecast with no workload chart", async ({ page }) => {
  await openDemo(page, "/planning");
  await expect(page.getByRole("list", { name: /^Week of / })).toBeVisible();
  // The twelve-month workload chart was removed with the redesign; the
  // weekly list and its figures carry the forecast.
  await expect(page.getByRole("figure")).toHaveCount(0);
  await expect(page.getByText("Projected workload")).toHaveCount(0);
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
