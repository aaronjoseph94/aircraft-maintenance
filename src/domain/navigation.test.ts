/**
 * Responsibility: Pins which screens each role's menu shows, and how the
 *   menu groups lay them out.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/navigation.ts, tests/fixtures/menuRoles.ts.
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
    const groups = menuGroups(["/board", "/glossary"]);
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
