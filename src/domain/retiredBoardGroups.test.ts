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
import { readsProgram, type Group, type Member } from "./model";
import { scopedSnapshot } from "./programs";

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

// A retired group's holders are not program members, but the program's own
// administrators must still see who holds it, to delete it. Name and status
// only: the email stays blank.
describe("who a program administrator sees holding a retired board group", () => {
  const OTHER_PROGRAM = "other-program";
  const aircraft = fullProgram().aircraft[0].uuid;
  const administrators = (programUuid: string): Group => ({
    id: `admins-${programUuid}`,
    name: "Administrators",
    programUuid,
    aircraftIds: [],
    permissions: ["read"],
    programAdmin: true,
  });
  const HOLDER: Member = {
    id: "holder-1",
    name: "Pat Holder",
    email: "pat@example.test",
    isAdmin: false,
    active: true,
    groupIds: [],
  };
  const holderOf = (
    kind: (typeof RETIRED_BOARD_KINDS)[number],
    programUuid: string,
    viewerProgram: string,
  ) => {
    const s = readAs([administrators(viewerProgram)], {
      activeProgramUuid: viewerProgram,
    });
    const retired = retiredBoardGroup(kind, programUuid, aircraft);
    const holder: Member = { ...HOLDER, groupIds: [retired.id] };
    s.members.push(holder);
    s.groups.push(retired);
    return { seen: scopedSnapshot(s), holder, retired };
  };

  it.each(RETIRED_BOARD_KINDS)(
    "lists the holder of %s to the program's administrator, by name and without an email",
    (kind) => {
      const { seen, holder, retired } = holderOf(
        kind,
        FULL_PROGRAM,
        FULL_PROGRAM,
      );
      const listed = seen.members.find((m) => m.id === holder.id);
      expect(listed?.name).toBe(holder.name);
      expect(listed?.email).toBe("");
      expect(listed?.groupIds).toEqual([retired.id]);
      expect(listed?.availableAsPilot).toBe(false);
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "does not list the holder of %s to an administrator of another program",
    (kind) => {
      const { seen, holder, retired } = holderOf(
        kind,
        FULL_PROGRAM,
        OTHER_PROGRAM,
      );
      expect(seen.members.map((m) => m.id)).not.toContain(holder.id);
      expect(seen.groups.map((g) => g.id)).not.toContain(retired.id);
    },
  );

  it("does not list the holder to an ordinary member of the program", () => {
    const s = readAs([
      {
        id: "readers",
        name: "Readers",
        programUuid: FULL_PROGRAM,
        aircraftIds: [],
        permissions: ["read"],
      },
    ]);
    const retired = retiredBoardGroup("B1", FULL_PROGRAM, aircraft);
    s.groups.push(retired);
    s.members.push({ ...HOLDER, groupIds: [retired.id] });
    expect(scopedSnapshot(s).members.map((m) => m.id)).not.toContain(HOLDER.id);
  });

  // Only a retired group's holders are added to the list: a group that merely
  // lacks read is not a reason to name its holders to the program's administrator.
  it("does not list the holder of an ordinary group that lacks read", () => {
    const s = readAs([administrators(FULL_PROGRAM)]);
    const noRead: Group = {
      id: "no-read",
      name: "Flyers",
      programUuid: FULL_PROGRAM,
      aircraftIds: [],
      permissions: ["flight"],
    };
    s.groups.push(noRead);
    s.members.push({ ...HOLDER, groupIds: [noRead.id] });
    expect(scopedSnapshot(s).members.map((m) => m.id)).not.toContain(HOLDER.id);
  });

  it("does not list a holder of a retired group who is disabled", () => {
    const { seen, holder } = holderOf("B1", FULL_PROGRAM, FULL_PROGRAM);
    const s = readAs([administrators(FULL_PROGRAM)]);
    const retired = retiredBoardGroup("B1", FULL_PROGRAM, aircraft);
    s.groups.push(retired);
    s.members.push({ ...HOLDER, groupIds: [retired.id], active: false });
    expect(scopedSnapshot(s).members.map((m) => m.id)).not.toContain(holder.id);
    expect(seen.members.map((m) => m.id)).toContain(holder.id);
  });
});
