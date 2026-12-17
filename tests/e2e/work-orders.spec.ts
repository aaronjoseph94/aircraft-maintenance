/**
 * Responsibility: Pins the work-order lifecycle: opening an order, adding
 *   work from the Inspections, Components and Discrepancies screens, task
 *   status and parts delays, a record attachment, the number kept once
 *   saved, closing with review, and the component times shown when the
 *   order opens, and the task count toggle's phone tap size.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, node:path, src/domain/model (localDate),
 *   tests/fixtures (workOrders, workOrderTasks).
 */
import {
  test,
  expect,
  type Dialog,
  type Locator,
  type Page,
} from "@playwright/test";
import path from "node:path";
import { localDate } from "../../src/domain/model";
import type { Component } from "../../src/domain/components";
import { workOrderComponent } from "../fixtures/workOrders";
import { expandTask, includeTaskInLogbook } from "../fixtures/workOrderTasks";
import { openScreen } from "../fixtures/shell";

// Columns of the work-order list; the scope column was removed.
const OUTSTANDING_DISCREPANCIES_COLUMN = 4;
const PARTS_DELAYS_COLUMN = 5;
// WCAG 2.5.5 target size, as phone-accessibility pins for other controls.
const MIN_TARGET = 44;

test("opens an order, adds an inspection, tracks tasks, attaches a record and closes with review", async ({
  page,
}) => {
  await openWorkOrders(page);
  await page
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Aircraft total time", { exact: true }),
  ).toBeVisible();
  await dialog.getByLabel("Work order number").fill("WO-BROWSER-1");
  await dialog.getByLabel("Assigned supervisor").fill("Test supervisor");
  await dialog
    .getByLabel("Additional requested work")
    .fill("Inspect cabin fittings");
  await dialog
    .getByRole("button", { name: "Add requested work", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  const row = orderRow(page, "WO-BROWSER-1");
  await expect(row).toContainText("0 of 1 task");
  await openScreen(page, "Inspections");
  await page
    .getByRole("button", { name: "Add to work order", exact: true })
    .first()
    .click();
  await dialog.getByRole("button", { name: "Add item", exact: true }).click();
  // The picker stays open to report job-card preparation.
  await expect(dialog.getByRole("status")).toContainText("Item added");
  await closeDialog(dialog);
  await expect(dialog).not.toBeVisible();
  await openScreen(page, "Work orders");
  await expect(row).toContainText("0 of 2 tasks");
  await page.reload();
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(dialog.getByLabel("Work order number")).toHaveValue(
    "WO-BROWSER-1",
  );
  await expect(dialog.getByLabel("Work order number")).not.toBeEditable();
  await expandTask(dialog, 1);
  await dialog.getByLabel("Task 1 status").selectOption("parts-delay");
  await dialog
    .getByLabel("Task 1 parts delay")
    .fill("Awaiting replacement fitting");
  await saveOrderButton(dialog).click();
  await expect(row.getByRole("cell").nth(PARTS_DELAYS_COLUMN)).toHaveText("1");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await attachMaintenanceRecord(dialog);
  await closeOrder(page, dialog);
  await expect(row).toHaveCount(0);
  await page.getByLabel("Include closed work orders").check();
  await expect(row.locator(".wo-status")).toHaveText("Completed");
  await expect(row).toContainText("2 of 2 tasks");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  // A closed order is corrected in its own form: no Save work order, a locked
  // status and a Save correction button (work-order-correction.spec.ts saves).
  await expect(saveOrderButton(dialog)).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Save correction", exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Work order status")).toBeDisabled();
  await expect(
    dialog.getByRole("link", { name: "icao-flight-plan.pdf" }),
  ).toBeVisible();
});

test("selects component times and adds component service and discrepancy records from their screens", async ({
  page,
}) => {
  await openWorkOrders(page);
  await storeEngineRecords(page, workOrderComponent());
  await page.reload();
  await page
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Work order number").fill("WO-COMPONENT");
  await dialog.getByRole("checkbox", { name: /Engine/ }).check();
  await expect(
    dialog.getByRole("cell", { name: "110.0 h", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("cell", { name: "30.0 h", exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await openScreen(page, "Components");
  await page
    .getByRole("row")
    .filter({ hasText: "Engine" })
    .getByRole("button", { name: "Details", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Add to work order", exact: true })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Add to work order",
    exact: true,
  });
  await addItemFromPicker(picker);
  await closeDialog(dialog);
  await openScreen(page, "Discrepancies");
  await page
    .getByRole("button", { name: "Add to work order", exact: true })
    .click();
  await addItemFromPicker(picker);
  await openScreen(page, "Work orders");
  const row = orderRow(page, "WO-COMPONENT");
  await expect(row).toContainText("0 of 2 tasks");
  await expect(
    row.getByRole("cell").nth(OUTSTANDING_DISCREPANCIES_COLUMN),
  ).toHaveText("1");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(
    dialog.getByText("Engine (SN) / Engine service test", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Work order oil leak test", { exact: true }),
  ).toBeVisible();
});

test("sorts the list by column and back, and filters it by a stage pill", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWorkOrders(page);
  for (const number of ["WO-SORT-A", "WO-SORT-B"])
    await openOrder(page, number);
  const header = page.getByRole("columnheader", {
    name: "Work order",
    exact: true,
  });
  const numbers = page.locator("td.wo-lead strong");
  const listed = async () =>
    (await numbers.allTextContents()).map((text) => text.trim());
  const screenOrder = await listed();
  const ascending = [...screenOrder].sort();
  expect(screenOrder).not.toEqual(ascending);
  await expect(header).toHaveAttribute("aria-sort", "none");

  await header.getByRole("button").click();
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  expect(await listed()).toEqual(ascending);
  await header.getByRole("button").click();
  await expect(header).toHaveAttribute("aria-sort", "descending");
  expect(await listed()).toEqual([...ascending].reverse());
  await header.getByRole("button").click();
  await expect(header).toHaveAttribute("aria-sort", "none");
  expect(await listed()).toEqual(screenOrder);

  const stages = page.getByRole("group", {
    name: "Filter by status",
    exact: true,
  });
  await expect(stages.getByRole("button")).toHaveText([
    /^All\s*2$/,
    /^Open\s*2$/,
  ]);
  await stages.getByRole("button", { name: "Open", exact: true }).click();
  await expect(numbers).toHaveCount(2);
});

test("the task count toggle is a 44 px tap target on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWorkOrders(page);
  await openOrder(page, "WO-TAP-A");
  const toggle = page.locator(".wo-tasks-toggle").first();
  await expect(toggle).toBeVisible();
  const box = await toggle.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(MIN_TARGET);
});

/** Opens an order with one requested task from the list's button. */
async function openOrder(page: Page, number: string) {
  await page
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Work order number").fill(number);
  await dialog.getByLabel("Additional requested work").fill("Wash");
  await dialog
    .getByRole("button", { name: "Add requested work", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
}

async function openWorkOrders(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/work-orders");
  await expect(
    page.getByRole("heading", { name: "Work orders", exact: true }),
  ).toBeVisible();
}

/**
 * Replaces the management records with the fixture engine and a monthly
 * service requirement on it, and the discrepancies with one open oil leak, in
 * every stored snapshot.
 */
async function storeEngineRecords(page: Page, component: Component) {
  await page.evaluate(async (engine) => {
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
      s.management = [
        engine,
        {
          kind: "componentRequirement",
          uuid: "engine-service",
          version: 1,
          aircraftUuid: engine.aircraftUuid,
          componentUuid: engine.uuid,
          description: "Engine service test",
          requirementType: "Inspection Requirement",
          notes: "",
          calendarIntervalUnit: "MONTHS",
          timeBasis: "TSN",
          timeLimitMode: "ABSOLUTE",
          cycleLimitMode: "ABSOLUTE",
          warningCalendarMonths: 1,
          warningSeconds: 0,
          warningCycles: 0,
        },
      ];
      s.discrepancies = [
        {
          uuid: "leak-test",
          aircraftUuid: engine.aircraftUuid,
          description: "Work order oil leak test",
          status: "open",
          authorId: s.user.id,
          createdAt: Date.now(),
        },
      ];
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, component);
}

async function attachMaintenanceRecord(dialog: Locator) {
  await dialog
    .getByLabel("Maintenance record file")
    .setInputFiles(path.resolve("tests/fixtures/icao-flight-plan.pdf"));
  await dialog
    .getByRole("button", { name: "Upload attachment", exact: true })
    .click();
  await expect(
    dialog.getByRole("link", { name: "icao-flight-plan.pdf" }),
  ).toBeVisible();
}

/**
 * Completes both tasks and the order. With no task in the logbook entry the
 * form refuses before asking to confirm; with Task 1 in it, the permanence
 * warning is accepted.
 */
async function closeOrder(page: Page, dialog: Locator) {
  await expandTask(dialog, 1);
  await expandTask(dialog, 2);
  await dialog.getByLabel("Task 1 status").selectOption("completed");
  await dialog.getByLabel("Task 2 status").selectOption("completed");
  await dialog.getByLabel("Work order status").selectOption("completed");
  await dialog.getByLabel("Completion date").fill(localDate());
  await dialog.getByLabel("Release outcome").fill("Maintenance completed");
  const asked: string[] = [];
  const dismiss = (prompt: Dialog) => {
    asked.push(prompt.message());
    void prompt.dismiss();
  };
  page.on("dialog", dismiss);
  await saveOrderButton(dialog).click();
  await expect(
    dialog.getByText(
      "Include a completed task or job card in the log book entry before closing.",
    ),
  ).toBeVisible();
  page.off("dialog", dismiss);
  expect(asked).toEqual([]);
  await includeTaskInLogbook(dialog, 1);
  page.once("dialog", (confirm) => confirm.accept());
  await saveOrderButton(dialog).click();
  await expect(dialog).not.toBeVisible();
}

async function addItemFromPicker(picker: Locator) {
  await picker.getByRole("button", { name: "Add item", exact: true }).click();
  await expect(picker.getByRole("status")).toContainText("Item added");
  await closeDialog(picker);
  await expect(picker).not.toBeVisible();
}

function orderRow(page: Page, number: string): Locator {
  return page.getByRole("row").filter({ hasText: number });
}

function saveOrderButton(dialog: Locator): Locator {
  return dialog.getByRole("button", { name: "Save work order", exact: true });
}

async function closeDialog(dialog: Locator) {
  await dialog
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
}
