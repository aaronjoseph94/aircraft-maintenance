/**
 * Responsibility: The one small interface Ask AI talks to a model provider
 *   through, the limits on what a call may take and what a provider may write
 *   back, the token counts a call is metered by, the messages a chat opens
 *   with, and the user-facing failures shared by both adapters.
 * Layer: Server. Plain helpers for convex/assistant.ts; no Convex functions,
 *   no network.
 * Dependencies: convex/values, src/domain/assistantCap.ts,
 *   src/domain/assistantChat.ts and src/domain/assistantTools.ts (types).
 *
 * Each adapter keeps its own provider-typed message history behind
 * AssistantConversation, so provider details (thinking blocks, tool call ids,
 * argument strings) never leak into the tool loop. A provider's own words
 * never reach a person: every failure becomes one of three fixed texts. The
 * chat's earlier turns are the caller's own text, so they enter a request
 * only through openingMessages, as plain user and assistant strings.
 */
import { ConvexError } from "convex/values";
import type { TokenUsage } from "../src/domain/assistantCap";
import type { AssistantExchange } from "../src/domain/assistantChat";
import {
  MAX_TOOL_RESULT_CHARS,
  type AssistantToolSpec,
} from "../src/domain/assistantTools";

/** What a person is told when the provider refuses the saved key (401, 403). */
export const PROVIDER_REFUSED_KEY_MESSAGE =
  "The Ask AI provider refused its key. A system administrator can update it in Settings → AI.";
/** The longest answer, thinking included, one provider call may write. */
export const ASSISTANT_MAX_OUTPUT_TOKENS = 4096;
/** How long one provider call may take before it is abandoned. */
export const ASSISTANT_REQUEST_TIMEOUT_MS = 60_000;
/**
 * The longest answer, in characters, sent to the browser: the size of one tool
 * result. A call writes at most ASSISTANT_MAX_OUTPUT_TOKENS, about 16,000
 * characters, so more means the provider ignored its limit.
 */
export const MAX_ANSWER_CHARS = MAX_TOOL_RESULT_CHARS;
/**
 * The largest assistant turn, as the JSON sent back on every later call:
 * twice a tool result. A real turn, thinking and its signature included, fits
 * well inside ASSISTANT_MAX_OUTPUT_TOKENS; a larger one means the provider
 * ignored its limit, and echoing it would grow every later call's bill.
 */
export const MAX_ECHOED_TURN_CHARS = 2 * MAX_TOOL_RESULT_CHARS;
/**
 * The most tokens, input or output, one call may report. Far above any real
 * call: a larger count is a broken or hostile answer, so it is replaced by the
 * estimate rather than written into the ledger.
 */
export const MAX_REPORTED_TOKENS = 10_000_000;
// Errs high on purpose: English averages about four characters a token, and
// JSON, ids and tool results take more tokens per character, so a call whose
// usage cannot be trusted is rarely undercounted. It counts UTF-8 bytes, not
// characters: dense scripts take more tokens a character than English, and
// they take more bytes (three for a CJK character, four for an emoji).
const ESTIMATE_BYTES_PER_TOKEN = 3;

// UTF-16 code units 0xD800 to 0xDBFF open a two-unit character.
const HIGH_SURROGATE_MIN = 0xd800;
const HIGH_SURROGATE_MAX = 0xdbff;

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY_REQUESTS = 429;

/** What a conversation starts from. */
export interface ConversationStart {
  /** The provider's API root: the only host the key is ever sent to. */
  baseUrl: string;
  /** The provider key, opened for this conversation only. */
  apiKey: string;
  model: string;
  system: string;
  /** Earlier turns of the chat, oldest first, sent before the question. */
  history: readonly AssistantExchange[];
  question: string;
  tools: readonly AssistantToolSpec[];
}

/** One tool call as the model asked for it. */
export interface ToolCall {
  /** The provider's id for the call, echoed back with its result. */
  id: string;
  name: string;
  /** The input as JSON text, exactly as the model wrote it. */
  inputJson: string;
}

/** A tool call's result as the model reads it. */
export interface ToolOutcome {
  id: string;
  /** JSON text: the tool's output, or its error. */
  content: string;
  isError: boolean;
}

/**
 * How a model's turn ended. "unusable" is a call the provider answered that
 * the app cannot use: its answer had the wrong shape, reported token counts
 * out of bounds, or was larger than MAX_ECHOED_TURN_CHARS. It is metered, by
 * an estimate unless its counts can be believed, and then fails the question.
 */
export type TurnStop = "done" | "tools" | "refused" | "truncated" | "unusable";

/** One model turn: its text, its tool calls, and the tokens it billed. */
export interface AssistantTurn {
  text: string;
  toolCalls: ToolCall[];
  stop: TurnStop;
  /** What the provider reported, or an estimate for an "unusable" turn. */
  usage: TokenUsage;
}

/** A conversation with one provider, its history kept inside. */
export interface AssistantConversation {
  /**
   * Sends the conversation so far and adds the model's turn to it.
   *
   * @param allowTools - False on the last round, so the model must answer.
   * @throws {ConvexError} One of the provider failure messages below, for a
   *   call that failed before the provider answered with a success status.
   */
  next(allowTools: boolean): Promise<AssistantTurn>;
  /** Adds the results of the last turn's tool calls, in their order. */
  addResults(results: readonly ToolOutcome[]): void;
}

/** A plain-text message as both providers take it. */
export interface TextMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * The chat a conversation opens with: each earlier question and answer as a
 * user and an assistant message, then the new question.
 *
 * @param start - The earlier turns and the question.
 * @returns Alternating messages, oldest first, ending with the question.
 *   Every one is a role and a string: an earlier answer is never a system
 *   message, a tool call or a tool result, whatever it says.
 */
export function openingMessages(
  start: Pick<ConversationStart, "history" | "question">,
): TextMessage[] {
  const earlier = start.history.flatMap((turn): TextMessage[] => [
    { role: "user", content: turn.question },
    { role: "assistant", content: turn.answer },
  ]);
  return [...earlier, { role: "user", content: start.question }];
}

/**
 * The user-facing error for a failed provider call. The provider's own text
 * is never shown: it can echo the request, and so the key.
 *
 * @param status - The HTTP status, when the provider answered at all.
 * @returns A ConvexError: for 401 and 403, PROVIDER_REFUSED_KEY_MESSAGE; for
 *   429 and any 5xx, "The Ask AI provider is busy. Try again in a minute.";
 *   otherwise "Ask AI could not reach its provider. Try again later."
 */
export function providerFailure(status?: number): ConvexError<string> {
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN)
    return new ConvexError(PROVIDER_REFUSED_KEY_MESSAGE);
  if (status === HTTP_TOO_MANY_REQUESTS || isServerError(status))
    return new ConvexError(
      "The Ask AI provider is busy. Try again in a minute.",
    );
  return new ConvexError(
    "Ask AI could not reach its provider. Try again later.",
  );
}

/**
 * Whether a provider's reported token count can be believed.
 *
 * @param value - A count from a provider's answer.
 * @returns True for an integer from 0 to MAX_REPORTED_TOKENS.
 */
export function isTokenCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_REPORTED_TOKENS
  );
}

/**
 * The tokens a call is metered by: what the provider reported when both
 * counts can be believed, otherwise a high estimate, so a call that got an
 * answer is never free.
 *
 * @param input - The reported input tokens, as the answer held them.
 * @param output - The reported output tokens, as the answer held them.
 * @param requestBody - The request body as sent, for the estimate.
 * @returns The usage, and whether it is the provider's own.
 */
export function meteredUsage(
  input: unknown,
  output: unknown,
  requestBody: string,
): { usage: TokenUsage; reported: boolean } {
  if (isTokenCount(input) && isTokenCount(output))
    return {
      usage: { inputTokens: input, outputTokens: output },
      reported: true,
    };
  return {
    usage: estimatedUsage(requestBody),
    reported: false,
  };
}

/**
 * Whether a model's turn is too large to send back on later calls.
 *
 * @param echoed - The assistant message as it would be sent back: a chat
 *   message, or the Messages API content blocks.
 * @returns True when its JSON is longer than MAX_ECHOED_TURN_CHARS.
 */
export function isOversizeTurn(echoed: unknown): boolean {
  return JSON.stringify(echoed).length > MAX_ECHOED_TURN_CHARS;
}

/**
 * Cuts text to at most `max` characters without splitting a character that
 * takes two UTF-16 units, which would leave an unpaired surrogate that
 * cannot be sent as text.
 *
 * @param text - The text to cut.
 * @param max - The most characters to keep.
 * @returns The text itself when it fits, else its first `max` characters, one
 *   fewer when the cut would fall inside a pair.
 */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  const lastKept = text.charCodeAt(max - 1);
  const splitsPair =
    lastKept >= HIGH_SURROGATE_MIN && lastKept <= HIGH_SURROGATE_MAX;
  return text.slice(0, splitsPair ? max - 1 : max);
}

/**
 * A turn the app cannot use, metered by an estimate of what was sent.
 *
 * @param usage - The tokens to meter it by.
 * @returns A turn with no text and no tool calls.
 */
export function unusableTurn(usage: TokenUsage): AssistantTurn {
  return { text: "", toolCalls: [], stop: "unusable", usage };
}

function estimatedUsage(requestBody: string): TokenUsage {
  const bytes = new TextEncoder().encode(requestBody).length;
  return {
    inputTokens: Math.ceil(bytes / ESTIMATE_BYTES_PER_TOKEN),
    outputTokens: ASSISTANT_MAX_OUTPUT_TOKENS,
  };
}

// Any 5xx: the provider is down or overloaded, not the app's doing.
function isServerError(status: number | undefined): boolean {
  return status !== undefined && status >= 500 && status < 600;
}
