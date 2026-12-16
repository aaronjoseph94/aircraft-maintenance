/**
 * Responsibility: The core records (aircraft, flights, discrepancies,
 *   inspections, audit entries), the Snapshot read model, the offline outbox
 *   entry, and the shared permission, pilot, counter, hours and local-date
 *   rules.
 * Layer: Domain. Pure types, zod schemas and functions; no I/O, no React.
 * Dependencies: zod; src/domain/flightFluids.ts, flightChecklistSchema.ts,
 *   flightTypes.ts (the standard labels), programs.ts, readings.ts,
 *   rejection.ts and fieldRules.ts; types from the feature modules.
 */
import { fuelSchema, oilSchema } from "./flightFluids";
import { checklistFlightSchema } from "./flightChecklistSchema";
import {
  DEFAULT_FLIGHT_OPERATION,
  FLIGHT_OPERATIONS,
  FLIGHT_TYPE_LABEL_MAX,
} from "./flightTypes";
import { ownsActive, activeProgram, groupCoversAircraft } from "./programs";
import { meterReadingSchema } from "./readings";
import { Rejection } from "./rejection";
import {
  finiteNumber,
  textTooLong,
  wholeNumber,
  zeroOrMore,
} from "./fieldRules";
import { z } from "zod";

/** Typed hours as stored seconds; see ./readings, kept here for importers. */
export { parseHours } from "./readings";

// The flight-type module owns the standard labels, the seed of an install's
// list; the model re-exports them so the dependency runs one way only.
export { DEFAULT_FLIGHT_OPERATION, FLIGHT_OPERATIONS };

const HOUR_SECONDS = 3600;
const HOUR_MS = HOUR_SECONDS * 1000;

// The world's time zones run from UTC-12 to UTC+14.
const FURTHEST_BEHIND_UTC_MS = 12 * HOUR_MS;
const FURTHEST_AHEAD_OF_UTC_MS = 14 * HOUR_MS;

/** The longest flight remark, flight discrepancy or problem report. */
export const NOTE_MAX_LENGTH = 5000;
/** The refusal of a problem report with no text, or with too much. */
export const REPORT_LENGTH_MESSAGE = `Describe what was observed in 1\u2013${NOTE_MAX_LENGTH} characters.`;
/** The most landings, or cycles, that one flight may log. */
export const FLIGHT_COUNT_MAX = 1000;
/** The longest origin or destination a flight may name. */
export const FLIGHT_PLACE_MAX_LENGTH = 100;
const ENGINE_START_CYCLES_MODEL = "R66";
const ENGINE_LAYOUT =
  "Use either a single engine or distinct left and right engines.";
const DISPATCH_OVERRIDE_MAX_LENGTH = 1000;
const AIRCRAFT_REQUIRED = "Select the aircraft.";
const PILOT_REQUIRED = "Select the pilot.";
const OPERATION_REQUIRED = "Select the type of operation.";
// Flight text is kept as typed; only its length is checked.
const flightText = (noun: string, max: number) =>
  z.string().max(max, textTooLong(noun, max));

/**
 * The permissions a group grants over its aircraft (GLOSSARY "Permission
 * group"). `tracking` ("See flight tracking") writes no record, but it lets a
 * member start a paid tracking lookup.
 */
export const permissionSchema = z.enum([
  "read",
  "flight",
  "discrepancy",
  "resolve",
  "maintenance",
  "tracking",
]);

/** One permission a group can grant. */
export type Permission = z.infer<typeof permissionSchema>;

/**
 * A permission group of one Flight Program. It covers the aircraft in
 * `aircraftIds`, or all of them when the list is empty, except that an owner
 * group then covers none; a program-administrator group covers all.
 */
export interface Group {
  programUuid?: string;
  programAdmin?: boolean;
  /** Aircraft owner: a read-only portal for the covered aircraft. */
  owner?: boolean;
  /** A retired board group (ADR-0026): it grants nothing ({@link readsProgram})
   * and is kept only so administrators can find and delete it. */
  board?: boolean;
  id: string;
  name: string;
  aircraftIds: string[];
  permissions: Permission[];
}

/**
 * What every screen and report says of a stored board group, which grants
 * nothing (ADR-0026), in place of the permissions it still stores.
 */
export const RETIRED_BOARD_LABEL = "Retired board group: no access";

/** The line under a retired board group's card in Administration. */
export const RETIRED_BOARD_MEANS =
  "Members get nothing from this group. Delete it.";

/**
 * Whether a group reads its Flight Program: it holds `read`, the condition
 * every permission it grants starts from. A retired board group never does,
 * whatever it stores, so it grants no program, aircraft, record or screen
 * (ADR-0026). Every read-access check goes through this one test.
 *
 * @param g - The group.
 */
export function readsProgram(g: Pick<Group, "board" | "permissions">) {
  return !g.board && g.permissions.includes("read");
}

/** A user as the Flight Program sees them, with their own preferences. */
export interface Member {
  certifications?: import("./certifications").Certification[];
  licenseNumber?: string;
  logbookPhrases?: string[];
  releaseStatements?: { label: string; text: string }[];
  certificateType?: string;
  availableAsPilot?: boolean;
  /** Unset: program administrators receive alert digests, others do not. */
  emailAlerts?: boolean;
  /** Unset: program administrators and maintenance members get urgent alerts
   * by email at once, others do not. */
  urgentAlertEmails?: boolean;
  activeProgramUuid?: string;
  id: string;
  name: string;
  email: string;
  active: boolean;
  isAdmin: boolean;
  groupIds: string[];
}

/**
 * An aircraft and its counters. Times are seconds; `meter` is the meter its
 * hours are read from, and `adjustmentSeconds` turns that reading into total
 * time (GLOSSARY "Total time").
 */
export interface Aircraft {
  /** Set when it has a dashboard photo, which opens through its link. */
  hasPhoto?: boolean;
  /** The demo's stored copy of that photo, as a data URL; never from the server. */
  photoUrl?: string;
  twin?: boolean;
  turbine?: boolean;
  amphibious?: boolean;
  helicopter?: boolean;
  flightTimeLog?: boolean;
  uuid: string;
  registration: string;
  make: string;
  model: string;
  faaSearchModel?: string;
  serial: string;
  program: string;
  programUuid?: string;
  baselineMeter?: "hobbs" | "tach" | "cyclic" | "flightTimeLog";
  baselineAdjustmentSeconds?: number;
  counterEvents?: import("./fleet").AircraftCounterEvent[];
  meter: "hobbs" | "tach" | "cyclic" | "flightTimeLog";
  adjustmentSeconds: number;
  baselineHobbs: number;
  baselineTach: number;
  baselineCyclicHobbs?: number;
  baselineFlightTimeLog?: number;
  baselineCycles: number;
  baselineLandings: number;
  currentHobbs: number;
  currentTach: number;
  currentCyclicHobbs?: number;
  currentFlightTimeLog?: number;
  cycles: number;
  landings: number;
  version: number;
  latestFlightAt?: string;
  operationalStatus: "unknown" | "airworthy" | "maintenance" | "grounded";
}
/** One engine start logged with a flight: the engine, duration and peak EGT. */
export const engineStartSchema = z.object({
  engine: z.enum(["single", "left", "right"]),
  durationSeconds: zeroOrMore("Engine start time", "seconds").optional(),
  maxEgtC: finiteNumber("Engine start max EGT").optional(),
});

/** A parsed engine start. */
export type EngineStart = z.infer<typeof engineStartSchema>;

/**
 * A flight as the pilot logs it. Meter readings are seconds in whole tenths of
 * an hour; engine starts name one single engine, or distinct left and right.
 *
 * @throws {z.ZodError} From `parse()` on a missing or malformed field, in
 *   that field's own sentence, such as "Landings must be a whole number from
 *   0 to 1,000." or "Meter readings must use tenths of an hour".
 */
export const flightInputSchema = z.object({
  fuel: fuelSchema.optional(),
  oil: oilSchema.optional(),
  checklistRun: checklistFlightSchema.optional(),
  engineStarts: z
    .array(engineStartSchema)
    .max(2, ENGINE_LAYOUT)
    .refine(
      (starts) =>
        new Set(starts.map((s) => s.engine)).size === starts.length &&
        !(starts.length > 1 && starts.some((s) => s.engine === "single")),
      ENGINE_LAYOUT,
    )
    .optional(),
  landingSurface: z
    .enum(["sea", "land"], "Select sea or land.")
    .nullable()
    .optional(),
  flightPlanUuid: z.string().uuid().optional(),
  aircraftUuid: z.string(AIRCRAFT_REQUIRED).min(1, AIRCRAFT_REQUIRED),
  pilotId: z.string(PILOT_REQUIRED).min(1, PILOT_REQUIRED),
  copilotId: z.string().optional(),
  startTime: z.iso.datetime({
    offset: true,
    error: "Enter the flight date and time.",
  }),
  hobbsOn: meterReadingSchema.optional(),
  tachOn: meterReadingSchema.optional(),
  cyclicHobbsOn: meterReadingSchema.optional(),
  flightTimeLogOn: meterReadingSchema.optional(),
  landings: wholeNumber("Landings", 0, FLIGHT_COUNT_MAX),
  cycles: wholeNumber("Cycles", 0, FLIGHT_COUNT_MAX),
  origin: flightText("origin", FLIGHT_PLACE_MAX_LENGTH),
  destination: flightText("destination", FLIGHT_PLACE_MAX_LENGTH),
  // Any label fits here; submission and review check it against the
  // install's flight-type list, which is the rule.
  operation: z
    .string(OPERATION_REQUIRED)
    .trim()
    .min(1, OPERATION_REQUIRED)
    .max(FLIGHT_TYPE_LABEL_MAX, OPERATION_REQUIRED),
  flightRules: z.enum(["VFR", "IFR"], "Select VFR or IFR."),
  remarks: flightText("remarks", NOTE_MAX_LENGTH),
  discrepancy: flightText("discrepancy", NOTE_MAX_LENGTH),
});

/** A parsed flight log entry. */
export type FlightInput = z.infer<typeof flightInputSchema>;

/**
 * A submitted flight and its outcome: accepted, held for review with the
 * reason (a held flight), or rejected.
 */
export interface Flight extends FlightInput {
  uuid: string;
  authorId: string;
  submittedAt: number;
  status: "accepted" | "review" | "rejected";
  reviewReason?: string;
  /** The aircraft's readings when the flight was submitted: where it started.
   * The pilot's `hobbsOn` and the other `*On` readings are where it ended. */
  hobbsOff?: number;
  tachOff?: number;
  cyclicHobbsOff?: number;
  flightTimeLogOff?: number;
  dispatchOverride?: import("./aircraftStatus").DispatchOverride;
}

/** A reported defect, open until resolved; it may ground or be deferred. */
export interface Discrepancy {
  grounding?: boolean;
  deferral?: import("./deferrals").Deferral;
  requiredParts?: import("./requiredParts").RequiredPart[];
  partsVersion?: number;
  uuid: string;
  aircraftUuid: string;
  flightUuid?: string;
  description: string;
  status: "open" | "resolved";
  authorId: string;
  createdAt: number;
  resolution?: string;
  resolvedBy?: string;
  resolvedAt?: number;
}

/**
 * A recurring or one-time requirement on an aircraft or component, due by
 * hours (seconds), cycles, landings or calendar (GLOSSARY "Inspection").
 */
export interface Inspection {
  calendarExempt?: boolean;
  calendarExemptReason?: string;
  calendarExemptChangedAt?: number;
  calendarExemptChangedBy?: string;
  usageMeter?: "aircraft" | "collective";
  requiredParts?: import("./requiredParts").RequiredPart[];
  sourceKey?: string;
  manualReference?: import("./manuals").ManualReference | null;
  programUuid?: string;
  ataChapter?: import("./ata").AtaChapter;
  componentUuid?: string;
  version?: number;
  intervalSeconds?: number;
  intervalCycles?: number;
  intervalLandings?: number;
  intervalMonths?: number;
  lastSeconds?: number;
  lastCycles?: number;
  lastLandings?: number;
  lastDate?: string;
  materials?: string;
  archived?: boolean;
  uuid: string;
  aircraftUuid: string;
  reference: string;
  description: string;
  dueSeconds?: number;
  dueCycles?: number;
  dueLandings?: number;
  dueDate?: string;
}

/** One change-log row: who changed what and when, with before and after. */
export interface AuditEntry {
  programUuid?: string;
  uuid: string;
  aircraftUuid?: string;
  actorId: string;
  at: number;
  action: string;
  entityUuid: string;
  reason?: string;
  before?: string;
  after?: string;
}

/**
 * A record's uuid and number, as a Flight Program's numbering compares them:
 * the number may be stored in any case.
 */
export interface NumberedRecord {
  uuid: string;
  number: string;
}

/**
 * What a save numbers a new work order or job card by. A blank number takes
 * the first free `<prefix>-<year>-<nnnn>` of `today`'s year.
 */
export interface Numbering {
  /** The records date, YYYY-MM-DD; by default the runtime's local date of
   * the save. The server passes its records time zone's date, since a
   * Convex runtime's local date is UTC's (decision of 23 Nov 2026). */
  today?: string;
  /** The Flight Program's numbers, in place of the snapshot's records: at
   * least every number equal to the command's or the record's own, and
   * every one with `today`'s prefix. */
  numbers?: readonly NumberedRecord[];
}

/**
 * The scoped read model the server sends and the device caches: the active
 * Flight Program's records the user may see. Optional collections are absent
 * where the program or the user's permissions leave them out.
 */
export interface Snapshot {
  aircraftFiles?: import("./aircraftFiles").AircraftFile[];
  certificationFiles?: (import("./certifications").CertificationFile & {
    url: string;
  })[];
  faaCredential?: import("./faaCredential").FaaCredentialStatus;
  expiringItems?: import("./expiringItems").ExpiringItem[];
  faaMonitors?: import("./faa").FaaMonitor[];
  airworthiness?: import("./airworthiness").AD[];
  purchaseOrderFiles?: {
    uuid: string;
    poUuid: string;
    receiptUuid?: string;
    name: string;
    url: string;
    type: string;
    size: number;
    uploadedAt: number;
  }[];
  partsOnOrder?: { stockUuid: string; quantity: number; shipped: number }[];
  savedAddresses?: import("./savedAddresses").SavedAddress[];
  partsRequests?: import("./partsRequests").PartsRequest[];
  partsRequestPurchases?: import("./partsRequests").RequestPurchase[];
  purchaseOrders?: import("./purchaseOrders").PurchaseOrder[];
  checklists?: import("./checklists").ChecklistRecord[];
  inventoryAttachments?: import("./inventoryAttachments").InventoryAttachment[];
  partsInventory?: import("./requiredParts").PartsInventory;
  componentTemplates?: import("./componentTemplates").ComponentTemplate[];
  componentSetups?: import("./componentTemplates").ComponentSetup[];
  inspectionTemplates?: import("./inspectionTemplates").InspectionTemplate[];
  manuals?: import("./manuals").Manual[];
  taskCards?: import("./taskCards").TaskCard[];
  archivedTaskCards?: import("./taskCards").TaskCard[];
  taskEvidence?: import("./taskCards").TaskEvidence[];
  workOrders?: import("./workOrders").WorkOrder[];
  workOrderAttachments?: import("./workOrders").WorkOrderAttachment[];
  flightPlans?: import("./flightPlans").FlightPlan[];
  // Demo mode only: the live app loads engine trends per aircraft on demand.
  engineTrends?: import("./engineTrends").EngineTrend[];
  engineTrendLimits?: (import("./engineTrends").EngineLimits & {
    aircraftUuid: string;
  })[];
  programScopeVersion?: 1;
  activeProgramUuid?: string;
  programs?: import("./fleet").Program[];
  user: Member;
  authenticatedAt: number;
  syncedAt: number;
  groups: Group[];
  members: Member[];
  aircraft: Aircraft[];
  flights: Flight[];
  discrepancies: Discrepancy[];
  inspections: Inspection[];
  audit: AuditEntry[];
  management?: import("./management").ManagedRecord[];
  costs?: import("./costs").CostRecord[];
  /** The install profile, kept on the device with the snapshot. Optional:
   * the server's snapshot never carries it, and a copy cached by an older
   * release lacks it or some of its fields. Read it through its readers. */
  installProfile?: import("./installProfile").CachedProfile;
  /** Demo mode only: every setting's versions, from which each demo view's
   * profile is built; never in a view or a server snapshot. */
  settingVersions?: import("./settingVersions").SettingHistory;
  /** Demo mode only: the branding images as data URLs, for every view to
   * show, since the demo has no server to serve them. */
  brandingFiles?: {
    kind: import("./brandingImages").BrandImageKind;
    assetVersion: string;
    /** For icons, which of the set. */
    file?: string;
    url: string;
  }[];
  /** Demo mode only: every branding image file on record, current and
   * replaced, as the server's brandingAssets rows; never in a view. */
  brandingAssets?: {
    id: string;
    kind: import("./brandingImages").BrandImageKind;
    assetVersion: string;
    file?: string;
    sha256: string;
    uploadedAt: number;
    uploadedBy: string;
  }[];
  /** Flight tracking; absent while it is off, except for system
   * administrators (scopeTracking in ./trackingAccess). */
  tracking?: import("./trackingTypes").TrackingSnapshot;
  /** Demo mode only: the fake tracking provider's state, never in a view. */
  trackingDemo?: import("./trackingTypes").TrackingDemoState;
}

/**
 * An offline outbox entry: a flight or a problem report recorded on the
 * device. The server applies each `uuid` once.
 *
 * @throws {z.ZodError} From `parse()` on an unknown kind or a malformed field.
 */
export const operationSchema = z.discriminatedUnion("kind", [
  z.object({
    programUuid: z.string().optional(),
    kind: z.literal("flight"),
    uuid: z.string().uuid(),
    authorId: z.string(),
    baseVersion: z.number().int().nonnegative(),
    input: flightInputSchema,
    dispatchOverrideReason: z
      .string()
      .max(
        DISPATCH_OVERRIDE_MAX_LENGTH,
        textTooLong("dispatch override reason", DISPATCH_OVERRIDE_MAX_LENGTH),
      )
      .optional(),
    // Set by the logbook import, whose old flights skip the one-year hold.
    imported: z.boolean().optional(),
  }),
  z.object({
    programUuid: z.string().optional(),
    kind: z.literal("discrepancy"),
    uuid: z.string().uuid(),
    authorId: z.string(),
    aircraftUuid: z.string(),
    flightUuid: z.string().optional(),
    // Trimmed here; submitOperation refuses a blank one with a
    // FlightRejection, in the same words.
    description: z.string().trim().max(NOTE_MAX_LENGTH, REPORT_LENGTH_MESSAGE),
    grounding: z.boolean().optional(),
  }),
]);

/** A parsed outbox entry. */
export type Operation = z.infer<typeof operationSchema>;

/** An outbox entry with when it was queued and its sync error, if any. */
export interface QueuedOperation {
  operation: Operation;
  queuedAt: number;
  error?: string;
}

/** How long after sign-in a device may open its cached snapshot offline. */
export const OFFLINE_WINDOW = 7 * 24 * HOUR_MS;

/**
 * Whether the user may act on an aircraft: an active user, the aircraft in the
 * active Flight Program, and a system administrator or a group of that program
 * covering the aircraft with `read` plus the permission (program-administrator
 * groups hold every one). A convenience: the server checks again.
 *
 * @param snapshot - The user's snapshot.
 * @param aircraftUuid - The aircraft acted on.
 * @param permission - The permission the action needs.
 * @returns True when allowed.
 */
export function can(
  snapshot: Snapshot,
  aircraftUuid: string,
  permission: Permission,
): boolean {
  return (
    snapshot.user.active &&
    snapshot.aircraft.some(
      (a) => a.uuid === aircraftUuid && ownsActive(snapshot, a.programUuid),
    ) &&
    (snapshot.user.isAdmin ||
      snapshot.groups.some(
        (g) =>
          snapshot.user.groupIds.includes(g.id) &&
          g.programUuid === activeProgram(snapshot) &&
          readsProgram(g) &&
          groupCoversAircraft(g, aircraftUuid) &&
          (g.programAdmin || g.permissions.includes(permission)),
      ))
  );
}

/**
 * Whether a member may be chosen as a flight's pilot or copilot: active, and
 * not marked unavailable for the active Flight Program.
 *
 * @param m - The member.
 * @returns True when available.
 */
export function isAvailablePilot(
  m: Pick<Member, "active" | "availableAsPilot">,
): boolean {
  return m.active && m.availableAsPilot !== false;
}

/**
 * How far a device clock may run behind the server's sign-in time: the
 * server stamps `authenticatedAt`, the device compares it with its own clock.
 */
export const CLOCK_SKEW_TOLERANCE_MS = 5 * 60_000;

/**
 * Whether a cached snapshot may open: an active user, signed in less than
 * {@link OFFLINE_WINDOW} before `now`, and not after it by more than
 * {@link CLOCK_SKEW_TOLERANCE_MS}. A clock further behind stays locked out,
 * or setting it back would keep offline access open for good.
 *
 * @param snapshot - The cached snapshot.
 * @param now - The current time (epoch ms).
 * @returns True while the offline window is open.
 */
export function offlineValid(snapshot: Snapshot, now = Date.now()): boolean {
  return (
    snapshot.user.active &&
    !deviceClockBehind(snapshot, now) &&
    now < snapshot.authenticatedAt + OFFLINE_WINDOW
  );
}

/**
 * Whether the device clock reads earlier than the sign-in the server
 * recorded, by more than {@link CLOCK_SKEW_TOLERANCE_MS}: the reason a fresh
 * sign-in would not open, which is not an expired window.
 *
 * @param snapshot - The cached snapshot.
 * @param now - The current time (epoch ms).
 */
export function deviceClockBehind(
  snapshot: Pick<Snapshot, "authenticatedAt">,
  now = Date.now(),
): boolean {
  return now < snapshot.authenticatedAt - CLOCK_SKEW_TOLERANCE_MS;
}

/** The display name of each meter an aircraft's hours can be read from. */
export const aircraftMeterLabels = {
  hobbs: "Hobbs",
  tach: "Tach",
  cyclic: "Collective hourmeter",
  flightTimeLog: "Flight time log",
};

/**
 * Whether an aircraft model's cycles are its engine starts, as on the R66.
 *
 * @param model - The aircraft model, matched trimmed and ignoring case.
 * @returns True for the R66.
 */
export function logsEngineStartsAsCycles(model: string): boolean {
  return model.trim().toUpperCase() === ENGINE_START_CYCLES_MODEL;
}

/**
 * The aircraft's current reading on its own meter.
 *
 * @param aircraft - The aircraft's meter and current readings.
 * @returns The reading in seconds.
 * @throws {Rejection} "Flight time log reading is required." or "Collective
 *   hourmeter reading is required." when that meter has no reading.
 */
export function aircraftMeterReading(
  aircraft: Pick<
    Aircraft,
    | "meter"
    | "currentHobbs"
    | "currentTach"
    | "currentCyclicHobbs"
    | "currentFlightTimeLog"
  >,
): number {
  if (aircraft.meter === "flightTimeLog") {
    if (aircraft.currentFlightTimeLog === undefined)
      throw new Rejection("Flight time log reading is required.");
    return aircraft.currentFlightTimeLog;
  }
  if (aircraft.meter === "cyclic") {
    if (aircraft.currentCyclicHobbs === undefined)
      throw new Rejection("Collective hourmeter reading is required.");
    return aircraft.currentCyclicHobbs;
  }
  return aircraft.meter === "hobbs"
    ? aircraft.currentHobbs
    : aircraft.currentTach;
}

/**
 * The calendar date in the runtime's time zone: the device's in the browser,
 * UTC on the Convex server.
 *
 * @param now - The time (epoch ms).
 * @returns The date as YYYY-MM-DD.
 */
export function localDate(now = Date.now()): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * The earliest date a flight or maintenance record can carry: the first
 * powered flight, 17 December 1903 (Kitty Hawk). An earlier date is a slipped
 * year, such as 0026 for 2026; later vintage history is genuine and is not
 * second-guessed.
 */
export const EARLIEST_RECORD_DATE = "1903-12-17";

/**
 * The latest date that is today anywhere: the server's limit for "not in the
 * future", whatever the user's time zone.
 *
 * @param now - The time (epoch ms).
 * @returns The date as YYYY-MM-DD.
 */
export function latestLocalDate(now = Date.now()): string {
  return formatUtcDate(now + FURTHEST_AHEAD_OF_UTC_MS);
}

/**
 * The earliest date that is today anywhere (UTC-12), so the server, which
 * does not know a device's time zone, never finds a limit overdue, or a date
 * too early, that the device still accepted.
 *
 * @param now - The time (epoch ms).
 * @returns The date as YYYY-MM-DD.
 */
export function earliestLocalDate(now = Date.now()): string {
  return formatUtcDate(now - FURTHEST_BEHIND_UTC_MS);
}

/**
 * Whether a date is today in some time zone.
 *
 * @param d - The date as YYYY-MM-DD.
 * @param now - The time (epoch ms).
 * @returns True for the dates from the furthest-behind zone's to the
 *   furthest-ahead zone's.
 */
export function isLocalToday(d: string, now = Date.now()): boolean {
  return d >= earliestLocalDate(now) && d <= latestLocalDate(now);
}

/**
 * The aircraft's total time in service (GLOSSARY "Total time").
 *
 * @param aircraft - The aircraft.
 * @returns Its meter reading plus its adjustment, in seconds.
 * @throws {Rejection} As {@link aircraftMeterReading}.
 */
export function totalSeconds(aircraft: Aircraft): number {
  return aircraftMeterReading(aircraft) + aircraft.adjustmentSeconds;
}

/**
 * The aircraft's total time, for a screen that shows it rather than records
 * against it. The aircraft form requires a meter reading, so only damaged or
 * hand-edited data lacks one.
 *
 * @param aircraft - The aircraft.
 * @returns As {@link totalSeconds}, or undefined when its meter has no
 *   reading.
 */
export function recordedTotalSeconds(aircraft: Aircraft): number | undefined {
  try {
    return totalSeconds(aircraft);
  } catch (error) {
    if (error instanceof Rejection) return undefined;
    throw error;
  }
}

/**
 * Formats seconds as hours for display.
 *
 * @param seconds - The time in seconds.
 * @returns Hours rounded to one decimal, with US thousands separators, such
 *   as "1,234.5".
 */
export function hours(seconds: number): string {
  return (seconds / HOUR_SECONDS).toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
