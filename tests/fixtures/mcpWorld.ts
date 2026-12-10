/**
 * Responsibility: Helpers for the MCP server suites: the read-tool world with
 *   the deployment's HTTP host named, switching MCP on, posting to /mcp, and
 *   a synthetic token that is not a stored one.
 * Layer: Test. Fixture builders for convex-test suites; never shipped.
 * Dependencies: vitest, convex/_generated, src/domain/mcpTokens,
 *   tests/fixtures (toolWorld, trackingWorld).
 *
 * Builds on the tool world (two Flight Programs, a member for each role and
 * each program's marked records). Tokens are never literals: a test builds
 * one from the prefix and a repeated character, so no secret scan can read a
 * test value as a key.
 */
import { vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { MCP_TOKEN_PREFIX } from "../../src/domain/mcpTokens";
import { seedToolWorld, type ToolWorld } from "./toolWorld";

/** The deployment's HTTP actions host the tests pretend to be. */
export const SITE_URL = "https://example-test.convex.site";
/** The headers every well-formed request carries. */
export const BASE_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};
/** The characters a token carries after its prefix: 32 bytes, base64url. */
export const TOKEN_BODY_LENGTH = 43;

/** The members of the world a token can belong to. */
export type McpRole = keyof ToolWorld["ids"];

/** A posted message's answer: status, headers, raw text and parsed body. */
export interface McpAnswer {
  status: number;
  headers: Headers;
  text: string;
  // The tests read nested JSON-RPC fields; their shape is what is pinned.
  json: { [key: string]: unknown } | null;
}

/**
 * Seeds the tool world with the deployment's HTTP host named, as Convex
 * names it in `CONVEX_SITE_URL`. MCP stays off, as on a new deployment.
 *
 * @returns The tool world.
 */
export async function seedMcpWorld(): Promise<ToolWorld> {
  const world = await seedToolWorld();
  vi.stubEnv("CONVEX_SITE_URL", SITE_URL);
  return world;
}

/**
 * Turns MCP on, as a system administrator does.
 *
 * @param world - The seeded world.
 */
export async function allowMcp(world: ToolWorld): Promise<void> {
  await setMcpSwitch(world, true);
}

/**
 * Sets the MCP switch as a system administrator, over its current version.
 *
 * @param world - The seeded world.
 * @param enabled - The state to save.
 */
export async function setMcpSwitch(
  world: ToolWorld,
  enabled: boolean,
): Promise<void> {
  const admin = world.as("admin");
  const { version } = await admin.query(api.mcpSettings.status, {});
  await admin.mutation(api.mcpSettings.save, { enabled, version });
}

/**
 * Creates a token as a member of the world, as their Settings does.
 *
 * @param world - The seeded world.
 * @param role - Whose token it is.
 * @param name - What the person calls the tool.
 * @returns The token (shown only here), the endpoint and the expiry.
 */
export function createToken(
  world: ToolWorld,
  role: McpRole,
  name = "Test client",
) {
  return world.as(role).action(api.mcpTokens.create, { name });
}

/**
 * A well-shaped token that was never issued: the prefix and a repeated
 * character, so it matches no stored hash.
 *
 * @param fill - The character repeated to the body's length.
 */
export function syntheticToken(fill = "a"): string {
  return `${MCP_TOKEN_PREFIX}${fill.repeat(TOKEN_BODY_LENGTH)}`;
}

/**
 * Posts one message to /mcp.
 *
 * @param body - A message, or raw text sent as is.
 * @param token - Sent as `Authorization: Bearer <token>` when given.
 * @param headers - Added to, or replacing, BASE_HEADERS.
 */
export async function callMcp(
  world: ToolWorld,
  body: object | string,
  token?: string,
  headers: Record<string, string> = {},
): Promise<McpAnswer> {
  const response = await world.t.fetch("/mcp", {
    method: "POST",
    headers: {
      ...BASE_HEADERS,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    json: text ? JSON.parse(text) : null,
  };
}

/** The SHA-256 of a text in lowercase hex, as the server stores a token. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
