/**
 * Responsibility: The MCP endpoint, POST /mcp: transport checks, the bearer
 *   token, admission, then one JSON-RPC message; and the internal query that
 *   runs a read tool for the token's account.
 * Layer: Server. Convex HTTP actions and an internal query; the protocol is
 *   convex/mcpProtocol.ts, the tools convex/assistantTools.ts.
 * Dependencies: convex/values, ./_generated, ./assistantTools, ./mcpProtocol,
 *   ./mcpSettings, ./mcpTokens, src/domain (assistantTools, mcpTokens).
 *
 * Read only by construction: the tools run inside a Convex query, which
 * cannot write, over the same scoped snapshot the person's own screens load
 * (ADR-0025). An HTTP action has no session, so the token is the credential:
 * it is checked on every request, with the account's state, by
 * mcpTokens.admit, and again on every tool call by callTool.
 */
import { v } from "convex/values";
import { httpAction, internalQuery, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { identityViewer, runTool } from "./assistantTools";
import {
  answerMcp,
  RPC_ERROR,
  rpcError,
  type McpReply,
  type McpToolOutcome,
} from "./mcpProtocol";
import { readMcpSettings } from "./mcpSettings";
import { hashMcpToken, mcpTokenUsable, MCP_RATE_LIMITED } from "./mcpTokens";
import { assistantToolSpecs } from "../src/domain/assistantTools";
import { MCP_OFF_MESSAGE } from "../src/domain/mcpTokens";

/** The largest request body accepted, in bytes; a tool call is far smaller. */
export const MAX_MCP_BODY_BYTES = 65_536;

/**
 * The most time a request body may take to arrive, in milliseconds. A body is
 * at most 65,536 bytes, so a client that cannot deliver one in 10 seconds is
 * not a tool; and the body is read before admission, so a well-shaped token
 * that was never issued would otherwise hold this action open.
 */
export const MCP_BODY_READ_TIMEOUT_MS = 10_000;

// What a client waits before retrying a rate-limited request: the minute
// window's length (mcpTokens.MCP_REQUESTS_PER_MINUTE).
const RETRY_AFTER_SECONDS = "60";
const BEARER = /^Bearer\s+(\S+)$/i;
const JSON_TYPE = "application/json";
const TOO_LARGE = "Request body too large.";
const BODY_TIMED_OUT = "Request body timed out.";
// What the deadline's promise settles with. A symbol, so no chunk can be
// mistaken for it, and a resolution, so a timer nobody awaits never raises an
// unhandled rejection.
const TIMED_OUT = Symbol("body read timed out");
const INTERNAL_ERROR = "Internal error.";
const INVALID_TOKEN = "Invalid or expired token.";
// One fixed text for a tool that failed: the failed query is already logged
// by Convex with its own detail, so none of it goes to a token holder.
const TOOL_FAILED = JSON.stringify({
  error: "The tool could not answer. Try again later.",
});
// RFC 6750: no error code when no token came, invalid_token for a bad one.
const NO_TOKEN = { "WWW-Authenticate": 'Bearer realm="mcp"' };
const BAD_TOKEN = {
  "WWW-Authenticate": 'Bearer realm="mcp", error="invalid_token"',
};

/**
 * Answers one MCP message posted with `Authorization: Bearer <token>`.
 *
 * @returns 403 for any Origin; 415 without a JSON Content-Type; 406 for an
 *   Accept without JSON; 401 for a missing or malformed token (before any
 *   database call) and for an unknown, revoked or expired one or a disabled
 *   account; 413 past MAX_MCP_BODY_BYTES, counted over the bytes read; 408
 *   when the body takes longer than MCP_BODY_READ_TIMEOUT_MS; 403 while MCP
 *   is off; 429 with Retry-After past the token's limit; else as
 *   answerMcp. Each refusal is a JSON-RPC error without an id, and a failure
 *   nobody expected is one fixed 500 (-32603).
 */
export const serve = httpAction(async (ctx, request) => {
  try {
    return await serveRequest(ctx, request);
  } catch {
    // Whatever failed, the client gets one fixed answer: never the failure's
    // message or stack, nor any of the request. Convex records the 5xx, and
    // this server may not log (ADR-0025).
    return respond({
      status: 500,
      body: rpcError(undefined, RPC_ERROR.internalError, INTERNAL_ERROR),
    });
  }
});

/**
 * Refuses GET and DELETE: this server opens no SSE stream and keeps no
 * session, as the 2026-07-28 Streamable HTTP transport asks.
 *
 * @returns 405 with `Allow: POST`.
 */
export const refuseMethod = httpAction(async () =>
  refuse(405, "Use POST.", { Allow: "POST" }),
);

/**
 * Runs one read tool for a token's account, over that account's scoped
 * snapshot in its active Flight Program. The switch, the token and the
 * account are read again here, so a call that follows a revocation, a
 * disabled account or the switch going off by a moment reads nothing.
 *
 * @param tokenId - The admitted token.
 * @param name - The tool's name; an unknown one is answered as a tool error.
 * @param inputJson - The tool's arguments, as JSON text.
 * @returns The tool's JSON answer and whether it is a refusal; null when
 *   MCP is off or the token or its account is no longer usable.
 */
export const callTool = internalQuery({
  args: {
    tokenId: v.id("mcpTokens"),
    name: v.string(),
    inputJson: v.string(),
  },
  handler: async (ctx, args): Promise<McpToolOutcome | null> => {
    if (!(await readMcpSettings(ctx)).enabled) return null;
    const token = await ctx.db.get(args.tokenId);
    const user = token && (await ctx.db.get(token.userId));
    if (!token || !user || !mcpTokenUsable(token, user, Date.now()))
      return null;
    const viewer = await identityViewer(ctx, {
      user,
      session: { _creationTime: token._creationTime },
    });
    return toolOutcome(runTool(viewer, args.name, args.inputJson));
  },
});

/**
 * Thrown by {@link readBoundedBody} when the body has not arrived in
 * MCP_BODY_READ_TIMEOUT_MS.
 */
export class BodyReadTimeout extends Error {
  constructor() {
    super(BODY_TIMED_OUT);
    this.name = "BodyReadTimeout";
  }
}

/**
 * Reads a request's body, but never more than `limit` bytes of it and never
 * for longer than MCP_BODY_READ_TIMEOUT_MS in all. It stops at the first byte
 * past the limit, or at the deadline, and cancels the sender without waiting
 * for it to acknowledge, so a chunked body or a lying Content-Length cannot
 * make this action hold more than the limit plus the chunk that crossed it,
 * and a sender that stalls or ignores a cancel cannot hold it open (a body is
 * read before the token is looked up, so any caller with a well-shaped token
 * could otherwise make it buffer or wait).
 *
 * @param request - The request.
 * @param limit - The most bytes allowed.
 * @returns The body's bytes (none for a request without a body), or null when
 *   it is longer than `limit`.
 * @throws {BodyReadTimeout} When the whole body has not arrived in time; the
 *   sender is cancelled without waiting for it to acknowledge.
 */
export async function readBoundedBody(
  request: Request,
  limit: number,
): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array(0);
  const deadline = startDeadline(MCP_BODY_READ_TIMEOUT_MS);
  try {
    return await readChunks(request.body.getReader(), limit, deadline.expired);
  } finally {
    deadline.clear();
  }
}

/**
 * Words a tool's answer for an MCP client.
 *
 * @param text - What runTool returned: JSON text.
 * @returns The text, and `isError` when it is a refusal: a JSON object whose
 *   one key is a string `error`. No tool's output has that shape.
 */
export function toolOutcome(text: string): McpToolOutcome {
  return { text, isError: isRefusal(JSON.parse(text)) };
}

function isRefusal(answer: unknown): boolean {
  if (typeof answer !== "object" || answer === null) return false;
  const entries = Object.entries(answer);
  return (
    entries.length === 1 &&
    entries[0][0] === "error" &&
    typeof entries[0][1] === "string"
  );
}

async function serveRequest(
  ctx: ActionCtx,
  request: Request,
): Promise<Response> {
  const refused = checkTransport(request);
  if (refused) return refused;
  const token = bearerToken(request);
  if (!token) return refuse(401, "Bearer token required.", NO_TOKEN);
  const hash = await hashMcpToken(token);
  if (!hash) return refuse(401, INVALID_TOKEN, BAD_TOKEN);
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const admission = await ctx.runMutation(internal.mcpTokens.admit, { hash });
  if (!admission.ok) return refuseAdmission(admission.refusal);
  const reply = await answerMcp(
    new TextDecoder().decode(body),
    mcpHeaders(request),
    {
      specs: assistantToolSpecs(),
      call: (name, input) => runCallTool(ctx, admission.tokenId, name, input),
    },
  );
  return respond(reply);
}

function joinChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}

function startDeadline(ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  return { expired, clear: () => clearTimeout(timer) };
}

async function readChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number,
  expired: Promise<typeof TIMED_OUT>,
): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await Promise.race([reader.read(), expired]);
    if (next === TIMED_OUT) {
      abandon(reader);
      throw new BodyReadTimeout();
    }
    if (next.done) return joinChunks(chunks, total);
    total += next.value.byteLength;
    if (total > limit) {
      abandon(reader);
      return null;
    }
    chunks.push(next.value);
  }
}

function abandon(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  // Not awaited, and a failure is dropped: the client is told 408 or 413 either
  // way, and a sender that has stalled may never acknowledge a cancel, which
  // would hold this request past the deadline.
  reader.cancel().catch(() => undefined);
}

// The body's bytes, or the refusal to send in their place.
async function readBody(request: Request): Promise<Uint8Array | Response> {
  try {
    const body = await readBoundedBody(request, MAX_MCP_BODY_BYTES);
    return body ?? refuse(413, TOO_LARGE);
  } catch (error) {
    if (error instanceof BodyReadTimeout) return refuse(408, BODY_TIMED_OUT);
    throw error;
  }
}

// A tool that cannot answer is a tool error, not a failed request: the
// client reads the fixed text and carries on.
async function runCallTool(
  ctx: ActionCtx,
  tokenId: Id<"mcpTokens">,
  name: string,
  input: { [key: string]: unknown },
): Promise<McpToolOutcome | null> {
  try {
    return await ctx.runQuery(internal.mcp.callTool, {
      tokenId,
      name,
      inputJson: JSON.stringify(input),
    });
  } catch {
    // Convex logs the failed query with its detail; the client gets none.
    return { text: TOOL_FAILED, isError: true };
  }
}

// Browsers send Origin; MCP clients run outside a browser and send none.
// Refusing every Origin closes DNS rebinding and cross-site calls alike.
function checkTransport(request: Request): Response | undefined {
  if (request.headers.has("Origin")) return refuse(403, "Origin not allowed.");
  if (mediaType(request) !== JSON_TYPE)
    return refuse(415, "Content-Type must be application/json.");
  const accept = request.headers.get("Accept");
  if (accept && !/application\/json|application\/\*|\*\/\*/i.test(accept))
    return refuse(406, "Accept must include application/json.");
  const length = Number(request.headers.get("Content-Length") ?? 0);
  if (length > MAX_MCP_BODY_BYTES) return refuse(413, TOO_LARGE);
  return undefined;
}

// The media type alone, as a type is compared: "application/jsonp" is not
// JSON, and parameters such as "; charset=utf-8" are not part of it.
function mediaType(request: Request): string {
  const type = request.headers.get("Content-Type") ?? "";
  return type.split(";")[0].trim().toLowerCase();
}

function bearerToken(request: Request): string {
  return request.headers.get("Authorization")?.match(BEARER)?.[1] ?? "";
}

function mcpHeaders(request: Request) {
  const read = (name: string) => request.headers.get(name) ?? undefined;
  return {
    protocolVersion: read("MCP-Protocol-Version"),
    method: read("Mcp-Method"),
    name: read("Mcp-Name"),
  };
}

function refuseAdmission(refusal: "off" | "unauthorized" | "rate-limited") {
  if (refusal === "off") return refuse(403, MCP_OFF_MESSAGE);
  if (refusal === "rate-limited")
    return refuse(429, MCP_RATE_LIMITED, {
      "Retry-After": RETRY_AFTER_SECONDS,
    });
  return refuse(401, INVALID_TOKEN, BAD_TOKEN);
}

function refuse(
  status: number,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return respond(
    { status, body: rpcError(undefined, RPC_ERROR.invalidRequest, message) },
    headers,
  );
}

// no-store: a reply carries a person's records and must not be cached.
function respond(
  reply: McpReply,
  headers: Record<string, string> = {},
): Response {
  const base = { "Cache-Control": "no-store", ...headers };
  if (!reply.body)
    return new Response(null, { status: reply.status, headers: base });
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { ...base, "Content-Type": JSON_TYPE },
  });
}
