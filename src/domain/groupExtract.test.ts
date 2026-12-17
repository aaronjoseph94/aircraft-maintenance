/**
 * Responsibility: Pins that the group extract lists a retired board group as
 *   granting nothing and leaves other groups as stored.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/groupExtract.ts, tests/fixtures/retiredBoardGroups.
 */
import { describe, expect, it } from "vitest";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardGroup,
} from "../../tests/fixtures/retiredBoardGroups";
import { groupExtractRows } from "./groupExtract";
import type { Group } from "./model";

const PILOTS: Group = {
  id: "pilots",
  name: "Pilots",
  programUuid: "p",
  aircraftIds: [],
  permissions: ["read", "flight"],
};

describe("groupExtractRows", () => {
  it.each(RETIRED_BOARD_KINDS)(
    "writes retired board group %s with no permissions, aircraft or flags",
    (kind) => {
      const retired = retiredBoardGroup(kind, "p", "aircraft-a");
      const [row] = groupExtractRows([retired]);
      expect(row).toEqual({
        id: retired.id,
        name: retired.name,
        programUuid: "p",
        aircraftIds: [],
        permissions: [],
        note: "Retired board group: no access",
      });
    },
  );

  it("leaves an ordinary group as stored", () => {
    expect(groupExtractRows([PILOTS])).toEqual([PILOTS]);
  });
});
