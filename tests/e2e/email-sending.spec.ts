/**
 * Responsibility: Pins Settings → System → Email sending in the demo: shown,
 *   reachable by its anchor, and disabled with the reason; and Deployment
 *   status sending administrators to it for alert email.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * The demo never stores API keys, so saving, testing and turning off a key
 * are pinned in src/components/EmailSendingSettings.test.ts and
 * convex/emailSettings.test.ts.
 */
import { test, expect, type Page } from "@playwright/test";

test("Email sending is shown under System but disabled in the demo, with the reason", async ({
  page,
}) => {
  await openDemo(page, "/settings#email-sending");
  const block = page.locator("#email-sending");
  await expect(
    block.getByRole("heading", { level: 3, name: "Email sending" }),
  ).toBeInViewport();
  await expect(block).toContainText("Not set up");
  await expect(block).toContainText(
    "Alert email is off. Nobody gets alert email until a key is entered here.",
  );
  await expect(block).toContainText(
    "Not available in the demo: keys and accounts are saved only on a live deployment.",
  );
  await expect(
    block.getByRole("button", { name: "Update email sending" }),
  ).toBeDisabled();
  await expect(
    block.getByRole("button", { name: "Turn off email" }),
  ).toHaveCount(0);
  await expect(
    block.getByRole("button", { name: "Send test email" }),
  ).toHaveCount(0);
});

test("Deployment status sends administrators to Email sending for alert email", async ({
  page,
}) => {
  await openDemo(page, "/settings#system");
  await expect(
    page
      .locator("#system")
      .getByText(
        "Alert email is set under Email sending below. Alerts on devices and error reporting are set when your install is deployed; ask your vendor.",
      ),
  ).toBeVisible();
});

async function openDemo(page: Page, path: string) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(path);
}
