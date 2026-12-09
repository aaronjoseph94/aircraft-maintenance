/**
 * Responsibility: Pins a user's own password change: only the signed-in
 *   person's password changes, the current password is bounded and checked
 *   against the sign-in limit, the new one meets the reset rules, other
 *   sessions and alerted devices end, and the whole change, its audit row
 *   included, lands in one transaction.
 * Layer: Test. convex-test suite through the real sign-in library; never
 *   shipped in the build.
 * Dependencies: @convex-dev/auth, jose, convex (passwordChange, auth, access,
 *   schema), src/domain/passwordRules.
 */
import { convexTest, type TestConvex } from "convex-test";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { exportPKCS8, generateKeyPair } from "jose";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { audit, currentUser } from "./access";
import { MAX_FAILED_SIGN_INS_PER_HOUR } from "./auth";
import {
  PASSWORD_COMMON_MESSAGE,
  PASSWORD_LENGTH_MESSAGE,
} from "../src/domain/passwordRules";

// Every check hashes a real password (scrypt); allow for a busy machine.
vi.setConfig({ testTimeout: 60_000 });

// Lets a test make the change log refuse one write; every other call runs the
// real writer.
vi.mock("./access", async (importOriginal) => {
  const real = await importOriginal<typeof import("./access")>();
  return { ...real, audit: vi.fn(real.audit) };
});

// Lets a test see whether the current password was handed to the library, which
// hashes it; every call runs the real check.
vi.mock("@convex-dev/auth/server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@convex-dev/auth/server")>();
  return { ...real, retrieveAccount: vi.fn(real.retrieveAccount) };
});

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);

// A successful password sign-in issues a signed JWT.
beforeAll(async () => {
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  vi.stubEnv("JWT_PRIVATE_KEY", await exportPKCS8(privateKey));
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
});
afterAll(() => vi.unstubAllEnvs());

type Deployment = TestConvex<typeof schema>;

const EMAIL = "pilot@example.test";
const NEIGHBOUR = "neighbour@example.test";
const PASSWORD = "correct-horse-battery-1";
const NEW_PASSWORD = "a long unusual phrase";
const DAY_MS = 86_400_000;
// The longest current password the change accepts, spelled out here so moving
// the limit fails the test. Sign-in never applies the rules, so a password set
// before today's 128-character rule can be this long.
const LONGEST_CURRENT_PASSWORD = 1_024;
// The user-facing refusals, spelled out so a reworded one fails here.
const WRONG_CURRENT = "Current password is incorrect.";
const UNCHANGED = "Choose a new password that differs from the current one.";
const PAUSED = "Too many tries pauses sign-in for a while.";
const SESSION_REQUIRED = "An active account and session are required.";
const NOT_AN_ADMINISTRATOR =
  "A password is set only by a system administrator in Administration.";

/**
 * A pilot with a password login signed in on two devices, a neighbour with a
 * session of their own, and the client of the pilot's first session.
 */
async function fixture(pilotPassword = PASSWORD) {
  const t: Deployment = convexTest(schema, modules);
  const [pilot, neighbour] = [
    await createLogin(t, EMAIL, pilotPassword),
    await createLogin(t, NEIGHBOUR),
  ];
  await signIn(t, EMAIL, pilotPassword);
  await signIn(t, EMAIL, pilotPassword);
  const [here, elsewhere] = await sessionsOf(t, pilot);
  const neighbourSession = await startSession(t, neighbour);
  const me = t.withIdentity({ subject: `${pilot}|${here}` });
  return { t, pilot, neighbour, neighbourSession, here, elsewhere, me };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const createLogin = (t: Deployment, email: string, secret = PASSWORD) =>
  t.action(
    async (ctx) =>
      (
        await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret },
          profile: {
            name: email,
            email,
            active: true,
            isAdmin: false,
            groupIds: [],
          },
        })
      ).user._id,
  );

const signIn = (t: Deployment, email: string, password: string) =>
  t.action(api.auth.signIn, {
    provider: "password",
    params: { flow: "signIn", email, password },
  });

const startSession = (t: Deployment, userId: Id<"users">) =>
  t.run(async (ctx) => {
    const session = await ctx.db.insert("authSessions", {
      userId,
      expirationTime: Date.now() + DAY_MS,
    });
    await ctx.db.insert("authRefreshTokens", {
      sessionId: session,
      expirationTime: Date.now() + DAY_MS,
    });
    return session;
  });

const sessionsOf = (t: Deployment, userId: Id<"users">) =>
  t.run(async (ctx) =>
    (await ctx.db.query("authSessions").collect())
      .filter((s) => s.userId === userId)
      .map((s) => s._id),
  );

const tokenSessions = (t: Deployment) =>
  t.run(async (ctx) =>
    (await ctx.db.query("authRefreshTokens").collect()).map((r) => r.sessionId),
  );

// What each login's counter row holds, whole attempts only.
const attemptsLeft = (t: Deployment) =>
  t.run(async (ctx) =>
    (await ctx.db.query("authRateLimits").collect()).map((r) =>
      Math.floor(r.attemptsLeft),
    ),
  );

const passwordHashes = (t: Deployment) =>
  t.run(async (ctx) =>
    (await ctx.db.query("authAccounts").collect()).map((a) => a.secret),
  );

const hashOf = (t: Deployment, email: string) =>
  t.run(
    async (ctx) =>
      (
        await ctx.db
          .query("authAccounts")
          .withIndex("providerAndAccountId", (q) =>
            q.eq("provider", "password").eq("providerAccountId", email),
          )
          .unique()
      )?.secret,
  );

const auditRows = (t: Deployment) =>
  t.run((ctx) => ctx.db.query("audit").collect());

const changes = (t: Deployment) =>
  t.run(async (ctx) =>
    (await ctx.db.query("audit").collect()).filter(
      (a) => a.action === "user.password_changed",
    ),
  );

// The error a run rejects with.
const refusal = (run: Promise<unknown>) =>
  run.then(
    () => {
      throw new Error("Expected a refusal.");
    },
    (error: unknown) => error as Error & { data?: unknown },
  );

const change = (
  who: Fixture["me"],
  currentPassword: string,
  newPassword = NEW_PASSWORD,
) =>
  who.action(api.passwordChange.changeMyPassword, {
    currentPassword,
    newPassword,
  });

// A refusal reads exactly `message` and carries neither password. The server's
// own refusals are ConvexErrors, so people see them in production; a missing
// session stays a plain Error, as access.ts keeps it.
async function expectRefusedWith(
  run: Promise<unknown>,
  message: string,
  typed: string[],
) {
  const error = await refusal(run);
  expect(error.name).toBe("ConvexError");
  expect(error.message).toBe(message);
  expect(error.data).toBe(message);
  expectNoSecret(error, typed);
}

async function expectPlainRefusal(
  run: Promise<unknown>,
  message: string,
  typed: string[],
) {
  const error = await refusal(run);
  expect(error.name).toBe("Error");
  expect(error.message).toBe(message);
  expect(error.data).toBeUndefined();
  expectNoSecret(error, typed);
}

function expectNoSecret(error: Error, typed: string[]) {
  const shown = JSON.stringify([error.message, error.cause ?? null]);
  for (const secret of typed) expect(shown).not.toContain(secret);
}

// Nothing the change would write was written.
async function expectUnchanged(f: Fixture, hashes: unknown[]) {
  expect(await passwordHashes(f.t)).toEqual(hashes);
  expect(await sessionsOf(f.t, f.pilot)).toEqual([f.here, f.elsewhere]);
  expect(await changes(f.t)).toEqual([]);
}

it("changes the signed-in user's own password: the old one stops signing in and the new one signs in", async () => {
  const f = await fixture();
  const actionsBefore = (await auditRows(f.t)).map((a) => a.action);

  await change(f.me, PASSWORD);

  // The check of the current password is no sign-in: it adds no sign-in row
  // and no session.
  expect((await auditRows(f.t)).map((a) => a.action)).toEqual([
    ...actionsBefore,
    "user.password_changed",
  ]);
  expect(await sessionsOf(f.t, f.pilot)).toEqual([f.here]);
  await expect(signIn(f.t, EMAIL, PASSWORD)).rejects.toThrow();
  expect((await signIn(f.t, EMAIL, NEW_PASSWORD)).tokens).toBeTruthy();
});

it("takes no user to change: a named one is refused as an unknown argument, and no one else's password moves", async () => {
  const f = await fixture();
  const neighbourHash = () => hashOf(f.t, NEIGHBOUR);
  const before = await neighbourHash();

  await expect(
    f.me.action(api.passwordChange.changeMyPassword, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
      userId: f.neighbour,
    } as never),
  ).rejects.toThrow();
  expect(await neighbourHash()).toBe(before);

  await change(f.me, PASSWORD);

  expect(await neighbourHash()).toBe(before);
  expect((await signIn(f.t, NEIGHBOUR, PASSWORD)).tokens).toBeTruthy();
});

it("keeps this session and its refresh tokens, ends the user's other sessions and tokens, and touches no one else's", async () => {
  const f = await fixture();
  const third = await startSession(f.t, f.pilot);
  expect(await sessionsOf(f.t, f.pilot)).toEqual([f.here, f.elsewhere, third]);

  await change(f.me, PASSWORD);

  expect(await sessionsOf(f.t, f.pilot)).toEqual([f.here]);
  expect(await sessionsOf(f.t, f.neighbour)).toEqual([f.neighbourSession]);
  const tokens = await tokenSessions(f.t);
  expect(tokens).toContain(f.here);
  expect(tokens).toContain(f.neighbourSession);
  expect(tokens).not.toContain(f.elsewhere);
  expect(tokens).not.toContain(third);
  expect(tokens.sort()).toEqual([f.here, f.neighbourSession].sort());
});

it("audits one user.password_changed row by the user about themselves, with counts only", async () => {
  const f = await fixture();
  const hashBefore = (await passwordHashes(f.t)).join("");

  await change(f.me, PASSWORD);

  const rows = await changes(f.t);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    actorId: f.pilot,
    entityUuid: f.pilot,
    action: "user.password_changed",
  });
  expect(rows[0].programUuid).toBeUndefined();
  expect(rows[0].before).toBeUndefined();
  expect(rows[0].reason).toBeUndefined();
  expect(JSON.parse(rows[0].after!)).toEqual({
    sessionsEnded: 1,
    signInLockoutCleared: false,
    mcpTokensRevoked: 0,
  });
  const written = JSON.stringify(await auditRows(f.t));
  for (const secret of [PASSWORD, NEW_PASSWORD, EMAIL, hashBefore])
    expect(written).not.toContain(secret);
  for (const hash of await passwordHashes(f.t))
    expect(written).not.toContain(hash!);
});

it("forgets the user's alerted devices and no one else's", async () => {
  const f = await fixture();
  const device = (userId: Id<"users">, name: string) =>
    f.t.run((ctx) =>
      ctx.db.insert("pushSubscriptions", {
        userId,
        endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
        keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) },
        createdAt: 0,
        lastSeenAt: 0,
      }),
    );
  await device(f.pilot, "pilot");
  const kept = await device(f.neighbour, "neighbour");

  await change(f.me, PASSWORD);

  expect(
    (await f.t.run((ctx) => ctx.db.query("pushSubscriptions").collect())).map(
      (d) => d._id,
    ),
  ).toEqual([kept]);
});

it("clears the failed-sign-in counter on success", async () => {
  const f = await fixture();
  for (let i = 0; i < 3; i++)
    await expectRefusedWith(
      change(f.me, `wrong-guess-number-${i}`),
      WRONG_CURRENT,
      [`wrong-guess-number-${i}`],
    );
  expect(await attemptsLeft(f.t)).toEqual([MAX_FAILED_SIGN_INS_PER_HOUR - 3]);

  await change(f.me, PASSWORD);

  expect(await attemptsLeft(f.t)).toEqual([]);
});

it("clears and reports a lockout counter the commit itself finds", async () => {
  const f = await fixture();
  // The library resets the counter once the current password is right, so
  // the commit step is run alone to see it clear one.
  await f.t.run(async (ctx) => {
    const login = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) =>
        q.eq("userId", f.pilot).eq("provider", "password"),
      )
      .unique();
    await ctx.db.insert("authRateLimits", {
      identifier: login!._id,
      lastAttemptTime: Date.now(),
      attemptsLeft: 2,
    });
  });

  await f.me.mutation(internal.passwordChange.commitPasswordChange, {
    userId: f.pilot,
    sessionId: f.here,
    newPassword: NEW_PASSWORD,
  });

  expect(await attemptsLeft(f.t)).toEqual([]);
  expect(JSON.parse((await changes(f.t))[0].after!)).toEqual({
    sessionsEnded: 1,
    signInLockoutCleared: true,
    mcpTokensRevoked: 0,
  });
});

it("refuses a wrong current password with its fixed message and counts one failed sign-in", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);

  await expectRefusedWith(
    change(f.me, "not-the-password-at-all"),
    WRONG_CURRENT,
    ["not-the-password-at-all", NEW_PASSWORD],
  );

  expect(await attemptsLeft(f.t)).toEqual([MAX_FAILED_SIGN_INS_PER_HOUR - 1]);
  await expectUnchanged(f, hashes);
  expect((await signIn(f.t, EMAIL, PASSWORD)).tokens).toBeTruthy();
});

it("refuses an over-long current password with the wrong-password text before the library hashes it, spending no attempt", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);
  vi.mocked(retrieveAccount).mockClear();

  for (const length of [LONGEST_CURRENT_PASSWORD + 1, 2_000_000]) {
    const tooLong = "p".repeat(length);
    await expectRefusedWith(change(f.me, tooLong), WRONG_CURRENT, [
      tooLong,
      NEW_PASSWORD,
    ]);
  }

  expect(retrieveAccount).not.toHaveBeenCalled();
  expect(await attemptsLeft(f.t)).toEqual([]);
  await expectUnchanged(f, hashes);
});

it("still changes the password when the current one is exactly the longest accepted", async () => {
  const longest = "p".repeat(LONGEST_CURRENT_PASSWORD);
  const f = await fixture(longest);
  vi.mocked(retrieveAccount).mockClear();

  await change(f.me, longest);

  expect(retrieveAccount).toHaveBeenCalledOnce();
  expect(await sessionsOf(f.t, f.pilot)).toEqual([f.here]);
  expect((await signIn(f.t, EMAIL, NEW_PASSWORD)).tokens).toBeTruthy();
});

it("refuses an over-long new password with the length rule before the current password is hashed", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);
  const tooLong = "n".repeat(2_000_000);
  vi.mocked(retrieveAccount).mockClear();

  await expectRefusedWith(
    change(f.me, PASSWORD, tooLong),
    PASSWORD_LENGTH_MESSAGE,
    [PASSWORD, tooLong],
  );

  expect(retrieveAccount).not.toHaveBeenCalled();
  expect(await attemptsLeft(f.t)).toEqual([]);
  await expectUnchanged(f, hashes);
});

it("counts a wrong current password and a wrong sign-in against one limit", async () => {
  const f = await fixture();

  await expectRefusedWith(
    change(f.me, "wrong-in-settings-1"),
    WRONG_CURRENT,
    [],
  );
  await expect(signIn(f.t, EMAIL, "wrong-on-the-sign-in-1")).rejects.toThrow();

  expect(await attemptsLeft(f.t)).toEqual([MAX_FAILED_SIGN_INS_PER_HOUR - 2]);
});

it("pauses the change once the failed-sign-in limit is spent, even with the right current password", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);
  for (let i = 0; i < MAX_FAILED_SIGN_INS_PER_HOUR; i++)
    await expectRefusedWith(
      change(f.me, `wrong-guess-number-${i}`),
      WRONG_CURRENT,
      [],
    );

  await expectRefusedWith(change(f.me, PASSWORD), PAUSED, [
    PASSWORD,
    NEW_PASSWORD,
  ]);

  await expectUnchanged(f, hashes);
  // The same pause holds sign-in, so the old password is not yet known to
  // work or not; lifting the counter shows it was never replaced.
  await expect(signIn(f.t, EMAIL, PASSWORD)).rejects.toThrow();
  await f.t.run(async (ctx) => {
    for (const row of await ctx.db.query("authRateLimits").collect())
      await ctx.db.delete(row._id);
  });
  expect((await signIn(f.t, EMAIL, PASSWORD)).tokens).toBeTruthy();
});

it("refuses a new password equal to the current one without spending an attempt", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);

  await expectRefusedWith(change(f.me, PASSWORD, PASSWORD), UNCHANGED, [
    PASSWORD,
  ]);
  // Equal and wrong still reads as unchanged: the current password is never
  // tried, so no attempt is spent.
  await expectRefusedWith(
    change(f.me, "wrong-but-equal-twice", "wrong-but-equal-twice"),
    UNCHANGED,
    ["wrong-but-equal-twice"],
  );

  expect(await attemptsLeft(f.t)).toEqual([]);
  await expectUnchanged(f, hashes);
});

it("refuses a short, common or email-based new password with the rule's own message, spending no attempt", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);
  const wrong = "wrong-current-password";

  for (const [next, message] of [
    ["short-pass-1", PASSWORD_LENGTH_MESSAGE],
    ["qwertyuiopasdfgh", PASSWORD_COMMON_MESSAGE],
    [`xx-${EMAIL}-xx`, PASSWORD_COMMON_MESSAGE],
  ])
    await expectRefusedWith(change(f.me, wrong, next), message, [wrong, next]);
  // With the right current password the refusal is the same.
  await expectRefusedWith(
    change(f.me, PASSWORD, "short-pass-1"),
    PASSWORD_LENGTH_MESSAGE,
    [PASSWORD],
  );

  expect(await attemptsLeft(f.t)).toEqual([]);
  await expectUnchanged(f, hashes);
});

it("says only that the check failed, never the library's reason, when the account has no password login", async () => {
  const f = await fixture();
  await f.t.run(async (ctx) => {
    for (const login of await ctx.db.query("authAccounts").collect())
      if (login.userId === f.pilot) await ctx.db.delete(login._id);
  });

  await expectPlainRefusal(
    change(f.me, PASSWORD),
    "Could not check the current password.",
    [PASSWORD, NEW_PASSWORD, "InvalidAccountId"],
  );
  expect(await sessionsOf(f.t, f.pilot)).toEqual([f.here, f.elsewhere]);
  expect(await changes(f.t)).toEqual([]);
});

it("refuses a missing session in the words the rest of the server uses", async () => {
  const t = convexTest(schema, modules);

  const error = await refusal(t.run((ctx) => currentUser(ctx)));

  expect(error.message).toBe(SESSION_REQUIRED);
});

it("refuses a caller who is signed out, on an ended session or disabled, writing nothing", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);
  const args = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };

  await expectPlainRefusal(
    f.t.action(api.passwordChange.changeMyPassword, args),
    SESSION_REQUIRED,
    [PASSWORD, NEW_PASSWORD],
  );
  const ended = f.t.withIdentity({ subject: `${f.pilot}|${f.elsewhere}` });
  await f.t.run((ctx) => ctx.db.delete(f.elsewhere));
  await expectPlainRefusal(
    ended.action(api.passwordChange.changeMyPassword, args),
    SESSION_REQUIRED,
    [],
  );
  await f.t.run((ctx) => ctx.db.patch(f.pilot, { active: false }));
  await expectPlainRefusal(change(f.me, PASSWORD), SESSION_REQUIRED, []);

  expect(await attemptsLeft(f.t)).toEqual([]);
  expect(await passwordHashes(f.t)).toEqual(hashes);
  expect(await changes(f.t)).toEqual([]);
  expect(await sessionsOf(f.t, f.pilot)).toEqual([f.here]);
});

// The mutation is internal, but it trusts nothing it was handed: it still
// refuses a caller who is not that user on that session.
it("commits for no one but the user on the session it was given", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);
  const commit = (
    who: Fixture["me"],
    userId: Id<"users">,
    sessionId: Id<"authSessions">,
  ) =>
    who.mutation(internal.passwordChange.commitPasswordChange, {
      userId,
      sessionId,
      newPassword: NEW_PASSWORD,
    });
  const asNeighbour = f.t.withIdentity({
    subject: `${f.neighbour}|${f.neighbourSession}`,
  });
  const fromElsewhere = f.t.withIdentity({
    subject: `${f.pilot}|${f.elsewhere}`,
  });

  // Another user, naming the pilot and the pilot's session.
  await expectPlainRefusal(
    commit(asNeighbour, f.pilot, f.here),
    SESSION_REQUIRED,
    [NEW_PASSWORD],
  );
  // The pilot's other session, naming the first one.
  await expectPlainRefusal(
    commit(fromElsewhere, f.pilot, f.here),
    SESSION_REQUIRED,
    [NEW_PASSWORD],
  );
  // The pilot, naming another user; and no one signed in at all, as the deploy
  // key runs it.
  await expectPlainRefusal(
    commit(f.me, f.neighbour, f.here),
    SESSION_REQUIRED,
    [],
  );
  await expectPlainRefusal(commit(f.t, f.pilot, f.here), SESSION_REQUIRED, []);

  await expectUnchanged(f, hashes);
});

it("checks the password rules again in the commit, whatever the action passed", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);

  for (const [weak, message] of [
    ["short-pass-1", PASSWORD_LENGTH_MESSAGE],
    [`xx-${EMAIL}-xx`, PASSWORD_COMMON_MESSAGE],
  ])
    await expectRefusedWith(
      f.me.mutation(internal.passwordChange.commitPasswordChange, {
        userId: f.pilot,
        sessionId: f.here,
        newPassword: weak,
      }),
      message,
      [weak],
    );

  await expectUnchanged(f, hashes);
});

it("changes nothing when the change log refuses the audit row", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);
  const device = await f.t.run((ctx) =>
    ctx.db.insert("pushSubscriptions", {
      userId: f.pilot,
      endpoint: "https://fcm.googleapis.com/fcm/send/pilot",
      keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) },
      createdAt: 0,
      lastSeenAt: 0,
    }),
  );
  vi.mocked(audit).mockRejectedValueOnce(new Error("The change log is down."));

  await expect(change(f.me, PASSWORD)).rejects.toThrow();

  await expectUnchanged(f, hashes);
  expect(await tokenSessions(f.t)).toContain(f.elsewhere);
  expect(
    (await f.t.run((ctx) => ctx.db.query("pushSubscriptions").collect())).map(
      (d) => d._id,
    ),
  ).toEqual([device]);
  expect((await signIn(f.t, EMAIL, PASSWORD)).tokens).toBeTruthy();
});

// AI tool tokens carry no session, so ending the other sessions does not end
// them: the change revokes them in its own transaction (ADR-0025).
const REVOKED_EARLIER = 1_234;
const addToken = (
  t: Deployment,
  userId: Id<"users">,
  name: string,
  revokedAt?: number,
) =>
  t.run((ctx) =>
    ctx.db.insert("mcpTokens", {
      userId,
      name,
      hash: name.padEnd(64, "0"),
      expiresAt: Date.now() + DAY_MS,
      ...(revokedAt === undefined ? {} : { revokedAt }),
    }),
  );
const revokedAtByName = (t: Deployment) =>
  t.run(async (ctx) =>
    Object.fromEntries(
      (await ctx.db.query("mcpTokens").collect()).map((row) => [
        row.name,
        row.revokedAt,
      ]),
    ),
  );

it("revokes the user's AI tool tokens and no one else's, and counts them in the audit row", async () => {
  const f = await fixture();
  await addToken(f.t, f.pilot, "live-one");
  await addToken(f.t, f.pilot, "live-two");
  await addToken(f.t, f.pilot, "earlier", REVOKED_EARLIER);
  await addToken(f.t, f.neighbour, "theirs");

  await change(f.me, PASSWORD);

  const revoked = await revokedAtByName(f.t);
  expect(revoked["live-one"]).toEqual(expect.any(Number));
  expect(revoked["live-two"]).toEqual(expect.any(Number));
  expect(revoked.earlier).toBe(REVOKED_EARLIER);
  expect(revoked.theirs).toBeUndefined();
  expect(JSON.parse((await changes(f.t))[0].after!)).toEqual({
    sessionsEnded: 1,
    signInLockoutCleared: false,
    mcpTokensRevoked: 2,
  });
});

it("keeps the tokens live and the old password valid when a failure follows the token revocation", async () => {
  const f = await fixture();
  const hashes = await passwordHashes(f.t);
  await addToken(f.t, f.pilot, "live-one");
  vi.mocked(audit).mockRejectedValueOnce(new Error("The change log is down."));

  await expect(change(f.me, PASSWORD)).rejects.toThrow();

  expect((await revokedAtByName(f.t))["live-one"]).toBeUndefined();
  await expectUnchanged(f, hashes);
  expect((await signIn(f.t, EMAIL, PASSWORD)).tokens).toBeTruthy();
});

it("revokes nothing when the current password is wrong", async () => {
  const f = await fixture();
  await addToken(f.t, f.pilot, "live-one");

  await expectRefusedWith(change(f.me, "not-the-password-1"), WRONG_CURRENT, [
    "not-the-password-1",
  ]);

  expect((await revokedAtByName(f.t))["live-one"]).toBeUndefined();
});

it("leaves the auth store refusing a password change from anyone but a signed-in system administrator", async () => {
  const f = await fixture();
  await change(f.me, PASSWORD);
  const hashes = await passwordHashes(f.t);
  const request = {
    type: "modifyAccount",
    provider: "password",
    account: { id: EMAIL, secret: `${NEW_PASSWORD}-again` },
  };

  for (const caller of [f.me, f.t])
    await expectPlainRefusal(
      caller.mutation(internal.auth.libraryStore, { args: request }),
      NOT_AN_ADMINISTRATOR,
      [],
    );

  expect(await passwordHashes(f.t)).toEqual(hashes);
  expect((await signIn(f.t, EMAIL, NEW_PASSWORD)).tokens).toBeTruthy();
});
