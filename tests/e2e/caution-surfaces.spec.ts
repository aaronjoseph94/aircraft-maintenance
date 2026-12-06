/**
 * Responsibility: Pins the visible cues of caution surfaces in both themes:
 *   the gold edge of a caution notice, whose grey wash all but vanishes on
 *   the light sheet.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";

const THEMES = ["light", "dark"] as const;

for (const theme of THEMES) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => {
        sessionStorage.setItem("mr-demo", "true");
        localStorage.setItem("mr-theme", t);
      }, theme);
    });

    test("a caution notice carries the gold edge", async ({ page }) => {
      await page.goto("/admin");
      const notice = page.locator(".ds-notice.ds-tone-warn").first();
      await expect(notice).toBeVisible();
      const edge = await token(page, "--warn-line");
      expect(
        await notice.evaluate((el) => getComputedStyle(el).boxShadow),
      ).toBe(`${edge} 0px 0px 0px 1px inset`);
    });
  });
}

// A custom property as the page resolves it on the root element.
async function token(page: Page, name: string): Promise<string> {
  return page.evaluate((n) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, name);
}
