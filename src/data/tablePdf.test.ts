/**
 * Responsibility: Pins how text is cleaned before it prints in an embedded
 *   font, shared by the table, paragraph and logbook PDFs.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/tablePdf.ts.
 */
import { describe, expect, it } from "vitest";
import { stripControls, tablePdf } from "./tablePdf";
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
