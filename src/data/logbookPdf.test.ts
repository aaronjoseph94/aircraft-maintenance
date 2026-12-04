/**
 * Responsibility: Pins the logbook PDF: lines per page, page-number and
 *   records time zone footers and the line explaining a box, tabs and
 *   dropped control characters, right-to-left text drawn without
 *   reordering numbers, and the font-load error.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/logbookPdf.ts, src/data/tablePdf.ts (embedFont),
 *   src/domain/recordsSettings.ts, jspdf, pdfjs-dist,
 *   public/fonts/DejaVuSans.ttf (fixture), tests/fixtures (pdfRuns,
 *   pdfText, recordsSettings).
 */
// @vitest-environment node
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { logbookPdf } from "./logbookPdf";
import { jsPDF } from "jspdf";
import { embedFont, MISSING_GLYPH_NOTE } from "./tablePdf";
import { pageFooterNoteLines } from "../domain/recordsSettings";
import {
  dejaVuFont,
  pdfDrawnRuns,
  RTL_SAMPLES,
} from "../../tests/fixtures/pdfText";
import {
  expectApart,
  linesOf,
  pageRuns,
  zoneNoteRuns,
} from "../../tests/fixtures/pdfRuns";
import { MAX_RECORDS } from "../../tests/fixtures/recordsSettings";

const LINES_PER_PAGE = 52;
// The most note lines that clear the text's last line (logbookPdf.ts).
const MAX_NOTE_LINES = 3;
const FOOTER_FONT_PT = 8;
// Wider than the room beside "Page 1 of 1", narrower than the 174 mm text.
const NEAR_TEXT_WIDTH_MM = 170;
const NOTE =
  "Records time zone: Eastern Time (America/New_York) 2 changes are listed in About these records.";
let font: Uint8Array<ArrayBuffer>;
beforeAll(async () => {
  const file = new URL("../../public/fonts/DejaVuSans.ttf", import.meta.url);
  font = new Uint8Array(await readFile(file));
});
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(font)),
  );
});
afterEach(() => vi.unstubAllGlobals());

const numberedLines = (count: number) =>
  Array.from({ length: count }, (_, i) => `Line ${i + 1}`);

async function pageTexts(text: string, note = NOTE): Promise<string[][]> {
  const pdf = await logbookPdf(text, note);
  const task = getDocument({ data: new Uint8Array(pdf.output("arraybuffer")) });
  const doc = await task.promise;
  const pages: string[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    pages.push(
      // PDF.js reports the gap between two runs on one baseline as " ".
      items.flatMap((item) =>
        "str" in item && item.str.trim() ? [item.str] : [],
      ),
    );
  }
  await task.destroy();
  return pages;
}

it("fits 52 lines on a page, with the zone and page number below them", async () => {
  const lines = numberedLines(LINES_PER_PAGE + 1);
  expect(await pageTexts(lines.join("\n"))).toEqual([
    [...lines.slice(0, LINES_PER_PAGE), NOTE, "Page 1 of 2"],
    [lines[LINES_PER_PAGE], NOTE, "Page 2 of 2"],
  ]);
  expect(fetch).toHaveBeenCalledWith("/fonts/DejaVuSans.ttf");
  const onePage = numberedLines(LINES_PER_PAGE).join("\n");
  expect((await logbookPdf(onePage, NOTE)).getNumberOfPages()).toBe(1);
});

it("wraps a line at the 174 mm text width", async () => {
  const phrase = "Replaced oil filter.";
  expect(await pageTexts(`${phrase} `.repeat(6))).toEqual([
    [Array(5).fill(phrase).join(" "), phrase, NOTE, "Page 1 of 1"],
  ]);
});

it("ends a line at CRLF and prints other control characters as spaces", async () => {
  expect(await pageTexts("A\u0001B\r\nC\u000bD\u001fE\rF")).toEqual([
    ["A B", "C D E F", NOTE, "Page 1 of 1"],
  ]);
});

it("prints a character the font lacks as a box, never drops it", async () => {
  expect(await pageTexts("P/N AB-漢字-12 🔥")).toEqual([
    ["P/N AB-□□-12 □", NOTE, MISSING_GLYPH_NOTE, "Page 1 of 1"],
  ]);
});

it("prints a tab as a space, keeping the rest of the line", async () => {
  expect(await pageTexts("Torque\t25 in-lb\nSafety wired")).toEqual([
    ["Torque 25 in-lb", "Safety wired", NOTE, "Page 1 of 1"],
  ]);
});

it.each(RTL_SAMPLES)(
  "keeps the registration, date and AD number in order on a line led by %s, and number groups after it",
  async (_, letters) => {
    const record = "N206DF 2027-01-02 AD 2020-01-02";
    const groups = "1/2/2027 3/4/2028";
    const pdf = await logbookPdf(
      `${letters} ${record}\nTail N55X ${letters} ${groups}`,
      `Zone ${letters} ${groups}`,
    );
    const [led, after, note] = await pdfDrawnRuns(pdf);
    expect(led.endsWith(` ${record}`)).toBe(true);
    expect(after.endsWith(` ${groups}`)).toBe(true);
    expect(note.endsWith(` ${groups}`)).toBe(true);
  },
);

it("explains a box on every page under the longest note, clear of the text", async () => {
  const note = pageFooterNoteLines(MAX_RECORDS, 0).join(" ");
  const lines = numberedLines(LINES_PER_PAGE);
  lines[0] += " \u{1F6E9}";
  const pdf = await logbookPdf(lines.join("\n"), note);
  expect(pdf.getNumberOfPages()).toBe(2);
  for (let page = 1; page <= 2; page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    expect(linesOf(runs, note)).toBe(note);
    const box = runs.filter((run) => run.text === MISSING_GLYPH_NOTE);
    expect(box).toHaveLength(1);
    for (const run of zoneNoteRuns(runs))
      expect(run.top).toBeLessThan(box[0].top);
  }
});

it("adds no box line for a box typed as text", async () => {
  expect((await pageTexts("Seal \u25A1"))[0]).not.toContain(MISSING_GLYPH_NOTE);
});

it("asks the user to reconnect when the font cannot be loaded", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 404 })),
  );
  await expect(logbookPdf("Entry", NOTE)).rejects.toThrow(
    "Unable to load the PDF font. Reconnect and try again.",
  );
});

// Between the room beside the page number and the full text width, so on
// one line it would run into the page number.
function noteAsWideAsTheText(): string {
  const doc = new jsPDF({ unit: "mm" });
  const printable = embedFont(doc, dejaVuFont());
  doc.setFontSize(FOOTER_FONT_PT);
  let note = "Records time zone:";
  while (doc.getTextWidth(printable(`${note} wide`)) < NEAR_TEXT_WIDTH_MM)
    note += " wide";
  return note;
}

it.each([
  ["the longest note", () => pageFooterNoteLines(MAX_RECORDS, 0).join(" ")],
  ["a note as wide as the text", noteAsWideAsTheText],
])(
  "prints %s whole beside the page number, clear of the text",
  async (_, makeNote) => {
    const note = makeNote();
    const lines = numberedLines(LINES_PER_PAGE);
    const pdf = await logbookPdf(lines.join("\n"), note);
    expect(pdf.getNumberOfPages()).toBe(1);
    const runs = (await pageRuns(pdf)).filter((run) => run.text.trim());
    expectApart(runs);
    expect(linesOf(runs, note)).toBe(note);
    expect(zoneNoteRuns(runs).length).toBeLessThanOrEqual(MAX_NOTE_LINES);
    const width = pdf.internal.pageSize.getWidth();
    for (const run of runs) expect(run.right).toBeLessThanOrEqual(width - 18);
  },
);
