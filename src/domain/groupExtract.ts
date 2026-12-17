/**
 * Responsibility: Turns permission groups into the rows of the spreadsheet
 *   extract, writing a retired board group as granting nothing.
 * Layer: Domain. Pure function; no I/O, no React.
 * Dependencies: src/domain/model.ts (Group, RETIRED_BOARD_LABEL).
 */
import { RETIRED_BOARD_LABEL, type Group } from "./model";

/** A retired board group's row: what it is, and nothing it stores. */
export type RetiredGroupExtractRow = {
  id: string;
  name: string;
  programUuid: string | undefined;
  aircraftIds: never[];
  permissions: never[];
  note: string;
};

/** One group as the extract's row holds it. */
export type GroupExtractRow = Group | RetiredGroupExtractRow;

/**
 * The extract's rows for a list of groups. A stored board group grants
 * nothing (ADR-0026), so its row carries no permissions, no aircraft and no
 * administrator, owner or board flag, and a `note` that says what it is;
 * anyone filtering the file for administrator groups would otherwise find it.
 *
 * @param groups - The groups, in the order the extract lists them.
 * @returns One row per group, in the same order.
 */
export function groupExtractRows(groups: readonly Group[]): GroupExtractRow[] {
  return groups.map((g) =>
    g.board
      ? {
          id: g.id,
          name: g.name,
          programUuid: g.programUuid,
          aircraftIds: [],
          permissions: [],
          note: RETIRED_BOARD_LABEL,
        }
      : { ...g },
  );
}
