/**
 * Responsibility: Pins the AD register: the Word report import and its
 *   Other import options menu, the Add AD dialog's footer, the sort cycle
 *   and paging of a group, recurring compliance and its PDF, one-time
 *   limits and corrections (also out of order, with the entry that sets the
 *   next due tagged), the FAA key settings and search prefill, the
 *   applicability statuses, and the phone layout of an AD's task rows.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, node:fs, node:path, fflate,
 *   tests/fixtures/ad-report-tables.json.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { openScreen } from "../fixtures/shell";

// A report Word itself saved, to check the importer against Word's own XML.
// Word files are kept out of git (.gitignore), so that test runs only where a
// local copy exists. Never commit a customer's report.
const LOCAL_REPORT = path.resolve("tests/fixtures/sample-status-report.docx");
// The tables of a sample report in the same layout, built into a .docx below.
const REPORT_TABLES = path.resolve("tests/fixtures/ad-report-tables.json");
const DOCUMENT_XML = "word/document.xml";
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DOCX_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const PHONE = { width: 390, height: 844 };
// The smallest tap target the owner's standard allows on phones.
const MIN_TARGET = 44;
// About 25 characters of body type: narrower than this, a task's words break
// a few letters to the line and the row runs thousands of pixels tall.
const MIN_TASK_TEXT_WIDTH = 200;

/** A report to upload: its file name and its bytes. */
interface Report {
  name: string;
  buffer: Buffer;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/airworthiness");
  await expect(
    page.getByRole("heading", {
      name: "Airworthiness directives",
      exact: true,
    }),
  ).toBeVisible();
});
test("previews a Word report built from the sample tables without inventing component assignments", async ({
  page,
}) => {
  const tables: string[][][] = JSON.parse(readFileSync(REPORT_TABLES, "utf8"));
  await importReport(page, {
    name: "sample-status-report.docx",
    buffer: buildReport(tables),
  });
});
test("previews the original Word report without inventing component assignments", async ({
  page,
}) => {
  test.skip(!existsSync(LOCAL_REPORT), "Local sample AD report not present.");
  await importReport(page, {
    name: path.basename(LOCAL_REPORT),
    buffer: readFileSync(LOCAL_REPORT),
  });
});

test("records recurring compliance, persists it, exports a PDF, and flags due work", async ({
  page,
}) => {
  let dialog = await fillRecurringHoursAD(
    page,
    "2026-01-01",
    "Inspect attachment fittings",
  );
  await saveAD(dialog);
  await openFirstRegisterGroup(page);
  await expect(page.getByText("Overdue", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Details for AD 2026-01-01" }).click();
  await recordCompliance(page);
  await page.reload();
  await openFirstRegisterGroup(page);
  await page.getByRole("button", { name: "Details for AD 2026-01-01" }).click();
  // Next due: compliance at 2340 hours plus the 100-hour repeat.
  await expect(page.getByText(/2440 hours/)).toBeVisible();
  await page.getByText("Compliance history (1)", { exact: false }).click();
  await expect(page.getByText(/Inspected fittings; no defects/)).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save compliance PDF" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^AD-Compliance-N206DF.*\.pdf$/);
  await download.saveAs(test.info().outputPath(download.suggestedFilename()));
  await editAD(page, "2026-01-01");
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "Hours", exact: true }).check();
  await dialog.getByLabel("Next due hours").fill("2000");
  // Changing an applicable AD with compliance recorded needs a reason.
  await dialog
    .getByLabel("Reason for change")
    .fill("Due hours corrected from paragraph (g).");
  await saveAD(dialog);
  await page.goto("/");
  await expect(page.getByRole("link", { name: /AD 2026-01-01/ })).toBeVisible();
});
test("sorts a register group by column, then back to the records' order", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const dialog = await fillRecurringHoursAD(
    page,
    "2010-01-01",
    "Inspect attachment fittings",
  );
  await saveAD(dialog);
  await openFirstRegisterGroup(page);
  const table = page.getByRole("table").first();
  const directive = table.getByRole("columnheader", {
    name: "Directive",
    exact: true,
  });
  const numbers = table.getByRole("button", { name: /^View AD / });
  const listed = async () =>
    (await numbers.allTextContents()).map((text) => text.trim());
  const recordsOrder = await listed();
  expect(recordsOrder.length).toBeGreaterThan(1);
  const ascending = [...recordsOrder].sort();
  // The AD added above is stored after the demo's 2019 AD but sorts before
  // it, so ascending by number is a different order and the first click can
  // fail.
  expect(recordsOrder).not.toEqual(ascending);
  await expect(directive).toHaveAttribute("aria-sort", "none");

  await directive.getByRole("button").click();
  await expect(directive).toHaveAttribute("aria-sort", "ascending");
  expect(await listed()).toEqual(ascending);
  await directive.getByRole("button").click();
  await expect(directive).toHaveAttribute("aria-sort", "descending");
  expect(await listed()).toEqual([...ascending].reverse());
  await directive.getByRole("button").click();
  await expect(directive).toHaveAttribute("aria-sort", "none");
  expect(await listed()).toEqual(recordsOrder);
});

test("flags a one-time limit left after compliance, clears it with a reason, and corrects compliance", async ({
  page,
}) => {
  let dialog = await fillRecurringHoursAD(
    page,
    "2026-04-04",
    "Inspect wing attach fittings",
  );
  // A new AD is not a correction.
  await expect(dialog.getByLabel("Reason for change")).toHaveCount(0);
  await saveAD(dialog);
  await openFirstRegisterGroup(page);
  await page.getByRole("button", { name: "Details for AD 2026-04-04" }).click();
  await recordCompliance(page);
  // A one-time date on the repeating action after compliance, as compliance
  // recorded before the #42 fix left behind.
  await editAD(page, "2026-04-04");
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "Calendar", exact: true }).check();
  await dialog.getByLabel("Next due date").fill("2025-06-01");
  await expect(dialog.getByLabel("Reason for change")).toHaveAttribute(
    "required",
    "",
  );
  await dialog
    .getByLabel("Reason for change")
    .fill("Initial calendar limit from paragraph (f).");
  await saveAD(dialog);
  const row = page.getByRole("row").filter({ hasText: "2026-04-04" });
  await expect(row).toContainText("Overdue");
  await expect(row).toContainText(
    "This one-time limit (due date 2025-06-01) was not cleared when compliance was recorded on",
  );
  await expect(
    page.getByText(/1 AD has a one-time limit that was not cleared/),
  ).toBeVisible();
  await row.getByRole("button", { name: /^Clear initial limit/ }).click();
  dialog = page.getByRole("dialog", { name: "Clear initial limit" });
  await expect(dialog.getByLabel("Reason for change")).toHaveValue(
    /due date 2025-06-01.*satisfied by the compliance recorded on/,
  );
  await dialog
    .getByRole("button", { name: "Clear initial limit", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(row).toContainText("Scheduled");
  await expect(row).not.toContainText("This one-time limit");
  // The demo user has maintenance on the aircraft, so it can correct the entry.
  await page.getByRole("button", { name: "Details for AD 2026-04-04" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByText("Compliance history (1)", { exact: false }).click();
  await dialog.getByRole("button", { name: /^Correct entry of / }).click();
  dialog = page.getByRole("dialog", { name: "Correct AD compliance record" });
  await expect(dialog.getByLabel("Hours at completion")).toHaveValue("2340");
  await dialog.getByLabel("Hours at completion").fill("2330");
  await dialog
    .getByLabel("Reason for correction")
    .fill("Hours copied from the wrong logbook page.");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: "Details for AD 2026-04-04" }).click();
  dialog = page.getByRole("dialog");
  // The corrected 2330 hours plus the 100-hour repeat.
  await expect(dialog.getByText(/2430 hours/)).toBeVisible();
  await dialog.getByText("Compliance history (1)", { exact: false }).click();
  await expect(
    dialog.getByText(/Originally recorded: .* 2340 hours/),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await openScreen(page, "Change history");
  await expect(
    page.getByText("Hours copied from the wrong logbook page.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/One-time initial limit \(due date 2025-06-01\)/),
  ).toBeVisible();
});
test("corrects a later entry to an earlier date and fewer hours, and tags the entry that then sets the next due", async ({
  page,
}) => {
  await saveAD(
    await fillRecurringHoursAD(page, "2026-05-05", "Inspect wing fittings"),
  );
  await openFirstRegisterGroup(page);
  await openADDetails(page, "2026-05-05");
  await recordComplianceOn(page, "2026-06-01", "2300");
  let dialog = await openADDetails(page, "2026-05-05");
  await recordComplianceOn(page, "2026-09-01", "2340");
  dialog = await openADDetails(page, "2026-05-05");
  await dialog.getByText("Compliance history (2)", { exact: false }).click();
  await expect(dialog.getByText(/2440 hours/)).toBeVisible();
  await expect(dialog.getByText("Sets next due")).toHaveCount(1);
  await expect(dialog.locator("p", { hasText: "2026-09-01 ·" })).toContainText(
    "Sets next due",
  );
  // The later entry was copied from the wrong page: it was done earlier, at
  // fewer hours than the first. Both used to be refused.
  await dialog
    .getByRole("button", { name: "Correct entry of 2026-09-01" })
    .click();
  dialog = page.getByRole("dialog", { name: "Correct AD compliance record" });
  await dialog.getByLabel("Completion date").fill("2026-05-20");
  await dialog.getByLabel("Hours at completion").fill("2290");
  await dialog
    .getByLabel("Reason for correction")
    .fill("Entry copied from the wrong logbook page.");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(dialog).not.toBeVisible();
  dialog = await openADDetails(page, "2026-05-05");
  await dialog.getByText("Compliance history (2)", { exact: false }).click();
  // The entry of 1 June now has the latest date, so it sets the due: its
  // 2300 hours plus the 100-hour repeat.
  await expect(dialog.getByText(/2400 hours/)).toBeVisible();
  await expect(dialog.getByText("Sets next due")).toHaveCount(1);
  await expect(dialog.locator("p", { hasText: "2026-06-01 ·" })).toContainText(
    "Sets next due",
  );
  await expect(
    dialog.locator("p", { hasText: "2026-05-20 ·" }),
  ).not.toContainText("Sets next due");
  await expect(
    dialog.getByText(/Originally recorded: 2026-09-01 .* 2340 hours/),
  ).toBeVisible();
});
test("shows the FAA key status here and edits the key only in Settings, never in the demo", async ({
  page,
}) => {
  await page.getByText("FAA API key status", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Update FAA API key" }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: "Update the FAA key in Settings → System" })
    .click();
  await expect(page).toHaveURL(/\/settings#system$/);
  const system = page.locator("#system");
  await expect(
    system.getByRole("heading", { name: "FAA API key and renewal" }),
  ).toBeVisible();
  await expect(
    system.getByRole("button", { name: "Update FAA API key" }),
  ).toBeDisabled();
  await expect(
    system.getByRole("link", { name: "Request / renew key at FAA" }),
  ).toHaveAttribute("href", "https://drs.faa.gov/drs-api");
  await expect(
    system.getByText(
      "Not available in the demo: keys and accounts are saved only on a live deployment.",
    ),
  ).toHaveCount(5);
});
test("prefills FAA search from aircraft profiles, supports overrides and resets without changing profiles", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Search FAA ADs & Import" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("N206DF model", { exact: true })).toHaveValue(
    "206 Stationair",
  );
  await expect(
    dialog.getByLabel("N206DF manufacturer", { exact: true }),
  ).toHaveValue("Cessna");
  await expect(
    dialog.getByLabel("Filter by manufacturer for N206DF"),
  ).not.toBeChecked();
  await expect(
    dialog.getByLabel("Final-rule ADs", { exact: true }),
  ).toBeChecked();
  await expect(
    dialog.getByLabel("Emergency ADs", { exact: true }),
  ).toBeChecked();
  await dialog.getByLabel("N206DF model", { exact: true }).fill("U206");
  await dialog.getByRole("button", { name: "Reset from profiles" }).click();
  await expect(dialog.getByLabel("N206DF model", { exact: true })).toHaveValue(
    "206 Stationair",
  );
  await expect(
    dialog.getByRole("button", { name: "Search FAA", exact: true }),
  ).toBeDisabled();
});

test("marking an AD not applicable completes review and persists the status", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Add AD", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("AD number", { exact: true }).fill("2026-02-02");
  await dialog
    .getByLabel("Subject", { exact: true })
    .fill("Applicability review test");
  await saveAD(dialog);
  await openFirstRegisterGroup(page);
  await editAD(page, "2026-02-02");
  dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Applicability", { exact: true })
    .selectOption("Not applicable");
  await dialog
    .getByLabel("Applicability reason / paragraph")
    .fill("Aircraft serial number outside paragraph (c) range.");
  await expect(
    dialog.getByLabel("Applicability and source changes reviewed"),
  ).toBeChecked();
  await saveAD(dialog);
  await page.reload();
  await openFirstRegisterGroup(page);
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "2026-02-02" })
      .getByText("Not applicable", { exact: true }),
  ).toBeVisible();
  await editAD(page, "2026-02-02");
  dialog = page.getByRole("dialog");
  await expect(
    dialog.getByLabel("Applicability and source changes reviewed"),
  ).toBeChecked();
  await dialog
    .getByLabel("Applicability", { exact: true })
    .selectOption("Needs review");
  await expect(
    dialog.getByLabel("Applicability and source changes reviewed"),
  ).not.toBeChecked();
});

test("records previous compliance with aircraft total time and date", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Add AD", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("AD number", { exact: true }).fill("2026-03-03");
  await dialog
    .getByLabel("Subject", { exact: true })
    .fill("Previously completed inspection");
  await dialog
    .getByLabel("Applicability", { exact: true })
    .selectOption("Previously Complied With (PCW)");
  await dialog.getByLabel("Recurring", { exact: true }).selectOption("No");
  await dialog.getByLabel("Previous compliance date").fill("2025-01-01");
  await dialog
    .getByLabel("Aircraft total time at compliance (hours)")
    .fill("1234.5");
  await saveAD(dialog);
  await page.reload();
  await openFirstRegisterGroup(page);
  await expect(
    page.getByText("Previously Complied With (PCW)", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Details for AD 2026-03-03" }).click();
  await expect(
    page.getByText(/2025-01-01 · Aircraft total time: 1234.5 hours/),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Review / edit AD" }).click();
  await expect(dialog.getByLabel("Previous compliance date")).toHaveValue(
    "2025-01-01",
  );
  await expect(
    dialog.getByLabel("Aircraft total time at compliance (hours)"),
  ).toHaveValue("1234.5");
});

test("saves a superseded AD and its replacement reference", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Add AD", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("AD number", { exact: true }).fill("2025-04-04");
  await dialog
    .getByLabel("Subject", { exact: true })
    .fill("Replaced inspection");
  await dialog
    .getByLabel("Applicability", { exact: true })
    .selectOption("Superseded");
  await expect(
    dialog.getByLabel("Superseded by (source reference)"),
  ).toHaveAttribute("required", "");
  await dialog
    .getByLabel("Superseded by (source reference)")
    .fill("2026-03-01");
  await expect(
    dialog.getByLabel("Applicability and source changes reviewed"),
  ).toBeChecked();
  await saveAD(dialog);
  await page.reload();
  await openFirstRegisterGroup(page);
  await expect(page.getByText("Superseded", { exact: true })).toBeVisible();
  await expect(page.getByText(/Superseded by: 2026-03-01/)).toBeVisible();
});

test("AD numbers and FAA links are 44 px tap targets on a phone", async ({
  page,
}) => {
  // The demo's ADs carry no FAA URL, so one is added to show the link.
  const dialog = await fillRecurringHoursAD(
    page,
    "2026-02-01",
    "Inspect hinge",
  );
  await dialog
    .getByLabel("FAA document URL", { exact: true })
    .fill("https://drs.faa.gov/browse/AD/doctypeDetails");
  await saveAD(dialog);
  await page.setViewportSize(PHONE);
  await openFirstRegisterGroup(page);
  const view = page.getByRole("button", { name: /^View AD / }).first();
  const faa = page.getByRole("link", { name: /^FAA/ }).first();
  for (const target of [view, faa]) {
    await expect(target).toBeVisible();
    const box = await target.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(MIN_TARGET);
  }
});

test("an AD's task text keeps its width beside its buttons on a phone", async ({
  page,
}) => {
  const dialog = await fillRecurringHoursAD(
    page,
    "2026-01-01",
    "Inspect hinge",
  );
  await saveAD(dialog);
  await page.setViewportSize(PHONE);
  await openFirstRegisterGroup(page);
  await page.getByRole("button", { name: "Details for AD 2026-01-01" }).click();
  const details = page.getByRole("dialog");
  const text = details
    .getByText("Inspect fittings per paragraph (g)", { exact: true })
    .locator("xpath=..");
  await expect(text).toBeAttached();
  const box = await text.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(MIN_TASK_TEXT_WIDTH);
  const buttons = details.getByRole("button", {
    name: /^(Record compliance|Add to work order)$/,
  });
  for (const button of await buttons.all()) {
    const target = await button.boundingBox();
    expect(target?.height).toBeGreaterThanOrEqual(MIN_TARGET);
    expect((target?.x ?? 0) + (target?.width ?? 0)).toBeLessThanOrEqual(
      PHONE.width,
    );
  }
  const pageWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(pageWidth).toBeLessThanOrEqual(PHONE.width);
});

test("Save AD is the Add AD dialog's only primary button and sits in its footer", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Add AD", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog
      .locator(".form-footer")
      .getByRole("button", { name: "Save AD", exact: true }),
  ).toBeVisible();
  await expect(dialog.locator("button.primary")).toHaveCount(1);
  await expect(dialog.locator("button.primary")).toHaveText("Save AD");
});

test("Other import options closes on Escape and returns focus to its button", async ({
  page,
}) => {
  const more = page.locator("summary", { hasText: "Other import options" });
  const wordImport = page.getByText("Import Word report");
  await more.click();
  await expect(wordImport).toBeVisible();
  // Focus moves into the panel first, so the return to the button is seen.
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Import AD Word report")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(wordImport).toBeHidden();
  await expect(more).toBeFocused();
});

test("Other import options stays open for a click inside it", async ({
  page,
}) => {
  const more = page.locator("summary", { hasText: "Other import options" });
  const wordImport = page.getByText("Import Word report");
  await more.click();
  await expect(wordImport).toBeVisible();
  // The panel's top padding: inside the menu, on no control.
  await page.locator(".ops-more-menu").click({ position: { x: 115, y: 3 } });
  await expect(wordImport).toBeVisible();
});

test("Other import options closes on an outside click that still reaches its target", async ({
  page,
}) => {
  const more = page.locator("summary", { hasText: "Other import options" });
  const wordImport = page.getByText("Import Word report");
  await more.click();
  await expect(wordImport).toBeVisible();
  await page
    .getByRole("heading", { name: "Airworthiness directives", exact: true })
    .click();
  await expect(wordImport).toBeHidden();
  await more.click();
  await expect(wordImport).toBeVisible();
  await page.getByRole("button", { name: "Add AD", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(wordImport).toBeHidden();
});

test("Other import options closes when the main menu opens", async ({
  page,
}) => {
  const more = page.locator("summary", { hasText: "Other import options" });
  const wordImport = page.getByText("Import Word report");
  await more.click();
  await expect(wordImport).toBeVisible();
  const maintain = page.getByRole("button", { name: "Maintain" });
  await maintain.click();
  await expect(maintain).toHaveAttribute("aria-expanded", "true");
  await expect(wordImport).toBeHidden();
});

/** Opens a new AD with one recurring action due at 2300 hours, every 100. */
async function fillRecurringHoursAD(
  page: Page,
  number: string,
  subject: string,
): Promise<Locator> {
  await page.getByRole("button", { name: "Add AD", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("AD number", { exact: true }).fill(number);
  await dialog.getByLabel("Subject", { exact: true }).fill(subject);
  await dialog
    .getByLabel("Applicability", { exact: true })
    .selectOption("Applicable");
  await dialog.getByLabel("Applicability and source changes reviewed").check();
  await dialog.getByRole("button", { name: "Add required action" }).click();
  await dialog
    .getByLabel("Required action", { exact: true })
    .fill("Inspect fittings per paragraph (g)");
  await dialog.getByLabel("Action recurrence").selectOption("Recurring");
  await dialog.getByRole("checkbox", { name: "Hours", exact: true }).check();
  await dialog.getByLabel("Next due hours").fill("2300");
  await dialog.getByLabel("Repeat every hours").fill("100");
  return dialog;
}

/** Records compliance at 2340 hours on the AD whose details are open. */
async function recordCompliance(page: Page) {
  await page
    .getByRole("button", { name: "Record compliance", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Hours at completion").fill("2340");
  await dialog
    .getByLabel("Method of compliance")
    .fill("Inspected fittings; no defects");
  await dialog.getByRole("button", { name: "Save compliance" }).click();
  await expect(dialog).not.toBeVisible();
}

async function openADDetails(page: Page, number: string) {
  await page.getByRole("button", { name: `Details for AD ${number}` }).click();
  return page.getByRole("dialog");
}

/** Records compliance on a date at the given hours, in the open details. */
async function recordComplianceOn(page: Page, date: string, hours: string) {
  await page
    .getByRole("button", { name: "Record compliance", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Completion date").fill(date);
  await dialog.getByLabel("Hours at completion").fill(hours);
  await dialog
    .getByLabel("Method of compliance")
    .fill("Inspected fittings; no defects");
  await dialog.getByRole("button", { name: "Save compliance" }).click();
  await expect(dialog).not.toBeVisible();
}

async function saveAD(dialog: Locator) {
  await dialog.getByRole("button", { name: "Save AD", exact: true }).click();
  await expect(dialog).not.toBeVisible();
}

async function openFirstRegisterGroup(page: Page) {
  await page.locator(".ad-register-group > summary").first().click();
}

// The demo already holds a reviewed AD on N206DF, so the edit button is
// found on this AD's own row.
async function editAD(page: Page, number: string) {
  await page
    .getByRole("row")
    .filter({ hasText: number })
    .getByRole("button", { name: "Review / edit AD" })
    .click();
}

/**
 * Imports a report of the sample's 51 ADs (29 on the airframe) into N206DF,
 * which already holds one of the demo's ADs, skipping the engine and
 * propeller sections, and checks the register keeps the 29 for review, ten
 * to a page.
 */
async function importReport(page: Page, report: Report) {
  const registration = registrationIn(report.buffer);
  expect(registration).not.toBe("");
  await page
    .getByLabel("Import AD Word report")
    .setInputFiles({ ...report, mimeType: DOCX_TYPE });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("51 AD entries");
  await expect(dialog).toContainText(`Report aircraft: ${registration}.`);
  await expect(dialog).toContainText("circular supersession");
  await expect(
    dialog.getByRole("button", { name: "Confirm import" }),
  ).toBeDisabled();
  for (const checkbox of await dialog
    .getByLabel("Skip this section for now")
    .all())
    await checkbox.check();
  await dialog.getByRole("button", { name: "Confirm import" }).click();
  await expect(dialog).not.toBeVisible();
  const register = page.getByRole("button", {
    name: /^View AD /,
    includeHidden: true,
  });
  // A group shows ten ADs a page; its counts cover all thirty.
  await expect(register).toHaveCount(10);
  await page.reload();
  await expect(register).toHaveCount(10);
  const group = page.locator(".ad-register-group").first();
  await expect(group.locator("summary")).toContainText("30 ADs");
  await expect(group.locator("summary")).toContainText("Needs review: 29");
  await expect(group.locator(".dt-pager-range")).toHaveText(
    "Showing 1–10 of 30",
  );
  await expect(group.getByRole("table")).not.toBeVisible();
  await group.locator("summary").click();
  await expect(group.getByRole("table")).toBeVisible();
  await group.locator("summary").click();
  await expect(group.getByRole("table")).not.toBeVisible();
}

// The tail after "N-No.:" in the report's text, with each cell on its own
// line and its runs joined by spaces, as the importer reads a cell.
function registrationIn(docx: Buffer): string {
  const xml = strFromU8(unzipSync(docx)[DOCUMENT_XML]);
  const text = xml
    .replace(/<\/w:t>/g, " ")
    .replace(/<\/w:tc>/g, "\n")
    .replace(/<[^>]+>/g, "");
  return text.match(/N-No\.:\s*([^\n]*)/)?.[1]?.trim() ?? "";
}

// The smallest .docx the importer reads: a Word table per report table, each
// cell's text in one run. The sample's text holds no XML special characters.
function buildReport(tables: string[][][]): Buffer {
  const cell = (text: string) =>
    `<w:tc><w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:tc>`;
  const row = (cells: string[]) => `<w:tr>${cells.map(cell).join("")}</w:tr>`;
  const table = (rows: string[][]) =>
    `<w:tbl>${rows.map(row).join("")}</w:tbl>`;
  const body = tables.map(table).join("<w:p/>");
  const xml = `<w:document xmlns:w="${WORD}"><w:body>${body}</w:body></w:document>`;
  return Buffer.from(zipSync({ [DOCUMENT_XML]: strToU8(xml) }));
}
