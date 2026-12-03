/**
 * Responsibility: Pins how text is cleaned before it prints in an embedded
 *   font, shared by the table, paragraph and logbook PDFs, and where the
 *   band's right-hand lines sit, whole, at the field maximums and with the
 *   records package's zone text.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, pdfjs-dist, src/data/tablePdf.ts,
 *   src/domain (installConfig, organization: the field maximums),
 *   tests/fixtures/pdfText.ts.
 */
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import {
  stripControls,
  tablePdf,
  type PageOrientation,
  type TablePdfOptions,
} from "./tablePdf";
import { APP_NAME_MAX } from "../domain/installConfig";
import { CERTIFICATE_NUMBER_MAX } from "../domain/organization";
import { dejaVuFont, pdfLines } from "../../tests/fixtures/pdfText";

const SPACE_CODE = 0x20;

describe("stripControls", () => {
  it("prints a tab as one space", () => {
    expect(stripControls("Torque\t25 in-lb\t\tok")).toBe("Torque 25 in-lb  ok");
  });

  it("drops carriage returns and keeps newlines", () => {
    expect(stripControls("A\r\nB\rC\n\nD")).toBe("A\nBC\n\nD");
  });

  it("drops every other C0 control character", () => {
    const controls = Array.from({ length: SPACE_CODE }, (_, code) =>
      String.fromCharCode(code),
    ).join("");
    expect(stripControls(`[${controls}]`)).toBe("[ \n]");
  });

  it("keeps DEL, C1 controls, non-Latin text and astral characters", () => {
    const kept = "\u007f\u0085\u009f Łódź ⅜ ≥ 10 kΩ №5 😀";
    expect(stripControls(kept)).toBe(kept);
  });

  it("returns an empty string for empty input", () => {
    expect(stripControls("")).toBe("");
  });
});

describe("tablePdf in an embedded font", () => {
  it("prints a character the font lacks as a box in cells and headings", async () => {
    const pdf = tablePdf(
      [
        {
          title: "Parts",
          columns: ["Part 漢"],
          rows: [["AB-漢字-12 🔥 ЖЩ"]],
          notes: [],
        },
      ],
      {
        orientation: "portrait",
        header: { title: "T", subtitle: "S", right: "R" },
        footer: { note: "N", label: "L" },
        font: dejaVuFont(),
      },
    );
    const lines = await pdfLines(pdf);
    expect(lines).toContain("AB-□□-12 □ ЖЩ");
    expect(lines).toContain("Part □");
  });
});

describe("tablePdf band", () => {
  const TABLE = { title: "Parts", columns: ["Part"], rows: [["A"]], notes: [] };
  const TITLE = "N12345 | AIRCRAFT RECORDS PACKAGE";
  const GENERATED = "Generated 2026-06-15 09:30 UTC";

  function bandPdf(
    header: TablePdfOptions["header"],
    orientation: PageOrientation = "portrait",
  ): jsPDF {
    return tablePdf([{ ...TABLE, orientation }], {
      orientation,
      header,
      footer: { note: "N", label: "L" },
      font: dejaVuFont(),
    });
  }

  it("prints the organization at the band's right and moves right below it", async () => {
    const runs = await firstPageRuns(
      bandPdf({
        title: "N206DF",
        subtitle: "Cessna",
        right: GENERATED,
        organization: "Skyline, certificate number SKY123",
      }),
    );
    const title = runOf(runs, "N206DF");
    const organization = runOf(runs, "Skyline, certificate number SKY123");
    const right = runOf(runs, GENERATED);
    expect(organization.top).toBe(title.top);
    expect(right.top).toBe(runOf(runs, "Cessna").top);
    expect(organization.x).toBeGreaterThan(title.x);
    expect(organization.right).toBeCloseTo(right.right, 1);
  });

  it("keeps right on the band's first line without an organization", async () => {
    const runs = await firstPageRuns(
      bandPdf({ title: "N206DF", subtitle: "Cessna", right: "Generated" }),
    );
    expect(runOf(runs, "Generated").top).toBe(runOf(runs, "N206DF").top);
  });

  it("keeps the 20 mm band and the table's start when the header fits", async () => {
    const fits = bandPdf({
      title: "N206DF",
      subtitle: "Cessna",
      right: GENERATED,
      organization: "Skyline, certificate number SKY123",
    });
    const plain = bandPdf({ title: "N206DF", subtitle: "S", right: "R" });
    expect(bandHeight(fits)).toBeCloseTo(BAND_MM, 2);
    expect(bandHeight(plain)).toBeCloseTo(BAND_MM, 2);
    const tableTop = async (pdf: jsPDF) =>
      runOf(await firstPageRuns(pdf), "Part").top;
    expect(await tableTop(fits)).toBeCloseTo(await tableTop(plain), 2);
  });

  it("shrinks an organization line beside the title before moving it", async () => {
    const line =
      "Skyline Aviation Services LLC, certificate number SKY-12345-ABC";
    const runs = await firstPageRuns(
      bandPdf({
        title: TITLE,
        subtitle: "C208",
        right: GENERATED,
        organization: line,
      }),
    );
    const title = runOf(runs, TITLE);
    const organization = runOf(runs, line);
    expect(organization.size).toBeLessThan(BODY_FONT_PT);
    expect(organization.size).toBeGreaterThanOrEqual(MIN_BAND_FONT_PT);
    expect(organization.top).toBeCloseTo(title.top, 2);
    expect(organization.x - title.right).toBeGreaterThanOrEqual(BAND_GAP_MM);
  });

  it.each([
    ["portrait", PORTRAIT_RECORDS_BAND_MM],
    ["landscape", BAND_MM],
  ] as const)(
    "sizes a records package band on a %s page to %s mm",
    async (orientation, height) => {
      const pdf = bandPdf(
        {
          title: "N206DF | AIRCRAFT RECORDS PACKAGE",
          subtitle:
            "Cessna 206 Stationair | S/N DEMO-demo-206 | Demo Flight Operations",
          right: RECORDS_RIGHT,
          organization: "Skyline Aviation, certificate number SKY123",
        },
        orientation,
      );
      expect(bandHeight(pdf)).toBeCloseTo(height, 2);
      const inBand = (await firstPageRuns(pdf)).filter((x) => x.top < height);
      expect(linesOf(inBand, RECORDS_RIGHT)).toBe(RECORDS_RIGHT);
    },
  );

  it.each(["portrait", "landscape"] as const)(
    "keeps every header line whole, apart and inside the band on a %s page, at the extremes",
    async (orientation) => {
      expect(MAX_NAME).toHaveLength(APP_NAME_MAX);
      expect(MAX_CERTIFICATE).toHaveLength(CERTIFICATE_NUMBER_MAX);
      expect(LONG_SUBTITLE).toHaveLength(120);
      const header = {
        title: LONG_TITLE,
        subtitle: LONG_SUBTITLE,
        right: LONG_RIGHT,
        organization: MAX_LINE,
      };
      const pdf = bandPdf(header, orientation);
      const runs = await firstPageRuns(pdf);
      const band = bandHeight(pdf);
      const inBand = runs.filter((x) => x.top < band);
      for (const text of Object.values(header))
        expect(linesOf(inBand, text)).toBe(text);
      for (const run of inBand) expectInside(run, pdf, band);
      expectApart(inBand);
      expect(runOf(runs, "Part").top - band).toBeGreaterThan(TABLE_GAP_MM);
    },
  );
});

const MM_PER_PT = 25.4 / 72;
const BAND_MM = 20;
const LEFT_MARGIN_MM = 10;
const RIGHT_MARGIN_MM = 10.4;
const MIN_BAND_FONT_PT = 6;
const BODY_FONT_PT = 8;
const BAND_GAP_MM = 4;
// The table's first text sits at least this far below the band.
const TABLE_GAP_MM = 6;
// A glyph's reach above and below its baseline, as a share of its size.
const ASCENT = 0.76;
const DESCENT = 0.24;
// The field maximums: a 60-character name, a 40-character certificate.
const MAX_NAME = "Mission Aviation Fellowship of North America Flight Ops Wing";
const MAX_CERTIFICATE = "MAFA-135-CERT-2026-WICHITA-KS-0000000042";
const MAX_LINE = `${MAX_NAME}, certificate number ${MAX_CERTIFICATE}`;
// The records package's band text with the zone it counts in; the longest
// is the longest zone label Intl gives.
const RECORDS_RIGHT =
  "Generated 2026-06-15 09:30 UTC | Statuses as of 2026-06-15, Central Time (America/Chicago)";
const LONG_RIGHT =
  "Generated 2026-06-15 09:30 UTC | Statuses as of 2026-06-15, Australian Central Western Standard Time (Australia/Eucla)";
// On a portrait page that text takes its own row below the subtitle.
const PORTRAIT_RECORDS_BAND_MM = 23.25;
// Wider than a portrait page at the title's size.
const LONG_TITLE =
  "N12345678901234567890ABCDEF | AIRCRAFT RECORDS PACKAGE | SECOND COPY";
const LONG_SUBTITLE =
  "de Havilland Canada DHC-6-300 Twin Otter Series 400 | S/N 1234567890-ABCDEFG | Alaska Regional Flight Operations Program";

/** One text run on page 1, in millimetres from the page's top left. */
interface Run {
  text: string;
  x: number;
  right: number;
  /** The baseline, from the top of the page. */
  top: number;
  /** The font size in points. */
  size: number;
}

async function firstPageRuns(pdf: jsPDF): Promise<Run[]> {
  const task = getDocument({ data: new Uint8Array(pdf.output("arraybuffer")) });
  const page = await (await task.promise).getPage(1);
  const height = page.view[3];
  const runs: Run[] = [];
  for (const item of (await page.getTextContent()).items) {
    if (!("str" in item) || !item.str) continue;
    const [, , , size, x, y] = item.transform as number[];
    runs.push({
      text: item.str,
      x: x * MM_PER_PT,
      right: (x + item.width) * MM_PER_PT,
      top: (height - y) * MM_PER_PT,
      size,
    });
  }
  await task.destroy();
  return runs;
}

function runOf(runs: Run[], text: string): Run {
  const run = runs.find((x) => x.text === text);
  if (!run) throw new Error(`No run "${text}" on page 1`);
  return run;
}

// The band's height, from page 1's first filled rectangle, which is the band.
function bandHeight(pdf: jsPDF): number {
  const band = /\S+ \S+ \S+ (-?[\d.]+) re\n/.exec(pdf.output());
  if (!band) throw new Error("No band on page 1");
  return Math.abs(Number(band[1])) * MM_PER_PT;
}

// The runs that are pieces of one text, top to bottom, joined at the spaces
// a wrap takes.
function linesOf(runs: Run[], text: string): string {
  return runs
    .filter((x) => text.includes(x.text))
    .sort((a, b) => a.top - b.top)
    .map((x) => x.text)
    .join(" ");
}

function expectInside(run: Run, pdf: jsPDF, band: number) {
  const width = pdf.internal.pageSize.getWidth();
  const [top, bottom] = reach(run);
  expect(run.x).toBeGreaterThanOrEqual(LEFT_MARGIN_MM);
  expect(run.right).toBeLessThanOrEqual(width - RIGHT_MARGIN_MM + 0.1);
  expect(top).toBeGreaterThan(0);
  expect(bottom).toBeLessThan(band);
  expect(run.size).toBeGreaterThanOrEqual(MIN_BAND_FONT_PT);
}

// No two runs' boxes, from ascent to descent, share any space.
function expectApart(runs: Run[]) {
  for (const [i, a] of runs.entries())
    for (const b of runs.slice(i + 1)) {
      const [aTop, aBottom] = reach(a);
      const [bTop, bBottom] = reach(b);
      const across = a.x < b.right && b.x < a.right;
      const down = aTop < bBottom && bTop < aBottom;
      expect(across && down, `"${a.text}" overlaps "${b.text}"`).toBe(false);
    }
}

function reach(run: Run): [number, number] {
  const mm = run.size * MM_PER_PT;
  return [run.top - ASCENT * mm, run.top + DESCENT * mm];
}
