/**
 * Responsibility: Pins the per-aircraft records package: who sees the export,
 *   the ZIP's name and files, the README with the organization and records
 *   time zone it names, the CSV row counts, the Form 337 copy it carries and
 *   the readable records.pdf.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, fflate, pdfjs-dist (legacy Node build),
 *   node:fs, node:path, tests/fixtures/icao-flight-plan.pdf,
 *   src/domain/productIdentity.ts (the default install name).
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PRODUCT_NAME } from "../../src/domain/productIdentity";
import { openAccount } from "../fixtures/shell";

type PdfDocument = Awaited<ReturnType<typeof getDocument>["promise"]>;

const FORM_337 = "tests/fixtures/icao-flight-plan.pdf";
const EXPORT = { name: "Export records package", exact: true };
const SKYLINE = "Skyline Aviation, certificate number SKY123";

test("maintenance users export a complete records package for one aircraft", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await openAircraft(page);
  const detail = page.getByRole("dialog", { name: "N206DF" });
  // A Form 337 copy on file travels with the package.
  const copies = detail.getByRole("region", { name: "Form 337 copies" });
  await copies
    .getByLabel("Upload Form 337 copy", { exact: true })
    .setInputFiles(path.resolve(FORM_337));
  await expect(copies.getByRole("status")).toHaveText(
    "icao-flight-plan.pdf uploaded.",
  );
  const downloading = page.waitForEvent("download");
  await detail.getByRole("button", EXPORT).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    /^N206DF-records-\d{4}-\d{2}-\d{2}\.zip$/,
  );
  await expect(detail.getByRole("status").last()).toHaveText(
    "Records package saved.",
  );
  const file = await download.path();
  const files = unzipSync(new Uint8Array(await readFile(file!)));
  const names = Object.keys(files).sort();
  for (const name of [
    "README.txt",
    "records.pdf",
    "status-overview.csv",
    "status-inspections.csv",
    "flights.csv",
    "discrepancies.csv",
    "work-orders.csv",
    "ad-compliance.csv",
    "components.csv",
    "component-requirements.csv",
    "form-337.csv",
    "change-log.csv",
    "records-time-zone.csv",
  ])
    expect(names).toContain(name);
  const copy = names.find((n) =>
    /^form-337\/\d{4}-\d{2}-\d{2}-icao-flight-plan\.pdf$/.test(n),
  );
  expect(copy).toBeTruthy();
  expect(files[copy!].length).toBe((await readFile(FORM_337)).length);
  const readme = strFromU8(files["README.txt"]);
  // No organization is saved yet, so the install's name stands in: this
  // build's config leaves appName at its default.
  expect(readme.split("\n").slice(0, 2)).toEqual([
    `${PRODUCT_NAME.toUpperCase()}: RECORDS PACKAGE`,
    `Organization: ${PRODUCT_NAME}`,
  ]);
  expect(readme).toContain("Aircraft: N206DF - Cessna 206 Stationair");
  expect(readme).toContain("Flight Program: Demo Flight Operations");
  expect(readme).toMatch(
    /Generated: \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC by Alex Morgan\. Due dates and statuses were counted from \d{4}-\d{2}-\d{2} in Eastern Time \(America\/New_York\)\.\n/,
  );
  // The demo's zone was adopted, then confirmed by its administrator.
  expect(readme).toMatch(
    /\nRECORDS TIME ZONE\nRecords time zone: Eastern Time \(America\/New_York\)\n.+ UTC confirmed America\/New_York by Alex Morgan; reason: Our base keeps New York time\.\n.+ UTC adopted America\/New_York by the system; reason: /,
  );
  const zoneRows = strFromU8(files["records-time-zone.csv"]).split("\r\n");
  expect(zoneRows[0]).toBe('"When (UTC)","Change","From","To","By","Reason"');
  expect(zoneRows.slice(1, 3).map((row) => row.split(",")[1])).toEqual([
    '"Adopted"',
    '"Confirmed"',
  ]);
  // The zone's notes follow the data and one blank row, as every CSV's do.
  expect(zoneRows[3]).toBe('"","","","","",""');
  expect(zoneRows[4]).toBe(
    '"Records time zone: Eastern Time (America/New_York)","","","","",""',
  );
  expect(readme).toContain("14 CFR 91.417(c)");
  expect(readme).toContain(
    "status-inspections.csv - Inspection schedules (2 rows).",
  );
  expect(readme).toContain("flights.csv - Flights (0 rows).");
  expect(readme).toContain("form-337.csv - Form 337 copies on file (1 row).");
  expect(readme).toMatch(/SKIPPED FILES\nNone\.\n$/);
  // One header line plus the records; a placeholder counts as a line too.
  expect(csvLines(files["status-inspections.csv"])).toBe(3);
  expect(csvLines(files["flights.csv"])).toBe(2);
  expect(strFromU8(files["flights.csv"])).toContain('"No flights recorded"');
  expect(csvLines(files["form-337.csv"])).toBe(2);
  expect(strFromU8(files["form-337.csv"])).toContain("icao-flight-plan.pdf");
  expect(csvLines(files["change-log.csv"])).toBeGreaterThanOrEqual(2);
  expect(strFromU8(files["change-log.csv"])).toContain(
    "Aircraft · file uploaded",
  );
  const doc = await getDocument({
    data: files["records.pdf"],
    useSystemFonts: true,
  }).promise;
  const text = await pdfText(doc);
  for (const phrase of [
    "N206DF | AIRCRAFT RECORDS PACKAGE",
    "AIRCRAFT OVERVIEW",
    "INSPECTION SCHEDULES",
    "FLIGHTS",
    "No flights recorded",
    "WORK ORDERS",
    "AD COMPLIANCE HISTORY",
    "COMPONENT REQUIREMENTS",
    "FORM 337 COPIES ON FILE",
    "icao-flight-plan.pdf",
    "CHANGE LOG",
    "Aircraft · file uploaded",
    "RECORDS TIME ZONE CHANGES",
    "Page 1 of",
  ])
    expect(text).toContain(phrase);
  const orientations = await pageOrientations(doc);
  expect(orientations[0]).toBe("landscape");
  expect(orientations).toContain("portrait");
  // Owners keep the status sheet only.
  await detail.getByRole("button", { name: "Close dialog" }).click();
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal", exact: true })
    .click();
  await expect(
    page
      .getByRole("button", { name: "Export status sheet", exact: true })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole("button", EXPORT)).toHaveCount(0);
  await page
    .getByRole("button", { name: "Exit owner preview", exact: true })
    .click();
  await expect(
    (await openAccount(page)).getByRole("button", {
      name: "Preview owner portal",
      exact: true,
    }),
  ).toBeVisible();
  // The History screen exports the aircraft it is filtered to.
  await page.goto("/history");
  await expect(page.getByRole("button", EXPORT)).toHaveCount(0);
  await page.getByLabel("Aircraft", { exact: true }).selectOption("demo-208");
  await expect(page.getByRole("button", EXPORT)).toBeVisible();
  const second = page.waitForEvent("download");
  await page.getByRole("button", EXPORT).click();
  expect((await second).suggestedFilename()).toMatch(/^N208DF-records-/);
});

test("the downloaded README names the organization", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/settings#organization-details");
  const details = page.locator("#organization-details");
  await details.getByLabel("Name", { exact: true }).fill("Skyline Aviation");
  await details.getByLabel("Certificate number").fill("SKY123");
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(details.locator(".set-live")).toHaveText(
    "Organization details saved.",
  );
  await page.goto("/");
  await openAircraft(page);
  const detail = page.getByRole("dialog", { name: "N206DF" });
  const downloading = page.waitForEvent("download");
  await detail.getByRole("button", EXPORT).click();
  const file = await (await downloading).path();
  const files = unzipSync(new Uint8Array(await readFile(file)));
  const readme = strFromU8(files["README.txt"]);
  expect(readme.split("\n").slice(0, 2)).toEqual([
    "SKYLINE AVIATION: RECORDS PACKAGE",
    `Organization: ${SKYLINE}`,
  ]);
  const doc = await getDocument({
    data: files["records.pdf"],
    useSystemFonts: true,
  }).promise;
  expect(await pdfText(doc)).toContain(SKYLINE);
});

async function openAircraft(page: Page) {
  await page
    .getByRole("article")
    .filter({ hasText: "N206DF" })
    .getByRole("button", { name: /View aircraft/i })
    .click();
}

function csvLines(bytes: Uint8Array): number {
  return strFromU8(bytes).split("\r\n").length;
}

// Each page's text items are joined with spaces; the pages run together.
async function pdfText(doc: PdfDocument): Promise<string> {
  let text = "";
  for (let i = 1; i <= doc.numPages; i++)
    text += (await (await doc.getPage(i)).getTextContent()).items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
  return text;
}

async function pageOrientations(doc: PdfDocument): Promise<string[]> {
  const orientations: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const { width, height } = (await doc.getPage(i)).getViewport({ scale: 1 });
    orientations.push(width > height ? "landscape" : "portrait");
  }
  return orientations;
}
