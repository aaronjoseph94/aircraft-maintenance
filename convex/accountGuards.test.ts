/**
 * Responsibility: Pins the account helpers' answers: a new account's checks,
 *   which logins hold an email, what signing out (everywhere, or on every
 *   device but one) and unlocking report, and the uniform refusal.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/accountGuards, convex/schema, convex/values,
 *   src/domain/accountRules, src/domain/passwordRules.
 */
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { expect, it } from "vitest";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  assertCreatedHere,
  clearSignInLockout,
  emailInUse,
  endOtherSessions,
  endSessions,
  normalizeEmail,
  uniformCreateError,
  validateAccount,
} from "./accountGuards";
import { EMAIL_UNAVAILABLE } from "../src/domain/accountRules";
import {
  PASSWORD_COMMON_MESSAGE,
  PASSWORD_LENGTH_MESSAGE,
} from "../src/domain/passwordRules";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);

async function signIn(ctx: MutationCtx, userId: Id<"users">) {
  await openSession(ctx, userId);
}

async function openSession(ctx: MutationCtx, userId: Id<"users">, tokens = 1) {
  const sessionId = await ctx.db.insert("authSessions", {
    userId,
    expirationTime: Date.now() + 1000,
  });
  for (let i = 0; i < tokens; i++)
    await ctx.db.insert("authRefreshTokens", {
      sessionId,
      expirationTime: Date.now() + 1000,
    });
  return sessionId;
}

it("gives a new account as stored, and refuses a bad one or a weak password as ConvexErrors", () => {
  const password = "Tarmac-sunrise gauge 4417";
  expect(
    validateAccount(" Pat@Example.TEST ", " Pat Pilot ", password),
  ).toEqual({ email: "pat@example.test", name: "Pat Pilot" });
  const refusals: [string, () => unknown][] = [
    [
      "A valid email and name are required.",
      () => validateAccount("not-an-email", "Pat", password),
    ],
    [
      PASSWORD_LENGTH_MESSAGE,
      () => validateAccount("p@x.test", "Pat", "short"),
    ],
    [
      PASSWORD_COMMON_MESSAGE,
      () => validateAccount("pat@x.test", "Pat", `${password} pat@x.test`),
    ],
  ];
  for (const [message, run] of refusals)
    expect(run, message).toThrow(
      expect.objectContaining({ name: "ConvexError", data: message }),
    );
});

it("finds an email held by a user or a password login, not another login", async () => {
  expect(normalizeEmail("  Pilot@Example.TEST ")).toBe("pilot@example.test");
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "user@example.test" });
    for (const [provider, providerAccountId] of [
      ["password", "login@example.test"],
      ["google", "google@example.test"],
    ])
      await ctx.db.insert("authAccounts", {
        userId,
        provider,
        providerAccountId,
      });
    expect(await emailInUse(ctx, "user@example.test")).toBe(true);
    expect(await emailInUse(ctx, "login@example.test")).toBe(true);
    expect(await emailInUse(ctx, "google@example.test")).toBe(false);
  });
});

it("ends only the user's sessions and counts them", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const pilot = await ctx.db.insert("users", { email: "pilot@example.test" });
    const other = await ctx.db.insert("users", { email: "other@example.test" });
    for (const userId of [pilot, pilot, other]) await signIn(ctx, userId);
    expect(await endSessions(ctx, pilot)).toBe(2);
    expect(await endSessions(ctx, pilot)).toBe(0);
    expect(await ctx.db.query("authSessions").collect()).toHaveLength(1);
    expect(await ctx.db.query("authRefreshTokens").collect()).toHaveLength(1);
  });
});

it("ends every other session of the user and its tokens, and keeps the one named", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const pilot = await ctx.db.insert("users", { email: "pilot@example.test" });
    const other = await ctx.db.insert("users", { email: "other@example.test" });
    const first = await openSession(ctx, pilot, 2);
    const kept = await openSession(ctx, pilot, 2);
    const third = await openSession(ctx, pilot);
    const bystander = await openSession(ctx, other);

    expect(await endOtherSessions(ctx, pilot, kept)).toBe(2);

    const sessions = await ctx.db.query("authSessions").collect();
    expect(sessions.map((s) => s._id).sort()).toEqual([kept, bystander].sort());
    expect(sessions.map((s) => s._id)).not.toContain(first);
    expect(sessions.map((s) => s._id)).not.toContain(third);
    const tokens = await ctx.db.query("authRefreshTokens").collect();
    expect(tokens.map((token) => token.sessionId).sort()).toEqual(
      [kept, kept, bystander].sort(),
    );
    expect(await endOtherSessions(ctx, pilot, kept)).toBe(0);
  });
});

// Characterizes current behaviour: the kept id is only a filter over the
// user's own sessions, so a session of someone else is never kept or counted.
it("ends all of the user's sessions when the session to keep is not theirs", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const pilot = await ctx.db.insert("users", { email: "pilot@example.test" });
    const other = await ctx.db.insert("users", { email: "other@example.test" });
    await openSession(ctx, pilot);
    const strangers = await openSession(ctx, other);

    expect(await endOtherSessions(ctx, pilot, strangers)).toBe(1);
    expect(
      (await ctx.db.query("authSessions").collect()).map((s) => s._id),
    ).toEqual([strangers]);
  });
});

it("reports whether a sign-in lockout was cleared", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      email: "pilot@example.test",
    });
    const login = await ctx.db.insert("authAccounts", {
      userId,
      provider: "password",
      providerAccountId: "pilot@example.test",
    });
    await ctx.db.insert("authRateLimits", {
      identifier: login,
      lastAttemptTime: Date.now(),
      attemptsLeft: 0,
    });
    expect(await clearSignInLockout(ctx, userId)).toBe(true);
    expect(await ctx.db.query("authRateLimits").collect()).toEqual([]);
    expect(await clearSignInLockout(ctx, userId)).toBe(false);
  });
});

it("answers an existing account with the one uniform refusal", () => {
  const exists = new Error("Account pilot@example.test already exists");
  expect(uniformCreateError(exists)).toEqual(
    new ConvexError(EMAIL_UNAVAILABLE),
  );
  expect(uniformCreateError(exists)).toBeInstanceOf(ConvexError);
  const locked = new Error(
    "Sign-up refused for existing account pilot@example.test: too many failed attempts",
  );
  expect(uniformCreateError(locked)).toEqual(
    new ConvexError(EMAIL_UNAVAILABLE),
  );
  const other = new Error("Network down");
  expect(uniformCreateError(other)).toBe(other);
  expect(() => assertCreatedHere({ _creationTime: 99 }, 100)).toThrow(
    EMAIL_UNAVAILABLE,
  );
  expect(() => assertCreatedHere({ _creationTime: 99 }, 100)).toThrow(
    ConvexError,
  );
  expect(() => assertCreatedHere({ _creationTime: 100 }, 100)).not.toThrow();
});
