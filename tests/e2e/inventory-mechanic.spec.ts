/**
 * Responsibility: Pins that a member with maintenance permission works the
 *   inventory in the browser (ADR-0029): Inventory and Vendors are in their
 *   menu, they add a location and a stock lot and move stock, and neither
 *   purchasing nor costs appear; a member without maintenance permission
 *   gets neither screen.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures (demoRoles, shell).
 */
import { test, expect, type Page } from "@playwright/test";
import { becomePilot } from "../fixtures/demoRoles";
import { menuScreenNames, openScreen } from "../fixtures/shell";

const DESKTOP = { width: 1280, height: 900 };
const NO_MAINTENANCE = [] as const;

// The demo, signed in as a non-administrator pilot with `extra` permissions.
async function openAs(page: Page, extra: readonly "maintenance"[]) {
  await page.setViewportSize(DESKTOP);
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
  await becomePilot(page, [...extra]);
  await page.reload();
}

test("a member with maintenance permission adds and moves stock, with no purchasing or costs", async ({
  page,
}) => {
  await openAs(page, ["maintenance"]);
  const names = await menuScreenNames(page);
  expect(names).toEqual(expect.arrayContaining(["Inventory", "Vendors"]));
  expect(names).not.toContain("Purchase orders");
  expect(names).not.toContain("Costs");
  await openScreen(page, "Inventory");
  await page.getByRole("button", { name: "New location" }).click();
  await page.getByLabel("Location name").fill("Mechanic store");
  await page
    .getByLabel("Location address — Street address", { exact: true })
    .fill("Workshop");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "New stock item" }).click();
  await page.getByLabel("Part number", { exact: true }).fill("TIRE-1");
  await page.getByLabel("Description", { exact: true }).fill("Main tire");
  await page.getByLabel("Qty", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const row = page.getByRole("row").filter({ hasText: "TIRE-1" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Move stock" }).click();
  await page.getByLabel("Movement type").selectOption("issue");
  await page.getByLabel("Quantity (counted balance for adjustment)").fill("1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row.getByRole("cell").nth(1).locator("strong")).toHaveText("2");
});

test("a member with maintenance permission opens Vendors with no link to purchasing", async ({
  page,
}) => {
  await openAs(page, ["maintenance"]);
  await openScreen(page, "Vendors");
  await expect(
    page.getByRole("heading", { name: "Vendors", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add vendor", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /purchase orders/i }),
  ).toHaveCount(0);
});

test("a member without maintenance permission has neither Inventory nor Vendors, and the address shows why", async ({
  page,
}) => {
  await openAs(page, NO_MAINTENANCE);
  const names = await menuScreenNames(page);
  expect(names).not.toContain("Inventory");
  expect(names).not.toContain("Vendors");
  await page.goto("/inventory");
  await expect(
    page.getByRole("heading", { name: "Maintenance access required" }),
  ).toBeVisible();
  await page.goto("/vendors");
  await expect(
    page.getByRole("heading", { name: "Maintenance access required" }),
  ).toBeVisible();
});
