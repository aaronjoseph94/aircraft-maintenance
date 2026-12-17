/**
 * Responsibility: Pins correcting a closed work order in its own form: the
 *   locked fields stay locked, a reason is required, the correction appears
 *   in the revision list and the logbook entry, and the old Revise button is
 *   gone.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, src/domain/model (localDate),
 *   tests/fixtures/workOrderTasks.
 */
import { test, expect, type Page } from "@playwright/test";
import { localDate } from "../../src/domain/model";
import { expandTask } from "../fixtures/workOrderTasks";

const NUMBER = "WO-CORRECT";

// Opens, completes and closes an order with one logbook task, then opens it
// again from the closed list.
async function closedOrder(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/work-orders");
  await page
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Work order number").fill(NUMBER);
  await dialog.getByLabel("Additional requested work").fill("Cabin fittings");
  await dialog
    .getByRole("button", { name: "Add requested work", exact: true })
    .click();
  await expandTask(dialog, 1);
  await dialog.getByLabel("Include in log book entry").check();
  await dialog
    .getByRole("button", { name: "Open work order", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: NUMBER });
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expandTask(dialog, 1);
  await dialog.getByLabel("Task 1 status").selectOption("completed");
  await dialog.getByLabel("Work order status").selectOption("completed");
  await dialog.getByLabel("Completion date").fill(localDate());
  await dialog
    .getByLabel("Release outcome", { exact: true })
    .fill("Original release.");
  page.once("dialog", (confirmation) => confirmation.accept());
  await dialog
    .getByRole("button", { name: "Save work order", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await page.getByLabel("Include closed work orders").check();
  await row.getByRole("button", { name: "Details", exact: true }).click();
  return { dialog, row };
}

test("corrects a closed work order through its form, with a reason", async ({
  page,
}) => {
  const { dialog, row } = await closedOrder(page);
  const save = dialog.getByRole("button", {
    name: "Save correction",
    exact: true,
  });
  await expect(save).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /Revise work order/ }),
  ).toHaveCount(0);
  // The form says what a correction does, and lists the items once.
  await expect(dialog.getByText("Saving updates compliance")).toHaveCount(0);
  await expect(dialog.getByText("available to view only")).toHaveCount(0);
  await expect(
    dialog.getByText(
      "A correction is saved as a revision with your reason. It does not change compliance, component records, job cards or parts.",
    ),
  ).toBeVisible();
  await expect(dialog.getByLabel("Task 1 work notes")).toHaveCount(1);
  await expect(dialog.getByLabel("Work order status")).toBeDisabled();
  await expect(dialog.getByLabel("Task 1 status")).toBeDisabled();
  await expect(dialog.getByLabel("Work order number")).toHaveAttribute(
    "readonly",
    "",
  );
  await dialog.getByLabel("Assigned supervisor").fill("Corrected supervisor");
  await dialog.getByLabel("Task 1 work notes").fill("Corrected note");
  await dialog
    .getByLabel("Work performed / logbook wording")
    .fill("Corrected wording.");
  // Without a reason the browser refuses the save and the dialog stays.
  await save.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Reason for the change")).toHaveJSProperty(
    "validity.valueMissing",
    true,
  );
  await dialog.getByLabel("Reason for the change").fill("Typing error");
  await save.click();
  await expect(dialog).toBeHidden();
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await expect(dialog.getByLabel("Assigned supervisor")).toHaveValue(
    "Corrected supervisor",
  );
  await expect(dialog.getByLabel("Task 1 work notes")).toHaveValue(
    "Corrected note",
  );
  await expect(dialog.getByText("Revisions · Revision 1")).toBeVisible();
  await dialog.getByRole("button", { name: "Generate logbook entry" }).click();
  const entry = page.getByLabel("Logbook entry text");
  await expect(entry).toHaveValue(/Corrected wording\./);
  await expect(entry).toHaveValue(/Revision 1/);
});
