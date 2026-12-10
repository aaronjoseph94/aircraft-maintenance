/**
 * Responsibility: The four shapes a stored retired board group can take, as
 *   rows the suites insert straight into a snapshot or the `groups` table
 *   (`saveGroup` refuses to create any of them).
 * Layer: Test. Fixture for vitest suites; never shipped in the build.
 * Dependencies: src/domain/model.ts (Group, permissionSchema).
 *
 * A retired board group grants nothing (ADR-0026), so each shape tries one
 * way a stored row could still grant something: its own read permission (B1),
 * program administration with every permission (B2), an owner flag that names
 * an aircraft (B3), and the name of the automatic Observers group (B4).
 */
import { permissionSchema, type Group } from "../../src/domain/model";

/** The four shapes, in the order the suites report them. */
export const RETIRED_BOARD_KINDS = ["B1", "B2", "B3", "B4"] as const;

/** One of {@link RETIRED_BOARD_KINDS}. */
export type RetiredBoardKind = (typeof RETIRED_BOARD_KINDS)[number];

// Must equal the name of the automatic group (OBSERVERS_GROUP_NAME in
// src/domain/accountRules.ts); the observers test fails if they drift apart,
// because it first proves an ordinary group of this name is found.
const OBSERVERS_NAME = "Observers";

/**
 * The stored fields of a retired board group; `id` is left to the suite.
 *
 * @param kind - Which shape.
 * @param programUuid - The Flight Program the row belongs to.
 * @param aircraftUuid - The aircraft B3 names as its own.
 * @returns A new object on each call; every shape has `board: true`.
 */
export function retiredBoardFields(
  kind: RetiredBoardKind,
  programUuid: string,
  aircraftUuid: string,
): Omit<Group, "id"> {
  const base = { programUuid, board: true, aircraftIds: [] as string[] };
  if (kind === "B1")
    return { ...base, name: "Board (read-only)", permissions: ["read"] };
  if (kind === "B2")
    return {
      ...base,
      name: "Board administrators",
      programAdmin: true,
      permissions: [...permissionSchema.options],
    };
  if (kind === "B3")
    return {
      ...base,
      name: "Board owners",
      owner: true,
      aircraftIds: [aircraftUuid],
      permissions: ["read"],
    };
  return { ...base, name: OBSERVERS_NAME, permissions: ["read"] };
}

/**
 * A retired board group as a snapshot holds it.
 *
 * @param kind - Which shape.
 * @param programUuid - The Flight Program the row belongs to.
 * @param aircraftUuid - The aircraft B3 names as its own.
 * @returns The group with the id `retired-` and the kind, such as
 *   `retired-B2`.
 */
export function retiredBoardGroup(
  kind: RetiredBoardKind,
  programUuid: string,
  aircraftUuid: string,
): Group {
  return {
    id: `retired-${kind}`,
    ...retiredBoardFields(kind, programUuid, aircraftUuid),
  };
}
