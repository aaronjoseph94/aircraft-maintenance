/**
 * Responsibility: Pins manuals kept on this device: kept per deployment and
 *   user, opened offline from the library and an inspection reference,
 *   removed from the viewer, cleared on sign-out, and a failed download
 *   explained in words the user can act on.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, jspdf.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { jsPDF } from "jspdf";
import { openAccount, openScreen } from "../fixtures/shell";

// The narrowest phone the app supports, and the most lines the chip's
// warning may take there: it drops below the counts instead of squeezing.
const NARROWEST_PHONE = 320;
const MOST_WARNING_LINES = 2;

test("keeps a manual on this device and opens it offline from the library and an inspection reference", async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  await openDemo(page);
  const { row, uuid } = await uploadManual(page, "Hangar maintenance manual");
  // Forget the PDF viewer files the upload check cached, as on a device that
  // never opened a manual: keeping one must cache them for offline use.
  await page.evaluate(() => caches.delete("on-demand-documents"));
  await page.reload();
  const summary = page.getByRole("region", { name: "Manuals on this device" });
  await expect(summary).toContainText("None kept yet");
  // A chip at the end of the search bar, not a card of its own.
  const search = await page
    .getByLabel("Search manuals", { exact: true })
    .boundingBox();
  const chip = await summary.boundingBox();
  expect(chip!.x).toBeGreaterThan(search!.x + search!.width);
  expect(Math.abs(chip!.y - search!.y)).toBeLessThan(search!.height);

  await row.getByRole("button", { name: "Keep on this device" }).click();
  await expect(row.getByText("On this device", { exact: true })).toBeVisible();
  await expect(
    row.getByRole("button", { name: "Remove from this device" }),
  ).toBeVisible();
  await expect(summary).toContainText(/1 manual · \d+\.\d MB used/);
  await expect(summary).toContainText(/left/);
  // Stored per deployment and user, keyed by the manual's UUID.
  const entries = await keptEntries(page);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toContain('["demo","demo-admin"]');
  expect(entries[0]).toContain(uuid);
  expect(entries[0]).not.toContain("blob:");

  await openScreen(page, "Inspections");
  await page
    .getByRole("row")
    .filter({ hasText: "100-hour inspection" })
    .first()
    .getByRole("button", { name: "Details", exact: true })
    .click();
  const editor = page.getByRole("dialog");
  await editor
    .getByLabel("Reference library manual", { exact: true })
    .selectOption({ label: "Hangar maintenance manual · Rev 4" });
  await editor.getByLabel("Manual section", { exact: true }).fill("5-12-02");
  await editor.getByLabel("PDF page number", { exact: true }).fill("2");
  await editor
    .getByRole("button", { name: "Save inspection", exact: true })
    .click();
  await expect(editor).not.toBeVisible();

  // From here on only the copy kept on this device can open the manual.
  await deleteDemoManualFile(page, uuid);

  await context.setOffline(true);
  await page.reload();
  await openScreen(page, "Reference library");
  await expect(row.getByText("On this device", { exact: true })).toBeVisible();
  await row.getByRole("link", { name: "Open manual", exact: true }).click();
  await expect(page.locator(".pdf-reader canvas")).toHaveAttribute(
    "aria-label",
    "Hangar maintenance manual — PDF page 1",
  );
  const panel = page.getByRole("region", { name: "This device" });
  await expect(panel).toContainText("Opened from this device");

  await openScreen(page, "Inspections");
  await page
    .getByRole("link", { name: /Hangar maintenance manual.*PDF page 2/ })
    .click();
  const viewer = page.getByRole("dialog", {
    name: "Manual reference",
    exact: true,
  });
  await expect(viewer.locator(".pdf-reader canvas")).toHaveAttribute(
    "aria-label",
    "Hangar maintenance manual — PDF page 2",
  );

  await viewer
    .getByRole("button", { name: "Remove from this device", exact: true })
    .click();
  await expect(
    viewer
      .getByRole("region", { name: "This device" })
      .getByText("On this device", { exact: true }),
  ).toHaveCount(0);
  // Keeping a manual downloads it, which needs the connection that is off.
  await expect(
    viewer.getByRole("button", { name: "Keep on this device" }),
  ).toBeDisabled();
  expect(await keptEntries(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await openScreen(page, "Reference library");
  await expect(
    row.getByRole("button", { name: "Keep on this device" }),
  ).toBeVisible();
  await expect(summary).toContainText("None kept yet");
  await row.getByRole("link", { name: "Open manual", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Manual file is unavailable in this browser.",
  );
  await context.setOffline(false);
});

test("keeps a manual from the viewer and removes kept manuals on sign-out", async ({
  page,
}) => {
  await openDemo(page);
  const { row } = await uploadManual(page, "Sign-out manual");
  await row.getByRole("link", { name: "Open manual", exact: true }).click();
  const panel = page.getByRole("region", { name: "This device" });
  await expect(panel.getByText("On this device", { exact: true })).toHaveCount(
    0,
  );
  // The device action follows Download PDF in the same row.
  const download = await page
    .getByRole("link", { name: "Download PDF", exact: true })
    .boundingBox();
  const keep = await panel
    .getByRole("button", { name: /^Keep on this device · / })
    .boundingBox();
  expect(keep!.x).toBeGreaterThan(download!.x + download!.width);
  expect(Math.abs(keep!.y - download!.y)).toBeLessThan(download!.height);
  await panel
    .getByRole("button", { name: /^Keep on this device · \d+\.\d [MG]B$/ })
    .click();
  await expect(panel).toContainText("On this device");
  await expect(
    panel.getByRole("button", { name: "Remove from this device" }),
  ).toBeVisible();
  expect(await keptEntries(page)).toHaveLength(1);

  // Sign-out reloads the page and clears kept manuals, but not the library.
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    (await openAccount(page))
      .getByRole("button", { name: "Sign out", exact: true })
      .click(),
  ]);
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
  expect(await keptEntries(page)).toEqual([]);
  await openScreen(page, "Reference library");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Sign-out manual" })
      .getByRole("button", { name: "Keep on this device" }),
  ).toBeVisible();
});

test("the chip says in words that kept manuals may be cleared, and fits a phone", async ({
  page,
}) => {
  test.setTimeout(120000);
  const chip = await keepWithUnprotectedStorage(page, "Phone chip manual");
  await page.setViewportSize({ width: 390, height: 844 });
  const words = chip.getByText("May be cleared if storage runs low", {
    exact: true,
  });
  await expect(words).toBeVisible();
  const box = (await words.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test("the chip keeps its icon's size and its words whole on the narrowest phone with Larger text", async ({
  page,
}) => {
  test.setTimeout(120000);
  const chip = await keepWithUnprotectedStorage(page, "Narrow chip manual");
  await page.evaluate(() =>
    document.documentElement.classList.add("large-text"),
  );
  await page.setViewportSize({ width: 1440, height: 844 });
  const natural = await iconWidth(chip);
  await page.setViewportSize({ width: NARROWEST_PHONE, height: 844 });
  expect(await iconWidth(chip)).toBeGreaterThanOrEqual(natural - 0.5);
  // The icon never gives up width to the words, and no rule lets a word
  // break: these hold at every width, not only where the page reaches them.
  await expect(chip.locator("svg")).toHaveCSS("flex-shrink", "0");
  await expect(chip.locator(".manual-keep-warning")).toHaveCSS(
    "overflow-wrap",
    "normal",
  );
  const warning = await warningLayout(chip);
  expect(warning.cutWords).toEqual([]);
  expect(warning.lines).toBeLessThanOrEqual(MOST_WARNING_LINES);
  const box = (await chip.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(NARROWEST_PHONE);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(NARROWEST_PHONE);
});

test("says why an online manual did not download, not the browser's error", async ({
  page,
}) => {
  await openDemo(page);
  const { row } = await uploadManual(page, "Unreachable manual");
  // The browser's own wording when a file server drops a download.
  await page.evaluate(() => {
    window.fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
  });
  const lost =
    "The manual could not be downloaded because the connection to the file server was lost. Check the connection and try again.";
  await row.getByRole("link", { name: "Open manual", exact: true }).click();
  await expect(page.getByText(lost)).toBeVisible();
  await expect(page.getByText("Failed to fetch")).toHaveCount(0);
  const panel = page.getByRole("region", { name: "This device" });
  await panel.getByRole("button", { name: "Keep on this device" }).click();
  await expect(panel.getByRole("alert")).toHaveText(lost);
  expect(await keptEntries(page)).toEqual([]);
});

/** Opens the demo with the service worker controlling the page. */
/**
 * Keeps one manual in a plain browser tab, which will not promise to keep
 * the storage, so the library's chip carries its clean-up warning.
 *
 * @returns The chip, once it shows the warn tone.
 */
async function keepWithUnprotectedStorage(page: Page, title: string) {
  await page.addInitScript(() => {
    navigator.storage.persisted = async () => false;
    navigator.storage.persist = async () => false;
  });
  await openDemo(page);
  const { row } = await uploadManual(page, title);
  await row.getByRole("button", { name: "Keep on this device" }).click();
  await expect(row.getByText("On this device", { exact: true })).toBeVisible();
  const chip = page.getByRole("region", { name: "Manuals on this device" });
  await expect(chip).toHaveAttribute("data-tone", "warn");
  return chip;
}

/** The chip's icon width in pixels, as drawn. */
function iconWidth(chip: Locator): Promise<number> {
  return chip
    .locator("svg")
    .evaluate((icon) => icon.getBoundingClientRect().width);
}

/**
 * Where the chip's warning breaks: the lines it takes and the words a line
 * break cuts in two (a word's own text range spans more than one line).
 */
function warningLayout(chip: Locator) {
  return chip.locator(".manual-keep-warning").evaluate((warning) => {
    const text = warning.firstChild as Text;
    const tops = (range: Range) =>
      new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
    const whole = document.createRange();
    whole.selectNodeContents(warning);
    const cutWords: string[] = [];
    for (const word of text.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      if (tops(range).size > 1) cutWords.push(word[0]);
    }
    return { lines: tops(whole).size, cutWords };
  });
}

async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  const home = page.getByRole("heading", { name: "Fleet overview" });
  await expect(home).toBeVisible();
  // The service worker controls only pages loaded after it activates.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(home).toBeVisible();
}

/**
 * Uploads a three-page manual at Rev 4 through the Reference library.
 *
 * @returns The manual's library row and its uuid, read from the Open link.
 */
async function uploadManual(page: Page, title: string) {
  await openScreen(page, "Reference library");
  await page
    .getByRole("button", { name: "Upload manual", exact: true })
    .click();
  const upload = page.getByRole("dialog", {
    name: "Upload reference manual",
    exact: true,
  });
  await upload.getByLabel("Manual title", { exact: true }).fill(title);
  await upload
    .getByLabel("Revision / temporary revisions", { exact: true })
    .fill("Rev 4");
  await upload.getByLabel("PDF manual", { exact: true }).setInputFiles({
    name: "manual.pdf",
    mimeType: "application/pdf",
    buffer: manualPdf(title),
  });
  await upload
    .getByRole("button", { name: "Save manual", exact: true })
    .click();
  await expect(upload).not.toBeVisible();
  const row = page.getByRole("row").filter({ hasText: title });
  const href = await row
    .getByRole("link", { name: "Open manual", exact: true })
    .getAttribute("href");
  return { row, uuid: href!.split("?")[0].split("/").pop()! };
}

/** A three-page PDF whose pages read "<title> page <n>". */
function manualPdf(title: string) {
  const pdf = new jsPDF();
  for (let i = 1; i <= 3; i++) {
    if (i > 1) pdf.addPage();
    pdf.text(`${title} page ${i}`, 20, 30);
  }
  return Buffer.from(pdf.output("arraybuffer"));
}

/** `cache name → entry URL` for each manual kept on this device. */
async function keptEntries(page: Page) {
  return page.evaluate(async () => {
    const entries: string[] = [];
    const names = (await caches.keys()).filter((name) =>
      name.startsWith("mr-kept-manuals"),
    );
    for (const name of names) {
      const requests = await (await caches.open(name)).keys();
      entries.push(...requests.map((request) => `${name} → ${request.url}`));
    }
    return entries;
  });
}

/** Deletes the demo backend's own copy of the uploaded manual's file. */
async function deleteDemoManualFile(page: Page, uuid: string) {
  await page.evaluate(async (key) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mr-manuals-v1");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction("files", "readwrite");
    tx.objectStore("files").delete(key);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, "demo:" + uuid);
}
