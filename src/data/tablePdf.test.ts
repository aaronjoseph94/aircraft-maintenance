/**
 * Responsibility: Pins how text is cleaned before it prints, shared by the
 *   table, paragraph and logbook PDFs, and where the band's lines sit,
 *   whole, at the field maximums: the common layout's positions, the 6 pt
 *   floor, the dated line, the table's start below a grown band on every
 *   page, the footer's line explaining a box, the footer's note wrapped
 *   apart from the page label, rows fitted to one line, and right-to-left
 *   text drawn without reordering numbers.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, src/data/tablePdf.ts, src/domain (installConfig,
 *   organization, fleet: the field maximums; recordsPackage,
 *   recordsSettings: the footer notes), tests/fixtures (pdfText, pdfRuns,
 *   recordsSettings).
 */
import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import {
  embedFont,
  lineFit,
  MISSING_GLYPH_NOTE,
  stripControls,
  tablePdf,
  type PageOrientation,
  type TablePdfOptions,
} from "./tablePdf";
import { APP_NAME_MAX } from "../domain/installConfig";
import { FLEET_NAME_MAX_LENGTH } from "../domain/fleet";
import { CERTIFICATE_NUMBER_MAX } from "../domain/organization";
import { RECORDS_COPY_LINE } from "../domain/recordsPackage";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
} from "../domain/recordsSettings";
import {
  dejaVuFont,
  pdfDrawnRuns,
  pdfLines,
  RTL_SAMPLES,
} from "../../tests/fixtures/pdfText";
import {
  bandHeight,
  EDGE_SLACK_MM,
  everyPageRuns,
  expectApart,
  expectInBand,
  linesOf,
  MAX_CERTIFICATE,
  MAX_NAME,
  MAX_ORGANIZATION_LINE,
  pageRuns,
  runOf,
} from "../../tests/fixtures/pdfRuns";
import { MAX_RECORDS } from "../../tests/fixtures/recordsSettings";

const SPACE_CODE = 0x20;
const DEL_CODE = 0x7f;
const C1_END = 0x9f;

// Bidi overrides, a zero-width space and a C1 control, as an old record or an
// import may hold them.
const HIDDEN_CELL = "Acme\u0085Air \u202Erep\u202C\u200B air";

describe("stripControls", () => {
  it("prints a tab as one space", () => {
    expect(stripControls("Torque\t25 in-lb\t\tok")).toBe("Torque 25 in-lb  ok");
  });

  it("ends a line at CRLF as at a newline, and prints a lone CR as a space", () => {
    expect(stripControls("A\r\nB\rC\n\nD")).toBe("A\nB C\n\nD");
  });

  it("prints every other C0 control character as a space, so words stay apart", () => {
    expect(stripControls("alpha\rbeta\tgamma\u0007delta")).toBe(
      "alpha beta gamma delta",
    );
    const controls = Array.from({ length: SPACE_CODE }, (_, code) =>
      String.fromCharCode(code),
    ).join("");
    const newline = controls.indexOf("\n");
    expect(stripControls(`[${controls}]`)).toBe(
      `[${" ".repeat(newline)}\n${" ".repeat(SPACE_CODE - newline - 1)}]`,
    );
  });

  it("prints DEL and every C1 control character as a space too", () => {
    const controls = Array.from({ length: C1_END - DEL_CODE + 1 }, (_, i) =>
      String.fromCharCode(DEL_CODE + i),
    ).join("");
    expect(stripControls(`next\u0085line[${controls}]`)).toBe(
      `next line[${" ".repeat(controls.length)}]`,
    );
  });

  it("prints the line and paragraph separators as a space, so words stay apart", () => {
    expect(stripControls("N123\u2028AB\u2029C")).toBe("N123 AB C");
  });

  it("keeps non-Latin text and astral characters", () => {
    const kept = "\u00a0 Łódź ⅜ ≥ 10 kΩ №5 😀";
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

  it("prints a hidden character as nothing, and a control as a space", async () => {
    const pdf = tablePdf(
      [{ title: "Parts", columns: ["Part"], rows: [[HIDDEN_CELL]], notes: [] }],
      {
        orientation: "portrait",
        header: { title: "T", subtitle: "S", right: "R" },
        footer: { note: "N", label: "L" },
        font: dejaVuFont(),
      },
    );
    expect(await pdfLines(pdf)).toContain("Acme Air rep air");
  });
});

const FOOTER_FONT_PT = 8;
// A letter page's width less tablePdf's 10 and 10.4 mm side margins.
const PORTRAIT_TEXT_WIDTH_MM = 195.5;
// The longest registration, and one led by Arabic letters.
const MAX_REGISTRATION = "N" + "W".repeat(FLEET_NAME_MAX_LENGTH - 1);
const RTL_REGISTRATION = `${RTL_SAMPLES[1][1]} N55X`;

// The longest zone notes a page footer prints (R80), one per line, each cut
// to a portrait page's text width.
function maxZoneNote(): string {
  const pdf = new jsPDF({ unit: "mm", format: "letter" });
  const printable = embedFont(pdf, dejaVuFont());
  pdf.setFontSize(FOOTER_FONT_PT);
  const fit = lineFit(pdf, printable, PORTRAIT_TEXT_WIDTH_MM);
  return pageFooterNoteLines(MAX_RECORDS, PAGE_FOOTER_CHANGES, fit).join("\n");
}

// Each note, the label beside it, and the start of the label that must show.
const FOOTER_CASES = [
  ["the records copy line", RECORDS_COPY_LINE, MAX_REGISTRATION, "NWWWWWWW"],
  ["the longest zone notes", maxZoneNote(), MAX_REGISTRATION, "NWWWWWWW"],
  [
    "an Arabic-led note",
    `${RTL_SAMPLES[1][1]} ${RECORDS_COPY_LINE}`,
    RTL_REGISTRATION,
    "N55X",
  ],
] as const;

// Wrapping moves spaces and pdf.js splits runs at its own places, so a note
// printed whole compares equal without them. pdf.js reads Arabic back as
// presentation forms, and NFKC folds those and "…" alike on both sides.
function comparable(text: string): string {
  return text.normalize("NFKC").replace(/\s/g, "");
}

// Enough rows for several pages, each with a box, so every page carries the
// box line above its footer too.
function boxedParts(orientation: PageOrientation) {
  return {
    title: "Parts",
    columns: ["Part", "Note"],
    rows: Array.from({ length: 60 }, (_, i) => [`P-${i}`, "Seal \u{1F6E9}"]),
    notes: [],
    orientation,
  };
}

describe("tablePdf box line", () => {
  const documentWith = (cell: string, helvetica = false) =>
    tablePdf(
      [
        {
          title: "Parts",
          columns: ["Part", "Note"],
          rows: Array.from({ length: 80 }, (_, i) => [`P-${i}`, cell]),
          notes: [],
        },
      ],
      {
        orientation: "portrait",
        header: { title: "T", subtitle: "S", right: "R" },
        footer: { note: "N", label: "L" },
        font: helvetica ? undefined : dejaVuFont(),
      },
    );

  it("explains a box on every page, above the footer and clear of the rows", async () => {
    const pdf = documentWith("Seal \u{1F6E9}");
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
    for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
      const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
      expectApart(runs);
      const note = runs.filter((run) => run.text === MISSING_GLYPH_NOTE);
      expect(note).toHaveLength(1);
      const footerTop = runOf(runs, "N").top;
      expect(note[0].top).toBeLessThan(footerTop);
      for (const run of runs.filter((r) => r.top !== footerTop))
        expect(run.top).toBeLessThanOrEqual(note[0].top);
    }
  });

  it("adds no line for a box typed as text, or in Helvetica", async () => {
    for (const pdf of [
      documentWith("Seal \u25A1"),
      documentWith("Seal \u{1F6E9}", true),
    ])
      expect(await pdfLines(pdf)).not.toContain(MISSING_GLYPH_NOTE);
  });
});

describe("tablePdf footer", () => {
  it("cuts a long label clear of the footer's note, keeping the page number", async () => {
    const pdf = tablePdf(
      [{ title: "Parts", columns: ["Part"], rows: [["A"]], notes: [] }],
      {
        orientation: "portrait",
        header: { title: "T", subtitle: "S", right: "R" },
        footer: { note: "Recorded status only.", label: "N" + "W".repeat(149) },
        font: dejaVuFont(),
      },
    );
    const runs = (await pageRuns(pdf)).filter((run) => run.text.trim());
    expectApart(runs);
    expect(runs.some((run) => /^NW+… \| Page 1 of 1$/.test(run.text))).toBe(
      true,
    );
  });

  it("refuses a note too long to leave room for a table", () => {
    const note = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n");
    expect(() =>
      tablePdf([boxedParts("portrait")], {
        orientation: "portrait",
        header: { title: "T", subtitle: "S", right: "R" },
        footer: { note, label: "L" },
        font: dejaVuFont(),
      }),
    ).toThrow(
      "The page footer is too long to leave room for the document's text.",
    );
  });

  it.each(
    (["portrait", "landscape"] as const).flatMap((orientation) =>
      FOOTER_CASES.map((c) => [orientation, ...c] as const),
    ),
  )(
    "prints a %s footer with %s apart from the page label, on every page",
    async (orientation, _, note, label, shown) => {
      const pdf = tablePdf([boxedParts(orientation)], {
        orientation,
        header: { title: "T", subtitle: "S", right: "R" },
        footer: { note, label },
        font: dejaVuFont(),
      });
      const pages = await everyPageRuns(pdf);
      expect(pages.length).toBeGreaterThan(1);
      for (const [i, page] of pages.entries()) {
        const runs = page.filter((run) => run.text.trim());
        expectApart(runs);
        const pageLabel = `| Page ${i + 1} of ${pages.length}`;
        const labels = runs.filter((run) => run.text.includes(pageLabel));
        expect(labels).toHaveLength(1);
        expect(labels[0].text).toContain(shown);
        const boxLine = runOf(runs, MISSING_GLYPH_NOTE);
        const noteText = runs
          .filter((run) => run.top > boxLine.top && run !== labels[0])
          .sort((a, b) => a.top - b.top || a.x - b.x)
          .map((run) => run.text)
          .join("");
        expect(comparable(noteText)).toBe(comparable(note));
      }
    },
  );
});

describe("tablePdf fitted rows", () => {
  it("cuts a built row to one line of its first column, ending in …", async () => {
    const pdf = tablePdf(
      [
        {
          title: "Zone",
          columns: ["Notes", "Other"],
          shares: [3, 1],
          rows: (fit) => [[fit.cut("W".repeat(400)), "x"]],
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
    const rows = (await pageRuns(pdf)).filter((run) => /^W/.test(run.text));
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toMatch(/^W+…$/);
    // Letter portrait's text runs from 10 to 215.9 - 10.4 mm; the first
    // column takes 3/4 of it and keeps 2 mm of padding.
    const columnRight = 10 + ((215.9 - 10 - 10.4) * 3) / 4 - 2;
    expect(rows[0].right).toBeLessThanOrEqual(columnRight + EDGE_SLACK_MM);
    expect(rows[0].right).toBeGreaterThan(columnRight - 5);
  });
});

describe("tablePdf text direction", () => {
  const dates = "2027-01-02 AD 2020-01-02";
  const groups = "1/2/2027 3/4/2028";

  it.each(RTL_SAMPLES)(
    "keeps registrations, dates and AD numbers in order on lines led by %s, and number groups after it",
    async (_, letters) => {
      const after = `Tail N55X ${letters} ${groups}`;
      const pdf = tablePdf(
        [
          {
            title: `${letters} N55X ${dates}`,
            columns: ["Item"],
            rows: [[`${letters} N55X due ${dates}`]],
            notes: [after],
          },
        ],
        {
          orientation: "portrait",
          header: {
            title: `${letters} N55X`,
            subtitle: "S",
            right: "R",
            organization: `${letters} ${groups}`,
          },
          footer: { note: after, label: "L" },
          font: dejaVuFont(),
        },
      );
      const runs = await pdfDrawnRuns(pdf);
      const dated = runs.filter((run) => run.includes("2027-01-02"));
      const grouped = runs.filter((run) => run.includes("1/2/2027"));
      expect(dated).toHaveLength(2);
      for (const run of dated)
        expect(run).toMatch(/ N55X (due )?2027-01-02 AD 2020-01-02$/);
      expect(grouped).toHaveLength(3);
      expect(grouped.every((run) => run.endsWith(` ${groups}`))).toBe(true);
      expect(runs.some((run) => run.endsWith(" N55X"))).toBe(true);
    },
  );
});

describe("tablePdf in Helvetica", () => {
  it("prints a hidden character as nothing, and a control as a space", async () => {
    const pdf = tablePdf(
      [{ title: "Parts", columns: ["Part"], rows: [[HIDDEN_CELL]], notes: [] }],
      {
        orientation: "portrait",
        header: { title: "T", subtitle: "S", right: "R" },
        footer: { note: "N", label: "L" },
      },
    );
    expect(await pdfLines(pdf)).toContain("Acme Air rep air");
  });
});

describe("embedFont", () => {
  it("drops hidden characters before it looks for glyphs, keeping joiners", () => {
    const printable = embedFont(new jsPDF(), dejaVuFont());
    expect(printable("a\u202Eb\u200Bc\uFEFFd\u2066e\uD800f")).toBe("abcdef");
    expect(printable("\u0627\u200C\u0628")).toBe("\u0627\u200C\u0628");
  });

  it("says whether it printed a character the font lacks as a box", () => {
    const printable = embedFont(new jsPDF(), dejaVuFont());
    printable("Société \u25A1 typed");
    expect(printable.hadMissingGlyph()).toBe(false);
    printable("東");
    expect(printable.hadMissingGlyph()).toBe(true);
    printable("plain");
    expect(printable.hadMissingGlyph()).toBe(true);
  });

  it("counts a box only when it survives the cut a fitted line makes", () => {
    const printable = embedFont(new jsPDF(), dejaVuFont());
    const cutAfter = (n: number) => (text: string) =>
      Array.from(text).slice(0, n).join("") + "\u2026";
    expect(printable.fitted("ab \u25A1 cd \u6771", cutAfter(5))).toBe(
      "ab \u25A1 \u2026",
    );
    expect(printable.hadMissingGlyph()).toBe(false);
    expect(printable.fitted("a\u202Eb \u6771 c", cutAfter(4))).toBe(
      "ab \u25A1\u2026",
    );
    expect(printable.hadMissingGlyph()).toBe(true);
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
    const runs = await pageRuns(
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
    const runs = await pageRuns(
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
      runOf(await pageRuns(pdf), "Part").top;
    expect(await tableTop(fits)).toBeCloseTo(await tableTop(plain), 2);
  });

  it("shrinks an organization line beside the title before moving it", async () => {
    const line =
      "Skyline Aviation Services LLC, certificate number SKY-12345-ABC";
    const runs = await pageRuns(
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

  it("keeps the common layout's positions: 20 mm band, table at 26 mm", async () => {
    const runs = await pageRuns(
      bandPdf({ title: "N206DF", subtitle: "Cessna", right: GENERATED }),
    );
    expect(runOf(runs, "N206DF").top).toBeCloseTo(TITLE_BASELINE_MM, 1);
    expect(runOf(runs, "Cessna").top).toBeCloseTo(SUBTITLE_BASELINE_MM, 1);
    expect(runOf(runs, "PARTS").top).toBeCloseTo(TABLE_TITLE_BASELINE_MM, 1);
  });

  it("moves right-hand text below rather than shrink it past 6 pt", async () => {
    const line = fitsOnlyBelowFloor(TITLE);
    const runs = await pageRuns(
      bandPdf({
        title: TITLE,
        subtitle: "C208",
        right: GENERATED,
        organization: line,
      }),
    );
    const organization = runOf(runs, line);
    expect(organization.size).toBeCloseTo(BODY_FONT_PT, 2);
    expect(organization.top).toBeGreaterThan(runOf(runs, TITLE).top);
  });

  it.each(["portrait", "landscape"] as const)(
    "prints the dated line at the left under the subtitle on a %s page, growing the band",
    async (orientation) => {
      const pdf = bandPdf(
        {
          title: "N206DF | AIRCRAFT RECORDS PACKAGE",
          subtitle: RECORDS_SUBTITLE,
          right: GENERATED,
          organization: "Skyline Aviation, certificate number SKY123",
          dated: DATED,
        },
        orientation,
      );
      const runs = await pageRuns(pdf);
      const dated = runOf(runs, DATED);
      const subtitle = runOf(runs, RECORDS_SUBTITLE);
      expect(runOf(runs, GENERATED).top).toBe(subtitle.top);
      expect(dated.x).toBeCloseTo(subtitle.x, 2);
      expect(dated.top - subtitle.top).toBeCloseTo(BODY_LINE_MM, 2);
      expect(dated.size).toBe(BODY_FONT_PT);
      expect(bandHeight(pdf)).toBeCloseTo(DATED_BAND_MM, 2);
      expect(runOf(runs, "PARTS").top - bandHeight(pdf)).toBeCloseTo(
        TABLE_TITLE_BASELINE_MM - BAND_MM,
        1,
      );
    },
  );

  it("starts the table below a grown band on later pages too", async () => {
    const pdf = tablePdf(
      [{ ...TABLE, rows: Array.from({ length: 120 }, (_, i) => [`R${i}`]) }],
      {
        orientation: "portrait",
        header: EXTREME_HEADER,
        footer: { note: "N", label: "L" },
        font: dejaVuFont(),
      },
    );
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
    const band = bandHeight(pdf);
    expect(band).toBeGreaterThan(BAND_MM);
    const heading = runOf(await pageRuns(pdf, 2), "PARTS");
    expect(heading.top - band).toBeGreaterThan(TABLE_GAP_MM);
  });

  it.each(["portrait", "landscape"] as const)(
    "keeps every header line whole, apart and inside the band on a %s page, at the extremes",
    async (orientation) => {
      expect(MAX_NAME).toHaveLength(APP_NAME_MAX);
      expect(MAX_CERTIFICATE).toHaveLength(CERTIFICATE_NUMBER_MAX);
      expect(LONG_SUBTITLE).toHaveLength(120);
      const pdf = bandPdf(EXTREME_HEADER, orientation);
      const runs = await pageRuns(pdf);
      const band = bandHeight(pdf);
      const inBand = runs.filter((x) => x.top < band);
      for (const text of Object.values(EXTREME_HEADER))
        expect(linesOf(inBand, text)).toBe(text);
      for (const run of inBand) expectInBand(run, pdf, band);
      expectApart(inBand);
      const dated = inBand.filter((x) => LONG_DATED.includes(x.text));
      const above = inBand.filter((x) => !dated.includes(x));
      expect(Math.min(...dated.map((x) => x.top))).toBeGreaterThan(
        Math.max(...above.map((x) => x.top)),
      );
      expect(runOf(runs, "Part").top - band).toBeGreaterThan(TABLE_GAP_MM);
    },
  );
});

const BAND_MM = 20;
const MIN_BAND_FONT_PT = 6;
const BODY_FONT_PT = 8;
const BAND_GAP_MM = 4;
// The common layout's baselines, and the first table title's: the table
// starts at 26 mm and its title sits 4 mm into it.
const TITLE_BASELINE_MM = 10;
const SUBTITLE_BASELINE_MM = 16;
const TABLE_TITLE_BASELINE_MM = 30;
// One 8 pt line at the band's 1.15 line spacing.
const BODY_LINE_MM = BODY_FONT_PT * (25.4 / 72) * 1.15;
// The subtitle's baseline, one 8 pt line, then the band's 4 mm below it.
const DATED_BAND_MM = SUBTITLE_BASELINE_MM + BODY_LINE_MM + 4;
// The table's first text sits at least this far below the band.
const TABLE_GAP_MM = 6;
const RECORDS_SUBTITLE =
  "Cessna 206 Stationair | S/N DEMO-demo-206 | Demo Flight Operations";
// What records.pdf and the status sheet date their statuses by; the longest
// is the longest zone label Intl gives.
const DATED = "Statuses as of 2026-06-15, Central Time (America/Chicago)";
const LONG_DATED =
  "Statuses as of 2026-06-15, Australian Central Western Standard Time (Australia/Eucla)";
// A right-hand text too long to sit beside a portrait subtitle.
const LONG_RIGHT =
  "Generated 2026-06-15 09:30 UTC | Copy for the Alaska Regional Flight Operations Program office";
// Wider than a portrait page at the title's size.
const LONG_TITLE =
  "N12345678901234567890ABCDEF | AIRCRAFT RECORDS PACKAGE | SECOND COPY";
const LONG_SUBTITLE =
  "de Havilland Canada DHC-6-300 Twin Otter Series 400 | S/N 1234567890-ABCDEFG | Alaska Regional Flight Operations Program";
const EXTREME_HEADER = {
  title: LONG_TITLE,
  subtitle: LONG_SUBTITLE,
  right: LONG_RIGHT,
  organization: MAX_ORGANIZATION_LINE,
  dated: LONG_DATED,
};

// A right-hand line that fits beside this title (portrait) at 5.5 pt but
// not at the 6 pt floor.
function fitsOnlyBelowFloor(title: string): string {
  const pdf = new jsPDF({ unit: "mm", format: "letter" });
  embedFont(pdf, dejaVuFont());
  const width = (text: string, size: number) => {
    pdf.setFontSize(size);
    return pdf.getTextWidth(text);
  };
  const room =
    PORTRAIT_RIGHT_MM - LEFT_MM - width(title, TITLE_FONT_PT) - BAND_GAP_MM;
  const words = "Skyline Aviation Services Regional certificate number";
  const source = Array.from({ length: 4 }, () => words).join(" ");
  for (let n = 1; n <= source.length; n++) {
    const text = source.slice(0, n).trimEnd();
    if (
      width(text, MIN_BAND_FONT_PT) > room &&
      width(text, BELOW_FLOOR_PT) <= room
    )
      return text;
  }
  throw new Error("No line fits only below the floor");
}

const LEFT_MM = 10;
const PORTRAIT_RIGHT_MM = 205.5;
const TITLE_FONT_PT = 15;
const BELOW_FLOOR_PT = 5.5;
