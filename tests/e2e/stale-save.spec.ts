/**
 * Responsibility: Pins what happens when two people change the same record:
 *   the stale-save review when the same inspection, AD or work order is
 *   saved from two tabs (an AD's review names the compliance entry that sets
 *   the next due), Keep mine saving only my changes, and the change log that
 *   keeps both saves; and Edit and retry on a failed entry in the Sync
 *   center.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test; src/domain types (model, airworthiness,
 *   workOrders).
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { pinBrowserClock, pinnedFlightTime } from "../fixtures/browserClock";
import type { Snapshot } from "../../src/domain/model";
import type { AD } from "../../src/domain/airworthiness";
import type { WorkOrder } from "../../src/domain/workOrders";
import { logFlightButton, openScreen } from "../fixtures/shell";

const REFERENCE = "TEST-STALE";
const THEIR_DESCRIPTION = "Changed in another tab";
const OVERRIDE_REASON = "Maintenance ferry approved by the director.";
const AD_NUMBER = "2026-01-01";
const WORK_ORDER_NUMBER = "WO-STALE-1";
const PARTS_DELAY = "Awaiting replacement fitting";
const DEFECT = "Left brake pedal soft on rollout";

test("saving an inspection two people changed shows the differences and keeps mine", async ({
  context,
}) => {
  await context.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  const mine = await context.newPage();
  await openDemo(mine);
  await createInspection(mine);
  await openDetails(mine);
  await mine.getByLabel("Repeat every (hours)", { exact: true }).fill("150");

  // The other person saves the same inspection while the form is open.
  const theirs = await context.newPage();
  await openDemo(theirs);
  await openDetails(theirs);
  await theirs
    .getByLabel("Description", { exact: true })
    .fill(THEIR_DESCRIPTION);
  await theirs
    .getByRole("button", { name: "Save inspection", exact: true })
    .click();
  await expect(theirs.getByRole("dialog")).not.toBeVisible();
  await theirs.close();

  await mine
    .getByRole("button", { name: "Save inspection", exact: true })
    .click();
  const review = mine.getByRole("dialog", {
    name: "Someone else changed this inspection",
  });
  await expect(review).toBeVisible();
  await expect(review).toContainText("Alex Morgan saved this inspection");
  const description = review.getByRole("row", { name: /Description/ });
  await expect(description).toContainText("Changed by them");
  await expect(description).toContainText("Workshop check");
  await expect(description).toContainText(THEIR_DESCRIPTION);
  await expect(description).toContainText("stays as they saved it");
  const interval = review.getByRole("row", { name: /Repeat every \(hours\)/ });
  await expect(interval).toContainText("Changed by you");
  await expect(interval).toContainText("150.0");
  await expect(interval).toContainText("100.0");
  await review.getByRole("button", { name: "Keep mine", exact: true }).click();
  await expect(mine.getByRole("dialog")).toHaveCount(0);

  // Only my change was saved: the interval moved the due time, and their
  // description stayed.
  const row = mine.getByRole("row").filter({ hasText: REFERENCE });
  await expect(row).toContainText("2,450.0");
  await expect(row).toContainText(THEIR_DESCRIPTION);
  await openScreen(mine, "Change history");
  await expect(
    mine.getByText("Inspection details updated.", { exact: true }),
  ).toHaveCount(2);
});

test("keeping an AD edit made while someone recorded compliance keeps the new next due", async ({
  context,
}) => {
  const { mine, form } = await startADEdit(context);

  const theirs = await context.newPage();
  await openDemo(theirs);
  await recordCompliance(theirs, "2340");
  await theirs.close();

  await form.getByRole("button", { name: "Save AD", exact: true }).click();
  const review = mine.getByRole("dialog", {
    name: "Someone else changed this AD",
  });
  const due = review.getByRole("row", {
    name: /Required action 1 \(Inspect fittings\) · Next due hours/,
  });
  await expect(due).toContainText("Changed by them");
  await expect(due).toContainText("2300");
  await expect(due).toContainText("2440");
  await expect(
    review.getByRole("row", { name: /Compliance history/ }),
  ).toContainText("1 entry; latest");
  await review.getByRole("button", { name: "Keep mine", exact: true }).click();
  await expect(mine.getByRole("dialog")).toHaveCount(0);
  const stored = await storedAD(mine);
  expect(stored.source.subject).toBe("Inspect wing attachment fittings");
  expect(stored.tasks[0].dueHours).toBe(2440);
  expect(stored.history).toHaveLength(1);
});

// ADR-0027: the review of a refused save names the entry that sets the next
// due. Each case leaves the entry recorded last somewhere other than the entry
// that sets it, so a review that named the last one fails the case.
const DUE_SETTER_CASES = [
  {
    name: "the latest-dated entry, not the one recorded last",
    // The entry of 2026-09-01 is corrected back to 2026-05-20, which is
    // recorded last but is the earliest-dated of the three.
    corrections: [{ of: "2026-09-01", date: "2026-05-20", hours: "2290" }],
    summary: "3 entries; latest 2026-06-01 at 2300 h by Alex Morgan",
  },
  {
    name: "the later original when two entries share the latest date",
    // Both end on 2026-05-20; the correction recorded last belongs to the
    // earlier original, which loses the tie.
    corrections: [
      { of: "2026-09-01", date: "2026-05-20", hours: "2290" },
      { of: "2026-06-01", date: "2026-05-20", hours: "2295" },
    ],
    summary: "4 entries; latest 2026-05-20 at 2290 h by Alex Morgan",
  },
];

for (const { name, corrections, summary } of DUE_SETTER_CASES) {
  test(`the review of a refused AD save names ${name}`, async ({ context }) => {
    const { mine, form } = await startADEdit(context);

    const theirs = await context.newPage();
    await openDemo(theirs);
    await recordCompliance(theirs, "2300", "2026-06-01");
    await recordCompliance(theirs, "2340", "2026-09-01");
    for (const c of corrections) await correctEntry(theirs, c);
    await theirs.close();

    await form.getByRole("button", { name: "Save AD", exact: true }).click();
    const review = mine.getByRole("dialog", {
      name: "Someone else changed this AD",
    });
    await expect(
      review.getByRole("row", { name: /Compliance history/ }),
    ).toContainText(summary);
  });
}

test("keeping a work order edit leaves a task's parts delay saved meanwhile", async ({
  context,
}) => {
  await context.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  const mine = await context.newPage();
  await openDemo(mine);
  await createWorkOrder(mine);
  const form = await openWorkOrder(mine);
  await form.getByLabel("Assigned supervisor").fill("Second supervisor");

  const theirs = await context.newPage();
  await openDemo(theirs);
  const other = await openWorkOrder(theirs);
  await other.locator("details.work-order-task-details > summary").click();
  await other.getByLabel("Task 1 status").selectOption("parts-delay");
  await other.getByLabel("Task 1 parts delay").fill(PARTS_DELAY);
  await other
    .getByRole("button", { name: "Save work order", exact: true })
    .click();
  await expect(other).not.toBeVisible();
  await theirs.close();

  await form
    .getByRole("button", { name: "Save work order", exact: true })
    .click();
  const review = mine.getByRole("dialog", {
    name: "Someone else changed this work order",
  });
  const status = review.getByRole("row", {
    name: /Task 1 \(Inspect cabin fittings\) · Status/,
  });
  await expect(status).toContainText("Changed by them");
  await expect(status).toContainText("parts-delay");
  await expect(
    review.getByRole("row", { name: /Task 1 .* · Parts delay/ }),
  ).toContainText(PARTS_DELAY);
  await review.getByRole("button", { name: "Keep mine", exact: true }).click();
  await expect(review).toHaveCount(0);
  const stored = await storedWorkOrder(mine);
  expect(stored.supervisor).toBe("Second supervisor");
  expect(stored.tasks[0]).toMatchObject({
    status: "parts-delay",
    partsDelay: PARTS_DELAY,
  });
});

test("a failed entry can be edited and retried from the Sync center", async ({
  page,
  context,
}) => {
  await pinBrowserClock(page);
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await openDemo(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await logFlightButton(page).click();
  await page.getByLabel("Ending Hobbs *", { exact: true }).fill("2342.2");
  await page.getByLabel("Flight date & time").fill(pinnedFlightTime(5));
  await page.getByLabel("Discrepancy", { exact: true }).fill(DEFECT);
  await page.getByRole("button", { name: "Save flight", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  // An annual already overdue when the flight began grounds the aircraft at
  // sync, so the flight is refused at the dispatch gate. (A problem reported
  // after the flight began would hold it for review instead.)
  await addOverdueAnnual(page);
  await context.setOffline(false);

  await openScreen(page, "Sync center");
  await expect(
    page.getByRole("heading", { name: "1 pending entry" }),
  ).toBeVisible();
  await expect(
    page.locator(".rec-entry").getByText("Needs attention", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/N206DF is grounded/)).toBeVisible();
  await page.getByRole("button", { name: "Edit and retry" }).click();
  const retry = page.getByRole("dialog", { name: "Edit and retry flight" });
  await expect(retry.getByLabel("Ending Hobbs *", { exact: true })).toHaveValue(
    "2342.2",
  );
  await expect(retry.getByLabel("Discrepancy", { exact: true })).toHaveValue(
    DEFECT,
  );
  await retry.getByLabel("Override reason").fill(OVERRIDE_REASON);
  await retry.getByRole("button", { name: "Save flight", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "0 pending entries" }),
  ).toBeVisible();
  await openScreen(page, "Flight log");
  await expect(
    page.getByRole("cell", { name: "Accepted", exact: true }),
  ).toHaveCount(1);
  // The retried flight filed the pilot's defect as an open report.
  await openScreen(page, "Discrepancies");
  await expect(page.getByText(DEFECT)).toBeVisible();
});

async function openDemo(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}

async function createInspection(page: Page) {
  await openScreen(page, "Inspections");
  await page.getByRole("button", { name: "New inspection" }).click();
  await page.getByLabel("Reference", { exact: true }).fill(REFERENCE);
  await page.getByLabel("Description", { exact: true }).fill("Workshop check");
  await page.getByRole("checkbox", { name: "Hours", exact: true }).check();
  await page.getByLabel("Repeat every (hours)", { exact: true }).fill("100");
  await page.getByLabel("Last complied at (tracked hours)").fill("2300");
  await page
    .getByRole("button", { name: "Save inspection", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
}

async function openDetails(page: Page) {
  await openScreen(page, "Inspections");
  await page
    .getByRole("row")
    .filter({ hasText: REFERENCE })
    .getByRole("button", { name: "Details", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Inspection details" }),
  ).toBeVisible();
}

async function createAD(page: Page) {
  await page.goto("/airworthiness");
  await page.getByRole("button", { name: "Add AD", exact: true }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("AD number", { exact: true }).fill(AD_NUMBER);
  await form
    .getByLabel("Subject", { exact: true })
    .fill("Inspect attachment fittings");
  await form
    .getByLabel("Applicability", { exact: true })
    .selectOption("Applicable");
  await form.getByLabel("Applicability and source changes reviewed").check();
  await form.getByRole("button", { name: "Add required action" }).click();
  await form
    .getByLabel("Required action", { exact: true })
    .fill("Inspect fittings");
  await form.getByLabel("Action recurrence").selectOption("Recurring");
  await form.getByRole("checkbox", { name: "Hours", exact: true }).check();
  await form.getByLabel("Next due hours").fill("2300");
  await form.getByLabel("Repeat every hours").fill("100");
  await form.getByRole("button", { name: "Save AD", exact: true }).click();
  await expect(form).not.toBeVisible();
}

async function openADDetails(page: Page) {
  await page.goto("/airworthiness");
  await page.locator(".ad-register-group > summary").first().click();
  await page
    .getByRole("button", { name: `Details for AD ${AD_NUMBER}` })
    .click();
}

async function openADForm(page: Page) {
  await openADDetails(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Review / edit AD" })
    .first()
    .click();
}

// An AD with a form open on this page, as the first of two people editing it.
async function startADEdit(context: BrowserContext) {
  await context.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  const mine = await context.newPage();
  await openDemo(mine);
  await createAD(mine);
  await openADForm(mine);
  const form = mine.getByRole("dialog", { name: "Review AD" });
  await form
    .getByLabel("Subject", { exact: true })
    .fill("Inspect wing attachment fittings");
  const reason = form.getByLabel("Reason for change");
  if (await reason.count()) await reason.fill("Subject wording corrected.");
  return { mine, form };
}

async function recordCompliance(page: Page, hours: string, date?: string) {
  await openADDetails(page);
  await page
    .getByRole("button", { name: "Record compliance", exact: true })
    .click();
  const form = page.getByRole("dialog");
  if (date) await form.getByLabel("Completion date").fill(date);
  await form.getByLabel("Hours at completion").fill(hours);
  await form.getByLabel("Method of compliance").fill("Inspected; no defects");
  await form.getByRole("button", { name: "Save compliance" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

// Corrects the entry now shown under its date `of`, from the history.
async function correctEntry(
  page: Page,
  c: { of: string; date: string; hours: string },
) {
  await openADDetails(page);
  const details = page.getByRole("dialog");
  await details.getByText(/Compliance history \(\d+\)/).click();
  await details
    .getByRole("button", { name: `Correct entry of ${c.of}` })
    .click();
  const form = page.getByRole("dialog", {
    name: "Correct AD compliance record",
  });
  await form.getByLabel("Completion date").fill(c.date);
  await form.getByLabel("Hours at completion").fill(c.hours);
  await form
    .getByLabel("Reason for correction")
    .fill("Copied from the wrong page.");
  await form.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function createWorkOrder(page: Page) {
  await openScreen(page, "Work orders");
  await page
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Work order number").fill(WORK_ORDER_NUMBER);
  await form.getByLabel("Assigned supervisor").fill("First supervisor");
  await form
    .getByLabel("Additional requested work")
    .fill("Inspect cabin fittings");
  await form
    .getByRole("button", { name: "Add requested work", exact: true })
    .click();
  await form
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  await expect(form).not.toBeVisible();
}

async function openWorkOrder(page: Page) {
  await openScreen(page, "Work orders");
  await page
    .getByRole("row")
    .filter({ hasText: WORK_ORDER_NUMBER })
    .getByRole("button", { name: "Details", exact: true })
    .click();
  return page.getByRole("dialog");
}

// The demo keeps every record in one IndexedDB snapshot; reading it shows
// what a save stored, including fields the screen does not print.
async function storedAD(page: Page): Promise<AD> {
  const all = await demoSnapshotOf(page);
  return all.airworthiness!.find((r) => r.source.number === AD_NUMBER)!;
}

async function storedWorkOrder(page: Page): Promise<WorkOrder> {
  const all = await demoSnapshotOf(page);
  return all.workOrders!.find((w) => w.number === WORK_ORDER_NUMBER)!;
}

// Stored straight into every copy of the demo's records, as a save from
// another device would reach them.
async function addOverdueAnnual(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mr-v1");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction("snapshots", "readwrite");
    const cursor = tx.objectStore("snapshots").openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return;
      const s = entry.value as Snapshot;
      entry.update({
        ...s,
        inspections: [
          ...s.inspections,
          {
            uuid: "overdue-annual",
            aircraftUuid: "demo-206",
            reference: "Annual",
            description: "",
            dueDate: "2025-12-01",
          },
        ],
      });
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
}

function demoSnapshotOf(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mr-v1");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    return new Promise<Snapshot>((resolve, reject) => {
      const request = db
        .transaction("snapshots")
        .objectStore("snapshots")
        .get("demo:all");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  });
}
