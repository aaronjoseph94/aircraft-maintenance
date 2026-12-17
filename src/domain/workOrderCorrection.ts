/**
 * Responsibility: Decides what a save may change on a closed work order: the
 *   header, item notes, parts delay, manual reference and work performed
 *   wording, and nothing else.
 * Layer: Domain. Pure functions over a stored order and a save; no I/O, no
 *   React.
 * Dependencies: ./model (Snapshot type), ./workOrders (types only),
 *   ./workOrderCloseout (workPerformedText).
 *
 * A correction of a closed order is documentary (ADR-0028): the comparison
 * removes the fields a person may correct and requires everything left to be
 * equal, so a field added to the order later is locked until it is listed here.
 */
import type { Snapshot } from "./model";
import { workPerformedText } from "./workOrderCloseout";
import type { WorkOrder, WorkOrderCommand } from "./workOrders";

type SaveCommand = Extract<WorkOrderCommand, { action: "save" }>;
type Reading = WorkOrder["componentReadings"][number];

/** Why a closed order's status cannot change. */
export const CLOSED_STATUS_REFUSAL =
  "A closed work order's status cannot change.";

/** Why a save that touches anything but the correctable fields is refused. */
export const CLOSED_CHANGE_REFUSAL =
  "Only the header, item notes, parts delay, manual reference and work performed wording can change on a closed work order.";

/** The header fields a closed order's correction may change. */
export const CORRECTABLE_ORDER_FIELDS: readonly string[] = [
  "dateOpened",
  "supervisor",
  "scope",
  "priority",
  "completionDate",
  "releaseOutcome",
];

/** The item fields a closed order's correction may change. */
export const CORRECTABLE_ITEM_FIELDS: readonly string[] = [
  "notes",
  "partsDelay",
  "maintenanceReference",
];

// Appended or advanced by every correction; never compared.
const BOOKKEEPING_FIELDS: readonly string[] = [
  "revisions",
  "revisedWorkPerformed",
  "version",
];

/**
 * The work performed wording a closed order's record currently carries.
 *
 * @param s - The snapshot, for the job cards the wording falls back to.
 * @param order - The order.
 * @returns The latest correction's wording, else the close-out's, else the
 *   items' and job cards' wording.
 */
export function recordedWorkPerformed(s: Snapshot, order: WorkOrder): string {
  return (
    order.revisedWorkPerformed ??
    order.closeout?.workPerformed ??
    workPerformedText(s, order)
  );
}

/**
 * The order a save of a closed order would store, with every field the save
 * names taken as asked, so an attempt to change a locked field shows up in
 * {@link closedOrderChangeRefusal} rather than being dropped.
 *
 * @param stored - The closed order as recorded.
 * @param command - The save. Without component work it keeps the stored
 *   work, as saving an open order does; a blank number keeps the stored one.
 * @returns The order as the save asks for it, not validated or versioned.
 */
export function proposedClosedOrder(
  stored: WorkOrder,
  command: SaveCommand,
): WorkOrder {
  return {
    ...stored,
    ...command.fields,
    number: command.fields.number || stored.number,
    tasks: command.tasks,
    componentWork: command.componentWork ?? stored.componentWork,
    componentReadings: readingsNamed(stored, command.componentUuids),
  };
}

/**
 * The first reason a save may not be stored on a closed work order.
 *
 * @param stored - The closed order as recorded.
 * @param proposed - The order the save would store, built from the command.
 * @returns undefined when only correctable fields differ; the status
 *   refusal when the status differs; else the refusal naming what may
 *   change.
 */
export function closedOrderChangeRefusal(
  stored: WorkOrder,
  proposed: WorkOrder,
): string | undefined {
  if (stored.status !== proposed.status) return CLOSED_STATUS_REFUSAL;
  if (lockedPart(stored) !== lockedPart(proposed)) return CLOSED_CHANGE_REFUSAL;
  return undefined;
}

/**
 * Whether a proposed order differs from the stored one in any field a
 * correction may change.
 *
 * @param stored - The closed order as recorded.
 * @param proposed - The order the save would store.
 * @returns False when the save would store the same record again.
 */
export function changesClosedOrder(
  stored: WorkOrder,
  proposed: WorkOrder,
): boolean {
  return wholePart(stored) !== wholePart(proposed);
}

/**
 * The dates the close-out's own records carry when they differ from a
 * completion date: compliance recorded for inspections and requirements, and
 * component work, are dated when the order closed and a correction does not
 * re-date them.
 *
 * @param order - The closed order.
 * @param completionDate - The completion date the order holds or is being
 *   given, as YYYY-MM-DD; blank while it is being typed.
 * @returns Each recorded date that is not `completionDate`, ascending and
 *   unique; empty when the order recorded neither compliance nor component
 *   work, or when every record already carries that date.
 */
export function closeoutDatesApart(
  order: WorkOrder,
  completionDate: string,
): string[] {
  const dates = [
    ...(order.closeout?.compliance ?? []).map((c) => c.date),
    ...(order.closeout?.componentWork ?? []).map((w) => w.date),
  ];
  return [...new Set(dates)].filter((d) => d !== completionDate).sort();
}

/**
 * Why the order's component close-out cannot be corrected: its completion date
 * was corrected after close-out, and a component correction dates its
 * movements, totals and calendar overhaul date from the order's completion
 * date, so it would write them under the corrected date instead of the date
 * the work was closed out under (a movement can then precede the component's
 * installation).
 *
 * @param order - The closed order.
 * @returns undefined while every close-out record carries the completion
 *   date; else the refusal, which names the date to set it back to.
 */
export function componentCorrectionDateRefusal(
  order: WorkOrder,
): string | undefined {
  const dates = closeoutDatesApart(order, order.completionDate);
  if (!dates.length) return undefined;
  const closed = dates.join(" and ");
  return `This work order's completion date was corrected after close-out, which dated its records ${closed}. Set the completion date back to ${closed} with Save correction, correct the component work, then change the date again.`;
}

// A reading the order never recorded: it equals no stored reading, so naming
// a component the order did not read is refused as a change.
function unrecordedReading(componentUuid: string): Reading {
  return {
    recordedAt: 0,
    componentUuid,
    label: "",
    partNumber: "",
    serial: "",
    timeSinceNew: null,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 0,
  };
}

function readingsNamed(stored: WorkOrder, uuids: string[]): Reading[] {
  return [...new Set(uuids)].map(
    (uuid) =>
      stored.componentReadings.find((r) => r.componentUuid === uuid) ??
      unrecordedReading(uuid),
  );
}

function without(value: object, keys: readonly string[]): object {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !keys.includes(key)),
  );
}

// Key order never decides equality: a stored order and one built by spreading
// the save list the same keys in different orders.
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  );
}

function lockedPart(order: WorkOrder): string {
  return canonicalJson({
    ...without(order, [...CORRECTABLE_ORDER_FIELDS, ...BOOKKEEPING_FIELDS]),
    tasks: order.tasks.map((t) => without(t, CORRECTABLE_ITEM_FIELDS)),
  });
}

function wholePart(order: WorkOrder): string {
  return canonicalJson(without(order, BOOKKEEPING_FIELDS));
}
