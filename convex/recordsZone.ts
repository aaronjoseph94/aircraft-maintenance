/**
 * Responsibility: The server's records time zone and its "today": the
 *   newest stored version, else the deployment's RECORDS_TIME_ZONE, else US
 *   Eastern.
 * Layer: Server. Convex helpers reading one versions row and the
 *   environment; no network.
 * Dependencies: ./_generated/server, ./settingVersions, src/domain
 *   (recordsSettings, recordsTimeZone, settingVersions).
 *
 * Work-order numbering and alerts read this zone, so a damaged stored row
 * never throws: it is logged and the deployment's zone used until the next
 * save, which replaces the whole value, repairs it.
 */
import { latestVersion, reportDamagedSetting } from "./settingVersions";
import {
  DEFAULT_RECORDS_TIME_ZONE,
  dateInZone,
  midnightInZone,
  recordsTimeZonePayloadSchema,
  resolvedZone,
} from "../src/domain/recordsTimeZone";
import type { ZoneSource } from "../src/domain/recordsSettings";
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
  if (resolvedZone(configured) !== undefined)
    return { zone: configured, source: "environment" };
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
 * The records time zone in force and where it comes from: the one state the
 * server's dates, the install profile and Settings all read, so they never
 * name different zones.
 */
export interface RecordsZoneState {
  /** An IANA zone name Intl accepts. */
  zone: string;
  source: ZoneSource;
  /** Whether a stored version confirmed the zone; false for any fallback. */
  confirmed: boolean;
  /** The newest stored version cannot be read; saving a zone repairs it. */
  damaged: boolean;
}

/**
 * The records time zone in force: the newest stored version's zone, else
 * {@link environmentZone}'s.
 *
 * @param ctx - Query or mutation context; reads one versions row.
 * @returns The state. A stored version that is damaged, or names a zone this
 *   runtime does not know, gives `damaged: true` with the environment's zone;
 *   it is logged by setting and version only, once per server isolate.
 */
export async function recordsZoneState(
  ctx: QueryCtx | MutationCtx,
): Promise<RecordsZoneState> {
  const row = await latestVersion(ctx, "recordsTimeZone");
  const read = readPayload(
    "recordsTimeZone",
    row,
    recordsTimeZonePayloadSchema,
  );
  if (read.state === "read") {
    const { timeZone, confirmed } = read.value;
    return { zone: timeZone, source: "stored", confirmed, damaged: false };
  }
  if (read.state === "damaged" && row)
    reportDamagedSetting("recordsTimeZone", row);
  const environment = environmentZone();
  return {
    zone: environment.zone,
    source: environment.source === "environment" ? "deployment" : "default",
    confirmed: false,
    damaged: read.state === "damaged",
  };
}

/**
 * The zone of {@link recordsZoneState}.
 *
 * @param ctx - Query or mutation context; reads one versions row.
 * @returns An IANA zone name Intl accepts.
 */
export async function recordsZone(
  ctx: QueryCtx | MutationCtx,
): Promise<string> {
  return (await recordsZoneState(ctx)).zone;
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
