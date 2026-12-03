/**
 * Responsibility: Pins that sign-in refusals stay plain Errors, which
 *   production hides alike, so their class reveals nothing about an account;
 *   that a disabled account's password is checked as a wrong one; that every
 *   password flow but sign-in is closed; that sign-out ends the session on
 *   the server; that a forged refresh token signs no one out; and that the
 *   library's store, which the deploy key reaches, neither makes an
 *   administrator nor sets a password without a signed-in administrator, and
 *   refuses a request it does not know before the library sees it.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: @convex-dev/auth, jose, convex (auth, admin, operations,
 *   schema).
 */
import { convexTest } from "convex-test";
import { afterAll, beforeAll, it, vi, expect } from "vitest";
import { exportPKCS8, generateKeyPair } from "jose";
import { ConvexError } from "convex/values";
import { convexAuth, createAccount } from "@convex-dev/auth/server";
import { Password } from "@convex-dev/auth/providers/Password";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_FAILED_SIGN_INS_PER_HOUR } from "./auth";

// Provisioning hashes real passwords (scrypt); allow for a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PASSWORD = "correct-horse-battery-1";

// A successful password sign-in issues a signed JWT.
beforeAll(async () => {
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  vi.stubEnv("JWT_PRIVATE_KEY", await exportPKCS8(privateKey));
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
});
afterAll(() => vi.unstubAllEnvs());

// The error a run rejects with.
const refusal = (run: Promise<unknown>) =>
  run.then(
    () => {
      throw new Error("Expected a refusal.");
    },
    (error: unknown) => error,
  );

it("refuses sign-up, a disabled account and a wrong password, none as a ConvexError", async () => {
  const t = convexTest(schema, modules);
  const subject = await t.run(async (ctx) => {
    const user = await ctx.db.insert("users", {
      name: "System",
      active: true,
      isAdmin: true,
      groupIds: [],
    });
    const session = await ctx.db.insert("authSessions", {
      userId: user,
      expirationTime: Date.now() + 86400000,
    });
    return `${user}|${session}`;
  });
  const system = t.withIdentity({ subject });
  const provision = async (email: string) =>
    (await system.action(api.admin.createUser, {
      email,
      name: "Pilot",
      password: PASSWORD,
    })) as Id<"users">;
  const disabled = await provision("disabled@example.test");
  await provision("active@example.test");
  await system.mutation(api.admin.updateUser, {
    id: disabled,
    active: false,
    isAdmin: false,
    groupIds: [],
  });
  const signIn = (flow: string, email: string, password: string) =>
    refusal(
      t.action(api.auth.signIn, {
        provider: "password",
        params: { flow, email, password },
      }),
    );
  const signUp = await signIn("signUp", "new@example.test", PASSWORD);
  const off = await signIn("signIn", "disabled@example.test", PASSWORD);
  const wrong = await signIn("signIn", "active@example.test", `${PASSWORD}x`);
  expect(signUp).toMatchObject({
    message: "Accounts are managed by your administrator.",
  });
  // A disabled account is answered exactly as a wrong password.
  expect(off).toMatchObject({ message: (wrong as Error).message });
  for (const error of [signUp, off, wrong]) {
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ConvexError);
  }
});

it("closes every password flow but sign-in, and sign-out ends the session on the server", async () => {
  const t = convexTest(schema, modules);
  const user = await t.action(
    async (ctx) =>
      (
        await createAccount(ctx, {
          provider: "password",
          account: { id: "pilot@example.test", secret: PASSWORD },
          profile: {
            email: "pilot@example.test",
            active: true,
            isAdmin: false,
            groupIds: [],
          },
        })
      ).user._id,
  );
  const params = {
    email: "pilot@example.test",
    password: PASSWORD,
    newPassword: `${PASSWORD}-taken-over`,
    code: "12345678",
  };
  for (const flow of [
    "signUp",
    "reset",
    "reset-verification",
    "email-verification",
    undefined,
  ])
    expect(
      await refusal(
        t.action(api.auth.signIn, {
          provider: "password",
          params: { ...params, flow },
        }),
      ),
    ).toMatchObject({ message: "Accounts are managed by your administrator." });
  // The password is unchanged and nobody else was signed in or created.
  await t.action(api.auth.signIn, {
    provider: "password",
    params: { ...params, flow: "signIn" },
  });
  const rows = () =>
    t.run(async (ctx) => ({
      users: (await ctx.db.query("users").collect()).length,
      sessions: await ctx.db.query("authSessions").collect(),
      tokens: (await ctx.db.query("authRefreshTokens").collect()).length,
    }));
  const before = await rows();
  expect(before.users).toBe(1);
  expect(before.sessions.map((s) => s.userId)).toEqual([user]);
  const asPilot = t.withIdentity({
    subject: `${user}|${before.sessions[0]._id}`,
  });
  expect(await asPilot.query(api.operations.signedInUser, {})).toBe(user);
  await asPilot.action(api.auth.signOut, {});
  expect(await rows()).toEqual({ users: 1, sessions: [], tokens: 0 });
  // The signed-out token is refused even before it expires.
  expect(await asPilot.query(api.operations.signedInUser, {})).toBeNull();
});

it("stores nothing for a code exchange naming an email or phone, which no sign-in method uses", async () => {
  const t = convexTest(schema, modules);
  const noise = "x".repeat(10_000);
  for (const extra of [{ email: noise }, { phone: noise }])
    expect(
      await t.action(api.auth.signIn, {
        params: { code: "12345678", ...extra },
      }),
    ).toEqual({ tokens: null });
  expect(
    await t.run((ctx) => ctx.db.query("authRateLimits").collect()),
  ).toEqual([]);
});

// The library clears a correct password's failure count
// before the disabled account is refused, so the lockout, and the extra
// session step's timing, confirmed the password.
it("counts a disabled account's correct password as a failed sign-in", async () => {
  const t = convexTest(schema, modules);
  const user = await createPilot(t, "off@example.test", false);
  for (const password of [`${PASSWORD}x`, PASSWORD])
    expect(
      await refusal(passwordSignIn(t, "off@example.test", password)),
    ).toBeInstanceOf(Error);
  const limits = await t.run((ctx) => ctx.db.query("authRateLimits").collect());
  expect(limits).toHaveLength(1);
  expect(limits[0].attemptsLeft).toBeLessThan(
    MAX_FAILED_SIGN_INS_PER_HOUR - 1.5,
  );
  const sessions = await t.run((ctx) =>
    ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", user))
      .collect(),
  );
  expect(sessions).toEqual([]);
});

// The library deletes the session a refresh token names
// whenever the token is not a live one of that session, so pairing any
// refresh token id with someone else's session id signed them out.
it("signs no one out for a refresh token naming another session", async () => {
  const t = convexTest(schema, modules);
  for (const email of ["victim@example.test", "other@example.test"])
    await createPilot(t, email, true);
  const victim = await refreshTokenOf(t, "victim@example.test");
  const other = await refreshTokenOf(t, "other@example.test");
  const [otherToken, otherSession] = other.split("|");
  const [, victimSession] = victim.split("|");
  const gone = await t.run(async (ctx) => {
    const sessionId = ctx.db.normalizeId("authSessions", otherSession)!;
    const id = await ctx.db.insert("authRefreshTokens", {
      sessionId,
      expirationTime: Date.now() + 86_400_000,
    });
    await ctx.db.delete(id);
    return id;
  });
  for (const forged of [
    `${otherToken}|${victimSession}`,
    `${gone}|${victimSession}`,
  ])
    expect(await t.action(api.auth.signIn, { refreshToken: forged })).toEqual({
      tokens: null,
    });
  const refreshed = await t.action(api.auth.signIn, { refreshToken: victim });
  expect(refreshed.tokens?.refreshToken).toMatch(`|${victimSession}`);
});

// Both store functions are internal, so the deploy key runs them from the
// command line; the library writes no change-log row for either request.
const STORES = [internal.auth.libraryStore, internal.auth.store] as const;

it("never stores an administrator through the library's store, whoever calls it", async () => {
  const t = convexTest(schema, modules);
  for (const [at, store] of STORES.entries()) {
    const email = `glass-${at}@example.test`;
    const request = {
      type: "createAccountFromCredentials",
      provider: "password",
      account: { id: email, secret: PASSWORD },
      profile: {
        name: "Glass",
        email,
        active: true,
        isAdmin: true,
        groupIds: [],
      },
    };
    expect(await refusal(t.mutation(store, { args: request }))).toMatchObject({
      message: expect.stringContaining(
        "An administrator is never created here: the setup-code claim or Administration grants it.",
      ),
    });
  }
  expect(await t.run((ctx) => ctx.db.query("users").collect())).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("authAccounts").collect())).toEqual(
    [],
  );
});

it("sets no password through the library's store without a signed-in system administrator", async () => {
  const t = convexTest(schema, modules);
  const target = await createAdministrator(t, "root@example.test");
  const member = await createPilot(t, "member@example.test", true);
  const memberCaller = t.withIdentity(await sessionOf(t, member));
  const hashes = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("authAccounts").collect()).map((a) => a.secret),
    );
  const before = await hashes();
  for (const store of STORES)
    for (const caller of [t, memberCaller])
      expect(
        await refusal(
          caller.mutation(store, {
            args: {
              type: "modifyAccount",
              provider: "password",
              account: { id: "root@example.test", secret: `${PASSWORD}-new` },
            },
          }),
        ),
      ).toMatchObject({
        message: expect.stringContaining(
          "A password is set only by a system administrator in Administration.",
        ),
      });
  expect(await hashes()).toEqual(before);
  expect(
    (await passwordSignIn(t, "root@example.test", PASSWORD)).tokens,
  ).not.toBeNull();
  expect(await t.run((ctx) => ctx.db.get(target))).toMatchObject({
    isAdmin: true,
  });
});

// Convex Auth registers its store without a way to check requests first, so
// libraryStore runs the handler Convex keeps on the registered function; a
// release that moves it fails here, by name, before every sign-in fails.
it("finds the handler Convex keeps on the library's registered store", () => {
  const { store } = convexAuth({ providers: [Password()] });

  expect(typeof (store as unknown as { _handler?: unknown })._handler).toBe(
    "function",
  );
});

it("refuses an unknown request and a password that is not text before the library sees them", async () => {
  const t = convexTest(schema, modules);
  await createPilot(t, "pilot@example.test", true);
  const requests = [
    [{ type: "dropEverything" }, "The auth store does not take this request."],
    [{}, "The auth store does not take this request."],
    [
      {
        type: "retrieveAccountWithCredentials",
        provider: "password",
        account: { id: "pilot@example.test", secret: { length: 20 } },
      },
      "A password must be text.",
    ],
  ] as const;

  for (const store of STORES)
    for (const [args, message] of requests)
      expect(await refusal(t.mutation(store, { args }))).toMatchObject({
        message: expect.stringContaining(message),
      });
  expect(
    await t.run((ctx) => ctx.db.query("authRateLimits").collect()),
  ).toEqual([]);
});

it("still lets a system administrator reset another administrator's password in Administration", async () => {
  const t = convexTest(schema, modules);
  const first = await createAdministrator(t, "first@example.test");
  const second = await createAdministrator(t, "second@example.test");
  const caller = t.withIdentity(await sessionOf(t, first));
  await caller.action(api.admin.resetPassword, {
    id: second,
    password: `${PASSWORD}-new`,
  });
  expect(
    (await passwordSignIn(t, "second@example.test", `${PASSWORD}-new`)).tokens,
  ).not.toBeNull();
  const resets = await t.run((ctx) => ctx.db.query("audit").collect());
  expect(resets.map((row) => row.action)).toContain("user.password_reset");
});

// An administrator as an install set up before the setup code has one; only
// tests may write the flag straight into the table.
async function createAdministrator(
  t: ReturnType<typeof convexTest>,
  email: string,
) {
  const id = await createPilot(t, email, true);
  await t.run((ctx) => ctx.db.patch(id, { isAdmin: true }));
  return id;
}

// A live session for the account, as the app's requests carry it.
async function sessionOf(t: ReturnType<typeof convexTest>, id: Id<"users">) {
  const session = await t.run((ctx) =>
    ctx.db.insert("authSessions", {
      userId: id,
      expirationTime: Date.now() + 86_400_000,
    }),
  );
  return { subject: `${id}|${session}` };
}

async function createPilot(
  t: ReturnType<typeof convexTest>,
  email: string,
  active: boolean,
) {
  return t.action(
    async (ctx) =>
      (
        await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret: PASSWORD },
          profile: { email, active, isAdmin: false, groupIds: [] },
        })
      ).user._id,
  );
}

function passwordSignIn(
  t: ReturnType<typeof convexTest>,
  email: string,
  password: string,
) {
  return t.action(api.auth.signIn, {
    provider: "password",
    params: { flow: "signIn", email, password },
  });
}

async function refreshTokenOf(t: ReturnType<typeof convexTest>, email: string) {
  const { tokens } = await passwordSignIn(t, email, PASSWORD);
  return tokens!.refreshToken;
}
