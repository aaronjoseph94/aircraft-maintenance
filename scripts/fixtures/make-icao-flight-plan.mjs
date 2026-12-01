/**
 * Responsibility: Regenerates the fictional ICAO flight-plan fixtures from
 *   icao-flight-plan.items.json: the PDF that the import reads, and that PDF's
 *   text as PDF.js extracts it, so the two fixtures always agree.
 * Layer: Script. Run by hand after the items change; overwrites
 *   tests/fixtures/icao-flight-plan.pdf and tests/fixtures/icao-text.json.
 * Dependencies: jspdf, pdfjs-dist, node:fs.
 */
import { readFile, writeFile } from "node:fs/promises";
import { jsPDF } from "jspdf";
import {
  getDocument,
  GlobalWorkerOptions,
} from "pdfjs-dist/legacy/build/pdf.mjs";

// The planning app's A4 page box, the one src/data/flightPlanPdf.ts scales
// text to: drawn on it, the extracted positions need no scaling.
const PAGE_WIDTH = 594.95996;
const PAGE_HEIGHT = 841.91998;
const FONT_SIZE = 9;
// DejaVu has the form's arrow, box and rule glyphs, so they extract as text.
const FONT_FILE = "DejaVuSans.ttf";
const FONT_NAME = "DejaVuSans";
// Fixed, so regenerating unchanged items rewrites identical bytes.
const CREATION_DATE = "D:20261014000000+00'00'";
const FILE_ID = "0".repeat(32);

GlobalWorkerOptions.workerSrc = import.meta
  .resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
const items = JSON.parse(
  await readFile(repoFile("scripts/fixtures/icao-flight-plan.items.json")),
);
assertValidItems(items);
const pdf = drawFlightPlan(
  items,
  await readFile(repoFile(`public/fonts/${FONT_FILE}`)),
);
// Extract before writing anything, so a PDF.js failure cannot leave a new PDF
// beside a stale icao-text.json. The copy keeps PDF.js from detaching `pdf`.
const text = await readPageText(pdf.slice());
await writeFile(repoFile("tests/fixtures/icao-flight-plan.pdf"), pdf);
await writeFile(
  repoFile("tests/fixtures/icao-text.json"),
  `${JSON.stringify(text, null, 2)}\n`,
);
console.log(`Wrote the flight-plan PDF and its ${text.length} text items.`);

/**
 * Rejects items the PDF could not place, before any file is written.
 *
 * @param {unknown} formItems - The parsed items file.
 * @throws {Error} Naming the index of the first item without a string `str`
 *   or finite numeric `x` and `y`.
 */
function assertValidItems(formItems) {
  if (!Array.isArray(formItems))
    throw new Error("icao-flight-plan.items.json must hold an array of items.");
  formItems.forEach((item, index) => {
    const valid =
      typeof item?.str === "string" &&
      Number.isFinite(item.x) &&
      Number.isFinite(item.y);
    if (!valid)
      throw new Error(
        `Item ${index} needs a string "str" and finite "x" and "y".`,
      );
  });
}

/**
 * Draws each item with one text call, as the planning app's form places it.
 *
 * @param {{ str: string, x: number, y: number }[]} formItems - Text at its
 *   baseline, in points up from the page's bottom-left corner.
 * @param {Buffer} font - The DejaVu Sans TrueType file.
 * @returns {Uint8Array} A one-page PDF titled "ICAO FLIGHT PLAN", with no
 *   author or creator.
 */
function drawFlightPlan(formItems, font) {
  const doc = new jsPDF({
    unit: "pt",
    format: [PAGE_WIDTH, PAGE_HEIGHT],
    compress: true,
  });
  doc.addFileToVFS(FONT_FILE, font.toString("base64"));
  doc.addFont(FONT_FILE, FONT_NAME, "normal");
  doc.setFont(FONT_NAME, "normal").setFontSize(FONT_SIZE);
  doc.setProperties({ title: "ICAO FLIGHT PLAN", author: "", creator: "" });
  doc.setCreationDate(CREATION_DATE);
  doc.setFileId(FILE_ID);
  // jsPDF measures y down from the top edge.
  for (const { str, x, y } of formItems) doc.text(str, x, PAGE_HEIGHT - y);
  return new Uint8Array(doc.output("arraybuffer"));
}

/**
 * Reads the page's text items as the import hands them to parseIcao.
 *
 * @param {Uint8Array} bytes - The one-page PDF.
 * @returns {Promise<{ str: string, x: number, y: number }[]>} In stream
 *   order. PDF.js merges touching items and adds " " items across wide gaps,
 *   as it does in the app.
 */
async function readPageText(bytes) {
  const task = getDocument({ data: bytes, useSystemFonts: true });
  try {
    const page = await (await task.promise).getPage(1);
    const { items: content } = await page.getTextContent();
    return content
      .filter((item) => "str" in item)
      .map(({ str, transform: [, , , , x, y] }) => ({ str, x, y }));
  } finally {
    await task.destroy();
  }
}

/**
 * Locates a repository file from this script's own folder.
 *
 * @param {string} path - A path from the repository root.
 * @returns {URL} That file's location, wherever the script runs from.
 */
function repoFile(path) {
  return new URL(`../../${path}`, import.meta.url);
}
