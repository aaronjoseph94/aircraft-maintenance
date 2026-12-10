/**
 * Responsibility: Pins the demo's history reads to the domain oracle: they
 *   scope the full snapshot first, as the server's workspace does, then page
 *   exactly as historyPage pages it; and the demo's workspace view, through
 *   the window as the server's, with the install profile for every role and
 *   no setting versions.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/demoHistory.ts, src/data/demoSettings.ts,
 *   src/data/demoTracking.ts,
 *   src/data/demo.ts (seed), src/domain (retention, historyReads, programs,
 *   flightTypes, installProfile, settingVersions, record schemas),
 *   tests/fixtures/retiredBoardGroups.ts.
 */
import { withDemoTracking } from "./demoTracking";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEMO_OWNER_ID,
  demoSnapshot,
  withDemoRole,
  type DemoRole,
} from "./demo";
import { demoHistoryCalls, demoWorkspaceView } from "./demoHistory";
import { demoInstallProfile } from "./demoSettings";
import {
  emptyHistoryRecords,
  historyPage,
  retainedSnapshot,
  type HistoryKind,
  type HistoryPageRequest,
  type HistoryRecords,
} from "../domain/retention";
import { flightRange, workOrderHistory } from "../domain/historyReads";
import { snapshotCostReport } from "../domain/costs/costReport";
import { scopedSnapshot } from "../domain/programs";
import type { Flight, Snapshot } from "../domain/model";
import { workOrderSchema, type WorkOrder } from "../domain/workOrders";
import { costRecordSchema } from "../domain/costs";
import {
  applyFlightTypeCommand,
  DEFAULT_FLIGHT_TYPES,
} from "../domain/flightTypes";
import { installProfileOf } from "../domain/installProfile";
import { SETTING_KEYS } from "../domain/settingVersions";
import {
  RETIRED_BOARD_MEMBER_ID,
  withRetiredBoardMember,
} from "../../tests/fixtures/retiredBoardGroups";

const NOW = Date.UTC(2026, 10, 19, 15, 30);
const DAY = 86_400_000;
const OLD = Date.UTC(2024, 2, 1, 12);
const [N206, N208] = ["demo-206", "demo-208"];
// Typed by role, so a new demo role cannot be left out of the profile test.
const DEMO_USERS: Record<DemoRole, string> = {
  admin: "demo-admin",
  owner: DEMO_OWNER_ID,
};
const BANNER_TOW_LIST = applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, {
  action: "add",
  label: "Banner tow",
}).list;
const SAVER = "SAVER-SENTINEL";
const REASON = "REASON-SENTINEL";
const KINDS = ["flights", "discrepancies", "workOrders"] as const;
const MAX_PAGES = 100;
const COLLECTIONS = [
  "flights",
  "discrepancies",
  "workOrders",
  "taskCards",
  "archivedTaskCards",
  "costs",
] as const;

beforeAll(() => vi.useFakeTimers({ now: NOW }));
afterAll(() => vi.useRealTimers());

describe("the demo's history reads", () => {
  it.each([2, 5])(
    "page what historyPage pages on the scoped snapshot, %i at a time, and with the window hold everything once",
    async (numItems) => {
      const all = agedDemo();
      const calls = demoHistoryCalls(async () => all);
      const scoped = scopedSnapshot(all);
      const kept = retainedSnapshot(scoped, NOW);
      const paged = await followEvery(calls.historyPage, scoped, numItems);
      for (const key of COLLECTIONS)
        expect([...uuids(kept[key]), ...uuids(paged[key])].sort(), key).toEqual(
          uuids(scoped[key]).sort(),
        );
      expect(paged.flights.length).toBeGreaterThan(numItems);
      expect(paged.workOrders.length).toBeGreaterThan(0);
    },
  );

  it("scope the snapshot to the signed-in member before paging", async () => {
    const all = asPilotOf(agedDemo(), N206);
    const calls = demoHistoryCalls(async () => all);
    const request = { kind: "flights", cursor: null, numItems: 100 } as const;
    const page = await calls.historyPage(request);
    expect(new Set(page.records.flights.map((f) => f.aircraftUuid))).toEqual(
      new Set([N206]),
    );
    await expect(
      calls.historyPage({ ...request, aircraftUuid: N208 }),
    ).rejects.toThrow("History not found.");
    const orders = await calls.historyPage({ ...request, kind: "workOrders" });
    expect(JSON.stringify(orders.records.costs)).not.toContain("rateCents");
  });

  it("read one work order and a span of flights as the domain does", async () => {
    const all = agedDemo();
    const scoped = scopedSnapshot(all);
    const calls = demoHistoryCalls(async () => all);
    const uuid = all.workOrders![0].uuid;
    expect(await calls.workOrderHistory(uuid)).toEqual(
      workOrderHistory(scoped, uuid),
    );
    const span = { aircraftUuid: N206, from: OLD - 3 * DAY, to: OLD + DAY };
    const range = await calls.flightsInRange(span);
    expect(range).toEqual(flightRange(scoped, span));
    expect(range.flights.length).toBeGreaterThan(0);
  });

  it("build the cost report as the domain does over the scoped snapshot", async () => {
    const all = agedDemo();
    const calls = demoHistoryCalls(async () => all);
    const request = {
      aircraftUuid: N206,
      from: "2024-01-01",
      to: "2026-12-31",
    };
    expect(await calls.costReport(request)).toEqual(
      snapshotCostReport(scopedSnapshot(all), request),
    );
  });
});

// Follows the demo's and the oracle's cursors in step for every list.
async function followEvery(
  read: (request: HistoryPageRequest) => Promise<unknown>,
  scoped: Snapshot,
  numItems: number,
): Promise<HistoryRecords> {
  const pages: HistoryRecords[] = [];
  for (const kind of KINDS)
    pages.push(...(await follow(read, scoped, kind, numItems)));
  const merged = emptyHistoryRecords();
  for (const key of Object.keys(merged) as (keyof HistoryRecords)[])
    Object.assign(merged, { [key]: pages.flatMap((p): unknown[] => p[key]) });
  return merged;
}

async function follow(
  read: (request: HistoryPageRequest) => Promise<unknown>,
  scoped: Snapshot,
  kind: HistoryKind,
  numItems: number,
): Promise<HistoryRecords[]> {
  const pages: HistoryRecords[] = [];
  let request: HistoryPageRequest = { kind, cursor: null, numItems };
  for (let n = 0; n < MAX_PAGES; n++) {
    const expected = historyPage(scoped, request, NOW);
    expect(await read(request)).toEqual(expected);
    pages.push(expected.records);
    if (expected.isDone) return pages;
    request = { ...request, cursor: expected.continueCursor };
  }
  throw new Error("Paging never finished.");
}

function uuids(rows: { uuid: string }[] | undefined): string[] {
  return (rows ?? []).map((r) => r.uuid);
}

// The pilot signed in, their group cut to one aircraft.
function asPilotOf(s: Snapshot, aircraftUuid: string): Snapshot {
  const pilot = s.members.find((m) => m.id === "demo-pilot")!;
  return {
    ...s,
    user: pilot,
    groups: s.groups.map((g) => ({ ...g, aircraftIds: [aircraftUuid] })),
  };
}

// The demo seed with records older than the window on two aircraft, ties
// included, beside recent ones it keeps.
function agedDemo(): Snapshot {
  const s = demoSnapshot();
  let n = 0;
  const uuid = () =>
    `00000000-0000-4000-8000-${(++n * 7919).toString(16).padStart(12, "0")}`;
  for (const aircraftUuid of [N206, N208]) {
    for (const start of [OLD, OLD, OLD - DAY, OLD - 2 * DAY, NOW - DAY])
      s.flights.push(flight(uuid(), aircraftUuid, start));
    for (const createdAt of [OLD, OLD, OLD - DAY])
      s.discrepancies.push({
        uuid: uuid(),
        aircraftUuid,
        description: "Landing light flickers.",
        authorId: "demo-pilot",
        createdAt,
        status: "resolved",
        resolution: "Replaced lamp.",
        resolvedBy: "demo-admin",
        resolvedAt: createdAt + DAY,
      });
    const dates = [
      "2025-06-01",
      "2025-06-02",
      "2025-06-03",
      "2025-06-04",
      "2025-06-05",
      "2024-01-10",
      "2024-01-10",
    ];
    for (const completionDate of dates) {
      const w = order(uuid(), aircraftUuid, completionDate);
      s.workOrders = [...(s.workOrders ?? []), w];
      s.costs = [...(s.costs ?? []), cost(uuid(), w)];
    }
  }
  return s;
}

function flight(uuid: string, aircraftUuid: string, start: number): Flight {
  return {
    uuid,
    aircraftUuid,
    authorId: "demo-pilot",
    pilotId: "demo-pilot",
    submittedAt: start,
    status: "accepted",
    startTime: new Date(start).toISOString(),
    landings: 1,
    cycles: 1,
    origin: "KFDK",
    destination: "KAVL",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
}

function order(
  uuid: string,
  aircraftUuid: string,
  completionDate: string,
): WorkOrder {
  return workOrderSchema.parse({
    uuid,
    version: 1,
    number: `WO-${uuid.slice(-4)}`,
    aircraftUuid,
    dateOpened: "2023-01-01",
    supervisor: "Chief inspector",
    scope: "100-hour inspection.",
    priority: "routine",
    status: "completed",
    completionDate,
    releaseOutcome: "Approved for return to service.",
    recordedAt: OLD - 30 * DAY,
    createdBy: "demo-admin",
    aircraft: {
      registration: "N1",
      make: "Cessna",
      model: "206",
      serial: "1",
      totalSeconds: 0,
      hobbs: 0,
      tach: 0,
      meter: "hobbs",
      cycles: 0,
    },
    componentReadings: [],
    tasks: [],
  });
}

function cost(uuid: string, w: WorkOrder) {
  return costRecordSchema.parse({
    uuid,
    version: 1,
    programUuid: "demo-program",
    kind: "workOrder",
    aircraftUuid: w.aircraftUuid,
    workOrderUuid: w.uuid,
    labor: [
      {
        uuid: `${uuid.slice(0, -1)}a`,
        date: "2024-01-10",
        technician: "Mechanic",
        minutes: 60,
        rateCents: 9500,
        createdBy: "demo-admin",
        createdAt: OLD - 30 * DAY,
      },
    ],
    other: [],
    partUnitCosts: [],
  });
}

describe("demoWorkspaceView", () => {
  it("scopes the full snapshot and narrows it to the window, as the server does", () => {
    const full = {
      ...demoSnapshot(),
      flights: [flight("old-flight", N206, OLD), flight("new", N206, NOW)],
    };
    const view = demoWorkspaceView(full, NOW);
    // The view never carries the version rows the seed holds; its tracking
    // is the demo provider's, scoped as the server's would be.
    expect(view).toEqual({
      ...scopedSnapshot(retainedSnapshot(withDemoTracking(full, NOW), NOW)),
      settingVersions: undefined,
      installProfile: demoInstallProfile(full),
    });
    expect(view.flights.map((f) => f.uuid)).toEqual(["new"]);
  });

  // The demo install has no backend to ask for the profile, so every view
  // must carry it; the versions name who saved a setting and why, which
  // owner views must never read.
  it("gives every demo role a profile built from the demo's own versions, and no version rows", () => {
    const saved = withSavedFlightTypes(demoSnapshot());
    const signedIn = [
      ...Object.entries(DEMO_USERS).map(([role, id]) => ({
        full: withDemoRole(saved, role as DemoRole),
        id,
      })),
      { full: asPilotOf(saved, N206), id: "demo-pilot" },
      { full: withRetiredBoardMember(saved), id: RETIRED_BOARD_MEMBER_ID },
    ];
    for (const { full, id } of signedIn) {
      const view = demoWorkspaceView(full, NOW);
      expect(view.user.id).toBe(id);
      expect(view.installProfile, id).toEqual(demoInstallProfile(full));
      expect(view.installProfile, id).toEqual({
        ...installProfileOf({}, {}),
        flightTypes: BANNER_TOW_LIST,
        versions: {
          ...Object.fromEntries(SETTING_KEYS.map((key) => [key, 0])),
          flightType: 1,
        },
      });
      expect(view, id).not.toHaveProperty("settingVersions");
      expect(JSON.stringify(view), id).not.toContain(SAVER);
      expect(JSON.stringify(view), id).not.toContain(REASON);
    }
  });

  // The demo has no Worker to serve the logo, so the shell of every role,
  // owner included, reads it from the view.
  it("carries the demo's branding images to every demo role", () => {
    const files = [
      {
        kind: "logo" as const,
        assetVersion: "0123456789abcdef",
        url: "data:image/png;base64,AA==",
      },
    ];
    const views: [string, Snapshot][] = [
      ...(Object.keys(DEMO_USERS) as DemoRole[]).map(
        (role): [string, Snapshot] => [
          role,
          withDemoRole(demoSnapshot(), role),
        ],
      ),
      ["retiredBoard", withRetiredBoardMember(demoSnapshot())],
    ];
    for (const [role, view] of views) {
      const full = { ...view, brandingFiles: files };
      expect(demoWorkspaceView(full, NOW).brandingFiles, role).toEqual(files);
    }
  });
});

// The demo after one saved flight-type list, still holding the profile a
// view cached before that save.
function withSavedFlightTypes(s: Snapshot): Snapshot {
  const version = {
    version: 1,
    savedAt: NOW,
    savedBy: SAVER,
    reason: REASON,
    payload: JSON.stringify(BANNER_TOW_LIST),
  };
  return {
    ...s,
    settingVersions: { flightType: [version] },
    installProfile: demoInstallProfile(s),
  };
}
