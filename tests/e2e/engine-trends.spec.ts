/**
 * Responsibility: Pins the Engine trends window in a browser: choosing a file
 *   shows its summary and stores nothing until Save under it, a file that is
 *   not an engine log is refused without a Save, the two Save buttons keep
 *   distinct names, Flagged imports shows only for a flagged import, and the
 *   limits row and import button fit a desktop and a phone.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/engine-*.csv.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

const G1000_CSV = "tests/fixtures/engine-g1000.csv";
const JPI_CSV = "tests/fixtures/engine-jpi-edm830.csv";
const REGISTRATION = "N206DF";
const DIALOG_NAME = `Engine trends · ${REGISTRATION}`;
const EMPTY = "No engine data imported.";
const NOT_ENGINE_FILE =
  "Unrecognized engine data file. Use a JPI EDM or Garmin G1000/G3X CSV export with CHT or EGT columns.";
const PHONE = { width: 390, height: 844 };
const TOUCH_TARGET = 44;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
});

test("choosing a file shows its summary, and nothing is stored until Save", async ({
  page,
}) => {
  const dialog = await openEngineTrends(page);
  await expect(dialog.getByText(EMPTY)).toBeVisible();
  await chooseLog(dialog, G1000_CSV);
  const summary = dialog.getByRole("region", {
    name: "Engine summary to save",
  });
  await expect(summary).toContainText("engine-g1000.csv");
  await expect(
    summary.getByRole("button", { name: "Save engine summary", exact: true }),
  ).toBeVisible();
  // The window is closed with its own button, which does not ask, and opened
  // again: the chosen file left nothing behind.
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).toBeHidden();
  const reopened = await openEngineTrends(page);
  await expect(reopened.getByText(EMPTY)).toBeVisible();
  await expect(
    reopened.getByRole("region", { name: "Engine summary to save" }),
  ).toHaveCount(0);
});

test("Save under the summary stores the import, and Flagged imports appears with it", async ({
  page,
}) => {
  const dialog = await openEngineTrends(page);
  await expect(
    dialog.getByRole("heading", { name: "Flagged imports" }),
  ).toHaveCount(0);
  await chooseLog(dialog, G1000_CSV);
  await dialog
    .getByRole("button", { name: "Save engine summary", exact: true })
    .click();
  await expect(
    dialog.getByRole("region", { name: "Engine summary to save" }),
  ).toHaveCount(0);
  await expect(dialog.getByText(EMPTY)).toHaveCount(0);
  // Cruise oil pressure of 22 psi is under the default 25 psi minimum.
  const flagged = dialog.getByRole("heading", { name: "Flagged imports" });
  await expect(flagged).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Show data table" }),
  ).toBeVisible();
});

test("the import button is disabled while a Save runs, then enabled again", async ({
  page,
}) => {
  const dialog = await openEngineTrends(page);
  await chooseLog(dialog, G1000_CSV);
  // The states are recorded as they change, so a fast Save cannot be missed.
  await dialog.getByLabel("Import engine monitor CSV").evaluate((input) => {
    const seen: boolean[] = [];
    (window as unknown as { importStates: boolean[] }).importStates = seen;
    new MutationObserver(() =>
      seen.push((input as HTMLInputElement).disabled),
    ).observe(input, { attributes: true, attributeFilter: ["disabled"] });
  });
  await dialog
    .getByRole("button", { name: "Save engine summary", exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", { name: "Flagged imports" }),
  ).toBeVisible();
  const states = await page.evaluate(
    () => (window as unknown as { importStates: boolean[] }).importStates,
  );
  expect(states).toContain(true);
  expect(states.at(-1)).toBe(false);
  await expect(dialog.getByLabel("Import engine monitor CSV")).toBeEnabled();
});

test("choosing a second file replaces the first summary", async ({ page }) => {
  const dialog = await openEngineTrends(page);
  await chooseLog(dialog, G1000_CSV);
  await chooseLog(dialog, JPI_CSV);
  const summary = dialog.getByRole("region", {
    name: "Engine summary to save",
  });
  await expect(summary).toContainText("engine-jpi-edm830.csv");
  await expect(summary).not.toContainText("engine-g1000.csv");
});

test("a file that is not an engine log is refused, and there is nothing to save", async ({
  page,
}) => {
  const dialog = await openEngineTrends(page);
  await chooseLog(dialog, G1000_CSV);
  await dialog.getByLabel("Import engine monitor CSV").setInputFiles({
    name: "notes.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("a,b\n1,2\n"),
  });
  await expect(dialog.getByRole("alert")).toHaveText(NOT_ENGINE_FILE);
  await expect(
    dialog.getByRole("button", { name: "Save engine summary", exact: true }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("region", { name: "Engine summary to save" }),
  ).toHaveCount(0);
});

test("the summary and limits Save buttons keep distinct names", async ({
  page,
}) => {
  const dialog = await openEngineTrends(page);
  await chooseLog(dialog, G1000_CSV);
  const summary = dialog.getByRole("button", {
    name: "Save engine summary",
    exact: true,
  });
  const limits = dialog.getByRole("button", {
    name: "Save limits",
    exact: true,
  });
  await expect(summary).toHaveAttribute("aria-label", "Save engine summary");
  await expect(limits).toHaveAttribute("aria-label", "Save limits");
  await expect(summary).toHaveClass(/primary/);
  await expect(limits).not.toHaveClass(/primary/);
});

test("the limits and their Save share a row on a desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const dialog = await openEngineTrends(page);
  const row = () => limitsRow(dialog);
  await expect
    .poll(row)
    .toMatchObject({ saveBesideFields: true, saveLevel: true });
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("the limits stack above their Save and the controls are 44px tall", async ({
    page,
  }) => {
    const dialog = await openEngineTrends(page);
    await expect
      .poll(() => limitsRow(dialog))
      .toMatchObject({ saveBesideFields: false });
    const targets = [
      dialog.getByLabel("Import engine monitor CSV"),
      dialog.getByRole("button", { name: "Save limits", exact: true }),
    ];
    for (const target of targets)
      await expect
        .poll(() =>
          target.evaluate(
            (el) =>
              el.closest(".button, button")!.getBoundingClientRect().height,
          ),
        )
        .toBeGreaterThanOrEqual(TOUCH_TARGET);
  });
});

async function openEngineTrends(page: Page) {
  await page.goto("/aircraft");
  const row = page
    .getByRole("list", { name: "Aircraft", exact: true })
    .getByRole("listitem")
    .filter({ hasText: REGISTRATION });
  await row.getByRole("button", { name: "Engine trends", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: DIALOG_NAME });
  await expect(dialog.getByLabel("Import engine monitor CSV")).toBeAttached();
  return dialog;
}

function chooseLog(dialog: Locator, file: string) {
  return dialog.getByLabel("Import engine monitor CSV").setInputFiles(file);
}

// Both boxes are read in one evaluate, so the answer is of one layout.
function limitsRow(dialog: Locator) {
  return dialog.locator(".engine-limits").evaluate((section) => {
    const inputs = [...section.querySelectorAll("input")].map((i) =>
      i.getBoundingClientRect(),
    );
    const save = section.querySelector("button")!.getBoundingClientRect();
    const fieldsRight = Math.max(...inputs.map((i) => i.right));
    const fieldsBottom = Math.max(...inputs.map((i) => i.bottom));
    const middle = (box: DOMRect) => (box.top + box.bottom) / 2;
    return {
      saveBesideFields: save.left >= fieldsRight && save.top < fieldsBottom,
      saveLevel: Math.abs(middle(save) - middle(inputs[0])) <= 2,
    };
  });
}
