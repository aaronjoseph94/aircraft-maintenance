/**
 * Responsibility: An Ask AI chat's contract between the browser and the
 *   server: the earlier turns a question may carry, their limits, and where
 *   an answer came from.
 * Layer: Domain. Pure rules shared by the browser and Convex; no I/O.
 * Dependencies: zod, ./assistantSettings (question length).
 *
 * The chat lives only in the browser's memory and the server stores none of
 * it. A follow-up carries a few earlier turns so "and the next one?" makes
 * sense; every token they add is billed and metered like the question's.
 */
import { z } from "zod";
import { ASSISTANT_QUESTION_MAX_LENGTH } from "./assistantSettings";

/** The most earlier turns a question carries; older ones are dropped. */
export const ASSISTANT_HISTORY_MAX_TURNS = 3;
/**
 * The longest earlier answer a question carries, in characters. A model turn
 * can run to about 16,000; the start of an answer holds what a follow-up
 * refers to, and the cap keeps a follow-up's cost near a fresh question's.
 */
export const ASSISTANT_HISTORY_ANSWER_MAX_LENGTH = 4000;

// One text for every fault, so a refusal never says which turn or why.
const HISTORY_MESSAGE = "Ask AI takes up to 3 earlier questions and answers.";
const ELLIPSIS = "…";
// UTF-16 code units 0xD800 to 0xDBFF open a two-unit character.
const HIGH_SURROGATE_MIN = 0xd800;
const HIGH_SURROGATE_MAX = 0xdbff;
// The tool whose results come from the user guide, not from records.
const GUIDE_TOOL = "search_help";

/** One earlier question and the answer Ask AI gave it. */
export interface AssistantExchange {
  question: string;
  answer: string;
}

/** Where an answer's facts came from: the person's records, or the guide. */
export type AssistantSource = "records" | "guide";

/** The order sources are listed in, records first. */
export const ASSISTANT_SOURCES: readonly AssistantSource[] = [
  "records",
  "guide",
];

/**
 * Earlier turns as a question carries them: at most
 * ASSISTANT_HISTORY_MAX_TURNS, each question and answer trimmed and not
 * blank, each question at most ASSISTANT_QUESTION_MAX_LENGTH and each answer
 * at most ASSISTANT_HISTORY_ANSWER_MAX_LENGTH characters.
 *
 * @throws {z.ZodError} From `parse()`, for every fault: "Ask AI takes up to
 *   3 earlier questions and answers."
 */
export const assistantHistorySchema = z
  .array(
    z.object({
      question: turnText(ASSISTANT_QUESTION_MAX_LENGTH),
      answer: turnText(ASSISTANT_HISTORY_ANSWER_MAX_LENGTH),
    }),
  )
  .max(ASSISTANT_HISTORY_MAX_TURNS, HISTORY_MESSAGE);

/**
 * The earlier turns to send with the next question: the newest
 * ASSISTANT_HISTORY_MAX_TURNS answered turns that are not blank, oldest
 * first, each trimmed, each question cut to ASSISTANT_QUESTION_MAX_LENGTH and
 * each answer to ASSISTANT_HISTORY_ANSWER_MAX_LENGTH with a closing "…".
 *
 * @param exchanges - The chat's answered turns, oldest first.
 * @returns Turns that always pass assistantHistorySchema.
 */
export function recentHistory(
  exchanges: readonly AssistantExchange[],
): AssistantExchange[] {
  return exchanges
    .map((exchange) => ({
      question: exchange.question.trim(),
      answer: exchange.answer.trim(),
    }))
    .filter((exchange) => exchange.question !== "" && exchange.answer !== "")
    .slice(-ASSISTANT_HISTORY_MAX_TURNS)
    .map((exchange) => ({
      question: clip(exchange.question, ASSISTANT_QUESTION_MAX_LENGTH),
      answer: clipWithEllipsis(
        exchange.answer,
        ASSISTANT_HISTORY_ANSWER_MAX_LENGTH,
      ),
    }));
}

/**
 * Where a read tool's results come from: search_help reads the user guide
 * and glossary; every other tool reads records.
 *
 * @param toolName - A tool's name.
 * @returns "guide" for search_help, else "records".
 */
export function toolSource(toolName: string): AssistantSource {
  return toolName === GUIDE_TOOL ? "guide" : "records";
}

// A provider answers an empty message with an error, after the question has
// been counted, so a blank turn is refused here rather than sent.
function turnText(max: number) {
  return z.string().trim().min(1, HISTORY_MESSAGE).max(max, HISTORY_MESSAGE);
}

// A cut through an emoji leaves half of it, which cannot be sent as text.
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const lastKept = text.charCodeAt(max - 1);
  const splitsPair =
    lastKept >= HIGH_SURROGATE_MIN && lastKept <= HIGH_SURROGATE_MAX;
  return text.slice(0, splitsPair ? max - 1 : max);
}

function clipWithEllipsis(text: string, max: number): string {
  return text.length <= max ? text : clip(text, max - 1) + ELLIPSIS;
}
