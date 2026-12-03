/**
 * Responsibility: Pins how text is cleaned before it prints in an embedded
 *   font, shared by the table, paragraph and logbook PDFs, and where the
 *   band's right-hand lines sit.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, pdfjs-dist, src/data/tablePdf.ts,
 *   tests/fixtures/pdfText.ts.
 */
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { stripControls, tablePdf, type TablePdfOptions } from "./tablePdf";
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

  function bandPdf(header: TablePdfOptions["header"]): jsPDF {
    return tablePdf([TABLE], {
      orientation: "portrait",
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
        right: "Generated 2026-06-15 09:30 UTC",
        organization: "Skyline, certificate number SKY123",
      }),
    );
    const title = runs.get("N206DF")!;
    const subtitle = runs.get("Cessna")!;
    const organization = runs.get("Skyline, certificate number SKY123")!;
    const right = runs.get("Generated 2026-06-15 09:30 UTC")!;
    expect(organization.y).toBe(title.y);
    expect(right.y).toBe(subtitle.y);
    expect(organization.x).toBeGreaterThan(title.x);
    expect(organization.right).toBeCloseTo(right.right, 1);
  });

  it("keeps right on the band's first line without an organization", async () => {
    const runs = await firstPageRuns(
      bandPdf({ title: "N206DF", subtitle: "Cessna", right: "Generated" }),
    );
    expect(runs.get("Generated")!.y).toBe(runs.get("N206DF")!.y);
  });
});

interface Run {
  x: number;
  y: number;
  right: number;
}

// Each text run on page 1 by its text, with where it starts and ends.
async function firstPageRuns(pdf: jsPDF): Promise<Map<string, Run>> {
  const task = getDocument({ data: new Uint8Array(pdf.output("arraybuffer")) });
  const page = await (await task.promise).getPage(1);
  const runs = new Map<string, Run>();
  for (const item of (await page.getTextContent()).items) {
    if (!("str" in item) || !item.str) continue;
    const [, , , , x, y] = item.transform as number[];
    runs.set(item.str, { x, y, right: x + item.width });
  }
  await task.destroy();
  return runs;
}
