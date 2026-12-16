/**
 * Responsibility: Installing, removing, overhauling and repairing a
 *   component, and recording each move in its movement history.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ../model, ../componentInventory, ../rejection, ./records,
 *   ./usage.
 */
import {
  EARLIEST_RECORD_DATE,
  can,
  isLocalToday,
  latestLocalDate,
  localDate,
  type Snapshot,
} from "../model";
import { validateComponentLocation } from "../componentInventory";
import { Rejection } from "../rejection";
import {
  ComponentUsageError,
  type Component,
  type ComponentMovement,
  type ServiceAction,
} from "./records";
import { componentAircraftSeconds, componentTotals } from "./usage";

/**
 * Records a component's current place and usage in its movement history.
 *
 * @param requestUuid - The command's request id; the entry is
 *   `<requestUuid>-movement`.
 * @param reason - The entry's note.
 * @param date - The user's local date of the move, which the entry is dated
 *   and its totals read on; by default the local date of `now`, which on the
 *   server is the UTC date.
 * @returns A version-1 entry by the caller.
 * @throws As {@link componentTotals}.
 */
export function movement(
  c: Component,
  action: ComponentMovement["action"],
  s: Snapshot,
  requestUuid: string,
  reason: string,
  now: number,
  date = localDate(now),
): ComponentMovement {
  const t = componentTotals(
    c,
    s.aircraft.find((a) => a.uuid === c.aircraftUuid),
    date,
  );
  return {
    programUuid: c.programUuid,
    uuid: requestUuid + "-movement",
    version: 1,
    kind: "componentMovement",
    componentUuid: c.uuid,
    aircraftUuid: c.aircraftUuid,
    action,
    date,
    installPosition: c.installPosition,
    partsLocation: c.partsLocation,
    locationUuid: c.locationUuid,
    timeSinceNew: t.timeSinceNew,
    timeSinceOverhaul: t.timeSinceOverhaul,
    timeSinceRepair: t.timeSinceRepair,
    cycles: t.cyclesSinceNew,
    serviceDays: t.serviceDays,
    calendarSinceNewUnknown: c.calendarSinceNewUnknown,
    calendarOverhaulDays: t.calendarOverhaulDays,
    note: reason,
    actorId: s.user.id,
    at: now,
  };
}

/**
 * Installs, removes, overhauls or repairs a component, freezing the usage it
 * accrued into its new baseline. An overhaul or repair of a stored component
 * may carry a past service date (ADR-0028 "Service date of an overhaul or
 * repair").
 *
 * @param c - The service action. Install and remove are dated today in some
 *   time zone; overhaul and repair any date from 17 December 1903 up to
 *   today in the furthest-ahead time zone.
 * @returns The component at the next version. Overhaul zeroes since-overhaul
 *   time and calendar overhaul age; repair zeroes since-repair time.
 * @throws {ComponentUsageError} "Move the parent component; its attached parts
 *   move with it." for installing or removing an attached part.
 * @throws {Rejection} For any other refusal, such as a component out for
 *   repair, "Service date cannot be in the future.", "Service date cannot be
 *   before 17 December 1903. Check the year.", a past overhaul or repair of a
 *   component installed or removed after that date ("This component was
 *   installed or removed after <date>. Correct its times with Set baseline
 *   instead.") or whose readings were set or corrected after it ("This
 *   component's readings were set or corrected after <date>. Correct its
 *   times with Set baseline instead."), an installation state that
 *   changed, or an aircraft the caller may not maintain.
 */
export function serviceComponent(
  s: Snapshot,
  existing: Component,
  c: ServiceAction,
  now: number,
) {
  assertServiceable(existing, c, now);
  assertNotMovedSince(s, existing, c, now);
  const a = s.aircraft.find((a) => a.uuid === existing.aircraftUuid),
    t = componentTotals(existing, a, c.date);
  const next: Component = {
    ...existing,
    timeSinceNew: t.timeSinceNew,
    timeSinceOverhaul: t.timeSinceOverhaul,
    timeSinceRepair: t.timeSinceRepair,
    cyclesSinceNew: t.cyclesSinceNew,
    serviceDaysBase: t.serviceDays,
    calendarOverhaulDaysBase: t.calendarOverhaulDays,
    calendarOverhaulDate: c.date,
    version: existing.version + 1,
  };
  if (c.operation === "install") installComponent(s, existing, next, c);
  else if (c.operation === "remove") removeComponent(next, c);
  else if (c.operation === "overhaul")
    Object.assign(next, {
      timeSinceOverhaul: 0,
      calendarOverhaulDaysBase: 0,
      calendarOverhaulDate: c.date,
    });
  else Object.assign(next, { timeSinceRepair: 0 });
  validateComponentLocation(s, next);
  return next;
}

function assertServiceable(existing: Component, c: ServiceAction, now: number) {
  if (existing.outForRepair)
    throw new Rejection(
      "Receive this component from repair before servicing or installing it.",
    );
  if (
    existing.parentComponentUuid &&
    (c.operation === "install" || c.operation === "remove")
  )
    throw new ComponentUsageError(
      "Move the parent component; its attached parts move with it.",
    );
  assertServiceDate(c, now);
  if (
    (c.operation === "install" && existing.installed) ||
    (c.operation === "remove" && !existing.installed)
  )
    throw new Rejection("Component installation state has changed.");
  if (["overhaul", "repair"].includes(c.operation) && existing.installed)
    throw new Rejection(
      "Move the component to inventory before recording overhaul or repair.",
    );
}

// Only an overhaul or repair of a stored component is a historical event; a
// move reads the aircraft's current meters, so it can only be dated today.
function assertServiceDate(c: ServiceAction, now: number) {
  if (isHistoricalService(c)) {
    if (c.date > latestLocalDate(now))
      throw new Rejection("Service date cannot be in the future.");
    if (c.date < EARLIEST_RECORD_DATE)
      throw new Rejection(
        "Service date cannot be before 17 December 1903. Check the year.",
      );
    return;
  }
  if (!isLocalToday(c.date, now))
    throw new Rejection(
      "Use today’s date for current reading snapshots. Set verified historical values through the baseline form.",
    );
}

function isHistoricalService(c: ServiceAction) {
  return c.operation === "overhaul" || c.operation === "repair";
}

// Zeroing since-overhaul or since-repair time on a date before the component
// last moved, or had its readings verified, would erase the flying it did or
// the reading a person set after that date. Only dates that are not today in
// any time zone are checked, so a same-day save is never refused over
// time-zone skew between two movement dates.
function assertNotMovedSince(
  s: Snapshot,
  existing: Component,
  c: ServiceAction,
  now: number,
) {
  if (!isHistoricalService(c) || isLocalToday(c.date, now)) return;
  const later = (s.management ?? []).filter(
    (r): r is ComponentMovement =>
      r.kind === "componentMovement" &&
      r.componentUuid === existing.uuid &&
      r.date > c.date,
  );
  if (later.some((m) => m.action === "INSTALL" || m.action === "REMOVE"))
    throw new Rejection(
      `This component was installed or removed after ${c.date}. Correct its times with Set baseline instead.`,
    );
  if (later.some((m) => m.action === "BASELINE" || m.action === "CORRECTION"))
    throw new Rejection(
      `This component's readings were set or corrected after ${c.date}. Correct its times with Set baseline instead.`,
    );
}

function installComponent(
  s: Snapshot,
  existing: Component,
  next: Component,
  c: ServiceAction,
) {
  const target = s.aircraft.find(
    (a) => a.uuid === (c.aircraftUuid ?? existing.aircraftUuid),
  );
  if (!target) throw new Rejection("Select a valid aircraft.");
  if (!can(s, target.uuid, "maintenance"))
    throw new Rejection("Permission denied for destination aircraft.");
  if (!c.installPosition)
    throw new Rejection("Select an installation position.");
  Object.assign(next, {
    aircraftUuid: target.uuid,
    installed: true,
    installedDate: c.date,
    removedDate: undefined,
    installedSeconds: componentAircraftSeconds(existing, target),
    installedCycles: target.cycles,
    installPosition: c.installPosition,
    partsLocation: undefined,
    locationUuid: undefined,
  });
}

function removeComponent(next: Component, c: ServiceAction) {
  if (!c.partsLocation && !c.locationUuid)
    throw new Rejection("Enter the inventory shelf, bin, or room.");
  // Retain the aircraft access scope in storage so its maintenance team can
  // continue work.
  Object.assign(next, {
    installed: false,
    removedDate: c.date,
    partsLocation: c.partsLocation,
    locationUuid: c.locationUuid,
    installPosition: undefined,
  });
}
