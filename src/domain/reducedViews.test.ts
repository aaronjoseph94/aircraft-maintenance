/**
 * Responsibility: Pins which reduced views a user's groups give, and that a
 *   retired board group (ADR-0026) adds nothing to an aircraft owner group:
 *   the owner reads the owner portal alone, whatever the board row stores.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: ./reducedViews, ./ownerView, ./programs, ./model,
 *   src/data/demo.ts (seed), tests/fixtures/retiredBoardGroups.ts.
 */
import { describe, expect, it } from "vitest";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardGroup,
} from "../../tests/fixtures/retiredBoardGroups";
import { demoSnapshot, withDemoRole } from "../data/demo";
import type { Snapshot } from "./model";
import { reducedViewGroups, scopedSnapshot } from "./programs";
import { isOwnerView, ownerPortalAircraft } from "./ownerView";
import { reducedSnapshot } from "./reducedViews";

const OWNED = "demo-206";
const PROGRAM = "demo-program";

// One seed for every member, since the seed stamps records with the clock.
const SEED = withDemoRole(demoSnapshot(), "owner");
SEED.groups = [
  ...SEED.groups,
  ...RETIRED_BOARD_KINDS.map((kind) => retiredBoardGroup(kind, PROGRAM, OWNED)),
];

// The demo program seen by a member of the given groups: the sample owner
// group names N206DF, the pilots group is ordinary, and each retired board
// group is stored as the fixture shapes it.
function memberOf(groupIds: string[]) {
  const s = structuredClone(SEED);
  s.user = { ...s.user, groupIds };
  s.members = s.members.map((m) => (m.id === s.user.id ? s.user : m));
  return s;
}

// What a view says apart from which groups the member holds, which every
// member's own snapshot lists.
function withoutOwnGroups(s: Snapshot) {
  const { groups: _groups, members: _members, user, ...rest } = s;
  const { groupIds: _ids, ...person } = user;
  return { ...rest, user: person };
}

describe("which reduced views a user gets", () => {
  it.each<[string, string[], boolean]>([
    ["an owner group only", ["demo-owners"], true],
    [
      "an owner group and an ordinary group",
      ["demo-owners", "demo-pilots"],
      false,
    ],
    ["no group", [], false],
  ])("for %s", (_, groupIds, owner) => {
    const s = memberOf(groupIds);
    expect(isOwnerView(s)).toBe(owner);
    expect(reducedViewGroups(s).length > 0).toBe(owner);
    expect(reducedSnapshot(scopedSnapshot(s)) !== undefined).toBe(owner);
  });

  it.each(RETIRED_BOARD_KINDS)(
    "gives a retired board group %s alone no view, as no group gives none",
    (kind) => {
      const s = memberOf([`retired-${kind}`]);
      expect(isOwnerView(s)).toBe(false);
      expect(reducedViewGroups(s)).toEqual([]);
      expect(reducedSnapshot(scopedSnapshot(s))).toBeUndefined();
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "gives a retired board group %s beside an owner group the owner view",
    (kind) => {
      const s = memberOf(["demo-owners", `retired-${kind}`]);
      expect(isOwnerView(s)).toBe(true);
      expect(reducedViewGroups(s).map((g) => g.id)).toEqual(["demo-owners"]);
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "gives a retired board group %s beside an ordinary group the workspace",
    (kind) => {
      const s = memberOf(["demo-pilots", `retired-${kind}`]);
      expect(isOwnerView(s)).toBe(false);
      expect(reducedSnapshot(scopedSnapshot(s))).toBeUndefined();
    },
  );
});

describe("an aircraft owner who also holds a retired board group", () => {
  it.each(RETIRED_BOARD_KINDS)(
    "reads the owner portal of the owned aircraft alone, beside %s",
    (kind) => {
      const both = memberOf(["demo-owners", `retired-${kind}`]);
      expect(ownerPortalAircraft(both).map((a) => a.uuid)).toEqual([OWNED]);
      const view = scopedSnapshot(both);
      expect(view.aircraft.map((a) => a.uuid)).toEqual([OWNED]);
      expect(view.boardCosts).toBeUndefined();
      expect(withoutOwnGroups(view)).toEqual(
        withoutOwnGroups(scopedSnapshot(memberOf(["demo-owners"]))),
      );
    },
  );

  it("reads none of the workspace", () => {
    const view = scopedSnapshot(memberOf(["demo-owners", "retired-B2"]));
    expect(view.flights).toEqual([]);
    expect(view.audit).toEqual([]);
    expect(view.members.map((m) => m.id)).toEqual([view.user.id]);
    expect(view.costs).toBeUndefined();
    expect(view.manuals).toBeUndefined();
    expect(view.taskCards).toBeUndefined();
  });
});
