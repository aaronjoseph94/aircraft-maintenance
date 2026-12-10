/**
 * Responsibility: Pins the organization's details in the browser: an
 *   administrator saves them under Settings → Organization and they survive
 *   a reload, a save that changes nothing says so, a save refused because
 *   another tab saved opens the review, About these records shows the owner
 *   preview and a retired-board member the identity without the contact, and
 *   the block is read-only offline; the saved name titles the page; a saved
 *   accent recolors the app at once, and on reload before first paint and
 *   with no other accent in between; its stale save opens the review; focus
 *   returns to the saved choice; an uploaded logo shows on the top bar at
 *   once and on reload, Remove returns to the name, and a logo that fails to
 *   load shows the name, never a broken image; a replaced logo is removed
 *   with a reason and listed as removed; a replaced default aircraft photo
 *   shows on the dashboard and the owner portal, Use the original returns
 *   the bundled one, and a photo that fails to load shows the bundled one.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * Two tabs share the demo's stored state, so one tab stands in for another
 * administrator.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { becomeRetiredBoardMember } from "../fixtures/demoRoles";
import { openAccount } from "../fixtures/shell";

const SETTINGS = "/settings#organization-details";
const LOOK = "/settings#organization-look";
// An existing PNG in the repository stands in for a customer's logo.
const LOGO_FILE = fileURLToPath(
  new URL("../../public/default-icons/icon-512.png", import.meta.url),
);
// A second PNG, so the first logo is replaced.
const OTHER_LOGO_FILE = fileURLToPath(
  new URL("../../public/default-icons/icon-192.png", import.meta.url),
);
const REMOVAL_WARNING =
  "Removing deletes the file here. Copies already on devices or in saved PDFs stay where they are.";
const REMOVAL_REASON = "Old mark, retired";
const BUNDLED_PHOTO = "/branding/aircraft.webp";
// The demo keeps an uploaded photo as a data URL; Chromium encodes WebP.
const DEMO_PHOTO = /^data:image\/webp;base64,/;
// The demo's install name: no organization is saved in these tests.
const DEMO_NAME = "Maintenance Records";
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
    page.getByRole("heading", { name: "This device", exact: true }),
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

test("About these records shows the owner preview and a retired-board member the organization's line and postal address, never its contact", async ({
  page,
}) => {
  await openDemo(page, SETTINGS);
  await saveSkyline(page);
  await page.goto("/");
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your aircraft", exact: true }),
  ).toBeVisible();
  await expectAboutOrganization(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Exit owner preview" }).click();
  await becomeRetiredBoardMember(page);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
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

// The block's own live region; the address fields have one of their own,
// and the Look block's image rows another.
function saveStatus(block: Locator): Locator {
  return block.locator(".set-live:not(.set-look-status)");
}

// The image rows' status; the repair keeps its own mounted beside it.
function imageStatus(block: Locator): Locator {
  return block.locator(".set-look-status:not(.set-look-repair *)");
}

async function uploadLogo(page: Page, file = LOGO_FILE) {
  const block = lookBlock(page);
  await block.getByLabel("Logo image").setInputFiles(file);
  await block.getByRole("button", { name: "Upload logo" }).click();
  await expect(imageStatus(block)).toHaveText("Logo saved.");
}

// The top bar's logo, checked to have loaded: a broken image has no width.
async function expectTopBarLogo(page: Page) {
  const logo = page.locator(".topbar-brand img");
  await expect(logo).toHaveAttribute("alt", DEMO_NAME);
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
}

async function expectTopBarName(page: Page) {
  const brand = page.locator(".topbar-brand .ds-wordmark");
  await expect(brand).toHaveText(DEMO_NAME);
  await expect(brand.locator("img")).toHaveCount(0);
}

// Replaces the demo's stored images with bytes no browser can draw, in both
// the full snapshot and the view the next load starts from.
async function breakStoredImages(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("mr-v1");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    for (const key of ["demo", "demo:all"]) {
      const store = db
        .transaction("snapshots", "readwrite")
        .objectStore("snapshots");
      const snapshot = await new Promise<{
        brandingFiles?: { url: string }[];
      }>((resolve) => {
        const read = store.get(key);
        read.onsuccess = () => resolve(read.result);
      });
      for (const file of snapshot.brandingFiles ?? [])
        file.url = "data:image/png;base64,iVBORw0KGgo=";
      await new Promise((resolve) => {
        store.put(snapshot, key).onsuccess = resolve;
      });
    }
    db.close();
  });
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

test("uploading a logo shows it on the top bar at once and on reload; Remove returns to the wordmark", async ({
  page,
}) => {
  await openDemo(page, LOOK);
  await expectTopBarName(page);
  await uploadLogo(page);
  await expectTopBarLogo(page);
  const block = lookBlock(page);
  await expect(block.getByRole("img", { name: DEMO_NAME })).toBeVisible();

  await page.reload();
  await expectTopBarLogo(page);

  await block.getByRole("button", { name: "Remove logo" }).click();
  await expect(imageStatus(block)).toHaveText("Logo removed.");
  await expectTopBarName(page);
});

test("replace a logo, remove the old one with a reason, and see it listed as removed with the warning text", async ({
  page,
}) => {
  await openDemo(page, LOOK);
  await uploadLogo(page);
  await uploadLogo(page, OTHER_LOGO_FILE);
  const replaced = lookBlock(page).getByRole("region", {
    name: "Replaced images",
  });
  await expect(replaced.getByText(REMOVAL_WARNING)).toBeVisible();
  await expect(replaced.getByText(/^Logo uploaded /)).toHaveCount(1);

  await replaced.getByLabel("Reason for removing").fill(REMOVAL_REASON);
  await replaced.getByRole("button", { name: "Remove image" }).click();

  await expect(replaced.getByRole("status")).toHaveText("Image removed.");
  await expect(replaced.getByText("No replaced images.")).toBeVisible();
  await expect(
    replaced.getByText(new RegExp(`^Logo removed .*: ${REMOVAL_REASON}$`)),
  ).toBeVisible();
  // The logo in use stays.
  await expectTopBarLogo(page);
  await page.reload();
  await expect(
    replaced.getByText(new RegExp(`^Logo removed .*: ${REMOVAL_REASON}$`)),
  ).toBeVisible();
});

test("a logo that fails to load shows the install's name, never a broken image", async ({
  page,
}) => {
  await openDemo(page, LOOK);
  await uploadLogo(page);
  await expectTopBarLogo(page);
  await breakStoredImages(page);
  await page.reload();
  await expect(
    lookBlock(page).getByRole("button", { name: "Remove logo" }),
  ).toBeVisible();
  await expectTopBarName(page);
});

test("icons upload on the chosen background, and the demo says it keeps the standard ones", async ({
  page,
}) => {
  await openDemo(page, LOOK);
  const block = lookBlock(page);
  await expect(
    block.getByText("The demo keeps the standard icons and sign-in screen."),
  ).toBeVisible();
  await block.getByLabel("Icon image").setInputFiles(LOGO_FILE);
  await block.getByRole("radio", { name: "Accent color" }).check();
  await block.getByRole("button", { name: "Upload icons" }).click();
  await expect(imageStatus(block)).toHaveText("Icons saved.");
  const icon = block.getByRole("img", { name: "The current icon" });
  await expect(icon).toHaveAttribute("src", /^data:image\/png;base64,/);
  await block.getByRole("button", { name: "Use the standard icons" }).click();
  await expect(imageStatus(block)).toHaveText("Standard icons restored.");
  await expect(icon).toHaveAttribute("src", "/icons/192.png");
});

function photoPreview(page: Page): Locator {
  return lookBlock(page)
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Default aircraft photo" }),
    })
    .locator("img");
}

async function uploadPhoto(page: Page) {
  const block = lookBlock(page);
  await block.getByLabel("Photo image").setInputFiles(LOGO_FILE);
  await block.getByRole("button", { name: "Upload photo" }).click();
  await expect(imageStatus(block)).toHaveText("Photo saved.");
}

// The first aircraft picture on the page, checked to have loaded: a broken
// image has no width.
async function expectAircraftArt(page: Page, src: string | RegExp) {
  const art = page.locator("img.ds-aircraft-art").first();
  await expect(art).toHaveAttribute("src", src);
  await art.scrollIntoViewIfNeeded();
  await expect
    .poll(() => art.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
}

test("replacing the default aircraft photo shows it on the dashboard and the owner portal; Use the original returns the bundled photo", async ({
  page,
}) => {
  await openDemo(page, LOOK);
  await expect(photoPreview(page)).toHaveAttribute("src", BUNDLED_PHOTO);
  await uploadPhoto(page);
  await expect(photoPreview(page)).toHaveAttribute("src", DEMO_PHOTO);

  await page.goto("/");
  await expectAircraftArt(page, DEMO_PHOTO);
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your aircraft", exact: true }),
  ).toBeVisible();
  await expectAircraftArt(page, DEMO_PHOTO);
  await page.getByRole("button", { name: "Exit owner preview" }).click();
  // Leaving the preview restores the administrator asynchronously; reloading
  // first can land on the owner's view, which has no Organization look.
  await expect(
    (await openAccount(page)).getByRole("button", {
      name: "Preview owner portal",
    }),
  ).toBeVisible();

  await page.goto(LOOK);
  const block = lookBlock(page);
  await block.getByRole("button", { name: "Use the original" }).click();
  await expect(imageStatus(block)).toHaveText("Original photo restored.");
  await expect(photoPreview(page)).toHaveAttribute("src", BUNDLED_PHOTO);
  await expect(
    block.getByRole("button", { name: "Use the original" }),
  ).toHaveCount(0);
});

test("a default aircraft photo that fails to load shows the bundled photo, never a broken image", async ({
  page,
}) => {
  await openDemo(page, LOOK);
  await uploadPhoto(page);
  await breakStoredImages(page);
  await page.reload();
  await expect(
    lookBlock(page).getByRole("button", { name: "Use the original" }),
  ).toBeVisible();
  await expect(photoPreview(page)).toHaveAttribute("src", BUNDLED_PHOTO);
  await page.goto("/");
  await expectAircraftArt(page, BUNDLED_PHOTO);
});
