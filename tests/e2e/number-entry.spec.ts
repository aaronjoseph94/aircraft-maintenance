/**
 * Responsibility: Pins how number and money fields read what is typed: a
 *   decimal comma is refused with a plain message instead of being read as a
 *   number 10 to 1,000 times larger, in a meter field and a money field alike,
 *   until the whole number is retyped (digits added after it do not clear it);
 *   and the purchasing quantity and cost fields can be emptied, show what was
 *   typed and refuse a negative number instead of flipping its sign.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/shell.ts.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { logFlightButton } from "../fixtures/shell";

const COMMA_MESSAGE =
  "Use a point for decimals, as in 2342.5, and leave out thousands commas.";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
});

test("a decimal comma typed in Ending Hobbs is refused, not read as 23425", async ({
  page,
}) => {
  const hobbs = await openFlightForm(page);
  await hobbs.pressSequentially("2342,5");
  await expect(hobbs).toHaveAttribute("aria-invalid", "true");
  expect(
    await hobbs.evaluate((i: HTMLInputElement) => i.validationMessage),
  ).toBe(COMMA_MESSAGE);
  // The digits after the refused comma do not slip through on save.
  await page.getByRole("button", { name: "Save flight", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await hobbs.fill("");
  await hobbs.pressSequentially("2342.5");
  await expect(hobbs).not.toHaveAttribute("aria-invalid");
  expect(await hobbs.evaluate((i: HTMLInputElement) => i.validity.valid)).toBe(
    true,
  );
});

test("retyping the whole number after a refused comma clears the refusal", async ({
  page,
}) => {
  const hobbs = await openFlightForm(page);
  await hobbs.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("2,");
  await expect(hobbs).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("2343");
  await expect(hobbs).toHaveValue("2343");
  await expect(hobbs).not.toHaveAttribute("aria-invalid");
  expect(
    await hobbs.evaluate((i: HTMLInputElement) => i.validationMessage),
  ).toBe("");
});

test("digits added after a refused comma keep the refusal", async ({
  page,
}) => {
  const hobbs = await openFlightForm(page);
  await hobbs.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("12,");
  await page.keyboard.type("3");
  await expect(hobbs).toHaveValue("123");
  await expect(hobbs).toHaveAttribute("aria-invalid", "true");
  expect(
    await hobbs.evaluate((i: HTMLInputElement) => i.validationMessage),
  ).toBe(COMMA_MESSAGE);
});

test("deleting to a lone minus sign keeps the refusal, so -5 is not accepted unmarked", async ({
  page,
}) => {
  await page.goto("/aircraft");
  await page.getByRole("button", { name: "Add aircraft", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add aircraft" });
  const adjustment = dialog.getByLabel("Total time adjustment (hours)", {
    exact: false,
  });
  await adjustment.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("-1,");
  await expect(adjustment).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Backspace");
  await expect(adjustment).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.type("5");
  await expect(adjustment).toHaveValue("-5");
  await expect(adjustment).toHaveAttribute("aria-invalid", "true");
  expect(
    await adjustment.evaluate((i: HTMLInputElement) => i.validationMessage),
  ).toBe(COMMA_MESSAGE);
});

test("a pasted comma or exponent is refused in a number field", async ({
  page,
}) => {
  const hobbs = await openFlightForm(page);
  await hobbs.focus();
  await page.keyboard.insertText("2342,5");
  await expect(hobbs).toHaveValue("");
  await expect(hobbs).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.insertText("1e5");
  expect(
    await hobbs.evaluate((i: HTMLInputElement) => i.validationMessage),
  ).toBe("Type the number in plain digits, as in 2342.5.");
  // A grouped number keeps its value: the decimal point clears the mark.
  await hobbs.pressSequentially("2,342.5");
  await expect(hobbs).toHaveValue("2342.5");
  await expect(hobbs).not.toHaveAttribute("aria-invalid");
});

test("a money field refuses 45,50 instead of saving $4,550.00", async ({
  page,
}) => {
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Default labor rate" });
  await section
    .getByRole("button", { name: "Change rate", exact: true })
    .click();
  const rate = section.getByLabel("Rate per hour (USD)");
  const save = section.getByRole("button", { name: "Save", exact: true });
  await rate.fill("45,50");
  await save.click();
  await expect(section.getByRole("alert")).toHaveText(COMMA_MESSAGE);
  await rate.fill("1,045.50");
  await save.click();
  await expect(section.getByRole("alert")).toHaveCount(0);
  await expect(section).toContainText("$1,045.50");
});

test("a PO quantity can be emptied, shows what was typed and refuses -5", async ({
  page,
}) => {
  const dialog = await openNewPurchaseOrder(page);
  const quantity = dialog.getByLabel("Part 1 quantity", { exact: true });
  await quantity.fill("");
  await expect(quantity).toHaveValue("");
  await quantity.pressSequentially("12");
  await expect(quantity).toHaveValue("12");
  await retype(quantity, "-5");
  await expect(quantity).toHaveValue("-5");
  expect(await rangeRefusal(quantity)).toEqual({
    underflow: true,
    message: expect.stringMatching(/\S/),
  });
});

test("a PO unit cost and shipping cost can be emptied and retyped", async ({
  page,
}) => {
  const dialog = await openNewPurchaseOrder(page);
  for (const label of ["Part 1 unit cost", "Shipping cost"]) {
    const cost = dialog.getByLabel(label, { exact: true });
    await cost.fill("");
    await expect(cost).toHaveValue("");
    await cost.pressSequentially("7.25");
    await expect(cost).toHaveValue("7.25");
    await retype(cost, "-5");
    await expect(cost).toHaveValue("-5");
    expect((await rangeRefusal(cost)).underflow).toBe(true);
  }
});

test("a parts request quantity can be emptied and retyped", async ({
  page,
}) => {
  await page.goto("/parts-requests");
  await page.getByRole("button", { name: "New request", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "New parts / repair request",
  });
  const quantity = dialog.getByLabel("Quantity", { exact: true });
  await retype(quantity, "12");
  await expect(quantity).toHaveValue("12");
  await retype(quantity, "-5");
  await expect(quantity).toHaveValue("-5");
  expect((await rangeRefusal(quantity)).underflow).toBe(true);
});

async function openNewPurchaseOrder(page: Page) {
  await page.goto("/purchase-orders");
  await page.getByRole("button", { name: "New PO", exact: true }).click();
  return page.getByRole("dialog", { name: "New purchase order", exact: true });
}

async function retype(field: Locator, text: string) {
  await field.fill("");
  await field.pressSequentially(text);
}

// The browser refuses to submit a field under its minimum and shows this
// message beside it.
function rangeRefusal(field: Locator) {
  return field.evaluate((i: HTMLInputElement) => ({
    underflow: i.validity.rangeUnderflow,
    message: i.validationMessage,
  }));
}

async function openFlightForm(page: Page) {
  await logFlightButton(page).click();
  return page.getByLabel("Ending Hobbs *", { exact: true });
}
