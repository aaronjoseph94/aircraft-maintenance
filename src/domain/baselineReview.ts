/**
 * Responsibility: Lists the recorded compliance that a component's new usage
 *   falls below, so a baseline can be shown to disagree with it before it is
 *   saved.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ./adCompliance, ./airworthiness (types), ./components,
 *   ./components/requirements, ./components/usage,
 *   ./management/componentService, ./management/schemas (types), ./model,
 *   ./readings, ./rejection.
 *
 * A baseline corrects what a component read; it never rewrites the compliance
 * recorded against it (ADR-0028 "Component baseline"). The person is told
 * which records now sit above the component's usage and corrects them after.
 */
import { effectiveCompliance, HOURS_ROUNDING_ALLOWANCE } from "./adCompliance";
import type { AD } from "./airworthiness";
import {
  componentTotals,
  type Component,
  type ComponentRequirement,
} from "./components";
import { componentRequirements } from "./components/requirements";
import { usageOnBasis } from "./components/usage";
import { baselinedComponent } from "./management/componentService";
import type { CommandOf } from "./management/schemas";
import { latestLocalDate, type Inspection, type Snapshot } from "./model";
import { SECONDS_PER_HOUR } from "./readings";
import { Rejection } from "./rejection";

/** One record whose recorded compliance is above a component's usage. */
export interface ComplianceAboveBaseline {
  kind: "requirement" | "ad" | "inspection";
  uuid: string;
  /**
   * The requirement's description, the AD's number, or the inspection's
   * reference, or its description when it has none.
   */
  name: string;
  /** The first measure that is above: hours when both are. */
  measure: "hours" | "cycles";
}

type Measure = ComplianceAboveBaseline["measure"];
type Usage = ReturnType<typeof componentTotals>;
type Recorded = { lastSeconds?: number; lastCycles?: number };

/**
 * Finds the compliance recorded on a component's requirements, ADs and
 * inspections that is above the component's usage as `next` would leave it.
 * The comparisons are the ones the baseline once refused on: a requirement
 * against its own time basis; an AD only on what the component tracks, with
 * {@link HOURS_ROUNDING_ALLOWANCE} on hours; an inspection against time and
 * cycles since new.
 *
 * @param s - The workspace the person is editing in.
 * @param next - The component as the baseline would leave it.
 * @param now - The time of the save, which ends the usage read.
 * @returns The records in snapshot order within each kind: requirements, then
 *   ADs, then inspections. Empty when none is above, and when the component's
 *   usage cannot be read (the save itself refuses that, with its reason).
 */
export function complianceAboveBaseline(
  s: Snapshot,
  next: Component,
  now: number,
): ComplianceAboveBaseline[] {
  const requirements = componentRequirements(s, next.uuid).filter(isRecorded);
  const ads = (s.airworthiness ?? []).filter(
    (r) => r.componentUuid === next.uuid && trackedEntries(r, next).length > 0,
  );
  const inspections = s.inspections.filter(
    (i) => i.componentUuid === next.uuid && isRecorded(i),
  );
  if (!requirements.length && !ads.length && !inspections.length) return [];
  const usage = readUsage(s, next, now);
  if (!usage) return [];
  return [
    ...requirements.flatMap((r) =>
      listed(
        "requirement",
        r.uuid,
        r.description,
        requirementMeasure(r, usage),
      ),
    ),
    ...ads.flatMap((r) =>
      listed("ad", r.uuid, r.source.number, adMeasure(r, next, usage)),
    ),
    ...inspections.flatMap((i) =>
      listed(
        "inspection",
        i.uuid,
        i.reference.trim() || i.description,
        inspectionMeasure(i, usage),
      ),
    ),
  ];
}

/**
 * What saving a baseline would leave above the component's usage: the review
 * the Set baseline form shows before the person saves.
 *
 * @param existing - The stored component the baseline changes.
 * @param command - The baseline the form would send.
 * @returns As {@link complianceAboveBaseline}, for the component as the
 *   command would leave it.
 */
export function reviewBaseline(
  s: Snapshot,
  existing: Component,
  command: CommandOf<"component.baseline">,
  now: number,
): ComplianceAboveBaseline[] {
  return complianceAboveBaseline(s, baselinedComponent(existing, command), now);
}

const isRecorded = (r: Recorded) =>
  r.lastSeconds !== undefined || r.lastCycles !== undefined;

function listed(
  kind: ComplianceAboveBaseline["kind"],
  uuid: string,
  name: string,
  measure: Measure | undefined,
): ComplianceAboveBaseline[] {
  return measure ? [{ kind, uuid, name, measure }] : [];
}

// Totals are read on the date the save would read them, so the review and the
// save agree. An installed component whose aircraft reads below its
// installation baseline has no usage to compare.
function readUsage(s: Snapshot, next: Component, now: number): Usage | null {
  const aircraft = s.aircraft.find((a) => a.uuid === next.aircraftUuid);
  try {
    return componentTotals(next, aircraft, latestLocalDate(now));
  } catch (error) {
    if (error instanceof Rejection) return null;
    throw error;
  }
}

// A time basis the component has no reading for (TSO of a part never
// overhauled) cannot hold the recorded hours, so they count as above it.
function requirementMeasure(
  r: ComponentRequirement,
  usage: Usage,
): Measure | undefined {
  const basis = usageOnBasis(r.timeBasis, usage);
  if (r.lastSeconds !== undefined && (basis === null || r.lastSeconds > basis))
    return "hours";
  if (r.lastCycles !== undefined && r.lastCycles > usage.cyclesSinceNew)
    return "cycles";
  return undefined;
}

// A component AD counts only the hours and cycles its component tracks.
function trackedEntries(r: AD, c: Component) {
  return effectiveCompliance(r)
    .map((h) => ({
      hours: c.trackTime ? h.hours : null,
      cycles: c.trackCycles ? h.cycles : null,
    }))
    .filter((h) => h.hours !== null || h.cycles !== null);
}

function adMeasure(r: AD, c: Component, usage: Usage): Measure | undefined {
  const entries = trackedEntries(r, c);
  const hours = usage.timeSinceNew / SECONDS_PER_HOUR;
  if (
    entries.some(
      (h) => h.hours !== null && h.hours > hours + HOURS_ROUNDING_ALLOWANCE,
    )
  )
    return "hours";
  if (entries.some((h) => h.cycles !== null && h.cycles > usage.cyclesSinceNew))
    return "cycles";
  return undefined;
}

function inspectionMeasure(i: Inspection, usage: Usage): Measure | undefined {
  if (usage.timeSinceNew < (i.lastSeconds ?? 0)) return "hours";
  if (usage.cyclesSinceNew < (i.lastCycles ?? 0)) return "cycles";
  return undefined;
}
