/**
 * Responsibility: Decides who may see an aircraft's flight tracking, what of
 *   the program's tracking each snapshot and the device's copy carry, and
 *   what the whole-app fleet map shows of any aircraft.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ./model (`can`), ./pickFields, ./programs
 *   (`groupCoversAircraft`), ./tracking (`routeOffer`),
 *   ./trackingProviders (TRACKING_ADAPTERS), ./trackingTypes.
 *
 * Seeing tracking includes starting a paid lookup, so it is a group
 * permission of its own ("See flight tracking"), not part of `read`
 * (docs/flight-tracking.md).
 */
import { can, type Aircraft, type Flight, type Snapshot } from "./model";
import { pickFields } from "./pickFields";
import { groupCoversAircraft } from "./programs";
import { routeOffer } from "./tracking";
import { TRACKING_ADAPTERS } from "./trackingProviders";
import type {
  FleetPosition,
  FleetReport,
  TrackableFlight,
  TrackingPosition,
  TrackingSnapshot,
  TrackingStatus,
} from "./trackingTypes";

/** The refusal of a lookup on an aircraft the user may not track, worded
 * the same for another program's, so it tells nothing of it. */
export const TRACKING_DENIED_MESSAGE =
  "You do not have permission to see tracking for this aircraft.";

/** The flight fields an owner or board member sees, to choose a route. */
export const TRACKABLE_FLIGHT_FIELDS = [
  "uuid",
  "aircraftUuid",
  "startTime",
  "origin",
  "destination",
] as const satisfies readonly (keyof Flight & keyof TrackableFlight)[];

/** The position fields the fleet map shows of any program's aircraft. */
export const FLEET_REPORT_FIELDS = [
  "latitude",
  "longitude",
  "altitudeFt",
  "groundSpeedKt",
  "headingDeg",
  "reportedAt",
  "provider",
] as const satisfies readonly (keyof FleetReport)[];

/**
 * Whether the user may see an aircraft's position and routes: an active
 * system administrator, or a group of the active Flight Program covering the
 * aircraft with `read` and `tracking` (a program-administrator group holds
 * both). Works on workspace, owner and board snapshots alike, since each
 * keeps the user's own groups and the aircraft they cover.
 *
 * @param s - The user's scoped snapshot.
 * @param aircraftUuid - The aircraft.
 * @returns False for an inactive user, and for an aircraft not in the
 *   snapshot or outside the active Flight Program.
 */
export function canSeeTracking(s: Snapshot, aircraftUuid: string): boolean {
  return can(s, aircraftUuid, "tracking");
}

/**
 * Whether tracking is switched on and has a key for its provider.
 *
 * @param status - The deployment's tracking status.
 */
export function trackingOn(status: TrackingStatus): boolean {
  return status.enabled && status.configured;
}

/**
 * Whether a screen shows an aircraft's tracking: the snapshot carries
 * tracking, it is on, and the user may see the aircraft's.
 *
 * @param s - The user's scoped snapshot.
 * @param aircraftUuid - The aircraft.
 */
export function trackingShown(s: Snapshot, aircraftUuid: string): boolean {
  const status = s.tracking?.status;
  return (
    s.tracking !== undefined &&
    (status === undefined || trackingOn(status)) &&
    canSeeTracking(s, aircraftUuid)
  );
}

/**
 * Whether the menu shows the Flight tracking screen: to a system
 * administrator whenever the snapshot carries tracking (they see its status
 * while it is off), else while `trackingShown` allows at least one aircraft.
 *
 * @param s - The user's scoped snapshot.
 */
export function trackingScreenShown(s: Snapshot): boolean {
  if (s.user.active && s.user.isAdmin) return s.tracking !== undefined;
  return s.aircraft.some((a) => trackingShown(s, a.uuid));
}

/**
 * A stored position as the fleet map shows it to anyone signed in
 * (ADR-0017).
 *
 * @param position - The aircraft's last position found, if any.
 * @returns `FLEET_REPORT_FIELDS` only; null without a position.
 */
export function fleetReport(position?: TrackingPosition): FleetReport | null {
  return position ? pickFields(position, FLEET_REPORT_FIELDS) : null;
}

/**
 * Whether All aircraft lists an aircraft to the user: an active system
 * administrator sees every one; anyone else only an aircraft one of their
 * own groups may read, in its Flight Program and covering it. Owner and
 * board groups don't count: their reduced views carry no tracking.
 *
 * @param s - The user and every group (the full list or the user's own).
 * @param a - The aircraft, with its Flight Program.
 * @returns False for an inactive user and an aircraft in no program.
 */
export function fleetAircraftVisible(
  s: Pick<Snapshot, "user" | "groups">,
  a: Pick<Aircraft, "uuid" | "programUuid">,
): boolean {
  if (!s.user.active || !a.programUuid) return false;
  if (s.user.isAdmin) return true;
  return s.groups.some(
    (g) =>
      s.user.groupIds.includes(g.id) &&
      g.programUuid === a.programUuid &&
      g.permissions.includes("read") &&
      !g.owner &&
      !g.board &&
      groupCoversAircraft(g, a.uuid),
  );
}

/**
 * The fleet map's order: by Flight Program name, then registration.
 *
 * @returns A negative number when `a` comes first, as Array.sort takes.
 */
export function compareFleetPositions(
  a: FleetPosition,
  b: FleetPosition,
): number {
  return (
    a.program.localeCompare(b.program) ||
    a.registration.localeCompare(b.registration)
  );
}

/**
 * The logged flights an owner or board member may open a route for.
 *
 * @param flights - Flights of the program's aircraft.
 * @param now - The current time (epoch ms).
 * @returns The accepted flights inside the route window (`routeOffer`), in
 *   the order given, with `TRACKABLE_FLIGHT_FIELDS` only.
 */
export function trackableFlights(
  flights: Flight[],
  now: number,
): TrackableFlight[] {
  return flights
    .filter((f) => routeOffer(f, now) === "eligible")
    .map((f) => pickFields(f, TRACKABLE_FLIGHT_FIELDS));
}

/**
 * The tracking a user's snapshot carries, from the program's tracking in
 * `s.tracking`. Running it again on its own result changes nothing.
 *
 * @param s - A program-scoped snapshot whose `tracking` holds the program's
 *   status, positions and (for reduced views) trackable flights.
 * @param view - "workspace", which reads the snapshot's own flights, or
 *   "reduced" for the owner portal and board view.
 * @returns Undefined without tracking, or while it is off (`trackingOn`) for
 *   anyone but a system administrator. Otherwise the status for system
 *   administrators only, the positions of aircraft `canSeeTracking` allows,
 *   and in a reduced view those aircraft's flights with
 *   `TRACKABLE_FLIGHT_FIELDS` only. A tracking part without a status (one
 *   already scoped for a non-administrator) counts as on.
 */
export function scopeTracking(
  s: Snapshot,
  view: "workspace" | "reduced",
): TrackingSnapshot | undefined {
  const all = s.tracking;
  const admin = s.user.active && s.user.isAdmin;
  if (!all || (all.status && !admin && !trackingOn(all.status)))
    return undefined;
  const visible = (aircraftUuid: string) => canSeeTracking(s, aircraftUuid);
  const flights = view === "reduced" ? all.flights : undefined;
  return {
    ...(admin && all.status && { status: all.status }),
    positions: all.positions.filter((p) => visible(p.aircraftUuid)),
    ...(flights && {
      flights: flights
        .filter((f) => visible(f.aircraftUuid))
        .map((f) => pickFields(f, TRACKABLE_FLIGHT_FIELDS)),
    }),
  };
}

/**
 * The tracking field of an owner or board snapshot, for its whitelist.
 *
 * @param s - The program-scoped snapshot the view is built from.
 * @returns `{ tracking }` scoped as a reduced view, or `{}` when there is
 *   none to carry.
 */
export function withReducedTracking(s: Snapshot): Pick<Snapshot, "tracking"> {
  const tracking = scopeTracking(s, "reduced");
  return tracking ? { tracking } : {};
}

/**
 * A snapshot as the device may cache it: without the positions of a
 * provider whose terms limit how long its data is kept (Flightradar24, 30
 * days), since the server's daily sweep cannot reach a device's copy
 * (ADR-0018). The screens keep showing them from the live snapshot.
 *
 * @param s - The snapshot received.
 * @returns The same snapshot when it holds none of those positions.
 */
export function withoutLimitedPositions(s: Snapshot): Snapshot {
  if (!s.tracking) return s;
  const { positions } = s.tracking;
  const kept = positions.filter(
    (p) => TRACKING_ADAPTERS[p.provider].storageLimitMs === undefined,
  );
  if (kept.length === positions.length) return s;
  return { ...s, tracking: { ...s.tracking, positions: kept } };
}
