/**
 * Responsibility: Pins `readsProgram`, the one test every read-access check
 *   goes through, and what it makes of a retired board group.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/model.ts, tests/fixtures/retiredBoardGroups.ts.
 */
import { describe, expect, it } from "vitest";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardGroup,
} from "../../tests/fixtures/retiredBoardGroups";
import { readsProgram } from "./model";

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
