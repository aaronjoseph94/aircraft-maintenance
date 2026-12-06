/**
 * Responsibility: Pins 44px tap targets on a 768px touch tablet for the
 *   Overview card's reasons link, the Aircraft and Flight Programs row
 *   buttons and the shared search field and select, which a mouse keeps
 *   smaller.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Locator } from "@playwright/test";

const MIN_TARGET = 44;

test.use({
  viewport: { width: 768, height: 1024 },
  hasTouch: true,
  isMobile: true,
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
});

test("the Overview's reasons link is a full tap target", async ({ page }) => {
  await page.goto("/");
  await expectTall(page.getByText("Show all 3 reasons"));
});

test("Aircraft and Flight Program row buttons are full tap targets", async ({
  page,
}) => {
  await page.goto("/aircraft");
  for (const name of ["Add component", "Manuals", "Engine trends"])
    await expectTall(page.getByRole("button", { name }).first());
  await page.goto("/programs");
  await expectTall(
    page.getByRole("button", { name: "Edit Flight Program details" }),
  );
});

test("the shared search field and select are full tap targets", async ({
  page,
}) => {
  await page.goto("/flights");
  await expectTall(page.getByRole("searchbox").first());
  await expectTall(page.locator(".rec-select select").first());
  await page.goto("/work-orders");
  await expectTall(page.locator(".shop-select select").first());
  await page.goto("/inspections");
  await expectTall(page.locator(".mx-select select").first());
  await page.goto("/planning");
  await expectTall(page.locator(".ops-select select").first());
});

async function expectTall(target: Locator) {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  if (!box) throw new Error("The control is not on screen.");
  expect(box.height).toBeGreaterThanOrEqual(MIN_TARGET - 0.5);
}
