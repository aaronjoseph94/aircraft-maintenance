/**
 * Responsibility: The server's records time zone and its "today": the
 *   newest stored version, else the deployment's RECORDS_TIME_ZONE, else US
 *   Eastern.
 * Layer: Server. Convex helpers reading one versions row and the
 *   environment; no network.
 * Dependencies: ./settingVersions, src/domain/recordsTimeZone,
 *   src/domain/settingVersions.
 *
 * Work-order numbering and alerts read this zone, so a damaged stored row
 * never throws: it is logged and the deployment's zone used until the next
 * save, which replaces the whole value, repairs it.
 */
import { latestVersion } from "./settingVersions";
import {
  DEFAULT_RECORDS_TIME_ZONE,
  dateInZone,
  midnightInZone,
  recordsTimeZonePayloadSchema,
} from "../src/domain/recordsTimeZone";
import { readPayload } from "../src/domain/settingVersions";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/** The deployment's records time zone, and why it is the one in force. */
export interface EnvironmentZone {
  zone: string;
  source: "environment" | "default";
  /** Why the default applies: RECORDS_TIME_ZONE is unset, or not a zone. */
  problem?: "unset" | "invalid";
}

/**
 * The zone RECORDS_TIME_ZONE names, accepted as Intl accepts it, so a
 * deployment set to "US/Central" or a lower-case name keeps its dates even
 * though the stored setting would refuse that name.
 *
 * @returns The variable's zone, or the default with the problem; an invalid
 *   name is logged, an unset one is not.
 */
export function environmentZone(): EnvironmentZone {
  const configured = process.env.RECORDS_TIME_ZONE;
  if (!configured)
    return {
      zone: DEFAULT_RECORDS_TIME_ZONE,
      source: "default",
      problem: "unset",
    };
  if (intlKnows(configured)) return { zone: configured, source: "environment" };
  console.error(
    "RECORDS_TIME_ZONE is not an IANA time zone; using",
    DEFAULT_RECORDS_TIME_ZONE,
  );
  return {
    zone: DEFAULT_RECORDS_TIME_ZONE,
    source: "default",
    problem: "invalid",
  };
}

/**
 * The records time zone in force: the newest stored version's zone, else
 * {@link environmentZone}'s.
 *
 * @param ctx - Query or mutation context; reads one versions row.
 * @returns An IANA zone name Intl accepts. A stored row that is damaged, or
 *   names a zone this runtime does not know, is logged by setting and
 *   version only and the environment's zone returned.
 */
export async function recordsZone(
  ctx: QueryCtx | MutationCtx,
): Promise<string> {
  const read = readPayload(
    "recordsTimeZone",
    await latestVersion(ctx, "recordsTimeZone"),
    recordsTimeZonePayloadSchema,
  );
  if (read.state === "read") return read.value.timeZone;
  // The message names the setting and version only, never the payload.
  if (read.state === "damaged") console.error(read.error.message);
  return environmentZone().zone;
}

/**
 * The records date: the calendar date in {@link recordsZone} at a moment.
 *
 * @param ctx - Query or mutation context.
 * @param now - The moment (epoch ms).
 * @returns The date as YYYY-MM-DD.
 */
export async function recordsDate(
  ctx: QueryCtx | MutationCtx,
  now: number,
): Promise<string> {
  return dateInZone(await recordsZone(ctx), now);
}

/**
 * The first moment of a records date in {@link recordsZone}.
 *
 * @param ctx - Query or mutation context.
 * @param date - The date as YYYY-MM-DD.
 * @returns Epoch ms of its midnight, or of the jump where the clocks skip
 *   midnight.
 */
export async function recordsMidnight(
  ctx: QueryCtx | MutationCtx,
  date: string,
): Promise<number> {
  return midnightInZone(await recordsZone(ctx), date);
}

function intlKnows(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch (error) {
    // Intl throws a RangeError for a name it does not know; anything else is
    // a fault to surface.
    if (!(error instanceof RangeError)) throw error;
    return false;
  }
}
