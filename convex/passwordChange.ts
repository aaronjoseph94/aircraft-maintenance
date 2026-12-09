/**
 * Responsibility: Lets a signed-in user change their own password.
 * Layer: Server. One public action over two internal steps; audited.
 * Dependencies: @convex-dev/auth/server, convex/values, ./_generated,
 *   ./access, ./accountGuards, ./auth (setPasswordInStore), ./mcpTokens,
 *   ./pushSubscriptions, src/domain/accountRules.
 *
 * The current password is checked by the sign-in library's own account check,
 * so a wrong one counts toward, and is refused by, the same per-account
 * failed-sign-in limit as sign-in: changing a password is no way around it.
 * The new one is set by one internal mutation, with the ended sessions and the
 * audit row, so they succeed or fail together. The library's store still sets
 * a password only for a signed-in system administrator (auth.ts); this module
 * reaches it through setPasswordInStore, as the audited break-glass reset does.
 *
 * Like the rest of the server, a missing or lapsed session is a plain Error
 * (access.ts), not a ConvexError.
 */
import { ConvexError, v } from "convex/values";
import { retrieveAccount } from "@convex-dev/auth/server";
import {
  action,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { activeIdentity, audit } from "./access";
import {
  assertNewPassword,
  clearSignInLockout,
  endOtherSessions,
} from "./accountGuards";
import { setPasswordInStore } from "./auth";
import { revokeMcpTokens } from "./mcpTokens";
import { forgetDevices } from "./pushSubscriptions";
import {
  CURRENT_PASSWORD_WRONG,
  PASSWORD_UNCHANGED,
  SIGN_IN_PAUSED,
} from "../src/domain/accountRules";

// The sentence access.ts gives every caller without a current session.
const SESSION_REQUIRED = "An active account and session are required.";

// Sign-in never applies the password rules, so a password set before today's
// 128-character limit may be longer; this stays generous for those. Past it the
// value is refused as wrong before the library hashes it, so an oversized
// value costs the server no hashing and the person no failed attempt.
const CURRENT_PASSWORD_MAX_UNITS = 1_024;

// retrieveAccount throws a plain Error whose message is the library's reason.
// The failed attempt is counted in its own committed mutation first, so
// turning the Error into a refusal here keeps the count.
const LIBRARY_REFUSALS = new Map([
  ["InvalidSecret", CURRENT_PASSWORD_WRONG],
  ["TooManyFailedAttempts", SIGN_IN_PAUSED],
]);

/** The signed-in user, the session in use and the sign-in email. */
interface PasswordOwner {
  userId: Id<"users">;
  sessionId: Id<"authSessions">;
  email: string;
}

/**
 * Changes the signed-in user's own password after checking the current one,
 * keeping the session that made the change and ending the user's others.
 *
 * @param currentPassword - Checked like a sign-in, so a wrong one counts
 *   toward the failed-sign-in limit; one over 1,024 UTF-16 units is refused as
 *   wrong without being checked or counted.
 * @param newPassword - 15 or more characters, not a common one (ADR-0009).
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} PASSWORD_UNCHANGED, then the password rules' refusal,
 *   neither spending an attempt; CURRENT_PASSWORD_WRONG, which counts as a
 *   failed sign-in; SIGN_IN_PAUSED while that limit pauses the account.
 */
export const changeMyPassword = action({
  args: { currentPassword: v.string(), newPassword: v.string() },
  handler: async (ctx, { currentPassword, newPassword }): Promise<void> => {
    const owner = await ctx.runQuery(internal.passwordChange.passwordOwner, {});
    if (currentPassword.length > CURRENT_PASSWORD_MAX_UNITS)
      throw new ConvexError(CURRENT_PASSWORD_WRONG);
    if (newPassword === currentPassword)
      throw new ConvexError(PASSWORD_UNCHANGED);
    assertNewPassword(newPassword, owner.email);
    await verifyCurrentPassword(ctx, owner.email, currentPassword);
    await ctx.runMutation(internal.passwordChange.commitPasswordChange, {
      userId: owner.userId,
      sessionId: owner.sessionId,
      newPassword,
    });
  },
});

/**
 * The signed-in user whose password may be changed, for the action, which
 * cannot read the database itself.
 *
 * @returns The user's id, current session and sign-in email.
 * @throws {Error} "An active account and session are required."
 */
export const passwordOwner = internalQuery({
  args: {},
  handler: async (ctx): Promise<PasswordOwner> => await ownerOf(ctx),
});

/**
 * Sets the password and finishes the change in one transaction: ends the
 * user's other sessions, clears the failed-sign-in counter, forgets their
 * alerted devices, revokes their AI tool tokens and audits
 * "user.password_changed" with counts only. The
 * account and email come from the caller's own session, so a caller can
 * change no one else's password.
 *
 * @param userId - Must be the signed-in user.
 * @param sessionId - Must be the session in use; it stays signed in.
 * @param newPassword - Checked against the password rules again.
 * @throws {Error} "An active account and session are required." unless the
 *   caller is that user on that session.
 * @throws {ConvexError} The password rules' refusal.
 */
export const commitPasswordChange = internalMutation({
  args: {
    userId: v.id("users"),
    sessionId: v.id("authSessions"),
    newPassword: v.string(),
  },
  handler: async (ctx, { userId, sessionId, newPassword }): Promise<void> => {
    const owner = await ownerOf(ctx);
    if (owner.userId !== userId || owner.sessionId !== sessionId)
      throw new Error(SESSION_REQUIRED);
    assertNewPassword(newPassword, owner.email);
    await setPasswordInStore(ctx, owner.email, newPassword);
    const sessionsEnded = await endOtherSessions(ctx, userId, sessionId);
    const signInLockoutCleared = await clearSignInLockout(ctx, userId);
    await forgetDevices(ctx, userId);
    const mcpTokensRevoked = await revokeMcpTokens(ctx, userId);
    await audit(ctx, userId, "user.password_changed", userId, {
      after: { sessionsEnded, signInLockoutCleared, mcpTokensRevoked },
    });
  },
});

async function ownerOf(ctx: QueryCtx | MutationCtx): Promise<PasswordOwner> {
  const identity = await activeIdentity(ctx);
  if (!identity?.user.email) throw new Error(SESSION_REQUIRED);
  return {
    userId: identity.user._id,
    sessionId: identity.session._id,
    email: identity.user.email,
  };
}

async function verifyCurrentPassword(
  ctx: ActionCtx,
  email: string,
  secret: string,
): Promise<void> {
  try {
    await retrieveAccount(ctx, {
      provider: "password",
      account: { id: email, secret },
    });
  } catch (error) {
    const refusal =
      error instanceof Error ? LIBRARY_REFUSALS.get(error.message) : undefined;
    if (refusal) throw new ConvexError(refusal);
    throw new Error("Could not check the current password.", { cause: error });
  }
}
