/**
 * Responsibility: Pins `readsProgram`, the one test every read-access check
 *   goes through, and that a retired board group (ADR-0026) changes no
 *   answer of any domain helper: alone it gives what no group gives, beside
 *   an owner or an ordinary group it adds nothing.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/model.ts, tests/fixtures (retiredBoardGroups,
 *   fullProgram).
 */
import { describe, expect, it } from "vitest";
import {
  FULL_PROGRAM,
  fullProgram,
  memberFacts,
  readAs,
} from "../../tests/fixtures/fullProgram";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardGroup,
} from "../../tests/fixtures/retiredBoardGroups";
import { readsProgram, type Group } from "./model";

const PROGRAM = "program-a";
const AIRCRAFT = "aircraft-a";

describe("readsProgram", () => {
  it("is true for a group that holds read", () => {
    expect(readsProgram({ permissions: ["read"] })).toBe(true);
    expect(
      readsProgram({ permissions: ["flight", "read"], board: false }),
    ).toBe(true);
  });

  it.each(RETIRED_BOARD_KINDS)(
    "is false for the retired board group %s, whatever it stores",
    (kind) => {
      expect(readsProgram(retiredBoardGroup(kind, PROGRAM, AIRCRAFT))).toBe(
        false,
      );
    },
  );

  it("is false for a board group that stores no permission", () => {
    expect(readsProgram({ board: true, permissions: [] })).toBe(false);
  });

  it("is false for a group without read, as every permission starts there", () => {
    expect(readsProgram({ permissions: ["flight", "maintenance"] })).toBe(
      false,
    );
    expect(readsProgram({ permissions: [] })).toBe(false);
  });
});

describe("a retired board group in a program that has records", () => {
  const aircraft = fullProgram().aircraft[0].uuid;
  const retired = (kind: (typeof RETIRED_BOARD_KINDS)[number]) =>
    retiredBoardGroup(kind, FULL_PROGRAM, aircraft);
  const owner: Group = {
    id: "owners",
    name: "Owners",
    programUuid: FULL_PROGRAM,
    aircraftIds: [aircraft],
    permissions: ["read"],
    owner: true,
  };
  const reader: Group = {
    id: "readers",
    name: "Readers",
    programUuid: FULL_PROGRAM,
    aircraftIds: [],
    permissions: ["read", "flight", "tracking"],
  };

  it.each(RETIRED_BOARD_KINDS)(
    "gives its only member, %s, every answer a member with no group gets",
    (kind) => {
      expect(memberFacts(readAs([retired(kind)]))).toEqual(
        memberFacts(readAs([])),
      );
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "adds nothing to an owner group, %s beside it",
    (kind) => {
      const alone = memberFacts(readAs([owner]));
      expect(alone.isOwnerView).toBe(true);
      expect(memberFacts(readAs([owner, retired(kind)]))).toEqual(alone);
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "adds nothing to an ordinary group, %s beside it",
    (kind) => {
      const alone = memberFacts(readAs([reader]));
      expect(alone.programIds).toEqual([FULL_PROGRAM]);
      expect(memberFacts(readAs([reader, retired(kind)]))).toEqual(alone);
    },
  );
});
