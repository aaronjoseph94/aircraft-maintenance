/**
 * Responsibility: Pins the Record history panel of the inspection dialogs in
 *   the demo: it starts folded, opens and closes from the keyboard and tells
 *   the accessibility tree whether it is open, and once opened a record with
 *   no change-log entries yet shows an empty state, not an error, and no
 *   Load older button.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";

/** One node of Chromium's accessibility tree, as far as the fold needs. */
interface AxNode {
  role?: { value: string };
  name?: { value: string };
  properties?: { name: string; value: { value: unknown } }[];
}

for (const button of ["Complete", "Details"])
  test(`an inspection's ${button} dialog shows an empty history as empty`, async ({
    page,
  }) => {
    await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
    await page.goto("/inspections");
    await page
      .getByRole("button", { name: button, exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    const history = dialog.locator("section", {
      has: page.getByRole("heading", { name: "Record history" }),
    });
    await expect(history.getByText("No recorded changes.")).toHaveCount(0);
    await history.getByText("Record history").click();
    await expect(history.getByText("No recorded changes.")).toBeVisible();
    await expect(history.getByRole("alert")).toHaveCount(0);
    await expect(history.getByText("History not found.")).toHaveCount(0);
    await expect(
      history.getByRole("button", { name: "Load older" }),
    ).toHaveCount(0);
  });

test("the Record history fold opens and closes from the keyboard and says whether it is open", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/inspections");
  await page
    .getByRole("button", { name: "Details", exact: true })
    .first()
    .click();
  const history = page.locator("section.record-history");
  const empty = history.getByText("No recorded changes.");
  await expect.poll(() => foldExpanded(page)).toBe(false);
  await expect(empty).toHaveCount(0);
  await history.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(empty).toBeVisible();
  await expect.poll(() => foldExpanded(page)).toBe(true);
  await page.keyboard.press("Space");
  await expect(empty).toHaveCount(0);
  await expect.poll(() => foldExpanded(page)).toBe(false);
});

/**
 * Whether the browser's accessibility tree reports the Record history fold as
 * expanded: the state a screen reader announces. Undefined when the fold is
 * not in the tree.
 */
async function foldExpanded(page: Page): Promise<boolean | undefined> {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
    nodes: AxNode[];
  };
  const fold = nodes.find(
    (n) =>
      n.role?.value === "DisclosureTriangle" &&
      n.name?.value === "Record history",
  );
  const state = fold?.properties?.find((p) => p.name === "expanded");
  return state?.value.value as boolean | undefined;
}
