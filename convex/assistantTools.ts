/**
 * Responsibility: The one server path from an account to the read tools:
 *   builds the scoped viewer for a session or a proven account, runs tool
 *   calls over it and bounds each result.
 * Layer: Server. Plain query helpers and one internal query; no public
 *   function, no write, no network.
 * Dependencies: convex/values, ./_generated, ./operations (viewerSnapshot,
 *   identitySnapshot), ./recordsZone, src/domain/assistantTools.
 *
 * Ask AI and MCP read records only through here; neither builds its own
 * query. A tool sees the snapshot the account's own screens load, scoped by
 * the one reader behind the app's snapshot query, so it never reaches
 * another Flight Program, a record type the role omits or a write.
 */
import { v } from "convex/values";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { identitySnapshot, viewerSnapshot, type Identity } from "./operations";
import { recordsDate } from "./recordsZone";
import {
  clipToolResult,
  runAssistantTool,
  type AssistantToolResult,
  type AssistantViewer,
} from "../src/domain/assistantTools";

/** The most tool calls one round may make; more are answered, not run. */
export const MAX_TOOL_CALLS_PER_ROUND = 8;

/** Whom a tool answers for: a scoped snapshot and the records date. */
export type ToolViewer = AssistantViewer;

/** One tool call of a round, as the model or client asked for it. */
export interface ToolCall {
  /** The caller's id for the call; echoed on its result. */
  id: string;
  name: string;
  /** The tool's input as JSON text; an empty string means no input. */
  input: string;
}

/** The answer to one tool call: JSON text, a tool's output or `{"error"}`. */
export interface ToolCallResult {
  id: string;
  content: string;
}

const SIGNED_OUT = "The person asking is no longer signed in.";
/** The answer to each tool call past a round's limit. */
export const TOO_MANY = `Only ${MAX_TOOL_CALLS_PER_ROUND} tool calls run per turn; ask for fewer.`;
const NOT_JSON = "Invalid input: not a JSON object.";
const ACCOUNT_REFUSAL = "An active account is required.";

/**
 * The tools' viewer for the signed-in caller: the snapshot their own screens
 * load, scoped by the snapshot query's reader, and the records date.
 *
 * @returns null without an active account and session.
 * @throws {z.ZodError} As viewerSnapshot, when a stored payload no longer
 *   parses.
 */
export async function sessionViewer(ctx: QueryCtx): Promise<ToolViewer | null> {
  const snapshot = await viewerSnapshot(ctx);
  if (!snapshot) return null;
  return { snapshot, today: await recordsDate(ctx, Date.now()) };
}

/**
 * The tools' viewer for an account the caller proved another way, such as an
 * MCP token. The account is read again here, so a role, group, selected
 * program or disabled flag changed since the caller looked takes effect on
 * this call; the scoping is then exactly a session's.
 *
 * @param identity - The account and when it proved who it is.
 * @throws {Error} "An active account is required." when the account is gone
 *   or disabled.
 * @throws {z.ZodError} As viewerSnapshot, when a stored payload no longer
 *   parses.
 */
export async function identityViewer(
  ctx: QueryCtx,
  identity: Identity,
): Promise<ToolViewer> {
  const user = await ctx.db.get(identity.user._id);
  if (!user?.active) throw new Error(ACCOUNT_REFUSAL);
  const snapshot = await identitySnapshot(ctx, {
    user,
    session: identity.session,
  });
  return { snapshot, today: await recordsDate(ctx, Date.now()) };
}

/**
 * Runs one tool call for a viewer and words every outcome as JSON text.
 *
 * @param viewer - Whom the tool answers for.
 * @param name - The tool's name.
 * @param inputJson - The tool's input as JSON text; an empty string means
 *   no input.
 * @returns The tool's output as JSON, or `{"error": "<reason>"}` for input
 *   that is not JSON, an unknown tool, input the tool refuses or a record
 *   the viewer does not hold; a result over 20,000 characters is replaced by
 *   `{"truncated":true,"note":"Result too large. Narrow the question."}`.
 *   Never throws for a bad call.
 */
export function runTool(
  viewer: ToolViewer,
  name: string,
  inputJson: string,
): string {
  const input = parseInput(inputJson);
  if (input === undefined) return clipToolResult(errorJson(NOT_JSON));
  return clipToolResult(resultJson(runAssistantTool(viewer, name, input)));
}

/**
 * Runs a round of tool calls for the signed-in caller, in order. A query, so
 * no call can write.
 *
 * @param calls - The round's calls. The first MAX_TOOL_CALLS_PER_ROUND run;
 *   each later one is answered `{"error":"Only 8 tool calls run per turn;
 *   ask for fewer."}` without running.
 * @returns One result per call, in order, with the call's id. Without an
 *   active account and session every call is answered `{"error":"The person
 *   asking is no longer signed in."}` and no record is read.
 */
export const runToolCalls = internalQuery({
  args: {
    calls: v.array(
      v.object({ id: v.string(), name: v.string(), input: v.string() }),
    ),
  },
  handler: async (ctx, { calls }): Promise<ToolCallResult[]> => {
    const viewer = calls.length ? await sessionViewer(ctx) : null;
    return calls.map((call, i) => ({
      id: call.id,
      content: answerCall(viewer, call, i),
    }));
  },
});

function answerCall(
  viewer: ToolViewer | null,
  call: ToolCall,
  index: number,
): string {
  if (!viewer) return errorJson(SIGNED_OUT);
  if (index >= MAX_TOOL_CALLS_PER_ROUND) return errorJson(TOO_MANY);
  return runTool(viewer, call.name, call.input);
}

function resultJson(result: AssistantToolResult): string {
  return result.ok ? JSON.stringify(result.output) : errorJson(result.error);
}

function errorJson(error: string): string {
  return JSON.stringify({ error });
}

// Models sometimes send "" for a tool without inputs; that means {}.
// undefined means the text is not JSON.
function parseInput(json: string): unknown {
  if (json.trim() === "") return {};
  try {
    return JSON.parse(json);
  } catch (error) {
    // The caller's own malformed arguments: it gets NOT_JSON back to retry.
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
