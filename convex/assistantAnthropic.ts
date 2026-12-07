/**
 * Responsibility: Ask AI's adapter for the Messages API, through the
 *   provider's official SDK: tools, adaptive thinking, server-side fallback,
 *   and each stop reason mapped to a turn.
 * Layer: Server. Plain helper for convex/assistant.ts; no Convex functions.
 * Dependencies: @anthropic-ai/sdk (imported here only),
 *   convex/assistantAdapter.ts, convex/assistantFetch.ts.
 *
 * The SDK is called without streaming: a turn is capped at
 * ASSISTANT_MAX_OUTPUT_TOKENS, well inside one request's timeout. Its only
 * way to the network is the pinned fetch, its logging is off, it never
 * retries, and the root is the provider table's fixed one, never a setting.
 * The assistant's content goes back verbatim on the next call, since thinking
 * blocks must accompany the tool calls they led to; a turn too large to send
 * back is "unusable".
 */
import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageParam,
  BetaTool,
  BetaUsage,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import {
  ASSISTANT_MAX_OUTPUT_TOKENS,
  ASSISTANT_REQUEST_TIMEOUT_MS,
  isOversizeTurn,
  isTokenCount,
  meteredUsage,
  providerFailure,
  unusableTurn,
  type AssistantConversation,
  type AssistantTurn,
  type ConversationStart,
  type ToolCall,
  type TurnStop,
} from "./assistantAdapter";
import { pinnedFetch } from "./assistantFetch";

/** The beta that lets a declined request retry on a fallback model. */
export const ANTHROPIC_FALLBACK_BETA = "server-side-fallback-2026-07-01";
// A help desk's questions rarely need deep reasoning; medium keeps answers
// quick and cheap without losing the tool planning.
const EFFORT = "medium";
// The SDK would retry a 408, 409, 429, a 5xx and a timeout, each on a fresh
// clock, which could stretch one question to 10 requests and 600 seconds. A
// failed call is not retried: a question makes at most 5 calls of at most 60
// seconds each, and the person asks again.
const MAX_RETRIES = 0;
// A cache write bills at 1.25 times the input price (the five-minute cache the
// system block asks for). Metering it at 1x would run under the bill, so a
// call could pass the cap; a cache read bills below the input price, so
// counting it in full only overstates.
const CACHE_WRITE_WEIGHT = 1.25;

type RequestBody = Omit<MessageCreateParamsNonStreaming, "betas">;

/**
 * Starts a conversation with a model through the Messages API.
 *
 * @param start - The key, model, prompt, question and tools, and the API
 *   root, which is the only host the SDK may reach.
 * @returns The conversation; each `next` is one billed Messages API call.
 */
export function anthropicConversation(
  start: ConversationStart,
): AssistantConversation {
  const client = new Anthropic({
    apiKey: start.apiKey,
    baseURL: start.baseUrl,
    fetch: pinnedFetch(start.baseUrl),
    timeout: ASSISTANT_REQUEST_TIMEOUT_MS,
    maxRetries: MAX_RETRIES,
    logLevel: "off",
  });
  const tools = start.tools.map(toAnthropicTool);
  const messages: BetaMessageParam[] = [
    { role: "user", content: start.question },
  ];
  return {
    async next(allowTools) {
      const body = requestBody(start, tools, messages, allowTools);
      const message = await createMessage(client, body);
      const turn = readMessage(message, JSON.stringify(body).length);
      if (turn.stop !== "unusable")
        messages.push({ role: "assistant", content: message.content });
      return turn;
    },
    addResults(results) {
      messages.push({
        role: "user",
        content: results.map((r) => ({
          type: "tool_result",
          tool_use_id: r.id,
          content: r.content,
          is_error: r.isError,
        })),
      });
    },
  };
}

function requestBody(
  start: ConversationStart,
  tools: BetaTool[],
  messages: BetaMessageParam[],
  allowTools: boolean,
): RequestBody {
  return {
    model: start.model,
    max_tokens: ASSISTANT_MAX_OUTPUT_TOKENS,
    // The prompt and tools are the same on every call, so they are cached.
    system: [
      {
        type: "text",
        text: start.system,
        cache_control: { type: "ephemeral" },
      },
    ],
    tools,
    tool_choice: allowTools ? { type: "auto" } : { type: "none" },
    messages,
    thinking: { type: "adaptive" },
    output_config: { effort: EFFORT },
    fallbacks: "default",
  };
}

async function createMessage(
  client: Anthropic,
  body: RequestBody,
): Promise<BetaMessage> {
  try {
    return await client.beta.messages.create({
      ...body,
      betas: [ANTHROPIC_FALLBACK_BETA],
    });
  } catch (error) {
    // Every SDK error, a refused address or a body that was too large
    // included, is a provider failure shown by its fixed text; the SDK's own
    // message can quote the request. Anything else is a bug and is rethrown.
    if (error instanceof Anthropic.AnthropicError)
      throw providerFailure(
        error instanceof Anthropic.APIError ? error.status : undefined,
      );
    throw error;
  }
}

function toAnthropicTool(spec: ConversationStart["tools"][number]): BetaTool {
  return {
    name: spec.name,
    description: spec.description,
    input_schema: { ...spec.inputSchema, type: "object" },
  };
}

function readMessage(
  message: BetaMessage,
  requestChars: number,
): AssistantTurn {
  // A provider's answer may lack what its type promises.
  const usage: BetaUsage | undefined = message.usage;
  const metered = meteredUsage(
    billedInputTokens(usage),
    usage?.output_tokens,
    requestChars,
  );
  if (!metered.reported || !isUsableContent(message.content))
    return unusableTurn(metered.usage);
  return {
    text: textOf(message.content),
    toolCalls: toolCallsOf(message.content),
    stop: stopOf(message.stop_reason),
    usage: metered.usage,
  };
}

// A provider's answer may lack its content, or hold more than a turn may.
function isUsableContent(content: unknown): content is BetaContentBlock[] {
  return Array.isArray(content) && !isOversizeTurn(content);
}

// Cache writes and reads are billed as input too, so they join the input count:
// writes at CACHE_WRITE_WEIGHT, reads in full. Each count must be believable
// on its own, since a negative one would hide real input inside a sound-looking
// sum; otherwise the caller estimates.
function billedInputTokens(usage: BetaUsage | undefined): number | undefined {
  const counts: unknown[] = [
    usage?.input_tokens,
    usage?.cache_creation_input_tokens ?? 0,
    usage?.cache_read_input_tokens ?? 0,
  ];
  if (!counts.every(isTokenCount)) return undefined;
  const [input, written, read] = counts;
  return input + Math.ceil(written * CACHE_WRITE_WEIGHT) + read;
}

function toolCallsOf(content: BetaContentBlock[]): ToolCall[] {
  return content.flatMap((block) =>
    block.type === "tool_use"
      ? [
          {
            id: block.id,
            name: block.name,
            inputJson: JSON.stringify(block.input) ?? "{}",
          },
        ]
      : [],
  );
}

function textOf(content: BetaContentBlock[]): string {
  return content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n\n")
    .trim();
}

// pause_turn only follows server tools, which Ask AI does not use; like a
// full context window it leaves the answer unfinished.
function stopOf(reason: BetaMessage["stop_reason"]): TurnStop {
  if (reason === "tool_use") return "tools";
  if (reason === "refusal") return "refused";
  if (reason === "end_turn" || reason === "stop_sequence") return "done";
  return "truncated";
}
