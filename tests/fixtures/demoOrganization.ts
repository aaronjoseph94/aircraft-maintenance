/**
 * Responsibility: Saves the organization's name and certificate number in
 *   the demo's Settings, for specs that check what an export names.
 * Layer: Test. Fixture for the Playwright specs.
 * Dependencies: @playwright/test.
 */
import { expect, type Page } from "@playwright/test";

/**
 * Opens the demo, saves the organization details and waits for the saved
 * notice; the page is left on Settings.
 *
 * @param page - A fresh page.
 * @param name - The organization's name.
 * @param certificateNumber - Its operator certificate number.
 */
export async function saveDemoOrganization(
  page: Page,
  name: string,
  certificateNumber: string,
): Promise<void> {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/settings#organization-details");
  const details = page.locator("#organization-details");
  await details.getByLabel("Name", { exact: true }).fill(name);
  await details.getByLabel("Certificate number").fill(certificateNumber);
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(details.locator(".set-live")).toHaveText(
    "Organization details saved.",
  );
}
