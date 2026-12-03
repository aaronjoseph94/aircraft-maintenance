/**
 * Responsibility: Pins the paragraph layout: page size, the embedded font,
 *   wrapping, the gap after each paragraph, when a new page starts, the
 *   footer every page carries below the text, and cutting a line to a width.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/pdfLayout.ts, tests/fixtures (pdfText, pdfRuns).
 */
// @vitest-environment node
import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { cutToWidth, paragraphPdf, type Paragraph } from "./pdfLayout";
import { dejaVuFont, pdfLines } from "../../tests/fixtures/pdfText";
import { expectApart, linesOf, pageRuns } from "../../tests/fixtures/pdfRuns";

const A4_MM = { width: 210, height: 297 };
const POINTS_PER_MM = 72 / 25.4;
const TEXT_WIDTH_MM = 176;
const LINE_MM = 6;
const PARAGRAPH_GAP_MM = 2;
const font = dejaVuFont();
const pdf = (paragraphs: Paragraph[]) => paragraphPdf(paragraphs, font);

// The baseline of each line, in points from the page foot.
function baselines(output: string) {
  return [...output.matchAll(/ ([\d.]+) Td\n/g)].map((m) => Number(m[1]));
}

it("prints on A4 portrait pages", () => {
  const size = pdf([{ text: "x" }]).internal.pageSize;
  expect(size.getWidth()).toBeCloseTo(A4_MM.width, 1);
  expect(size.getHeight()).toBeCloseTo(A4_MM.height, 1);
});

// jsPDF lists its standard fonts in every document; the text uses one font,
// the embedded one, which the next test proves by reading the text back.
it("prints in one embedded font, bold paragraphs at 12 pt and others at 10 pt", () => {
  const output = pdf([
    { text: "Title", bold: true },
    { text: "Body" },
  ]).output();
  expect(output).toContain("/BaseFont /DejaVu");
  const used = [...output.matchAll(/\/(F\d+) (\d+) Tf/g)];
  expect(used.map((m) => m[2])).toEqual(["12", "10"]);
  expect(new Set(used.map((m) => m[1])).size).toBe(1);
});

it("prints text outside Latin-1 as entered and drops control characters", async () => {
  const doc = pdf([{ text: "Łódź ⅜ ≥ 10 kΩ №5\u0001\tend" }]);
  expect(await pdfLines(doc)).toEqual(["Łódź ⅜ ≥ 10 kΩ №5 end"]);
});

it("prints a character the font lacks as a box, one per character", async () => {
  const doc = pdf([{ text: "AB-漢字-12 Fuel 🔥 pump ЖЩ" }]);
  expect(await pdfLines(doc)).toEqual(["AB-□□-12 Fuel □ pump ЖЩ"]);
});

it("wraps a long paragraph at the text width and keeps its words in order", async () => {
  const words = Array.from({ length: 80 }, (_, i) => `word${i}`);
  const doc = pdf([{ text: words.join(" ") }]);
  const printed = await pdfLines(doc);
  expect(printed.length).toBeGreaterThan(1);
  expect(printed.join(" ")).toBe(words.join(" "));
  for (const text of printed)
    expect(doc.getTextWidth(text)).toBeLessThanOrEqual(TEXT_WIDTH_MM);
});

it("spaces lines 6 mm apart and paragraphs 2 mm more", () => {
  const output = pdf([{ text: "one\ntwo" }, { text: "three" }]).output();
  const [one, two, three] = baselines(output).map((y) => y / POINTS_PER_MM);
  expect(one - two).toBeCloseTo(LINE_MM, 5);
  expect(two - three).toBeCloseTo(LINE_MM + PARAGRAPH_GAP_MM, 5);
});

it("starts a new page once 33 one-line paragraphs fill one (Characterizes current behaviour)", () => {
  const pages = (count: number) =>
    pdf(
      Array.from({ length: count }, () => ({ text: "x" })),
    ).getNumberOfPages();
  expect(pages(33)).toBe(1);
  expect(pages(34)).toBe(2);
});

describe("paragraphPdf footer", () => {
  const FOOTER = [
    "Records time zone: Central Time (America/Chicago)",
    "2026-12-01 14:05 UTC from America/New_York to America/Chicago by Jordan Lee: Base moved to Texas",
  ];
  const body = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ text: `Line ${i}` }));

  it("prints the footer at the foot of every page, below the text", async () => {
    const doc = paragraphPdf(body(70), font, { footer: FOOTER });
    const pages = doc.getNumberOfPages();
    expect(pages).toBeGreaterThan(1);
    for (let page = 1; page <= pages; page++) {
      const runs = await pageRuns(doc, page);
      const footer = runs.filter((run) => FOOTER.includes(run.text));
      expect(footer.map((run) => run.text)).toEqual(FOOTER);
      for (const run of footer) expect(run.size).toBe(FOOTER_FONT_PT);
      expect(footer[footer.length - 1].top).toBeCloseTo(FOOTER_BASELINE_MM, 1);
      const text = runs.filter((run) => !footer.includes(run));
      expect(text.length).toBeGreaterThan(0);
      expectApart(runs);
      for (const run of text)
        expect(run.top).toBeLessThanOrEqual(footer[0].top - FOOTER_GAP_MM);
    }
  });

  it("wraps a long footer line whole and moves text to a new page sooner", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `reason${i}`).join(" ");
    const doc = paragraphPdf(body(33), font, { footer: [long] });
    expect(doc.getNumberOfPages()).toBe(2);
    const runs = await pageRuns(doc, 2);
    expect(linesOf(runs, long)).toBe(long);
    expectApart(runs);
  });

  it("cuts the lines a footer builder fits to one line each, ending in …", async () => {
    const long = "W".repeat(400);
    const doc = paragraphPdf(body(3), font, {
      footer: (fitLine) => [FOOTER[0], fitLine(long), long.slice(0, 5)],
    });
    const runs = await pageRuns(doc);
    const footer = runs.filter((run) => run.size === FOOTER_FONT_PT);
    expect(footer.map((run) => run.text)).toEqual([
      FOOTER[0],
      expect.stringMatching(/^W+…$/),
      "WWWWW",
    ]);
    for (const run of footer)
      expect(run.right).toBeLessThanOrEqual(A4_MM.width - 17 + 0.1);
    expect(footer[1].right).toBeGreaterThan(A4_MM.width - 17 - 5);
  });

  it("keeps the page's text where it was with a one-line footer", () => {
    const pages = (footer?: string[]) =>
      paragraphPdf(body(33), font, { footer }).getNumberOfPages();
    expect(pages([FOOTER[0]])).toBe(pages());
  });

  it("refuses a footer that leaves no room for the text", () => {
    const footer = Array.from({ length: 80 }, (_, i) => `Line ${i}`);
    expect(() => paragraphPdf(body(1), font, { footer })).toThrow(
      "The page footer is too long to leave room for the document's text.",
    );
  });
});

const FOOTER_FONT_PT = 8;
// 10 mm above the foot of an A4 page.
const FOOTER_BASELINE_MM = 287;
// The text's last baseline stays this far above the footer's first.
const FOOTER_GAP_MM = 8;

describe("cutToWidth", () => {
  const doc = new jsPDF({ unit: "mm" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);

  it("keeps a line that fits", () => {
    expect(cutToWidth(doc, "Short reason", 50)).toBe("Short reason");
  });

  it("cuts a longer line, spaces or none, to the width, ending in the ellipsis", () => {
    for (const text of ["word ".repeat(100), "W".repeat(500)]) {
      const cut = cutToWidth(doc, text, 50);
      expect(cut.endsWith("…")).toBe(true);
      expect(doc.getTextWidth(cut)).toBeLessThanOrEqual(50);
      expect(doc.getTextWidth(`${text.slice(0, cut.length)}…`)).toBeGreaterThan(
        50,
      );
      expect(text.startsWith(cut.slice(0, -1))).toBe(true);
    }
    expect(cutToWidth(doc, "W".repeat(500), 50, "...")).toMatch(/W\.\.\.$/);
  });
});
