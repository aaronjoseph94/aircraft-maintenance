/**
 * Responsibility: Pins the AD compliance worksheet: the organization's name
 *   on every page, its fields, grouping and order, page breaks and
 *   continuation lines, corrections, file name, records time zone footer and
 *   its missing-glyph line, text in any script in the embedded font,
 *   right-to-left text drawn without reordering numbers, and print
 *   hand-off.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/adReport.ts, src/data/demo.ts,
 *   src/domain/airworthiness.ts, src/domain/components.ts,
 *   src/domain/recordsSettings.ts, src/domain/organization.ts,
 *   src/domain/productIdentity.ts, src/data/tablePdf.ts, tests/fixtures
 *   (pdfRuns, recordsSettings, pdfText, organizationMaximums).
 */
// @vitest-environment node
import type { jsPDF } from "jspdf";
import { test, expect, vi, afterEach, beforeEach } from "vitest";
import { adReport, adReportWorkOrders, printADReport } from "./adReport";
import { demoSnapshot } from "./demo";
import { blankAD, blankADTask, type AD } from "../domain/airworthiness";
import { componentSchema } from "../domain/components";
import { totalSeconds, type Snapshot } from "../domain/model";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
  type RecordsSettings,
} from "../domain/recordsSettings";
import {
  EDGE_SLACK_MM,
  expectApart,
  expectFooterChange,
  pageRuns,
  zoneNoteRuns,
  type PdfRun,
} from "../../tests/fixtures/pdfRuns";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import {
  pdfBoldRuns,
  pdfDrawnRuns,
  pdfLines,
  RTL_SAMPLES,
  serveDejaVuFont,
} from "../../tests/fixtures/pdfText";
import { MAX_NAME, WIDE_NAME } from "../../tests/fixtures/organizationMaximums";
import { exportIdentity, type ExportIdentity } from "../domain/organization";
import { PRODUCT_NAME } from "../domain/productIdentity";
import { FLEET_NAME_MAX_LENGTH } from "../domain/fleet";
import { MISSING_GLYPH_NOTE } from "./tablePdf";

// The zone line, 3 changes of one line each, where the full list is, and the
// change log: the footer's budget at the maximum.
const FOOTER_NOTE_LINES = 6;
const MARGIN_MM = 12.7;

// The schema's limit on an AD number's length.
const AD_NUMBER_MAX_LENGTH = 100;
const HEADING_PT = 10;
// WIDE_NAME is about 209 mm at 10 pt against the 190.5 mm line.
const WIDE_HEADING_PT = 9;
// Names and reasons outside Windows-1252, the built-in fonts' encoding.
const GREEK = "Ἀθῆναι";
const CYRILLIC = "Перенос базы";
// No font has U+1F6E9, so it prints as U+25A1.
const NO_GLYPH = "\u{1F6E9}";
const BOX = "\u25A1";
const SKYLINE: ExportIdentity = {
  name: "Skyline Air Charter",
  certificateNumber: "SKY123",
};
// Enough applicability text to run one AD over several pages.
const LONG_REASON = "Long applicability detail. ".repeat(700);

beforeEach(serveDejaVuFont);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function recordedAD(s: Snapshot, number: string, over: Partial<AD> = {}) {
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = number;
  return { ...r, ...over };
}

function installedEngine(s: Snapshot, installedSeconds: number) {
  const a = s.aircraft[0];
  return componentSchema.parse({
    uuid: "engine",
    kind: "component",
    version: 1,
    aircraftUuid: a.uuid,
    componentType: "Engine",
    partNumber: "PN",
    serial: "ENGINE-SN",
    manufacturer: "Lycoming",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: true,
    installed: true,
    installedDate: "2026-01-01",
    installedSeconds,
    installedCycles: a.cycles,
    timeSinceNew: 100 * 3600,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 20,
    serviceDaysBase: 0,
  });
}

function complianceEntry(taskUuid: string) {
  return {
    uuid: crypto.randomUUID(),
    taskUuid,
    date: "2026-01-02",
    hours: 2340,
    cycles: null,
    method: "ORIGINAL-METHOD",
    serviceBulletin: "",
    terminatedBy: "",
    workOrderUuid: "",
    mechanic: "Mechanic",
    certificate: "",
    evidence: "",
    recordedAt: Date.parse("2026-01-02T12:00:00Z"),
    recordedBy: "demo-admin",
  };
}

function printTab() {
  return { close: vi.fn(), location: { href: "" } };
}

test("prints the worksheet fields, applicability and PCW without inventing signatures", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  const r = blankAD(a.uuid);
  r.source.number = "2026-01-01";
  r.source.subject = "Inspect fittings";
  r.applicability = "Previously Complied With (PCW)";
  r.reviewRequired = false;
  r.priorCompliance = {
    date: "2025-12-01",
    aircraftHours: 1200,
    componentHours: null,
  };
  s.airworthiness = [r];
  const { pdf } = await adReport(s, a.uuid, SKYLINE);
  const output = await textOf(pdf);
  for (const label of [
    "2026-01-01",
    "Inspect fittings",
    "Superseded by:",
    "Prepared by:",
    "Terminated by:",
    "Sig:",
    "1200.0",
  ])
    expect(output).toContain(label);
  expect(pdf.getNumberOfPages()).toBe(1);
});

test("paginates long entries without dropping the final text", async () => {
  const s = demoSnapshot();
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-02-02";
  r.reason = "Long applicability detail. ".repeat(700) + "FINAL-TEXT";
  s.airworthiness = [r];
  const { pdf } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  const lines = await pdfLines(pdf);
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  expect(lines.join("\n")).toContain("FINAL-TEXT");
  expect(lines).toContain("AD 2026-02-02 (continued)");
});

test("wraps the longest AD number inside the page where it continues", async () => {
  const s = demoSnapshot();
  s.aircraft[0].registration = "N" + "W".repeat(19);
  s.airworthiness = [
    recordedAD(s, "W".repeat(AD_NUMBER_MAX_LENGTH), {
      reason: "Long applicability detail. ".repeat(700),
    }),
  ];
  const { pdf } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  const width = pdf.internal.pageSize.getWidth();
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    for (const run of runs)
      expect(run.right, run.text).toBeLessThanOrEqual(
        width - MARGIN_MM + EDGE_SLACK_MM,
      );
  }
});

test("heads every page with the organization's name in bold, never its certificate number", async () => {
  const s = demoSnapshot();
  s.airworthiness = [recordedAD(s, "2026-02-02", { reason: LONG_REASON })];
  const { pdf } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = await pageRuns(pdf, page);
    expect(runs[0].text).toBe(SKYLINE.name);
    expect(Math.min(...runs.map((run) => run.top))).toBe(runs[0].top);
  }
  const bold = await pdfBoldRuns(pdf);
  expect(bold.filter((text) => text === SKYLINE.name)).toHaveLength(
    pdf.getNumberOfPages(),
  );
  const output = await textOf(pdf);
  expect(output).not.toContain("SKY123");
  expect(output).not.toContain(PRODUCT_NAME);
});

test("names the config's appName before the profile arrives", async () => {
  const s = demoSnapshot();
  const identity = exportIdentity({}, "Ridgeline Ops");
  const { pdf } = await adReport(s, s.aircraft[0].uuid, identity);
  expect((await pdfLines(pdf))[0]).toBe("Ridgeline Ops");
});

test("prints the name without hidden characters, and a control as a space", async () => {
  const s = demoSnapshot();
  const identity = { name: "Sky\u0085line \u202Eria\u202C\u200B Air" };
  const { pdf } = await adReport(s, s.aircraft[0].uuid, identity);
  expect((await pdfLines(pdf))[0]).toBe("Sky line ria Air");
});

test("prints the longest and the widest name whole, shrinking the widest to the page", async () => {
  const s = demoSnapshot();
  s.airworthiness = [recordedAD(s, "2026-02-02", { reason: LONG_REASON })];
  for (const name of [MAX_NAME, WIDE_NAME]) {
    const { pdf } = await adReport(s, s.aircraft[0].uuid, { name });
    const width = pdf.internal.pageSize.getWidth();
    const runs = (await pageRuns(pdf, 2)).filter((run) => run.text.trim());
    expectApart(runs);
    const [heading] = runs;
    expect(heading.text).toBe(name);
    expect(heading.right).toBeLessThanOrEqual(
      width - MARGIN_MM + EDGE_SLACK_MM,
    );
    expect(heading.size).toBe(name === MAX_NAME ? HEADING_PT : WIDE_HEADING_PT);
  }
});

test("adds the box line to every page's footer only when a box printed", async () => {
  const s = withRecords(demoSnapshot(), MAX_RECORDS);
  s.airworthiness = [recordedAD(s, "2026-02-02", { reason: LONG_REASON })];
  const boxed = await adReport(s, s.aircraft[0].uuid, {
    name: `Skyline ${NO_GLYPH}`,
  });
  const { pdf } = boxed;
  const height = pdf.internal.pageSize.getHeight();
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    const notes = zoneNoteRuns(runs);
    expect(notes).toHaveLength(FOOTER_NOTE_LINES);
    const note = runs.filter((run) => run.text === MISSING_GLYPH_NOTE);
    expect(note).toHaveLength(1);
    expect(note[0].top).toBeGreaterThan(notes.at(-1)?.top ?? height);
    for (const run of runs)
      if (!notes.includes(run) && run.top < notes[0].top)
        expect(bottomOf(run)).toBeLessThan(notes[0].top);
  }
  const plain = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  expect(await pdfLines(plain.pdf)).not.toContain(MISSING_GLYPH_NOTE);
});

test("adds no box line when the box is cut from the name or a change's reason", async () => {
  const records: RecordsSettings = {
    timeZone: {
      ...MAX_RECORDS.timeZone,
      changes: [
        {
          ...MAX_RECORDS.timeZone.changes[0],
          reason: `${"W".repeat(400)} ${NO_GLYPH}`,
        },
      ],
      moreChanges: false,
    },
  };
  const s = withRecords(demoSnapshot(), records);
  const { pdf } = await adReport(s, s.aircraft[0].uuid, {
    name: `${"W".repeat(120)} ${NO_GLYPH}`,
  });
  expect(await pdfLines(pdf)).not.toContain(MISSING_GLYPH_NOTE);
});

test("starts the row after a wrapped continuation line as far below it as after a short one", async () => {
  const s = demoSnapshot();
  const gapAfterContinuation = async (number: string) => {
    s.airworthiness = [recordedAD(s, number, { reason: LONG_REASON })];
    const { pdf } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
    const runs = await pageRuns(pdf, 2);
    const last = runs.findIndex((run) => run.text.endsWith("(continued)"));
    return {
      oneLine: runs[last].text.startsWith("AD "),
      gap: runs[last + 1].top - runs[last].top,
    };
  };
  const short = await gapAfterContinuation("2026-02-02");
  const wrapped = await gapAfterContinuation("W".repeat(AD_NUMBER_MAX_LENGTH));
  expect([short.oneLine, wrapped.oneLine]).toEqual([true, false]);
  expect(wrapped.gap).toBeCloseTo(short.gap, 1);
});

test("prints each AD's number, its section and its continuation bold, and its labels regular", async () => {
  const s = demoSnapshot();
  const r = recordedAD(s, `2026-02-02 ${NO_GLYPH}`, {
    reason: "Long applicability detail. ".repeat(700),
  });
  s.airworthiness = [r];
  const bold = await pdfBoldRuns(
    (await adReport(s, s.aircraft[0].uuid, SKYLINE)).pdf,
  );
  expect(bold).toContain(`2026-02-02 ${BOX}`);
  expect(bold).toContain("Airframe");
  expect(bold).toContain(`AD 2026-02-02 ${BOX} (continued)`);
  expect(bold.filter((text) => /^(Amdt|Iss|Eff|Subject):/.test(text))).toEqual(
    [],
  );
});

test("prints a corrected compliance entry once, with the original it replaced", async () => {
  const s = demoSnapshot();
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-03-03";
  r.applicability = "Applicable";
  r.reviewRequired = false;
  const task = { ...blankADTask(), description: "Inspect", intervalHours: 100 };
  r.tasks = [task];
  const original = complianceEntry(task.uuid);
  r.history = [
    original,
    {
      ...original,
      uuid: crypto.randomUUID(),
      hours: 2330,
      method: "CORRECTED-METHOD",
      corrects: original.uuid,
      correctionReason: "WRONG-PAGE",
      recordedAt: Date.parse("2026-01-05T12:00:00Z"),
    },
  ];
  s.airworthiness = [r];
  const output = await textOf(
    (await adReport(s, s.aircraft[0].uuid, SKYLINE)).pdf,
  );
  expect(output).toContain("Method: CORRECTED-METHOD");
  expect(output).toContain("WRONG-PAGE");
  expect(output).toContain("Method: ORIGINAL-METHOD | Name: Mechanic");
  expect(output.match(/Compliance record: 1\/2\/2026/g)).toHaveLength(1);
});

test("prints as the latest compliance the entry that sets the next due when dates tie, not the one corrected last", async () => {
  const s = demoSnapshot();
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-03-04";
  r.applicability = "Applicable";
  r.reviewRequired = false;
  const task = { ...blankADTask(), description: "Inspect", intervalHours: 100 };
  r.tasks = [task];
  const first = { ...complianceEntry(task.uuid), mechanic: "FIRST-MECH" };
  const second = {
    ...complianceEntry(task.uuid),
    mechanic: "SECOND-MECH",
    recordedAt: first.recordedAt + 1,
  };
  // A note-only correction of the first entry, recorded after both.
  const fix = {
    ...first,
    uuid: crypto.randomUUID(),
    corrects: first.uuid,
    correctionReason: "NOTE-ONLY",
    evidence: "Logbook page 43",
    recordedAt: second.recordedAt + 1,
  };
  r.history = [first, second, fix];
  s.airworthiness = [r];
  const output = await textOf(
    (await adReport(s, s.aircraft[0].uuid, SKYLINE)).pdf,
  );
  // The latest entry fills the AD's signature block; the others are listed
  // with their own name and certificate lines.
  expect(output).toContain("Name: SECOND-MECH");
  expect(output).not.toContain("Name: SECOND-MECH | Cert");
  expect(output).toContain("Name: FIRST-MECH | Cert");
});

test("groups by section, then component, then AD number in numeric order, a page each", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  s.management = [installedEngine(s, totalSeconds(a))];
  const engineAD = recordedAD(s, "2020-ENGINE", { componentUuid: "engine" });
  engineAD.source.section = "Engine";
  s.airworthiness = [
    engineAD,
    recordedAD(s, "2026-10-01"),
    recordedAD(s, "2026-9-01"),
    recordedAD(s, "2026-OTHER", { aircraftUuid: s.aircraft[1].uuid }),
  ];
  const { pdf } = await adReport(s, a.uuid, SKYLINE);
  const lines = await pdfLines(pdf);
  const output = lines.join("\n");
  const order = ["2026-9-01", "2026-10-01", "Engine", "2020-ENGINE"];
  const at = order.map((text) => lines.indexOf(text));
  expect(at.every((i) => i > 0)).toBe(true);
  expect(at).toEqual([...at].sort((x, z) => x - z));
  expect(output).not.toContain("2026-OTHER");
  expect(output).toContain("Number of ADs: 2 recorded for this airframe.");
  expect(lines).toContain("Hours (TSN): 100.0");
  expect(pdf.getNumberOfPages()).toBe(2);
});

test("marks component hours Unavailable when its usage cannot be computed", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  s.management = [installedEngine(s, totalSeconds(a) + 3600)];
  s.airworthiness = [recordedAD(s, "2020-ENGINE", { componentUuid: "engine" })];
  const lines = await pdfLines((await adReport(s, a.uuid, SKYLINE)).pdf);
  expect(lines).toContain("Hours (TSN): Unavailable");
});

test("says when no ADs are recorded instead of printing an empty worksheet", async () => {
  const s = demoSnapshot();
  const output = await textOf(
    (await adReport(s, s.aircraft[0].uuid, SKYLINE)).pdf,
  );
  expect(output).toContain("No AD records have been entered for this");
});

test("names the file and dates each page footer by today's local date", async () => {
  vi.useFakeTimers({ now: new Date(2026, 5, 15, 12), toFake: ["Date"] });
  const s = demoSnapshot();
  const { pdf, filename } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  const lines = await pdfLines(pdf);
  expect(filename).toBe("AD-Compliance-N206DF-2026-06-15.pdf");
  expect(lines).toContain("N206DF | AD Compliance Report | 2026-06-15");
  expect(lines).toContain("Page 1 of 1");
});

test("names the file without the registration's hidden characters or slashes", async () => {
  vi.useFakeTimers({ now: new Date(2026, 5, 15, 12), toFake: ["Date"] });
  const s = demoSnapshot();
  s.aircraft[0].registration = "N1\u202E23/AB";
  const { filename } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  expect(filename).toBe("AD-Compliance-N123_AB-2026-06-15.pdf");
});

test("cuts the longest registration in the footer, clear of the page number", async () => {
  vi.useFakeTimers({ now: new Date(2026, 5, 15, 12), toFake: ["Date"] });
  const s = demoSnapshot();
  s.aircraft[0].registration = "N" + "W".repeat(FLEET_NAME_MAX_LENGTH - 1);
  const { pdf } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  const runs = (await pageRuns(pdf)).filter((run) => run.text.trim());
  expectApart(runs);
  const label = runs.find((run) => run.text.includes("AD Compliance Report"));
  expect(label?.text).toMatch(/^NW+… \| AD Compliance Report \| 2026-06-15$/);
});

test("names the file and dates each page footer by the records date", async () => {
  // 2026-12-01 in Chicago, already 2026-12-02 in UTC.
  vi.useFakeTimers({
    now: Date.parse("2026-12-02T04:00:00Z"),
    toFake: ["Date"],
  });
  const chicago: RecordsSettings = {
    timeZone: { ...MAX_RECORDS.timeZone, zone: "America/Chicago" },
  };
  const s = withRecords(demoSnapshot(), chicago);
  const { pdf, filename } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  expect(filename).toBe("AD-Compliance-N206DF-2026-12-01.pdf");
  expect(await pdfLines(pdf)).toContain(
    "N206DF | AD Compliance Report | 2026-12-01",
  );
});

test("ends every page with compact zone notes, apart from the rows, at the maximum", async () => {
  const s = withRecords(demoSnapshot(), MAX_RECORDS);
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-02-02";
  r.reason = "Long applicability detail. ".repeat(700) + "FINAL-TEXT";
  s.airworthiness = [r];
  const { pdf } = await adReport(s, s.aircraft[0].uuid, SKYLINE);
  const notes = pageFooterNoteLines(MAX_RECORDS, PAGE_FOOTER_CHANGES);
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  expect(await textOf(pdf)).toContain("FINAL-TEXT");
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    const texts = zoneNoteRuns(runs).map((run) => run.text);
    expect(texts).toHaveLength(FOOTER_NOTE_LINES);
    expect(texts[0]).toBe(notes[0]);
    texts
      .slice(1, 4)
      .forEach((change, i) => expectFooterChange(change, notes[i + 1]));
    expect(texts.slice(4)).toEqual(notes.slice(4));
    for (const run of runs) {
      expect(run.right, run.text).toBeLessThanOrEqual(
        width - MARGIN_MM + EDGE_SLACK_MM,
      );
      expect(bottomOf(run)).toBeLessThan(height);
    }
  }
});

test("prints a customer's name in any script, and a character no font has as the box", async () => {
  const s = demoSnapshot();
  const task = { ...blankADTask(), description: `${CYRILLIC} ${NO_GLYPH}` };
  s.airworthiness = [
    recordedAD(s, "2026-01-01", {
      tasks: [task],
      history: [{ ...complianceEntry(task.uuid), mechanic: GREEK }],
    }),
  ];
  s.airworthiness[0].source.subject = "Société Aérienne Ōtaki";
  const output = await textOf(
    (await adReport(s, s.aircraft[0].uuid, SKYLINE)).pdf,
  );
  expect(output).toContain("Subject: Société Aérienne Ōtaki");
  expect(output).toContain(`Name: ${GREEK}`);
  expect(output).toContain(`Required action: ${CYRILLIC} ${BOX}`);
});

test.each(RTL_SAMPLES)(
  "keeps the registration, date and AD number in order on a line led by %s, and number groups after it",
  async (_, letters) => {
    const record = "N206DF 2027-01-02 AD 2020-01-02";
    const s = demoSnapshot();
    const task = {
      ...blankADTask(),
      description: `${letters} 1/2/2027 3/4/2028`,
    };
    s.airworthiness = [recordedAD(s, "2026-01-01", { tasks: [task] })];
    const identity = { name: `${letters} ${record}` };
    const runs = await pdfDrawnRuns(
      (await adReport(s, s.aircraft[0].uuid, identity)).pdf,
    );
    expect(runs[0].endsWith(` ${record}`)).toBe(true);
    const dated = runs.filter((run) => run.includes("1/2/2027"));
    expect(dated).toHaveLength(1);
    expect(dated[0]).toContain(" 1/2/2027 3/4/2028");
  },
);

test("prints the zone notes' names and reasons in any script", async () => {
  const records: RecordsSettings = {
    timeZone: {
      ...MAX_RECORDS.timeZone,
      changes: [
        {
          ...MAX_RECORDS.timeZone.changes[0],
          by: `${GREEK} ${NO_GLYPH}`,
          reason: `${CYRILLIC} — ${GREEK} ${NO_GLYPH}`,
        },
      ],
      moreChanges: false,
    },
  };
  const s = withRecords(demoSnapshot(), records);
  s.aircraft[0].registration = `N206${NO_GLYPH}`;
  const lines = await pdfLines(
    (await adReport(s, s.aircraft[0].uuid, SKYLINE)).pdf,
  );
  const boxed = (line: string) => line.replaceAll(NO_GLYPH, BOX);
  for (const note of pageFooterNoteLines(records, PAGE_FOOTER_CHANGES))
    expect(lines).toContain(boxed(note));
  expect(lines.join("\n")).toContain(`${CYRILLIC} — ${GREEK} ${BOX}`);
  expect(lines.some((line) => line.startsWith(`N206${BOX} | AD`))).toBe(true);
});

test("says the zone is not yet known in the footer without a profile", async () => {
  const s = demoSnapshot();
  expect(
    await pdfLines((await adReport(s, s.aircraft[0].uuid, SKYLINE)).pdf),
  ).toContain("Records time zone: not yet known on this device");
});

test("refuses an unknown aircraft without fetching the font", async () => {
  await expect(adReport(demoSnapshot(), "missing", SKYLINE)).rejects.toThrow(
    "Aircraft not found.",
  );
  expect(fetch).not.toHaveBeenCalled();
});

test("fails when the font cannot be loaded", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  const s = demoSnapshot();
  await expect(adReport(s, s.aircraft[0].uuid, SKYLINE)).rejects.toThrow(
    "Unable to load the PDF font. Reconnect and try again.",
  );
});

test("prints in the given tab and releases its URL after two minutes", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:report");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
  const tab = printTab();
  const s = demoSnapshot();
  await printADReport(s, s.aircraft[0].uuid, SKYLINE, tab as unknown as Window);
  expect(tab.location.href).toBe("blob:report");
  vi.advanceTimersByTime(119999);
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(revoke).toHaveBeenCalledWith("blob:report");
});

test("asks for pop-ups without a tab, and closes the tab when the report fails", async () => {
  const s = demoSnapshot();
  await expect(
    printADReport(s, s.aircraft[0].uuid, SKYLINE, null),
  ).rejects.toThrow("Allow pop-ups to print the report.");
  const tab = printTab();
  await expect(
    printADReport(s, "missing", SKYLINE, tab as unknown as Window),
  ).rejects.toThrow("Aircraft not found.");
  expect(tab.close).toHaveBeenCalled();
});

test("names each work order the aircraft's compliance history cites, once", () => {
  const s = demoSnapshot();
  const task = blankADTask();
  const entry = (workOrderUuid: string) => ({
    ...complianceEntry(task.uuid),
    workOrderUuid,
  });
  s.airworthiness = [
    recordedAD(s, "2020-01-01", {
      tasks: [task],
      history: [entry("wo-old"), entry(""), entry("wo-old")],
    }),
    recordedAD(s, "2021-02-02", { tasks: [task], history: [entry("wo-new")] }),
    {
      ...recordedAD(s, "2022-03-03", { history: [entry("wo-other")] }),
      aircraftUuid: s.aircraft[1].uuid,
    },
  ];
  expect(adReportWorkOrders(s, s.aircraft[0].uuid)).toEqual([
    "wo-old",
    "wo-new",
  ]);
});

// Every page's text as a reader extracts it, its wrapped lines joined by
// spaces, so a check does not depend on where a line wraps.
async function textOf(pdf: jsPDF): Promise<string> {
  return (await pdfLines(pdf)).join(" ");
}

function bottomOf(run: PdfRun): number {
  return run.top + (run.size * 25.4) / 72 / 4;
}
