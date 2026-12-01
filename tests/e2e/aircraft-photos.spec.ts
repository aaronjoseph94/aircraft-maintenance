/**
 * Responsibility: Pins an aircraft photo: added from the aircraft editor,
 *   shown on the dashboard across a reload, and removable.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/samplePhoto.
 */
import { test, expect } from "@playwright/test";
import { SAMPLE_PHOTO_PATH } from "../fixtures/samplePhoto";

test("aircraft photo persists on dashboard and can be removed", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await page.getByRole("link", { name: "Aircraft", exact: true }).click();
  const row = page
    .getByRole("list", { name: "Aircraft", exact: true })
    .getByRole("listitem")
    .filter({ hasText: "N206DF" });
  await row.getByRole("button", { name: "Edit aircraft", exact: true }).click();
  await page
    .getByRole("region", { name: "Aircraft photo", exact: true })
    .locator("input[type=file]")
    .setInputFiles(SAMPLE_PHOTO_PATH);
  await expect(
    page.getByRole("img", { name: "N206DF photo preview", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page.goto("/");
  await expect(
    page.getByRole("img", { name: "N206DF aircraft", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("img", { name: "N206DF aircraft", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Aircraft", exact: true }).click();
  await row.getByRole("button", { name: "Edit aircraft", exact: true }).click();
  await page.getByRole("button", { name: "Remove photo", exact: true }).click();
  await expect(
    page.getByRole("img", { name: "N206DF photo preview", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page.goto("/");
  await expect(
    page.getByRole("img", { name: "N206DF aircraft", exact: true }),
  ).toHaveCount(0);
});
