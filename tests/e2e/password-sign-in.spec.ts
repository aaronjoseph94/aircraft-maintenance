/**
 * Responsibility: Pins password as the only sign-in method: no Google or
 *   Microsoft buttons or address-borne sign-in notices, a Password block in
 *   My account whose change the demo refuses, and no sign-in methods dialog
 *   in Administration.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * Google and Microsoft sign-in were removed before launch (ADR-0015).
 */
import { test, expect, type Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const NEW_PASSWORD = "a long unusual phrase";

test("the signed-out screen offers no Google or Microsoft sign-in", async ({
  page,
}) => {
  await page.goto("/?signInError=account&signInProvider=google");
  await expect(
    page.getByRole("button", { name: /Explore the local demo/ }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/Google|Microsoft/)).toHaveCount(0);
});

test("My account offers a password change and no other sign-in method", async ({
  page,
}) => {
  await openDemo(page, "/settings#account");
  const account = page.getByRole("region", { name: "My account" });
  await expect(
    account.getByRole("heading", { level: 3, name: "Password", exact: true }),
  ).toBeVisible();
  await expect(
    account.getByText(/^You stay signed in on this device/),
  ).toBeVisible();
  await expect(account.getByText(/Google|Microsoft/)).toHaveCount(0);
});

test("the demo refuses a password change in the form, which stays open", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page, "/settings#account");
  const account = page.getByRole("region", { name: "My account" });
  const opener = account.getByRole("button", {
    name: "Change password",
    exact: true,
  });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Change password" });
  await expect(dialog.locator(":focus")).toHaveCount(1);
  await dialog.getByLabel("Current password").fill("demo-password-1");
  await dialog.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await dialog.getByLabel("Confirm new password").fill("a long unusual phrasE");
  await dialog.getByRole("button", { name: "Change password" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "The new passwords do not match.",
  );
  await dialog.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await dialog.getByRole("button", { name: "Change password" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "The local demo has no real accounts or passwords. Configure Convex to manage credentials.",
  );
  await expect(account.getByText(/^Password changed\./)).toHaveCount(0);
  await expect(dialog.getByRole("alert").getByRole("button")).toHaveCount(0);
});

test("the password dialog closes with Escape and gives focus back to its button", async ({
  page,
}) => {
  await openDemo(page, "/settings#account");
  const account = page.getByRole("region", { name: "My account" });
  const opener = account.getByRole("button", {
    name: "Change password",
    exact: true,
  });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Change password" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("Administration has no sign-in methods dialog, also on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page, "/admin");
  const row = page
    .locator(".list-row")
    .filter({ hasText: "alex@example.test" });
  await expect(
    row.getByRole("button", { name: "Reset password", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign-in methods", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

async function openDemo(page: Page, path: string) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(path);
}
