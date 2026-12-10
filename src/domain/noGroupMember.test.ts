/**
 * Responsibility: Pins what a member who holds no permission group reads and
 *   may do in a Flight Program that has records: nothing, from every domain
 *   helper that decides access.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: tests/fixtures (fullProgram, menuRoles), src/domain.
 *
 * Characterizes current behaviour. A retired board group grants nothing
 * (ADR-0026), so its only member must get these same answers; the suite that
 * checks it compares against this one.
 */
import { describe, expect, it } from "vitest";
import {
  FULL_PROGRAM,
  fullProgram,
  memberFacts,
  readAs,
  recordCounts,
} from "../../tests/fixtures/fullProgram";
import type { Group } from "./model";
import { REACHABLE_SCREENS } from "../../tests/fixtures/menuRoles";

const NOTHING = {
  aircraft: 0,
  flights: 0,
  inspections: 0,
  discrepancies: 0,
  workOrders: 0,
  audit: 0,
  costs: 0,
  stock: 0,
  airworthiness: 0,
  positions: 0,
  tracking: 0,
};

const READERS: Group = {
  id: "readers",
  name: "Readers",
  programUuid: FULL_PROGRAM,
  aircraftIds: [],
  permissions: ["read", "tracking"],
};

describe("a member with no group", () => {
  it("is tested against a program that has something of every kind to withhold", () => {
    const counts = recordCounts(fullProgram());
    for (const [kind, count] of Object.entries(counts))
      expect(count, kind).toBeGreaterThan(0);
  });

  it("has no program, permission, aircraft action or record", () => {
    expect(memberFacts(readAs([]))).toEqual({
      programIds: [],
      activeProgram: undefined,
      programPermissions: [],
      canDo: [],
      scoped: NOTHING,
      menuPaths: REACHABLE_SCREENS.noGroup,
      isOwnerView: false,
      wantsAlertEmails: false,
      wantsUrgentAlertEmails: false,
      fleetVisible: [],
    });
  });

  it("is told apart from a reader and a program administrator by every fact the suites compare", () => {
    const reader = memberFacts(readAs([READERS]));
    expect(reader.programIds).toEqual([FULL_PROGRAM]);
    expect(reader.activeProgram).toBe(FULL_PROGRAM);
    expect(reader.programPermissions).toEqual(["read", "tracking"]);
    expect(reader.canDo).not.toEqual([]);
    expect(reader.scoped.aircraft).toBeGreaterThan(0);
    expect(reader.scoped.positions).toBe(1);
    expect(reader.fleetVisible).not.toEqual([]);
    const administrator = memberFacts(
      readAs([{ ...READERS, programAdmin: true }]),
    );
    expect(administrator.wantsAlertEmails).toBe(true);
    expect(administrator.wantsUrgentAlertEmails).toBe(true);
  });
});
