/**
 * Responsibility: Sets the records time zone for tests: stores versions in
 *   a convex-test deployment the way the app's saves do, and puts records
 *   settings in a snapshot's cached profile.
 * Layer: Test. Fixture for convex-test and unit suites; never shipped.
 * Dependencies: convex-test, convex/schema.ts, convex/settingVersions.ts,
 *   convex/recordsZone.ts, convex/_generated, src/domain (model,
 *   recordsSettings, recordsTimeZone, settingVersions),
 *   ./organizationMaximums.
 */
import type { TestConvex } from "convex-test";
import type schema from "../../convex/schema";
import type { Id } from "../../convex/_generated/dataModel";
import { recordsZoneState } from "../../convex/recordsZone";
import { appendVersion, latestVersion } from "../../convex/settingVersions";
import type { Snapshot } from "../../src/domain/model";
import {
  MAX_LISTED_SETTING_CHANGES,
  type RecordsSettings,
} from "../../src/domain/recordsSettings";
import { SETTING_REASON_MAX_LENGTH } from "../../src/domain/settingVersions";
import { recordsTimeZonePayloadSchema } from "../../src/domain/recordsTimeZone";
import { MAX_NAME, WIDE_NAME } from "./organizationMaximums";

/** Who saved a version and what it records, beyond the zone itself. */
export interface ZoneRowOptions {
  /** Defaults to false for the system's adoption, true for a person's save. */
  confirmed?: boolean;
  /** Defaults to "system". */
  savedBy?: Id<"users"> | "system";
  /** Defaults, for a person's save, to the zone in force before it. */
  previousTimeZone?: string;
}

/**
 * Appends the next records-time-zone version, with its audit row, through
 * `appendVersion`. The version is stamped with the current (or pinned) clock.
 * A person's save is recorded as the app's does: from the zone in force, as
 * "recordsTimeZone.confirmed" when the zone is unchanged, else ".changed".
 * The system's is ".adopted".
 *
 * @param t - The convex-test deployment.
 * @param timeZone - The zone to store; it must pass the payload schema.
 * @param options - The saver, confirmation and previous zone.
 * @throws {z.ZodError} For a zone the payload schema refuses; store such a
 *   row with a raw insert instead.
 */
export async function insertZoneRow(
  t: TestConvex<typeof schema>,
  timeZone: string,
  options: ZoneRowOptions = {},
): Promise<void> {
  const savedBy = options.savedBy ?? "system";
  const bySystem = savedBy === "system";
  await t.run(async (ctx) => {
    const current = await latestVersion(ctx, "recordsTimeZone");
    const previousTimeZone = bySystem
      ? options.previousTimeZone
      : (options.previousTimeZone ?? (await recordsZoneState(ctx)).zone);
    await appendVersion(ctx, "recordsTimeZone", {
      expectedVersion: current?.version ?? 0,
      savedBy,
      schema: recordsTimeZonePayloadSchema,
      payload: {
        timeZone,
        confirmed: options.confirmed ?? !bySystem,
        previousTimeZone,
      },
      action: zoneAction(bySystem, previousTimeZone === timeZone),
    });
  });
}

/**
 * A snapshot whose cached profile carries these records settings, as one the
 * server sent would.
 *
 * @param s - The snapshot; not changed.
 * @param records - The records settings to carry.
 * @returns A copy with `installProfile.records` set, other fields kept.
 */
export function withRecords(s: Snapshot, records: RecordsSettings): Snapshot {
  return { ...s, installProfile: { ...s.installProfile, records } };
}

/**
 * The longest zone notes a profile can make: the widest zone label
 * (Australia/Eucla), unconfirmed, with a full list of changes, each by a
 * 60-character name with a reason at the length limit, and more in the change
 * log. The newest change has no spaces to wrap at: the widest name and a
 * reason of one 500-letter word. Exports pin that their notes print whole and
 * apart at this maximum.
 */
export const MAX_RECORDS: RecordsSettings = {
  timeZone: {
    zone: "Australia/Eucla",
    source: "stored",
    confirmed: false,
    damaged: false,
    changes: Array.from({ length: MAX_LISTED_SETTING_CHANGES }, (_, i) => ({
      kind: "changed",
      from: "America/Argentina/Rio_Gallegos",
      to: "Australia/Eucla",
      at: Date.UTC(2026, 10, 30) - i * 60_000,
      by: i === 0 ? WIDE_NAME : MAX_NAME,
      reason:
        i === 0
          ? "W".repeat(SETTING_REASON_MAX_LENGTH)
          : `Change ${i + 1} `.padEnd(SETTING_REASON_MAX_LENGTH, "wide W "),
    })),
    moreChanges: true,
  },
};

function zoneAction(
  bySystem: boolean,
  unchanged: boolean,
): `recordsTimeZone.${string}` {
  if (bySystem) return "recordsTimeZone.adopted";
  return unchanged ? "recordsTimeZone.confirmed" : "recordsTimeZone.changed";
}
