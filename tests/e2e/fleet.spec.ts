/**
 * Responsibility: Pins Flight Programs and aircraft setup: a new program with
 *   its default groups, total time from the chosen meter and its adjustment,
 *   switching programs, and edits refused offline.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect } from "@playwright/test";
import { openAccount, openScreen } from "../fixtures/shell";
test("program directory and aircraft total-time setup persist through editing and reload", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await openScreen(page, "Flight Programs");
  await page
    .getByRole("button", { name: "Add Flight Program", exact: true })
    .click();
  await page
    .getByLabel("Flight Program name", { exact: true })
    .fill("Flight training program");
  await page
    .getByLabel("Program address — Street address", { exact: true })
    .fill("Hangar 4, Regional Airport");
  await page
    .getByLabel("Program address — Email", { exact: true })
    .fill("ops@example.test");
  await page
    .getByLabel("Program address — Contact name", { exact: true })
    .fill("Casey Pilot");
  await page
    .getByLabel("Website", { exact: true })
    .fill("example.test/operations");
  await page.getByLabel("Website", { exact: true }).blur();
  await expect(page.getByLabel("Website", { exact: true })).toHaveValue(
    "https://example.test/operations",
  );
  await page
    .getByRole("button", { name: "Save Flight Program", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await (
    await openAccount(page)
  )
    .getByLabel("Active Flight Program", { exact: true })
    .selectOption({ label: "Flight training program" });
  await openScreen(page, "Administration");
  await page
    .getByRole("button", { name: "Permission groups", exact: true })
    .click();
  // A new Flight Program starts with the four default permission groups.
  for (const name of [
    "Observers",
    "Pilots",
    "Maintenance technicians",
    "Program managers",
  ]) {
    await expect(
      page
        .locator(".list-row")
        .filter({ has: page.getByText(name, { exact: true }) }),
    ).toHaveCount(1);
  }
  await openScreen(page, "Aircraft");
  await page.getByRole("button", { name: "Add aircraft", exact: true }).click();
  await page.getByLabel("Registration", { exact: true }).fill("N500TEST");
  await page.getByLabel("Make", { exact: true }).fill("Cessna");
  await page.getByLabel("Model", { exact: true }).fill("206");
  await page.getByLabel("Serial number", { exact: true }).fill("SER-500");
  await expect(
    page.getByLabel("Flight Program name", { exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Current Hobbs (hours)", { exact: true }).fill("1200");
  await page.getByLabel("Current tach (hours)", { exact: true }).fill("1000");
  await page
    .getByLabel("Default maintenance time source", { exact: true })
    .selectOption("tach");
  await page
    .getByLabel("Total time adjustment (hours)", { exact: true })
    .fill("50");
  // Total time follows the tach: 1,000 plus the 50-hour adjustment.
  await expect(page.getByRole("dialog").getByRole("status")).toContainText(
    "1,050.0 hours",
  );
  // Cycles are only tracked for turbine aircraft.
  await expect(page.getByLabel("Current cycles", { exact: true })).toHaveCount(
    0,
  );
  await page.getByLabel("Current landings", { exact: true }).fill("550");
  await page
    .getByLabel("Status (manual assessment)", { exact: true })
    .selectOption("maintenance");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Add aircraft", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const row = page
    .getByRole("list", { name: "Aircraft", exact: true })
    .getByRole("listitem")
    .filter({ hasText: "N500TEST" });
  await expect(row).toContainText("1,050.0 h");
  // The list shows one program's aircraft, so its rows leave the name out.
  await expect(row).not.toContainText("Flight training program");
  await row.getByRole("button", { name: "Edit aircraft", exact: true }).click();
  await page
    .getByLabel("Default maintenance time source", { exact: true })
    .selectOption("hobbs");
  // On the Hobbs (1,200) the adjustment becomes -150, keeping the total.
  await expect(
    page.getByLabel("Total time adjustment (hours)", { exact: true }),
  ).toHaveValue("-150");
  // The edit dialog's record history has a status line of its own.
  await expect(
    page
      .getByRole("dialog")
      .getByRole("status")
      .filter({ hasText: "Aircraft total time" }),
  ).toContainText("1,050.0 hours");
  await page
    .getByRole("button", { name: "Save aircraft", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await openScreen(page, "Flight Programs");
  await page
    .getByRole("list", { name: "Flight Programs", exact: true })
    .getByRole("listitem")
    .filter({ hasText: "Flight training program" })
    .getByRole("button", { name: "Edit Flight Program details" })
    .click();
  await page
    .getByLabel("Flight Program name", { exact: true })
    .fill("Regional training program");
  await page
    .getByRole("button", { name: "Save Flight Program", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await openScreen(page, "Aircraft");
  await page.reload();
  await expect(row).toContainText("1,050.0 h");
  await expect(row).toContainText("Adjustment -150.0 h");
  const programSwitch = (await openAccount(page)).getByLabel(
    "Active Flight Program",
    { exact: true },
  );
  await expect(programSwitch.locator("option:checked")).toHaveText(
    "Regional training program",
  );
  await programSwitch.selectOption({ label: "Demo Flight Operations" });
  await expect(row).not.toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Aircraft", exact: true })
      .getByRole("listitem")
      .filter({ hasText: "N206DF" }),
  ).toBeVisible();
  await (
    await openAccount(page)
  )
    .getByLabel("Active Flight Program", { exact: true })
    .selectOption({ label: "Regional training program" });
  await expect(row).toBeVisible();
  // Switching programs and editing aircraft need a connection.
  await context.setOffline(true);
  await expect(
    (await openAccount(page)).getByLabel("Active Flight Program", {
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    row.getByRole("button", { name: "Edit aircraft", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Add aircraft", exact: true }),
  ).toBeDisabled();
});
