/**
 * Responsibility: Pins job cards: a linked card's notes, evidence, parts and
 *   signoffs; a new card starting Ready with its completion date filled in,
 *   and a date entered by hand kept by the signoff; a filled-in date kept
 *   with "Keep this date", and a date after the device's refused; a signoff
 *   button that saves unsaved changes first; a completed card corrected, with
 *   its notice before saving and its signoffs cleared, and the notice before
 *   an upload that does the same; signoff buttons that stay
 *   clickable and say why a click cannot sign (a draft, the same person, no
 *   approved maintenance certificate on file) until the card changes; the
 *   stock picker's usable quantities and expired lots; and no unreachable
 *   scrolling region on an empty list.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, node:path, src/domain/model (localDate),
 *   tests/fixtures/demoCertificates, tests/fixtures/shell.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import path from "node:path";
import { localDate } from "../../src/domain/model";
import { approveOwnCertificatesInStore } from "../fixtures/demoCertificates";
import { openAccount } from "../fixtures/shell";

const DAY_MS = 86400000;
const DATE_FILLED_HINT =
  "Set to the signing day. Enter it if the work finished another day.";
const DATE_KEEP_HINT =
  "Moves to the signing day unless you choose Keep this date or enter the finish day.";
const DATE_ENTERED_HINT =
  "Entered by hand; signing won’t change it. Clear it to auto-fill.";
const SIGNING_DATE =
  "Enter a completion date (today or earlier) before signing or completing this job card.";
const DRAFT_REFUSAL = "Make the task ready before signing.";
const COMPLETED_REFUSAL =
  "Set this completed job card back to Ready before signing it.";
const REOPEN_NOTICE =
  "Saving these changes sets this job card back to Ready and clears its signoffs.";
const UPLOAD_NOTICE =
  "Adding evidence sets this job card back to Ready and clears its signoffs.";
const UPLOAD_CLEARS_NOTICE = "Adding evidence clears this job card's signoffs.";
const CLOSED_CARD_STATUSES = [
  "Draft",
  "Ready",
  "In progress",
  "Completed",
  "Canceled",
];
const SAME_PERSON =
  "Inspection signoff must be by a different person than the technician.";
const INSPECTOR_HINT =
  "Add your certificate type and number under My certifications to sign as inspector.";
const PENDING_HINT =
  "Your mechanic certificate is waiting for a Flight Program administrator or system administrator to approve it; you can sign as inspector once it is approved.";

test("creates a linked job card with notes, execution, parts, evidence and signoffs", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/inventory");
  await page.getByRole("button", { name: "New location", exact: true }).click();
  await page
    .getByLabel("Location name", { exact: true })
    .fill("Job card shelf");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page
    .getByRole("button", { name: "New stock item", exact: true })
    .click();
  await page.getByLabel("Part number", { exact: true }).fill("FILTER-1");
  await page.getByLabel("Description", { exact: true }).fill("Oil filter");
  await page.getByLabel("Qty", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.goto("/work-orders");
  await page
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  const order = page.getByRole("dialog");
  await order.getByLabel("Work order number").fill("WO-CARD-EXECUTION");
  await order
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  await expect(order).not.toBeVisible();
  await page
    .getByRole("row")
    .filter({ hasText: "WO-CARD-EXECUTION" })
    .getByRole("button", { name: "Details", exact: true })
    .click();
  await order
    .getByRole("button", { name: "Job cards (0)", exact: true })
    .click();
  const linked = page.getByRole("dialog", {
    name: "Work-order job cards",
    exact: true,
  });
  await linked
    .getByRole("button", { name: "Create linked job card", exact: true })
    .click();
  const draft = page.getByRole("dialog", { name: "New job card", exact: true });
  await draft.getByLabel("Card number (automatic if blank)").fill("TC-BROWSER");
  await draft.getByLabel("Title", { exact: true }).fill("Pressure check");
  await draft.getByLabel("ATA chapter", { exact: true }).selectOption("29");
  // Maintenance-data reference fields are always shown, whatever the log book choice.
  await draft.getByLabel("Include in log book entry").uncheck();
  await draft
    .getByLabel("Maintenance-data reference")
    .fill("Test AMM reference");
  await draft
    .getByLabel("Notes / remarks", { exact: true })
    .fill("Measure system pressure, expected 10–20 psi.");
  // A new job card starts as Ready; its status unlocks after the first save.
  const newStatus = draft.getByLabel("Task status", { exact: true });
  await expect(newStatus).toHaveValue("ready");
  await expect(newStatus).toBeDisabled();
  await expect(draft.getByText(DATE_FILLED_HINT)).toBeVisible();
  await saveButton(draft).click();
  const editor = page.getByRole("dialog", {
    name: "Job card TC-BROWSER",
    exact: true,
  });
  await expect(editor).toBeVisible();
  const category = editor.getByLabel("Evidence category");
  await expect(category.locator("option")).toHaveText([
    "Photo",
    "Supporting document",
    "Parts traceability",
  ]);
  await category.selectOption("parts-traceability");
  await editor
    .getByLabel("Evidence file", { exact: true })
    .setInputFiles(path.resolve("tests/fixtures/icao-flight-plan.pdf"));
  await editor
    .getByRole("button", { name: "Upload evidence", exact: true })
    .click();
  await expect(
    editor.getByRole("link", { name: "icao-flight-plan.pdf" }),
  ).toBeVisible();
  await expect(
    editor.getByRole("listitem").filter({ hasText: "icao-flight-plan.pdf" }),
  ).toContainText("· Parts traceability");
  await editor
    .getByLabel("Task status", { exact: true })
    .selectOption("in-progress");
  await editor
    .getByLabel("Notes / remarks", { exact: true })
    .fill("Pressure stable at 15 psi.");
  await editor
    .getByLabel("Actual work performed")
    .fill("Measured system pressure and replaced seal");
  await editor.getByLabel("Actual labor (hours)").fill("1.5");
  // The first save filled the blank completion date with today's date.
  const completionDate = editor.getByLabel("Completion date", { exact: true });
  await expect(completionDate).toHaveValue(localDate());
  await expect(editor.getByText(DATE_KEEP_HINT)).toBeVisible();
  // The work was finished yesterday: a date entered by hand is the person's.
  const yesterday = localDate(Date.now() - DAY_MS);
  await completionDate.fill(yesterday);
  await expect(editor.getByText(DATE_ENTERED_HINT)).toBeVisible();
  await editor
    .getByText("Parts used and component changes", { exact: true })
    .click();
  await editor
    .getByRole("button", { name: "Add part used", exact: true })
    .click();
  await expect(editor.getByLabel("Part 1 source", { exact: true })).toHaveValue(
    "non-stock",
  );
  await editor.getByLabel("Part 1 Part number", { exact: true }).fill("SEAL-1");
  await editor
    .getByRole("button", { name: "Add part used", exact: true })
    .click();
  await editor
    .getByLabel("Part 2 source", { exact: true })
    .selectOption("stock");
  await editor
    .getByLabel("Part 2 inventory location", { exact: true })
    .selectOption({ label: "Job card shelf" });
  await editor
    .getByLabel("Part 2 stock item", { exact: true })
    .selectOption({ label: "FILTER-1 · Oil filter · Available: 5" });
  await expect(
    editor.getByLabel("Part 2 Part number", { exact: true }),
  ).toHaveValue("FILTER-1");
  await expect(
    editor.getByLabel("Part 2 Description", { exact: true }),
  ).toHaveValue("Oil filter");

  await editor
    .getByLabel("Part 1 Serial / lot", { exact: true })
    .fill("LOT-42");
  // One click: the signoff saves the unsaved changes first, then signs.
  await editor
    .getByRole("button", { name: "Technician signoff", exact: true })
    .click();
  await expect(
    editor.getByText(/Technician: Signed off by Alex Morgan/),
  ).toBeVisible();
  await expect(
    editor.getByLabel("Part 1 Serial / lot", { exact: true }),
  ).toHaveValue("LOT-42");
  // Signing moves only a date the app filled in.
  await expect(completionDate).toHaveValue(yesterday);
  // The technician cannot also give the independent inspection signoff: the
  // button stays clickable and says why.
  const inspection = editor.getByRole("button", {
    name: "Inspection signoff",
    exact: true,
  });
  await expect(inspection).toBeEnabled();
  await inspection.click();
  await expect(editor.getByRole("alert")).toHaveText(SAME_PERSON);
  await expect(editor.getByText("Inspection: Pending")).toBeVisible();
  await editor
    .getByLabel("Task status", { exact: true })
    .selectOption("completed");
  await saveButton(editor).click();
  // A completed card is not locked: once saved, its status offers the way back
  // to work, and its form still saves.
  await expect(
    editor.getByLabel("Task status", { exact: true }).locator("option"),
  ).toHaveText(CLOSED_CARD_STATUSES);
  await expect(saveButton(editor)).toBeEnabled();
  await editor
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await expect(
    linked.getByLabel("Task status for TC-BROWSER", { exact: true }),
  ).toHaveValue("completed");
  await linked
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await page.goto("/task-cards");
  await page.reload();
  const taskRow = page.getByRole("row").filter({ hasText: "TC-BROWSER" });
  await expect(
    taskRow.getByLabel("Task status for TC-BROWSER", { exact: true }),
  ).toHaveValue("completed");
  await taskRow
    .getByRole("button", { name: "Details for TC-BROWSER", exact: true })
    .click();
  await editor
    .getByText("Parts used and component changes", { exact: true })
    .click();
  await expect(
    editor.getByLabel("Part 2 stock item", { exact: true }),
  ).toContainText("FILTER-1");
  await expect(
    editor.getByLabel("Notes / remarks", { exact: true }),
  ).toHaveValue("Pressure stable at 15 psi.");
});

test("a completed job card can be corrected: it says so before saving, then goes back to Ready with its signoffs cleared", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/task-cards");
  await page.getByRole("button", { name: "New job card", exact: true }).click();
  const draft = page.getByRole("dialog", { name: "New job card", exact: true });
  await draft.getByLabel("Card number (automatic if blank)").fill("TC-REOPEN");
  await draft.getByLabel("Title", { exact: true }).fill("Fuel filter");
  await saveButton(draft).click();
  const editor = page.getByRole("dialog", {
    name: "Job card TC-REOPEN",
    exact: true,
  });
  const status = editor.getByLabel("Task status", { exact: true });
  const technician = editor.getByRole("button", {
    name: "Technician signoff",
    exact: true,
  });
  await technician.click();
  await expect(
    editor.getByText(/Technician: Signed off by Alex Morgan/),
  ).toBeVisible();
  await status.selectOption("completed");
  await saveButton(editor).click();
  await expect(status.locator("option")).toHaveText(CLOSED_CARD_STATUSES);
  // A completed card takes no signoff: the click says what to do.
  await technician.click();
  await expect(editor.getByRole("alert")).toHaveText(COMPLETED_REFUSAL);
  const notes = editor.getByLabel("Notes / remarks", { exact: true });
  await expect(editor.getByText(REOPEN_NOTICE)).toBeHidden();
  await notes.fill("Seal re-torqued after the filter change.");
  await expect(editor.getByText(REOPEN_NOTICE)).toBeVisible();
  await saveButton(editor).click();
  await expect(status).toHaveValue("ready");
  await expect(editor.getByText("Technician: Pending")).toBeVisible();
  await expect(editor.getByText(REOPEN_NOTICE)).toBeHidden();
  await expect(notes).toHaveValue("Seal re-torqued after the filter change.");
});

test("a completed job card says before an upload that it will go back to Ready, and does after it", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/task-cards");
  await page.getByRole("button", { name: "New job card", exact: true }).click();
  const draft = page.getByRole("dialog", { name: "New job card", exact: true });
  await draft.getByLabel("Card number (automatic if blank)").fill("TC-UPLOAD");
  await draft.getByLabel("Title", { exact: true }).fill("Fuel filter");
  await saveButton(draft).click();
  const editor = page.getByRole("dialog", {
    name: "Job card TC-UPLOAD",
    exact: true,
  });
  const upload = editor.getByRole("button", {
    name: "Upload evidence",
    exact: true,
  });
  await expect(editor.getByText(UPLOAD_NOTICE)).toBeHidden();
  await editor
    .getByRole("button", { name: "Technician signoff", exact: true })
    .click();
  await expect(editor.getByText(UPLOAD_CLEARS_NOTICE)).toBeVisible();
  const status = editor.getByLabel("Task status", { exact: true });
  await status.selectOption("completed");
  await saveButton(editor).click();
  await expect(editor.getByText(UPLOAD_NOTICE)).toBeVisible();
  await editor
    .getByLabel("Evidence file", { exact: true })
    .setInputFiles(path.resolve("tests/fixtures/icao-flight-plan.pdf"));
  await upload.click();
  await expect(
    editor.getByRole("link", { name: "icao-flight-plan.pdf" }),
  ).toBeVisible();
  await expect(status).toHaveValue("ready");
  await expect(editor.getByText("Technician: Pending")).toBeVisible();
  await expect(editor.getByText(UPLOAD_NOTICE)).toBeHidden();
});

test("a job card set back to Draft says why a click cannot sign, and signs from the list once Ready", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/task-cards");
  await page.getByRole("button", { name: "New job card", exact: true }).click();
  const draft = page.getByRole("dialog", { name: "New job card", exact: true });
  await draft.getByLabel("Card number (automatic if blank)").fill("TC-DRAFT");
  await draft.getByLabel("Title", { exact: true }).fill("Brake wear check");
  await saveButton(draft).click();
  const editor = page.getByRole("dialog", {
    name: "Job card TC-DRAFT",
    exact: true,
  });
  const status = editor.getByLabel("Task status", { exact: true });
  await expect(status).toHaveValue("ready");
  const technician = editor.getByRole("button", {
    name: "Technician signoff",
    exact: true,
  });
  // A person enters no date after this device's, and nothing is saved.
  const completionDate = editor.getByLabel("Completion date", { exact: true });
  await completionDate.fill(localDate(Date.now() + DAY_MS));
  await technician.click();
  await expect(
    editor.locator(".job-card-signoffs").getByRole("alert"),
  ).toHaveText(SIGNING_DATE);
  // The date the first save filled in is kept as the day the work was done.
  await completionDate.fill(localDate());
  await expect(editor.getByText(DATE_KEEP_HINT)).toBeVisible();
  const keep = editor.getByRole("button", { name: "Keep this date" });
  await keep.click();
  await expect(editor.getByText(DATE_ENTERED_HINT)).toBeVisible();
  await expect(keep).toHaveCount(0);
  await status.selectOption("draft");
  // The form's unsaved Draft status is judged, and nothing is saved.
  await expect(technician).toBeEnabled();
  await technician.click();
  await expect(editor.getByRole("alert")).toHaveText(DRAFT_REFUSAL);
  await saveButton(editor).click();
  await expect(editor.getByText("Technician: Pending")).toBeVisible();
  // The save stored the kept date as the person's.
  await expect(completionDate).toHaveValue(localDate());
  await expect(editor.getByText(DATE_ENTERED_HINT)).toBeVisible();
  // The reason was said of the card before the save.
  await expect(editor.getByRole("alert")).toHaveCount(0);
  await editor
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  const row = page.getByRole("row").filter({ hasText: "TC-DRAFT" });
  for (const name of ["Technician signoff", "Inspection signoff"]) {
    const sign = row.getByRole("button", { name, exact: true });
    await expect(sign).toBeEnabled();
    await sign.click();
    await expect(row.getByRole("alert")).toHaveText(DRAFT_REFUSAL);
  }
  await expect(row).toContainText("Technician: Pending");
  await row
    .getByLabel("Task status for TC-DRAFT", { exact: true })
    .selectOption("ready");
  // The card changed, so the reason no longer describes it.
  await expect(row.getByRole("alert")).toHaveCount(0);
  await row
    .getByRole("button", { name: "Technician signoff", exact: true })
    .click();
  await expect(row).toContainText("Technician: Signed off by Alex Morgan");
  await expect(row).toContainText("Signed off on");
  await expect(row.getByRole("alert")).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Technician signed", exact: true }),
  ).toBeEnabled();
});

test("inspection signoff waits for a certificate on file, technician signoff does not", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/task-cards");
  await page.getByRole("button", { name: "New job card", exact: true }).click();
  const draft = page.getByRole("dialog", { name: "New job card", exact: true });
  await draft.getByLabel("Card number (automatic if blank)").fill("TC-INSPECT");
  await draft.getByLabel("Title", { exact: true }).fill("Control cable");
  await saveButton(draft).click();
  const editor = page.getByRole("dialog", {
    name: "Job card TC-INSPECT",
    exact: true,
  });
  await editor
    .getByLabel("Actual work performed")
    .fill("Adjusted cable tension");
  // The demo user has no certificate on file and can still sign the work.
  await editor
    .getByRole("button", { name: "Technician signoff", exact: true })
    .click();
  await expect(
    editor.getByText(/Technician: Signed off by Alex Morgan/),
  ).toBeVisible();
  await editor
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  // Another technician signed this card, so only the certificate is missing.
  await signAsJordanLee(page, "TC-INSPECT");
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "TC-INSPECT" });
  const compact = row.getByRole("button", {
    name: "Inspection signoff",
    exact: true,
  });
  const refused = row.getByRole("alert");
  await expect(compact).toBeEnabled();
  await compact.click();
  await expect(refused).toHaveText(INSPECTOR_HINT);
  await row
    .getByRole("button", { name: "Details for TC-INSPECT", exact: true })
    .click();
  const inspect = editor.getByRole("button", {
    name: "Inspection signoff",
    exact: true,
  });
  await expect(
    editor.getByText(/Technician: Signed off by Jordan Lee/),
  ).toBeVisible();
  await expect(inspect).toBeEnabled();
  await inspect.click();
  await expect(editor.getByRole("alert")).toHaveText(INSPECTOR_HINT);
  await editor
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  // A pilot certificate is not a maintenance certificate.
  const openCertifications = async () =>
    (await openAccount(page))
      .getByRole("button", { name: "My certifications", exact: true })
      .click();
  const profile = page.getByRole("dialog", { name: "My certifications" });
  await openCertifications();
  await profile.getByRole("checkbox", { name: "Pilot", exact: true }).check();
  await profile
    .getByLabel("Pilot certificate number", { exact: true })
    .fill("P-98765");
  await profile
    .getByRole("button", { name: "Save certifications", exact: true })
    .click();
  await expect(profile).toHaveCount(0);
  await compact.click();
  await expect(refused).toHaveText(
    "Add a mechanic, repairman or inspection authorization certificate under My certifications to sign as inspector.",
  );
  await openCertifications();
  await profile
    .getByRole("checkbox", { name: "Certified mechanic", exact: true })
    .check();
  await profile
    .getByLabel("Certified mechanic certificate number", { exact: true })
    .fill("3456789");
  await profile
    .getByRole("group", { name: "Mechanic ratings and authorization" })
    .getByRole("checkbox", { name: "Airframe", exact: true })
    .check();
  await profile
    .getByRole("button", { name: "Save certifications", exact: true })
    .click();
  await expect(profile).toHaveCount(0);
  // Filed by its holder, the certificate waits for another administrator.
  await compact.click();
  await expect(refused).toHaveText(PENDING_HINT);
  await approveOwnCertificatesInStore(page);
  await page.reload();
  await row
    .getByRole("button", { name: "Details for TC-INSPECT", exact: true })
    .click();
  await inspect.click();
  await expect(
    editor.getByText(/Inspection: Signed off by Alex Morgan/),
  ).toBeVisible();
  await expect(editor.getByRole("alert")).toHaveCount(0);
});

test("job-card stock picker shows usable quantity and refuses expired lots", async ({
  page,
}) => {
  const expired = new Date(Date.parse(localDate()) - 2 * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const records = [
    {
      kind: "location",
      uuid: "jc-shelf",
      programUuid: "demo-program",
      version: 1,
      name: "Job card shelf",
      address: "",
      contact: "",
    },
    sealStock("seal-reserved", "SEAL-RES", { reservedQuantity: 2 }),
    sealStock("seal-expired", "SEAL-EXP", {
      quantity: 4,
      expirationDate: expired,
    }),
  ];
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/task-cards");
  await expect(
    page.getByRole("heading", { name: "Job cards", exact: true }),
  ).toBeVisible();
  await addManagementRecords(page, records);
  await page.reload();
  await page.getByRole("button", { name: "New job card", exact: true }).click();
  const editor = page.getByRole("dialog", {
    name: "New job card",
    exact: true,
  });
  await editor
    .getByText("Parts used and component changes", { exact: true })
    .click();
  await editor
    .getByRole("button", { name: "Add part used", exact: true })
    .click();
  await editor
    .getByLabel("Part 1 source", { exact: true })
    .selectOption("stock");
  await editor
    .getByLabel("Part 1 inventory location", { exact: true })
    .selectOption({ label: "Job card shelf" });
  const picker = editor.getByLabel("Part 1 stock item", { exact: true });
  // Available means on hand less reservations, as in parts requests.
  await expect(
    picker.getByRole("option", {
      name: "SEAL-RES · O-ring seal · Available: 3",
      exact: true,
    }),
  ).toBeEnabled();
  // An expired lot is shown as expired and cannot be chosen.
  await expect(
    picker.getByRole("option", {
      name: `SEAL-EXP · O-ring seal · Expired ${expired}`,
      exact: true,
    }),
  ).toBeDisabled();
  await picker.selectOption({ label: "SEAL-RES · O-ring seal · Available: 3" });
  await expect(
    editor.getByLabel("Part 1 Part number", { exact: true }),
  ).toHaveValue("SEAL-RES");
});

for (const width of [900, 390])
  test(`an empty job-card list has no unreachable scrolling region at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
    await page.goto("/task-cards");
    await expect(
      page.getByRole("heading", { name: "No job cards", exact: true }),
    ).toBeVisible();
    await expect(page.locator("main table")).toHaveCount(0);
    expect(await findUnreachableScrollers(page)).toEqual([]);
  });

function saveButton(card: Locator) {
  return card.getByRole("button", { name: "Save job card", exact: true });
}

/** Five O-ring seals on the job card shelf, with `extra` fields on top. */
function sealStock(uuid: string, partNumber: string, extra: object) {
  return {
    kind: "stock",
    uuid,
    programUuid: "demo-program",
    version: 1,
    locationUuid: "jc-shelf",
    partNumber,
    description: "O-ring seal",
    quantity: 5,
    minimum: 0,
    alternates: "",
    category: "part",
    condition: "new",
    ...extra,
  };
}

/** Records Jordan Lee's technician signoff on the card, on the device. */
async function signAsJordanLee(page: Page, cardNumber: string) {
  await page.evaluate(async (number) => {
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
      const s = entry.value;
      for (const card of s.taskCards ?? [])
        if (card.cardNumber === number)
          card.technicianSignoff = {
            userId: "demo-pilot",
            name: "Jordan Lee",
            at: Date.now(),
          };
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, cardNumber);
}

/** Appends management records to every snapshot on the device. */
async function addManagementRecords(page: Page, records: object[]) {
  await page.evaluate(async (added) => {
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
      const s = entry.value;
      s.management = [...(s.management ?? []), ...added];
      // The stored parts view is derived from management; dropping it makes
      // the app rebuild it from the seeded records.
      delete s.partsInventory;
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, records);
}

/**
 * Class names of elements in main that scroll but cannot take keyboard focus,
 * themselves or through focusable content (axe scrollable-region-focusable).
 */
async function findUnreachableScrollers(page: Page) {
  return page.locator("main *").evaluateAll((all) =>
    all
      .filter((el) => {
        const style = getComputedStyle(el);
        const scrolls = (overflow: string, size: number, client: number) =>
          ["auto", "scroll"].includes(overflow) && size > client;
        return (
          (scrolls(style.overflowX, el.scrollWidth, el.clientWidth) ||
            scrolls(style.overflowY, el.scrollHeight, el.clientHeight)) &&
          el.getAttribute("tabindex") === null &&
          !el.querySelector(
            "a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex='-1'])",
          )
        );
      })
      .map((el) => el.className),
  );
}
