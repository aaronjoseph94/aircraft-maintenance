/**
 * Responsibility: A component's shop service and baseline correction, with
 *   the requirements, inspections and movement entry that follow it.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ../components, ../model, ../rejection, ./schemas, ./context.
 *
 * A baseline below recorded compliance is saved and leaves that compliance as
 * recorded (ADR-0028 "Component baseline").
 */
import {
  componentTotals,
  moveRequirement,
  movement,
  rebaseServicedRequirements,
  serviceComponent,
  validateComponent,
  type Component,
  type ComponentMovement,
  type ComponentRequirement,
} from "../components";
import { isLocalToday, type Inspection, type Snapshot } from "../model";
import { Rejection } from "../rejection";
import type { CommandOf, ManagedRecord } from "./schemas";
import { existingOfKind, type Change, type Context } from "./context";

type ComponentCommand = CommandOf<"component.service" | "component.baseline">;

const MIN_BASELINE_REASON_LENGTH = 10;

const MOVEMENT_ACTIONS: Partial<Record<string, ComponentMovement["action"]>> = {
  install: "INSTALL",
  remove: "REMOVE",
  overhaul: "OVERHAUL",
};

/**
 * Services a component in the shop or corrects its baseline, moving its
 * requirements and inspections with it and recording the movement. A baseline
 * below recorded compliance is saved; `complianceAboveBaseline`
 * (src/domain/baselineReview.ts) lists what is then above the usage.
 *
 * @returns The component, its moved or rebased requirements and movement
 *   entry, and its inspections moved to another aircraft.
 * @throws {Rejection} In order: "Component not found."; "Receive the
 *   component from repair before changing it."; "Provide a baseline source or
 *   reason of at least 10 characters." or "Installations and removals must be
 *   completed through a work order."; as {@link validateComponent} or
 *   {@link serviceComponent}; for a baseline, "The baseline date must be
 *   today.".
 */
export function changeComponent(
  s: Snapshot,
  c: ComponentCommand,
  ctx: Context,
): Change {
  const existing = existingOfKind(ctx.existing, "component");
  if (!existing) throw new Rejection("Component not found.");
  if (existing.outForRepair)
    throw new Rejection(
      "Receive the component from repair before changing it.",
    );
  const { next, extras } =
    c.action === "component.baseline"
      ? {
          next: rebaseline(s, c, existing, ctx.now),
          extras: [] as ManagedRecord[],
        }
      : serviceInShop(s, c, existing, ctx.now);
  const updatedInspections = followComponent(s, next);
  if (next.aircraftUuid !== existing.aircraftUuid)
    extras.push(
      ...ctx.records
        .filter(
          (r): r is ComponentRequirement =>
            r.kind === "componentRequirement" && r.componentUuid === next.uuid,
        )
        .map((r) => moveRequirement(r, next.aircraftUuid)),
    );
  const action =
    c.action === "component.baseline"
      ? "BASELINE"
      : (MOVEMENT_ACTIONS[c.operation] ?? "REPAIR");
  const date = movementDate(c, ctx.now);
  extras.push(
    movement(next, action, s, c.requestUuid, c.reason, ctx.now, date),
  );
  return { next, extras, updatedInspections };
}

// The movement entry carries the user's local date, not the server's UTC
// date, which is already tomorrow on a US evening. A service command's date
// is the one serviceComponent accepted, which may be a past service date; a
// baseline's must be today somewhere, and is checked here.
function movementDate(c: ComponentCommand, now: number) {
  if (c.action === "component.service") return c.date;
  if (c.date === undefined) return undefined;
  if (!isLocalToday(c.date, now))
    throw new Rejection("The baseline date must be today.");
  return c.date;
}

function rebaseline(
  s: Snapshot,
  c: CommandOf<"component.baseline">,
  existing: Component,
  now: number,
): Component {
  if (c.reason.trim().length < MIN_BASELINE_REASON_LENGTH)
    throw new Rejection(
      "Provide a baseline source or reason of at least 10 characters.",
    );
  const next = baselinedComponent(existing, c);
  validateComponent(s, next, existing, now, true);
  return next;
}

/**
 * The component as a baseline command would leave it, before it is checked.
 * The save and the Set baseline form's review both read it, so the review
 * cannot differ from what saving stores.
 *
 * @param existing - The stored component.
 * @param c - The baseline command.
 * @returns The component one version on, with the command's readings; the
 *   installation date and calendar overhaul base only count while installed.
 */
export function baselinedComponent(
  existing: Component,
  c: CommandOf<"component.baseline">,
): Component {
  return {
    ...existing,
    installedSeconds: c.installedSeconds,
    installedCycles: c.installedCycles,
    timeSinceNew: c.timeSinceNew,
    timeSinceOverhaul: c.timeSinceOverhaul,
    timeSinceRepair: c.timeSinceRepair,
    cyclesSinceNew: c.cyclesSinceNew,
    serviceDaysBase: c.serviceDaysBase,
    calendarSinceNewUnknown:
      c.calendarSinceNewUnknown ?? existing.calendarSinceNewUnknown,
    calendarOverhaulDaysBase:
      c.calendarOverhaulDaysBase === undefined
        ? existing.calendarOverhaulDaysBase
        : c.calendarOverhaulDaysBase,
    calendarOverhaulDate: baselineOverhaulDate(c, existing),
    installedDate: existing.installed
      ? c.installedDate
      : existing.installedDate,
    version: existing.version + 1,
  };
}

// A new calendar overhaul base counts from the baseline date only while the
// component is installed.
function baselineOverhaulDate(
  c: CommandOf<"component.baseline">,
  existing: Component,
) {
  if (c.calendarOverhaulDaysBase === undefined)
    return existing.calendarOverhaulDate;
  return existing.installed ? c.installedDate : existing.calendarOverhaulDate;
}

// An overhaul or repair restarts the limits counted from it.
function serviceInShop(
  s: Snapshot,
  c: CommandOf<"component.service">,
  existing: Component,
  now: number,
) {
  if (c.operation === "install" || c.operation === "remove")
    throw new Rejection(
      "Installations and removals must be completed through a work order.",
    );
  const next = serviceComponent(s, existing, c, now);
  const extras: ManagedRecord[] = [];
  if (c.operation !== "overhaul" && c.operation !== "repair")
    return { next, extras };
  const aircraft = s.aircraft.find((a) => a.uuid === existing.aircraftUuid);
  const before = componentTotals(existing, aircraft, c.date);
  const work = {
    overhaul: c.operation === "overhaul",
    repair: c.operation === "repair",
    date: c.date,
    keepLaterCompliance: true,
  };
  extras.push(...rebaseServicedRequirements(s, next, before, work, now));
  return { next, extras };
}

// Inspections of a component follow it to its aircraft. Their recorded
// compliance stays as recorded, as a baseline's does.
function followComponent(s: Snapshot, next: Component) {
  return s.inspections
    .filter(
      (i) =>
        i.componentUuid === next.uuid && i.aircraftUuid !== next.aircraftUuid,
    )
    .map((i): Inspection => ({
      ...i,
      aircraftUuid: next.aircraftUuid,
      version: (i.version ?? 0) + 1,
    }));
}
