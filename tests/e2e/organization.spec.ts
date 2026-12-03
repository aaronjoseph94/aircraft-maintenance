/**
 * Responsibility: Pins the organization's details in the browser: an
 *   administrator saves them under Settings → Organization and they survive
 *   a reload, a save that changes nothing says so, a save refused because
 *   another tab saved opens the review, About these records shows owner and
 *   board previews the identity without the contact, and the block is
 *   read-only offline; the saved name titles the page; a saved accent
 *   recolors the app at once, and on reload before first paint and with no
 *   other accent in between; its stale save opens the review; and focus
 *   returns to the saved choice.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * Two tabs share the demo's stored state, so one tab stands in for another
 * administrator.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

const SETTINGS = "/settings#organization-details";
const LOOK = "/settings#organization-look";
// #a21caf, the plum preset's light fill (src/domain/accentPalettes.ts).
const PLUM_FILL = "rgb(162, 28, 175)";
const LINE = "Skyline Aviation, certificate number SKY123";
const CONTACT = ["Pat Doe", "pat@skyline.example", "316 555 0100"];
const ADDRESS: [string, string][] = [
  ["Street address", "1 Hangar Way"],
  ["City", "Wichita"],
  ["State / province", "KS"],
  ["ZIP / postal code", "67209"],
  ["Country", "US"],
  ["Contact name", CONTACT[0]],
  ["Email", CONTACT[1]],
  ["Phone", CONTACT[2]],
];

test("an administrator saves the details, they survive a reload, and a save that changes nothing says so", async ({
  page,
}) => {
  await openDemo(page, SETTINGS);
  await expect(
    page.getByText("How the app looks and what it keeps on this device."),
  ).toBeVisible();
  const block = await saveSkyline(page);
  await page.reload();
  await expect(block.getByLabel("Name", { exact: true })).toHaveValue(
    "Skyline Aviation",
  );
  await expect(block.getByLabel("Address — Contact name")).toHaveValue(
    CONTACT[0],
  );
  await expect(block.getByText(/^Last saved by /)).toBeVisible();
  await block.getByRole("button", { name: "Save details" }).click();
  await expect(saveStatus(block)).toHaveText("No changes to save.");
});

test("About these records shows the owner and board previews the organization's line and postal address, never its contact", async ({
  page,
}) => {
  await openDemo(page, SETTINGS);
  await saveSkyline(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Preview owner portal" }).click();
  await expect(
    page.getByRole("heading", { name: "Your aircraft", exact: true }),
  ).toBeVisible();
  await expectAboutOrganization(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Exit owner preview" }).click();
  await page.getByRole("button", { name: "Preview board view" }).click();
  await expect(
    page.getByRole("heading", { name: "Fleet summary" }),
  ).toBeVisible();
  await expectAboutOrganization(page);
});

test("a save refused because another tab saved first opens the review, and Keep mine keeps both changes", async ({
  page,
  context,
}) => {
  await openDemo(page, SETTINGS);
  const block = await saveSkyline(page);
  const other = await context.newPage();
  await openDemo(other, SETTINGS);
  const otherBlock = detailsBlock(other);
  await otherBlock.getByLabel("Name", { exact: true }).fill("Skyline Air");
  await otherBlock.getByRole("button", { name: "Save details" }).click();
  await expect(saveStatus(otherBlock)).toHaveText(
    "Organization details saved.",
  );

  await block.getByLabel("Website").fill("skyline.example");
  await block.getByRole("button", { name: "Save details" }).click();
  const review = page.getByRole("dialog", {
    name: "Someone else changed this organization",
  });
  await expect(review.getByRole("cell", { name: "Skyline Air" })).toBeVisible();
  await review.getByRole("button", { name: "Keep mine" }).click();
  await expect(review).not.toBeVisible();
  await expect(saveStatus(block)).toHaveText("Organization details saved.");
  await expect(block.getByLabel("Name", { exact: true })).toHaveValue(
    "Skyline Air",
  );
  await expect(block.getByLabel("Website")).toHaveValue(
    "https://skyline.example",
  );
});

test("the Details block is read-only offline", async ({ page, context }) => {
  await openDemo(page, SETTINGS);
  const block = detailsBlock(page);
  await expect(block.getByLabel("Name", { exact: true })).toBeEnabled();
  await context.setOffline(true);
  await expect(block.getByText("Reconnect to change.")).toBeVisible();
  await expect(block.getByLabel("Name", { exact: true })).toBeDisabled();
  await expect(
    block.getByRole("button", { name: "Save details" }),
  ).toBeDisabled();
});

test("a saved name titles the page, and a saved accent recolors the app at once and before first paint on reload", async ({
  page,
}) => {
  await recordAccents(page);
  await openDemo(page, SETTINGS);
  await saveSkyline(page);
  await expect(page).toHaveTitle(/· Skyline Aviation$/);

  const block = lookBlock(page);
  await block.getByRole("radio", { name: "Plum" }).check();
  await expect(
    block.getByRole("img", { name: /^Preview of Plum/ }),
  ).toBeVisible();
  const save = block.getByRole("button", { name: "Save accent color" });
  await save.click();
  await expect(saveStatus(block)).toHaveText("Accent color saved.");
  await expect(block.getByRole("radio", { name: "Plum" })).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-accent", "plum");
  expect(await fillOf(save)).toBe(PLUM_FILL);

  await page.reload();
  await expect(block.getByRole("radio", { name: "Plum" })).toBeChecked();
  expect(await accentAtBody(page)).toBe("plum");
  expect(await fillOf(save)).toBe(PLUM_FILL);
  expect(new Set(await accentsPainted(page))).toEqual(new Set(["plum"]));
  await expect(page).toHaveTitle(/· Skyline Aviation$/);
});

test("an accent saved against an older version opens the review, and Keep mine saves it", async ({
  page,
  context,
}) => {
  await openDemo(page, LOOK);
  const block = lookBlock(page);
  await expect(block.getByRole("radio", { name: "Cobalt" })).toBeChecked();
  const other = await context.newPage();
  await openDemo(other, LOOK);
  const otherBlock = lookBlock(other);
  await otherBlock.getByRole("radio", { name: "Navy" }).check();
  await otherBlock.getByRole("button", { name: "Save accent color" }).click();
  await expect(saveStatus(otherBlock)).toHaveText("Accent color saved.");

  await block.getByRole("radio", { name: "Violet" }).check();
  await block.getByRole("button", { name: "Save accent color" }).click();
  const review = page.getByRole("dialog", {
    name: "Someone else changed this accent color",
  });
  await expect(review.getByRole("cell", { name: "Navy" })).toBeVisible();
  await review.getByRole("button", { name: "Keep mine" }).click();
  await expect(review).not.toBeVisible();
  await expect(saveStatus(block)).toHaveText("Accent color saved.");
  await expect(block.getByRole("radio", { name: "Violet" })).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-accent", "violet");
});

test("the Look block is read-only offline", async ({ page, context }) => {
  await openDemo(page, LOOK);
  const block = lookBlock(page);
  await expect(block.getByRole("radio", { name: "Plum" })).toBeEnabled();
  await context.setOffline(true);
  await expect(block.getByText("Reconnect to change.")).toBeVisible();
  await expect(block.getByRole("radio", { name: "Plum" })).toBeDisabled();
  await expect(
    block.getByRole("button", { name: "Save accent color" }),
  ).toBeDisabled();
});

async function openDemo(page: Page, path: string) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(path);
}

function lookBlock(page: Page): Locator {
  return page.locator("#organization-look");
}

function fillOf(button: Locator): Promise<string> {
  return button.evaluate((b) => getComputedStyle(b).backgroundColor);
}

// Records <html data-accent> when the parser inserts <body>, and every
// value it takes on this load: the app's module script runs only after
// parsing, so an accent it applies would paint at least one frame in the
// wrong colour, and a later one would flash.
async function recordAccents(page: Page) {
  await page.addInitScript(() => {
    const painted: string[] = [];
    Object.assign(window, { accentsPainted: painted });
    const atBody = new MutationObserver(() => {
      if (!document.body) return;
      sessionStorage.setItem("accent-at-body", accentNow());
      atBody.disconnect();
    });
    atBody.observe(document, { childList: true, subtree: true });
    // The swatches and the preview carry their own data-accent.
    new MutationObserver((records) => {
      for (const record of records)
        if (record.target === document.documentElement)
          painted.push(accentNow());
    }).observe(document, { attributeFilter: ["data-accent"], subtree: true });
    function accentNow() {
      return document.documentElement.getAttribute("data-accent") ?? "";
    }
  });
}

function accentAtBody(page: Page) {
  return page.evaluate(() => sessionStorage.getItem("accent-at-body"));
}

function accentsPainted(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (window as Window & { accentsPainted?: string[] }).accentsPainted ?? [],
  );
}

function detailsBlock(page: Page): Locator {
  return page.locator("#organization-details");
}

// The block's own live region; the address fields have one of their own.
function saveStatus(block: Locator): Locator {
  return block.locator(".set-live");
}

async function saveSkyline(page: Page): Promise<Locator> {
  const block = detailsBlock(page);
  await block.getByLabel("Name", { exact: true }).fill("Skyline Aviation");
  await block.getByLabel("Certificate number").fill("SKY123");
  for (const [field, text] of ADDRESS)
    await block.getByLabel(`Address — ${field}`).fill(text);
  await block.getByRole("button", { name: "Save details" }).click();
  await expect(saveStatus(block)).toHaveText("Organization details saved.");
  return block;
}

async function expectAboutOrganization(page: Page) {
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "About these records" })
    .click();
  const section = page.getByRole("region", { name: "Organization" });
  await expect(section.getByText(LINE)).toBeVisible();
  await expect(section).toContainText("1 Hangar Way");
  await expect(section).toContainText("Wichita, KS, 67209");
  for (const text of CONTACT)
    await expect(page.getByRole("main")).not.toContainText(text);
}
