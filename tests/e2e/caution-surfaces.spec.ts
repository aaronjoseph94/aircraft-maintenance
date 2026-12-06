/**
 * Responsibility: Pins the visible cues of caution surfaces in both themes:
 *   the gold edge of a caution notice and a caution pill, whose grey wash
 *   all but vanishes on the light sheet, and the focus ring of the flight
 *   form's discrepancy box, drawn in the focus ring's colour.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/shell.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { logFlightButton } from "../fixtures/shell";

const THEMES = ["light", "dark"] as const;
// Where the demo shows each caution surface.
const GOLD_EDGED = [
  { surface: "notice", path: "/admin", selector: ".ds-notice.ds-tone-warn" },
  { surface: "pill", path: "/inspections", selector: ".ds-tone-warn.ds-pill" },
];

for (const theme of THEMES) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => {
        sessionStorage.setItem("mr-demo", "true");
        localStorage.setItem("mr-theme", t);
      }, theme);
    });

    for (const { surface, path, selector } of GOLD_EDGED)
      test(`a caution ${surface} carries the gold edge`, async ({ page }) => {
        await page.goto(path);
        const target = page.locator(selector).first();
        await expect(target).toBeVisible();
        const edge = await token(page, "--warn-line");
        expect(
          await target.evaluate((el) => getComputedStyle(el).boxShadow),
        ).toBe(`${edge} 0px 0px 0px 1px inset`);
      });

    test("the discrepancy box shows a focus ring in the focus colour", async ({
      page,
    }) => {
      await page.goto("/");
      await logFlightButton(page).click();
      const box = page
        .getByRole("dialog")
        .locator('textarea[name="discrepancy"]');
      await box.focus();
      const ring = await token(page, "--focus-ring");
      // The shadow eases in (flight.css), so wait for it to settle.
      await expect
        .poll(() => box.evaluate((el) => getComputedStyle(el).boxShadow))
        .toBe(`${ring} 0px 0px 0px 3px`);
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
