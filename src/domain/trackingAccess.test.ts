/**
 * Responsibility: Pins who may see flight tracking: the See flight tracking
 *   permission, the switch, what each snapshot carries of it, which
 *   aircraft All aircraft lists, and that the owner view and a retired board
 *   group (ADR-0026) carry none.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/trackingAccess.ts, ./programs, ./model (types),
 *   ./tracking, src/data/demo.ts (seed).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot, withDemoRole } from "../data/demo";
import type { Group, Permission, Snapshot } from "./model";
import { scopedSnapshot } from "./programs";
import { DEFAULT_TRACKING_SETTINGS } from "./tracking";
import {
  canSeeTracking,
  fleetAircraftVisible,
  scopeTracking,
  trackingScreenShown,
  trackingShown,
} from "./trackingAccess";
import type { TrackingPosition, TrackingStatus } from "./trackingTypes";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardFields,
} from "../../tests/fixtures/retiredBoardGroups";

const AIRCRAFT = "demo-206";

const status = (fields: Partial<TrackingStatus> = {}): TrackingStatus => ({
  enabled: true,
  provider: "flightaware",
  configured: true,
  monthlyBudget: 50,
  monthlyCapUsd: 50,
  spent: 0,
  spentUsd: 0,
  nearCap: false,
  month: "2026-12",
  unit: "usd",
  version: 1,
  prices: DEFAULT_TRACKING_SETTINGS.prices,
  ...fields,
});

function position(aircraftUuid: string): TrackingPosition {
  return {
    aircraftUuid,
    latitude: 38.29,
    longitude: -104.5,
    reportedAt: "2026-12-04T10:00:00Z",
    provider: "flightaware",
    fetchedAt: 0,
  };
}

// The demo's pilot, whose one group gets `fields`, with the program's
// tracking: a status and a position for every aircraft.
function pilot(fields: Partial<Group>, on = true): Snapshot {
  const s = demoSnapshot();
  return {
    ...s,
    user: s.members.find((m) => m.id === "demo-pilot")!,
    groups: s.groups.map((g) =>
      g.id === "demo-pilots" ? { ...g, ...fields } : g,
    ),
    tracking: {
      status: status({ enabled: on }),
      positions: s.aircraft.map((a) => position(a.uuid)),
    },
  };
}

const tracker = { permissions: ["read", "tracking"] as Group["permissions"] };

describe("canSeeTracking and trackingShown", () => {
  it("lets a group with read and See flight tracking see the aircraft", () => {
    const s = pilot({ ...tracker, aircraftIds: [] });
    expect(canSeeTracking(s, AIRCRAFT)).toBe(true);
    expect(trackingShown(s, AIRCRAFT)).toBe(true);
  });

  it("refuses a group without See flight tracking, even with every write", () => {
    const s = pilot({
      permissions: ["read", "flight", "discrepancy", "resolve", "maintenance"],
    });
    expect(canSeeTracking(s, AIRCRAFT)).toBe(false);
    expect(trackingScreenShown(s)).toBe(false);
  });

  it("refuses an aircraft the group does not cover", () => {
    const s = pilot({ ...tracker, aircraftIds: ["demo-208"] });
    expect(canSeeTracking(s, AIRCRAFT)).toBe(false);
    expect(canSeeTracking(s, "demo-208")).toBe(true);
  });

  it("shows nothing while tracking is off, but the screen to an administrator", () => {
    const s = pilot({ ...tracker, aircraftIds: [] }, false);
    expect(trackingShown(s, AIRCRAFT)).toBe(false);
    expect(trackingScreenShown(s)).toBe(false);
    expect(trackingScreenShown({ ...s, user: demoSnapshot().user })).toBe(true);
  });
});

describe("scopeTracking", () => {
  it("gives the status to system administrators only", () => {
    const s = pilot({ ...tracker, aircraftIds: [] });
    expect(scopeTracking(s)?.status).toBeUndefined();
    const admin = { ...s, user: demoSnapshot().user };
    expect(scopeTracking(admin)?.status).toEqual(status());
  });

  it("keeps only the positions of aircraft the user may track", () => {
    const s = pilot({ ...tracker, aircraftIds: ["demo-208"] });
    expect(scopeTracking(s)?.positions.map((p) => p.aircraftUuid)).toEqual([
      "demo-208",
    ]);
  });

  it("carries nothing while off for anyone but an administrator", () => {
    expect(scopeTracking(pilot({ ...tracker }, false))).toBeUndefined();
  });

  it("is applied by scopedSnapshot, so no unscoped tracking leaves", () => {
    const s = pilot({ ...tracker, aircraftIds: ["demo-208"] });
    const scoped = scopedSnapshot(s);
    expect(scoped.tracking?.status).toBeUndefined();
    expect(scoped.tracking?.positions).toHaveLength(1);
  });

  it("carries nothing, even while on, for a member who may track no aircraft", () => {
    for (const permissions of [["read"], ["read", "flight", "maintenance"]])
      expect(
        scopedSnapshot(pilot({ permissions: permissions as Permission[] }))
          .tracking,
      ).toBeUndefined();
  });

  it("leaves tracking out of the owner portal", () => {
    const s = withDemoRole(demoSnapshot(), "owner");
    const groups = s.groups.map((g) =>
      s.user.groupIds.includes(g.id)
        ? { ...g, permissions: tracker.permissions }
        : g,
    );
    const view = scopedSnapshot({
      ...s,
      groups,
      tracking: { status: status(), positions: [position(AIRCRAFT)] },
    });
    expect(view.aircraft.length).toBeGreaterThan(0);
    expect(view.tracking).toBeUndefined();
  });

  it.each(RETIRED_BOARD_KINDS)(
    "gives a member whose only group is the retired board group %s no aircraft and no tracking",
    (kind) => {
      const program = demoSnapshot().aircraft[0].programUuid!;
      const own = retiredBoardFields(kind, program, AIRCRAFT);
      const s = pilot({
        ...own,
        permissions: [...new Set([...own.permissions, "tracking" as const])],
      });
      const a = { uuid: AIRCRAFT, programUuid: program };
      expect(canSeeTracking(s, AIRCRAFT)).toBe(false);
      expect(fleetAircraftVisible(s, a)).toBe(false);
      expect(scopedSnapshot(s).aircraft).toEqual([]);
      expect(scopedSnapshot(s).tracking).toBeUndefined();
    },
  );
});

describe("fleetAircraftVisible", () => {
  const aircraft = { uuid: AIRCRAFT, programUuid: "" };

  it("lists any aircraft with a program to a system administrator", () => {
    const s = demoSnapshot();
    const a = { ...aircraft, programUuid: s.aircraft[0].programUuid };
    expect(fleetAircraftVisible(s, a)).toBe(true);
    expect(fleetAircraftVisible(s, aircraft)).toBe(false);
  });

  it("lists only aircraft a member's own tracking group covers, in its program", () => {
    const s = pilot({ ...tracker, aircraftIds: ["demo-208"] });
    const program = s.aircraft[0].programUuid;
    expect(
      fleetAircraftVisible(s, { uuid: "demo-208", programUuid: program }),
    ).toBe(true);
    expect(
      fleetAircraftVisible(s, { uuid: AIRCRAFT, programUuid: program }),
    ).toBe(false);
    expect(
      fleetAircraftVisible(s, { uuid: "demo-208", programUuid: "other" }),
    ).toBe(false);
  });

  it("needs See flight tracking or program administration besides read", () => {
    const program = demoSnapshot().aircraft[0].programUuid;
    const a = { uuid: AIRCRAFT, programUuid: program };
    expect(fleetAircraftVisible(pilot({ permissions: ["read"] }), a)).toBe(
      false,
    );
    expect(
      fleetAircraftVisible(
        pilot({ permissions: ["read", "flight", "maintenance"] }),
        a,
      ),
    ).toBe(false);
    expect(fleetAircraftVisible(pilot(tracker), a)).toBe(true);
    expect(
      fleetAircraftVisible(
        pilot({ permissions: ["read"], programAdmin: true }),
        a,
      ),
    ).toBe(true);
  });

  it("does not count owner or retired board groups, nor an inactive user", () => {
    const program = demoSnapshot().aircraft[0].programUuid;
    const a = { uuid: AIRCRAFT, programUuid: program };
    expect(fleetAircraftVisible(pilot({ ...tracker, owner: true }), a)).toBe(
      false,
    );
    expect(fleetAircraftVisible(pilot({ ...tracker, board: true }), a)).toBe(
      false,
    );
    const inactive = pilot(tracker);
    expect(
      fleetAircraftVisible(
        { ...inactive, user: { ...inactive.user, active: false } },
        a,
      ),
    ).toBe(false);
  });
});
