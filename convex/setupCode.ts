/**
 * Responsibility: The first administrator's setup code on the server: the
 *   deploy step opens setup with the code's fingerprint, and one claim with
 *   the code creates the first system administrator.
 * Layer: Server. Two public functions that take no session, the code being
 *   the credential, and one internal mutation for the deploy step.
 * Dependencies: ./_generated, ./access (audit), ./accountGuards,
 *   ./rateLimits, ./userErrors, src/domain (setupCode, accountRules).
 *
 * The claim does everything in one transaction, so two claims cannot both
 * find the install empty. No function takes hashes: whoever reads the stored
 * ones still needs the code (ADR-0018).
 */
import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { audit } from "./access";
import { uniformCreateError, validateAccount } from "./accountGuards";
import { consume, HOUR } from "./rateLimits";
import { exposeRejections } from "./userErrors";
import { EMAIL_UNAVAILABLE } from "../src/domain/accountRules";
import {
  normalizeSetupCode,
  parseFingerprint,
  sameDigest,
  setupCodeHashes,
  SETUP_ATTEMPTS_PER_HOUR,
  SETUP_HAS_ACCOUNTS,
  SETUP_TOO_MANY_ATTEMPTS,
  SETUP_WINDOW_MS,
  type ClaimOutcome,
  type SetupStatus,
} from "../src/domain/setupCode";

// Install-wide, so its change-log rows name no Flight Program.
const SETUP_CODE_ENTITY = "setup-code";
const DEPLOY_ACTOR = "deploy";

type SetupRow = Doc<"setupCode">;
type PendingRow = SetupRow & { selectorHash: string; codeHash: string };

/**
 * Where the install stands, for the sign-in and setup screens before anyone
 * has signed in.
 *
 * @returns `ready` once an account exists or a code was claimed; `open`
 *   while an unexpired code is pending; otherwise `waiting`.
 */
export const status = query({
  args: {},
  handler: async (ctx): Promise<SetupStatus> => {
    const row = await setupRow(ctx);
    if (await isClosed(ctx, row)) return "ready";
    // A subscribed screen is not told when the code expires; the claim reads
    // the clock again.
    return isPending(row, Date.now()) ? "open" : "waiting";
  },
});

/**
 * Creates the first system administrator with the pending setup code, then
 * closes setup for good. A wrong selector writes nothing, so only someone
 * holding the code's first 15 characters can spend its hourly allowance.
 *
 * @param code - The code as typed; longer than 64 characters is invalid.
 * @param name - The administrator's name.
 * @param email - Their login email, stored trimmed and lower-cased.
 * @param password - 15 or more characters, not a common one (ADR-0009).
 * @returns `{ ok: true }` once the account exists; `closed` when the install
 *   already has an account or was claimed; `waiting` when no unexpired code
 *   is pending; `invalid` for any other code. A wrong verifier is counted in
 *   `failedAttempts` and the allowance, and the count is kept.
 * @throws {ConvexError} "A valid email and name are required."; the
 *   password rules' messages; SETUP_TOO_MANY_ATTEMPTS once the hour's 5
 *   attempts are spent, even for the right code; EMAIL_UNAVAILABLE for an
 *   email an orphaned login holds. A throw writes nothing.
 */
export const claim = mutation({
  args: {
    code: v.string(),
    name: v.string(),
    email: v.string(),
    password: v.string(),
  },
  handler: async (ctx, args): Promise<ClaimOutcome> => {
    const account = validateAccount(args.email, args.name, args.password);
    const code = normalizeSetupCode(args.code);
    const row = await setupRow(ctx);
    if (await isClosed(ctx, row)) return { ok: false, reason: "closed" };
    if (!isPending(row, Date.now())) return { ok: false, reason: "waiting" };
    const hashes = code === null ? null : await setupCodeHashes(code);
    if (!hashes || !sameDigest(hashes.selectorHash, row.selectorHash))
      return { ok: false, reason: "invalid" };
    await consume(
      ctx,
      `setup-code:${row.selectorHash}`,
      SETUP_ATTEMPTS_PER_HOUR,
      HOUR,
      SETUP_TOO_MANY_ATTEMPTS,
    );
    // Returned, not thrown: a throw would roll back the count just made.
    if (!sameDigest(hashes.codeHash, row.codeHash)) {
      await ctx.db.patch(row._id, { failedAttempts: row.failedAttempts + 1 });
      return { ok: false, reason: "invalid" };
    }
    const userId = await createAdministrator(ctx, account, args.password);
    await closeSetup(ctx, row, userId);
    return { ok: true };
  },
});

/**
 * Opens setup for 7 days with the customer's fingerprint, for the deploy
 * step. A new fingerprint retires any pending code and gets its own hourly
 * allowance; the same fingerprint keeps its code and the allowance it has
 * spent this hour, since the allowance belongs to the code. Audits
 * "setupCode.opened" as the deploy, with the replaced row's failed attempts
 * and expiry as `before`, so reopening never loses the count of wrong codes.
 *
 * @param fingerprint - As the customer's setup-code page wrote it.
 * @returns When setup closes unless claimed first.
 * @throws {ConvexError} FINGERPRINT_INVALID; SETUP_HAS_ACCOUNTS once an
 *   account exists or a code was claimed.
 */
export const open = internalMutation({
  args: { fingerprint: v.string() },
  handler: async (ctx, { fingerprint }): Promise<{ expiresAt: number }> => {
    const hashes = exposeRejections(() => parseFingerprint(fingerprint));
    const row = await setupRow(ctx);
    if (await isClosed(ctx, row)) throw new ConvexError(SETUP_HAS_ACCOUNTS);
    const now = Date.now();
    const opened = {
      ...hashes,
      openedAt: now,
      expiresAt: now + SETUP_WINDOW_MS,
      failedAttempts: 0,
    };
    if (row) await ctx.db.replace(row._id, opened);
    else await ctx.db.insert("setupCode", opened);
    await audit(ctx, DEPLOY_ACTOR, "setupCode.opened", SETUP_CODE_ENTITY, {
      before: row
        ? { failedAttempts: row.failedAttempts, expiresAt: row.expiresAt }
        : undefined,
      after: {
        expiresAt: opened.expiresAt,
        replacedPending: isPending(row, now),
      },
    });
    return { expiresAt: opened.expiresAt };
  },
});

function setupRow(ctx: QueryCtx): Promise<SetupRow | null> {
  return ctx.db.query("setupCode").first();
}

// A claim closes setup for good: its tombstone keeps it closed with no
// account left, so deleting accounts never reopens a public way in.
async function isClosed(ctx: QueryCtx, row: SetupRow | null) {
  if (row?.claimedAt !== undefined) return true;
  return (await ctx.db.query("users").first()) !== null;
}

function isPending(row: SetupRow | null, now: number): row is PendingRow {
  return (
    row?.selectorHash !== undefined &&
    row.codeHash !== undefined &&
    now < row.expiresAt
  );
}

// The library's own account creation, inside this transaction: it hashes the
// password and makes the user from the profile (auth.ts createOrUpdateUser).
// The library never stores an administrator, so the grant is made here, in
// the same transaction as its change-log row (closeSetup).
async function createAdministrator(
  ctx: MutationCtx,
  account: { email: string; name: string },
  password: string,
): Promise<Id<"users">> {
  const created = await ctx
    .runMutation(internal.auth.libraryStore, {
      args: {
        type: "createAccountFromCredentials",
        provider: "password",
        account: { id: account.email, secret: password },
        profile: { ...account, active: true, isAdmin: false, groupIds: [] },
      },
    })
    .catch((error: unknown) => {
      throw uniformCreateError(error);
    });
  // With no user on the install, a login already holding the email is an
  // orphan. The library returns it, with no user, when the password matches,
  // and throws when it does not; both get the same refusal, so the answer
  // never tells whether the password matched.
  const user =
    created && typeof created === "object" && "user" in created
      ? (created.user as Doc<"users"> | null)
      : null;
  if (!user) throw new ConvexError(EMAIL_UNAVAILABLE);
  await ctx.db.patch(user._id, { isAdmin: true });
  return user._id;
}

// Deletes the hashes, so the code can never match again, and records the
// claim with the account's creation.
async function closeSetup(
  ctx: MutationCtx,
  row: PendingRow,
  userId: Id<"users">,
) {
  await ctx.db.patch(row._id, {
    selectorHash: undefined,
    codeHash: undefined,
    claimedAt: Date.now(),
    claimedBy: userId,
  });
  // The only public route that grants system administration, so the row
  // records the grant as well as the account.
  await audit(ctx, userId, "user.created", userId, {
    after: { isAdmin: true, groupIds: [] },
  });
  await audit(ctx, userId, "setupCode.claimed", SETUP_CODE_ENTITY, {
    after: { failedAttempts: row.failedAttempts, openedAt: row.openedAt },
  });
}
