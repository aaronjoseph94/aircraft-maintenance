/**
 * Responsibility: Pins inventory labels and tags: the QR code decodes to the
 *   item's link, the label prints on one 2 × 1.25 in page, a tag naming the
 *   longest organization or filled in full prints on one label with its
 *   records time zone line, the link opens the item, and a localhost address
 *   or a missing item is refused.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, sharp, jsqr, pdfjs-dist, tests/fixtures
 *   (requiredParts, workOrders, demoOrganization, organizationMaximums),
 *   src/domain/model (types).
 */
import {
  test,
  expect,
  type BrowserContext,
  type FrameLocator,
  type Locator,
  type Page,
} from "@playwright/test";
import sharp from "sharp";
import jsQR from "jsqr";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { partsFixture } from "../fixtures/requiredParts";
import { workOrderComponent } from "../fixtures/workOrders";
import { saveDemoOrganization } from "../fixtures/demoOrganization";
import {
  MAX_CERTIFICATE,
  MAX_NAME,
  WIDE_NAME,
} from "../fixtures/organizationMaximums";
import type { Snapshot } from "../../src/domain/model";

const QR_SITE = "https://stock.example.test";
const PRINT_PREVIEW = 'iframe[title="Print preview"]';
// The default label is 2 in wide and 1.25 in long, at 72 PDF points an inch.
const LABEL_WIDTH_PT = 144;
const LABEL_HEIGHT_PT = 90;
// A full removal tag as a mechanic would fill it in, each field one line.
const FULL_TAG = {
  Description: "Propeller governor assembly",
  Manufacturer: "Woodward Governor Company",
  "Reference / PO No.": "WO-2026-00417",
  Position: "Left engine",
  Condition: "Unserviceable",
  "Removed by": "Maria Gonzalez-Whitfield",
  "Mechanic / A&P No.": "A&P 3456789 IA",
  "Tag No.": "RT-2026-00042",
};
// The tag company's reserved box: three 6 pt lines (19.8 pt), in CSS pixels.
const COMPANY_BOX_PX = (19.8 * 4) / 3;
// A company typed into Tag details that wraps past the reserved box.
const LONG_COMPANY = `${MAX_NAME}, Eastern Region Maintenance and Records Office, Hangar 4, Building 1200, Wichita`;
// Tag densities, each the roomiest that fits: a full tag keeps the roomy 7 pt
// rows from 4 in as before, and a three-line reason at 4 in overflows tight
// 7 pt rows, so it prints at 6.5 pt.
const ROOMY = { textPt: 7, roomy: true };
const FLOOR = { textPt: 6, roomy: false };
const REASON_AT_4_IN = { textPt: 6.5, roomy: false };
// Wraps to three lines in the tag's 7 pt field text.
const THREE_LINE_REASON =
  "Metal on the chip detector at the 100-hour inspection; removed for teardown and oil analysis.";

test("prints two-inch labels and tags with decodable item links, including installed components", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/inventory");
  await expect(
    page.getByRole("heading", { name: "Inventory", exact: true }),
  ).toBeVisible();
  const fixture = partsFixture();
  fixture.management!.push(workOrderComponent());
  await storeManagement(page, fixture.management);
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "FILTER-1" });
  await expect(
    row.getByRole("button", { name: "Print Tag", exact: true }),
  ).toHaveCount(0);
  await row.getByRole("button", { name: "Print Label", exact: true }).click();
  const label = page.getByRole("dialog", { name: "Print Label", exact: true });
  await expect(printButton(label)).toBeDisabled();
  await label.getByLabel("QR website address").fill(QR_SITE);
  await expect(printButton(label)).toBeEnabled();
  const frame = page.frameLocator(PRINT_PREVIEW);
  await expect(frame.getByText("FILTER-1", { exact: true })).toBeVisible();
  await expect(frame.getByText("SERIAL NO.", { exact: true })).toHaveCount(0);
  const decoded = await decodeQr(frame);
  expect(decoded?.data).toBe(
    `${QR_SITE}/inventory?item=parts-stock&program=demo-program`,
  );
  const preview = await page.locator(PRINT_PREVIEW).getAttribute("srcdoc");
  const sheet = await printToPdf(context, preview!);
  expect(sheet.pages).toBe(1);
  expect(sheet.width).toBeCloseTo(LABEL_WIDTH_PT, 0);
  expect(sheet.height).toBeCloseTo(LABEL_HEIGHT_PT, 0);
  // Stands in for the browser's print dialog, which would block the test.
  await frame.locator("body").evaluate(() => {
    window.print = () => {
      document.body.dataset.printed = "yes";
    };
  });
  await printButton(label).click();
  await expect(frame.locator("body")).toHaveAttribute("data-printed", "yes");
  await label
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  const target = new URL(decoded!.data);
  await page.goto(target.pathname + target.search);
  await expect(
    page
      .getByRole("dialog", { name: "Stock item", exact: true })
      .getByLabel("Part number", { exact: true }),
  ).toHaveValue("FILTER-1");
  await page
    .getByRole("dialog", { name: "Stock item", exact: true })
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await expect(page).toHaveURL(/\/inventory$/);
  await page.goto("/inventory?item=engine&program=demo-program");
  const details = page.getByRole("dialog", { name: "Stock item", exact: true });
  await expect(
    details.getByLabel("Serial number", { exact: true }),
  ).toHaveValue("SN");
  await details.getByRole("button", { name: "Print Tag", exact: true }).click();
  const tag = page.getByRole("dialog", { name: "Print Tag", exact: true });
  await expect(tag.getByLabel("QR website address")).toHaveValue(QR_SITE);
  await expect(printButton(tag)).toBeEnabled();
  await expect(frame.locator("h1")).toContainText("PARTS REMOVAL");
  await expect(frame.getByText("SN", { exact: true })).toBeVisible();
  await expect(
    frame.getByText("Records time zone: Eastern Time (America/New_York)", {
      exact: true,
    }),
  ).toBeVisible();
  await tag.getByRole("button", { name: "Close dialog", exact: true }).click();
  await details
    .getByRole("button", { name: "Print Label", exact: true })
    .click();
  await expect(printButton(label)).toBeEnabled();
  await expect(frame.getByText("SERIAL NO.", { exact: true })).toBeVisible();
  await expect(frame.getByText("SN", { exact: true })).toBeVisible();
  await label.getByLabel("Sticker length (inches)").fill("1");
  await expect(printButton(label)).toBeEnabled();
  // A phone scanning the label cannot open this device's localhost.
  await label.getByLabel("QR website address").fill("http://localhost:5173");
  await expect(printButton(label)).toBeDisabled();
  await page.goto("/inventory?item=missing&program=demo-program");
  await expect(
    page.getByText("This inventory item is not available", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("prints a removal tag naming the longest organization on one label", async ({
  page,
  context,
}) => {
  await saveDemoOrganization(page, MAX_NAME, MAX_CERTIFICATE);
  await page.goto("/inventory");
  const fixture = partsFixture();
  fixture.management!.push(workOrderComponent());
  await storeManagement(page, fixture.management);
  await page.reload();
  await page.goto("/inventory?item=engine&program=demo-program");
  await page
    .getByRole("dialog", { name: "Stock item", exact: true })
    .getByRole("button", { name: "Print Tag", exact: true })
    .click();
  const tag = page.getByRole("dialog", { name: "Print Tag", exact: true });
  await tag.getByLabel("QR website address").fill(QR_SITE);
  const frame = page.frameLocator(PRINT_PREVIEW);
  await expect(frame.getByText(MAX_NAME, { exact: true })).toBeVisible();
  await expectOneLabel(page, context, tag, [3.5, 4, 6]);
  await tag.getByText("Tag details", { exact: true }).click();
  await tag.getByLabel("Company / Flight Program").fill(WIDE_NAME);
  await expect(frame.getByText(WIDE_NAME, { exact: true })).toBeVisible();
  await expectOneLabel(page, context, tag, [3.5, 4, 6]);
  await tag.getByLabel("Company / Flight Program").fill(LONG_COMPANY);
  await expect(frame.getByText(LONG_COMPANY, { exact: true })).toBeVisible();
  await expectOneLabel(page, context, tag, [4, 6]);
  const company = frame.getByText(LONG_COMPANY, { exact: true });
  const companyBox = await company.boundingBox();
  expect(companyBox!.height).toBeGreaterThan(COMPANY_BOX_PX);
});

test("prints a full removal tag on one label, and a three-line reason from 4 in", async ({
  page,
  context,
}) => {
  await saveDemoOrganization(page, MAX_NAME, MAX_CERTIFICATE);
  await page.goto("/inventory");
  const fixture = partsFixture();
  fixture.management!.push(workOrderComponent());
  await storeManagement(page, fixture.management);
  await page.reload();
  await page.goto("/inventory?item=engine&program=demo-program");
  await page
    .getByRole("dialog", { name: "Stock item", exact: true })
    .getByRole("button", { name: "Print Tag", exact: true })
    .click();
  const tag = page.getByRole("dialog", { name: "Print Tag", exact: true });
  await tag.getByLabel("QR website address").fill(QR_SITE);
  await tag.getByText("Tag details", { exact: true }).click();
  for (const [label, text] of Object.entries(FULL_TAG))
    await tag.getByLabel(label, { exact: true }).fill(text);
  const frame = page.frameLocator(PRINT_PREVIEW);
  await expect(frame.getByText(FULL_TAG["Tag No."])).toBeVisible();
  const full = await expectOneLabel(page, context, tag, [3.5, 4, 6]);
  expect(full).toEqual([FLOOR, ROOMY, ROOMY]);
  await tag.getByLabel("Reason", { exact: true }).fill(THREE_LINE_REASON);
  await expect(frame.getByText(THREE_LINE_REASON)).toBeVisible();
  const reason = await expectOneLabel(page, context, tag, [4, 6]);
  expect(reason).toEqual([REASON_AT_4_IN, ROOMY]);
  await tag.getByLabel("Sticker length (inches)").fill("3.5");
  await expect(
    tag.getByText("Content exceeds this sticker size"),
  ).toBeVisible();
  await expect(printButton(tag)).toBeDisabled();
});

/**
 * Checks each length prints on a single label, which the preview lets you
 * print, and returns the tag's field text size in points and whether its rows
 * keep the roomy minimum height, per length.
 */
async function expectOneLabel(
  page: Page,
  context: BrowserContext,
  tag: Locator,
  lengths: number[],
) {
  const densities = [];
  for (const inches of lengths) {
    await tag.getByLabel("Sticker length (inches)").fill(String(inches));
    const preview = page.locator(PRINT_PREVIEW);
    await expect(preview).toHaveAttribute(
      "srcdoc",
      new RegExp(`size:2in ${inches}in`),
    );
    // Enabled only once the preview has settled on a density that fits.
    await expect(printButton(tag), `${inches} in tag`).toBeEnabled();
    const sheet = await printToPdf(
      context,
      (await preview.getAttribute("srcdoc"))!,
    );
    expect(sheet.pages, `${inches} in tag`).toBe(1);
    densities.push(await tagDensity(page.frameLocator(PRINT_PREVIEW)));
  }
  return densities;
}

async function tagDensity(frame: FrameLocator) {
  return frame
    .locator(".tag .field")
    .first()
    .evaluate((row) => {
      const style = getComputedStyle(row);
      const textPx = parseFloat(getComputedStyle(row.parentElement!).fontSize);
      return {
        textPt: Math.round(textPx * 0.75 * 2) / 2,
        roomy: style.minHeight !== "0px",
      };
    });
}

/**
 * Replaces the management records in every snapshot on the device, so the
 * screen opens on them after a reload.
 */
async function storeManagement(page: Page, management: Snapshot["management"]) {
  await page.evaluate(async (records) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mr-v1");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction("snapshots", "readwrite");
    const cursor = tx.objectStore("snapshots").openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return;
      const s = entry.value;
      s.management = records;
      // The stored parts view is derived from management; dropping it makes
      // the app rebuild it from the seeded records.
      delete s.partsInventory;
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, management);
}

function printButton(dialog: Locator) {
  return dialog.getByRole("button", { name: "Print", exact: true });
}

/** Rasterizes the preview's QR code and decodes it, or null if unreadable. */
async function decodeQr(frame: FrameLocator) {
  const svg = await frame
    .locator("svg")
    .evaluate((el) => new XMLSerializer().serializeToString(el));
  const pixels = await sharp(Buffer.from(svg), { density: 300 })
    .resize(600, 600)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return jsQR(
    new Uint8ClampedArray(pixels.data),
    pixels.info.width,
    pixels.info.height,
  );
}

/** Prints the preview's HTML to PDF and measures its first page in points. */
async function printToPdf(context: BrowserContext, html: string) {
  const printPage = await context.newPage();
  await printPage.setContent(html);
  const pdf = await printPage.pdf({
    preferCSSPageSize: true,
    printBackground: true,
  });
  const pdfDocument = await getDocument({
    data: new Uint8Array(pdf),
    useSystemFonts: true,
  }).promise;
  const pdfPage = await pdfDocument.getPage(1);
  const sheet = {
    pages: pdfDocument.numPages,
    width: pdfPage.view[2],
    height: pdfPage.view[3],
  };
  await pdfDocument.cleanup();
  await printPage.close();
  return sheet;
}
