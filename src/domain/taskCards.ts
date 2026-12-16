/**
 * Responsibility: Job cards: their stored shape, who may write, sign, link or
 *   unlink them and which cards, links and signoffs the screens offer, and
 *   the one command that saves, signs, links or unlinks one, with its
 *   change-log entry.
 * Layer: Domain. Pure functions and zod schemas; no I/O, no React (a `now`
 *   left to its default reads the clock).
 * Dependencies: zod; ./logbookWording, ./programs, ./manuals, ./model,
 *   ./certifications, ./ata, ./workOrders, ./shelfLife, ./management (types),
 *   ./commandRequest, ./rejection, ./changeLog, ./fieldRules.
 */
import { logbookSelectionFields } from "./logbookWording";
import { recordProgram } from "./programs";
import { manualReferenceSchema, validateManualReference } from "./manuals";
import { z } from "zod";
import {
  can,
  latestLocalDate,
  localDate,
  type Member,
  type NumberedRecord,
  type Numbering,
  type Snapshot,
} from "./model";
import {
  certificateOptions,
  filedCertificates,
  memberLicense,
} from "./certifications";
import { ataChapterSchema } from "./ata";
import { isOpenWorkOrder } from "./workOrders";
import { expiredForUse } from "./shelfLife";
import type { Stock } from "./management";
import { requestUuidField } from "./commandRequest";
import { Rejection } from "./rejection";
import { auditEntry } from "./changeLog";
import {
  finiteNumber,
  optionalDate,
  optionalText,
  requiredText,
  zeroOrMore,
} from "./fieldRules";

/**
 * The most characters a job card's text fields hold, such as its title,
 * description and applicability.
 */
export const TASK_TEXT_MAX_LENGTH = 10000;
/** The longest card number. */
export const CARD_NUMBER_MAX_LENGTH = 100;
// The text fields that record work results, which a template never holds.
const RESULT_TEXT_FIELDS = [
  "findings",
  "actualWork",
  "measurements",
  "functionalTestResults",
] as const;

const note = (noun: string) => optionalText(noun, TASK_TEXT_MAX_LENGTH);
const optionalId = z.string().max(200);
const PART_QUANTITY = "Part quantity must be more than zero.";
const AIRCRAFT_REQUIRED = "Select the aircraft.";

/** A job card's statuses, in the order work moves through them. */
export const taskCardStatuses = [
  "draft",
  "ready",
  "in-progress",
  "awaiting-parts",
  "awaiting-inspection",
  "completed",
  "canceled",
] as const;
type TaskStatus = (typeof taskCardStatuses)[number];
// A template is never worked, so it is only ever a draft or canceled.
const TEMPLATE_STATUSES: readonly TaskStatus[] = ["draft", "canceled"];
// Where a completed or canceled card may go: back to work, held, or to the
// other closed status. The waiting statuses are reached through work.
const REOPENED_CARD_CHOICES: readonly TaskStatus[] = [
  "draft",
  "ready",
  "in-progress",
  "completed",
  "canceled",
];
// A job card starts ready to sign unless its author holds it as a draft
// (the owner's decision; before it every card started as a draft).
const NEW_CARD_STATUSES: readonly TaskStatus[] = ["ready", "draft"];
const COMPLETION_DATE_IN_FUTURE = "Completion date cannot be in the future.";
// The base's signing refusal, kept word for word for a future date and for an
// inspection on a card with no date.
const SIGNING_DATE_REFUSAL =
  "Enter a completion date (today or earlier) before signing or completing this job card.";

/** The kinds of evidence a job card's attachments are filed under. */
export const evidenceCategories = [
  "photo",
  "supporting-document",
  "parts-traceability",
] as const;

/**
 * A link from a job card to the record it does the work for.
 *
 * @throws {z.ZodError} From `parse()` on an unknown kind or an empty uuid.
 */
export const taskLinkSchema = z.object({
  kind: z.enum([
    "inspection",
    "componentRequirement",
    "discrepancy",
    "workOrder",
  ]),
  uuid: z.string().min(1).max(200),
});
/** A parsed job card link. */
export type TaskLink = z.infer<typeof taskLinkSchema>;

/** The job card field that holds each kind of link. */
export const linkField = {
  inspection: "inspectionUuid",
  componentRequirement: "requirementUuid",
  discrepancy: "discrepancyUuid",
  workOrder: "workOrderUuid",
} as const;
/** A job card field that links it to another record. */
export type TaskLinkField =
  (typeof linkField)[TaskLink["kind"]] | "componentUuid";

const signatureSchema = z.object({
  userId: z.string(),
  name: z.string(),
  at: z.number(),
});

/**
 * One step of a job card: an instruction, its result and measurement, and
 * the limits the measurement must fall within.
 *
 * @throws {z.ZodError} From `parse()` on a missing or invalid field.
 */
const stepSchema = z.object({
  uuid: z.string().uuid(),
  instruction: requiredText("step instruction", TASK_TEXT_MAX_LENGTH),
  requiredResult: note("step required result"),
  result: note("step result"),
  measurementRequired: z.boolean(),
  measurement: finiteNumber("Step measurement").nullable(),
  units: optionalText("step units", 100),
  lowerLimit: finiteNumber("Step lower limit").nullable(),
  upperLimit: finiteNumber("Step upper limit").nullable(),
  signoffRequired: z.boolean(),
});

const partSchema = z.object({
  source: z.enum(["stock", "non-stock"]).optional(),
  stockUuid: optionalId.optional(),
  locationUuid: optionalId.optional(),
  uuid: z.string().uuid(),
  partNumber: requiredText("part number", TASK_TEXT_MAX_LENGTH),
  description: note("part description"),
  quantity: z
    .number(PART_QUANTITY)
    .finite(PART_QUANTITY)
    .positive(PART_QUANTITY),
  serialLot: note("serial or lot number"),
  removedComponent: note("removed component"),
  installedComponent: note("installed component"),
});

/**
 * The fields of a job card a user edits: its links, instructions, steps,
 * recorded work, parts used, prerequisites and status.
 *
 * @throws {z.ZodError} From `parse()` on a missing or invalid field, in that
 *   field's own sentence, such as "Enter the title."
 */
export const taskCardFieldsSchema = z.object({
  ...logbookSelectionFields,
  itemCode: z.string().max(100).optional(),
  sourceKey: z.string().max(300).optional(),
  aircraftUuid: z
    .string(AIRCRAFT_REQUIRED)
    .min(1, AIRCRAFT_REQUIRED)
    .max(200, AIRCRAFT_REQUIRED),
  cardNumber: optionalText("card number", CARD_NUMBER_MAX_LENGTH),
  title: requiredText("title", TASK_TEXT_MAX_LENGTH),
  ataChapter: ataChapterSchema.optional(),
  workOrderUuid: optionalId,
  inspectionUuid: optionalId,
  componentUuid: optionalId,
  requirementUuid: optionalId,
  discrepancyUuid: optionalId,
  description: note("description"),
  manualReference: manualReferenceSchema.nullable().optional(),
  maintenanceReference: note("maintenance-data reference"),
  referenceRevision: note("reference revision"),
  referenceDate: optionalDate("reference date"),
  applicability: note("applicability"),
  notesRemarks: note("notes and remarks").optional(),
  steps: z.array(stepSchema).max(200, "A job card can have at most 200 steps."),
  assignedTechnician: note("assigned technician"),
  estimatedLabor: zeroOrMore("Estimated labor", "hours").nullable(),
  requiredParts: note("required parts"),
  requiredTools: note("required tools"),
  prerequisiteUuids: z
    .array(z.string().uuid())
    .max(100, "A job card can have at most 100 prerequisite cards."),
  prerequisites: note("prerequisites"),
  findings: note("findings"),
  actualWork: note("actual work performed"),
  measurements: note("measurements"),
  actualLabor: zeroOrMore("Actual labor", "hours").nullable(),
  completionDate: optionalDate("completion date"),
  partsUsed: z
    .array(partSchema)
    .max(200, "A job card can list at most 200 parts."),
  inspectionSignoffRequired: z.boolean(),
  functionalTestRequired: z.boolean(),
  functionalTestOutcome: z.enum(
    ["pending", "pass", "fail", "not-required"],
    "Select the functional test outcome.",
  ),
  functionalTestResults: note("functional test results"),
  status: z.enum(taskCardStatuses, "Select the task status."),
});
type CardLinks = Pick<
  TaskCardFields,
  "workOrderUuid" | "inspectionUuid" | "requirementUuid" | "discrepancyUuid"
>;

/**
 * A stored job card: its fields, identity, the template it was copied from,
 * its technician, inspection and step signoffs, and whether the app filled
 * in its completion date.
 *
 * `completionDateFilled` is true while the completion date is one the app
 * filled in, which the first technician's signoff brings up to the day of
 * signing.
 * It is absent for a date a person entered, which nothing changes, and so for
 * every date stored before this rule. {@link saveTaskCard} derives it; a
 * command cannot send it.
 *
 * @throws {z.ZodError} From `parse()` on a missing or invalid field.
 */
export const taskCardSchema = taskCardFieldsSchema.extend({
  completionDateFilled: z.literal(true).optional(),
  sourceTaskCardUuid: z.string().uuid().optional(),
  sourceTaskCardVersion: z.number().int().nonnegative().optional(),
  workTaskUuid: z.string().uuid().optional(),
  uuid: z.string().uuid(),
  version: z.number().int().nonnegative(),
  createdAt: z.number(),
  createdBy: z.string(),
  updatedAt: z.number(),
  technicianSignoff: signatureSchema.nullable(),
  inspectionSignoff: signatureSchema.nullable(),
  stepSignoffs: z.record(z.string(), signatureSchema),
});
/** A parsed job card. */
export type TaskCard = z.infer<typeof taskCardSchema>;
/** A parsed job card's editable fields. */
export type TaskCardFields = z.infer<typeof taskCardFieldsSchema>;
/** One step of a job card. */
export type TaskStep = TaskCardFields["steps"][number];
/** One part used on a job card. */
export type TaskPart = TaskCardFields["partsUsed"][number];

/**
 * The commands {@link saveTaskCard} runs, by `action`: save the fields, link
 * or unlink a record, or sign as technician, inspector or for a step; each
 * may carry its request id.
 *
 * A save may carry `keepCompletionDate`: the person confirms the completion
 * date sent as the day the work was completed, so it is stored as a date
 * they entered even when it is the one the app filled in. It only ever
 * removes the `completionDateFilled` mark: false, or a blank date, changes
 * nothing.
 *
 * @throws {z.ZodError} From `parse()` on an unknown action or invalid field.
 */
export const taskCardCommandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    uuid: z.string().uuid(),
    version: z.number().int().nonnegative(),
    ...requestUuidField,
    fields: taskCardFieldsSchema,
    keepCompletionDate: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("link"),
    uuid: z.string().uuid(),
    version: z.number().int().nonnegative(),
    ...requestUuidField,
    link: taskLinkSchema,
  }),
  z.object({
    action: z.literal("unlink"),
    uuid: z.string().uuid(),
    version: z.number().int().nonnegative(),
    ...requestUuidField,
    link: taskLinkSchema,
  }),
  z.object({
    action: z.literal("sign"),
    uuid: z.string().uuid(),
    version: z.number().int().nonnegative(),
    ...requestUuidField,
    kind: z.enum(["technician", "inspection", "step"]),
    stepUuid: z.string().uuid().optional(),
  }),
]);
/** A parsed job card command. */
export type TaskCardCommand = z.infer<typeof taskCardCommandSchema>;
/** A parsed command that saves a job card's fields. */
export type TaskCardSave = Extract<TaskCardCommand, { action: "save" }>;

/** A file attached to a job card as evidence of the work. */
export interface TaskEvidence {
  uuid: string;
  taskCardUuid: string;
  name: string;
  size: number;
  uploadedAt: number;
  /**
   * The demo's stored copy, as a data URL. The server sends no link: screens
   * open the file through Backend.fileLinks (docs/file-links.md).
   */
  url?: string;
  category: (typeof evidenceCategories)[number];
}

/**
 * Whether a card is a reusable template: linked to an inspection,
 * requirement or discrepancy but not to a work order.
 */
export function isTaskTemplate(t: CardLinks) {
  return (
    !t.workOrderUuid &&
    !!(t.inspectionUuid || t.requirementUuid || t.discrepancyUuid)
  );
}

/**
 * The statuses a card may be set to: a template only draft or canceled, a
 * job card any; a job card stored as completed or canceled, only back to
 * work or held (draft, ready, in progress) or to the other closed status.
 *
 * @param t - The card, or the fields of its form.
 * @param stored - The status the card is stored in, which a form keeps
 *   offering the same choices for while its status is being changed.
 * @returns In the order work moves through them.
 */
export function taskStatusChoices(
  t: CardLinks,
  stored?: TaskStatus,
): readonly TaskStatus[] {
  if (isTaskTemplate(t)) return TEMPLATE_STATUSES;
  return stored && isTaskClosed({ status: stored })
    ? REOPENED_CARD_CHOICES
    : taskCardStatuses;
}

/**
 * The status a card is stored in once its content changes. A completed card
 * goes back to ready: its signoffs are cleared, and a completed card is
 * never stored without them.
 *
 * @param status - The status the change was sent with.
 */
export const statusAfterContentChange = (status: TaskStatus): TaskStatus =>
  status === "completed" ? "ready" : status;

/**
 * Whether a field is one of the text results of the work (findings, actual
 * work, measurements, functional test results), which a template never holds.
 */
export function isResultTextField(field: keyof TaskCardFields) {
  return RESULT_TEXT_FIELDS.some((result) => result === field);
}

// Whether any work has been recorded on a card: results, labor, parts or a
// test outcome. A completion date alone is not: saves and signoffs fill it
// in, so it says nothing about work done.
function hasTaskExecution(t: TaskCardFields) {
  return (
    RESULT_TEXT_FIELDS.some((field) => t[field]) ||
    t.actualLabor !== null ||
    t.partsUsed.length > 0 ||
    ["pass", "fail"].includes(t.functionalTestOutcome) ||
    t.steps.some((step) => step.result || step.measurement !== null)
  );
}

/** The refusal shown to an inspector with no certificate on file. */
const inspectorCertificateRequired =
  "Add your certificate type and number under My certifications to sign as inspector.";
/**
 * The refusal shown to an inspector whose certificate on file is not a
 * maintenance one.
 */
export const inspectorMaintenanceCertificateRequired =
  "Add a mechanic, repairman or inspection authorization certificate under My certifications to sign as inspector.";
/**
 * The refusal shown to an inspector whose mechanic certificate waits for an
 * administrator's approval.
 */
export const inspectorCertificatePending =
  "Your mechanic certificate is waiting for a Flight Program administrator or system administrator to approve it; you can sign as inspector once it is approved.";
/**
 * What a member's certificates change in the app, in the words Settings and
 * the My certifications form use; {@link inspectorCertificateProblem} is the
 * rule it states.
 */
export const certificationsEffect =
  "Recording a job card's inspection signoff needs a numbered mechanic certificate, approved by a Flight Program administrator or system administrator and issued on or before the day of the signoff; a pilot certificate is not enough. A certificate you file or change waits for that approval before it prints on entries or allows the signoff. Certifications grant no other permission.";
// Free-text certificate types on the older single-license profile fields that
// name a mechanic (A&P, airframe, powerplant), inspection authorization or
// repairman certificate. Pilot and unrecognized types (e.g. AME, CRS) do not.
const maintenanceCertificateType =
  /\b(a\s*(&|\/|and)\s*p|airframe|power\s*plant|mechanic|ia|inspection\s+authori[sz]ation|repairman)\b/i;
type CertificateHolder = Pick<
  Member,
  "certifications" | "licenseNumber" | "certificateType"
>;
type Signer = CertificateHolder & Pick<Member, "id">;
type CompletionDating = Pick<
  TaskCard,
  "completionDate" | "completionDateFilled"
>;
type SignoffCard = CardLinks &
  CompletionDating &
  Pick<TaskCard, "status" | "technicianSignoff" | "inspectionSignoff">;
/**
 * Why `user` cannot record an inspection signoff, or undefined if they can.
 * The inspection signoff is the 14 CFR 43.7 person's signature, so it needs
 * a numbered maintenance certificate on file (ADR-0004), approved by an
 * administrator rather than only filed by its holder; a pilot certificate
 * is not enough. Technician signoffs stay open: 43.3(d) lets supervised
 * uncertificated workers perform work.
 *
 * @param asOf - The local date the certificate must be held on.
 * @returns {@link inspectorCertificatePending} when the mechanic certificate
 *   waits for approval; {@link inspectorMaintenanceCertificateRequired} when
 *   a certificate filed is not a maintenance one; else
 *   {@link inspectorCertificateRequired}.
 */
export function inspectorCertificateProblem(
  user: CertificateHolder,
  asOf: string,
) {
  const eligible =
    user.certifications === undefined
      ? !!user.licenseNumber?.trim() &&
        maintenanceCertificateType.test(user.certificateType ?? "")
      : // Airframe, powerplant and IA records are folded into "mechanic".
        certificateOptions(user, asOf).some((c) => c.key === "mechanic");
  if (eligible) return undefined;
  const filed = filedCertificates(user, asOf);
  if (filed.some((c) => c.kind === "mechanic" && c.pending))
    return inspectorCertificatePending;
  const { licenseNumber, certificateType } = memberLicense(user, asOf);
  return filed.length || (licenseNumber.trim() && certificateType.trim())
    ? inspectorMaintenanceCertificateRequired
    : inspectorCertificateRequired;
}

/** Whether a card is completed or cancelled. */
export const isTaskClosed = (t: Pick<TaskCard, "status">) =>
  t.status === "completed" || t.status === "canceled";

/**
 * A card number as the program's uniqueness check compares it.
 *
 * @param cardNumber - The number as stored.
 * @returns The number in lower case: numbers are unique ignoring case.
 */
export const cardNumberKey = (cardNumber: string) => cardNumber.toLowerCase();

/**
 * What a blank card number's first free number starts with: `TC-`, the year
 * of `today`, then a dash; digits follow.
 *
 * @param today - The records date, as YYYY-MM-DD ({@link Numbering}).
 */
export const cardNumberPrefix = (today: string) => `TC-${today.slice(0, 4)}-`;

/**
 * Whether the signed-in user may change a card: maintenance access to its
 * aircraft, and the card not archived. A completed or canceled card, and a
 * card on a closed work order, can be changed (ADR-0028); what the change
 * does to its status and signoffs is {@link saveTaskCard}'s.
 */
export const taskWritable = (s: Snapshot, t: TaskCard) =>
  !taskReadOnlyReason(s, t);

/**
 * Why the signed-in user may not change a card, in the words a screen shows
 * beside it; undefined when {@link taskWritable}.
 *
 * @returns The first that applies: "You need maintenance access to this
 *   aircraft to change or sign its job cards."; "This job card is archived
 *   and read-only."
 */
export function taskReadOnlyReason(s: Snapshot, t: TaskCard) {
  if (!can(s, t.aircraftUuid, "maintenance"))
    return "You need maintenance access to this aircraft to change or sign its job cards.";
  if (s.archivedTaskCards?.some((card) => card.uuid === t.uuid))
    return "This job card is archived and read-only.";
  return undefined;
}

/**
 * Why a card's evidence may not be removed, in the words a screen shows;
 * undefined when it may. Evidence is part of what was signed, so it stays
 * while a signoff stands, and a closed work order's evidence is never
 * destroyed: a correction to the card must not erase what the closed order
 * rested on (ADR-0028).
 *
 * @param s - The snapshot, holding the card's work order when it has one.
 * @param t - The card whose evidence is to be removed.
 * @returns The first that applies: a {@link taskReadOnlyReason}; "Evidence
 *   cannot be removed from a closed work order's job card."; "Evidence can
 *   be removed only from a job card that carries no signoff."
 */
export function evidenceRemovalRefusal(s: Snapshot, t: TaskCard) {
  const readOnly = taskReadOnlyReason(s, t);
  if (readOnly) return readOnly;
  const order = s.workOrders?.find((w) => w.uuid === t.workOrderUuid);
  if (order && !isOpenWorkOrder(order))
    return "Evidence cannot be removed from a closed work order's job card.";
  if (t.technicianSignoff || t.inspectionSignoff)
    return "Evidence can be removed only from a job card that carries no signoff.";
  return undefined;
}

/**
 * Whether a card's evidence may be removed.
 *
 * @param s - The snapshot.
 * @param t - The card.
 * @see evidenceRemovalRefusal
 */
export const evidenceRemovable = (s: Snapshot, t: TaskCard) =>
  !evidenceRemovalRefusal(s, t);

/**
 * Whether a card may be unlinked from a record: a writable card that is
 * neither completed nor canceled, not on a work order nor copied from a
 * template, linked to that record, with no recorded work and no signoff. A
 * completion date alone is not recorded work.
 */
export function canUnlinkTaskCard(s: Snapshot, card: TaskCard, link: TaskLink) {
  return (
    taskWritable(s, card) &&
    !isTaskClosed(card) &&
    link.kind !== "workOrder" &&
    !card.workOrderUuid &&
    !card.sourceTaskCardUuid &&
    card[linkField[link.kind]] === link.uuid &&
    !hasTaskExecution(card) &&
    !isTaskSigned(card)
  );
}

/**
 * The cards a record lists: a work order's job cards, or the templates
 * linked to an inspection, service requirement or discrepancy.
 *
 * @param aircraftUuid - The record's aircraft; only its cards are listed.
 * @returns In snapshot order.
 */
export function linkedTaskCards(
  s: Snapshot,
  aircraftUuid: string,
  link: TaskLink,
): TaskCard[] {
  return (s.taskCards ?? []).filter(
    (t) =>
      t.aircraftUuid === aircraftUuid &&
      t[linkField[link.kind]] === link.uuid &&
      (link.kind === "workOrder" || !t.workOrderUuid),
  );
}

/**
 * The cards a record offers to link: the aircraft's writable cards that are
 * neither completed nor canceled, with no record of that kind yet. A work
 * order takes job cards, never templates; any other record takes cards that
 * are not on a work order.
 *
 * @returns In snapshot order.
 */
export function linkableTaskCards(
  s: Snapshot,
  aircraftUuid: string,
  link: TaskLink,
): TaskCard[] {
  return (s.taskCards ?? []).filter(
    (t) =>
      t.aircraftUuid === aircraftUuid &&
      !t[linkField[link.kind]] &&
      (link.kind === "workOrder" ? !isTaskTemplate(t) : !t.workOrderUuid) &&
      !isTaskClosed(t) &&
      taskWritable(s, t),
  );
}

/**
 * Whether the user may change which cards a record links: maintenance access
 * to its aircraft and, for a work order, the order still open.
 */
export function taskLinksWritable(
  s: Snapshot,
  aircraftUuid: string,
  link: TaskLink,
) {
  return (
    can(s, aircraftUuid, "maintenance") &&
    (link.kind !== "workOrder" ||
      !!s.workOrders?.some((w) => w.uuid === link.uuid && isOpenWorkOrder(w)))
  );
}

/**
 * Whether the editor keeps a saved card's link as it is: a work-order copy
 * keeps every link, and a template its empty work order and each record it
 * was saved with. A new card keeps none.
 */
export function taskLinkLocked(
  card: TaskCard | undefined,
  field: TaskLinkField,
) {
  if (!card) return false;
  if (card.sourceTaskCardUuid) return true;
  return isTaskTemplate(card) && (field === "workOrderUuid" || !!card[field]);
}

/**
 * Why `user` may not record each signoff on a job card, in the words
 * {@link saveTaskCard} refuses with; undefined for a signoff they may record.
 * The job-card screens show the reason when a signoff button is clicked. A
 * signoff already recorded may be recorded again, and a new technician
 * signoff clears the inspection's. A blank completion date refuses only the
 * inspection: the technician's signoff fills it in.
 *
 * @param card - The job card as stored.
 * @param user - The signed-in user.
 * @param today - The device's date, which the inspector's certificate and a
 *   completion date a person entered are judged on. A date the app filled
 *   in is never found in the future ({@link latestCompletionDate}).
 * @returns A refusal per signoff, before connection and access
 *   ({@link taskReadOnlyReason}).
 */
export function signoffRefusals(
  card: SignoffCard,
  user: Signer,
  today: string,
) {
  const latest = latestCompletionDate(card, today);
  return {
    technician: signoffRefusal(card, user, "technician", today, latest),
    inspection: signoffRefusal(card, user, "inspection", today, latest),
  };
}

/**
 * The latest completion date a screen takes for a job card. A person may
 * enter no date after their own day. The server dates a card by the records
 * time zone, which can be a day ahead of the device, so the date it filled
 * in is taken as it stands.
 *
 * @param stored - The stored card, if any.
 * @param today - The device's date.
 * @returns `today`, or the date the app filled in when that is later.
 */
export function latestCompletionDate(
  stored: CompletionDating | undefined,
  today: string,
) {
  const filled = stored?.completionDateFilled ? stored.completionDate : "";
  return filled > today ? filled : today;
}

/**
 * Whether a completion date is one a person entered, which nothing changes,
 * and not one the app filled in, which the first technician's signoff brings
 * up to the day of signing.
 *
 * @param sent - The card's fields as a save would send them.
 * @param stored - The stored card, if any.
 * @returns True for any date but the one the app filled in on the stored
 *   card, sent back unchanged; false for a blank date.
 */
export function hasEnteredCompletionDate(
  sent: Pick<TaskCardFields, "completionDate">,
  stored: TaskCard | undefined,
) {
  const filled =
    !!stored?.completionDateFilled &&
    sent.completionDate === stored.completionDate;
  return !!sent.completionDate && !filled;
}

/**
 * The fields of a new, empty job card for an aircraft, Ready to be worked
 * and signed. Linked to an inspection, service requirement or discrepancy it
 * is a template, which {@link saveTaskCard} stores as a draft.
 */
export function taskCardDefaults(aircraftUuid: string): TaskCardFields {
  return {
    aircraftUuid,
    cardNumber: "",
    title: "",
    workOrderUuid: "",
    inspectionUuid: "",
    componentUuid: "",
    requirementUuid: "",
    discrepancyUuid: "",
    description: "",
    includeInLogbook: false,
    logbookPhrase: "Performed",
    maintenanceReference: "",
    referenceRevision: "",
    referenceDate: "",
    applicability: "",
    steps: [],
    assignedTechnician: "",
    estimatedLabor: null,
    requiredParts: "",
    requiredTools: "",
    prerequisiteUuids: [],
    prerequisites: "",
    findings: "",
    actualWork: "",
    measurements: "",
    actualLabor: null,
    completionDate: "",
    partsUsed: [],
    inspectionSignoffRequired: false,
    functionalTestRequired: false,
    functionalTestOutcome: "not-required",
    functionalTestResults: "",
    status: "ready",
  };
}

/**
 * The fields with a record linked, filling a blank title, ATA chapter,
 * manual reference and component from an inspection or requirement, and a
 * blank title from a discrepancy.
 */
export function applyTaskLink(
  s: Snapshot,
  fields: TaskCardFields,
  link: TaskLink,
): TaskCardFields {
  const next = { ...fields, [linkField[link.kind]]: link.uuid };
  if (link.kind === "inspection") {
    const i = s.inspections.find((i) => i.uuid === link.uuid);
    next.title ||= i ? `${i.reference}: ${i.description}` : "";
    next.ataChapter ??= i?.ataChapter;
    next.manualReference ??= i?.manualReference;
    next.componentUuid ||= i?.componentUuid ?? "";
  } else if (link.kind === "discrepancy")
    next.title ||=
      s.discrepancies.find((d) => d.uuid === link.uuid)?.description ?? "";
  else if (link.kind === "componentRequirement") {
    const r = s.management?.find(
      (r) => r.kind === "componentRequirement" && r.uuid === link.uuid,
    );
    if (r?.kind === "componentRequirement") {
      next.title ||= r.description;
      next.manualReference ??= r.manualReference;
      next.componentUuid ||= r.componentUuid;
    }
  }
  return next;
}

/**
 * Template steps copied onto a new job card. Steps are retired: they stay
 * readable as instructions but are never signoff points.
 */
export const copyTemplateSteps = (steps: TaskStep[]): TaskStep[] =>
  steps.map((step) => ({
    ...step,
    uuid: crypto.randomUUID(),
    result: "",
    measurement: null,
    signoffRequired: false,
  }));

/**
 * Saves, signs, links or unlinks one job card, as the signed-in user.
 *
 * Editing anything but the status clears every signoff, because signed work
 * may not change under a signature, and so does setting a card back to
 * draft; the change-log row a user's command records keeps them in its
 * "before". A step signoff clears the card's technician and inspection
 * signoffs. New cards are numbered
 * `TC-<year>-<nnnn>`, the first number free in the Flight Program; a
 * stored number never changes.
 *
 * A completed or canceled card, and a card on a closed work order, can be
 * changed like any other (ADR-0028), without changing the order, its items,
 * its logbook entry or any compliance record. A completed card whose
 * signoffs a change clears is stored as Ready, never completed without them;
 * setting a card back to completed needs everything completing does. Such a
 * card takes no signoff and no link until it is Ready, and a closed order's
 * card keeps its parts used and its evidence.
 *
 * A job card's blank completion date takes the records date on every save,
 * so nobody types it, except a save that cancels the card; filling it in is
 * not an edit that clears signoffs. The card remembers that the app filled
 * it in (`completionDateFilled`): the technician's signoff brings such a
 * date, or a blank one, up to the records date of the signing, while a date
 * a person entered is never changed. A date sent back as stored stays the
 * app's, unless the save keeps it as the person's (`keepCompletionDate`);
 * any other date sent is the person's. A template holds no
 * completion date: a Ready card that is, or becomes, one is stored as a
 * draft without the date the app filled in, and a signed card or a date a
 * person entered is refused as one.
 *
 * @param s - The snapshot; its job cards are replaced on success and
 *   untouched on a refusal.
 * @param now - The time to record; the clock by default.
 * @param numbering - The records date a blank completion date takes and
 *   whose year a new number takes, and the program's card numbers to compare
 *   in place of the snapshot's ({@link Numbering}, with
 *   {@link cardNumberPrefix}).
 * @returns The card as saved, one version on.
 * @throws {Rejection} Every refusal of the command, checked in a fixed order;
 *   as {@link validateManualReference}. Among them: "Archived job cards are
 *   read-only."; "Job card maintenance access denied."; "Set this completed
 *   (or canceled) job card back to Ready before signing it." (and "before
 *   linking it", for a link); "Select an open work order for this aircraft."
 *   for a card that joins an order which is not open; "Parts used cannot
 *   change on a closed work order's job card."
 * @throws {Error} "Job card not found." for a sign, link or unlink of a card
 *   that does not exist, which the access check refuses first.
 * @throws {z.ZodError} On an invalid command or card.
 */
export function saveTaskCard(
  s: Snapshot,
  raw: TaskCardCommand,
  now = Date.now(),
  numbering: Numbering = {},
): TaskCard {
  const c = taskCardCommandSchema.parse(raw);
  const prior = admittedPrior(s, c);
  const aircraftUuid =
    c.action === "save" ? c.fields.aircraftUuid : prior!.aircraftUuid;
  const draft =
    c.action === "sign"
      ? signTaskCard(s, c, prior!, now, recordsToday(numbering, now))
      : c.action === "unlink"
        ? unlinkTaskCard(s, c, prior!)
        : editTaskCard(s, c, prior, aircraftUuid, now, numbering);
  const next = taskCardSchema.parse({
    ...draft,
    updatedAt: now,
    version: c.version + 1,
  });
  s.taskCards = [
    ...(s.taskCards ?? []).filter((t) => t.uuid !== next.uuid),
    next,
  ];
  return next;
}

/**
 * Runs a job-card command the user sent, as {@link saveTaskCard}, and adds
 * its "taskCard.<action>" change-log entry with the card before and after.
 * Work orders, template activation and CSV imports save cards through
 * saveTaskCard and log for themselves.
 *
 * @param numbering - As {@link saveTaskCard}.
 * @returns The card as saved.
 * @throws As {@link saveTaskCard}.
 */
export function applyTaskCardCommand(
  s: Snapshot,
  raw: TaskCardCommand,
  now = Date.now(),
  numbering: Numbering = {},
): TaskCard {
  const before = s.taskCards?.find((t) => t.uuid === raw.uuid);
  const next = saveTaskCard(s, raw, now, numbering);
  s.audit.unshift(
    auditEntry(
      s,
      {
        action: "taskCard." + raw.action,
        entityUuid: next.uuid,
        aircraftUuid: next.aircraftUuid,
        before,
        after: next,
      },
      now,
    ),
  );
  return next;
}

type SignCommand = Extract<TaskCardCommand, { action: "sign" }>;
type UnlinkCommand = Extract<TaskCardCommand, { action: "unlink" }>;
type EditCommand = Extract<TaskCardCommand, { action: "save" | "link" }>;
type DatedFields = TaskCardFields & Pick<TaskCard, "completionDateFilled">;
type Signature = NonNullable<TaskCard["technicianSignoff"]>;

// The checks every job card command passes before its action runs.
function admittedPrior(s: Snapshot, c: TaskCardCommand) {
  if (s.archivedTaskCards?.some((card) => card.uuid === c.uuid))
    throw new Rejection("Archived job cards are read-only.");
  const prior = s.taskCards?.find((t) => t.uuid === c.uuid);
  const aircraftUuid =
    c.action === "save" ? c.fields.aircraftUuid : prior?.aircraftUuid;
  if (!aircraftUuid || !can(s, aircraftUuid, "maintenance"))
    throw new Rejection("Job card maintenance access denied.");
  if (prior && prior.aircraftUuid !== aircraftUuid)
    throw new Rejection("A job card cannot change aircraft.");
  if ((prior?.version ?? 0) !== c.version)
    throw new Rejection("Job card changed. Reopen it before saving.");
  if (!prior && c.action !== "save") throw new Error("Job card not found.");
  return prior;
}

// The records date a save dates and numbers by: the server's, else the
// runtime's local date (the demo).
const recordsToday = (numbering: Numbering, now: number) =>
  numbering.today ?? localDate(now);

/**
 * Whether a job card holds any signoff: technician, inspection or step.
 *
 * @param t - The card's signoffs.
 * @returns True when one or more is recorded.
 */
export const isTaskSigned = (
  t: Pick<TaskCard, "technicianSignoff" | "inspectionSignoff" | "stepSignoffs">,
) =>
  !!t.technicianSignoff ||
  !!t.inspectionSignoff ||
  Object.keys(t.stepSignoffs).length > 0;

function signTaskCard(
  s: Snapshot,
  c: SignCommand,
  prior: TaskCard,
  now: number,
  today: string,
): TaskCard {
  const refusal = signoffRefusal(prior, s.user, c.kind, latestLocalDate(now));
  if (refusal) throw new Rejection(refusal);
  const signature = { userId: s.user.id, name: s.user.name, at: now };
  const next = { ...prior, stepSignoffs: { ...prior.stepSignoffs } };
  if (c.kind === "step") return signStep(next, c.stepUuid, signature);
  if (c.kind === "inspection") return { ...next, inspectionSignoff: signature };
  // Previously recorded steps are history, not a signoff prerequisite. The
  // first technician's signoff dates work no person dated: 14 CFR 43.9(a)(2)
  // asks for the date the work was completed, and a date an earlier save
  // filled in is only the day of that save. A repeat signoff keeps the date,
  // because a signed record's date is never edited.
  const keep =
    !!prior.technicianSignoff || hasEnteredCompletionDate(prior, prior);
  const dated = keep ? {} : filledIn(today);
  return {
    ...next,
    ...dated,
    technicianSignoff: signature,
    inspectionSignoff: null,
  };
}

const filledIn = (completionDate: string) =>
  ({ completionDate, completionDateFilled: true }) as const;

// What signTaskCard refuses before it signs, in the order it checks; the
// screens show it when a signoff button is clicked. The server judges every
// date on `asOf`, the latest date anywhere; a screen judges on the device's
// date and takes a later date the app filled in (latestCompletionDate).
function signoffRefusal(
  card: SignoffCard,
  user: Signer,
  kind: SignCommand["kind"],
  asOf: string,
  latestCompletion = asOf,
) {
  if (isTaskTemplate(card))
    return "Sign the work-order job card, not the reusable template.";
  if (isTaskClosed(card))
    return `Set this ${card.status} job card back to Ready before signing it.`;
  if (card.status === "draft") return "Make the task ready before signing.";
  if (kind === "step") return undefined;
  if (card.completionDate > latestCompletion) return SIGNING_DATE_REFUSAL;
  if (kind === "technician") return undefined;
  // The technician's signoff dates every card the app signs, so only imported
  // or older records reach the inspector signed but undated. The base refused
  // them before the inspector's own checks; an unsigned card, such as a fresh
  // work-order copy, still says the technician signs first.
  const undated = !!card.technicianSignoff && !card.completionDate;
  return undated ? SIGNING_DATE_REFUSAL : inspectorRefusal(card, user, asOf);
}

function signStep(
  next: TaskCard,
  stepUuid: string | undefined,
  signature: Signature,
): TaskCard {
  const step = next.steps.find((step) => step.uuid === stepUuid);
  if (!step || !step.signoffRequired)
    throw new Rejection("Select a required step signoff point.");
  validateStep(step);
  next.stepSignoffs[step.uuid] = signature;
  return { ...next, technicianSignoff: null, inspectionSignoff: null };
}

// The inspection signoff is the 14 CFR 43.7 approval: a second, certificated
// person after the technician.
function inspectorRefusal(card: SignoffCard, user: Signer, asOf: string) {
  if (!card.technicianSignoff)
    return "Technician signoff is required before inspection signoff.";
  if (card.technicianSignoff.userId === user.id)
    return "Inspection signoff must be by a different person than the technician.";
  return inspectorCertificateProblem(user, asOf);
}

function unlinkTaskCard(
  s: Snapshot,
  c: UnlinkCommand,
  prior: TaskCard,
): TaskCard {
  if (!canUnlinkTaskCard(s, prior, c.link))
    throw new Rejection(
      "Only unsigned job cards without recorded work or a work-order link can be removed from this item.",
    );
  return { ...prior, [linkField[c.link.kind]]: "" };
}

function editTaskCard(
  s: Snapshot,
  c: EditCommand,
  prior: TaskCard | undefined,
  aircraftUuid: string,
  now: number,
  numbering: Numbering,
): TaskCard {
  const today = recordsToday(numbering, now);
  if (c.action === "link") assertLinkOpen(prior!, c.link);
  const sent =
    c.action === "save"
      ? c.fields
      : applyTaskLink(s, taskCardFieldsSchema.parse(prior), c.link);
  const fields = asTemplate(c, sent, prior);
  validateLinks(s, fields, prior);
  assertPartsKeptOnClosedOrder(s, fields, prior);
  const owner = s.aircraft.find((a) => a.uuid === aircraftUuid)?.programUuid;
  for (const part of fields.partsUsed)
    validatePartUsed(s, part, prior, owner, now);
  validateContent(s, fields, prior, now);
  validatePrerequisites(s, c.uuid, fields, aircraftUuid);
  const cardNumber = assignCardNumber(
    numbering.numbers ?? programCards(s, fields.aircraftUuid),
    c.uuid,
    fields,
    prior,
    today,
  );
  // Dated after validation: only a date a person sent can be in the future.
  const dating = completionDating(c, fields, prior, today);
  return storedCard(s, c, { ...fields, cardNumber, ...dating }, prior, {
    now,
    today,
  });
}

// A template is never worked or signed. A card whose stored copy is signed,
// or that holds recorded work or a date a person entered, is refused as one
// whatever status is sent, so no signoff, result or entered date is lost to
// it. Otherwise a Ready card that is, or becomes, a template is stored as a
// draft without the date the app filled in, so the status new job cards
// start in never stops a card being kept as a template.
function asTemplate(
  c: EditCommand,
  sent: TaskCardFields,
  prior: TaskCard | undefined,
): TaskCardFields {
  if (!isTaskTemplate(sent)) return sent;
  const status = sent.status === "ready" ? "draft" : sent.status;
  const instructionsOnly =
    !(prior && isTaskSigned(prior)) &&
    !isPersonsDate(c, sent, prior) &&
    !hasTaskExecution(sent) &&
    taskStatusChoices(sent).includes(status);
  if (!instructionsOnly)
    throw new Rejection(
      "Reusable templates contain instructions only. Record work results and completion on a work-order job card.",
    );
  return { ...sent, completionDate: "", status };
}

// The completion date a save or a link stores, and whether the app filled
// it in. A person's date stays theirs and the app's own stays the app's. A
// blank one takes the records date on a save, so nobody has to type it; not
// on a link, which is not a save, nor on a template (asTemplate), nor on a
// save that cancels the card, since work called off was never completed.
function completionDating(
  c: EditCommand,
  fields: TaskCardFields,
  prior: TaskCard | undefined,
  today: string,
) {
  const sent = fields.completionDate;
  if (isPersonsDate(c, fields, prior)) return { completionDate: sent };
  if (sent) return filledIn(sent);
  const fills =
    c.action === "save" &&
    !isTaskTemplate(fields) &&
    fields.status !== "canceled";
  return fills ? filledIn(today) : { completionDate: "" };
}

// Whether the date a save or link would store is a person's: one they sent,
// or the app's own that the save keeps as the day the work was completed
// (keepCompletionDate), which the date field cannot say by itself because
// picking the same date again changes nothing.
const isPersonsDate = (
  c: EditCommand,
  fields: TaskCardFields,
  prior: TaskCard | undefined,
) =>
  hasEnteredCompletionDate(fields, prior) ||
  (!!fields.completionDate && c.action === "save" && !!c.keepCompletionDate);

function assertLinkFree(prior: TaskCard, link: TaskLink) {
  const linked = prior[linkField[link.kind]];
  if (linked && linked !== link.uuid)
    throw new Rejection(
      "This job card is already linked to another record of this type.",
    );
}

// The screens never offer a link on a completed or canceled card, so the
// command is refused here too rather than clearing its signoffs unseen.
function assertLinkOpen(prior: TaskCard, link: TaskLink) {
  if (isTaskClosed(prior))
    throw new Rejection(
      `Set this ${prior.status} job card back to Ready before linking it.`,
    );
  assertLinkFree(prior, link);
}

function validateLinks(s: Snapshot, f: TaskCardFields, prior?: TaskCard) {
  if (
    JSON.stringify(f.manualReference) !== JSON.stringify(prior?.manualReference)
  )
    validateManualReference(s, f.manualReference);
  assertSourceLinksKept(f, prior);
  if (f.workOrderUuid) {
    const w = s.workOrders?.find((w) => w.uuid === f.workOrderUuid);
    // A card stays on its order after the order closes, and can still be
    // changed there; only joining an order needs it open.
    const joining = f.workOrderUuid !== prior?.workOrderUuid;
    if (
      !w ||
      w.aircraftUuid !== f.aircraftUuid ||
      (joining && !isOpenWorkOrder(w))
    )
      throw new Rejection("Select an open work order for this aircraft.");
  }
  if (f.inspectionUuid && f.inspectionUuid !== prior?.inspectionUuid) {
    const i = s.inspections.find((i) => i.uuid === f.inspectionUuid);
    if (!i || i.aircraftUuid !== f.aircraftUuid || i.archived)
      throw new Rejection("Inspection is unavailable for this aircraft.");
  }
  if (f.discrepancyUuid && f.discrepancyUuid !== prior?.discrepancyUuid) {
    const d = s.discrepancies.find((d) => d.uuid === f.discrepancyUuid);
    if (!d || d.aircraftUuid !== f.aircraftUuid || d.status !== "open")
      throw new Rejection("Discrepancy is unavailable for this aircraft.");
  }
  assertComponentLinks(s, f, prior);
}

// A template stays on its source until a work order copies it; a copy keeps
// its source's links; a saved work-order link is permanent.
function assertSourceLinksKept(f: TaskCardFields, prior?: TaskCard) {
  if (
    prior &&
    isTaskTemplate(prior) &&
    (f.workOrderUuid ||
      (prior.inspectionUuid && f.inspectionUuid !== prior.inspectionUuid) ||
      (prior.requirementUuid && f.requirementUuid !== prior.requirementUuid) ||
      (prior.discrepancyUuid && f.discrepancyUuid !== prior.discrepancyUuid))
  )
    throw new Rejection(
      "Keep the reusable job card template attached to its source. Add the source to a work order to create an independent job card.",
    );
  if (
    prior?.sourceTaskCardUuid &&
    (f.inspectionUuid !== prior.inspectionUuid ||
      f.requirementUuid !== prior.requirementUuid ||
      f.discrepancyUuid !== prior.discrepancyUuid ||
      f.componentUuid !== prior.componentUuid)
  )
    throw new Rejection("A work-order copy must keep its source links.");
  if (prior?.workOrderUuid && f.workOrderUuid !== prior.workOrderUuid)
    throw new Rejection("A saved work order link cannot be changed.");
}

function assertComponentLinks(
  s: Snapshot,
  f: TaskCardFields,
  prior?: TaskCard,
) {
  if (f.componentUuid && f.componentUuid !== prior?.componentUuid) {
    const c = s.management?.find(
      (c) => c.kind === "component" && c.uuid === f.componentUuid,
    );
    if (
      c?.kind !== "component" ||
      c.aircraftUuid !== f.aircraftUuid ||
      !c.installed
    )
      throw new Rejection("Component must be installed on this aircraft.");
  }
  const relinked =
    f.requirementUuid !== prior?.requirementUuid ||
    f.componentUuid !== prior?.componentUuid;
  if (!f.requirementUuid || !relinked) return;
  const r = s.management?.find(
    (r) => r.kind === "componentRequirement" && r.uuid === f.requirementUuid,
  );
  if (r?.kind !== "componentRequirement" || r.componentUuid !== f.componentUuid)
    throw new Rejection(
      "Service requirement must belong to the linked component.",
    );
}

function validatePartUsed(
  s: Snapshot,
  part: TaskPart,
  prior: TaskCard | undefined,
  owner: string | undefined,
  now: number,
) {
  if (part.source !== "stock") {
    if (part.stockUuid || part.locationUuid)
      throw new Rejection("Non-stock parts cannot link to inventory.");
    return;
  }
  const stock = findStoredLot(s, part, owner);
  const recorded = prior?.partsUsed.find(
    (p) =>
      p.uuid === part.uuid &&
      p.source === "stock" &&
      p.stockUuid === part.stockUuid,
  );
  // A part keeps the number it was recorded with when its stock item's part
  // number is corrected later; only a number entered now must match the item.
  if (
    part.partNumber !== stock.partNumber &&
    part.partNumber !== recorded?.partNumber
  )
    throw new Rejection("The part number must match the selected stock item.");
  assertLinkableLot(stock, !!recorded, now);
}

function findStoredLot(
  s: Snapshot,
  part: TaskPart,
  owner: string | undefined,
): Stock {
  const stock = s.management?.find(
    (r): r is Stock => r.kind === "stock" && r.uuid === part.stockUuid,
  );
  const location = s.management?.find(
    (r) => r.kind === "location" && r.uuid === part.locationUuid,
  );
  if (
    !stock ||
    !location ||
    stock.locationUuid !== location.uuid ||
    recordProgram(s, stock) !== owner ||
    recordProgram(s, location) !== owner
  )
    throw new Rejection(
      "Select a stock item and its inventory location in this aircraft’s Flight Program.",
    );
  return stock;
}

// Expired stock cannot be issued, so it cannot be newly linked as a part used.
// A lot linked before it expired stays, so the card can still be edited,
// signed and completed.
function assertLinkableLot(stock: Stock, linked: boolean, now: number) {
  if (!linked && expiredForUse(stock.expirationDate, now))
    throw new Rejection(
      `${stock.partNumber} expired on ${stock.expirationDate}. Expired stock cannot be linked as a part used; choose another lot or record a non-stock item.`,
    );
}

function validateContent(
  s: Snapshot,
  f: TaskCardFields,
  prior: TaskCard | undefined,
  now: number,
) {
  if (!prior && f.sourceKey && isImported(s, f))
    throw new Rejection(
      "This CSV task has already been imported for this parent record.",
    );
  if (!prior && !NEW_CARD_STATUSES.includes(f.status))
    throw new Rejection("New job cards must start as Ready or Draft.");
  if (f.completionDate > latestLocalDate(now))
    throw new Rejection(COMPLETION_DATE_IN_FUTURE);
  if (
    new Set(f.steps.map((x) => x.uuid)).size !== f.steps.length ||
    new Set(f.partsUsed.map((x) => x.uuid)).size !== f.partsUsed.length
  )
    throw new Rejection("Step and parts identifiers must be unique.");
  const inverted = f.steps.some(
    (step) =>
      step.lowerLimit !== null &&
      step.upperLimit !== null &&
      step.lowerLimit > step.upperLimit,
  );
  if (inverted)
    throw new Rejection("A step lower limit cannot exceed its upper limit.");
}

// A CSV row is imported once per parent record.
function isImported(s: Snapshot, f: TaskCardFields) {
  return !!s.taskCards?.some(
    (t) =>
      t.sourceKey === f.sourceKey &&
      t.aircraftUuid === f.aircraftUuid &&
      t.inspectionUuid === f.inspectionUuid &&
      t.requirementUuid === f.requirementUuid &&
      t.workOrderUuid === f.workOrderUuid,
  );
}

function validatePrerequisites(
  s: Snapshot,
  uuid: string,
  f: TaskCardFields,
  aircraftUuid: string,
) {
  if (new Set(f.prerequisiteUuids).size !== f.prerequisiteUuids.length)
    throw new Rejection("Prerequisites must be unique.");
  for (const id of f.prerequisiteUuids)
    validatePrerequisite(s, uuid, f, aircraftUuid, id);
}

// A template's prerequisites are templates; a work-order card's are cards on
// the same order; none may lead back to the card.
function validatePrerequisite(
  s: Snapshot,
  uuid: string,
  f: TaskCardFields,
  aircraftUuid: string,
  id: string,
) {
  const dependency = s.taskCards?.find((t) => t.uuid === id);
  if (
    dependency &&
    ((isTaskTemplate(f) && !isTaskTemplate(dependency)) ||
      (f.workOrderUuid && dependency.workOrderUuid !== f.workOrderUuid))
  )
    throw new Rejection(
      "Prerequisites must be templates for a template, or job cards on the same work order.",
    );
  if (id === uuid || !dependency || dependency.aircraftUuid !== aircraftUuid)
    throw new Rejection(
      "Prerequisites must be other job cards for this aircraft.",
    );
  if (reaches(s, id, uuid))
    throw new Rejection("Task prerequisites cannot form a cycle.");
}

function reaches(
  s: Snapshot,
  from: string,
  target: string,
  seen = new Set<string>(),
): boolean {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return (
    s.taskCards?.find((t) => t.uuid === from)?.prerequisiteUuids ?? []
  ).some((p) => reaches(s, p, target, seen));
}

// The program's cards, as numbers: those on aircraft of the card's program.
function programCards(s: Snapshot, aircraftUuid: string): NumberedRecord[] {
  const programUuid = s.aircraft.find(
    (a) => a.uuid === aircraftUuid,
  )!.programUuid;
  return (s.taskCards ?? [])
    .filter(
      (t) =>
        s.aircraft.find((a) => a.uuid === t.aircraftUuid)?.programUuid ===
        programUuid,
    )
    .map((t) => ({ uuid: t.uuid, number: t.cardNumber }));
}

function assignCardNumber(
  numbers: readonly NumberedRecord[],
  uuid: string,
  f: TaskCardFields,
  prior: TaskCard | undefined,
  today: string,
) {
  const cardNumber =
    f.cardNumber || prior?.cardNumber || firstFreeNumber(numbers, today);
  if (numbers.some((t) => t.uuid !== uuid && sameNumber(t, cardNumber)))
    throw new Rejection("Card number already exists in this program.");
  return cardNumber;
}

const sameNumber = (t: NumberedRecord, cardNumber: string) =>
  cardNumberKey(t.number) === cardNumberKey(cardNumber);

function firstFreeNumber(numbers: readonly NumberedRecord[], today: string) {
  const numbered = (n: number) =>
    cardNumberPrefix(today) + String(n).padStart(4, "0");
  let n = 1;
  while (numbers.some((t) => sameNumber(t, numbered(n)))) n++;
  return numbered(n);
}

// The card as a save stores it: its signoffs kept or cleared, a completed
// card whose content changed set back to Ready, and a card still completed
// complete.
function storedCard(
  s: Snapshot,
  c: EditCommand,
  f: DatedFields,
  prior: TaskCard | undefined,
  { now, today }: { now: number; today: string },
): TaskCard {
  // A draft is not ready to be signed, so a card set back to draft keeps no
  // signoff.
  const cleared =
    !prior || f.status === "draft" || isContentEdit(c, f, prior, today);
  const next = reopenForContentEdit(
    prior,
    withSignoffs(s, c, f, prior, cleared, now),
    cleared,
  );
  if (next.status === "completed") assertCompletable(next);
  return next;
}

// Status changes do not alter signed work; any other edit clears the
// signatures.
function withSignoffs(
  s: Snapshot,
  c: EditCommand,
  f: DatedFields,
  prior: TaskCard | undefined,
  cleared: boolean,
  now: number,
): TaskCard {
  return {
    ...f,
    sourceTaskCardUuid: prior?.sourceTaskCardUuid,
    sourceTaskCardVersion: prior?.sourceTaskCardVersion,
    workTaskUuid: prior?.workTaskUuid,
    uuid: c.uuid,
    version: c.version,
    createdAt: prior?.createdAt ?? now,
    createdBy: prior?.createdBy ?? s.user.id,
    updatedAt: now,
    technicianSignoff: cleared ? null : prior!.technicianSignoff,
    inspectionSignoff: cleared ? null : prior!.inspectionSignoff,
    stepSignoffs: cleared ? {} : prior!.stepSignoffs,
  };
}

// A signature covers the text it was given. A completed card whose content
// changes loses its signoffs, and a completed card without them is not one,
// so it is stored as Ready where the command says completed; a person who
// chose another status keeps it. The cleared signoffs stay in the change
// log, in the save's "before".
function reopenForContentEdit(
  prior: TaskCard | undefined,
  next: TaskCard,
  cleared: boolean,
): TaskCard {
  if (!cleared || prior?.status !== "completed") return next;
  return { ...next, status: statusAfterContentChange(next.status) };
}

// The parts used on a closed order's card are read into its logbook entry
// text, which is written when the order closes and not rewritten, so the card
// cannot disagree with it. Compared as the form sends them, apart from the key
// order a card stored by an older save may have.
function assertPartsKeptOnClosedOrder(
  s: Snapshot,
  fields: TaskCardFields,
  prior: TaskCard | undefined,
) {
  if (!prior?.workOrderUuid) return;
  const order = s.workOrders?.find((w) => w.uuid === prior.workOrderUuid);
  if (!order || isOpenWorkOrder(order)) return;
  const stored = taskCardFieldsSchema.parse(prior).partsUsed;
  if (JSON.stringify(fields.partsUsed) !== JSON.stringify(stored))
    throw new Rejection(
      "Parts used cannot change on a closed work order's job card.",
    );
}

// Whether a save stores more than a new status. Filling in the completion
// date, or keeping it as the person's, is the save's doing and not an edit,
// so the stored card is compared as this save would store it untouched. A
// cleared date refilled on a later day differs from the stored one: an edit.
function isContentEdit(
  c: EditCommand,
  f: DatedFields,
  prior: TaskCard,
  today: string,
) {
  const stored = { ...taskCardFieldsSchema.parse(prior), status: f.status };
  const dating = completionDating(c, stored, prior, today);
  return JSON.stringify({ ...stored, ...dating }) !== JSON.stringify(f);
}

// The completion date needs no check here: a save has filled it in, and
// validateContent refused a future one.
function assertCompletable(next: TaskCard) {
  const missing = [
    !next.technicianSignoff &&
      "Save the work, then record technician signoff before completing.",
    next.inspectionSignoffRequired &&
      !next.inspectionSignoff &&
      "Record the required inspection signoff before completing.",
  ].filter(Boolean);
  if (missing.length) throw new Rejection(missing.join("\n"));
}

function validateStep(step: TaskStep) {
  if (!step.result.trim())
    throw new Rejection("Record a result for every step.");
  const measured =
    step.measurementRequired ||
    step.lowerLimit !== null ||
    step.upperLimit !== null;
  if (measured && (step.measurement === null || !step.units))
    throw new Rejection("Record required step measurements and units.");
  if (
    step.measurement !== null &&
    ((step.lowerLimit !== null && step.measurement < step.lowerLimit) ||
      (step.upperLimit !== null && step.measurement > step.upperLimit))
  )
    throw new Rejection("A step measurement is outside its limits.");
}
