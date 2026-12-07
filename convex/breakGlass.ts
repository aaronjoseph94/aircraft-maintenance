/**
 * Responsibility: The deploy key's audited password reset for a system
 *   administrator, when no administrator can sign in to reset it in the app.
 * Layer: Server. One internal mutation, run only with the deploy key.
 * Dependencies: convex/values, ./_generated, ./access, ./accountGuards,
 *   ./auth (setPasswordInStore), ./mcpTokens, ./pushSubscriptions.
 *
 * The auth library's store refuses a password change from the command line,
 * where it would write no change-log row, so this is the one reset outside
 * Administration (docs/runbooks/break-glass-admin.md).
 */
import { ConvexError, v } from "convex/values";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { audit, DEPLOY_ACTOR } from "./access";
import {
  assertNewPassword,
  clearSignInLockout,
  endSessions,
  normalizeEmail,
} from "./accountGuards";
import { setPasswordInStore } from "./auth";
import { revokeMcpTokens } from "./mcpTokens";
import { forgetDevices } from "./pushSubscriptions";

const NO_PASSWORD_LOGIN = "No account signs in with this email.";
const NOT_ACTIVE_ADMINISTRATOR =
  "This account is not an active system administrator.";

/**
 * Sets an active system administrator's password, signs them out on every
 * device, unlocks the account, forgets its alerted devices and revokes its AI
 * tool tokens, as Administration's reset does. Audits "user.password_reset"
 * as the deploy, with the lockout, session and token counts; the row never
 * holds the password or a hash. All of it is one transaction: a refusal
 * writes nothing.
 *
 * @param email - The administrator's login email; trimmed and lower-cased.
 * @param password - 15 or more characters, not a common one (ADR-0009).
 * @throws {ConvexError} "No account signs in with this email."; "This account
 *   is not an active system administrator."; the password rules' messages.
 */
export const resetAdministratorPassword = internalMutation({
  args: { email: v.string(), password: v.string() },
  handler: async (ctx, args): Promise<void> => {
    const email = normalizeEmail(args.email);
    const user = await administratorByLogin(ctx, email);
    assertNewPassword(args.password, email);
    await setPasswordInStore(ctx, email, args.password);
    const sessionsEnded = await endSessions(ctx, user._id);
    const signInLockoutCleared = await clearSignInLockout(ctx, user._id);
    await forgetDevices(ctx, user._id);
    const mcpTokensRevoked = await revokeMcpTokens(ctx, user._id);
    await audit(ctx, DEPLOY_ACTOR, "user.password_reset", user._id, {
      reason: "Break-glass reset with the deploy key.",
      after: { signInLockoutCleared, sessionsEnded, mcpTokensRevoked },
    });
  },
});

async function administratorByLogin(
  ctx: MutationCtx,
  email: string,
): Promise<Doc<"users">> {
  const login = await ctx.db
    .query("authAccounts")
    .withIndex("providerAndAccountId", (q) =>
      q.eq("provider", "password").eq("providerAccountId", email),
    )
    .unique();
  const user = login && (await ctx.db.get(login.userId));
  if (!user) throw new ConvexError(NO_PASSWORD_LOGIN);
  if (user.isAdmin !== true || user.active !== true)
    throw new ConvexError(NOT_ACTIVE_ADMINISTRATOR);
  return user;
}
