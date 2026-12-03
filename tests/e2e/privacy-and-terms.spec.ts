/**
 * Responsibility: Pins reading the privacy notice and terms of use in the
 *   browser: the demo's drafts under its notice at /privacy and /terms, the
 *   links from About these records and their underline, and the owner and
 *   board views reaching them.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * CI has no backend, so the signed-out pages are pinned in src/main.test.ts
 * and, against an empty local backend, in first-administrator.spec.ts.
 */
import { test, expect, type Page } from "@playwright/test";

const DEMO_NOTICE = "Demo: an install's administrator publishes its own.";
const DRAFT_LINE =
  "[[DRAFT: have this text reviewed by your lawyer, then delete this line]]";
const DRAFT_LABEL = "Draft wording, pending legal review";
const PAGES = [
  ["/privacy", "Privacy notice"],
  ["/terms", "Terms of use"],
] as const;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
});

test("the demo shows each template under its demo notice at /privacy and /terms", async ({
  page,
}) => {
  for (const [path, title] of PAGES) {
    await page.goto(path);
    await expectLegalPage(page, title);
    await expect(page.getByText(DEMO_NOTICE)).toBeVisible();
    await expect(page.getByText(DRAFT_LINE)).toBeVisible();
  }
  await page.goto("/privacy");
  await expect(page.getByText(DRAFT_LABEL)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Error reports" }),
  ).toBeVisible();
});

test("About these records links the privacy notice and the terms of use", async ({
  page,
}) => {
  for (const [path, title] of PAGES) {
    await page.goto("/about");
    const section = page.getByRole("region", { name: "Privacy and terms" });
    await expect(section).toContainText(`${title} · Not published yet`);
    const link = section.getByRole("link", { name: title });
    // Links take the text's colour, so the underline is their only cue.
    await expect(link).toHaveCSS("text-decoration-line", "underline");
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expectLegalPage(page, title);
  }
});

test("the owner view reaches the privacy notice from About these records", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Preview owner portal" }).click();
  await expect(
    page.getByRole("heading", { name: "Your aircraft", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "About these records" })
    .click();
  await page
    .getByRole("region", { name: "Privacy and terms" })
    .getByRole("link", { name: "Privacy notice" })
    .click();
  await expectLegalPage(page, "Privacy notice");
  await expect(page.locator(".topbar-title")).toHaveText("Privacy notice");
});

test("the board view reaches the terms of use from About these records", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Preview board view" }).click();
  await expect(
    page.getByRole("heading", { name: "Fleet summary" }),
  ).toBeVisible();
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "About these records" })
    .click();
  await page
    .getByRole("region", { name: "Privacy and terms" })
    .getByRole("link", { name: "Terms of use" })
    .click();
  await expectLegalPage(page, "Terms of use");
  await expect(page.locator(".topbar-title")).toHaveText("Terms of use");
});

async function expectLegalPage(page: Page, title: string) {
  await expect(
    page.getByRole("heading", { level: 1, name: title, exact: true }),
  ).toBeVisible();
}
