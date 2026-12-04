/**
 * Responsibility: Pins the assembled records package: its name, the files in
 *   the ZIP, the README's skipped list, change-log paging, data: URL files,
 *   a download that fails, the progress messages, the organization in the
 *   README and on records.pdf, records.pdf's page labels, and the records
 *   date and zone they count in.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, fflate, node:fs, src/data/recordsPackage.ts,
 *   src/data/backend.ts (types), src/data/demo.ts, src/domain/model.ts,
 *   src/domain/recordsPackage.ts, src/domain/organization.ts and
 *   recordsSettings.ts (types), tests/fixtures/recordsSettings.ts,
 *   pdfjs-dist.
 */
// @vitest-environment node
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "./backend";
import { demoSnapshot } from "./demo";
import { exportRecordsPackage } from "./recordsPackage";
import type { AuditPageRequest } from "../domain/auditHistory";
import {
  emptyHistoryRecords,
  type HistoryPageRequest,
  type HistoryRecords,
} from "../domain/retention";
import type { FileRef } from "../domain/fileLinks";
import type { AuditEntry } from "../domain/model";
import type { ExportIdentity } from "../domain/organization";
import { RECORDS_COPY_LINE } from "../domain/recordsPackage";
import type { RecordsSettings } from "../domain/recordsSettings";
import { withRecords } from "../../tests/fixtures/recordsSettings";

const NOW = new Date("2026-06-15T09:30:00Z");
const PAGE = 100;
const SKYLINE: ExportIdentity = {
  name: "Skyline",
  certificateNumber: "SKY123",
};

// The font comes from the site in the browser; here from the repository.
function stubFetch(files: Record<string, Uint8Array | number>) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/fonts/DejaVuSans.ttf"))
      return new Response(await readFile("public/fonts/DejaVuSans.ttf"));
    const file = files[url];
    if (file === undefined) throw new TypeError("Failed to fetch");
    return typeof file === "number"
      ? new Response(null, { status: file })
      : new Response(file as BodyInit);
  });
}

function fakeBackend(
  entries: AuditEntry[],
  calls: number[] = [],
  older: HistoryRecords = emptyHistoryRecords(),
): Backend {
  return {
    historyPage: async ({ kind }: HistoryPageRequest) => ({
      records: { ...emptyHistoryRecords(), [kind]: older[kind] },
      members: [],
      isDone: true,
      continueCursor: null,
    }),
    workOrderHistory: async () => {
      throw new Error("History not found.");
    },
    auditPage: async ({ cursor, numItems }: AuditPageRequest) => {
      calls.push(numItems);
      const start = Number(cursor ?? 0);
      const end = start + numItems;
      return {
        page: entries.slice(start, end),
        isDone: end >= entries.length,
        continueCursor: String(end),
      };
    },
  } as unknown as Backend;
}

// Links as the server issues them, one entry per file asked for: the URL
// in `urls`, or null for a file not listed there.
function linksTo(urls: Record<string, string>, asked: string[][] = []) {
  return async (refs: FileRef[]) => {
    asked.push(refs.map((r) => r.id));
    return refs.map((r) =>
      urls[r.id] ? { url: urls[r.id], expiresAt: NOW.getTime() } : null,
    );
  };
}

function entry(i: number, aircraftUuid: string): AuditEntry {
  return {
    uuid: `e${i}`,
    actorId: "demo-admin",
    at: NOW.getTime() - i,
    action: "flight.logged",
    entityUuid: `f${i}`,
    aircraftUuid,
  };
}

afterEach(() => vi.unstubAllGlobals());

const ZONE_RULE =
  "A change of the records time zone applies from when it was saved; nothing recorded is re-dated or renumbered.";
// Late evening in Chicago, already the next day in UTC.
const CHICAGO_EVENING = new Date("2026-12-02T04:00:00Z");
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
        at: Date.parse("2026-12-01T14:05:00Z"),
        by: "Jordan Lee",
        reason: "Base moved to Texas",
      },
      {
        kind: "adopted",
        to: "America/New_York",
        at: Date.parse("2026-11-20T09:02:00Z"),
        by: "the system",
        reason: "Adopted from the deployment's RECORDS_TIME_ZONE setting.",
      },
    ],
    moreChanges: false,
  },
};

async function packageFiles(
  snapshot: ReturnType<typeof demoSnapshot>,
  now: Date,
) {
  stubFetch({});
  const result = await exportRecordsPackage({
    snapshot,
    identity: SKYLINE,
    aircraftUuid: snapshot.aircraft[0].uuid,
    backend: fakeBackend([]),
    fileLinks: null,
    now,
  });
  const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
  return { name: result.name, files, readme: strFromU8(files["README.txt"]) };
}

// One page's text runs, joined by newlines, as a viewer extracts them.
async function pdfPageText(bytes: Uint8Array, n: number): Promise<string> {
  const task = getDocument({ data: bytes.slice() });
  const page = await (await task.promise).getPage(n);
  const { items } = await page.getTextContent();
  await task.destroy();
  return items.map((item) => ("str" in item ? item.str : "")).join("\n");
}

// Every page's text runs, page 1 first.
async function pdfPagesRuns(bytes: Uint8Array): Promise<string[][]> {
  const task = getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const pages: string[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    pages.push(items.map((item) => ("str" in item ? item.str : "")));
  }
  await task.destroy();
  return pages;
}

describe("exportRecordsPackage", () => {
  it("names the organization in the README and on records.pdf", async () => {
    stubFetch({});
    const s = demoSnapshot();
    const result = await exportRecordsPackage({
      snapshot: s,
      identity: SKYLINE,
      aircraftUuid: s.aircraft[0].uuid,
      backend: fakeBackend([]),
      fileLinks: null,
      now: NOW,
    });
    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    const readme = strFromU8(files["README.txt"]);
    expect(readme.split("\n").slice(0, 2)).toEqual([
      "SKYLINE: RECORDS PACKAGE",
      "Organization: Skyline, certificate number SKY123",
    ]);
    expect(readme).toContain(`\n${RECORDS_COPY_LINE}\n`);
    const firstPage = await pdfPageText(files["records.pdf"], 1);
    expect(firstPage).toContain("Skyline, certificate number SKY123");
    expect(firstPage).toContain(RECORDS_COPY_LINE);
  });

  it("prints the registration and page number whole on every page, portrait ones included", async () => {
    const { files } = await packageFiles(demoSnapshot(), NOW);
    const pages = await pdfPagesRuns(files["records.pdf"]);
    for (const [i, runs] of pages.entries())
      expect(runs).toContain(`N206DF | Page ${i + 1} of ${pages.length}`);
  });

  it("zips the README, PDF, one CSV per table and the aircraft's files", async () => {
    stubFetch({});
    const s = demoSnapshot();
    const a = s.aircraft[0];
    s.aircraftFiles = [
      {
        uuid: "f1",
        aircraftUuid: a.uuid,
        category: "form-337",
        name: "Repair.pdf",
        type: "application/pdf",
        size: 5,
        uploadedAt: Date.parse("2026-03-01T12:00:00Z"),
        url: "data:application/pdf;base64,aGVsbG8=",
      },
    ];
    const messages: string[] = [];
    const result = await exportRecordsPackage({
      identity: SKYLINE,
      snapshot: s,
      aircraftUuid: a.uuid,
      backend: fakeBackend([entry(1, a.uuid)]),
      fileLinks: linksTo({ f1: "data:application/pdf;base64,aGVsbG8=" }),
      now: NOW,
      onProgress: (m) => messages.push(m),
    });
    expect(result.name).toBe("N206DF-records-2026-06-15.zip");
    expect(result.blob.type).toBe("application/zip");
    expect(result.skipped).toEqual([]);
    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([
      "README.txt",
      "ad-compliance.csv",
      "change-log.csv",
      "component-requirements.csv",
      "components.csv",
      "discrepancies.csv",
      "flights.csv",
      "form-337.csv",
      "form-337/2026-03-01-Repair.pdf",
      "records-time-zone.csv",
      "records.pdf",
      "status-airworthiness.csv",
      "status-component-limits.csv",
      "status-components.csv",
      "status-discrepancies.csv",
      "status-form-337.csv",
      "status-inspections.csv",
      "status-overview.csv",
      "work-orders.csv",
    ]);
    expect(strFromU8(files["form-337/2026-03-01-Repair.pdf"])).toBe("hello");
    const readme = strFromU8(files["README.txt"]);
    expect(readme).toContain("Generated: 2026-06-15 09:30 UTC by Alex Morgan");
    expect(readme).toContain("change-log.csv - Change log (1 row).");
    expect(readme).toMatch(/SKIPPED FILES\nNone\.\n$/);
    expect(strFromU8(files["records.pdf"]).startsWith("%PDF-")).toBe(true);
    // UTF-8 byte-order mark, so Excel opens the CSV as UTF-8.
    expect([...files["status-inspections.csv"].slice(0, 3)]).toEqual([
      0xef, 0xbb, 0xbf,
    ]);
    const inspections = strFromU8(files["status-inspections.csv"]);
    expect(inspections.split("\r\n")).toHaveLength(3);
    expect(strFromU8(files["change-log.csv"])).toContain(
      '"2026-06-15 09:29","Flight · logged","Alex Morgan","f1","","",""',
    );
    expect(messages[0]).toBe("Loading the change log…");
    expect(messages).toContain("Printing records.pdf…");
    expect(messages).toContain("Copying files 1 of 1…");
    expect(messages.at(-1)).toBe("Compressing the package…");
  });

  it("pages the change log until the backend is done", async () => {
    stubFetch({});
    const s = demoSnapshot();
    const a = s.aircraft[0];
    const entries = Array.from({ length: PAGE * 2 + 1 }, (_, i) =>
      entry(i, a.uuid),
    );
    const calls: number[] = [];
    const result = await exportRecordsPackage({
      identity: SKYLINE,
      snapshot: s,
      aircraftUuid: a.uuid,
      backend: fakeBackend(entries, calls),
      fileLinks: null,
      now: NOW,
    });
    expect(calls).toEqual([PAGE, PAGE, PAGE]);
    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    expect(strFromU8(files["change-log.csv"]).split("\r\n")).toHaveLength(
      PAGE * 2 + 2,
    );
    expect(strFromU8(files["README.txt"])).toContain(
      "change-log.csv - Change log (201 rows).",
    );
  });

  it("falls back to the snapshot's recent entries without a backend", async () => {
    stubFetch({});
    const s = demoSnapshot();
    const a = s.aircraft[0];
    s.audit = [entry(1, a.uuid), entry(2, s.aircraft[1].uuid)];
    const result = await exportRecordsPackage({
      identity: SKYLINE,
      snapshot: s,
      aircraftUuid: a.uuid,
      backend: null,
      fileLinks: null,
      now: NOW,
    });
    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    const lines = strFromU8(files["change-log.csv"]).split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(
      /^"Partial change log: 1 entry, only the recent changes kept on the exporting device, which was offline\./,
    );
    const readme = strFromU8(files["README.txt"]);
    expect(readme).toContain("Change log (1 row), partial: see WARNINGS.");
    expect(readme).toContain("\nWARNINGS\nPartial flights: only the last 6");
    expect(readme).toContain("\nPartial change log: 1 entry");
    expect(strFromU8(files["flights.csv"]).split("\r\n")[1]).toMatch(
      /^"Partial flights: only the last 6 months kept on the exporting device/,
    );
  });

  it("states the generated time to the minute in UTC, dropping seconds", async () => {
    stubFetch({});
    const s = demoSnapshot();
    const result = await exportRecordsPackage({
      identity: SKYLINE,
      snapshot: s,
      aircraftUuid: s.aircraft[0].uuid,
      backend: null,
      fileLinks: null,
      now: new Date("2026-06-15T23:59:59.999Z"),
    });
    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    expect(strFromU8(files["README.txt"])).toContain(
      "Generated: 2026-06-15 23:59 UTC by Alex Morgan",
    );
  });

  it("pages the aircraft's older history into the package while connected (H4)", async () => {
    stubFetch({});
    const s = demoSnapshot();
    const a = s.aircraft[0];
    const older = emptyHistoryRecords();
    older.flights = [
      {
        ...{ uuid: "old", aircraftUuid: a.uuid, authorId: "demo-admin" },
        ...{ pilotId: "demo-admin", submittedAt: 0, status: "accepted" },
        ...{ startTime: "2019-04-02T15:00:00Z", landings: 1, cycles: 0 },
        ...{
          origin: "KOLD",
          destination: "KBFI",
          operation: "Private (Part 91)",
        },
        ...{ flightRules: "VFR", remarks: "", discrepancy: "" },
      },
    ];
    const result = await exportRecordsPackage({
      identity: SKYLINE,
      snapshot: s,
      aircraftUuid: a.uuid,
      backend: fakeBackend([], [], older),
      fileLinks: null,
      now: NOW,
    });
    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    const flights = strFromU8(files["flights.csv"]);
    expect(flights).toContain("KOLD");
    expect(flights).not.toContain("Partial flights");
  });

  it("says a change log cut at the page limit is partial, without asking to reconnect", async () => {
    stubFetch({});
    const s = demoSnapshot();
    const a = s.aircraft[0];
    const entries = Array.from({ length: PAGE * 2 }, (_, i) =>
      entry(i, a.uuid),
    );
    const backend = fakeBackend(entries);
    const auditPage = backend.auditPage;
    // Never done: every page claims more follow.
    backend.auditPage = async (request) => ({
      ...(await auditPage(request)),
      isDone: false,
    });
    const result = await exportRecordsPackage({
      identity: SKYLINE,
      snapshot: s,
      aircraftUuid: a.uuid,
      backend,
      fileLinks: null,
      now: NOW,
    });
    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    const readme = strFromU8(files["README.txt"]);
    expect(readme).toContain(
      "Partial change log: the newest 200 entries. The change log is longer than one package reads",
    );
    expect(readme).not.toContain("Reconnect");
  });

  it("refuses a user without maintenance permission before reading anything", async () => {
    const s = demoSnapshot();
    s.user = s.members.find((m) => m.id === "demo-pilot")!;
    const calls: number[] = [];
    await expect(
      exportRecordsPackage({
        identity: SKYLINE,
        snapshot: s,
        aircraftUuid: s.aircraft[0].uuid,
        backend: fakeBackend([], calls),
        fileLinks: null,
        now: NOW,
      }),
    ).rejects.toThrow(
      "Records packages are for users with maintenance permission on the aircraft.",
    );
    expect(calls).toEqual([]);
  });

  it("lists a file it could not download in the README and keeps the rest", async () => {
    stubFetch({ "https://files.test/ok": new Uint8Array([1, 2, 3]) });
    const s = demoSnapshot();
    const a = s.aircraft[0];
    const copy = (uuid: string, url: string) => ({
      uuid,
      aircraftUuid: a.uuid,
      category: "form-337" as const,
      name: `${uuid}.pdf`,
      type: "application/pdf",
      size: 3,
      uploadedAt: Date.parse("2026-03-01T12:00:00Z"),
      url,
    });
    s.aircraftFiles = [copy("ok", ""), copy("gone", ""), copy("hidden", "")];
    const asked: string[][] = [];
    const result = await exportRecordsPackage({
      identity: SKYLINE,
      snapshot: s,
      aircraftUuid: a.uuid,
      backend: null,
      fileLinks: linksTo(
        { ok: "https://files.test/ok", gone: "https://files.test/gone" },
        asked,
      ),
      now: NOW,
    });
    // Each link is asked for just before its download: a package of many
    // files outlasts a link's five minutes.
    expect(asked).toEqual([["ok"], ["gone"], ["hidden"]]);
    const skipped = (id: string) => ({
      file: {
        path: `form-337/2026-03-01-${id}.pdf`,
        file: { kind: "aircraftFile", id },
        size: 3,
        description: "Form 337 copy",
      },
      reason: "Could not be downloaded",
    });
    expect(result.skipped).toEqual([skipped("gone"), skipped("hidden")]);
    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    expect([...files["form-337/2026-03-01-ok.pdf"]]).toEqual([1, 2, 3]);
    expect(files["form-337/2026-03-01-gone.pdf"]).toBeUndefined();
    expect(strFromU8(files["README.txt"])).toMatch(
      /SKIPPED FILES\nform-337\/2026-03-01-gone\.pdf - Form 337 copy: Could not be downloaded\.\n/,
    );
  });

  it("lists every file as not downloaded when it cannot ask for links", async () => {
    stubFetch({});
    const s = demoSnapshot();
    const a = s.aircraft[0];
    s.aircraftFiles = [
      {
        uuid: "f1",
        aircraftUuid: a.uuid,
        category: "form-337",
        name: "Repair.pdf",
        type: "application/pdf",
        size: 5,
        uploadedAt: Date.parse("2026-03-01T12:00:00Z"),
      },
    ];
    const result = await exportRecordsPackage({
      identity: SKYLINE,
      snapshot: s,
      aircraftUuid: a.uuid,
      backend: null,
      fileLinks: null,
      now: NOW,
    });
    expect(result.skipped.map((f) => [f.file.path, f.reason])).toEqual([
      ["form-337/2026-03-01-Repair.pdf", "Could not be downloaded"],
    ]);
  });

  it("fails when the font cannot be loaded", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    const s = demoSnapshot();
    await expect(
      exportRecordsPackage({
        identity: SKYLINE,
        snapshot: s,
        aircraftUuid: s.aircraft[0].uuid,
        backend: null,
        fileLinks: null,
        now: NOW,
      }),
    ).rejects.toThrow("Unable to load the PDF font. Reconnect and try again.");
  });

  it("counts from the records date and lists the zone's changes", async () => {
    const { name, files, readme } = await packageFiles(
      withRecords(demoSnapshot(), CHICAGO),
      CHICAGO_EVENING,
    );
    expect(name).toBe("N206DF-records-2026-12-01.zip");
    expect(readme).toContain(
      "Generated: 2026-12-02 04:00 UTC by Alex Morgan. Due dates and statuses were counted from 2026-12-01 in Central Time (America/Chicago).",
    );
    expect(readme).toContain(
      "\nRECORDS TIME ZONE\nRecords time zone: Central Time (America/Chicago)\n2026-12-01 14:05 UTC from America/New_York to America/Chicago by Jordan Lee; reason: Base moved to Texas\n",
    );
    expect(strFromU8(files["records-time-zone.csv"]).split("\r\n")).toEqual([
      '"When (UTC)","Change","From","To","By","Reason"',
      '"2026-11-20 09:02","Adopted","","America/New_York","the system","Adopted from the deployment\'s RECORDS_TIME_ZONE setting."',
      '"2026-12-01 14:05","Changed","America/New_York","America/Chicago","Jordan Lee","Base moved to Texas"',
      '"","","","","",""',
      '"Records time zone: Central Time (America/Chicago)","","","","",""',
      `"${ZONE_RULE}","","","","",""`,
    ]);
    const firstPage = await pdfPageText(files["records.pdf"], 1);
    expect(firstPage).toContain(
      "Statuses as of 2026-12-01, Central Time (America/Chicago)",
    );
    // The dated line is the band's own line, not part of "Generated".
    expect(firstPage).not.toContain("UTC | Statuses");
  });

  it("says the zone is not yet known without a profile", async () => {
    const { files, readme } = await packageFiles(
      demoSnapshot(),
      CHICAGO_EVENING,
    );
    expect(readme).toContain(
      "\nRECORDS TIME ZONE\nRecords time zone: not yet known on this device\n",
    );
    expect(readme).toMatch(
      /Due dates and statuses were counted from \d{4}-\d{2}-\d{2} on this device's calendar\./,
    );
    expect(strFromU8(files["records-time-zone.csv"]).split("\r\n")).toEqual([
      '"When (UTC)","Change","From","To","By","Reason"',
      '"No time zone changes known on this device","","","","",""',
      '"","","","","",""',
      '"Records time zone: not yet known on this device","","","","",""',
      `"${ZONE_RULE}","","","","",""`,
    ]);
    expect(await pdfPageText(files["records.pdf"], 1)).toContain(
      "on this device's calendar",
    );
  });

  // Either side of the date line at one moment, so a package dated by the
  // device's own zone fails one of the two, whatever zone runs the test.
  it.each([
    ["Pacific/Kiritimati", "2026-12-02"],
    ["Pacific/Pago_Pago", "2026-12-01"],
  ])("dates a package made under %s on its records date", async (zone, day) => {
    const records = { timeZone: { ...CHICAGO.timeZone, zone } };
    const { name, readme } = await packageFiles(
      withRecords(demoSnapshot(), records),
      CHICAGO_EVENING,
    );
    expect(name).toBe(`N206DF-records-${day}.zip`);
    expect(readme).toContain(`counted from ${day} in `);
  });
});
