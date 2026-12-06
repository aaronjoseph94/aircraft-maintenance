/**
 * Responsibility: The warnings a job card form shows before saving, and why
 *   one of its signoff buttons cannot sign.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: zod; src/domain/model.ts, taskCards.ts.
 */
import { ZodError } from "zod";
import { localDate, type Snapshot } from "./model";
import {
  isTaskClosed,
  saveTaskCard,
  signoffRefusals,
  taskCardFieldsSchema,
  taskReadOnlyReason,
  type TaskCard,
  type TaskCardSave,
} from "./taskCards";

// Shown in place of "Technician signoff is required…", which would puzzle
// an inspector looking at a card the technician has signed.
const CHANGES_CLEAR_TECHNICIAN =
  "Your unsaved changes would clear the technician signoff. Save the job card and have the technician sign again before the inspection signoff.";
// A closed card takes no signoff and cannot be reopened, so the save a
// signoff click starts must never be the one that closes it.
const closingChanges = (status: TaskCard["status"]) =>
  `Your unsaved changes would set the job card to ${status}, and a ${status} job card cannot be signed. Sign it before changing the status, or set the status back.`;
type SavePreview = { card: TaskCard } | { warnings: string[] };

/**
 * The messages a job card form shows for a refused save.
 *
 * @param error - What the parse or save threw.
 * @returns For a ZodError, each issue's message, which names its field,
 *   prefixed "Step N: " or "Part N: " for one item of those lists; for another
 *   Error, its message lines; else "Unable to save the job card."
 */
export function taskCardValidationMessages(error: unknown): string[] {
  if (error instanceof ZodError) return error.issues.map(describeIssue);
  return error instanceof Error
    ? error.message.split("\n")
    : ["Unable to save the job card."];
}

/**
 * Previews a job card save with the real save rules, on a copy.
 *
 * @param s - The snapshot; never changed.
 * @param save - The save the form would send.
 * @returns The messages the save would refuse with; [] if it would succeed.
 */
export function taskCardSaveWarnings(
  s: Snapshot,
  save: TaskCardSave,
): string[] {
  const preview = previewSave(s, save);
  return "warnings" in preview ? preview.warnings : [];
}

/**
 * Why a signoff button on the job card form cannot sign now. The button
 * saves the form's unsaved changes first, so the signoff is judged on the
 * card that save would store, and nothing is saved for a signoff that could
 * not follow.
 *
 * @param s - The snapshot; never changed.
 * @param initial - The stored card.
 * @param unsaved - The save the button would send first; undefined for a
 *   form with no unsaved changes.
 * @param kind - The signoff the button records.
 * @returns Undefined when the click can sign; else the first of: why the
 *   stored card is read-only ({@link taskReadOnlyReason}); the messages a
 *   save of the changes would refuse with, one per line; "Your unsaved
 *   changes would set the job card to <status>, and a <status> job card
 *   cannot be signed. Sign it before changing the status, or set the status
 *   back." for changes that complete or cancel the card; "Your unsaved
 *   changes would clear the technician signoff. Save the job card and have
 *   the technician sign again before the inspection signoff."; the
 *   signoff's own refusal ({@link signoffRefusals}), judged on the device's
 *   date: a completion date a person entered may not be after it, while one
 *   the server filled in, by a records time zone that can be a day ahead,
 *   is never found in the future.
 */
export function taskCardSignoffRefusal(
  s: Snapshot,
  initial: TaskCard,
  unsaved: TaskCardSave | undefined,
  kind: "technician" | "inspection",
): string | undefined {
  const readOnly = taskReadOnlyReason(s, initial);
  if (readOnly) return readOnly;
  const preview = unsaved ? previewSave(s, unsaved) : { card: initial };
  if ("warnings" in preview) return preview.warnings.join("\n");
  const { card } = preview;
  // A save moves a card to no other aircraft and to no closed work order, so
  // closing it is the one way the changes can make a writable card read-only.
  if (isTaskClosed(card)) return closingChanges(card.status);
  const refusal = signoffRefusals(card, s.user, localDate())[kind];
  const clearsTechnician =
    kind === "inspection" &&
    !!initial.technicianSignoff &&
    !card.technicianSignoff;
  return refusal && clearsTechnician ? CHANGES_CLEAR_TECHNICIAN : refusal;
}

// The card a save of the form would store, by the real save rules on a copy
// of the snapshot, or the messages the save would refuse with.
function previewSave(s: Snapshot, save: TaskCardSave): SavePreview {
  // The fields are parsed apart from the command, so that an issue's path
  // starts at the field or list it names (describeIssue).
  const parsed = taskCardFieldsSchema.safeParse(save.fields);
  if (!parsed.success)
    return { warnings: taskCardValidationMessages(parsed.error) };
  try {
    const card = saveTaskCard(structuredClone(s), {
      ...save,
      fields: parsed.data,
    });
    return { card };
  } catch (error) {
    // A refused save is the preview's answer, shown to the user as warnings.
    return { warnings: taskCardValidationMessages(error) };
  }
}

function describeIssue(issue: ZodError["issues"][number]) {
  return `${listItemPrefix(issue.path)}${issue.message}`;
}

// A refusal of the whole list, such as too many parts, names no item.
function listItemPrefix([list, index]: PropertyKey[]) {
  if (typeof index !== "number") return "";
  if (list === "steps") return `Step ${index + 1}: `;
  if (list === "partsUsed") return `Part ${index + 1}: `;
  return "";
}
