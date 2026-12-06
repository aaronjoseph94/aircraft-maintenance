/**
 * Responsibility: Pins purchase orders from an inspection's required parts:
 *   the shortage split across two vendors, then one PO issued, shipped,
 *   received in two parts, given documents and closed, with its history kept;
 *   and the PO PDF's buyer block, logo and records time zone footer.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, pdfjs-dist (legacy Node build), node:fs,
 *   node:url, tests/fixtures (requiredParts, savedAddress), src/domain
 *   (model, requiredParts types).
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { addSavedAddress } from "../fixtures/savedAddress";
import { partsFixture } from "../fixtures/requiredParts";
import type { Snapshot } from "../../src/domain/model";
import type { RequiredPart } from "../../src/domain/requiredParts";
import { openScreen } from "../fixtures/shell";

test("inspection vendor POs ship, receive once, attach documents and retain history", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/purchase-orders");
  await expect(
    page.getByRole("heading", { name: "Purchase orders", exact: true }),
  ).toBeVisible();
  const fixture = partsFixture();
  for (const location of fixture.management ?? []) {
    if (location.kind === "location")
      location.address = `${location.name} delivery address`;
  }
  await storeRequiredParts(page, fixture.management, [
    { locationUuid: "parts-location", stockUuid: "parts-stock", quantity: 6 },
  ]);
  await page.goto("/inspections");
  await page.reload();
  await page
    .getByRole("button", { name: "Create PO for parts", exact: true })
    .click();
  // Dialogs stack: the last is on top, the first is the PO's detail.
  const dialog = page.getByRole("dialog").last();
  await expect(
    dialog.getByLabel("Shipping address — Street address"),
  ).toHaveCount(0);
  await dialog
    .getByLabel("Part 1 inventory location")
    .selectOption("parts-location");
  await dialog.getByLabel("Part 1 stock item").selectOption("parts-stock");
  await dialog.getByLabel("Vendor", { exact: true }).fill("Tire Vendor A");
  await dialog.getByRole("button", { name: "Quick add", exact: true }).click();
  await addSavedAddress(
    page,
    dialog,
    "Shipping address",
    "Main receiving",
    "Main hangar delivery",
  );
  // 6 required, 2 in stock: 4 to order.
  await expect(
    dialog.getByLabel("Part 1 quantity", { exact: true }),
  ).toHaveValue("4");
  await dialog.getByLabel("Part 1 quantity", { exact: true }).fill("2");
  await dialog
    .getByRole("button", { name: "Split part 1 across vendors" })
    .click();
  await dialog.getByLabel("Part 2 quantity", { exact: true }).fill("2");
  await dialog
    .getByLabel("Part 2 vendor (optional override)")
    .fill("Tire Vendor B");
  await dialog.getByRole("button", { name: "Quick add", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Save draft PO", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await openScreen(page, "Purchase orders");
  await expect(vendorRow(page, "Tire Vendor A")).toBeVisible();
  await expect(vendorRow(page, "Tire Vendor B")).toBeVisible();
  await vendorRow(page, "Tire Vendor A").getByRole("button").click();
  const detail = page.getByRole("dialog").first();
  await detail.getByRole("button", { name: "Issue PO", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Finalize PO", exact: true })
    .click();
  await expect(detail.getByRole("heading").first()).toContainText("Issued");
  await detail
    .getByRole("button", { name: "Record shipment", exact: true })
    .click();
  await dialog.getByLabel("Carrier", { exact: true }).fill("UPS");
  await dialog.getByLabel("Tracking number").fill("TRACK-123");
  await dialog.getByLabel("FILTER-1 quantity shipped").fill("2");
  await dialog
    .getByRole("button", { name: "Save shipment", exact: true })
    .click();
  await expect(detail.getByRole("heading").first()).toContainText("Shipped");
  for (let i = 0; i < 2; i++) {
    await detail
      .getByRole("button", { name: "Receive parts", exact: true })
      .click();
    await dialog.getByLabel("Invoice number", { exact: true }).fill(`INV-${i}`);
    await dialog.getByLabel("FILTER-1 quantity received").fill("1");
    await dialog
      .getByRole("button", {
        name: "Confirm receipt into inventory",
        exact: true,
      })
      .click();
    await expect(detail.getByRole("heading").first()).toContainText(
      i === 0 ? "Partially received" : "Received",
    );
  }
  await detail.getByLabel("Attach files to").selectOption({ index: 1 });
  await detail.getByLabel("PO attachment", { exact: true }).setInputFiles({
    name: "invoice.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\nTest"),
  });
  await expect(
    detail.getByRole("link", { name: "invoice.pdf", exact: true }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await detail
    .getByRole("button", { name: "Save PO PDF", exact: true })
    .click();
  expect((await download).suggestedFilename()).toMatch(/PO-.*\.pdf/);
  await detail.getByRole("button", { name: "Close PO", exact: true }).click();
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(detail.getByRole("heading").first()).toContainText("Closed");
  await page.reload();
  await vendorRow(page, "Tire Vendor A").getByRole("button").click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("link", { name: "invoice.pdf", exact: true }),
  ).toBeVisible();
  // The 2 in stock plus Vendor A's 2 received; Vendor B's order is a draft.
  await page.goto("/inventory");
  const row = page.getByRole("row").filter({ hasText: "FILTER-1" });
  await expect(row.locator("td.mx-cell-qty strong")).toHaveText("4");
});

// An existing PNG in the repository stands in for a customer's logo.
const LOGO_FILE = fileURLToPath(
  new URL("../../public/default-icons/icon-512.png", import.meta.url),
);
const CONTACT = ["Pat Doe", "pat@skyline.example", "316 555 0100"];
const ZONE_LINE = "Records time zone: Eastern Time (America/New_York)";

// The demo keeps the logo as a data: URL, which the pinned CSP's connect-src
// refuses to fetch; the run's CSP check fails if the PDF tries.
test("the PO PDF names the buyer by its postal details, never its contact, draws the demo's logo and notes the records time zone", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await saveSkyline(page);
  await uploadLogo(page);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "New location", exact: true }).click();
  await page.getByLabel("Location name").fill("Hangar shelf");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await saveDraftOrder(page);
  await vendorRow(page, "Skyline vendor").getByRole("button").click();
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("dialog")
    .first()
    .getByRole("button", { name: "Save PO PDF", exact: true })
    .click();
  const file = await (await downloading).path();
  const pdf = await getDocument({ data: new Uint8Array(await readFile(file)) })
    .promise;
  const first = await pdf.getPage(1);
  const lines = (await first.getTextContent()).items
    .map((item) => ("str" in item ? item.str : ""))
    .filter(Boolean);
  const buyer = lines.indexOf("Buyer: Skyline Aviation");
  expect(lines.slice(buyer, lines.indexOf("Vendor: Skyline vendor"))).toEqual([
    "Buyer: Skyline Aviation",
    "1 Hangar Way",
    "Wichita, KS, 67209",
    "US",
    "https://skyline.example",
  ]);
  for (const hidden of [...CONTACT, "SKY123"])
    expect(lines.join("\n")).not.toContain(hidden);
  expect(lines).toContain(ZONE_LINE);
  expect(lines.at(-1)).toMatch(/records-time-zone\.csv in the records package/);
  const { fnArray } = await first.getOperatorList();
  expect(fnArray).toContain(OPS.paintImageXObject);
});

async function saveSkyline(page: Page) {
  await page.goto("/settings#organization-details");
  const block = page.locator("#organization-details");
  await block.getByLabel("Name", { exact: true }).fill("Skyline Aviation");
  await block.getByLabel("Certificate number").fill("SKY123");
  await block.getByLabel("Website").fill("skyline.example");
  for (const [field, text] of [
    ["Street address", "1 Hangar Way"],
    ["City", "Wichita"],
    ["State / province", "KS"],
    ["ZIP / postal code", "67209"],
    ["Country", "US"],
    ["Contact name", CONTACT[0]],
    ["Email", CONTACT[1]],
    ["Phone", CONTACT[2]],
  ])
    await block.getByLabel(`Address — ${field}`).fill(text);
  await block.getByRole("button", { name: "Save details" }).click();
  await expect(block.locator(".set-live:not(.set-look-status)")).toHaveText(
    "Organization details saved.",
  );
}

async function uploadLogo(page: Page) {
  const block = page.locator("#organization-look");
  await block.getByLabel("Logo image").setInputFiles(LOGO_FILE);
  await block.getByRole("button", { name: "Upload logo" }).click();
  await expect(
    block.locator(".set-look-status:not(.set-look-repair *)"),
  ).toHaveText("Logo saved.");
}

async function saveDraftOrder(page: Page) {
  await page.goto("/purchase-orders");
  await page.getByRole("button", { name: "New PO", exact: true }).click();
  const dialog = page.getByRole("dialog").last();
  await dialog
    .getByLabel("Part 1 inventory location")
    .selectOption({ label: "Hangar shelf" });
  await dialog.getByLabel("Part 1 number", { exact: true }).fill("AN3-5A");
  await dialog.getByLabel("Part 1 description", { exact: true }).fill("Bolt");
  await dialog.getByLabel("Part 1 unit cost", { exact: true }).fill("2");
  await dialog.getByLabel("Vendor", { exact: true }).fill("Skyline vendor");
  await dialog.getByRole("button", { name: "Quick add", exact: true }).click();
  await addSavedAddress(
    page,
    dialog,
    "Shipping address",
    "Main receiving",
    "Main hangar delivery",
  );
  await dialog
    .getByRole("button", { name: "Save draft PO", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
}

/**
 * Replaces the management records in every snapshot on the device and puts
 * `requiredParts` on the first inspection.
 */
async function storeRequiredParts(
  page: Page,
  management: Snapshot["management"],
  requiredParts: RequiredPart[],
) {
  await page.evaluate(
    async (records) => {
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
        s.management = records.management;
        s.inspections[0].requiredParts = records.requiredParts;
        // The stored parts view is derived from management; dropping it
        // makes the app rebuild it from the seeded records.
        delete s.partsInventory;
        entry.update(s);
        entry.continue();
      };
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { management, requiredParts },
  );
}

function vendorRow(page: Page, vendor: string) {
  return page.getByRole("row").filter({ hasText: vendor });
}
