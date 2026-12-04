/**
 * Responsibility: Pins the records package content: section order and files,
 *   row order and wording per table, placeholders, component fallbacks, the
 *   file plan and its size limit, file paths, the README with its
 *   organization, records-copy line and records time zone, the zone's
 *   changes table, and the ZIP name.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/recordsPackage.ts, statusSheet.ts,
 *   airworthiness.ts, components.ts, workOrders.ts, model.ts, rejection.ts,
 *   productIdentity.ts, organization.ts and recordsSettings.ts (types),
 *   src/data/demo.ts and tests/fixtures (dueFleet, workOrders).
 */
import { describe, expect, it } from "vitest";
import { withoutMeterReading } from "../../tests/fixtures/dueFleet";
import {
  workOrderCommand,
  workOrderComponent,
} from "../../tests/fixtures/workOrders";
import { demoSnapshot } from "../data/demo";
import { blankAD, blankADTask, type ADCompliance } from "./airworthiness";
import { requirementSchema } from "./components";
import type { AuditEntry, Flight, Snapshot } from "./model";
import {
  buildRecordsPackage,
  MAX_PACKAGE_FILE_BYTES,
  planPackageFiles,
  recordsPackageName,
  RECORDS_COPY_LINE,
  recordsReadme,
  recordsSectionCsv,
  type ChangeLogRows,
  type HistoryCoverage,
  type PackageFile,
  type RecordsPackage,
  type RecordsSectionId,
} from "./recordsPackage";
import { recordsSettingsOf, type RecordsSettings } from "./recordsSettings";
import type { ExportIdentity } from "./organization";
import { PRODUCT_NAME } from "./productIdentity";
import { Rejection } from "./rejection";
import { statusSheet, type StatusSection } from "./statusSheet";
import {
  newWorkTask,
  saveWorkOrder,
  workOrderFieldsSchema,
} from "./workOrders";

const TODAY = "2026-06-15";
const HOUR = 3600;
const DAY_MS = 86_400_000;
const MB = 1024 * 1024;
const AT = Date.parse("2026-06-01T12:00:00Z");
const EMPTY_LOG: ChangeLogRows = { entries: [], complete: true };
const FULL: HistoryCoverage = { complete: true };
const partialLine = (n: number) =>
  `Partial records time zone change list: it holds only the newest ${n} changes. Earlier zone changes are in this records system's change log under Organization and system settings, not in change-log.csv.`;
const ZONE_RULE =
  "A change of the records time zone applies from when it was saved; nothing recorded is re-dated or renumbered.";
const ADOPTED_AT = Date.parse("2026-11-20T09:02:00Z");
const MOVED_AT = Date.parse("2026-12-01T14:05:00Z");
const CHICAGO: RecordsSettings = {
  timeZone: {
    zone: "America/Chicago",
    source: "stored",
    confirmed: true,
    damaged: false,
    changes: [
      {
        kind: "changed",
        from: "America/New_York",
        to: "America/Chicago",
        at: MOVED_AT,
        by: "Jordan Lee",
        reason: "Base moved to Texas",
      },
      {
        kind: "adopted",
        to: "America/New_York",
        at: ADOPTED_AT,
        by: "the system",
        reason: "Adopted from the deployment's RECORDS_TIME_ZONE setting.",
      },
    ],
    moreChanges: false,
  },
};
const SKYLINE: ExportIdentity = {
  name: "Skyline",
  certificateNumber: "SKY123",
};

function build(
  s: Snapshot,
  uuid = s.aircraft[0].uuid,
  log: ChangeLogRows = EMPTY_LOG,
) {
  return buildRecordsPackage(s, uuid, TODAY, log, FULL, undefined);
}

function readmeOf(pkg: RecordsPackage) {
  return recordsReadme(pkg, { at: "x", by: "y" }, [], SKYLINE);
}

function changeLogOf(pkg: RecordsPackage) {
  const found = pkg.sections.find((x) => x.id === "changeLog");
  if (!found) throw new Error("No change log section");
  return found;
}

function section(s: Snapshot, id: RecordsSectionId, uuid?: string) {
  const found = build(s, uuid).sections.find((x) => x.id === id);
  if (!found) throw new Error(`No ${id} section`);
  return found;
}

function flight(s: Snapshot, over: Partial<Flight>): Flight {
  return {
    uuid: crypto.randomUUID(),
    authorId: s.user.id,
    submittedAt: AT,
    status: "accepted",
    aircraftUuid: s.aircraft[0].uuid,
    pilotId: s.user.id,
    startTime: "2026-05-01T10:00:00-05:00",
    hobbsOff: 2341.2 * HOUR,
    hobbsOn: 2342.7 * HOUR,
    tachOff: 2261.2 * HOUR,
    tachOn: 2262.5 * HOUR,
    landings: 2,
    cycles: 1,
    origin: "KMIA",
    destination: "MYNN",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "Smooth",
    discrepancy: "",
    ...over,
  };
}

function form337(
  s: Snapshot,
  uuid: string,
  name: string,
  uploadedAt: number,
  size = 2048,
) {
  return {
    uuid,
    aircraftUuid: s.aircraft[0].uuid,
    category: "form-337" as const,
    name,
    type: "application/pdf",
    size,
    uploadedAt,
    url: `data:application/pdf;base64,${uuid}`,
  };
}

// Closed with one item chosen for the logbook entry, as closing requires.
function completedOrder(s: Snapshot) {
  const task = {
    ...newWorkTask({ kind: "manual", uuid: "manual" }, "Inspect cabin"),
    includeInLogbook: true,
  };
  const opened = saveWorkOrder(s, { ...workOrderCommand(), tasks: [task] }, AT);
  return saveWorkOrder(
    s,
    {
      action: "save",
      uuid: opened.uuid,
      version: opened.version,
      componentUuids: [],
      fields: {
        ...workOrderFieldsSchema.parse(opened),
        status: "completed",
        completionDate: "2026-06-02",
        releaseOutcome: "Approved for return to service.",
      },
      tasks: [{ ...task, status: "completed" }],
    },
    AT + DAY_MS,
  );
}

describe("buildRecordsPackage", () => {
  it("lists the status sheet first, then the records, each with its CSV", () => {
    const s = demoSnapshot();
    const pkg = build(s);
    expect(pkg.aircraft).toEqual({
      registration: "N206DF",
      makeModel: "Cessna 206 Stationair",
      serial: "DEMO-demo-206",
      program: "Demo Flight Operations",
    });
    expect(pkg.sections.map((x) => [x.id, x.file])).toEqual([
      ["status.overview", "status-overview.csv"],
      ["status.components", "status-components.csv"],
      ["status.limits", "status-component-limits.csv"],
      ["status.inspections", "status-inspections.csv"],
      ["status.airworthiness", "status-airworthiness.csv"],
      ["status.form337", "status-form-337.csv"],
      ["status.discrepancies", "status-discrepancies.csv"],
      ["flights", "flights.csv"],
      ["discrepancies", "discrepancies.csv"],
      ["workOrders", "work-orders.csv"],
      ["adCompliance", "ad-compliance.csv"],
      ["components", "components.csv"],
      ["componentRequirements", "component-requirements.csv"],
      ["form337Copies", "form-337.csv"],
      ["changeLog", "change-log.csv"],
      ["recordsTimeZone", "records-time-zone.csv"],
    ]);
    const status = statusSheet(s, s.aircraft[0].uuid, TODAY);
    const kept = (
      x: Pick<StatusSection, "rows" | "statusColumn" | "tones">,
    ) => [x.rows, x.statusColumn, x.tones];
    expect(pkg.sections.slice(0, 7).map(kept)).toEqual(
      status.sections.map(kept),
    );
    for (const x of pkg.sections) {
      expect(new Set(x.columns).size).toBe(x.columns.length);
      for (const row of x.rows) expect(row).toHaveLength(x.columns.length);
    }
    expect(pkg.files).toEqual([]);
  });

  it("refuses an unknown aircraft", () => {
    expect(() => build(demoSnapshot(), "nope")).toThrow(
      new Rejection("Aircraft not found."),
    );
  });

  it("holds a placeholder row in every empty table", () => {
    const s = demoSnapshot();
    const empties = build(s)
      .sections.slice(7)
      .map((x) => [x.id, x.rows[0][0]]);
    expect(empties).toEqual([
      ["flights", "No flights recorded"],
      ["discrepancies", "No discrepancies recorded"],
      ["workOrders", "No work orders recorded"],
      ["adCompliance", "No AD compliance recorded"],
      ["components", "No component records"],
      ["componentRequirements", "No component requirements recorded"],
      ["form337Copies", "No Form 337 copies on file"],
      ["changeLog", "No changes recorded"],
      ["recordsTimeZone", "No time zone changes known on this device"],
    ]);
  });

  it("packages an aircraft whose meter has no reading", () => {
    const s = demoSnapshot();
    withoutMeterReading(s, s.aircraft[0]);
    s.inspections = [];
    expect(section(s, "status.overview").rows[0][1]).toBe("Not recorded");
  });

  it("lists this aircraft's flights oldest first with names and readings", () => {
    const s = demoSnapshot();
    s.flights = [
      flight(s, {
        startTime: "2026-05-02T10:00:00-05:00",
        status: "review",
        reviewReason: "Aircraft changed",
        copilotId: "demo-pilot",
        oil: [{ engine: "single", unit: "US qt", added: 1 }],
        cyclicHobbsOff: 10 * HOUR,
        cyclicHobbsOn: 11 * HOUR,
      }),
      flight(s, { startTime: "2026-05-01T10:00:00-05:00" }),
      flight(s, { aircraftUuid: s.aircraft[1].uuid }),
    ];
    const { rows, columns } = section(s, "flights");
    expect(columns[0]).toBe("Start (UTC)");
    expect(rows.map((r) => r[0])).toEqual([
      "2026-05-01 15:00",
      "2026-05-02 15:00",
    ]);
    expect(rows[0]).toEqual([
      "2026-05-01 15:00",
      "Alex Morgan",
      "KMIA - MYNN",
      "2341.2 / 2342.7",
      "2261.2 / 2262.5",
      "-",
      "2",
      "1",
      "-",
      "accepted",
      "Smooth",
    ]);
    expect(rows[1].slice(1, 2)).toEqual([`Alex Morgan / ${s.members[1].name}`]);
    expect(rows[1][5]).toBe("Collective 10.0 / 11.0");
    expect(rows[1][8]).toBe("1 US qt");
    expect(rows[1][9]).toBe("Needs review: Aircraft changed");
  });

  it("lists open and resolved discrepancies with deferrals and resolutions", () => {
    const s = demoSnapshot();
    const a = s.aircraft[1];
    s.discrepancies.push({
      uuid: "fixed",
      aircraftUuid: a.uuid,
      description: "Tire worn",
      status: "resolved",
      authorId: "demo-pilot",
      createdAt: AT - 3 * DAY_MS,
      resolution: "Replaced tire",
      resolvedBy: s.user.id,
      resolvedAt: AT,
      deferral: {
        type: "mel",
        melItem: "32-1",
        category: "C",
        placard: "INOP",
        deferredOn: "2026-05-29",
        deferredAt: AT - 2 * DAY_MS,
        deferredBy: s.user.id,
        deferredByName: "Alex Morgan",
        expiresOn: "2026-06-08",
      },
    });
    const { rows } = section(s, "discrepancies", a.uuid);
    expect(rows).toHaveLength(2);
    expect(rows[0].slice(1, 5)).toEqual([
      s.members[1].name,
      "Tire worn",
      "No",
      "MEL item 32-1, category C; deferred 2026-05-29 by Alex Morgan\nexpires 2026-06-08\nplacard: INOP",
    ]);
    expect(rows[0].slice(5)).toEqual([
      "Resolved",
      "2026-06-01 12:00",
      "Alex Morgan",
      "Replaced tire",
    ]);
    expect(rows[1][2]).toMatch(/^Left landing light/);
    expect(rows[1].slice(4, 9)).toEqual(["-", "Open", "-", "-", "-"]);
  });

  it("writes work orders by date opened with the frozen entry of closed ones", () => {
    const s = demoSnapshot();
    const closed = completedOrder(s);
    const later = saveWorkOrder(
      s,
      {
        ...workOrderCommand(),
        fields: { ...workOrderCommand().fields, dateOpened: "2026-03-01" },
      },
      AT,
    );
    const { rows } = section(s, "workOrders");
    expect(rows.map((r) => r[0])).toEqual([closed.number, later.number]);
    expect(rows[0].slice(1, 8)).toEqual([
      "2026-01-01",
      "2026-06-02",
      "completed",
      "routine",
      "Annual maintenance",
      "Supervisor",
      "Approved for return to service.",
    ]);
    expect(rows[0][8]).toContain("Work performed:\nTask #1 Inspect cabin");
    expect(rows[0][8]).not.toContain("Signature");
    expect(rows[1].slice(2, 4)).toEqual(["-", "open"]);
    expect(rows[1][8]).toBe("-");
  });

  // Close-outs stored blank before closing required wording keep their text;
  // the package says none was recorded, never the work order form's prompt.
  it("writes a close-out stored without wording as having none recorded", () => {
    const s = demoSnapshot();
    const closed = completedOrder(s);
    closed.closeout!.workPerformed = "";
    const entry = section(s, "workOrders").rows[0][8];
    expect(entry).toContain(
      "Work performed:\nNo description of the work performed was recorded.\n",
    );
    expect(entry).not.toContain("Select Include in log book entry");
  });

  it("lists every AD compliance entry, naming corrections and the superseded", () => {
    const s = demoSnapshot();
    const a = s.aircraft[0];
    const task = { ...blankADTask(), description: "Inspect cable" };
    const entry = (over: Partial<ADCompliance>): ADCompliance => ({
      uuid: crypto.randomUUID(),
      taskUuid: task.uuid,
      date: "2026-01-10",
      hours: 2300,
      cycles: null,
      method: "Visual inspection",
      serviceBulletin: "",
      terminatedBy: "",
      workOrderUuid: "",
      mechanic: "Pat Doe",
      certificate: "A&P 123",
      evidence: "",
      recordedAt: AT,
      recordedBy: s.user.id,
      ...over,
    });
    const original = entry({});
    const ad = {
      ...blankAD(a.uuid),
      source: {
        ...blankAD(a.uuid).source,
        number: "2024-02-05",
        subject: "Cables",
      },
      tasks: [task],
      history: [
        original,
        entry({
          date: "2026-01-11",
          corrects: original.uuid,
          correctionReason: "Wrong date",
          serviceBulletin: "SB-1",
        }),
      ],
    };
    const other = { ...blankAD(s.aircraft[1].uuid), history: [entry({})] };
    s.airworthiness = [ad, other];
    const { rows } = section(s, "adCompliance");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual([
      "2024-02-05",
      "Cables",
      "Inspect cable",
      "2026-01-10",
      "2300.0",
      "-",
      "-",
      "Visual inspection",
      "-",
      "Pat Doe\nA&P 123",
      "-",
      "Original\nSuperseded by a correction",
    ]);
    expect(rows[1][3]).toBe("2026-01-11");
    expect(rows[1][8]).toBe("SB-1");
    expect(rows[1][11]).toBe("Corrects the entry of 2026-01-10: Wrong date");
  });

  it("lists installed components first and flags usage it cannot compute", () => {
    const s = demoSnapshot();
    const engine = workOrderComponent();
    const removed = {
      ...engine,
      uuid: "prop",
      componentType: "Propeller",
      serial: "P-1",
      installed: false,
      removedDate: "2026-02-01",
      trackCycles: false,
    };
    const broken = {
      ...engine,
      uuid: "bad",
      componentType: "Alternator",
      installedSeconds: engine.installedSeconds + 100 * HOUR,
    };
    s.management = [removed, broken, engine];
    const { rows } = section(s, "components");
    expect(rows.map((r) => r[0])).toEqual([
      "Alternator",
      "Engine",
      "Propeller",
    ]);
    expect(rows[1].slice(3, 10)).toEqual([
      engine.installedDate,
      "-",
      "110.0",
      "30.0",
      "-",
      "40",
      "time, cycles, calendar",
    ]);
    expect(rows[0].slice(5, 9)).toEqual([
      "Review",
      "Review",
      "Review",
      "Review",
    ]);
    expect(rows[2].slice(4, 9)).toEqual([
      "2026-02-01",
      "100.0",
      "20.0",
      "-",
      "Not tracked",
    ]);
  });

  it("lists component requirements with their limits and status", () => {
    const s = demoSnapshot();
    const engine = workOrderComponent();
    const requirement = requirementSchema.parse({
      uuid: "req",
      version: 0,
      kind: "componentRequirement",
      componentUuid: engine.uuid,
      aircraftUuid: engine.aircraftUuid,
      requirementType: "Overhaul Requirement",
      description: "Overhaul",
      notes: "",
      calendarIntervalUnit: "YEARS",
      calendarIntervalValue: 12,
      lastDate: "2020-01-01",
      intervalSeconds: 2000 * HOUR,
      dueSeconds: 2000 * HOUR,
      timeBasis: "TSN",
      timeLimitMode: "ABSOLUTE",
      cycleLimitMode: "ABSOLUTE",
      warningCalendarMonths: 1,
      warningSeconds: 0,
      warningCycles: 0,
    });
    s.management = [engine, requirement];
    const { rows } = section(s, "componentRequirements");
    expect(rows).toEqual([
      [
        "Engine S/N SN",
        "Overhaul Requirement",
        "Overhaul",
        "TSN",
        "2000.0 h\n12 years",
        "2020-01-01",
        "2032-01-31\n2000.0 h",
        "Tracked",
      ],
    ]);
  });

  it("lists every Form 337 copy, archived ones too, and plans their files", () => {
    const s = demoSnapshot();
    s.aircraftFiles = [
      form337(s, "new", "Repair.pdf", AT + DAY_MS),
      {
        ...form337(s, "old", "Repair.pdf", AT),
        archivedAt: AT + 2 * DAY_MS,
        archivedBy: { userId: s.user.id, name: "Alex Morgan" },
        archiveReason: "Superseded",
      },
      form337(s, "same", "Repair.pdf", AT + DAY_MS + 1),
      { ...form337(s, "other", "x.pdf", AT), aircraftUuid: s.aircraft[1].uuid },
    ];
    const pkg = build(s);
    const copies = pkg.sections.find((x) => x.id === "form337Copies")!;
    expect(copies.rows.map((r) => [r[0], r[3], r[4]])).toEqual([
      [
        "Repair.pdf",
        "Archived 2026-06-03 12:00 UTC by Alex Morgan: Superseded",
        "form-337/archived/2026-06-01-Repair.pdf",
      ],
      ["Repair.pdf", "Current", "form-337/2026-06-02-Repair.pdf"],
      ["Repair.pdf", "Current", "form-337/2026-06-02-Repair (2).pdf"],
    ]);
    expect(copies.rows[1].slice(1, 3)).toEqual(["2026-06-02 12:00", "2 KB"]);
    expect(pkg.files.map((f) => [f.path, f.description])).toEqual([
      ["form-337/archived/2026-06-01-Repair.pdf", "Form 337 copy (archived)"],
      ["form-337/2026-06-02-Repair.pdf", "Form 337 copy"],
      ["form-337/2026-06-02-Repair (2).pdf", "Form 337 copy"],
    ]);
    expect(pkg.files[0].file).toEqual({ kind: "aircraftFile", id: "old" });
  });

  it("states every time in UTC under a labelled heading, file names too", () => {
    const zone = process.env.TZ;
    // West of Greenwich, where 02:00 UTC is still the evening before.
    process.env.TZ = "America/Chicago";
    try {
      const s = demoSnapshot();
      const evening = Date.parse("2026-11-01T02:00:00Z");
      s.aircraftFiles = [form337(s, "copy", "337.pdf", evening)];
      s.flights = [flight(s, { startTime: "2026-11-01T04:30:00.000Z" })];
      const pkg = build(s);
      const copies = pkg.sections.find((x) => x.id === "form337Copies")!;
      expect(copies.columns[1]).toBe("Uploaded (UTC)");
      expect(copies.rows[0].slice(1, 2)).toEqual(["2026-11-01 02:00"]);
      expect(pkg.files[0].path).toBe("form-337/2026-11-01-337.pdf");
      const flights = pkg.sections.find((x) => x.id === "flights")!;
      expect(flights.rows[0][0]).toBe("2026-11-01 04:30");
      const reports = pkg.sections.find((x) => x.id === "discrepancies")!;
      expect([reports.columns[0], reports.columns[6]]).toEqual([
        "Reported (UTC)",
        "Resolved (UTC)",
      ]);
    } finally {
      process.env.TZ = zone;
    }
  });

  it("prints times to the minute in UTC, dropping seconds, and an unreadable start as stored", () => {
    const s = demoSnapshot();
    const late = Date.parse("2026-06-01T23:59:59.999Z");
    s.aircraftFiles = [form337(s, "copy", "337.pdf", late)];
    s.flights = [
      flight(s, { uuid: "late", startTime: "2026-05-01T23:59:59.999Z" }),
      flight(s, { uuid: "odd", startTime: "not a time" }),
    ];
    const pkg = build(s);
    const copies = pkg.sections.find((x) => x.id === "form337Copies")!;
    expect(copies.rows[0][1]).toBe("2026-06-01 23:59");
    expect(pkg.files[0].path).toBe("form-337/2026-06-01-337.pdf");
    const flights = pkg.sections.find((x) => x.id === "flights")!;
    expect(flights.rows.map((r) => r[0]).sort()).toEqual([
      "2026-05-01 23:59",
      "not a time",
    ]);
  });

  it("copies the current logbook page photos under logbook-photos/ and lists what each shows", () => {
    const s = demoSnapshot();
    const order = completedOrder(s);
    s.flights = [flight(s, { uuid: "f1", startTime: "2026-05-01T15:00:00Z" })];
    const photo = (uuid: string, link: object, uploadedAt: number) => ({
      ...form337(s, uuid, "image.jpg", uploadedAt),
      category: "logbook-page" as const,
      type: "image/jpeg",
      ...link,
    });
    const onFlight = { linkedKind: "flight", linkedUuid: "f1" } as const;
    s.aircraftFiles = [
      photo("w", { linkedKind: "work-order", linkedUuid: order.uuid }, AT + 1),
      photo("f", onFlight, AT),
      { ...photo("gone", onFlight, AT), archivedAt: AT + 2 },
      { ...photo("other", onFlight, AT), aircraftUuid: s.aircraft[1].uuid },
    ];
    const pkg = build(s);
    expect(pkg.files.map((f) => [f.path, f.description])).toEqual([
      [
        "logbook-photos/2026-06-01-image.jpg",
        "Logbook page photo of the flight starting 2026-05-01 15:00 UTC",
      ],
      [
        "logbook-photos/2026-06-01-image (2).jpg",
        `Logbook page photo of work order ${order.number}`,
      ],
    ]);
    const text = readmeOf(pkg);
    expect(text).toContain(
      `\nlogbook-photos/ - The current photos of signed logbook pages (a flight's line or a work order's signed page), named <upload date (UTC)>-<file name>:\n  logbook-photos/2026-06-01-image.jpg - Logbook page photo of the flight starting 2026-05-01 15:00 UTC.\n  logbook-photos/2026-06-01-image (2).jpg - Logbook page photo of work order ${order.number}.\n`,
    );
    // Photos share the size guard: one past the limit is skipped.
    const plan = planPackageFiles(pkg.files, 2048);
    expect(plan.skipped.map((x) => x.file.path)).toEqual([
      "logbook-photos/2026-06-01-image (2).jpg",
    ]);
  });

  it("copies this aircraft's work-order attachments under files/", () => {
    const s = demoSnapshot();
    const order = completedOrder(s);
    const otherOrder = saveWorkOrder(
      s,
      {
        ...workOrderCommand(),
        fields: {
          ...workOrderCommand().fields,
          aircraftUuid: s.aircraft[1].uuid,
        },
      },
      AT,
    );
    s.workOrderAttachments = [
      {
        uuid: "b",
        workOrderUuid: order.uuid,
        name: "invoice:2.pdf",
        size: 10,
        uploadedAt: AT + DAY_MS,
        url: "https://files.test/b",
      },
      {
        uuid: "a",
        workOrderUuid: order.uuid,
        name: "photo.jpg",
        size: 20,
        uploadedAt: AT,
        url: "https://files.test/a",
      },
      {
        uuid: "c",
        workOrderUuid: otherOrder.uuid,
        name: "other.pdf",
        size: 30,
        uploadedAt: AT,
        url: "https://files.test/c",
      },
    ];
    expect(build(s).files).toEqual([
      {
        path: "files/2026-06-01-photo.jpg",
        file: { kind: "workOrderFile", id: "a" },
        size: 20,
        description: `Work order ${order.number} attachment`,
      },
      {
        path: "files/2026-06-02-invoice_2.pdf",
        file: { kind: "workOrderFile", id: "b" },
        size: 10,
        description: `Work order ${order.number} attachment`,
      },
    ]);
  });

  it("writes the change log oldest first with labels, names and notes", () => {
    const s = demoSnapshot();
    const entries: AuditEntry[] = [
      {
        uuid: "2",
        actorId: s.user.id,
        at: AT + 1000,
        action: "flight.reviewed",
        entityUuid: "f1",
        reason: "Looks right",
        before: '{"status":"review"}',
        after: '{"status":"accepted"}',
      },
      {
        uuid: "1",
        actorId: "ghost",
        at: AT,
        action: "flight.logged",
        entityUuid: "f1",
      },
    ];
    const complete = section(s, "changeLog", undefined);
    expect(complete.notes).toEqual([
      "0 entries; the change log is append-only.",
    ]);
    const full = changeLogOf(build(s, undefined, { entries, complete: true }));
    expect(full.rows).toEqual([
      ["2026-06-01 12:00", "Flight · logged", "ghost", "f1", "-", "-", "-"],
      [
        "2026-06-01 12:00",
        "Flight · reviewed",
        "Alex Morgan",
        "f1",
        "Looks right",
        '{"status":"review"}',
        '{"status":"accepted"}',
      ],
    ]);
    expect(full.warning).toBeUndefined();
    const offline = changeLogOf(
      build(s, undefined, { entries, complete: false, fromDevice: true }),
    );
    expect(offline.warning).toBe(
      `Partial change log: 2 entries, only the recent changes kept on the exporting device, which was offline. This records system holds the complete change log; export again while connected to include it.`,
    );
    expect(offline.notes).toEqual([offline.warning]);
    const capped = changeLogOf(
      build(s, undefined, { entries, complete: false }),
    );
    expect(capped.warning).toBe(
      "Partial change log: the newest 2 entries. The change log is longer than one package reads, so older entries are not included.",
    );
  });

  it("marks flights, discrepancies and work orders partial when made offline (H4)", () => {
    const s = demoSnapshot();
    const sections = (history: HistoryCoverage = FULL) =>
      buildRecordsPackage(
        s,
        s.aircraft[0].uuid,
        TODAY,
        EMPTY_LOG,
        history,
        undefined,
      ).sections;
    const history = (pkg: ReturnType<typeof sections>) =>
      pkg.filter((x) =>
        ["flights", "discrepancies", "workOrders"].includes(x.id),
      );
    for (const x of history(sections())) expect(x.warning).toBeUndefined();
    const offline = history(sections({ complete: false, fromDevice: true }));
    expect(offline.map((x) => x.warning)).toEqual([
      `Partial flights: only the last 6 months kept on the exporting device, which was offline. This records system holds the complete history; export again while connected to include it.`,
      `Partial discrepancies: only the open ones and the last 3 months kept on the exporting device, which was offline. This records system holds the complete history; export again while connected to include it.`,
      `Partial work orders: only the open ones, the latest five completed and the last 3 months kept on the exporting device, which was offline. This records system holds the complete history; export again while connected to include it.`,
    ]);
    expect(offline[0].notes[0]).toBe(offline[0].warning);
    const readme = recordsReadme(
      buildRecordsPackage(
        s,
        s.aircraft[0].uuid,
        TODAY,
        EMPTY_LOG,
        { complete: false, fromDevice: true },
        undefined,
      ),
      { at: "x", by: "y" },
      [],
      SKYLINE,
    );
    expect(readme).toContain(
      "the change log lists every change; this package's copy of the records is partial (see WARNINGS).",
    );
    const capped = history(sections({ complete: false }));
    expect(capped[0].warning).toBe(
      "Partial flights: the history is longer than one package reads, so the oldest records may be missing.",
    );
  });

  it("opens with SKYLINE: RECORDS PACKAGE and 'Organization: Skyline, certificate number SKY123', before Aircraft", () => {
    const pkg = build(demoSnapshot());
    const head = (identity: ExportIdentity) =>
      recordsReadme(pkg, { at: "x", by: "y" }, [], identity)
        .split("\n")
        .slice(0, 3);
    expect(head(SKYLINE)).toEqual([
      "SKYLINE: RECORDS PACKAGE",
      "Organization: Skyline, certificate number SKY123",
      "Aircraft: N206DF - Cessna 206 Stationair, S/N DEMO-demo-206",
    ]);
    expect(head({ name: "Société Aéro" }).slice(0, 2)).toEqual([
      "SOCIÉTÉ AÉRO: RECORDS PACKAGE",
      "Organization: Société Aéro",
    ]);
  });

  it("names no product outside RECORDS_COPY_LINE, which follows the legal paragraph", () => {
    expect(RECORDS_COPY_LINE).toBe(
      `Records copy from ${PRODUCT_NAME}. The signed entries in the aircraft logbooks are the maintenance record (14 CFR 43.9, 43.11).`,
    );
    const s = demoSnapshot();
    const uuid = s.aircraft[0].uuid;
    const offline = { complete: false, fromDevice: true } as const;
    const readmes = [
      build(s, uuid),
      build(s, uuid, { entries: [], ...offline }),
      buildRecordsPackage(s, uuid, TODAY, EMPTY_LOG, offline, undefined),
    ].map((pkg) => readmeOf(pkg));
    for (const readme of readmes) {
      const paragraphs = readme.split("\n\n");
      const legal = paragraphs.findIndex((x) => x.includes("91.417(c)"));
      expect(paragraphs[legal + 1]).toBe(RECORDS_COPY_LINE);
      expect(readme.replace(RECORDS_COPY_LINE, "")).not.toContain(PRODUCT_NAME);
    }
  });

  it("says 'this records system' where the prose names the system", () => {
    const s = demoSnapshot();
    const readme = (log: ChangeLogRows) =>
      readmeOf(build(s, s.aircraft[0].uuid, log));
    const complete = readme(EMPTY_LOG);
    expect(complete).toContain(
      "The records held in this records system for this aircraft, for inspection under 14 CFR 91.417(c)",
    );
    expect(complete).toContain(
      "This records system is the system of record for the six status records of 91.417(a)(2)",
    );
    expect(complete).toContain(
      "Corrections are appended in this records system with a reason",
    );
    expect(
      readme({ entries: [], complete: false, fromDevice: true }),
    ).toContain(
      "this records system's change log lists every change; this package's copy of it is partial (see WARNINGS).",
    );
  });

  it("refuses a user without maintenance permission on the aircraft", () => {
    const s = demoSnapshot();
    s.user = s.members.find((m) => m.id === "demo-pilot")!;
    expect(() => build(s)).toThrow(
      new Rejection(
        "Records packages are for users with maintenance permission on the aircraft.",
      ),
    );
  });
});

describe("planPackageFiles", () => {
  const file = (path: string, size: number): PackageFile => ({
    path,
    file: { kind: "aircraftFile", id: path },
    size,
    description: "Form 337 copy",
  });

  it("takes files in order within the limit and skips those that would exceed it", () => {
    const plan = planPackageFiles(
      [
        file("a", 60 * MB),
        file("b", 60 * MB),
        file("c", 50 * MB),
        file("d", 30 * MB),
      ],
      150 * MB,
    );
    expect(plan.included.map((f) => f.path)).toEqual(["a", "b", "d"]);
    expect(plan.skipped).toEqual([
      { file: file("c", 50 * MB), reason: "Over the 150 MiB package limit" },
    ]);
  });

  it("defaults to 150 MiB", () => {
    expect(MAX_PACKAGE_FILE_BYTES).toBe(157_286_400);
    const plan = planPackageFiles([file("big", MAX_PACKAGE_FILE_BYTES + 1)]);
    expect(plan.skipped[0].reason).toBe("Over the 150 MiB package limit");
  });
});

describe("recordsReadme and recordsPackageName", () => {
  it("names the package after the registration and the day", () => {
    expect(recordsPackageName("N206DF", "2026-06-15")).toBe(
      "N206DF-records-2026-06-15.zip",
    );
    expect(recordsPackageName("C-GABC/2", "2026-06-15")).toBe(
      "C-GABC_2-records-2026-06-15.zip",
    );
  });

  it("explains the package, counts rows and lists skipped files", () => {
    const s = demoSnapshot();
    s.flights = [flight(s, {})];
    const pkg = build(s);
    const text = recordsReadme(
      pkg,
      { at: "2026-06-15 09:30 UTC", by: "Alex Morgan" },
      [],
      SKYLINE,
    );
    expect(text).toContain(
      "Aircraft: N206DF - Cessna 206 Stationair, S/N DEMO-demo-206\nFlight Program: Demo Flight Operations\nGenerated: 2026-06-15 09:30 UTC by Alex Morgan. Due dates and statuses were counted from 2026-06-15 on this device's calendar.\n",
    );
    expect(text).toContain("14 CFR 91.417(c)");
    expect(text).toContain("signed entries in the aircraft's logbooks remain");
    expect(text).toContain("\nrecords.pdf - Every table below");
    expect(text).toContain("\nflights.csv - Flights (1 row).\n");
    expect(text).toContain("\nwork-orders.csv - Work orders (0 rows).\n");
    expect(text).toContain("\nform-337/ - Copies of FAA Form 337");
    expect(text).toContain("\nfiles/ - Attachments");
    expect(text).toMatch(/SKIPPED FILES\nNone\.\n$/);
    const skipped = recordsReadme(
      pkg,
      { at: "x", by: "y" },
      [
        {
          file: {
            path: "files/a.pdf",
            file: { kind: "workOrderFile", id: "a" },
            size: 1,
            description: "Work order WO-1 attachment",
          },
          reason: "Could not be downloaded",
        },
      ],
      SKYLINE,
    );
    expect(skipped).toMatch(
      /SKIPPED FILES\nfiles\/a\.pdf - Work order WO-1 attachment: Could not be downloaded\.\n$/,
    );
    expect(text).toContain("so the change log lists every change.\n");
    expect(text).not.toContain("WARNINGS");
  });

  it("warns first, and beside the CSV, when the change log is partial", () => {
    const s = demoSnapshot();
    const pkg = build(s, s.aircraft[0].uuid, {
      entries: [],
      complete: false,
      fromDevice: true,
    });
    const text = readmeOf(pkg);
    expect(text).toContain(
      `this package's copy of it is partial (see WARNINGS).\n\n${RECORDS_COPY_LINE}\n\nRECORDS TIME ZONE\nRecords time zone: not yet known on this device\n${ZONE_RULE}\n\nWARNINGS\nPartial change log: 0 entries, only the recent changes kept on the exporting device`,
    );
    expect(text).toContain(
      "\nchange-log.csv - Change log (0 rows), partial: see WARNINGS.\n",
    );
    expect(text).not.toContain("so the change log lists every change");
  });
});

describe("the records time zone in the package", () => {
  const withZone = (records: RecordsSettings | undefined) => {
    const s = demoSnapshot();
    const uuid = s.aircraft[0].uuid;
    return buildRecordsPackage(s, uuid, TODAY, EMPTY_LOG, FULL, records);
  };
  const zoneSection = (records: RecordsSettings | undefined) =>
    withZone(records).sections.find((x) => x.id === "recordsTimeZone")!;

  it("lists every change oldest first in records-time-zone.csv", () => {
    const confirmed = {
      kind: "confirmed",
      to: "America/Chicago",
      at: MOVED_AT + DAY_MS,
      by: "Jordan Lee",
      reason: "",
    } as const;
    const records: RecordsSettings = {
      timeZone: {
        ...CHICAGO.timeZone,
        changes: [confirmed, ...CHICAGO.timeZone.changes],
      },
    };
    const x = zoneSection(records);
    expect(x.title).toBe("Records time zone changes");
    expect(x.file).toBe("records-time-zone.csv");
    expect(x.columns).toEqual([
      "When (UTC)",
      "Change",
      "From",
      "To",
      "By",
      "Reason",
    ]);
    expect(x.rows).toEqual([
      [
        "2026-11-20 09:02",
        "Adopted",
        "-",
        "America/New_York",
        "the system",
        "Adopted from the deployment's RECORDS_TIME_ZONE setting.",
      ],
      [
        "2026-12-01 14:05",
        "Changed",
        "America/New_York",
        "America/Chicago",
        "Jordan Lee",
        "Base moved to Texas",
      ],
      [
        "2026-12-02 14:05",
        "Confirmed",
        "-",
        "America/Chicago",
        "Jordan Lee",
        "-",
      ],
    ]);
    expect(x.notes).toEqual([
      "Records time zone: Central Time (America/Chicago)",
      ZONE_RULE,
    ]);
    expect(x.warning).toBeUndefined();
  });

  it("holds no change without a profile, and says why", () => {
    const x = zoneSection(undefined);
    expect(x.rows).toEqual([
      ["No time zone changes known on this device", "-", "-", "-", "-", "-"],
    ]);
    expect(x.notes[0]).toBe("Records time zone: not yet known on this device");
    const none = zoneSection({
      timeZone: { ...CHICAGO.timeZone, confirmed: false, changes: [] },
    });
    expect(none.rows[0][0]).toBe("No time zone changes saved");
    expect(none.notes[0]).toBe(
      "Records time zone: Central Time (America/Chicago) (unconfirmed)",
    );
  });

  it("says in its notes, not as a warning, when only the newest changes are listed", () => {
    const x = zoneSection({
      timeZone: { ...CHICAGO.timeZone, moreChanges: true },
    });
    expect(x.warning).toBeUndefined();
    expect(x.notes).toEqual([
      "Records time zone: Central Time (America/Chicago)",
      partialLine(2),
      ZONE_RULE,
    ]);
  });

  it("writes its notes as rows after the data and a blank row, under the same header", () => {
    const x = zoneSection(CHICAGO);
    const lines = recordsSectionCsv(x).split("\r\n");
    expect(lines[0]).toBe(
      '\uFEFF"When (UTC)","Change","From","To","By","Reason"',
    );
    expect(lines.slice(1, 3).map((line) => line.split(",")[1])).toEqual([
      '"Adopted"',
      '"Changed"',
    ]);
    expect(lines[3]).toBe('"","","","","",""');
    expect(lines.slice(4)).toEqual(
      x.notes.map((note) => `"${note.replaceAll('"', '""')}","","","","",""`),
    );
    // Other tables keep their CSVs as they were: data rows only.
    const flights = section(demoSnapshot(), "flights");
    expect(recordsSectionCsv(flights).split("\r\n")).toHaveLength(2);
  });

  it("states a damaged newest zone row instead of dropping it silently", () => {
    const row = (version: number, payload: string, savedBy = "admin") => ({
      version,
      savedAt: MOVED_AT + version,
      savedBy,
      reason: "Base moved",
      payload,
    });
    const chicago = JSON.stringify({
      timeZone: "America/Chicago",
      confirmed: true,
      previousTimeZone: "America/New_York",
    });
    const records = recordsSettingsOf(
      { recordsTimeZone: [row(2, "{not json"), row(1, chicago)] },
      { admin: "Jordan Lee" },
    );
    const damaged =
      "The saved records time zone cannot be read; using Eastern Time (America/New_York). The change that saved it is not listed.";
    const pkg = withZone(records);
    const block = readmeOf(pkg)
      .split("\n\n")
      .find((x) => x.startsWith("RECORDS TIME ZONE\n"));
    expect(block?.split("\n").slice(1, 4)).toEqual([
      "Records time zone: Eastern Time (America/New_York) (unconfirmed)",
      damaged,
      `${new Date(MOVED_AT + 1).toISOString().slice(0, 16).replace("T", " ")} UTC from America/New_York to America/Chicago by Jordan Lee; reason: Base moved`,
    ]);
    expect(block).not.toContain("{not json");
    expect(zoneSection(records).notes).toContain(damaged);
    const unreadable = recordsSettingsOf(
      { recordsTimeZone: [row(1, "{not json")] },
      {},
    );
    expect(zoneSection(unreadable).rows[0][0]).toBe(
      "No readable time zone changes saved",
    );
  });

  it("says in the Generated line which calendar due dates were counted on", () => {
    const s = demoSnapshot();
    const uuid = s.aircraft[0].uuid;
    const generated = (records?: RecordsSettings) =>
      readmeOf(
        buildRecordsPackage(s, uuid, "2026-12-01", EMPTY_LOG, FULL, records),
      )
        .split("\n")
        .find((line) => line.startsWith("Generated: "));
    expect(generated(CHICAGO)).toBe(
      "Generated: x by y. Due dates and statuses were counted from 2026-12-01 in Central Time (America/Chicago).",
    );
    expect(generated()).toBe(
      "Generated: x by y. Due dates and statuses were counted from 2026-12-01 on this device's calendar.",
    );
  });

  it("puts RECORDS TIME ZONE after the records-copy line, newest change first", () => {
    const pkg = withZone(CHICAGO);
    const paragraphs = readmeOf(pkg).split("\n\n");
    const copy = paragraphs.indexOf(RECORDS_COPY_LINE);
    expect(paragraphs[copy + 1]).toBe(
      [
        "RECORDS TIME ZONE",
        "Records time zone: Central Time (America/Chicago)",
        "2026-12-01 14:05 UTC from America/New_York to America/Chicago by Jordan Lee; reason: Base moved to Texas",
        "2026-11-20 09:02 UTC adopted America/New_York by the system; reason: Adopted from the deployment's RECORDS_TIME_ZONE setting.",
        ZONE_RULE,
      ].join("\n"),
    );
    expect(paragraphs[copy + 2].startsWith("FILES\n")).toBe(true);
    expect(readmeOf(pkg)).toContain(
      "\nrecords-time-zone.csv - Records time zone changes (2 rows).\n",
    );
  });

  it("names only the zone change list as partial, never the legal paragraph", () => {
    const records: RecordsSettings = {
      timeZone: { ...CHICAGO.timeZone, moreChanges: true },
    };
    const text = readmeOf(withZone(records));
    expect(text).toContain(
      `by the system; reason: Adopted from the deployment's RECORDS_TIME_ZONE setting.\n${partialLine(2)}\n${ZONE_RULE}\n`,
    );
    expect(text).toContain("so the change log lists every change.\n");
    expect(text).not.toContain("WARNINGS");
    expect(text).not.toContain("Earlier changes are in the change log.");
    expect(text).toContain(
      "\nrecords-time-zone.csv - Records time zone changes (2 rows).\n",
    );
  });
});
