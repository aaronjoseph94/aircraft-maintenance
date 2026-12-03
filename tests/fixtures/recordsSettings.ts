/**
 * Responsibility: Stores records-time-zone versions in a convex-test
 *   deployment the way the app's saves do, for suites that set the zone.
 * Layer: Test. Fixture for convex-test suites; never shipped in the build.
 * Dependencies: convex-test, convex/schema.ts, convex/settingVersions.ts,
 *   convex/recordsZone.ts, src/domain/recordsTimeZone.ts, convex/_generated.
 */
import type { TestConvex } from "convex-test";
import type schema from "../../convex/schema";
import type { Id } from "../../convex/_generated/dataModel";
import { recordsZoneState } from "../../convex/recordsZone";
import { appendVersion, latestVersion } from "../../convex/settingVersions";
import { recordsTimeZonePayloadSchema } from "../../src/domain/recordsTimeZone";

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

function zoneAction(
  bySystem: boolean,
  unchanged: boolean,
): `recordsTimeZone.${string}` {
  if (bySystem) return "recordsTimeZone.adopted";
  return unchanged ? "recordsTimeZone.confirmed" : "recordsTimeZone.changed";
}
