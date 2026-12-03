/**
 * Responsibility: Pins how text is cleaned before it prints in an embedded
 *   font, shared by the table, paragraph and logbook PDFs, and where the
 *   band's right-hand lines sit, whole, at the field maximums.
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
  // The field maximums: a 60-character name, a 40-character certificate.
  const MAX_NAME =
    "Mission Aviation Fellowship of North America Flight Ops Wing";
  const MAX_CERTIFICATE = "MAFA-135-CERT-2026-WICHITA-KS-0000000042";
  const MAX_LINE = `${MAX_NAME}, certificate number ${MAX_CERTIFICATE}`;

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

  it.each(["portrait", "landscape"] as const)(
    "fits a maximum organization line beside the title on a %s page, whole",
    async (orientation) => {
      expect(MAX_NAME).toHaveLength(APP_NAME_MAX);
      expect(MAX_CERTIFICATE).toHaveLength(CERTIFICATE_NUMBER_MAX);
      const pdf = bandPdf(
        {
          title: TITLE,
          subtitle: "C208",
          right: GENERATED,
          organization: MAX_LINE,
        },
        orientation,
      );
      const runs = await firstPageRuns(pdf);
      const title = runOf(runs, TITLE);
      const lines = bandRuns(runs, [TITLE, "C208", GENERATED]);
      expect(lines.map((x) => x.text).join(" ")).toBe(MAX_LINE);
      // It wraps upward, ending on the title's line.
      expect(lines.at(-1)!.top).toBeCloseTo(title.top, 1);
      for (const line of lines) {
        expect(line.x).toBeGreaterThan(title.right);
        expectInsideBand(line, pdf);
        expect(line.top).toBeLessThan(runOf(runs, GENERATED).top);
      }
    },
  );

  it("fits right beside a long subtitle on the band's second line, whole", async () => {
    // About 100 characters: make and model, serial and Flight Program.
    const subtitle =
      "Cessna 208B Grand Caravan EX | S/N 208B-5678-0001 | Mission Aviation Fellowship Flight Operations West";
    const pdf = bandPdf({
      title: TITLE,
      subtitle,
      right: GENERATED,
      organization: "Skyline",
    });
    const runs = await firstPageRuns(pdf);
    const lines = bandRuns(runs, [TITLE, subtitle, "Skyline"]);
    expect(lines.map((x) => x.text).join(" ")).toBe(GENERATED);
    // It wraps downward, starting on the subtitle's line.
    expect(lines[0].top).toBeCloseTo(runOf(runs, subtitle).top, 1);
    for (const line of lines) {
      expect(line.x).toBeGreaterThan(runOf(runs, subtitle).right);
      expectInsideBand(line, pdf);
      expect(line.top).toBeGreaterThan(runOf(runs, "Skyline").top);
    }
  });
});

const MM_PER_PT = 25.4 / 72;
const BAND_MM = 20;
const LEFT_MARGIN_MM = 10;
const RIGHT_MARGIN_MM = 10.4;
const MIN_BAND_FONT_PT = 6;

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

// The band's runs other than the named ones, top to bottom.
function bandRuns(runs: Run[], others: string[]): Run[] {
  return runs
    .filter((x) => x.top < BAND_MM && !others.includes(x.text))
    .sort((a, b) => a.top - b.top);
}

function expectInsideBand(run: Run, pdf: jsPDF) {
  const width = pdf.internal.pageSize.getWidth();
  expect(run.x).toBeGreaterThanOrEqual(LEFT_MARGIN_MM);
  expect(run.right).toBeLessThanOrEqual(width - RIGHT_MARGIN_MM + 0.1);
  expect(run.top).toBeGreaterThan(0);
  expect(run.top).toBeLessThan(BAND_MM);
  expect(run.size).toBeGreaterThanOrEqual(MIN_BAND_FONT_PT);
}
