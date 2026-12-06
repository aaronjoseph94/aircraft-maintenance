/**
 * Responsibility: Pins the pilot view: a member with only read, flight and
 *   discrepancy permissions keeps flight and problem-report tools and sees no
 *   maintenance or administration screens.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/demoRoles.ts,
 *   tests/fixtures/shell.ts.
 */
import { test, expect } from "@playwright/test";
import { becomePilot } from "../fixtures/demoRoles";
import { menuScreenNames, openScreen } from "../fixtures/shell";

test("pilot view keeps flight and discrepancy tools while hiding maintenance management", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Your fleet, at a glance." }),
  ).toBeVisible();
  await becomePilot(page);
  await page.reload();
  const shown = await menuScreenNames(page);
  for (const name of [
    "Flight log",
    "Discrepancies",
    "Checklists",
    "Flight plans",
    "Reference library",
    "Sync center",
  ])
    expect(shown).toContain(name);
  for (const name of [
    "Inspections",
    "Work orders",
    "Job cards",
    "Components",
    "Parts & repair requests",
    "Inventory",
    "Purchase orders",
    "Vendors",
    "Administration",
    "Flight Programs",
    "Change history",
  ])
    expect(shown).not.toContain(name);
  await expect(
    page.getByRole("heading", { name: "Maintenance outlook" }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Profile status:", { exact: false }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Log a flight", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Log a flight", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await openScreen(page, "Discrepancies");
  await page
    .getByRole("button", { name: "Report a problem", exact: true })
    .click();
  await page
    .getByLabel("What did you observe?", { exact: true })
    .fill("Pilot view test: cabin light is out");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Save|Report/ })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(
    page.getByText("Pilot view test: cabin light is out", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Request parts", exact: true }),
  ).toHaveCount(0);
});
