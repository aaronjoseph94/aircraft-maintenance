/**
 * Responsibility: The export registry: every records export names the
 *   records time zone, and every download site and export builder is
 *   registered or says why it carries no note.
 * Layer: Test. vitest; reads src/components, src/data and src/domain from
 *   disk; never shipped.
 * Dependencies: vitest, node:fs, fflate, src/data (export builders, demo),
 *   src/components (Planning, AuditSummary CSVs), src/domain (export inputs,
 *   recordsSettings), tests/fixtures (pdfText, recordsSettings, workOrders).
 *
 * R12: time zone notes go on every records export. A new builder or download
 * site fails here until it is registered, with its note or its reason.
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adReport } from "./adReport";
import { aircraftStatusReport } from "./aircraftStatusReport";
import { boardSummaryPdf } from "./boardSummaryPdf";
import { demoSnapshot } from "./demo";
import { inventoryPrintDocument } from "./inventoryPrintDocument";
import { logbookPdf } from "./logbookPdf";
import { paperCheckCsv, paperCheckPdf } from "./paperCheckReport";
import { requestPdf } from "./partsRequestPdf";
import { poPdf } from "./poPdf";
import { exportRecordsPackage } from "./recordsPackage";
import { changeSummaryCsv } from "../components/AuditSummary";
import { forecastCsv, readableForecast } from "../components/Planning";
import { summarizeAudit } from "../domain/auditSummary";
import { boardSummary } from "../domain/boardSummary";
import { toCsv } from "../domain/csv";
import {
  costReportView,
  ledgerReportCsvRows,
  snapshotCostReport,
} from "../domain/costs/costReport";
import { inventoryTagFields, tagZoneNote } from "../domain/inventoryPrinting";
import type { Snapshot } from "../domain/model";
import type { ExportIdentity } from "../domain/organization";
import type { PartsRequest } from "../domain/partsRequests";
import type { PurchaseOrder } from "../domain/purchaseOrders";
import {
  footerZoneNote,
  recordsOf,
  recordsTodayOf,
  timeZoneCsvNoteLines,
  type RecordsSettings,
} from "../domain/recordsSettings";
import { pdfLines, serveDejaVuFont } from "../../tests/fixtures/pdfText";
import { withRecords } from "../../tests/fixtures/recordsSettings";
import { workOrderComponent } from "../../tests/fixtures/workOrders";

const SRC = path.resolve(__dirname, "..");
const IDENTITY: ExportIdentity = { name: "Skyline Aviation" };
const CHATHAM_LINE = "Records time zone: Chatham Time (Pacific/Chatham)";
const UNKNOWN_LINE = "Records time zone: not yet known on this device";
// Who saved CHATHAM's one change, which every listing of it names, and the
// file a compact note points to for the list.
const CHANGE_SAVER = "Jordan Lee";
const FULL_LIST = "records-time-zone.csv";
const CHATHAM: RecordsSettings = {
  timeZone: {
    zone: "Pacific/Chatham",
    source: "stored",
    confirmed: true,
    damaged: false,
    changes: [
      {
        kind: "changed",
        from: "America/Chicago",
        to: "Pacific/Chatham",
        at: Date.parse("2026-11-30T10:00:00Z"),
        by: "Jordan Lee",
        reason: "Base moved to the Chatham Islands",
      },
    ],
    moreChanges: false,
  },
};
// The AD report and other exports date by the clock.
const NOW = "2026-12-01T12:00:00Z";
const MONTH = "2026-11";
const MONTH_START = "2026-11-01";
const MONTH_END = "2026-11-30";

/**
 * Every records export, as its download site builds it from the snapshot,
 * read back as text a person sees.
 */
const EXPORTS: Record<string, (s: Snapshot) => Promise<string>> = {
  "records package README": async (s) => packageFile(s, "README.txt"),
  "records package records-time-zone.csv": async (s) =>
    packageFile(s, "records-time-zone.csv"),
  "records package records.pdf": async (s) => packageFile(s, "records.pdf"),
  "status sheet": async (s) =>
    pdfText(await aircraftStatusReport(s, s.aircraft[0].uuid, IDENTITY)),
  "board summary": async (s) =>
    pdfText(await boardSummaryPdf(boardSummary(s), IDENTITY)),
  "cost CSV": async (s) => costCsv(s),
  "purchase order": async (s) =>
    pdfText(await poPdf(purchaseOrder(), { ...BUYER }, s)),
  "parts request": async (s) =>
    pdfText(await requestPdf(partsRequest(), s, "request", IDENTITY)),
  // LogbookEntry passes the footer note; the entry text never holds it.
  logbook: async (s) =>
    pdfText(await logbookPdf("Entry text", footerZoneNote(s))),
  "AD report": async (s) =>
    pdfText((await adReport(s, s.aircraft[0].uuid, IDENTITY)).pdf),
  "paper check PDF": async (s) =>
    pdfText(await paperCheckPdf(s, s.aircraft[0].uuid, MONTH, IDENTITY)),
  "paper check CSV": async (s) => paperCheckCsv(s, s.aircraft[0].uuid, MONTH),
  // InventoryPrinting passes the note for both kinds; a label ignores it.
  "inventory tag": async (s) => {
    const item = workOrderComponent();
    return inventoryPrintDocument({
      item,
      kind: "tag",
      height: 4,
      tag: inventoryTagFields(s, item),
      zoneNote: tagZoneNote(s),
    });
  },
  "change summary": async (s) =>
    changeSummaryCsv(
      s,
      summarizeAudit([], { from: MONTH_START, to: MONTH_END }),
    ),
  "forecast CSV": async (s) =>
    forecastCsv(
      s,
      readableForecast(s, recordsTodayOf(s, Date.now())),
      () => "N1",
    ),
};

/**
 * R84: the one export that prints only the zone line, with the ruling's
 * reason. Every other export must print more.
 */
const SHORT_FORM_EXPORTS: Record<string, string> = {
  "inventory tag":
    "a physical label, not a records export: only the zone line fits beside its QR code, so a 4 in tag stays on one label and Print is never blocked",
};

/**
 * Exports whose note counts the changes and points to the full list instead
 * of listing them, each with why.
 */
const COMPACT_FORM_EXPORTS: Record<string, string> = {
  logbook:
    "one footer line beside the page number; the entry text never holds a note",
};

/**
 * Download sites that hand a builder its note: the call each makes, which
 * EXPORTS makes too, so a site that drops or blanks its note fails here.
 */
const SITE_NOTES: Record<string, string> = {
  "Costs.tsx": "timeZoneCsvNoteLines(recordsOf(s))",
  "InventoryPrinting.tsx": "zoneNote = tagZoneNote(s)",
  "LogbookEntry.tsx": "zoneNote = footerZoneNote(snapshot!)",
};

/** Files that are not records exports, each with why it has no zone note. */
const NOT_RECORDS_EXPORTS: Record<string, string> = {
  "pending entries": "a sync and recovery file, not a records export",
  "demo backup": "a sync and recovery file, not a records export",
  "guided flight draft": "a sync and recovery file, not a records export",
  "checklist .fmd": "a template, with no records dates",
  "component template": "a template, with no records dates",
  "task CSV format": "a template, with no records dates",
  "blank import CSV": "a template, with no records dates",
  "maintenance CSV instructions": "instructions, with no records dates",
  "settings extract": "a raw table extract, dated as stored",
  "closeout correction":
    "logbook addendum text, regulatory (14 CFR 43.9); a note would change it",
  "inventory label": "a part number and QR code, with no dates",
  "uploaded file copy": "a file a user uploaded, saved or shown as it was",
  "logbook photo preview": "a photo a user took, shown before it is uploaded",
  "download helper":
    "the shared save routine; each call of it is registered at its caller",
  "planning screen print":
    "a print of the screen, not a file; the screen names its records date",
};

/**
 * Each download site in src/components, in source order: the exports it
 * produces (EXPORTS) or why it has no note (NOT_RECORDS_EXPORTS).
 */
const EXPORT_SITES: Record<string, readonly (readonly string[])[]> = {
  "Airworthiness.tsx": [["AD report"], ["AD report"]],
  "AuditSummary.tsx": [["change summary"]],
  "Board.tsx": [["board summary"]],
  "Checklists.tsx": [["checklist .fmd"]],
  "ComponentCloseoutCorrection.tsx": [["closeout correction"]],
  "ComponentTemplates.tsx": [["component template"]],
  "Costs.tsx": [["cost CSV"]],
  "DemoBackup.tsx": [["demo backup"], ["demo backup"], ["demo backup"]],
  "ExportAircraftStatus.tsx": [["status sheet"]],
  "ExportRecordsPackage.tsx": [
    [
      "records package README",
      "records package records-time-zone.csv",
      "records package records.pdf",
    ],
  ],
  "FileLink.tsx": [["uploaded file copy"]],
  "GuidedFlight.tsx": [["guided flight draft"]],
  "InstallSettingsNotice.tsx": [["pending entries"]],
  "InventoryAttachments.tsx": [["uploaded file copy"], ["uploaded file copy"]],
  "InventoryPrinting.tsx": [["inventory tag", "inventory label"]],
  "KeepOnDevice.tsx": [["uploaded file copy"], ["uploaded file copy"]],
  "LogbookEntry.tsx": [["logbook"], ["logbook"], ["logbook"]],
  "LogbookPhotos.tsx": [["logbook photo preview"]],
  "MaintenanceCsvImport.tsx": [["maintenance CSV instructions"]],
  "PaperCheck.tsx": [["paper check CSV"], ["paper check PDF"]],
  "PartsRequests.tsx": [["parts request"]],
  "Planning.tsx": [["planning screen print"], ["forecast CSV"]],
  // The second is the PDF preview window, a blob URL of the same order.
  "PurchaseOrders.tsx": [
    ["purchase order"],
    ["purchase order"],
    ["parts request"],
  ],
  "Records.tsx": [["pending entries"]],
  "SettingsExtracts.tsx": [["settings extract"], ["settings extract"]],
  "StrandedWork.tsx": [["pending entries"]],
  "TaskCsvImport.tsx": [["task CSV format"]],
  "WorkspaceUnavailable.tsx": [["pending entries"]],
  "ui.tsx": [["download helper"], ["download helper"], ["blank import CSV"]],
};

/**
 * Modules in src/components, src/data and src/domain that write a PDF or
 * CSV: the exports they build, or [] for layout and format helpers that
 * build none alone.
 */
const EXPORT_BUILDERS: Record<string, readonly string[]> = {
  "components/AuditSummary.tsx": ["change summary"],
  "components/ComponentTemplates.tsx": ["component template"],
  "components/Costs.tsx": ["cost CSV"],
  "components/Planning.tsx": ["forecast CSV"],
  "components/SettingsExtracts.tsx": ["settings extract"],
  "components/ui.tsx": ["blank import CSV"],
  "data/adReport.ts": ["AD report"],
  "data/aircraftStatusReport.ts": ["status sheet"],
  "data/boardSummaryPdf.ts": ["board summary"],
  "data/logbookPdf.ts": ["logbook"],
  "data/paperCheckReport.ts": ["paper check PDF", "paper check CSV"],
  "data/partsRequestPdf.ts": ["parts request"],
  "data/poPdf.ts": ["purchase order"],
  "data/recordsPackage.ts": ["records package records.pdf"],
  "domain/costs/costReport.ts": ["cost CSV"],
  "domain/recordsPackage.ts": [
    "records package README",
    "records package records-time-zone.csv",
  ],
  "data/pdfDraw.ts": [],
  "data/pdfLayout.ts": [],
  "data/tablePdf.ts": [],
  "domain/csv.ts": [],
};

// A call that saves, shows or prints a file: download(…) but not its
// definition, a document's .save(…), savePdf(…), print…Report(…), .print(),
// a blob URL, and a link's download name.
const SITE_PATTERN =
  /(?<!function )\bdownload\(|(?:\bpdf|\bdoc|\))\.save\(|\bsavePdf\(|(?<!function )\bprint\w*Report\(|\.print\(|\bcreateObjectURL\(|\.download\s*=/g;
const BUILDER_PATTERN =
  /from "jspdf"|\bparagraphPdf\(|\btablePdf\(|\btoCsv\(|\bappendNoteRows\(/;
const SOURCE_FILE = /\.tsx?$/;
const TEST_FILE = /\.test\.tsx?$/;

beforeEach(() => {
  serveDejaVuFont();
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("every records export", () => {
  it.each(Object.keys(EXPORTS))(
    "%s names the records time zone",
    async (name) => {
      const text = await EXPORTS[name](withRecords(demoSnapshot(), CHATHAM));
      expect(text).toContain(CHATHAM_LINE);
    },
  );

  it.each(Object.keys(EXPORTS))(
    "%s says the zone is not yet known without a profile",
    async (name) => {
      expect(await EXPORTS[name](demoSnapshot())).toContain(UNKNOWN_LINE);
    },
  );
});

describe("the note's form", () => {
  it.each(Object.keys(EXPORTS))(
    "%s prints the form the registry names for it",
    async (name) => {
      const text = await EXPORTS[name](withRecords(demoSnapshot(), CHATHAM));
      expect(text).toContain(CHATHAM_LINE);
      if (name in SHORT_FORM_EXPORTS) {
        expect(text).not.toContain(CHANGE_SAVER);
        expect(text).not.toContain(FULL_LIST);
      } else if (name in COMPACT_FORM_EXPORTS) {
        expect(text).toContain(FULL_LIST);
      } else {
        expect(text).toContain(CHANGE_SAVER);
      }
    },
  );

  it("names only known exports as short or compact", () => {
    const named = [
      ...Object.keys(SHORT_FORM_EXPORTS),
      ...Object.keys(COMPACT_FORM_EXPORTS),
    ];
    expect(named.filter((name) => !(name in EXPORTS))).toEqual([]);
  });
});

describe("the registry", () => {
  it("registers every download site or says why it carries no note", () => {
    const found = Object.fromEntries(
      componentFiles()
        .map((file) => [file, countSites(file)] as const)
        .filter(([, count]) => count > 0),
    );
    const registered = Object.fromEntries(
      Object.entries(EXPORT_SITES).map(([file, sites]) => [file, sites.length]),
    );
    expect(found).toEqual(registered);
  });

  it("finds each site's note call where the site passes it", () => {
    for (const [file, call] of Object.entries(SITE_NOTES))
      expect(componentSource(file), file).toContain(call);
  });

  it("registers every module that writes a PDF or CSV", () => {
    expect(builderModules()).toEqual(Object.keys(EXPORT_BUILDERS).sort());
  });

  it("names only exports it knows, and uses every one", () => {
    const known = [
      ...Object.keys(EXPORTS),
      ...Object.keys(NOT_RECORDS_EXPORTS),
    ];
    const used = new Set([
      ...Object.values(EXPORT_SITES).flat(2),
      ...Object.values(EXPORT_BUILDERS).flat(),
    ]);
    expect([...used].filter((name) => !known.includes(name))).toEqual([]);
    expect(known.filter((name) => !used.has(name))).toEqual([]);
  });
});

async function packageFile(s: Snapshot, file: string): Promise<string> {
  const result = await exportRecordsPackage({
    snapshot: s,
    identity: IDENTITY,
    aircraftUuid: s.aircraft[0].uuid,
    backend: null,
    fileLinks: null,
  });
  const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
  if (!file.endsWith(".pdf")) return strFromU8(files[file]);
  return pdfBytesText(files[file]);
}

async function pdfText(pdf: {
  output(type: "arraybuffer"): ArrayBuffer;
}): Promise<string> {
  return (await pdfLines(pdf as Parameters<typeof pdfLines>[0])).join("\n");
}

async function pdfBytesText(bytes: Uint8Array): Promise<string> {
  return pdfText({ output: () => bytes.slice().buffer });
}

function costCsv(s: Snapshot): string {
  const report = snapshotCostReport(s, {
    aircraftUuid: s.aircraft[0].uuid,
    from: "2026-01-01",
    to: "2026-12-31",
  });
  // Costs.tsx passes the CSV notes to the rows.
  const notes = timeZoneCsvNoteLines(recordsOf(s));
  return toCsv(ledgerReportCsvRows(costReportView(report, 0), notes));
}

const BUYER = { identity: IDENTITY, organization: null, logo: null };

function purchaseOrder(): PurchaseOrder {
  return {
    number: "PO-1",
    phase: "issued",
    currency: "USD",
    shippingCents: 0,
    receipts: [],
    shipments: [],
    vendor: "Vendor",
    vendorContact: "",
    shipTo: "Hangar",
    notes: "",
    lines: [],
  } as unknown as PurchaseOrder;
}

function partsRequest(): PartsRequest {
  return {
    uuid: "req",
    number: "PR-1",
    mode: "parts",
    shipFrom: "Hangar",
    billTo: "Office",
    engineer: "",
    lines: [],
  } as unknown as PartsRequest;
}

function componentFiles(): string[] {
  return readdirSync(path.join(SRC, "components"))
    .filter((file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file))
    .sort();
}

function componentSource(file: string): string {
  return readFileSync(path.join(SRC, "components", file), "utf8");
}

function countSites(file: string): number {
  return componentSource(file).match(SITE_PATTERN)?.length ?? 0;
}

function builderModules(): string[] {
  return ["components", "data", "domain"]
    .flatMap((root) =>
      readdirSync(path.join(SRC, root), {
        recursive: true,
        encoding: "utf8",
      }).map((file) => `${root}/${file.split(path.sep).join("/")}`),
    )
    .filter((file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file))
    .filter((file) =>
      BUILDER_PATTERN.test(readFileSync(path.join(SRC, file), "utf8")),
    )
    .sort();
}
