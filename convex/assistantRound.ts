/**
 * Responsibility: Bounds what a model's tool calls may ask before any of them
 *   runs (how many, which tools, how long an input or an id) and puts the
 *   results back in the model's order.
 * Layer: Server. Pure functions for convex/assistant.ts; no Convex functions,
 *   no I/O.
 * Dependencies: convex/assistantAdapter.ts, convex/assistantTools.ts (the
 *   per-round limit), src/domain/assistantTools.ts (the tool list).
 *
 * A model's tool calls are a provider's words, so nothing in them is trusted
 * to be small, known or few. The tool query runs only what this module has
 * cleared; every other call is still answered, because a provider rejects a
 * conversation in which a tool call has no result.
 */
import {
  providerFailure,
  type ToolCall,
  type ToolOutcome,
} from "./assistantAdapter";
import {
  MAX_TOOL_CALLS_PER_ROUND,
  type ToolCallResult,
} from "./assistantTools";
import { assistantToolSpecs } from "../src/domain/assistantTools";

/** The longest tool input, in characters, that is run. */
export const MAX_TOOL_INPUT_CHARS = 4000;
/** The longest tool-call id, in characters, that is accepted. */
export const MAX_TOOL_CALL_ID_CHARS = 64;
/**
 * The most tool calls one model turn may hold. Each one is answered and sent
 * back, so an answer with thousands is a broken or hostile one, not a request.
 */
export const MAX_TOOL_CALLS_PER_TURN = 4 * MAX_TOOL_CALLS_PER_ROUND;

const TOO_MANY = `Only ${MAX_TOOL_CALLS_PER_ROUND} tool calls run per turn; ask for fewer.`;
const INPUT_TOO_LONG = `Input is too long: at most ${MAX_TOOL_INPUT_CHARS} characters.`;
// The name is not repeated: it is the model's own text.
const UNKNOWN_TOOL = "Unknown tool.";
// Every refusal and every tool error is `{"error": "<reason>"}`.
const ERROR_PREFIX = '{"error":';

const TOOL_NAMES: ReadonlySet<string> = new Set(
  assistantToolSpecs().map((spec) => spec.name),
);

/** One call cleared to run, in the shape the tool query takes. */
export interface RunnableCall {
  id: string;
  name: string;
  input: string;
}

/** A turn's tool calls, sorted into those that run and those refused. */
export interface RoundPlan {
  /** Every call's id, in the model's order. */
  ids: string[];
  /** Per call, in order: its refusal as JSON text, or undefined if it runs. */
  refusals: (string | undefined)[];
  /** The calls that run, in the model's order. */
  toRun: RunnableCall[];
}

/**
 * Decides which of a turn's tool calls may run.
 *
 * @param calls - The calls the model asked for, in its order.
 * @returns The plan: the first eight calls that name a known tool with an
 *   input of at most 4,000 characters run; each other call is refused with
 *   `{"error":"Only 8 tool calls run per turn; ask for fewer."}` (past the
 *   eighth), `{"error":"Unknown tool."}` or `{"error":"Input is too long: at
 *   most 4000 characters."}`.
 * @throws {ConvexError} "Ask AI could not reach its provider. Try again
 *   later." for more than 32 calls or an id over 64 characters: the turn is
 *   not an answer, so nothing runs.
 */
export function planRound(calls: readonly ToolCall[]): RoundPlan {
  if (
    calls.length > MAX_TOOL_CALLS_PER_TURN ||
    calls.some((c) => c.id.length > MAX_TOOL_CALL_ID_CHARS)
  )
    throw providerFailure();
  const refusals = calls.map(refusalOf);
  return {
    ids: calls.map((c) => c.id),
    refusals,
    toRun: calls.flatMap((c, i) =>
      refusals[i] === undefined
        ? [{ id: c.id, name: c.name, input: c.inputJson }]
        : [],
    ),
  };
}

/**
 * Puts the results of the calls that ran together with the refusals of those
 * that did not, as the model reads them.
 *
 * @param plan - The plan the calls were run from.
 * @param ran - The tool query's results, one per call in `plan.toRun`.
 * @returns One outcome per call of the turn, in the model's order. An outcome
 *   is an error when its content is a `{"error": …}` object.
 * @throws {Error} "Tool round returned <n> results for <m> calls." when the
 *   counts differ, which only a bug can cause.
 */
export function mergeRound(
  plan: RoundPlan,
  ran: readonly ToolCallResult[],
): ToolOutcome[] {
  if (ran.length !== plan.toRun.length)
    throw new Error(
      `Tool round returned ${ran.length} results for ${plan.toRun.length} calls.`,
    );
  let next = 0;
  return plan.ids.map((id, i) => {
    const content = plan.refusals[i] ?? ran[next++].content;
    return { id, content, isError: content.startsWith(ERROR_PREFIX) };
  });
}

function refusalOf(call: ToolCall, index: number): string | undefined {
  if (index >= MAX_TOOL_CALLS_PER_ROUND) return errorJson(TOO_MANY);
  if (!TOOL_NAMES.has(call.name)) return errorJson(UNKNOWN_TOOL);
  if (call.inputJson.length > MAX_TOOL_INPUT_CHARS)
    return errorJson(INPUT_TOO_LONG);
  return undefined;
}

function errorJson(error: string): string {
  return JSON.stringify({ error });
}
