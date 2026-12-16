/**
 * Responsibility: Pins that a filled-in form in a dialog is not discarded
 *   without asking: Escape and the browser's Back ask first, an empty form
 *   closes at once, and keyboard focus stays in the form when the user keeps
 *   it. A chosen engine summary that is not saved counts as filled in.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Dialog, type Page } from "@playwright/test";
import { logFlightButton, openScreen } from "../fixtures/shell";

const QUESTION = "Discard what you have entered in this form?";
const REMARKS = "Night leg, crosswind landing";
const ENGINE_CSV = "tests/fixtures/engine-g1000.csv";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
});

test("Escape asks before discarding a filled-in flight form", async ({
  page,
}) => {
  const remarks = await openFilledFlightForm(page);
  const asked = answerNext(page, false);
  await page.keyboard.press("Escape");
  expect(await asked).toBe(QUESTION);
  await expect(remarks).toHaveValue(REMARKS);
  await expect(remarks).toBeFocused();

  const again = answerNext(page, true);
  await page.keyboard.press("Escape");
  expect(await again).toBe(QUESTION);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(logFlightButton(page)).toBeFocused();
});

test("Back asks before discarding a filled-in flight form", async ({
  page,
}) => {
  // Give Back somewhere to go: the Flight log, then the overview again.
  await openScreen(page, "Flight log");
  await expect(page).toHaveURL(/\/flights/);
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  const remarks = await openFilledFlightForm(page);
  const asked = answerNext(page, false);
  await page.evaluate(() => history.back());
  expect(await asked).toBe(QUESTION);
  await expect(page).not.toHaveURL(/\/flights/);
  await expect(remarks).toHaveValue(REMARKS);
});

test("Escape asks before discarding an engine summary that was not saved", async ({
  page,
}) => {
  await page.goto("/aircraft");
  const row = page
    .getByRole("list", { name: "Aircraft", exact: true })
    .getByRole("listitem")
    .filter({ hasText: "N206DF" });
  await row.getByRole("button", { name: "Engine trends", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Engine trends · N206DF" });
  await expect(dialog).toBeVisible();
  // Nothing chosen yet: Escape closes without asking, and the window reopens.
  let asked = false;
  const refuse = (question: Dialog) => {
    asked = true;
    void question.dismiss();
  };
  page.on("dialog", refuse);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  page.off("dialog", refuse);
  expect(asked).toBe(false);
  await row.getByRole("button", { name: "Engine trends", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog
    .getByLabel("Import engine monitor CSV")
    .setInputFiles(ENGINE_CSV);
  await expect(
    dialog.getByRole("region", { name: "Engine summary to save" }),
  ).toBeVisible();
  const kept = answerNext(page, false);
  await page.keyboard.press("Escape");
  expect(await kept).toBe(QUESTION);
  await expect(dialog).toBeVisible();
  const discarded = answerNext(page, true);
  await page.keyboard.press("Escape");
  expect(await discarded).toBe(QUESTION);
  await expect(dialog).toBeHidden();
});

test("an untouched form closes on Escape without asking", async ({ page }) => {
  let asked = false;
  page.on("dialog", (question) => {
    asked = true;
    void question.dismiss();
  });
  await logFlightButton(page).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(asked).toBe(false);
});

async function openFilledFlightForm(page: Page) {
  await logFlightButton(page).click();
  const remarks = page.getByRole("dialog").getByLabel("Remarks");
  await remarks.fill(REMARKS);
  return remarks;
}

// Answers the next browser question (yes or no) and gives back its text.
function answerNext(page: Page, accept: boolean) {
  return new Promise<string>((resolve) => {
    page.once("dialog", (question) => {
      resolve(question.message());
      void (accept ? question.accept() : question.dismiss());
    });
  });
}
