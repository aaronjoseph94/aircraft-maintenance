/**
 * Responsibility: Pins how keyboard focus marks a text field, the search bar
 *   and a select: an accent border in both themes, and an outline in
 *   forced-colours mode, which drops the halo's box-shadow.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * Reduced motion is on throughout, so a computed border colour is its final
 * value rather than a point in the 0.12s colour transition.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

const THEMES = ["light", "dark"] as const;
// An upper bound on Tab presses, so a control Tab cannot reach fails the
// test instead of hanging it.
const TAB_LIMIT = 90;
const MIN_OUTLINE_PX = 2;
const NO_COLOUR = "rgba(0, 0, 0, 0)";

type StyleProperty =
  "borderTopColor" | "outlineStyle" | "outlineWidth" | "outlineColor";

for (const colorScheme of THEMES) {
  test(`a focused text field, search bar and select take the accent border in the ${colorScheme} theme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await openInventory(page);
    // Without this a failed theme switch would pass as a second light run.
    expect(
      await page.evaluate(() =>
        document.documentElement.classList.contains("dark"),
      ),
    ).toBe(colorScheme === "dark");
    const search = page.locator(".ds-search input");
    await expectAccentBorderOnFocus(page, search, page.locator(".ds-search"));
    const dialog = await openNewStockItem(page);
    const partNumber = dialog.getByLabel("Part number", { exact: true });
    await expectAccentBorderOnFocus(page, partNumber, partNumber);
    const category = dialog.getByLabel("Category", { exact: true });
    await expectAccentBorderOnFocus(page, category, category);
  });
}

test("a focused search bar and filter keep an outline in forced colours", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await openInventory(page);
  await expectOutlineOnFocus(
    page,
    page.locator(".ds-search input"),
    page.locator(".ds-search"),
  );
  await expectOutlineOnFocus(
    page,
    page.locator(".mx-select select"),
    page.locator(".mx-select"),
  );
});

async function openInventory(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/inventory");
  await expect(page.locator(".ds-search input")).toBeVisible();
}

/** Adds a storage location, then opens the New stock item dialog. */
async function openNewStockItem(page: Page) {
  await page.getByRole("button", { name: "New location", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Location name", { exact: true }).fill("Focus store");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page
    .getByRole("button", { name: "New stock item", exact: true })
    .click();
  return dialog;
}

/**
 * Tabs to `target` and expects `bordered`, the element that draws the
 * border, to change from its resting colour to the accent.
 */
async function expectAccentBorderOnFocus(
  page: Page,
  target: Locator,
  bordered: Locator,
) {
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  const resting = await computed(bordered, "borderTopColor");
  await tabTo(page, target);
  const accent = await tokenColour(page, "--field-focus-border");
  expect(accent).toBe(await tokenColour(page, "--blue"));
  expect(resting).not.toBe(accent);
  expect(await computed(bordered, "borderTopColor")).toBe(accent);
}

/** Tabs to `target` and expects `outlined` to gain a visible outline. */
async function expectOutlineOnFocus(
  page: Page,
  target: Locator,
  outlined: Locator,
) {
  expect(await computed(outlined, "outlineStyle")).toBe("none");
  await tabTo(page, target);
  expect(await computed(outlined, "outlineStyle")).toBe("solid");
  expect(
    parseFloat(await computed(outlined, "outlineWidth")),
  ).toBeGreaterThanOrEqual(MIN_OUTLINE_PX);
  expect(await computed(outlined, "outlineColor")).not.toBe(NO_COLOUR);
}

async function tabTo(page: Page, target: Locator) {
  for (let presses = 0; presses < TAB_LIMIT; presses++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab did not reach the control in ${TAB_LIMIT} presses`);
}

function computed(element: Locator, property: StyleProperty) {
  return element.evaluate((el, name) => getComputedStyle(el)[name], property);
}

/** A custom property's colour, as the browser writes a computed colour. */
function tokenColour(page: Page, token: string) {
  return page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}
