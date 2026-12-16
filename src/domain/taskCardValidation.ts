/**
 * Responsibility: The warnings a job card form shows before saving, the
 *   notices that a save or an upload clears the signoffs of a signed card,
 *   and why one of its signoff buttons cannot sign.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: zod; src/domain/model.ts, taskCards.ts.
 */
import { ZodError } from "zod";
import { localDate, type Snapshot } from "./model";
import {
  isTaskClosed,
  isTaskSigned,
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
// A completed or canceled card takes no signoff until it is set back to
// Ready, so the save a signoff click starts must never be the one that
// closes an open card: the person chose to sign, not to close it.
const closingChanges = (status: TaskCard["status"]) =>
  `Your unsaved changes would set the job card to ${status}, and a ${status} job card cannot be signed. Sign it before changing the status, or set the status back.`;
// Shown beside a save that clears the signoffs of a completed or canceled
// card, and beside the evidence upload that does.
const REOPENS_CARD =
  "Saving these changes sets this job card back to Ready and clears its signoffs.";
const CLEARS_SIGNOFFS = "Saving these changes clears this job card's signoffs.";
const EVIDENCE_REOPENS_CARD =
  "Adding evidence sets this job card back to Ready and clears its signoffs.";
const EVIDENCE_CLEARS_SIGNOFFS =
  "Adding evidence clears this job card's signoffs.";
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
 * What saving would do to the signoffs of a signed, completed or canceled
 * card, said before the save: a change to its content, or to a draft, clears
 * them, and a completed card is also set back to Ready; a change of its
 * status alone keeps them. The notice is not a refusal: the save goes ahead,
 * and the cleared signoffs stay in the change log, in the save's "before".
 *
 * @param s - The snapshot; never changed.
 * @param save - The save the form would send.
 * @returns "Saving these changes sets this job card back to Ready and clears
 *   its signoffs." when the save would store the card as Ready without them;
 *   "Saving these changes clears this job card's signoffs." when it would
 *   clear them under another status; else undefined, also when the save
 *   would be refused.
 */
export function taskCardReopenNotice(
  s: Snapshot,
  save: TaskCardSave,
): string | undefined {
  const stored = s.taskCards?.find((t) => t.uuid === save.uuid);
  if (!stored || !isTaskClosed(stored) || !isTaskSigned(stored))
    return undefined;
  const preview = previewSave(s, save);
  if (!("card" in preview) || isTaskSigned(preview.card)) return undefined;
  return preview.card.status === "ready" ? REOPENS_CARD : CLEARS_SIGNOFFS;
}

/**
 * What adding evidence to a card would do to its signoffs, said beside the
 * upload: evidence is part of what was signed, so a signed card loses its
 * signoffs, and a completed one is set back to Ready.
 *
 * @param card - The stored card.
 * @returns "Adding evidence sets this job card back to Ready and clears its
 *   signoffs." for a signed, completed card; "Adding evidence clears this
 *   job card's signoffs." for another signed card; else undefined.
 */
export function evidenceSignoffNotice(card: TaskCard): string | undefined {
  if (!isTaskSigned(card)) return undefined;
  return card.status === "completed"
    ? EVIDENCE_REOPENS_CARD
    : EVIDENCE_CLEARS_SIGNOFFS;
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
 *   back." for changes that complete or cancel an open card; "Your unsaved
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
  // A closed card is judged by the signoff's own refusal, which says to set
  // it back to Ready; only an open card the changes would close is told so.
  if (isTaskClosed(card) && !isTaskClosed(initial))
    return closingChanges(card.status);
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
