/**
 * Responsibility: Pins the account-administration rules: the groups a new
 *   member gets, the Observers fallback, the groups that replace a member's
 *   access, group saves (a retired board group is deleted, never edited or
 *   made), account details and the password-change refusals.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/accountRules.ts, ./model (types), ./rejection,
 *   tests/fixtures/retiredBoardGroups.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardGroup,
} from "../../tests/fixtures/retiredBoardGroups";
import {
  assertAccessGroups,
  assertAccountAdministrator,
  assertGrantsRead,
  assertKnownGroups,
  assertNotBoardGroup,
  assertProgramGroups,
  CURRENT_PASSWORD_WRONG,
  DEMO_HAS_NO_PASSWORDS,
  EMAIL_MAX_LENGTH,
  grantsRead,
  isProgramMember,
  normalizeAccount,
  normalizeGroup,
  observersGroup,
  PASSWORD_UNCHANGED,
  programGroupIds,
  SIGN_IN_PAUSED,
  type GroupInput,
} from "./accountRules";
import type { Group } from "./model";
import { Rejection } from "./rejection";

const PROGRAM = "program";
const group = (id: string, fields: Partial<Group> = {}): Group => ({
  id,
  programUuid: PROGRAM,
  name: id,
  aircraftIds: [],
  permissions: ["read"],
  ...fields,
});
const OBSERVERS = group("observers", { name: "Observers" });
const MECHANICS = group("mechanics", { permissions: ["read", "maintenance"] });
const WRITERS = group("writers", { permissions: ["flight"] });
const ELSEWHERE = group("elsewhere", { programUuid: "other" });
const GROUPS = [OBSERVERS, MECHANICS, WRITERS, ELSEWHERE];

function refusalOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected a refusal.");
}
function expectRejection(run: () => unknown, message: string) {
  const error = refusalOf(run);
  expect(error).toBeInstanceOf(Rejection);
  expect(error).toEqual(new Error(message));
}

describe("programGroupIds", () => {
  it("keeps chosen groups that grant read access, without repeats", () => {
    const chosen = ["mechanics", "writers", "mechanics"];
    expect(programGroupIds(GROUPS, PROGRAM, chosen)).toEqual([
      "mechanics",
      "writers",
    ]);
  });

  it("adds Observers when no chosen group grants read access", () => {
    expect(programGroupIds(GROUPS, PROGRAM, [])).toEqual(["observers"]);
    expect(programGroupIds(GROUPS, PROGRAM, ["writers"])).toEqual([
      "writers",
      "observers",
    ]);
  });

  it("refuses groups outside the program", () => {
    for (const id of ["elsewhere", "missing"])
      expectRejection(
        () => programGroupIds(GROUPS, PROGRAM, ["mechanics", id]),
        "Users can only be assigned groups in this Flight Program.",
      );
  });

  it("refuses when the program has no Observers group to fall back to", () => {
    expectRejection(
      () => programGroupIds([MECHANICS, WRITERS], PROGRAM, ["writers"]),
      "Select a permission group; Observers read-only access is unavailable.",
    );
  });
});

describe("observersGroup", () => {
  it("matches the default read-only group by name and exact shape", () => {
    expect(observersGroup(GROUPS, PROGRAM)).toBe(OBSERVERS);
    expect(observersGroup(GROUPS, "other")).toBeUndefined();
    const lookalikes: Partial<Group>[] = [
      { name: "Observers (old)" },
      { programAdmin: true },
      { aircraftIds: ["aircraft"] },
      { permissions: ["read", "flight"] },
      { permissions: ["flight"] },
    ];
    for (const fields of lookalikes)
      expect(observersGroup([{ ...OBSERVERS, ...fields }], PROGRAM)).toBe(
        undefined,
      );
  });

  it("never takes a retired board group named Observers for it", () => {
    const retired = retiredBoardGroup("B4", PROGRAM, "aircraft");
    expect(retired.name).toBe("Observers");
    expect(observersGroup([retired, OBSERVERS], PROGRAM)).toBe(OBSERVERS);
    expect(observersGroup([retired], PROGRAM)).toBeUndefined();
  });
});

describe("isProgramMember", () => {
  it("is true through any group of the program, even without read", () => {
    expect(isProgramMember(GROUPS, ["elsewhere", "writers"], PROGRAM)).toBe(
      true,
    );
    expect(isProgramMember(GROUPS, ["elsewhere", "unknown"], PROGRAM)).toBe(
      false,
    );
    expect(isProgramMember(GROUPS, [], PROGRAM)).toBe(false);
  });
});

describe("grantsRead", () => {
  it("is true when any of the groups grants read access", () => {
    expect(grantsRead(GROUPS, ["writers", "mechanics"])).toBe(true);
    expect(grantsRead(GROUPS, ["writers"])).toBe(false);
    expect(grantsRead(GROUPS, [])).toBe(false);
  });
});

describe("member access refusals", () => {
  it("refuses a group of another program, or an unknown one", () => {
    expect(() =>
      assertProgramGroups(GROUPS, PROGRAM, ["mechanics", "observers"]),
    ).not.toThrow();
    for (const id of ["elsewhere", "missing"])
      expectRejection(
        () => assertProgramGroups(GROUPS, PROGRAM, ["mechanics", id]),
        "Users can only be assigned groups in this Flight Program.",
      );
  });

  it("refuses groups without read access, none included, when adding", () => {
    expect(() =>
      assertGrantsRead(GROUPS, ["writers", "mechanics"]),
    ).not.toThrow();
    for (const ids of [["writers"], []])
      expectRejection(
        () => assertGrantsRead(GROUPS, ids),
        "Select a group with read access.",
      );
  });

  it("asks for a group, or removal, before read access when changing", () => {
    expect(() => assertAccessGroups(GROUPS, ["mechanics"])).not.toThrow();
    expectRejection(
      () => assertAccessGroups(GROUPS, []),
      "Select at least one permission group or remove program access.",
    );
    expectRejection(
      () => assertAccessGroups(GROUPS, ["writers"]),
      "Select a group with read access.",
    );
  });
});

describe("account administration refusals", () => {
  const user = { id: "u", name: "U", email: "", groupIds: [] };
  it("admits only an active system administrator", () => {
    assertAccountAdministrator({ ...user, active: true, isAdmin: true });
    for (const flags of [
      { active: false, isAdmin: true },
      { active: true, isAdmin: false },
    ])
      expectRejection(
        () => assertAccountAdministrator({ ...user, ...flags }),
        "Administrator permission required.",
      );
  });

  it("refuses a group id no group has, in any program", () => {
    assertKnownGroups(GROUPS, ["elsewhere", "observers"]);
    expectRejection(
      () => assertKnownGroups(GROUPS, ["observers", "gone"]),
      "Group not found.",
    );
  });
});

describe("normalizeGroup", () => {
  const input = (fields: Partial<GroupInput> = {}): GroupInput => ({
    programUuid: PROGRAM,
    name: "  Line crew  ",
    aircraftIds: ["a1", "a2", "a1"],
    permissions: ["read", "flight", "read"],
    ...fields,
  });

  it("trims the name, drops repeats and defaults the flags to false", () => {
    expect(normalizeGroup(input(), undefined)).toEqual({
      programUuid: PROGRAM,
      programAdmin: false,
      owner: false,
      name: "Line crew",
      aircraftIds: ["a1", "a2"],
      permissions: ["read", "flight"],
    });
  });

  it("never writes a board flag, whatever the input says but true", () => {
    for (const board of [undefined, false])
      expect(normalizeGroup(input({ board }), undefined)).not.toHaveProperty(
        "board",
      );
  });

  it("gives no program to a group stored without one (#45 retired)", () => {
    const unscoped = group("legacy", { programUuid: undefined });
    expectRejection(
      () => normalizeGroup(input(), unscoped),
      "A permission group cannot be moved to another Flight Program.",
    );
  });

  it("measures the name after trimming, as it is stored", () => {
    const padded = (length: number) => ` ${"x".repeat(length)} `;
    const saved = normalizeGroup(input({ name: padded(100) }), undefined);
    expect(saved.name).toBe("x".repeat(100));
    expectRejection(
      () => normalizeGroup(input({ name: padded(101) }), undefined),
      "Group name is required.",
    );
  });

  // Characterizes current behaviour: no permissions at all is allowed.
  it("allows no permissions", () => {
    const none = normalizeGroup(input({ permissions: [] }), undefined);
    expect(none.permissions).toEqual([]);
  });

  it.each<[string, Partial<GroupInput>]>([
    ["Group name is required.", { name: "   " }],
    ["Group name is required.", { name: "x".repeat(101) }],
    [
      "Write permissions also require read access.",
      { permissions: ["flight"] },
    ],
    [
      "Aircraft owner groups are read-only: remove administrator and write permissions.",
      { owner: true },
    ],
    [
      "Choose the aircraft this group can access, or choose all aircraft in this program.",
      { aircraftIds: [] },
    ],
    ["Select a Flight Program for this group.", { programUuid: undefined }],
  ])("refuses with %j", (message, fields) => {
    expectRejection(() => normalizeGroup(input(fields), undefined), message);
  });

  it("checks the program before the name, and the name before the rest", () => {
    const moved = group("crew", { programUuid: "other" });
    const broken = input({ name: "", permissions: ["flight"] });
    expectRejection(
      () => normalizeGroup(broken, moved),
      "A permission group cannot be moved to another Flight Program.",
    );
    expectRejection(
      () => normalizeGroup(broken, undefined),
      "Group name is required.",
    );
  });
});

describe("a retired board group is deleted, never edited or made", () => {
  const RETIRED =
    "Board groups no longer grant access. Delete this group instead of editing it.";
  const NO_NEW = "Board groups are no longer available.";
  const input = (fields: Partial<GroupInput> = {}): GroupInput => ({
    programUuid: PROGRAM,
    name: "Board",
    aircraftIds: [],
    allAircraft: true,
    permissions: ["read"],
    ...fields,
  });
  const stored = (kind: (typeof RETIRED_BOARD_KINDS)[number]) =>
    retiredBoardGroup(kind, PROGRAM, "aircraft");

  it.each(RETIRED_BOARD_KINDS)(
    "refuses every edit of the stored group %s, whatever the input says",
    (kind) => {
      for (const board of [undefined, false, true])
        expectRejection(
          () => normalizeGroup(input({ board }), stored(kind)),
          RETIRED,
        );
    },
  );

  it("refuses a new group that says it is a board group", () => {
    expectRejection(
      () => normalizeGroup(input({ board: true }), undefined),
      NO_NEW,
    );
  });

  it("checks the program first, then this, before name and permissions", () => {
    const broken = input({ name: "", permissions: ["flight"], owner: true });
    expectRejection(
      () => normalizeGroup({ ...broken, programUuid: "other" }, stored("B2")),
      "A permission group cannot be moved to another Flight Program.",
    );
    expectRejection(() => normalizeGroup(broken, stored("B2")), RETIRED);
    expectRejection(
      () => normalizeGroup({ ...broken, board: true }, undefined),
      NO_NEW,
    );
  });

  it("is a refusal of the group alone: an ordinary group still saves", () => {
    const saved = normalizeGroup(input({ board: false }), group("crew"));
    expect(saved.name).toBe("Board");
    expect(saved).not.toHaveProperty("board");
  });

  it("answers for the stored group before the new one", () => {
    expect(() => assertNotBoardGroup({}, group("crew"))).not.toThrow();
    expectRejection(
      () => assertNotBoardGroup({ board: true }, stored("B1")),
      RETIRED,
    );
    expectRejection(
      () => assertNotBoardGroup({ board: true }, undefined),
      NO_NEW,
    );
  });
});

describe("normalizeAccount", () => {
  afterEach(() => vi.restoreAllMocks());

  it("trims and lower-cases the email and trims the name", () => {
    expect(normalizeAccount("  Pat@Example.ORG ", "  Pat Lee ")).toEqual({
      email: "pat@example.org",
      name: "Pat Lee",
    });
  });

  it("accepts an email of up to 254 characters after trimming, and refuses a longer one", () => {
    const domain = "@example.org";
    const longest = `${"a".repeat(EMAIL_MAX_LENGTH - domain.length)}${domain}`;
    expect(normalizeAccount(` ${longest} `, "Pat").email).toBe(longest);
    expectRejection(
      () => normalizeAccount(`a${longest}`, "Pat"),
      "A valid email and name are required.",
    );
  });

  // The email pattern backtracks quadratically, and the public setup claim
  // runs it for anyone, so the length bound must come first.
  it("never runs the email pattern on an email over the length bound", () => {
    const test = vi.spyOn(RegExp.prototype, "test");
    expectRejection(
      () => normalizeAccount(`a@${".".repeat(300)}@`, "Pat"),
      "A valid email and name are required.",
    );
    const lengths = test.mock.calls.map(([text]) => text.length);
    expect(lengths.filter((length) => length > EMAIL_MAX_LENGTH)).toEqual([]);
  });

  it("measures the name after trimming", () => {
    const name = ` ${"x".repeat(150)} `;
    expect(normalizeAccount("pat@example.org", name).name).toHaveLength(150);
  });

  it.each([
    ["pat@example", "Pat"],
    ["pat example@x.org", "Pat"],
    ["pat@example.org", "   "],
    ["pat@example.org", "x".repeat(151)],
  ])("refuses %j with %j", (email, name) => {
    expectRejection(
      () => normalizeAccount(email, name),
      "A valid email and name are required.",
    );
  });
});

describe("password-change refusals", () => {
  // The server and the demo throw these; people read them word for word.
  it("says each refusal in the words people are shown", () => {
    expect([
      CURRENT_PASSWORD_WRONG,
      PASSWORD_UNCHANGED,
      SIGN_IN_PAUSED,
      DEMO_HAS_NO_PASSWORDS,
    ]).toEqual([
      "Current password is incorrect.",
      "Choose a new password that differs from the current one.",
      "Too many tries pauses sign-in for a while.",
      "The local demo has no real accounts or passwords. Configure Convex to manage credentials.",
    ]);
  });
});
