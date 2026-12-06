/**
 * Responsibility: Pins the Summary tab of Change history in the demo:
 *   a change made in the session is counted for its author, the period
 *   switches, the table's headers sort it, account-wide entries are pointed
 *   to rather than counted, no refused sign-ins count is shown, the table
 *   exports as CSV, and a reversed custom range is refused.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, node:fs, tests/fixtures/shell.ts.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openScreen } from "../fixtures/shell";

test("the Summary tab counts the session's changes by person and exports CSV", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/discrepancies");
  await page
    .getByRole("button", { name: "Report a problem", exact: true })
    .click();
  await page
    .getByLabel("What did you observe?", { exact: true })
    .fill("Summary test: cabin door seal worn");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Save|Report/ })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();

  await openScreen(page, "Change history");
  // It covers 7 days, 30 days or a custom range, so the tab is not "Weekly".
  const views = page.getByRole("group", { name: "History view", exact: true });
  await expect(views.getByRole("button")).toHaveText(["Change log", "Summary"]);
  await views.getByRole("button", { name: "Summary", exact: true }).click();
  const table = page.getByRole("table", { name: "Changes by person" });
  await expect(table).toBeVisible();
  const row = table.getByRole("row", { name: /Alex Morgan/ });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell").last()).toHaveText(/^[1-9]\d*$/);
  // A header sorts ascending, then descending, then back to most active
  // first.
  const total = table.getByRole("columnheader", { name: "Total" });
  await expect(total).toHaveAttribute("aria-sort", "none");
  for (const sort of ["ascending", "descending", "none"]) {
    await total.getByRole("button").click();
    await expect(total).toHaveAttribute("aria-sort", sort);
  }
  // The refused sign-ins count went with Google and Microsoft sign-in
  // (ADR-0015); account-wide entries are pointed to instead.
  await expect(page.getByText(/refused sign-in/i)).toHaveCount(0);
  await expect(
    page.getByText(/System administrators review them under Unassigned/),
  ).toBeVisible();
  // So the settings column's 0 reads as "not yours", not "none made".
  await expect(
    page.getByText(/organization and system settings belong to no Flight/),
  ).toBeVisible();
  // Free text never reaches the summary: only counts and notable actions.
  await expect(page.getByText("cabin door seal worn")).toHaveCount(0);

  await page.getByRole("button", { name: "Last 30 days" }).click();
  await expect(row).toBeVisible();

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    /^change-summary-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain('"Actor","Flights and discrepancies"');
  expect(csv).toContain('"Alex Morgan"');
  expect(csv).not.toContain("Refused sign-ins");
});

test("the Summary tab says a reversed custom range is reversed instead of counting nothing", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/history");
  await page.getByRole("button", { name: "Summary", exact: true }).click();
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-12-31");
  await page.getByLabel("To", { exact: true }).fill("2026-01-01");
  await expect(page.getByRole("alert")).toHaveText(
    "Choose a start date on or before the end date.",
  );
  await expect(page.getByText(/2026-12-31 to 2026-01-01/)).toHaveCount(0);
});
