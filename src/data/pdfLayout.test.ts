/**
 * Responsibility: Pins the paragraph layout: page size, the embedded font,
 *   wrapping, the gap after each paragraph, when a new page starts, the
 *   footer every page carries below the text and its line explaining a
 *   box, cutting a line to a width, the logo on page 1, bold text drawn
 *   in the one face, and right-to-left text drawn without reordering
 *   numbers.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/pdfLayout.ts, src/data/pdfDraw.ts (cutToWidth),
 *   src/data/tablePdf.ts,
 *   tests/fixtures (pdfText, pdfRuns, pdfImages, brandImages).
 */
// @vitest-environment node
import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { cutToWidth } from "./pdfDraw";
import { drawBoldText, paragraphPdf, type Paragraph } from "./pdfLayout";
import { embedFont, MISSING_GLYPH_NOTE } from "./tablePdf";
import {
  dejaVuFont,
  pdfBoldRuns,
  pdfColoredRuns,
  pdfDrawnRuns,
  pdfLines,
  RTL_SAMPLES,
} from "../../tests/fixtures/pdfText";
import {
  expectApart,
  linesOf,
  MM_PER_PT,
  EDGE_SLACK_MM,
  pageRuns,
  PARAGRAPH_MARGIN_MM,
} from "../../tests/fixtures/pdfRuns";
import { drawablePngOf, imageBoxes } from "../../tests/fixtures/pdfImages";
import { pngOf } from "../../tests/fixtures/brandImages";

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

it("draws bold paragraphs bold, and others regular", async () => {
  const doc = pdf([{ text: "Title", bold: true }, { text: "Body" }]);
  expect(await pdfBoldRuns(doc)).toEqual(["Title"]);
});

it("prints text outside Latin-1 as entered and control characters as spaces", async () => {
  const doc = pdf([{ text: "Łódź ⅜ ≥ 10 kΩ №5\u0001end" }]);
  expect(await pdfLines(doc)).toEqual(["Łódź ⅜ ≥ 10 kΩ №5 end"]);
});

it("prints a character the font lacks as a box, one per character", async () => {
  const doc = pdf([{ text: "AB-漢字-12 Fuel 🔥 pump ЖЩ" }]);
  expect(await pdfLines(doc)).toEqual([
    "AB-□□-12 Fuel □ pump ЖЩ",
    MISSING_GLYPH_NOTE,
  ]);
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
      footer: (fit) => [FOOTER[0], fit.cut(long), long.slice(0, 5)],
    });
    const runs = await pageRuns(doc);
    const footer = runs.filter((run) => run.size === FOOTER_FONT_PT);
    expect(footer.map((run) => run.text)).toEqual([
      FOOTER[0],
      expect.stringMatching(/^W+…$/),
      "WWWWW",
    ]);
    const edge = A4_MM.width - PARAGRAPH_MARGIN_MM;
    for (const run of footer)
      expect(run.right).toBeLessThanOrEqual(edge + EDGE_SLACK_MM);
    expect(footer[1].right).toBeGreaterThan(edge - 5);
  });

  it("measures and cuts a footer builder's text to a room in the footer's font", async () => {
    const quarter = TEXT_WIDTH_MM / 4;
    let measured = { width: 0, w: 0, indent: 0 };
    const doc = paragraphPdf(body(3), font, {
      footer: (fit) => {
        measured = {
          width: fit.width,
          w: fit.measure("WW"),
          indent: fit.measure("    "),
        };
        return [fit.cut("W".repeat(400), quarter), "    indented"];
      },
    });
    expect(measured.width).toBe(TEXT_WIDTH_MM);
    // Two W's at 8 pt DejaVu: 2 x 0.989 em.
    expect(measured.w).toBeCloseTo((2 * 0.989 * 8) / POINTS_PER_MM, 1);
    const [run, indented] = (await pageRuns(doc)).filter(
      (r) => r.size === FOOTER_FONT_PT,
    );
    expect(run.text).toMatch(/^W+…$/);
    expect(run.right - run.x).toBeLessThanOrEqual(quarter + EDGE_SLACK_MM);
    expect(run.right - run.x).toBeGreaterThan(quarter - 5);
    // A continuation line keeps its indent.
    expect(indented.x - run.x).toBeCloseTo(measured.indent, 1);
  });

  it("keeps the page's text where it was with a one-line footer", () => {
    const pages = (footer?: string[]) =>
      paragraphPdf(body(33), font, { footer }).getNumberOfPages();
    expect(pages([FOOTER[0]])).toBe(pages());
  });

  it("adds the box line under the footer on every page only when a box printed", async () => {
    const boxed = paragraphPdf([{ text: "東" }, ...body(70)], font, {
      footer: FOOTER,
    });
    for (let page = 1; page <= boxed.getNumberOfPages(); page++) {
      const runs = await pageRuns(boxed, page);
      const footer = runs.filter((run) => run.size === FOOTER_FONT_PT);
      expect(footer.map((run) => run.text)).toEqual([
        ...FOOTER,
        MISSING_GLYPH_NOTE,
      ]);
      expect(footer.at(-1)?.top).toBeCloseTo(FOOTER_BASELINE_MM, 1);
      expectApart(runs);
      for (const run of runs.filter((r) => !footer.includes(r)))
        expect(run.top).toBeLessThanOrEqual(footer[0].top - FOOTER_GAP_MM);
    }
    const typed = await pdfLines(
      paragraphPdf([{ text: "Tick \u25A1" }], font, { footer: FOOTER }),
    );
    expect(typed).not.toContain(MISSING_GLYPH_NOTE);
  });

  it("prints the box line alone when the document has no footer", async () => {
    expect(await pdfLines(pdf([{ text: "東" }]))).toEqual([
      "□",
      MISSING_GLYPH_NOTE,
    ]);
    expect(await pdfLines(pdf([{ text: "x" }]))).toEqual(["x"]);
  });

  it("adds the box line for a box in the footer itself", async () => {
    const lines = await pdfLines(
      paragraphPdf([{ text: "x" }], font, { footer: ["Zone by 東"] }),
    );
    expect(lines).toEqual(["x", "Zone by □", MISSING_GLYPH_NOTE]);
  });

  it("adds the box line for a fitted footer line only when the cut keeps its box", async () => {
    const long = "W".repeat(400);
    const footerOf = (line: string) =>
      paragraphPdf([{ text: "x" }], font, {
        footer: (fit) => [fit.cut(line)],
      });
    expect(await pdfLines(footerOf(`${long} \u6771`))).not.toContain(
      MISSING_GLYPH_NOTE,
    );
    expect(await pdfLines(footerOf(`\u6771 ${long}`))).toContain(
      MISSING_GLYPH_NOTE,
    );
  });

  it("adds no box line for text a footer builder only measures", async () => {
    const pdf = paragraphPdf([{ text: "x" }], font, {
      footer: (fit) => {
        fit.measure("\u6771");
        return ["Zone"];
      },
    });
    expect(await pdfLines(pdf)).not.toContain(MISSING_GLYPH_NOTE);
  });

  it("refuses a footer that leaves no room for the text", () => {
    const footer = Array.from({ length: 80 }, (_, i) => `Line ${i}`);
    expect(() => paragraphPdf(body(1), font, { footer })).toThrow(
      "The page footer is too long to leave room for the document's text.",
    );
  });
});

describe("paragraphPdf logo", () => {
  const logoOf = (width: number, height: number) => ({
    data: drawablePngOf(width, height),
    width,
    height,
  });
  const body = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ text: `Line ${i}` }));
  const FOOTER = ["Records time zone: Central Time (America/Chicago)"];

  it("draws the logo top left on page 1 only, 12 mm tall, with the text below it and no line lost", async () => {
    const paragraphs = [
      { text: "PURCHASE ORDER PO-1", bold: true },
      ...body(70),
    ];
    const doc = paragraphPdf(paragraphs, font, {
      logo: logoOf(512, 512),
      footer: FOOTER,
    });
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    const [logo, ...others] = imageBoxes(doc);
    expect(others).toEqual([]);
    expect(logo.x).toBeCloseTo(PARAGRAPH_MARGIN_MM, 5);
    expect(logo.height).toBeCloseTo(LOGO_HEIGHT_MM, 5);
    expect(logo.width).toBeCloseTo(LOGO_HEIGHT_MM, 5);
    const [first] = await pageRuns(doc, 1);
    expect(first.text).toBe("PURCHASE ORDER PO-1");
    expect(first.top - first.size * ASCENT * MM_PER_PT).toBeGreaterThan(
      logo.top + logo.height,
    );
    expect((await pageRuns(doc, 2))[0].top).toBeCloseTo(TOP_MM, 1);
    const printed = await pdfLines(doc);
    expect(printed.filter((line) => line.startsWith("Line "))).toEqual(
      body(70).map((p) => p.text),
    );
  });

  it("fits a wide logo to 60 mm across and a tall one to 12 mm high", () => {
    const box = (width: number, height: number) =>
      imageBoxes(
        paragraphPdf(body(1), font, { logo: logoOf(width, height) }),
      )[0];
    const wide = box(1024, 100);
    expect(wide.width).toBeCloseTo(LOGO_MAX_WIDTH_MM, 5);
    expect(wide.height).toBeCloseTo((LOGO_MAX_WIDTH_MM * 100) / 1024, 5);
    const tall = box(300, 1024);
    expect(tall.height).toBeCloseTo(LOGO_HEIGHT_MM, 5);
    expect(tall.width).toBeCloseTo((LOGO_HEIGHT_MM * 300) / 1024, 5);
  });

  it("leaves out a logo that would print as a hairline", async () => {
    for (const [width, height] of [
      [1024, 1],
      [1, 1024],
      [1024, 30],
    ]) {
      const doc = paragraphPdf(body(1), font, { logo: logoOf(width, height) });
      expect(imageBoxes(doc)).toEqual([]);
      expect((await pageRuns(doc, 1))[0].top).toBeCloseTo(TOP_MM, 1);
    }
  });

  it("leaves out the logo when the footer leaves page 1 no room for text below it", async () => {
    const footer = Array.from({ length: 74 }, (_, i) => `Note ${i}`);
    const doc = paragraphPdf(body(1), font, {
      logo: logoOf(512, 512),
      footer,
    });
    expect(imageBoxes(doc)).toEqual([]);
    expect(doc.getNumberOfPages()).toBe(1);
    expect((await pageRuns(doc, 1))[0].text).toBe("Line 0");
  });

  it("prints the document without the logo when the logo cannot be embedded", async () => {
    const broken = {
      data: new Uint8Array(pngOf(300, 100)),
      width: 300,
      height: 100,
    };
    const doc = paragraphPdf(body(2), font, { logo: broken });
    expect(imageBoxes(doc)).toEqual([]);
    expect(await pdfLines(doc)).toEqual(["Line 0", "Line 1"]);
    expect((await pageRuns(doc, 1))[0].top).toBeCloseTo(TOP_MM, 1);
  });
});

// The first baseline on a page without a logo.
const TOP_MM = 18;
const LOGO_HEIGHT_MM = 12;
const LOGO_MAX_WIDTH_MM = 60;
// A glyph's reach above its baseline, as a share of its size.
const ASCENT = 0.76;
const FOOTER_FONT_PT = 8;
// 10 mm above the foot of an A4 page.
const FOOTER_BASELINE_MM = 287;
// The text's last baseline stays this far above the footer's first.
const FOOTER_GAP_MM = 8;

describe("paragraphPdf text direction", () => {
  const record = "N55X due 2027-01-02 AD 2020-01-02";

  it.each(RTL_SAMPLES)(
    "keeps the registration, date and AD number in order on a line led by %s, and number groups after it",
    async (_, letters) => {
      const doc = paragraphPdf(
        [
          { text: `${letters} ${record}`, bold: true },
          { text: `${letters} ${record}` },
        ],
        font,
        { footer: [`Tail N55X ${letters} 1/2/2027 3/4/2028`] },
      );
      const [heading, body, footer] = await pdfDrawnRuns(doc);
      expect(heading.endsWith(` ${record}`)).toBe(true);
      expect(body.endsWith(` ${record}`)).toBe(true);
      expect(footer.endsWith(" 1/2/2027 3/4/2028")).toBe(true);
    },
  );
});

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

  it("cuts right-to-left text so the wrap keeps it on one line", () => {
    const embedded = new jsPDF({ unit: "mm" });
    embedFont(embedded, font);
    embedded.setFontSize(8);
    const text = `${RTL_SAMPLES[1][1]} N55X `.repeat(30);
    for (const width of [40, 100, TEXT_WIDTH_MM]) {
      const cut = cutToWidth(embedded, text, width);
      expect(embedded.splitTextToSize(cut, width)).toEqual([cut]);
    }
  });
});

describe("drawBoldText", () => {
  it("strokes the text in its own color, and leaves what follows as it was", async () => {
    const doc = new jsPDF({ unit: "mm" });
    embedFont(doc, font);
    doc.setTextColor(255, 0, 0);
    doc.setLineDashPattern([1, 1], 0);
    doc.setLineWidth(1);
    drawBoldText(doc, "AD 2026-01-01", 10, 10);
    doc.text("Amdt: 3", 10, 20);
    expect(doc.getLineWidth()).toBe(1);
    expect(doc.getDrawColor()).toBe("#000000");
    expect(await pdfBoldRuns(doc)).toEqual(["AD 2026-01-01"]);
    expect(await pdfLines(doc)).toEqual(["AD 2026-01-01", "Amdt: 3"]);
    expect(await pdfColoredRuns(doc)).toEqual([
      { text: "AD 2026-01-01", color: "#ff0000" },
      { text: "Amdt: 3", color: "#ff0000" },
    ]);
    // The outline strokes solid, in the text's red, inside a saved state.
    expect(doc.output()).toMatch(/q\n1\. 0\. 0\. RG\n[\d.]+ w\n\[\] 0\. d\n/);
  });
});
