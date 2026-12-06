/**
 * Responsibility: Pins that the page header's band never hides what sits
 *   above the header in the main area: the demo banner and a workspace error.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * The band is painted by the header's ::before from far above the header and
 * takes no pointer events, so a hidden notice still answers elementFromPoint.
 * The spec turns pointer events on for the band, so a hit test follows paint
 * order and lands on the header wherever the band covers the notice.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

const SIZES = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];
const WORKSPACE_ERROR = "Could not save the entry. Try again.";

for (const size of SIZES) {
  test(`the band leaves notices above the header visible (${size.name})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
    await page.goto("/");
    await expect(page.locator(".ds-page-header").first()).toBeVisible();
    await page.addStyleTag({
      content: ".ds-page-header::before { pointer-events: auto !important; }",
    });
    await addWorkspaceError(page);

    await expectPainted(page.locator("main > .demo-banner"));
    await expectPainted(
      page.getByRole("alert").filter({ hasText: WORKSPACE_ERROR }),
    );
  });
}

// The workspace shows its error as this paragraph, between the notices and
// the screen (App.tsx); the demo has no failing save to raise a real one.
async function addWorkspaceError(page: Page) {
  await page.evaluate((text) => {
    const error = document.createElement("p");
    error.className = "error";
    error.setAttribute("role", "alert");
    error.textContent = text;
    document.querySelector("main > .demo-banner")?.after(error);
  }, WORKSPACE_ERROR);
}

async function expectPainted(notice: Locator) {
  await expect(notice).toBeVisible();
  const onTop = await notice.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    return hit !== null && element.contains(hit);
  });
  expect(onTop).toBe(true);
}
