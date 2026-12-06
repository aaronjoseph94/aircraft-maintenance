/**
 * Responsibility: Pins flight plans: the ICAO PDF import and review, copies,
 *   search and grouping, and logging a flight from a plan through Start flight
 *   and End flight, which retires the plan; and the review dialog keeping its
 *   no-match warning on a caution surface.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, node:path, tests/fixtures/localDateTime,
 *   tests/fixtures/browserClock.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { localDateTime } from "../fixtures/localDateTime";
import { pinBrowserClock } from "../fixtures/browserClock";
import path from "node:path";
import { openScreen } from "../fixtures/shell";

const HOUR_MS = 60 * 60 * 1000;
// The fixture PDF departs 2026-10-14 and the copy is typed for 2026-11-01.
// The clock must be past both, since a plan is logged as a flight, and within
// the six months the plan queue keeps, or the plans drop out of the list.
const PLANS_NOW = Date.parse("2026-12-01T12:00:00Z");

test("imports the fixed ICAO PDF, projects, persists, logs and removes plans", async ({
  page,
}) => {
  await pinBrowserClock(page, PLANS_NOW);
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/flight-plans");
  await expect(
    page.getByRole("heading", { name: "Flight plans", exact: true }),
  ).toBeVisible();
  await uploadIcaoPlan(page);
  const dialog = page.getByRole("dialog");
  await expect(
    page.getByRole("heading", { name: "Review imported flight plan" }),
  ).toBeVisible();
  await expect(
    dialog.getByLabel("Departure airport", { exact: true }),
  ).toHaveValue("MYNN");
  await expect(
    dialog.getByLabel("Estimated flight duration (minutes)"),
  ).toHaveValue("130");
  await expect(dialog.getByLabel("Planned route")).toHaveValue(
    "DCT ZQA A699 BAHMA M329 EBAKE DCT",
  );
  await saveForAircraft(dialog, 1);
  await expect(page.getByText("2h 10m", { exact: true }).first()).toBeVisible();
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "MYNN → KTPA" });
  await expect(row).toBeVisible();
  await chooseFromMore(row, "Copy plan");
  await expect(
    dialog.getByRole("heading", { name: "Copy flight plan" }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Flight date (UTC)")).toHaveValue("");
  await expect(dialog.getByLabel("Destination airport")).toHaveValue("KTPA");
  await dialog.getByLabel("Flight date (UTC)").fill("2026-11-01");
  await dialog.getByLabel("Destination airport").fill("KATL");
  await dialog.getByRole("button", { name: "Save copy", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  const copyRow = page.getByRole("row").filter({ hasText: "MYNN → KATL" });
  await expect(copyRow).toBeVisible();
  await expect(row).toBeVisible();
  await page.getByLabel("Aircraft", { exact: true }).selectOption("");
  await expect(page.locator(".flight-plan-group-heading h2")).toHaveCount(1);
  await page.getByLabel("Search flight plans").fill("KATL");
  await expect(copyRow).toBeVisible();
  await expect(row).not.toBeVisible();
  await page.getByLabel("Search flight plans").fill("no-such-airport");
  await expect(
    page.getByText("No matching flight plans", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Search flight plans").fill("");
  await expect(row).toBeVisible();

  await chooseFromMore(copyRow, "Remove");
  await dialog.getByRole("button", { name: "Remove from queue" }).click();
  await expect(copyRow).not.toBeVisible();
  await row.getByRole("button", { name: "Edit plan" }).click();
  await dialog.getByLabel("Estimated flight duration (minutes)").fill("300");
  await dialog
    .getByRole("button", { name: "Save flight plan", exact: true })
    .click();
  await expect(row).toContainText("5h 00m");
  // Logging from a plan takes Start flight (verify, preflight), then End
  // flight.
  await row
    .getByRole("button", { name: "Start / resume flight", exact: true })
    .click();
  const verify = page.getByRole("dialog", {
    name: "Start flight · Verify aircraft",
    exact: true,
  });
  await verify.getByLabel(/I reviewed the aircraft maintenance status/).check();
  await verify.getByLabel(/I verified these starting readings/).check();
  await verify
    .getByRole("button", {
      name: "Verified — continue to flight information",
      exact: true,
    })
    .click();
  const preflight = page.getByRole("dialog", {
    name: "Start flight · Flight information and preflight",
    exact: true,
  });
  await expect(preflight.getByLabel("Origin", { exact: true })).toHaveValue(
    "MYNN",
  );
  await expect(
    preflight.getByLabel("Destination", { exact: true }),
  ).toHaveValue("KTPA");
  await preflight
    .getByLabel("Flight date & time")
    .fill(localDateTime(PLANS_NOW - HOUR_MS));
  await preflight.getByLabel("Fuel starting level (US gal)").fill("80");
  await preflight.getByLabel("Fuel quantity added (US gal)").fill("0");
  await preflight.getByLabel("Engine oil starting level (US qt)").fill("8");
  await preflight.getByLabel("Engine oil quantity added (US qt)").fill("0");
  await preflight
    .getByRole("button", { name: "Save preflight & start flight", exact: true })
    .click();
  await expect(preflight).not.toBeVisible();
  await row
    .getByRole("button", { name: "Start / resume flight", exact: true })
    .click();
  const ending = page.getByRole("dialog", { name: "End flight", exact: true });
  await expect(ending.getByLabel("Origin", { exact: true })).toHaveValue(
    "MYNN",
  );
  await expect(ending.getByLabel("Destination", { exact: true })).toHaveValue(
    "KTPA",
  );
  await expect(ending.getByLabel("Ending Hobbs", { exact: false })).toHaveValue(
    "",
  );
  const start = Number(
    await ending.getByLabel("Starting Hobbs (hours)").inputValue(),
  );
  await ending
    .getByLabel("Ending Hobbs", { exact: false })
    .fill((start + 1).toFixed(1));
  await ending
    .getByRole("button", { name: "End flight & save", exact: true })
    .click();
  await expect(ending).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start / resume flight", exact: true }),
  ).toHaveCount(0);
  await openScreen(page, "Flight log");
  await expect(page.getByRole("row").filter({ hasText: "MYNN" })).toContainText(
    "KTPA",
  );
  await openScreen(page, "Flight plans");
  await uploadIcaoPlan(page);
  await expect(dialog).toBeVisible();
  // Select a different aircraft to create a separate proposed plan.
  await saveForAircraft(dialog, 2);
  await page.getByLabel("Aircraft", { exact: true }).selectOption("");
  await expect(page.locator(".flight-plan-group-heading h2")).toHaveCount(2);
  await chooseFromMore(
    page.getByRole("row").filter({ hasText: "MYNN" }),
    "Remove",
  );
  await dialog.getByRole("button", { name: "Remove from queue" }).click();
  await expect(page.locator(".flight-plan-table")).toHaveCount(0);
  await expect(
    page.getByText("Logged and removed plans", { exact: false }),
  ).toHaveCount(2);
});

/** Opens a queued plan's More menu and chooses one of its actions. */
async function chooseFromMore(row: Locator, action: string) {
  await row.getByRole("button", { name: /^More actions for / }).click();
  await row.getByRole("menuitem", { name: action, exact: true }).click();
}

test("keeps the no-match warning on a caution surface and the guidance plain", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/flight-plans");
  await uploadIcaoPlan(page);
  const dialog = page.getByRole("dialog");
  const warning = dialog.getByText("No unique aircraft match.");
  const guidance = dialog.getByText("Review the extracted values.");
  await expect(warning).toBeVisible();
  const caution = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--warn-bg)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });
  expect(await backgroundOf(warning)).toBe(caution);
  expect(await backgroundOf(guidance)).not.toBe(caution);
});

function backgroundOf(element: Locator) {
  return element.evaluate((el) => getComputedStyle(el).backgroundColor);
}

async function uploadIcaoPlan(page: Page) {
  await page
    .getByLabel("Upload Flight Plan PDF")
    .setInputFiles(path.resolve("tests/fixtures/icao-flight-plan.pdf"));
}

/** Saves the imported plan for the aircraft at that option index. */
async function saveForAircraft(dialog: Locator, index: number) {
  await dialog.getByLabel("Aircraft", { exact: true }).selectOption({ index });
  await dialog
    .getByLabel("Aircraft differs from the PDF: confirm reassignment")
    .check();
  await dialog
    .getByRole("button", { name: "Save flight plan", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
}
