/**
 * Responsibility: Pins the status counts on Inspections (its pills and
 *   figures, on one row with the list's controls) and that Planning has no
 *   workload chart.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/viewport.ts.
 *
 * The demo holds four inspection schedules: two due soon and two scheduled.
 * It has no flights, so only its two annuals are projected on Planning.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { resizeTo } from "../fixtures/viewport";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

test("Inspections shows how many listed schedules hold each status", async ({
  page,
}) => {
  await openDemo(page, "/inspections");
  const pills = page
    .getByRole("group", { name: "Filter by status", exact: true })
    .getByRole("button");
  // Overdue holds no schedule, so it has no pill; its figure still says 0.
  await expect(pills).toHaveText([
    /^All\s*4$/,
    /^Due soon\s*2$/,
    /^Scheduled\s*2$/,
  ]);
  await expectFigures(page, {
    Schedules: 4,
    Overdue: 0,
    "Due soon": 2,
    Scheduled: 2,
  });
  // The status ring was removed: the pills and figures carry the counts.
  await expect(page.getByRole("figure")).toHaveCount(0);

  await page.getByLabel("Aircraft", { exact: true }).selectOption({
    label: "N208DF",
  });
  await expect(pills).toHaveText([/^All\s*1$/, /^Scheduled\s*1$/]);
  await expectFigures(page, { Schedules: 1, "Due soon": 0, Scheduled: 1 });

  // A phone keeps the pills and figures; each row says its status too.
  await resizeTo(page, PHONE);
  await expect(pills.last()).toBeVisible();
  await expectFigures(page, { Scheduled: 1 });
  await expect(
    page.getByRole("row").filter({ hasText: "Scheduled" }),
  ).toHaveCount(1);
});

test("Inspections puts the status pills and the list's controls on one row", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page, "/inspections");
  const pills = page.getByRole("group", {
    name: "Filter by status",
    exact: true,
  });
  const controls = [
    page.getByLabel("Aircraft", { exact: true }),
    page.getByLabel("Sort inspections by", { exact: true }),
    page.getByLabel("Sort order", { exact: true }),
    page.getByLabel("Show archived", { exact: true }),
  ];
  await expect(pills).toBeVisible();
  const row = await boxOf(pills);
  let left = row.x + row.width;
  for (const control of controls) {
    // On the pills' line, each control right of the one before.
    const box = await boxOf(control);
    expect(box.y).toBeLessThan(row.y + row.height);
    expect(box.y + box.height).toBeGreaterThan(row.y);
    expect(box.x).toBeGreaterThanOrEqual(left);
    left = box.x;
  }

  // A phone wraps the controls below the pills without widening the page.
  await resizeTo(page, PHONE);
  await expect(controls[0]).toBeVisible();
  const phoneRow = await boxOf(pills);
  expect((await boxOf(controls[0])).y).toBeGreaterThanOrEqual(
    phoneRow.y + phoneRow.height,
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("Planning lists the forecast with no workload chart", async ({ page }) => {
  await openDemo(page, "/planning");
  await expect(page.getByRole("list", { name: /^Week of / })).toBeVisible();
  // The twelve-month workload chart was removed with the redesign; the
  // weekly list and its figures carry the forecast.
  await expect(page.getByRole("figure")).toHaveCount(0);
  await expect(page.getByText("Projected workload")).toHaveCount(0);
});

/** Expects each summary figure on Inspections, found by its exact label. */
async function expectFigures(page: Page, figures: Record<string, number>) {
  for (const [label, value] of Object.entries(figures)) {
    const tile = page.locator(".mx-stats .ds-stat-tile").filter({
      has: page.locator(".ds-stat-label", {
        hasText: new RegExp(`^${label}$`),
      }),
    });
    await expect(tile.locator(".ds-stat-value")).toHaveText(String(value));
  }
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected a laid-out element.");
  return box;
}

async function openDemo(page: Page, route: string) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(route);
}
