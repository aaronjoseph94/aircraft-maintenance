/**
 * Responsibility: Pins the core maintenance screens: a recurring inspection
 *   completed with history kept, component install, removal and overhaul,
 *   stock balances and over-issue, the stock item editor's titled parts
 *   and top row, its unit cost worked out from an invoice total (and not from
 *   one whose comma was refused), component baselines (saved below recorded
 *   compliance after a caution) and service requirements, an overhaul with a
 *   past service date, and inspection tracking choices.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, src/domain/model (localDate),
 *   tests/fixtures/workOrderTasks.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { localDate } from "../../src/domain/model";
import { openMovementOrder } from "../fixtures/workOrderTasks";
import { openScreen } from "../fixtures/shell";
import { resizeTo } from "../fixtures/viewport";

const DAY_MS = 86400000;
// Service age counts average months (365.25 / 12 days), not calendar months.
const AVERAGE_MONTH_DAYS = 30.4375;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
});

test("creates a recurring inspection, completes it, and preserves history", async ({
  page,
}) => {
  await openScreen(page, "Inspections");
  await page.getByRole("button", { name: "New inspection" }).click();
  await page.getByLabel("ATA Chapter", { exact: true }).selectOption("05");
  await page.getByLabel("Reference", { exact: true }).fill("TEST-100");
  await page.getByLabel("Description", { exact: true }).fill("Workshop check");
  await page.getByRole("checkbox", { name: "Hours", exact: true }).check();
  await page.getByLabel("Repeat every (hours)", { exact: true }).fill("100");
  await page.getByLabel("Last complied at (tracked hours)").fill("2300");
  await page.getByRole("checkbox", { name: "Calendar", exact: true }).check();
  await page.getByLabel("Repeat every (months)", { exact: true }).fill("12");
  await page.getByLabel("Last compliance date").fill("2025-01-15");
  await expect(page.getByLabel("Required parts and supplies")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Save inspection", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "TEST-100" });
  await expect(row).toContainText("2,400.0");
  await row.getByRole("button", { name: "Complete", exact: true }).click();
  await page.getByLabel("Completion date").fill("2026-01-15");
  await page
    .getByLabel("Work performed / reason")
    .fill("Inspection completed and signed");
  await page
    .getByRole("button", { name: "Record completion", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  // Due 100 hours after the aircraft's 2,341.2, and 12 calendar months after
  // completion, to the end of that month (14 CFR 91.409).
  await expect(row).toContainText("2,441.2");
  await expect(row).toContainText("2027-01-31");
  await page.reload();
  await row.getByRole("button", { name: "Details" }).click();
  await expect(page.getByLabel("ATA Chapter", { exact: true })).toHaveValue(
    "05",
  );
  // The list no longer shows the ATA chapter; check its label in Details.
  await expect(
    page.getByLabel("ATA Chapter", { exact: true }).locator("option:checked"),
  ).toHaveText("ATA 05: Time Limits / Maintenance Checks");
  await page.getByText("Record history", { exact: true }).click();
  await expect(
    page.getByText("Inspection completed and signed", { exact: true }),
  ).toBeVisible();
});

test("creates a component, installs, removes, and records overhaul", async ({
  page,
}) => {
  await openScreen(page, "Components");
  await page.getByRole("button", { name: "New component" }).click();
  await page
    .getByLabel("Component type", { exact: true })
    .selectOption("Engine");
  await page
    .getByLabel("Manufacturer", { exact: true })
    .fill("Example Engines");
  await page.getByLabel("Parts location", { exact: true }).fill("Shelf A");
  await page.getByLabel("Part number", { exact: true }).fill("ENG-100");
  await page.getByLabel("Serial number").fill("SERIAL-1");
  await page.getByLabel("ATA Chapter", { exact: true }).selectOption("72");
  await page
    .getByLabel("Time Since New (TSN) at install (hours)", { exact: true })
    .fill("250");
  await page
    .getByLabel("Time Since Overhaul (TSO) at install (hours)", { exact: true })
    .fill("50");
  await page
    .getByRole("button", { name: "Save component", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "ENG-100" });
  await expect(row).toContainText("In storage");
  for (const operation of ["install", "remove", "overhaul"]) {
    await row
      .getByRole("button", { name: "Add Service/Inspections", exact: true })
      .click();
    if (operation === "remove")
      await page.getByLabel("Shelf / bin", { exact: true }).fill("Shelf B");
    if (operation === "overhaul") await recordOverhaul(page);
    else await moveComponent(page, "Workshop " + operation, "ENG-100");
    await expect(row).toContainText(
      operation === "install" ? "Installed" : "In storage",
    );
  }
  // An overhaul resets time since overhaul but not time since new.
  await expect(row).toContainText("250.0 h");
  await expect(row).toContainText("0.0 h");
  await expect(row).toContainText("ATA 72: Engine – Turbine / Reciprocating");
  await row.getByRole("button", { name: "Details" }).click();
  await page
    .getByRole("button", { name: "Edit component", exact: true })
    .click();
  await expect(page.getByLabel("ATA Chapter", { exact: true })).toHaveValue(
    "72",
  );
  await page.getByLabel("ATA Chapter", { exact: true }).selectOption("00");
  await page
    .getByRole("button", { name: "Save component details", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("row").filter({ hasText: "ENG-100" }),
  ).toContainText("ATA 00: General");
});

test("manages stock balances, rejects over-issue, and disables offline writes", async ({
  page,
  context,
}) => {
  await openScreen(page, "Inventory");
  await page.getByRole("button", { name: "New location" }).click();
  await page.getByLabel("Location name").fill("Main hangar");
  await page
    .getByLabel("Location address — Street address", { exact: true })
    .fill("Workshop");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("button", { name: "New stock item" }).click();
  await page.getByLabel("Part number", { exact: true }).fill("FILTER-1");
  await page.getByLabel("Description", { exact: true }).fill("Oil filter");
  await page.getByLabel("Reorder at or below").fill("2");
  await page.getByLabel("Qty", { exact: true }).fill("7");
  await page.getByLabel("Vendor", { exact: true }).fill("Aircraft Supply Co");
  await page.getByLabel("Invoice #", { exact: true }).fill("INV-100");
  await page.getByLabel("PO Ref", { exact: true }).fill("PO-200");
  await page.getByLabel("Unit cost", { exact: true }).fill("123.45");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "FILTER-1" });
  await page.reload();
  await expect(row).toContainText("Aircraft Supply Co");
  await expect(row).toContainText("INV-100");
  await expect(row).toContainText("PO-200");
  await expect(row).toContainText("123.45");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByLabel("Unit cost", { exact: true })).toHaveValue(
    "123.45",
  );
  await expect(page.getByLabel("Qty", { exact: true })).toHaveValue("7");
  // The record's history names each change in words, not by its stored key.
  await page.getByText("Record history", { exact: true }).click();
  const history = page.getByRole("dialog").locator(".management-event");
  await expect(history.first()).toContainText("Record · save");
  await expect(history.getByText("record.save")).toHaveCount(0);
  await page.getByLabel("Qty", { exact: true }).fill("0");
  await page.getByLabel("Invoice #", { exact: true }).fill("");
  await page.getByLabel("Unit cost", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(row).not.toContainText("INV-100");
  await expect(row).toContainText("0.00");
  await expect(row.getByRole("cell").nth(1).locator("strong")).toHaveText("0");
  await row.getByRole("button", { name: "Move stock" }).click();
  await page.getByLabel("Quantity (counted balance for adjustment)").fill("5");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(row).toContainText("In stock");
  // Each row says "In stock" or "Reorder", so the Stock levels card is gone.
  await expect(page.getByText("Stock levels", { exact: true })).toHaveCount(0);
  await row.getByRole("button", { name: "Move stock" }).click();
  await page.getByLabel("Movement type").selectOption("issue");
  await page.getByLabel("Quantity (counted balance for adjustment)").fill("6");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Insufficient stock");
  await page.getByLabel("Quantity (counted balance for adjustment)").fill("4");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  // One left is at or below the reorder point of 2.
  await expect(row).toContainText("Reorder");
  await context.setOffline(true);
  await expect(
    page.getByRole("button", { name: "New stock item" }),
  ).toBeDisabled();
  await expect(row.getByRole("button", { name: "Move stock" })).toBeDisabled();
});

test("the stock item editor reads in titled parts, with the oil checkbox on its own row", async ({
  page,
}) => {
  await openScreen(page, "Inventory");
  await addLocation(page);
  await page.getByRole("button", { name: "New stock item" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".mx-form-section > h3")).toHaveText([
    "Item",
    "Stock",
    "Purchase",
  ]);
  const stock = dialog.locator(".mx-form-section", {
    has: page.getByRole("heading", { name: "Stock", exact: true }),
  });
  await expect(stock.getByLabel("Qty", { exact: true })).toBeVisible();
  await expect(stock.getByLabel("Reorder at or below")).toBeVisible();
  const oil = dialog.locator("label.mx-check", { hasText: "Engine oil" });
  await expect(oil).toHaveCSS("grid-column-end", "-1");
  await expect(oil).toHaveCSS("min-height", "44px");
});

test("the stock item editor works the unit cost out from an invoice total", async ({
  page,
}) => {
  await openScreen(page, "Inventory");
  await addLocation(page);
  await page.getByRole("button", { name: "New stock item" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Part number", { exact: true }).fill("TOTAL-1");
  await dialog.getByLabel("Description", { exact: true }).fill("Invoiced lot");
  const unit = dialog.getByLabel("Unit cost", { exact: true });
  const total = dialog.getByLabel("Invoice total", { exact: true });
  const quantity = dialog.getByLabel("Qty", { exact: true });
  const hint = "Cost of one unit, not the invoice total.";
  await expect(unit).toHaveAccessibleDescription(hint);
  await expect(total).toHaveAccessibleDescription(
    "Fills unit cost from the total and the quantity.",
  );

  // A new item starts at Qty 0, so a total alone cannot be divided yet.
  await total.fill("100");
  await expect(unit).toHaveValue("");
  await expect(unit).toHaveAccessibleDescription(
    `${hint} Enter the quantity to work out the unit cost.`,
  );
  await quantity.fill("3");
  await expect(unit).toHaveValue("33.33");
  const line = "Unit cost 33.33 × 3 = 99.99 (1 cent rounding)";
  await expect(dialog.getByText(line, { exact: true })).toBeVisible();
  await expect(unit).toHaveAccessibleDescription(`${hint} ${line}`);
  await quantity.fill("4");
  await expect(unit).toHaveValue("25.00");
  await expect(
    dialog.getByText("Unit cost 25.00 × 4 = 100.00", { exact: true }),
  ).toBeVisible();

  // The person's own unit cost wins: the total clears, and Qty leaves it be.
  await unit.fill("30");
  await expect(total).toHaveValue("");
  await expect(unit).toHaveAccessibleDescription(hint);
  await quantity.fill("5");
  await expect(unit).toHaveValue("30");
  await quantity.fill("3");
  await total.fill("100");
  await expect(unit).toHaveValue("33.33");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "TOTAL-1" });
  await expect(row).toContainText("$33.33");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(unit).toHaveValue("33.33");
  await expect(total).toHaveValue("");
  await expect(quantity).toHaveValue("3");
  // Saving without touching either field stores the same unit cost.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(row).toContainText("$33.33");
});

test("an invoice total whose comma was refused leaves no cost the person did not type", async ({
  page,
}) => {
  const { dialog, unit, total, quantity, save } = await openStockForm(page);
  await quantity.fill("3");
  // The browser keeps the digits typed after the refused comma, as 995.
  await total.pressSequentially("99,5");
  await expect(total).toHaveValue("995");
  await expect(total).toHaveAttribute("aria-invalid", "true");
  // "99" had worked out 33.00; the refused total takes it back and says so, as
  // the line a screen reader last heard was the working of that 33.00.
  await expect(unit).toHaveValue("");
  await expect(
    dialog.getByText("Unit cost cleared.", { exact: true }),
  ).toBeVisible();
  await expect(unit).toHaveAccessibleDescription(
    "Cost of one unit, not the invoice total. Unit cost cleared.",
  );
  // Nothing is worked out from 9950, which would be 3316.67.
  await total.pressSequentially("0");
  await expect(total).toHaveValue("9950");
  await expect(unit).toHaveValue("");
  await expect(unit).toHaveAccessibleDescription(
    "Cost of one unit, not the invoice total.",
  );
  await save.click();
  await expect(dialog).toBeVisible();
  expect(await validity(total)).toBe(false);
  // Emptying the total lifts the mark; Save then stores the cost there was
  // before the total (none), not the 33.00 of the digits before the comma.
  await total.fill("");
  await expect(total).not.toHaveAttribute("aria-invalid");
  await expect(unit).toHaveValue("");
  await save.click();
  await expect(dialog).not.toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "REFUSE-1" });
  await expect(row).not.toContainText("$33.00");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(unit).toHaveValue("");
});

test("a unit cost typed earlier comes back when the invoice total is emptied", async ({
  page,
}) => {
  const { dialog, unit, total, quantity, save } = await openStockForm(page);
  await unit.fill("12.00");
  await quantity.fill("3");
  await total.fill("100");
  await expect(unit).toHaveValue("33.33");
  await total.fill("");
  await expect(unit).toHaveValue("12.00");
  // The line that read out the working says the field went back, too.
  await expect(
    dialog.getByText("Unit cost put back to 12.00.", { exact: true }),
  ).toBeVisible();
  await expect(unit).toHaveAccessibleDescription(
    "Cost of one unit, not the invoice total. Unit cost put back to 12.00.",
  );
  // Typing the total again fills from the same earlier cost.
  await total.fill("99.5");
  await expect(unit).toHaveValue("33.17");
  await total.fill("");
  await expect(unit).toHaveValue("12.00");
  await save.click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "REFUSE-1" }),
  ).toContainText("$12.00");
});

// The guard marks a refused comma, and lifts its mark at a typed point, with
// no event for the form to hear, so the form reads the marks at each edit.
test("a total marked by a lone comma is not worked out when Qty changes", async ({
  page,
}) => {
  const { unit, total, quantity } = await openStockForm(page);
  await quantity.fill("3");
  await total.pressSequentially("99,");
  await expect(total).toHaveAttribute("aria-invalid", "true");
  await expect(unit).toHaveValue("33.00");
  await quantity.fill("4");
  // Not 24.75: nothing is worked out from a marked total, and the 33.00 it
  // had worked out from "99" is taken back.
  await expect(unit).toHaveValue("");
  await expect(unit).toHaveAccessibleDescription(
    "Cost of one unit, not the invoice total. Unit cost cleared.",
  );
  await expect(total).toHaveAttribute("aria-invalid", "true");
});

test("a Qty marked by a lone comma fills nothing when the total is typed", async ({
  page,
}) => {
  const { unit, total, quantity } = await openStockForm(page);
  await quantity.fill("");
  await quantity.pressSequentially("2,");
  await expect(quantity).toHaveAttribute("aria-invalid", "true");
  await total.fill("100");
  // Not 50.00: Qty holds a mark, so there is no quantity to divide by.
  await expect(unit).toHaveValue("");
  await expect(unit).toHaveAccessibleDescription(
    "Cost of one unit, not the invoice total. Enter the quantity to work out the unit cost.",
  );
  await expect(quantity).toHaveAttribute("aria-invalid", "true");
});

test("the form follows the guard when a typed point lifts the total's mark", async ({
  page,
}) => {
  const { dialog, unit, total, quantity, save } = await openStockForm(page);
  await quantity.fill("3");
  await total.pressSequentially("99,50");
  await expect(total).toHaveAttribute("aria-invalid", "true");
  await expect(unit).toHaveValue("");
  await total.pressSequentially(".");
  await expect(total).not.toHaveAttribute("aria-invalid");
  await quantity.fill("5");
  // The total is no longer marked, so it is worked out like any other: 9950
  // over 5 units, with the working shown and Save no longer blocked.
  await expect(unit).toHaveValue("1990.00");
  await expect(
    dialog.getByText("Unit cost 1990.00 × 5 = 9950.00", { exact: true }),
  ).toBeVisible();
  expect(await validity(total)).toBe(true);
  await save.click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "REFUSE-1" }),
  ).toContainText("1,990.00");
});

test("a unit cost typed after a refused comma leaves no mark on the cleared total", async ({
  page,
}) => {
  const { dialog, unit, total, quantity, save } = await openStockForm(page);
  await quantity.fill("3");
  await total.pressSequentially("1,000");
  await expect(total).toHaveAttribute("aria-invalid", "true");
  // Typing a unit cost empties the total from code, with no input event, so
  // the form lifts the guard's mark itself; the total is never saved.
  await unit.fill("40");
  await expect(total).toHaveValue("");
  await expect(total).not.toHaveAttribute("aria-invalid");
  expect(await validity(total)).toBe(true);
  await save.click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "REFUSE-1" }),
  ).toContainText("$40.00");
});

test("a unit cost worked out over a refused one lifts its mark", async ({
  page,
}) => {
  const { dialog, unit, total, quantity, save } = await openStockForm(page);
  await unit.pressSequentially("1,5");
  await expect(unit).toHaveAttribute("aria-invalid", "true");
  await quantity.fill("4");
  await total.fill("100");
  await expect(unit).toHaveValue("25.00");
  await expect(unit).not.toHaveAttribute("aria-invalid");
  expect(await validity(unit)).toBe(true);
  await save.click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "REFUSE-1" }),
  ).toContainText("$25.00");
});

test("an invoice total with a third decimal fills the unit cost and does not block Save", async ({
  page,
}) => {
  const { dialog, unit, total, quantity, save } = await openStockForm(page);
  await quantity.fill("1");
  await total.fill("100.005");
  // A half cent goes up (see unitCostFromTotal).
  await expect(unit).toHaveValue("100.01");
  expect(await validity(total)).toBe(true);
  await save.click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "REFUSE-1" }),
  ).toContainText("$100.01");
});

test("the unit cost and invoice total share a row from 760px and stack on a phone", async ({
  page,
}) => {
  await openScreen(page, "Inventory");
  await addLocation(page);
  await page.getByRole("button", { name: "New stock item" }).click();
  const dialog = page.getByRole("dialog");
  const unit = dialog.getByLabel("Unit cost", { exact: true });
  const total = dialog.getByLabel("Invoice total", { exact: true });
  // Where the total sits from the unit cost. Both boxes are read in one
  // evaluation because the dialog keeps moving for a while after a resize, and
  // two separate reads catch it at two positions: a total below the unit cost
  // can read as above it. Unit cost comes first in the form. Each assertion is
  // polled as well, since the layout may not have reached its new shape yet.
  await expect(total).toBeVisible();
  const offset = () =>
    unit.or(total).evaluateAll((fields) => {
      const [a, b] = fields.map((field) => field.getBoundingClientRect());
      return { across: b.x - a.x, down: b.y - a.y, height: a.height };
    });
  await resizeTo(page, { width: 1280, height: 900 });
  await expect.poll(async () => (await offset()).down).toBeCloseTo(0, 0);
  await expect.poll(async () => (await offset()).across).toBeGreaterThan(0);
  await resizeTo(page, { width: 390, height: 844 });
  await expect.poll(async () => (await offset()).across).toBeCloseTo(0, 0);
  await expect
    .poll(async () => {
      const o = await offset();
      return o.down - o.height;
    })
    .toBeGreaterThan(0);
  await expect
    .poll(async () => (await offset()).height)
    .toBeGreaterThanOrEqual(44);
  await expect
    .poll(() => dialog.evaluate((d) => d.scrollWidth - d.clientWidth))
    .toBeLessThanOrEqual(0);
});

test("a saved stock item shares its top row between the Flight Program line and Print Label", async ({
  page,
}) => {
  await openScreen(page, "Inventory");
  await addLocation(page);
  await page.getByRole("button", { name: "New stock item" }).click();
  await page.getByLabel("Part number", { exact: true }).fill("HEAD-1");
  await page.getByLabel("Description", { exact: true }).fill("Head row item");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page
    .getByRole("row")
    .filter({ hasText: "HEAD-1" })
    .getByRole("button", { name: "Details", exact: true })
    .click();
  const head = page.getByRole("dialog").locator(".mx-dialog-head");
  await expect(head).toContainText("Flight Program:");
  await expect(head.getByRole("button", { name: "Print Label" })).toBeVisible();
});

test("records legacy component fields, verified baselines, and separate service requirements", async ({
  page,
}) => {
  await openScreen(page, "Components");
  await page.getByRole("button", { name: "New component" }).click();
  // Component type is now a fixed category; the name identifies the part.
  await page
    .getByLabel("Component type", { exact: true })
    .selectOption("Appliance");
  await page
    .getByLabel("Component Name", { exact: true })
    .fill("Hydraulic pump");
  await page.getByLabel("Part number", { exact: true }).fill("PUMP-500");
  await page.getByLabel("Serial number", { exact: true }).fill("SER-50");
  await page
    .getByLabel("Manufacturer", { exact: true })
    .fill("Workshop Manufacturing");
  await page.getByLabel("ATA Chapter", { exact: true }).selectOption("29");
  await page.getByLabel("Parts location", { exact: true }).fill("Legacy store");
  const installed = new Date(Date.now() - 10 * DAY_MS)
    .toISOString()
    .slice(0, 10);
  await page
    .getByLabel("Time Since New (TSN) at install (hours)", { exact: true })
    .fill("100");
  await page
    .getByLabel("Time Since Overhaul (TSO) at install (hours)", { exact: true })
    .fill("20");
  await page
    .getByLabel("Time Since Repair (TSR) at install (hours)", { exact: true })
    .fill("10");
  await page
    .getByLabel("Component cycles at install", { exact: true })
    .fill("50");
  await page
    .getByLabel("Calendar time since new (months)", { exact: true })
    .fill("0.657");
  await page
    .getByLabel("Notes", { exact: true })
    .fill("Source: component card");
  await page
    .getByRole("button", { name: "Save component", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "PUMP-500" });
  await row
    .getByRole("button", { name: "Add Service/Inspections", exact: true })
    .click();
  await page
    .getByLabel("Installation position", { exact: true })
    .selectOption("LEFT");
  await moveComponent(page, "Install hydraulic pump", "PUMP-500");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByRole("button", { name: "Set baseline", exact: true }).click();
  await page.getByLabel("Installation date", { exact: true }).fill(installed);
  await page
    .getByLabel("Aircraft total time at install (hours)", { exact: true })
    .fill("2331.2");
  await page
    .getByRole("button", { name: "Save verified baseline", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();

  await expect(row).toContainText("Workshop Manufacturing");
  // 100 TSN at install plus the 10 hours flown since 2,331.2.
  await expect(row).toContainText("110.0 h");
  // Columns are now grouped: readings (2) and nearest service remaining (3).
  // 0.657 months at install plus ten days in service (0.33 months).
  await expect(row.getByRole("cell").nth(2)).toContainText(
    "Calendar time since new: 1.0 months",
  );
  await row.getByRole("button", { name: "Details", exact: true }).click();
  // This details action now carries the "Add service requirement" label.
  await page
    .getByRole("button", { name: "Add service requirement", exact: true })
    .click();
  await page
    .getByLabel("Requirement type")
    .selectOption("Inspection Requirement");
  await page
    .getByLabel("Description", { exact: true })
    .fill("Repair follow-up");
  await page.getByLabel("Time basis", { exact: true }).selectOption("TSR");
  await page
    .getByLabel("Hour limit basis", { exact: true })
    .selectOption("FROM_LAST_COMPLIED");
  await page.getByLabel("Hour limit / interval", { exact: true }).fill("50");
  await page
    .getByLabel("Last complied component hours", { exact: true })
    .fill("5");
  await page
    .getByLabel("Last complied date", { exact: true })
    .fill("2026-01-15");
  await page.getByLabel("Calendar interval", { exact: true }).fill("1");
  await page.getByLabel("Cycle limit / interval", { exact: true }).fill("500");
  await page
    .getByRole("button", { name: "Calculate and save", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await row.getByRole("button", { name: "Details", exact: true }).click();
  const requirement = page
    .getByRole("row")
    .filter({ hasText: "Repair follow-up" });
  // Due at 5 + 50 TSR, and one calendar month after 2026-01-15, to the end of
  // that month; cycles count from the 50 at install toward the 500 limit.
  await expect(requirement).toContainText("55.0 TSR");
  await expect(requirement).toContainText("2026-02-28");
  const remainingDays = Math.round(
    (Date.parse("2026-02-28") - Date.parse(localDate())) / DAY_MS,
  );
  await expect(row.getByRole("cell").nth(3)).toContainText(
    `≈ ${(remainingDays / AVERAGE_MONTH_DAYS).toFixed(1)} months`,
  );

  await expect(
    row.getByRole("cell").nth(3).locator("div").filter({ hasText: "cycles" }),
  ).toHaveText("450 cycles");
  await expect(requirement).toContainText("450 cycles");

  await page.getByRole("button", { name: "Set baseline", exact: true }).click();
  await page
    .getByLabel("Time Since New (TSN) at install (hours)", { exact: true })
    .fill("200");
  await page
    .getByRole("button", { name: "Save verified baseline", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.reload();
  await expect(row).toContainText("210.0 h");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: "Movement and baseline history",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByText("Component baseline updated.", {
        exact: true,
      })
      .first(),
  ).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "BASELINE" }).last(),
  ).toContainText("Component baseline updated.");
});

test("saves a component baseline below recorded compliance after a caution, leaving the requirement as recorded", async ({
  page,
}) => {
  await openScreen(page, "Components");
  const row = await addStoredPump(page, "PUMP-610");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await page
    .getByRole("button", { name: "Add service requirement", exact: true })
    .click();
  await page
    .getByLabel("Requirement type")
    .selectOption("Inspection Requirement");
  await page.getByLabel("Description", { exact: true }).fill("Pump inspection");
  await page.getByLabel("Hour limit / interval", { exact: true }).fill("50");
  await page
    .getByLabel("Hour limit basis", { exact: true })
    .selectOption("FROM_LAST_COMPLIED");
  await page
    .getByLabel("Last complied component hours", { exact: true })
    .fill("80");
  await page
    .getByLabel("Last complied date", { exact: true })
    .fill("2026-01-15");
  await page.getByLabel("Cycle limit / interval", { exact: true }).fill("500");
  await page.getByLabel("Calendar interval", { exact: true }).fill("1");
  await page
    .getByRole("button", { name: "Calculate and save", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await row.getByRole("button", { name: "Details", exact: true }).click();
  const requirement = page
    .getByRole("row")
    .filter({ hasText: "Pump inspection" });
  await expect(requirement).toContainText("130.0 TSN");
  await page.getByRole("button", { name: "Set baseline", exact: true }).click();
  const tsn = page.getByLabel("Time Since New (TSN) at install (hours)", {
    exact: true,
  });
  const caution = page.getByText(
    "Recorded compliance is above this baseline on: Pump inspection. Saving does not change those records. Review them afterwards.",
    { exact: true },
  );
  await tsn.fill("90");
  await expect(caution).toBeHidden();
  await tsn.fill("40");
  await expect(caution).toBeVisible();
  await page
    .getByRole("button", { name: "Save verified baseline", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.reload();
  await expect(row).toContainText("40.0 h");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(requirement).toContainText("130.0 TSN");
  await expect(
    page.getByRole("row").filter({ hasText: "BASELINE" }).last(),
  ).toContainText("Component baseline updated.");
});

test("records an overhaul of a stored component on a past service date", async ({
  page,
}) => {
  await openScreen(page, "Components");
  const row = await addStoredPump(page, "PUMP-620");
  await row
    .getByRole("button", { name: "Add Service/Inspections", exact: true })
    .click();
  await page.getByLabel("Service action").selectOption("overhaul");
  const serviceDate = page.getByLabel("Service date", { exact: true });
  await expect(serviceDate).toHaveValue(localDate());
  await expect(serviceDate).toHaveAttribute("max", localDate());
  await expect(
    page.getByText(
      "Requirements with compliance after this date are left as they are.",
    ),
  ).toBeHidden();
  await serviceDate.fill("2026-01-10");
  await expect(
    page.getByText(
      "Requirements with compliance after this date are left as they are.",
    ),
  ).toBeVisible();
  await page.getByLabel("Work performed / reason").fill("Shop overhaul, 8130");
  await page
    .getByRole("button", { name: "Save service event", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(
    page.getByRole("row").filter({ hasText: "OVERHAUL" }).last(),
  ).toContainText("2026-01-10");
});

test("inspection tracking toggles and saves before opening linked requests", async ({
  page,
}) => {
  await page.goto("/inspections");
  await page
    .getByRole("button", { name: "New inspection", exact: true })
    .click();
  const form = page.getByRole("dialog", {
    name: "New inspection",
    exact: true,
  });
  await form
    .getByLabel("Description", { exact: true })
    .fill("Landing inspection request test");
  await form.getByLabel("Reference", { exact: true }).fill("LANDING-REQUEST");
  for (const name of ["Hours", "Calendar", "Cycles", "Landings"])
    await expect(
      form.getByRole("checkbox", { name, exact: true }),
    ).toBeVisible();
  await form.getByRole("checkbox", { name: "Hours", exact: true }).check();
  await form.getByLabel("Repeat every (hours)", { exact: true }).fill("25");
  await form.getByRole("checkbox", { name: "Hours", exact: true }).uncheck();
  await expect(
    form.getByLabel("Repeat every (hours)", { exact: true }),
  ).toBeHidden();
  await form.getByRole("checkbox", { name: "Landings", exact: true }).check();
  await form.getByLabel("Repeat every (landings)", { exact: true }).fill("100");
  await form
    .getByLabel("Last complied at (aircraft total landings)", { exact: true })
    .fill("200");
  // Opening linked requests saves the new inspection first.
  await form
    .getByRole("button", { name: "Add parts / repair request", exact: true })
    .click();
  await expect(form).not.toBeVisible();
  const requests = page.getByRole("dialog", {
    name: "Add parts / repair request",
    exact: true,
  });
  await expect(
    requests.getByRole("button", { name: "New request", exact: true }),
  ).toBeVisible();
  await requests
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  const row = page.getByRole("row").filter({ hasText: "LANDING-REQUEST" });
  await expect(row).toContainText("300 landings");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  const details = page.getByRole("dialog", {
    name: "Inspection details",
    exact: true,
  });
  await expect(
    details.getByRole("checkbox", { name: "Hours", exact: true }),
  ).not.toBeChecked();
  await expect(
    details.getByRole("checkbox", { name: "Landings", exact: true }),
  ).toBeChecked();
  await expect(details.getByLabel("Required parts and supplies")).toHaveCount(
    0,
  );
  await expect(
    details.getByRole("button", {
      name: "Add parts / repair request",
      exact: true,
    }),
  ).toBeVisible();
});

/** Adds a storage location, which a stock item needs before it can be made. */
async function addLocation(page: Page) {
  await page.getByRole("button", { name: "New location" }).click();
  await page.getByLabel("Location name").fill("Main hangar");
  await page
    .getByLabel("Location address — Street address", { exact: true })
    .fill("Workshop");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
}

/** Records a workshop overhaul as a service event on the open component. */
// A stored pump with 100 hours since new, 20 since overhaul and 10 since
// repair, tracked on time, cycles and calendar; returns its list row.
async function addStoredPump(page: Page, partNumber: string) {
  await page.getByRole("button", { name: "New component" }).click();
  await page
    .getByLabel("Component type", { exact: true })
    .selectOption("Appliance");
  await page
    .getByLabel("Component Name", { exact: true })
    .fill("Hydraulic pump");
  await page.getByLabel("Part number", { exact: true }).fill(partNumber);
  await page
    .getByLabel("Serial number", { exact: true })
    .fill("SER-" + partNumber);
  await page.getByLabel("Manufacturer", { exact: true }).fill("Workshop");
  await page.getByLabel("Parts location", { exact: true }).fill("Shelf C");
  await page
    .getByLabel("Time Since New (TSN) at install (hours)", { exact: true })
    .fill("100");
  await page
    .getByLabel("Time Since Overhaul (TSO) at install (hours)", { exact: true })
    .fill("20");
  await page
    .getByLabel("Time Since Repair (TSR) at install (hours)", { exact: true })
    .fill("10");
  await page
    .getByLabel("Component cycles at install", { exact: true })
    .fill("50");
  await page
    .getByLabel("Calendar time since new (months)", { exact: true })
    .fill("6");
  await page
    .getByRole("button", { name: "Save component", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();
  return page.getByRole("row").filter({ hasText: partNumber });
}

async function recordOverhaul(page: Page) {
  await page.getByLabel("Service action").selectOption("overhaul");
  await page.getByLabel("Work performed / reason").fill("Workshop overhaul");
  await page
    .getByRole("button", { name: "Save service event", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
}

/**
 * Adds the open install or removal to a work order, completes that order,
 * and returns to Components: a component only moves when its order closes.
 */
async function moveComponent(page: Page, reason: string, part: string) {
  await page.getByLabel("Movement description / reason").fill(reason);
  await page
    .getByRole("button", { name: "Add movement to work order", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const order = await openMovementOrder(page, part);
  await order.getByLabel("Task 1 status").selectOption("completed");
  await order
    .getByLabel("Task 1 work notes")
    .fill("Component movement performed and verified");
  await order.getByLabel("Work order status").selectOption("completed");
  await order.getByLabel("Completion date").fill(localDate());
  await order.getByLabel("Release outcome").fill("Reviewed movement");
  page.once("dialog", (confirmation) => confirmation.accept());
  await order
    .getByRole("button", { name: "Save work order", exact: true })
    .click();
  await expect(order).not.toBeVisible();
  await page.goto("/components");
}

// The New stock item dialog on a new location, with the fields the unit cost
// cases use.
async function openStockForm(page: Page) {
  await openScreen(page, "Inventory");
  await addLocation(page);
  await page.getByRole("button", { name: "New stock item" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Part number", { exact: true }).fill("REFUSE-1");
  await dialog.getByLabel("Description", { exact: true }).fill("Refused entry");
  return {
    dialog,
    unit: dialog.getByLabel("Unit cost", { exact: true }),
    total: dialog.getByLabel("Invoice total", { exact: true }),
    quantity: dialog.getByLabel("Qty", { exact: true }),
    save: page.getByRole("button", { name: "Save", exact: true }),
  };
}

// Whether the browser would let the form submit past this field.
const validity = (field: Locator) =>
  field.evaluate((input: HTMLInputElement) => input.validity.valid);
