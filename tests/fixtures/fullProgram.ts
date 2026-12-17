/**
 * Responsibility: A full snapshot of the demo Flight Program holding at least
 *   one record of every kind a group's access decides, and the groups to
 *   test a member's access against it.
 * Layer: Test. Fixture for vitest suites; never shipped in the build.
 * Dependencies: src/data/demo.ts, src/data/demoTracking.ts, src/domain
 *   (workOrders, costs, model, programs, navigation, ownerView, alerts,
 *   trackingAccess), tests/fixtures (dailyFlights, workOrders).
 *
 * Nothing in a scoped copy proves that access was withheld unless the full
 * snapshot held something to withhold, so the suites assert this one is
 * not empty before they count what a member reads of it.
 */
import { demoWorkspace } from "../../src/data/demo";
import {
  demoTrackingState,
  withDemoTracking,
} from "../../src/data/demoTracking";
import {
  wantsAlertEmails,
  wantsUrgentAlertEmails,
} from "../../src/domain/alerts";
import { auditEntry } from "../../src/domain/changeLog";
import { costRecordSchema } from "../../src/domain/costs";
import type { Stock } from "../../src/domain/management";
import { menuPaths } from "../../src/domain/navigation";
import {
  can,
  permissionSchema,
  type Group,
  type Member,
  type Snapshot,
} from "../../src/domain/model";
import { isOwnerView } from "../../src/domain/ownerView";
import {
  activeProgram,
  programIds,
  programPermission,
  scopedSnapshot,
} from "../../src/domain/programs";
import { fleetAircraftVisible } from "../../src/domain/trackingAccess";
import type {
  TrackingDemoState,
  TrackingPosition,
} from "../../src/domain/trackingTypes";
import { saveWorkOrder } from "../../src/domain/workOrders";
import { flownLine } from "./dailyFlights";
import { workOrderCommand } from "./workOrders";

/** The demo program every group of this fixture belongs to. */
export const FULL_PROGRAM = "demo-program";
/** The member the fixture's snapshots are read as. */
export const MEMBER_ID = "demo-pilot";
const NOW = Date.parse("2026-06-15T12:00:00");
const FLIGHTS = 2;
const STOCK_COST_DOLLARS = 25;

/**
 * The demo program, with its two flights, a work order and its change-log
 * row, a cost record, a stock item, and flight tracking switched on with one position: the full snapshot
 * a server holds before it scopes it for a member.
 *
 * @returns A new snapshot on each call, signed in as the demo's system
 *   administrator.
 */
export function fullProgram(): Snapshot {
  const s = demoWorkspace();
  s.flights = flownLine(FLIGHTS).flights;
  const order = saveWorkOrder(s, workOrderCommand(), NOW);
  s.audit.unshift(
    auditEntry(
      s,
      {
        action: "workOrder.saved",
        entityUuid: order.uuid,
        aircraftUuid: order.aircraftUuid,
      },
      NOW,
    ),
  );
  s.management = [...(s.management ?? []), ...stockOf()];
  s.costs = [
    costRecordSchema.parse({
      uuid: "labor-rate",
      version: 1,
      programUuid: FULL_PROGRAM,
      kind: "settings",
      laborRateCents: 9500,
    }),
  ];
  s.trackingDemo = trackingOnWithAPosition(s);
  return withDemoTracking(s, NOW);
}

/**
 * The records of `s` a member of the program can be refused, by name, with
 * how many the snapshot holds. `members` is left out: everyone reads
 * themselves.
 *
 * @param s - Any snapshot, full or scoped.
 * @returns Each collection's name and size; absent ones count zero.
 */
export function recordCounts(s: Snapshot): Record<string, number> {
  const stock = (s.management ?? []).filter((r) => r.kind === "stock").length;
  return {
    aircraft: s.aircraft.length,
    flights: s.flights.length,
    inspections: s.inspections.length,
    discrepancies: s.discrepancies.length,
    workOrders: s.workOrders?.length ?? 0,
    audit: s.audit.length,
    costs: s.costs?.length ?? 0,
    stock,
    airworthiness: s.airworthiness?.length ?? 0,
    positions: s.tracking?.positions.length ?? 0,
    tracking: s.tracking ? 1 : 0,
  };
}

/**
 * The full snapshot as one member of the program reads it.
 *
 * @param groups - The member's groups, which are added to the snapshot's
 *   own (the demo pilots' group stays beside them but is not the member's).
 * @param memberFields - Fields of the member to change.
 * @returns A new snapshot whose user is a non-administrator holding exactly
 *   `groups`, working in the demo program.
 */
export function readAs(
  groups: Group[],
  memberFields: Partial<Member> = {},
): Snapshot {
  const s = fullProgram();
  const person = s.members.find((m) => m.id === MEMBER_ID)!;
  const user: Member = {
    ...person,
    activeProgramUuid: FULL_PROGRAM,
    groupIds: groups.map((g) => g.id),
    ...memberFields,
  };
  return { ...s, groups: [...s.groups, ...groups], user };
}

/** What a member's groups give them, as each domain helper answers. */
export interface MemberFacts {
  programIds: string[];
  activeProgram: string | undefined;
  /** Each permission, and "admin", that `programPermission` grants. */
  programPermissions: string[];
  /** `aircraft:permission` for every pair `can` allows on the full snapshot. */
  canDo: string[];
  /** The records of the scoped snapshot. */
  scoped: Record<string, number>;
  menuPaths: string[];
  isOwnerView: boolean;
  wantsAlertEmails: boolean;
  wantsUrgentAlertEmails: boolean;
  /** The aircraft `fleetAircraftVisible` lists to the member. */
  fleetVisible: string[];
}

/**
 * Every answer the domain gives about what a member may read or do, for the
 * suites that compare one member with another.
 *
 * @param s - The full snapshot, signed in as the member (see {@link readAs}).
 * @returns The answers; sets are sorted by name where order carries no rule.
 */
export function memberFacts(s: Snapshot): MemberFacts {
  const scoped = scopedSnapshot(s);
  const permissions = [...permissionSchema.options, "admin" as const];
  return {
    programIds: programIds(s.user, s.groups),
    activeProgram: activeProgram(s),
    programPermissions: permissions.filter((p) => programPermission(s, p)),
    canDo: s.aircraft.flatMap((a) =>
      permissionSchema.options
        .filter((p) => can(s, a.uuid, p))
        .map((p) => `${a.uuid}:${p}`),
    ),
    scoped: recordCounts(scoped),
    menuPaths: menuPaths(scoped),
    isOwnerView: isOwnerView(s),
    wantsAlertEmails: wantsAlertEmails(s.user, s.groups, FULL_PROGRAM),
    wantsUrgentAlertEmails: wantsUrgentAlertEmails(
      s.user,
      s.groups,
      FULL_PROGRAM,
    ),
    fleetVisible: s.aircraft
      .filter((a) => fleetAircraftVisible(s, a))
      .map((a) => a.uuid),
  };
}

function trackingOnWithAPosition(s: Snapshot): TrackingDemoState {
  const state = demoTrackingState(s);
  const position: TrackingPosition = {
    aircraftUuid: s.aircraft[0].uuid,
    latitude: 37.6,
    longitude: -122.4,
    reportedAt: "2026-06-15T11:55:00Z",
    provider: "flightaware",
    fetchedAt: NOW,
  };
  return {
    ...state,
    settings: { ...state.settings, enabled: true },
    keys: [state.settings.provider],
    lookups: [
      { aircraftUuid: position.aircraftUuid, checkedAt: NOW, position },
    ],
  };
}

function stockOf(): Stock[] {
  return [
    {
      uuid: "stock-lot",
      version: 1,
      programUuid: FULL_PROGRAM,
      kind: "stock",
      partNumber: "OIL-1",
      description: "Engine oil",
      category: "part",
      condition: "new",
      locationUuid: "store",
      quantity: 4,
      minimum: 0,
      alternates: "",
      cost: STOCK_COST_DOLLARS,
    },
  ];
}
