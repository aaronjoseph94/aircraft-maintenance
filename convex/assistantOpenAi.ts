/**
 * Responsibility: Ask AI's adapter for OpenAI-compatible chat completions
 *   with tool calls: OpenAI, Groq, OpenRouter, Gemini, Mistral, DeepSeek,
 *   xAI and any other compatible API an administrator names.
 * Layer: Server. Plain helper for convex/assistant.ts; no Convex functions.
 * Dependencies: zod, convex/assistantAdapter.ts, convex/assistantFetch.ts,
 *   src/domain/assistantProviders.ts (type).
 *
 * The answer is untrusted input: it is parsed against the fields used here
 * and anything else is ignored, so a compatible API's extras cannot break a
 * call. An answer whose shape, token counts or size cannot be used becomes an
 * "unusable" turn, metered, rather than an error that skips the meter.
 */
import { z } from "zod";
import {
  ASSISTANT_MAX_OUTPUT_TOKENS,
  ASSISTANT_REQUEST_TIMEOUT_MS,
  isOversizeTurn,
  meteredUsage,
  openingMessages,
  providerFailure,
  unusableTurn,
  type AssistantConversation,
  type AssistantTurn,
  type ConversationStart,
  type TurnStop,
} from "./assistantAdapter";
import { assistantFetch } from "./assistantFetch";
import type { AssistantProviderInfo } from "../src/domain/assistantProviders";

/** The field a provider caps output tokens with (the provider table's). */
export type OutputLimitField = AssistantProviderInfo["outputLimitField"];

const CHAT_COMPLETIONS_PATH = "chat/completions";

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: WireToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

type WireToolCall = z.infer<typeof toolCallSchema>;

const toolCallSchema = z.object({
  id: z.string(),
  type: z.literal("function"),
  function: z.object({ name: z.string(), arguments: z.string() }),
});

const completionSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z.array(toolCallSchema).nullish(),
          refusal: z.string().nullish(),
        }),
      }),
    )
    .min(1),
});

// Read apart from the rest of the answer so a call whose body is unusable is
// still metered by the counts it reported, when they are believable.
const usageSchema = z.object({
  usage: z
    .object({
      prompt_tokens: z.unknown().optional(),
      completion_tokens: z.unknown().optional(),
    })
    .nullish(),
});

/**
 * Starts a conversation with an OpenAI-compatible model.
 *
 * @param start - The API root, key, model, prompt, question and tools.
 * @param outputLimitField - The field the provider caps output with.
 * @returns The conversation; each `next` is one billed chat completion.
 */
export function openAiConversation(
  start: ConversationStart,
  outputLimitField: OutputLimitField,
): AssistantConversation {
  const tools = start.tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
  const messages: ChatMessage[] = [
    { role: "system", content: start.system },
    ...openingMessages(start),
  ];
  return {
    async next(allowTools) {
      const body = JSON.stringify({
        model: start.model,
        messages,
        tools,
        tool_choice: allowTools ? "auto" : "none",
        [outputLimitField]: ASSISTANT_MAX_OUTPUT_TOKENS,
      });
      const answer = await postCompletion(start, body);
      const read = readCompletion(answer, body.length);
      if (read.wire) messages.push(read.wire);
      return read.turn;
    },
    addResults(results) {
      for (const r of results)
        messages.push({ role: "tool", tool_call_id: r.id, content: r.content });
    },
  };
}

async function postCompletion(
  start: ConversationStart,
  body: string,
): Promise<unknown> {
  const reply = await assistantFetch(
    start.baseUrl,
    CHAT_COMPLETIONS_PATH,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${start.apiKey}`,
        "content-type": "application/json",
      },
      body,
    },
    AbortSignal.timeout(ASSISTANT_REQUEST_TIMEOUT_MS),
  );
  if (!reply.ok) throw providerFailure(reply.status);
  return reply.json;
}

interface CompletionRead {
  turn: AssistantTurn;
  /** The assistant message to send back next time; none for an unusable turn. */
  wire?: ChatMessage;
}

function readCompletion(answer: unknown, requestChars: number): CompletionRead {
  const counts = usageSchema.safeParse(answer);
  const metered = meteredUsage(
    counts.data?.usage?.prompt_tokens,
    counts.data?.usage?.completion_tokens,
    requestChars,
  );
  const completion = completionSchema.safeParse(answer);
  if (!completion.success || !metered.reported)
    return { turn: unusableTurn(metered.usage) };
  const [{ message, finish_reason }] = completion.data.choices;
  const wire = wireMessage(message);
  if (isOversizeTurn(wire)) return { turn: unusableTurn(metered.usage) };
  const toolCalls = (message.tool_calls ?? []).map((call) => ({
    id: call.id,
    name: call.function.name,
    inputJson: call.function.arguments,
  }));
  return {
    turn: {
      text: (message.content ?? "").trim(),
      toolCalls,
      stop: stopOf(finish_reason, Boolean(message.refusal), toolCalls.length),
      usage: metered.usage,
    },
    wire,
  };
}

// The assistant's turn as it is sent back, without the extras an API added.
function wireMessage(message: {
  content?: string | null;
  tool_calls?: WireToolCall[] | null;
}): ChatMessage {
  return {
    role: "assistant",
    content: message.content ?? null,
    ...(message.tool_calls?.length && { tool_calls: message.tool_calls }),
  };
}

// Some compatible APIs end a tool-calling turn with "stop" rather than
// "tool_calls", so the calls themselves decide.
function stopOf(
  reason: string | null | undefined,
  refused: boolean,
  toolCalls: number,
): TurnStop {
  if (refused || reason === "content_filter") return "refused";
  if (toolCalls > 0) return "tools";
  if (reason === "length") return "truncated";
  return "done";
}
