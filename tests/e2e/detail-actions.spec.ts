/**
 * Responsibility: Pins the aircraft detail's footer: the exports show on
 *   tablets and desktops with no "More" button, and fold behind "More" on
 *   phones.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";

const EXPORT = "Export status sheet";

for (const width of [1440, 768])
  test(`a ${width}px screen shows the exports without "More"`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const detail = await openDetail(page);
    await expect(detail.getByRole("button", { name: EXPORT })).toBeVisible();
    await expect(detail.getByRole("button", { name: "More" })).toBeHidden();
  });

test('a phone keeps the exports behind "More"', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const detail = await openDetail(page);
  const more = detail.getByRole("button", { name: "More" });
  await expect(more).toBeVisible();
  await expect(detail.getByRole("button", { name: EXPORT })).toBeHidden();
  await more.click();
  await expect(detail.getByRole("button", { name: EXPORT })).toBeVisible();
});

async function openDetail(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: "N206DF", exact: true }) })
    .getByRole("button", { name: /View aircraft/ })
    .click();
  const detail = page.getByRole("dialog", { name: "N206DF" });
  await expect(detail).toBeVisible();
  return detail;
}
