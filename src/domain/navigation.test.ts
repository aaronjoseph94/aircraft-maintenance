/**
 * Responsibility: Pins which screens each role's menu shows, and how the
 *   menu groups lay them out.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/navigation.ts, tests/fixtures/menuRoles.ts,
 *   src/domain (model, tracking, trackingTypes).
 */
import { describe, expect, it } from "vitest";
import {
  MENU_ROLES,
  REACHABLE_SCREENS,
  roleSnapshot,
} from "../../tests/fixtures/menuRoles";
import {
  MENU_COLUMNS,
  MENU_SCREENS,
  OVERVIEW_PATH,
  menuGroups,
  menuPaths,
} from "./navigation";
import type { Snapshot } from "./model";
import { DEFAULT_TRACKING_SETTINGS } from "./tracking";
import type { TrackingSnapshot, TrackingStatus } from "./trackingTypes";

const TRACKING_PATH = "/tracking";
// What a member's snapshot carries while tracking is on: no status.
const ON: TrackingSnapshot = { positions: [] };
const OFF_STATUS: TrackingStatus = {
  ...DEFAULT_TRACKING_SETTINGS,
  configured: false,
  spent: 0,
  spentUsd: 0,
  nearCap: false,
  month: "2026-12",
  unit: "usd",
};

const groupedPaths = (paths: string[]) =>
  menuGroups(paths).flatMap((group) =>
    group.columns.flatMap((column) => column.screens.map((s) => s.path)),
  );

describe("menuPaths", () => {
  it("gives each role exactly the screens the sidebar shell gave, in its order", () => {
    for (const role of MENU_ROLES)
      expect([role, menuPaths(roleSnapshot(role))]).toEqual([
        role,
        REACHABLE_SCREENS[role],
      ]);
  });
});

describe("the retired Board view", () => {
  // ADR-0026 removed the screen, so no menu lists a route that is gone and a
  // retired board group's member is given the menu a member with no group has.
  it("is in no menu, for any role", () => {
    expect(MENU_SCREENS.map((screen) => screen.path)).not.toContain("/board");
    expect(MENU_COLUMNS.flatMap((column) => column.paths)).not.toContain(
      "/board",
    );
    for (const role of MENU_ROLES)
      expect(menuPaths(roleSnapshot(role))).not.toContain("/board");
  });

  it("leaves the member of a retired board group the menu of a member with no group", () => {
    expect(menuPaths(roleSnapshot("retiredBoard"))).toEqual(
      menuPaths(roleSnapshot("noGroup")),
    );
  });
});

describe("the Flight tracking entry", () => {
  const withTracking = (s: Snapshot, tracking: TrackingSnapshot = ON) => ({
    ...s,
    tracking,
  });
  const tracker = (role: "readOnly" | "pilot" | "owner" | "retiredBoard") => {
    const s = roleSnapshot(role);
    const groups = s.groups.map((g) =>
      s.user.groupIds.includes(g.id)
        ? { ...g, permissions: [...g.permissions, "tracking" as const] }
        : g,
    );
    return withTracking({ ...s, groups });
  };

  it("is left out while the snapshot carries no tracking", () => {
    const { tracking: _, ...off } = tracker("readOnly");
    expect(menuPaths(off)).not.toContain(TRACKING_PATH);
    expect(menuPaths(roleSnapshot("systemAdmin"))).not.toContain(TRACKING_PATH);
  });

  it("follows the tracking permission, pilots included, after Discrepancies", () => {
    expect(menuPaths(withTracking(roleSnapshot("readOnly")))).not.toContain(
      TRACKING_PATH,
    );
    for (const role of ["readOnly", "pilot"] as const) {
      const paths = menuPaths(tracker(role));
      expect(paths.indexOf(TRACKING_PATH)).toBe(
        paths.indexOf("/discrepancies") + 1,
      );
    }
  });

  it("never shows in an owner's view, nor for a retired board group", () => {
    expect(menuPaths(tracker("owner"))).toEqual(REACHABLE_SCREENS.owner);
    expect(menuPaths(tracker("retiredBoard"))).toEqual(
      REACHABLE_SCREENS.retiredBoard,
    );
    expect(REACHABLE_SCREENS.retiredBoard).not.toContain(TRACKING_PATH);
  });

  it("shows a system administrator the screen while tracking is off", () => {
    const off = withTracking(roleSnapshot("systemAdmin"), {
      ...ON,
      status: OFF_STATUS,
    });
    expect(menuPaths(off)).toContain(TRACKING_PATH);
    expect(groupedPaths([TRACKING_PATH])).toEqual([TRACKING_PATH]);
  });
});

describe("menu layout", () => {
  it("puts every screen but Overview in exactly one column of its own group", () => {
    const placed = MENU_COLUMNS.flatMap((column) =>
      column.paths.map((path) => [path, column.section]),
    );
    const expected = MENU_SCREENS.filter((s) => s.path !== OVERVIEW_PATH).map(
      (s) => [s.path, s.section],
    );
    expect([...placed].sort()).toEqual([...expected].sort());
  });

  it("lays out every role's menu with nothing lost or added beyond Overview", () => {
    for (const role of MENU_ROLES) {
      const paths = REACHABLE_SCREENS[role];
      const shown = groupedPaths(paths);
      const rest = paths.filter((path) => path !== OVERVIEW_PATH);
      expect([role, [...shown].sort()]).toEqual([role, [...rest].sort()]);
    }
  });

  it("drops empty columns and groups, keeping group and column order", () => {
    const groups = menuGroups(["/aircraft", "/glossary"]);
    expect(groups.map((g) => g.label)).toEqual(["Manage"]);
    expect(groups[0].columns.map((c) => c.title)).toEqual([
      "Fleet and people",
      "Records",
    ]);
    expect(menuGroups(["/", "/sync", "/flights"]).map((g) => g.key)).toEqual([
      "fly",
      "manage",
    ]);
  });
});
