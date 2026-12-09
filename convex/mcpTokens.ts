/**
 * Responsibility: Personal access tokens for AI tool connections (MCP):
 *   creating, listing and revoking a person's own, revoking all of an
 *   account's, and admitting one request from the MCP endpoint.
 * Layer: Server. Public query, mutation and action over internal steps.
 * Dependencies: convex/values, ./_generated, ./access, ./mcpSettings,
 *   ./rateLimits, ./userErrors, src/domain/mcpTokens.
 *
 * Only a token's SHA-256 is stored; the token is returned once, by `create`,
 * and never logged or audited. Tokens are made in an action because only an
 * action's crypto.getRandomValues is unseeded. Every admission re-reads the
 * account, so a disabled account's tokens stop at once (ADR-0025). A token
 * is found by index equality on its hash, so no code compares the secret.
 */
import { ConvexError, v } from "convex/values";
import {
  action,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { audit, currentUser, DEPLOY_ACTOR, isActiveAccount } from "./access";
import { readMcpSettings } from "./mcpSettings";
import { consume, consumeAll, DAY, HOUR, MINUTE } from "./rateLimits";
import { exposeRejections } from "./userErrors";
import {
  MAX_ACTIVE_MCP_TOKENS,
  MCP_OFF_MESSAGE,
  MCP_PATH,
  MCP_TOKEN_LIFETIME_DAYS,
  MCP_TOKEN_LIMIT_MESSAGE,
  MCP_TOKEN_NOT_FOUND,
  MCP_TOKEN_PREFIX,
  mcpTokenNameSchema,
  type CreatedMcpToken,
  type McpConnections,
} from "../src/domain/mcpTokens";

/** Requests one token may make a minute, across every MCP method. */
export const MCP_REQUESTS_PER_MINUTE = 60;
/** Requests one token may make a UTC day. */
export const MCP_REQUESTS_PER_DAY = 2000;
/**
 * Tokens one person may create an hour, so create-and-revoke cannot flood the
 * change log.
 */
export const MCP_TOKENS_CREATED_PER_HOUR = 10;
/**
 * How stale "last used" may get: it is written at most this often, so a busy
 * client does not rewrite its token row on every request.
 */
export const MCP_LAST_USED_INTERVAL = 15 * MINUTE;
/** The refusal once a token's request allowance is spent. */
export const MCP_RATE_LIMITED = "Too many requests. Wait a minute and retry.";
/** The refusal once a person has created their hour's allowance of tokens. */
export const MCP_CREATE_LIMITED =
  "Too many tokens created. Try again in an hour.";

// 32 random bytes: 256 bits, so a token cannot be guessed and its unsalted
// SHA-256 cannot be reversed. Base64url without padding is 43 characters.
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = new RegExp(`^${MCP_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`);
const REVOKED_ALL_ENTITY = "mcp-tokens";
const REVOKED_ALL_REASON =
  "Every AI tool token revoked with the deploy key, after a restore.";

/** Why the endpoint refused a token, or whose request it is. */
export type McpAdmission =
  | { ok: true; userId: Id<"users">; tokenId: Id<"mcpTokens"> }
  | { ok: false; refusal: "off" | "unauthorized" | "rate-limited" };

/**
 * The signed-in person's AI tool connections.
 *
 * @returns Whether MCP is allowed, the endpoint URL, and their unrevoked
 *   tokens newest first (expired ones too, to revoke); never a token or hash.
 * @throws {Error} "An active account and session are required."
 */
export const list = query({
  args: {},
  handler: async (ctx): Promise<McpConnections> => {
    const user = await currentUser(ctx);
    const rows = await unrevokedTokensOf(ctx, user._id);
    return {
      enabled: (await readMcpSettings(ctx)).enabled,
      endpoint: mcpEndpoint(),
      tokens: rows
        .sort((a, b) => b._creationTime - a._creationTime)
        .map((row) => ({
          id: row._id,
          name: row.name,
          createdAt: row._creationTime,
          expiresAt: row.expiresAt,
          lastUsedAt: row.lastUsedAt,
        })),
    };
  },
});

/**
 * Creates a token for the signed-in person, valid MCP_TOKEN_LIFETIME_DAYS.
 *
 * @param name - What the person calls the tool it connects.
 * @returns The token, shown this once, with the endpoint and its expiry.
 * @throws {ConvexError} As {@link commitToken}.
 * @throws {Error} The session refusal of currentUser.
 */
export const create = action({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<CreatedMcpToken> => {
    const token = newToken();
    const expiresAt = await ctx.runMutation(internal.mcpTokens.commitToken, {
      name,
      hash: await sha256Hex(token),
    });
    return { token, endpoint: mcpEndpoint(), expiresAt };
  },
});

/**
 * Stores the hash of a token {@link create} made, for the signed-in person,
 * and audits `user.mcp_token_created` with its id, name and expiry. The
 * caller, the switch, the name and both limits are checked here, in the
 * transaction that inserts, not in the action that made the token.
 *
 * @returns When the token expires.
 * @throws {ConvexError} In this order: MCP_OFF_MESSAGE; "Name the connection
 *   in 1–60 characters."; MCP_CREATE_LIMITED; MCP_TOKEN_LIMIT_MESSAGE.
 * @throws {Error} The session refusal of currentUser.
 */
export const commitToken = internalMutation({
  args: { name: v.string(), hash: v.string() },
  handler: async (ctx, args): Promise<number> => {
    const user = await currentUser(ctx);
    if (!(await readMcpSettings(ctx)).enabled)
      throw new ConvexError(MCP_OFF_MESSAGE);
    const name = exposeRejections(() => mcpTokenNameSchema.parse(args.name));
    await consume(
      ctx,
      `mcp-token-create:${user._id}`,
      MCP_TOKENS_CREATED_PER_HOUR,
      HOUR,
      MCP_CREATE_LIMITED,
    );
    const now = Date.now();
    const active = (await unrevokedTokensOf(ctx, user._id)).filter(
      (row) => row.expiresAt > now,
    );
    if (active.length >= MAX_ACTIVE_MCP_TOKENS)
      throw new ConvexError(MCP_TOKEN_LIMIT_MESSAGE);
    const expiresAt = now + MCP_TOKEN_LIFETIME_DAYS * DAY;
    const id = await ctx.db.insert("mcpTokens", {
      userId: user._id,
      name,
      hash: args.hash,
      expiresAt,
    });
    await audit(ctx, user._id, "user.mcp_token_created", user._id, {
      after: { tokenId: id, name, expiresAt },
    });
    return expiresAt;
  },
});

/**
 * Revokes one of the signed-in person's tokens; it stops at its next request.
 * Audits `user.mcp_token_revoked` with its id and name.
 *
 * @param id - The token's id, as `list` gives it.
 * @returns null.
 * @throws {ConvexError} MCP_TOKEN_NOT_FOUND for an id that is not theirs,
 *   not a token, or already revoked, worded alike so it tells nothing.
 * @throws {Error} The session refusal of currentUser.
 */
export const revoke = mutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const user = await currentUser(ctx);
    const tokenId = ctx.db.normalizeId("mcpTokens", id);
    const row = tokenId && (await ctx.db.get(tokenId));
    if (!row || row.userId !== user._id || row.revokedAt !== undefined)
      throw new ConvexError(MCP_TOKEN_NOT_FOUND);
    await ctx.db.patch(row._id, { revokedAt: Date.now() });
    await audit(ctx, user._id, "user.mcp_token_revoked", user._id, {
      after: { tokenId: row._id, name: row.name },
    });
    return null;
  },
});

/**
 * Admits one MCP request: the switch, the token and its account, then the
 * token's rate limit. Records "last used" at most once per
 * MCP_LAST_USED_INTERVAL.
 *
 * @param hash - The SHA-256 of the presented token, from hashMcpToken.
 * @returns Whose request it is, or why it is refused: "off" before any token
 *   is read, "unauthorized" for an unknown, revoked or expired token or a
 *   disabled account, "rate-limited" past either allowance.
 */
export const admit = internalMutation({
  args: { hash: v.string() },
  handler: async (ctx, { hash }): Promise<McpAdmission> => {
    if (!(await readMcpSettings(ctx)).enabled)
      return { ok: false, refusal: "off" };
    const now = Date.now();
    const token = await ctx.db
      .query("mcpTokens")
      .withIndex("hash", (q) => q.eq("hash", hash))
      .unique();
    const user = token && (await ctx.db.get(token.userId));
    if (!token || !mcpTokenUsable(token, user, now))
      return { ok: false, refusal: "unauthorized" };
    if (!(await spendRequest(ctx, token._id)))
      return { ok: false, refusal: "rate-limited" };
    if (now - (token.lastUsedAt ?? 0) >= MCP_LAST_USED_INTERVAL)
      await ctx.db.patch(token._id, { lastUsedAt: now });
    return { ok: true, userId: token.userId, tokenId: token._id };
  },
});

/**
 * Revokes every unrevoked token of every account and audits that once, as
 * the deploy. It is run from the command line after a backup is restored,
 * because a restore brings back tokens revoked since the backup was taken
 * (docs/runbooks/backup-restore.md).
 *
 * @returns How many tokens were revoked; the audit row
 *   `mcp.tokens.revoked_all` records the same count, even when it is 0.
 */
export const revokeAll = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const now = Date.now();
    const open = await ctx.db
      .query("mcpTokens")
      .withIndex("revoked", (q) => q.eq("revokedAt", undefined))
      .collect();
    for (const row of open) await ctx.db.patch(row._id, { revokedAt: now });
    await audit(
      ctx,
      DEPLOY_ACTOR,
      "mcp.tokens.revoked_all",
      REVOKED_ALL_ENTITY,
      {
        reason: REVOKED_ALL_REASON,
        after: { count: open.length },
      },
    );
    return open.length;
  },
});

/**
 * Revokes every unrevoked token of one account, where the account-security
 * paths end its sessions (disabling, an administrator's or break-glass
 * password reset, the person's own password change). The change that calls it
 * is the audited event, and records the count.
 *
 * @param ctx - Mutation context; patches the account's token rows.
 * @param userId - The account.
 * @returns How many tokens were revoked.
 */
export async function revokeMcpTokens(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<number> {
  const now = Date.now();
  const open = await unrevokedTokensOf(ctx, userId);
  for (const row of open) await ctx.db.patch(row._id, { revokedAt: now });
  return open.length;
}

/**
 * Tells whether a token may still read for its account right now.
 *
 * @returns True only for an unrevoked, unexpired token whose account exists,
 *   is active (the test sign-in applies) and is the token's own.
 */
export function mcpTokenUsable(
  token: Doc<"mcpTokens">,
  user: Doc<"users"> | null,
  now: number,
): boolean {
  return (
    token.revokedAt === undefined &&
    token.expiresAt > now &&
    isActiveAccount(user) &&
    user._id === token.userId
  );
}

/**
 * The SHA-256 of a presented token, as stored. A string that is not shaped
 * like a token is refused before hashing, so junk never reaches the database.
 *
 * @param token - The bearer token as presented.
 * @returns The hash in lowercase hex; null for a malformed token.
 */
export async function hashMcpToken(token: string): Promise<string | null> {
  return TOKEN_PATTERN.test(token) ? sha256Hex(token) : null;
}

/**
 * The URL an MCP client connects to: the deployment's HTTP actions host.
 *
 * @returns Null when Convex gives no CONVEX_SITE_URL.
 */
export function mcpEndpoint(): string | null {
  const site = process.env.CONVEX_SITE_URL;
  return site ? site.replace(/\/$/, "") + MCP_PATH : null;
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
  const base64 = btoa(String.fromCharCode(...bytes));
  return (
    MCP_TOKEN_PREFIX +
    base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  );
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// Only unrevoked rows: the revoked ones are history that grows with every
// create and revoke, and no revocation or limit check may read it.
function unrevokedTokensOf(ctx: QueryCtx | MutationCtx, userId: Id<"users">) {
  return ctx.db
    .query("mcpTokens")
    .withIndex("user", (q) => q.eq("userId", userId).eq("revokedAt", undefined))
    .collect();
}

// consumeAll refuses with a ConvexError before recording anything; that
// refusal is the one expected failure here, and becomes HTTP 429.
async function spendRequest(ctx: MutationCtx, tokenId: Id<"mcpTokens">) {
  try {
    await consumeAll(ctx, [
      {
        key: `mcp:minute:${tokenId}`,
        limit: MCP_REQUESTS_PER_MINUTE,
        windowMs: MINUTE,
        message: MCP_RATE_LIMITED,
      },
      {
        key: `mcp:day:${tokenId}`,
        limit: MCP_REQUESTS_PER_DAY,
        windowMs: DAY,
        message: MCP_RATE_LIMITED,
      },
    ]);
    return true;
  } catch (error) {
    if (error instanceof ConvexError) return false;
    throw error;
  }
}
