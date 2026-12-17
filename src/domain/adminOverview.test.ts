/**
 * Responsibility: Pins Administration's at-a-glance figures: account status,
 *   the people search and filters, unused groups, and who reaches an
 *   aircraft.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/adminOverview.ts, src/domain/model.ts (types).
 */
import { describe, expect, it } from "vitest";
import {
  activeGroupMembers,
  aircraftAccess,
  filterPeople,
  groupAircraftNames,
  hasNoGroup,
  memberStatus,
  peopleFilterCounts,
  unusedGroups,
} from "./adminOverview";
import type { Group, Member } from "./model";

const PROGRAM = "p1";

function member(id: string, fields: Partial<Member> = {}): Member {
  return {
    id,
    name: id,
    email: `${id}@example.test`,
    active: true,
    isAdmin: false,
    groupIds: [],
    ...fields,
  };
}

function group(id: string, fields: Partial<Group> = {}): Group {
  return {
    id,
    name: id,
    programUuid: PROGRAM,
    aircraftIds: [],
    permissions: ["read"],
    ...fields,
  };
}

const GROUPS = [
  group("pilots", { name: "Pilots", permissions: ["read", "flight"] }),
  group("mechanics", {
    name: "Mechanics",
    aircraftIds: ["a1"],
    permissions: ["read", "maintenance"],
  }),
];
const PEOPLE = [
  member("root", { name: "Alex Morgan", isAdmin: true }),
  member("pilot", { name: "Jordan Lee", groupIds: ["pilots"] }),
  member("new", { name: "Sam New" }),
  member("gone", { name: "Casey Former", active: false, isAdmin: true }),
];

describe("memberStatus", () => {
  it("calls a disabled administrator disabled (#53)", () => {
    expect(PEOPLE.map(memberStatus)).toEqual([
      "administrator",
      "active",
      "active",
      "disabled",
    ]);
  });
});

describe("hasNoGroup", () => {
  it("is true only for an active, ordinary account in no known group", () => {
    expect(PEOPLE.map((m) => hasNoGroup(m, GROUPS))).toEqual([
      false,
      false,
      true,
      false,
    ]);
    const stale = member("stale", { groupIds: ["deleted"] });
    expect(hasNoGroup(stale, GROUPS)).toBe(true);
  });

  // ADR-0026: a retired board group reaches nothing, so its only member still
  // needs a group.
  it("is true for an account whose only group is a retired board group", () => {
    const retired = group("retired", {
      name: "Board (read-only)",
      board: true,
      permissions: ["read"],
    });
    const holder = member("holder", { groupIds: ["retired"] });
    expect(hasNoGroup(holder, [...GROUPS, retired])).toBe(true);
    const both = member("both", { groupIds: ["retired", "pilots"] });
    expect(hasNoGroup(both, [...GROUPS, retired])).toBe(false);
    expect(
      filterPeople([holder], [retired], { filter: "nogroup", query: "" }),
    ).toEqual([holder]);
  });
});

describe("filterPeople", () => {
  const names = (
    filter: Parameters<typeof filterPeople>[2]["filter"],
    query = "",
  ) => filterPeople(PEOPLE, GROUPS, { filter, query }).map((m) => m.id);

  it("applies each filter, keeping the list's order", () => {
    expect(names("all")).toEqual(["root", "pilot", "new", "gone"]);
    expect(names("active")).toEqual(["root", "pilot", "new"]);
    expect(names("admins")).toEqual(["root"]);
    expect(names("nogroup")).toEqual(["new"]);
    expect(names("disabled")).toEqual(["gone"]);
  });

  it("searches name, email and group names without regard to case", () => {
    expect(names("all", "  JORDAN ")).toEqual(["pilot"]);
    expect(names("all", "new@example")).toEqual(["new"]);
    expect(names("all", "pilots")).toEqual(["pilot"]);
    expect(names("disabled", "jordan")).toEqual([]);
  });

  it("counts what each filter shows", () => {
    expect(peopleFilterCounts(PEOPLE, GROUPS)).toEqual({
      all: 4,
      active: 3,
      admins: 1,
      nogroup: 1,
      disabled: 1,
    });
  });
});

describe("groups", () => {
  it("lists a group's active members, and the groups with none", () => {
    const people = [
      ...PEOPLE,
      member("off", { active: false, groupIds: ["mechanics"] }),
    ];
    expect(activeGroupMembers(GROUPS[0], people).map((m) => m.id)).toEqual([
      "pilot",
    ]);
    expect(unusedGroups(GROUPS, people).map((g) => g.id)).toEqual([
      "mechanics",
    ]);
  });

  it("names a group's aircraft that are still in its program", () => {
    const fleet = [
      { uuid: "a2", programUuid: PROGRAM, registration: "N2" },
      { uuid: "a1", programUuid: "elsewhere", registration: "N1" },
      { uuid: "a3", programUuid: PROGRAM, registration: "N3" },
    ];
    const listed = group("g", { aircraftIds: ["a3", "a1", "a2"] });
    expect(groupAircraftNames(listed, fleet)).toEqual(["N2", "N3"]);
    expect(groupAircraftNames(GROUPS[0], fleet)).toEqual([]);
  });
});

describe("aircraftAccess", () => {
  const groups = [
    ...GROUPS,
    group("managers", { programAdmin: true }),
    group("owners", { owner: true }),
    group("foreign", {
      programUuid: "elsewhere",
      permissions: ["read", "flight"],
    }),
    group("unreadable", { permissions: ["flight"] }),
  ];
  const people = [
    member("pilot", { groupIds: ["pilots", "mechanics"] }),
    member("boss", { groupIds: ["managers"] }),
    member("owner", { groupIds: ["owners"] }),
    member("visitor", { groupIds: ["foreign", "unreadable"] }),
    member("off", { active: false, groupIds: ["pilots"] }),
  ];
  const access = (uuid: string) =>
    aircraftAccess({ uuid, programUuid: PROGRAM }, groups, people);

  it("counts each active person once, through the groups that reach it", () => {
    expect(access("a1")).toMatchObject({ see: 2, fly: 2, maintain: 2 });
    expect(access("a1").groups.map((g) => g.id)).toEqual([
      "pilots",
      "mechanics",
      "managers",
    ]);
  });

  it("does not count owner or board members as seeing records", () => {
    const covering = [
      ...groups,
      group("a3-owners", { owner: true, aircraftIds: ["a3"] }),
      group("board", { board: true }),
      group("a3-pilots", { aircraftIds: ["a3"], permissions: ["read"] }),
    ];
    const reduced = [
      member("owner", { groupIds: ["a3-owners"] }),
      member("director", { groupIds: ["board", "a3-owners"] }),
      // An ordinary group as well gives the workspace, where the owner
      // group's aircraft are records too.
      member("both", { groupIds: ["a3-owners", "mechanics"] }),
    ];
    const a3 = aircraftAccess(
      { uuid: "a3", programUuid: PROGRAM },
      covering,
      reduced,
    );
    expect(a3.see).toBe(1);
    expect(a3.groups.map((g) => g.id)).toContain("a3-owners");
  });

  it("counts a system administrator in an owner group as seeing records", () => {
    const covering = [
      ...groups,
      group("a3-owners", { owner: true, aircraftIds: ["a3"] }),
    ];
    const people = [
      member("admin", { isAdmin: true, groupIds: ["a3-owners"] }),
      member("owner", { groupIds: ["a3-owners"] }),
    ];
    const a3 = aircraftAccess(
      { uuid: "a3", programUuid: PROGRAM },
      covering,
      people,
    );
    expect(a3.see).toBe(1);
  });

  it("leaves out groups limited to other aircraft, and unnamed owner groups", () => {
    expect(access("a2")).toMatchObject({ see: 2, fly: 2, maintain: 1 });
    expect(access("a2").groups.map((g) => g.id)).toEqual([
      "pilots",
      "managers",
    ]);
  });
});
