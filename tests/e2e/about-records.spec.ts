/**
 * Responsibility: Pins the About these records page in the browser: the
 *   owner preview and a member of a retired board group reach it from the
 *   footer under its own title, an owner offline too, and Settings links it
 *   from My account.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";
import { becomeRetiredBoardMember } from "../fixtures/demoRoles";
import { openAccount } from "../fixtures/shell";

const TITLE = "About these records";

test("the owner preview reaches About these records from the footer, and Settings links it from My account", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/settings#account");
  await page
    .getByRole("navigation", { name: "Help pages" })
    .getByRole("link", { name: TITLE })
    .click();
  await expectAboutPage(page);

  // A preview keeps the current route, so it starts from the overview.
  await page.goto("/");
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal" })
    .click();
  await expectOwnerPortal(page);
  await openFromFooter(page);
});

// ADR-0026: a stored board group grants nothing, so its only member is
// signed in with no access, and the page every signed-in person may read
// still opens. The preview that used to stand in for the board is gone.
test("a member whose only group is a retired board group reaches About these records from the footer", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
  await becomeRetiredBoardMember(page);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
  await openFromFooter(page);
  const account = await openAccount(page);
  await expect(
    account.getByRole("button", { name: "Preview owner portal" }),
  ).toBeVisible();
  await expect(
    account.getByRole("button", { name: "Preview board view" }),
  ).toHaveCount(0);
});

test("an owner opens About these records offline, from the cached workspace", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal" })
    .click();
  await expectOwnerPortal(page);
  // The reload puts the page under the worker, whose cache serves the next
  // start and the page's code with no network at all.
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expectOwnerPortal(page);
  await openFromFooter(page);
});

async function expectOwnerPortal(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Your aircraft", exact: true }),
  ).toBeVisible();
}

async function openFromFooter(page: Page) {
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: TITLE })
    .click();
  await expectAboutPage(page);
}

async function expectAboutPage(page: Page) {
  await expect(page).toHaveURL(/\/about$/);
  await expect(
    page.getByRole("heading", { level: 1, name: TITLE, exact: true }),
  ).toBeVisible();
  // The screen is named in the document title; the top bar shows none.
  await expect(page).toHaveTitle(screenTitle(TITLE));
  await expect(page.getByRole("main")).toBeVisible();
}

// The document title the shell gives a screen: its name, then the install's.
function screenTitle(name: string) {
  return new RegExp(`^${name} · `);
}
