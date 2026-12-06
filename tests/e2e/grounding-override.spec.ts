/**
 * Responsibility: Pins the grounding override in the browser (ADR-0022): a
 *   pilot with maintenance on the aircraft logs a flight on a grounded
 *   aircraft with a reason and the flight log shows the override, while a
 *   flight-only pilot sees the grounding items and no reason field.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/demoRoles.ts,
 *   tests/fixtures/shell.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { becomePilot } from "../fixtures/demoRoles";
import { logFlightButton, openScreen } from "../fixtures/shell";

const HOUR_MS = 3_600_000;
const PROBLEM = "Nose gear shimmy on landing roll";
const REASON_LABEL = "Override reason (maintenance or administrator)";
const REASON = "Inspected the nose gear myself";
const DESKTOP = { width: 1280, height: 900 };
// At phone width the flight log shows one card per flight, not a table.
const PHONE = { width: 390, height: 844 };

test("a pilot with maintenance on the aircraft overrides its grounding and the flight log shows it", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await groundedDemoAs(page, ["maintenance"]);
  const form = await openFlightForm(page);
  await expect(form).toContainText("N206DF is grounded.");
  const start = Number(
    await form.getByLabel("Starting Hobbs (hours)").inputValue(),
  );
  await form
    .getByLabel("Ending Hobbs *", { exact: true })
    .fill((start + 1).toFixed(1));
  await form
    .getByLabel("Flight date & time")
    .fill(localDateTime(Date.now() - HOUR_MS));
  await form.getByLabel(REASON_LABEL).fill(REASON);
  await form.getByRole("button", { name: "Save flight", exact: true }).click();
  await expect(form).not.toBeVisible();

  await openScreen(page, "Flight log");
  const rows = page
    .getByRole("table")
    .getByRole("row")
    .filter({ hasText: "Grounding overridden" });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("N206DF");

  await page.setViewportSize(PHONE);
  const note = page
    .locator(".rec-flight-card")
    .filter({
      has: page.getByRole("heading", { name: "Grounding overridden" }),
    });
  await expect(note).toHaveCount(1);
  await expect(note).toContainText(REASON);
  await expect(
    note.getByRole("list", { name: "Grounding items when overridden" }),
  ).toContainText(PROBLEM);
});

test("a flight-only pilot sees the grounding items and cannot override", async ({
  page,
}) => {
  await groundedDemoAs(page, []);
  const form = await openFlightForm(page);
  await expect(form).toContainText("N206DF is grounded.");
  await expect(form).toContainText(PROBLEM);
  await expect(form).toContainText(
    "Maintenance or an administrator must resolve, defer or override these.",
  );
  await expect(form.getByLabel(REASON_LABEL)).toHaveCount(0);
  await expect(
    form.getByRole("button", { name: "Save flight", exact: true }),
  ).toBeDisabled();
});

// Grounds N206DF with a problem report as the demo administrator, then
// signs in again as a non-administrator pilot with `extra` permissions.
async function groundedDemoAs(page: Page, extra: "maintenance"[]) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/discrepancies");
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page.getByLabel("What did you observe?").fill(PROBLEM);
  await page.getByRole("checkbox", { name: /Aircraft not airworthy/ }).check();
  await page.getByRole("button", { name: "Save report" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/entries? waiting to send/)).toHaveCount(0);
  await becomePilot(page, extra);
  await page.reload();
}

async function openFlightForm(page: Page) {
  await logFlightButton(page).click();
  return page.getByRole("dialog");
}

function localDateTime(ms: number) {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}
