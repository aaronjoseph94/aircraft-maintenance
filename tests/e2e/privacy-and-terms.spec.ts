/**
 * Responsibility: Pins reading the privacy notice and terms of use in the
 *   browser: the demo's drafts under its notice at /privacy and /terms, the
 *   links from About these records and their underline, the owner view and
 *   a member of a retired board group reaching them, and the Settings editor
 *   in the demo.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * CI has no backend, so the signed-out pages are pinned in src/main.test.ts
 * and, against an empty local backend, in first-administrator.spec.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { becomeRetiredBoardMember } from "../fixtures/demoRoles";
import { openAccount } from "../fixtures/shell";

const DEMO_NOTICE = "Demo: an install's administrator publishes its own.";
const DRAFT_LINE =
  "[[DRAFT: have this text reviewed by your lawyer, then delete this line]]";
const DRAFT_LABEL = "Draft wording, pending legal review";
const DEMO_REASON =
  "Publishing needs the connected app. In the demo, an install's administrator publishes its own.";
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
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal" })
    .click();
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
  // The screen is named in the document title; the top bar shows none.
  await expect(page).toHaveTitle(screenTitle("Privacy notice"));
});

test("a member whose only group is a retired board group reaches the terms of use from About these records", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
  await becomeRetiredBoardMember(page);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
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
  // The screen is named in the document title; the top bar shows none.
  await expect(page).toHaveTitle(screenTitle("Terms of use"));
});

test("Settings → Organization → Privacy and terms opens the editor from the template, and Publish is disabled in the demo", async ({
  page,
}) => {
  await page.goto("/settings#privacy-and-terms");
  const block = page.locator("#privacy-and-terms");
  await expect(block).toContainText(
    "Not published (the shipped text is a draft)",
  );
  await block.getByRole("button", { name: "Edit privacy notice" }).click();
  const editor = page.getByRole("dialog", { name: "Edit privacy notice" });
  const text = editor.getByLabel("Privacy notice text");
  expect(await text.inputValue()).toMatch(/^\[\[DRAFT: have this text/);
  await expect(
    editor.getByText(/^Fill in or delete these before publishing: /),
  ).toBeVisible();
  await editor.getByLabel("What changed").fill("First version");
  await text.fill("Our notice. Write to mailto:dpo@skyline.example");
  await expect(editor.getByText(DEMO_REASON)).toBeVisible();
  await expect(
    editor.getByRole("button", { name: "Publish version 1" }),
  ).toBeDisabled();
  const preview = editor.getByRole("region", { name: "Preview" });
  await expect(
    preview.getByRole("link", { name: "mailto:dpo@skyline.example" }),
  ).toBeVisible();
  await expect(
    preview.getByRole("heading", { name: "Error reports" }),
  ).toBeVisible();
  // The draft stays on the device: reopening starts from it.
  await editor.getByRole("button", { name: "Close", exact: true }).click();
  await expect(block).toContainText("Unpublished draft on this device");
  await block.getByRole("button", { name: "Edit privacy notice" }).click();
  await expect(text).toHaveValue(
    "Our notice. Write to mailto:dpo@skyline.example",
  );
});

async function expectLegalPage(page: Page, title: string) {
  await expect(
    page.getByRole("heading", { level: 1, name: title, exact: true }),
  ).toBeVisible();
}

// The document title the shell gives a screen: its name, then the install's.
function screenTitle(name: string) {
  return new RegExp(`^${name} · `);
}
