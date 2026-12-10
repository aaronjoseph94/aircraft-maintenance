/**
 * Responsibility: Pins the deploy key's break-glass password reset: who it
 *   refuses and with what message, that it signs the administrator out
 *   everywhere, and that its change-log row names the deploy and holds no
 *   secret.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: @convex-dev/auth, jose, convex (breakGlass, auth, schema),
 *   src/domain/passwordRules, the server's own sources (read as text).
 */
import { convexTest, type TestConvex } from "convex-test";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { exportPKCS8, generateKeyPair } from "jose";
import { createAccount } from "@convex-dev/auth/server";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PASSWORD_LENGTH_MESSAGE } from "../src/domain/passwordRules";

// Resetting hashes a real password (scrypt); allow for a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const SERVER_SOURCES = import.meta.glob<string>(
  ["./**/*.ts", "!./**/*.test.ts", "!./**/*.d.ts", "!./_generated/**"],
  { query: "?raw", import: "default", eager: true },
);

type Deployment = TestConvex<typeof schema>;

const OLD_PASSWORD = "correct-horse-battery-1";
const NEW_PASSWORD = "Runway-lantern copper 8812";
const ROOT = "root@example.test";

// Signing in with the new password issues a signed JWT.
beforeAll(async () => {
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  vi.stubEnv("JWT_PRIVATE_KEY", await exportPKCS8(privateKey));
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
});
afterAll(() => vi.unstubAllEnvs());

const refusal = (run: Promise<unknown>) =>
  run.then(
    () => {
      throw new Error("Expected a refusal.");
    },
    (error: unknown) => error,
  );

const reset = (t: Deployment, email: string, password = NEW_PASSWORD) =>
  t.mutation(internal.breakGlass.resetAdministratorPassword, {
    email,
    password,
  });

it("resets an active administrator's password and records it as the deploy, with no secret", async () => {
  const t = convexTest(schema, modules);
  const root = await createAccountFor(t, ROOT, { isAdmin: true });
  const login = await loginOf(t, ROOT);
  await t.run((ctx) =>
    ctx.db.insert("authRateLimits", {
      identifier: login._id,
      lastAttemptTime: Date.now(),
      attemptsLeft: 0,
    }),
  );

  await reset(t, "  Root@Example.TEST ");

  expect((await signIn(t, ROOT, NEW_PASSWORD)).tokens).not.toBeNull();
  expect(await refusal(signIn(t, ROOT, OLD_PASSWORD))).toBeInstanceOf(Error);
  const rows = await t.run((ctx) => ctx.db.query("audit").collect());
  const resets = rows.filter((row) => row.actorId === "deploy");
  expect(resets).toHaveLength(1);
  expect(resets[0]).toMatchObject({
    action: "user.password_reset",
    entityUuid: root,
    reason: "Break-glass reset with the deploy key.",
  });
  expect(JSON.parse(resets[0].after!)).toEqual({
    signInLockoutCleared: true,
    sessionsEnded: 0,
    mcpTokensRevoked: 0,
  });
  const written = JSON.stringify(rows);
  expect(written).not.toContain(NEW_PASSWORD);
  expect(written).not.toContain(login.secret!);
  expect(written).not.toContain((await loginOf(t, ROOT)).secret!);
});

it("signs the administrator out everywhere and no one else", async () => {
  const t = convexTest(schema, modules);
  const root = await createAccountFor(t, ROOT, { isAdmin: true });
  const other = await createAccountFor(t, "other@example.test", {});
  for (const userId of [root, root, other]) await startSession(t, userId);

  await reset(t, ROOT);

  const remaining = await t.run(async (ctx) => ({
    sessions: await ctx.db.query("authSessions").collect(),
    tokens: await ctx.db.query("authRefreshTokens").collect(),
  }));
  expect(remaining.sessions.map((s) => s.userId)).toEqual([other]);
  expect(remaining.tokens.map((token) => token.sessionId)).toEqual([
    remaining.sessions[0]._id,
  ]);
  const row = await t.run((ctx) =>
    ctx.db
      .query("audit")
      .withIndex("entity", (q) => q.eq("entityUuid", root))
      .unique(),
  );
  expect(JSON.parse(row!.after!)).toMatchObject({ sessionsEnded: 2 });
});

// AI tool tokens carry no session, so signing the administrator out does not
// end them (ADR-0025).
it("revokes the administrator's AI tool tokens and no one else's, and records the count", async () => {
  const t = convexTest(schema, modules);
  const root = await createAccountFor(t, ROOT, { isAdmin: true });
  const other = await createAccountFor(t, "other@example.test", {});
  await addToken(t, root, "live-one");
  await addToken(t, root, "live-two");
  await addToken(t, root, "earlier", REVOKED_EARLIER);
  await addToken(t, other, "theirs");

  await reset(t, ROOT);

  const revoked = await revokedAtByName(t);
  expect(revoked["live-one"]).toEqual(expect.any(Number));
  expect(revoked["live-two"]).toEqual(expect.any(Number));
  expect(revoked.earlier).toBe(REVOKED_EARLIER);
  expect(revoked.theirs).toBeUndefined();
  const [row] = await t.run((ctx) => ctx.db.query("audit").collect());
  expect(JSON.parse(row.after!)).toMatchObject({ mcpTokensRevoked: 2 });
});

it("leaves the tokens live when the reset is refused", async () => {
  const t = convexTest(schema, modules);
  const root = await createAccountFor(t, ROOT, { isAdmin: true });
  await addToken(t, root, "live-one");

  await refusal(reset(t, ROOT, "short"));

  expect((await revokedAtByName(t))["live-one"]).toBeUndefined();
});

it("refuses an unknown email, a non-administrator, an inactive administrator and a weak password, changing nothing", async () => {
  const t = convexTest(schema, modules);
  await createAccountFor(t, "pilot@example.test", {});
  await createAccountFor(t, "gone@example.test", {
    isAdmin: true,
    active: false,
  });
  await createAccountFor(t, ROOT, { isAdmin: true });
  const hashes = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("authAccounts").collect()).map((a) => a.secret),
    );
  const before = await hashes();

  for (const [email, password, message] of [
    [
      "nobody@example.test",
      NEW_PASSWORD,
      "No account signs in with this email.",
    ],
    [
      "pilot@example.test",
      NEW_PASSWORD,
      "This account is not an active system administrator.",
    ],
    [
      "gone@example.test",
      NEW_PASSWORD,
      "This account is not an active system administrator.",
    ],
    [ROOT, "short", PASSWORD_LENGTH_MESSAGE],
  ])
    expect(await refusal(reset(t, email, password))).toMatchObject({
      data: message,
    });

  expect(await hashes()).toEqual(before);
  expect(await t.run((ctx) => ctx.db.query("audit").collect())).toEqual([]);
});

it("leaves the library's store refusing a password change from the command line", async () => {
  const t = convexTest(schema, modules);
  await createAccountFor(t, ROOT, { isAdmin: true });
  const request = {
    type: "modifyAccount",
    provider: "password",
    account: { id: ROOT, secret: NEW_PASSWORD },
  };

  expect(
    await refusal(t.mutation(internal.auth.libraryStore, { args: request })),
  ).toMatchObject({
    message: expect.stringContaining(
      "A password is set only by a system administrator in Administration.",
    ),
  });
  expect((await signIn(t, ROOT, OLD_PASSWORD)).tokens).not.toBeNull();
});

// The helper skips the store's guard, so only the two audited mutations may
// call it: the deploy key's reset here, and a user's own change, which checks
// the current password first (passwordChange.ts).
it("sets a password past the store's guard only in breakGlass.ts and passwordChange.ts", () => {
  const importers = Object.entries(SERVER_SOURCES)
    .filter(([, source]) => /\bsetPasswordInStore\b/.test(source))
    .map(([file]) => file)
    .sort();

  expect(importers).toEqual([
    "./auth.ts",
    "./breakGlass.ts",
    "./passwordChange.ts",
  ]);
});

const REVOKED_EARLIER = 1_234;

function addToken(
  t: Deployment,
  userId: Id<"users">,
  name: string,
  revokedAt?: number,
) {
  return t.run((ctx) =>
    ctx.db.insert("mcpTokens", {
      userId,
      name,
      hash: name.padEnd(64, "0"),
      expiresAt: Date.now() + 86_400_000,
      ...(revokedAt === undefined ? {} : { revokedAt }),
    }),
  );
}

async function revokedAtByName(t: Deployment) {
  const rows = await t.run((ctx) => ctx.db.query("mcpTokens").collect());
  return Object.fromEntries(rows.map((row) => [row.name, row.revokedAt]));
}

async function createAccountFor(
  t: Deployment,
  email: string,
  { isAdmin = false, active = true }: { isAdmin?: boolean; active?: boolean },
): Promise<Id<"users">> {
  const id = await t.action(
    async (ctx) =>
      (
        await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret: OLD_PASSWORD },
          profile: { email, active, isAdmin: false, groupIds: [] },
        })
      ).user._id,
  );
  // As an install set up before the setup code has one; only tests may write
  // the flag straight into the table.
  if (isAdmin) await t.run((ctx) => ctx.db.patch(id, { isAdmin }));
  return id;
}

function loginOf(t: Deployment, email: string) {
  return t.run(async (ctx) => {
    const login = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", "password").eq("providerAccountId", email),
      )
      .unique();
    if (!login) throw new Error(`No login for ${email}.`);
    return login;
  });
}

function startSession(t: Deployment, userId: Id<"users">) {
  return t.run(async (ctx) => {
    const sessionId = await ctx.db.insert("authSessions", {
      userId,
      expirationTime: Date.now() + 86_400_000,
    });
    await ctx.db.insert("authRefreshTokens", {
      sessionId,
      expirationTime: Date.now() + 86_400_000,
    });
  });
}

function signIn(t: Deployment, email: string, password: string) {
  return t.action(api.auth.signIn, {
    provider: "password",
    params: { flow: "signIn", email, password },
  });
}
