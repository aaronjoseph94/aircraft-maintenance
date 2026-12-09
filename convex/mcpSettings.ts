/**
 * Responsibility: The system administrator's "Allow MCP connections" switch:
 *   reading it and changing it, audited.
 * Layer: Server. A public query and mutation, and a reader for the endpoint.
 * Dependencies: convex/values, ./_generated/server, ./access,
 *   src/domain (mcpTokens, rejection).
 *
 * Off by default: no row means off, so a new or restored deployment exposes
 * no records to AI tools until an administrator chooses to.
 */
import { ConvexError, v } from "convex/values";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { admin, audit } from "./access";
import { MCP_SETTINGS_ENTITY, type McpSettings } from "../src/domain/mcpTokens";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";

/**
 * Tells a system administrator whether MCP connections are allowed.
 *
 * @returns The switch and its version; off at version 0 before any save.
 * @throws {ConvexError} "Administrator permission required."
 */
export const status = query({
  args: {},
  handler: async (ctx): Promise<McpSettings> => {
    await admin(ctx);
    return readMcpSettings(ctx);
  },
});

/**
 * Allows or refuses MCP connections for everyone. Turning it off stops every
 * token at its next request; no token is revoked.
 *
 * @param enabled - The new state.
 * @param version - The version the form was loaded with.
 * @returns null. Stores the next version and audits `mcp.settings.updated`
 *   with the state before and after.
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE for a stale version.
 */
export const save = mutation({
  args: { enabled: v.boolean(), version: v.number() },
  handler: async (ctx, { enabled, version }) => {
    const user = await admin(ctx);
    const row = await ctx.db.query("mcpSettings").first();
    if ((row?.version ?? 0) !== version)
      throw new ConvexError(STALE_RECORD_MESSAGE);
    const next = { enabled, version: version + 1, updatedAt: Date.now() };
    if (row) await ctx.db.patch(row._id, next);
    else await ctx.db.insert("mcpSettings", next);
    await audit(ctx, user._id, "mcp.settings.updated", MCP_SETTINGS_ENTITY, {
      before: { enabled: row?.enabled ?? false },
      after: { enabled },
    });
    return null;
  },
});

/**
 * The stored switch, for the endpoint and the token functions.
 *
 * @returns Off at version 0 when no row exists.
 */
export async function readMcpSettings(
  ctx: QueryCtx | MutationCtx,
): Promise<McpSettings> {
  const row = await ctx.db.query("mcpSettings").first();
  return { enabled: row?.enabled ?? false, version: row?.version ?? 0 };
}
