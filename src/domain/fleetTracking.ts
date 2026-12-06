/**
 * Responsibility: What the Flight tracking screen lists: a row per
 *   aircraft, the aircraft one refresh pays for, the row an address
 *   focuses, and which positions are recent.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ./model (types), ./navigation (menuPaths), ./programs,
 *   ./tracking, ./trackingAccess, ./trackingAdapter, ./trackingTypes.
 *
 * Only the active program's aircraft the user may track can be refreshed;
 * other programs' show their last stored position only (ADR-0021).
 */
import type { Snapshot } from "./model";
import { menuPaths } from "./navigation";
import { activeProgram } from "./programs";
import { MAX_REFRESH_AIRCRAFT, POSITION_CACHE_MS } from "./tracking";
import { fleetReport, trackingShown } from "./trackingAccess";
import { REPORT_CLOCK_SKEW_MS } from "./trackingAdapter";
import type {
  FleetPosition,
  FleetReport,
  RefreshResult,
} from "./trackingTypes";

/** One aircraft on the Flight tracking screen's list and map. */
export interface TrackedRow {
  /** Unique on the screen: the program and registration. */
  key: string;
  registration: string;
  model: string;
  program: string;
  position: FleetReport | null;
  /** Set for an aircraft of the active program; absent for another's. */
  aircraftUuid?: string;
  /** The user may pay for a fresh position of it. */
  refreshable: boolean;
  /** The user's menu has the Aircraft page, which lists this aircraft. */
  opensAircraft: boolean;
}

const AIRCRAFT_PATH = "/aircraft";
// Registrations are letters, digits and hyphens: N206MA, C-FABC, G-ABCD.
const REGISTRATION = /^[A-Z0-9-]{1,12}$/;

/**
 * The screen's rows: the active program's aircraft the user may track, and
 * with the fleet's positions every other aircraft too.
 *
 * @param s - The user's snapshot.
 * @param fleet - Every program's aircraft ("All aircraft"), or null
 *   for the active program's alone.
 * @returns The active program's trackable aircraft first, by registration,
 *   at the snapshot's positions; then the fleet's other aircraft in its
 *   order. A fleet row of the active program the user may not track keeps
 *   its id but cannot be refreshed.
 */
export function trackingRows(
  s: Snapshot,
  fleet: FleetPosition[] | null,
): TrackedRow[] {
  const opens = menuPaths(s).includes(AIRCRAFT_PATH);
  const own = ownRows(s, opens);
  if (!fleet) return own;
  const others = fleet
    .filter((f) => !own.some((row) => row.key === rowKey(f)))
    .map((f) => fleetRow(s, f, opens));
  return [...own, ...others];
}

/**
 * The aircraft one Refresh positions asks for: those the user may refresh,
 * never seen first, then the longest unseen, at most `MAX_REFRESH_AIRCRAFT`.
 *
 * @param rows - The screen's rows.
 * @returns Aircraft ids, in that order.
 */
export function refreshTargets(rows: TrackedRow[]): string[] {
  return rows
    .filter((row) => row.refreshable)
    .sort((a, b) => seenAt(a) - seenAt(b))
    .slice(0, MAX_REFRESH_AIRCRAFT)
    .flatMap((row) => (row.aircraftUuid ? [row.aircraftUuid] : []));
}

/**
 * The row an address's registration focuses.
 *
 * @param registration - As `readTrackingSearch` gives it.
 * @returns The first row with that registration (the active program's come
 *   first); undefined for none or an unknown one.
 */
export function focusedRow(
  rows: TrackedRow[],
  registration: string | undefined,
): TrackedRow | undefined {
  return registration
    ? rows.find((row) => row.registration.toUpperCase() === registration)
    : undefined;
}

/**
 * The Flight tracking screen's search: `?aircraft=<registration>`.
 *
 * @param search - The address's search, unvalidated.
 * @returns The registration in capitals; none when it is missing or not a
 *   registration's letters, digits and hyphens (at most 12).
 */
export function readTrackingSearch(search: Record<string, unknown>): {
  aircraft?: string;
} {
  const value = search.aircraft;
  if (typeof value !== "string") return {};
  const registration = value.trim().toUpperCase();
  return REGISTRATION.test(registration) ? { aircraft: registration } : {};
}

/**
 * The line a refreshed aircraft's row shows about its result.
 *
 * @returns "Updated." for a fresh position; "No live position right now."
 *   when the provider had none; "Up to date: looked up in the last 5
 *   minutes." for the shared copy; a refusal's message as the server gave
 *   it.
 */
export function refreshNote(result: RefreshResult): string {
  if (result.outcome === "refused") return result.message;
  if (result.outcome === "cached")
    return "Up to date: looked up in the last 5 minutes.";
  return result.position ? "Updated." : "No live position right now.";
}

/**
 * One line on what a refresh did, such as "2 of 3 aircraft up to date.".
 *
 * @returns Counts a fresh lookup or the shared copy as up to date; a refusal
 *   as not.
 */
export function refreshSummary(results: RefreshResult[]): string {
  const current = results.filter((r) => r.outcome !== "refused").length;
  return `${current} of ${results.length} aircraft up to date.`;
}

/**
 * Whether the aircraft reported its position in the last 5 minutes, the
 * window a refresh treats as up to date; the list draws older ones muted.
 *
 * @param now - Epoch ms. A report time up to 5 minutes after `now`
 *   (`REPORT_CLOCK_SKEW_MS`) counts as recent; one further ahead, an
 *   unreadable one or no position does not.
 */
export function reportedRecently(row: TrackedRow, now: number): boolean {
  const at = seenAt(row);
  return (
    at !== -Infinity &&
    at <= now + REPORT_CLOCK_SKEW_MS &&
    now - at < POSITION_CACHE_MS
  );
}

/**
 * The Flight tracking screen's counts of the rows it shows.
 *
 * @param now - Epoch ms, as for {@link reportedRecently}.
 * @returns `listed`, every row; `mapped`, those with a position;
 *   `recent`, those that reported in the last 5 minutes.
 */
export function fleetCounts(
  rows: TrackedRow[],
  now: number,
): { listed: number; mapped: number; recent: number } {
  return {
    listed: rows.length,
    mapped: rows.filter((row) => row.position).length,
    recent: rows.filter((row) => reportedRecently(row, now)).length,
  };
}

function ownRows(s: Snapshot, opens: boolean): TrackedRow[] {
  const program = activeProgramName(s);
  return s.aircraft
    .filter((a) => trackingShown(s, a.uuid))
    .map((a) => ({
      key: rowKey({ program, registration: a.registration }),
      registration: a.registration,
      model: a.model,
      program,
      position: fleetReport(
        s.tracking?.positions.find((p) => p.aircraftUuid === a.uuid),
      ),
      aircraftUuid: a.uuid,
      refreshable: true,
      opensAircraft: opens,
    }))
    .sort((a, b) => a.registration.localeCompare(b.registration));
}

function fleetRow(s: Snapshot, f: FleetPosition, opens: boolean): TrackedRow {
  const program = activeProgramName(s);
  const mine =
    f.program === program
      ? s.aircraft.find((a) => a.registration === f.registration)
      : undefined;
  return {
    ...f,
    key: rowKey(f),
    ...(mine && { aircraftUuid: mine.uuid }),
    refreshable: false,
    opensAircraft: opens && Boolean(mine),
  };
}

function activeProgramName(s: Snapshot): string {
  const uuid = activeProgram(s);
  return s.programs?.find((p) => p.uuid === uuid)?.name ?? "";
}

function rowKey(f: { program: string; registration: string }): string {
  return `${f.program}/${f.registration}`;
}

// Never seen sorts before any time; an unreadable time counts as never.
function seenAt(row: TrackedRow): number {
  const at = Date.parse(row.position?.reportedAt ?? "");
  return Number.isNaN(at) ? -Infinity : at;
}
