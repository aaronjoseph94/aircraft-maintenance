/**
 * Responsibility: Pins the first administrator's setup code on the server:
 *   status, the one claim that creates the administrator, the attempt limit,
 *   expiry, opening setup again, the change log, and that no function takes
 *   hashes, against the attacks the setup-code ADR lists.
 * Layer: Test. convex-test suite through the real sign-in library; never
 *   shipped in the build.
 * Dependencies: convex-test, jose, @convex-dev/auth, convex (setupCode,
 *   schema, rateLimits, _generated), src/domain (setupCode, passwordRules,
 *   accountRules).
 */
import { convexTest, type TestConvex } from "convex-test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { exportPKCS8, generateKeyPair } from "jose";
import { createAccount } from "@convex-dev/auth/server";
import schema from "./schema";
import * as setupCodeModule from "./setupCode";
import { api, internal } from "./_generated/api";
import type { TableNames } from "./_generated/dataModel";
import { HOUR } from "./rateLimits";
import {
  FINGERPRINT_INVALID,
  fingerprintOf,
  formatSetupCode,
  SETUP_ATTEMPTS_PER_HOUR,
  SETUP_CODE_INPUT_MAX,
  SETUP_HAS_ACCOUNTS,
  SETUP_TOO_MANY_ATTEMPTS,
  SETUP_WINDOW_MS,
  setupCodeHashes,
} from "../src/domain/setupCode";
import {
  PASSWORD_COMMON_MESSAGE,
  PASSWORD_LENGTH_MESSAGE,
} from "../src/domain/passwordRules";
import {
  EMAIL_MAX_LENGTH,
  EMAIL_UNAVAILABLE,
  PASSWORD_MAX_LENGTH,
} from "../src/domain/accountRules";

vi.setConfig({ testTimeout: 30_000 });
const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);

type Convex = TestConvex<typeof schema>;
type Account = Partial<typeof FIRST_ADMIN>;
interface ExportedArgs {
  type: string;
  value: Record<string, { fieldType: { type: string }; optional: boolean }>;
}

const TABLES = Object.keys(schema.tables) as TableNames[];
const CODE = "0123456789ABCDEFGHJKMNPQR";
const OTHER_CODE = "ZYXWVTSRQPNMKJHGFEDCBA987";
// On the hour, so the attempt limit's clock-hour window starts here.
const OPENED_AT = Date.parse("2026-12-02T10:00:00Z");
const FIRST_ADMIN = {
  name: "First Administrator",
  email: "first@example.test",
  password: "Tarmac-sunrise gauge 4417",
};
const CLOSED = { ok: false, reason: "closed" };
const WAITING = { ok: false, reason: "waiting" };
const INVALID = { ok: false, reason: "invalid" };
const ACCOUNT_INVALID = "A valid email and name are required.";

beforeAll(async () => {
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  vi.stubEnv("JWT_PRIVATE_KEY", await exportPKCS8(privateKey));
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
  vi.stubEnv("SITE_URL", "https://app.example.test");
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(OPENED_AT);
});
afterEach(() => vi.useRealTimers());

it("says waiting, open or ready from the users and the pending code", async () => {
  const t = convexTest(schema, modules);
  const status = (install: Convex) => install.query(api.setupCode.status, {});
  expect(await status(t)).toBe("waiting");
  const { expiresAt } = await openSetup(t, CODE);
  expect(expiresAt).toBe(OPENED_AT + SETUP_WINDOW_MS);
  expect(await status(t)).toBe("open");
  vi.setSystemTime(expiresAt - 1);
  expect(await status(t)).toBe("open");
  vi.setSystemTime(expiresAt);
  expect(await status(t)).toBe("waiting");

  const withAccount = await opened();
  await addAccount(withAccount);
  expect(await status(withAccount)).toBe("ready");
  const claimedEarlier = convexTest(schema, modules);
  await claimedEarlier.run((ctx) =>
    ctx.db.insert("setupCode", {
      openedAt: OPENED_AT,
      expiresAt,
      failedAttempts: 0,
      claimedAt: OPENED_AT,
    }),
  );
  expect(await status(claimedEarlier)).toBe("ready");
});

it("creates one active system administrator in no group, who can sign in, and closes setup", async () => {
  const t = await opened();
  const typed = {
    name: ` ${FIRST_ADMIN.name} `,
    email: " First@Example.test ",
  };
  expect(await claim(t, CODE, typed)).toEqual({ ok: true });
  const created = await users(t);
  expect(created).toEqual([
    {
      _id: expect.any(String),
      _creationTime: expect.any(Number),
      name: FIRST_ADMIN.name,
      email: FIRST_ADMIN.email,
      active: true,
      isAdmin: true,
      groupIds: [],
    },
  ]);
  const row = await setupRow(t);
  expect(row).toMatchObject({
    claimedAt: OPENED_AT,
    claimedBy: created[0]._id,
  });
  expect(row).not.toHaveProperty("selectorHash");
  expect(row).not.toHaveProperty("codeHash");
  expect((await passwordSignIn(t, FIRST_ADMIN.email)).tokens).not.toBeNull();
  expect(await t.query(api.setupCode.status, {})).toBe("ready");
  expect(await claim(t, CODE)).toEqual(CLOSED);
});

it("counts a wrong verifier and refuses the sixth attempt within the hour", async () => {
  const t = await opened();
  for (let i = 0; i < SETUP_ATTEMPTS_PER_HOUR; i++)
    expect(await claim(t, wrongVerifier(CODE))).toEqual(INVALID);
  const failedAttempts = SETUP_ATTEMPTS_PER_HOUR;
  expect(await setupRow(t)).toMatchObject({ failedAttempts });
  for (const code of [CODE, wrongVerifier(CODE)])
    await expect(claim(t, code)).rejects.toMatchObject({
      name: "ConvexError",
      data: SETUP_TOO_MANY_ATTEMPTS,
    });
  expect(await users(t)).toEqual([]);
  expect(await setupRow(t)).toMatchObject({
    failedAttempts,
    codeHash: expect.any(String),
  });
  vi.setSystemTime(OPENED_AT + HOUR);
  expect(await claim(t, CODE)).toEqual({ ok: true });
});

it("spends nothing and writes nothing for a wrong selector", async () => {
  const t = await opened();
  const before = await dump(t);
  for (let i = 0; i <= SETUP_ATTEMPTS_PER_HOUR * 2; i++)
    expect(await claim(t, wrongSelector(CODE))).toEqual(INVALID);
  expect(await dump(t)).toEqual(before);
  expect(await claim(t, CODE)).toEqual({ ok: true });
});

it("refuses to open with accounts or after a claim, and a new fingerprint retires the old code", async () => {
  const t = await opened();
  for (let i = 0; i < SETUP_ATTEMPTS_PER_HOUR; i++)
    expect(await claim(t, wrongVerifier(CODE))).toEqual(INVALID);
  const { expiresAt } = await openSetup(t, OTHER_CODE);
  expect(await setupRow(t)).toMatchObject({ failedAttempts: 0, expiresAt });
  expect(await claim(t, CODE)).toEqual(INVALID);
  expect(await claim(t, OTHER_CODE)).toEqual({ ok: true });
  const [admin] = await users(t);
  await t.run((ctx) => ctx.db.delete(admin._id));
  const claimed = await setupRow(t);
  await expect(openSetup(t, CODE)).rejects.toMatchObject({
    name: "ConvexError",
    data: SETUP_HAS_ACCOUNTS,
  });
  expect(await setupRow(t)).toEqual(claimed);

  const withAccount = convexTest(schema, modules);
  await addAccount(withAccount);
  await expect(openSetup(withAccount, CODE)).rejects.toMatchObject({
    name: "ConvexError",
    data: SETUP_HAS_ACCOUNTS,
  });
  expect(await setupRow(withAccount)).toBeNull();
});

it("refuses a malformed fingerprint before writing anything", async () => {
  const t = await opened();
  const before = await dump(t);
  const valid = fingerprintOf(await setupCodeHashes(OTHER_CODE));
  const malformed = [
    "",
    valid.replace("sc1.", "sc2."),
    valid.slice(0, -1),
    `${valid}.extra`,
  ];
  for (const fingerprint of malformed)
    await expect(
      t.mutation(internal.setupCode.open, { fingerprint }),
    ).rejects.toMatchObject({ name: "ConvexError", data: FINGERPRINT_INVALID });
  expect(await dump(t)).toEqual(before);
});

it("refuses a weak password before writing anything", async () => {
  const t = await opened();
  const before = await dump(t);
  const weak = [
    [PASSWORD_LENGTH_MESSAGE, "fourteen-chars"],
    [PASSWORD_COMMON_MESSAGE, "123456789012345"],
    [PASSWORD_COMMON_MESSAGE, `xx-${FIRST_ADMIN.email}-xx`],
    [PASSWORD_LENGTH_MESSAGE, "x".repeat(PASSWORD_MAX_LENGTH + 1)],
    [PASSWORD_LENGTH_MESSAGE, "Tarmac sunrise ".repeat(10_000)],
  ];
  for (const [message, password] of weak)
    await expect(claim(t, CODE, { password })).rejects.toMatchObject({
      name: "ConvexError",
      data: message,
    });
  expect(await dump(t)).toEqual(before);
});

it("checks the account before anything else, so a refused account counts no attempt", async () => {
  const t = await opened();
  const before = await dump(t);
  const refused: [Account, string][] = [
    [{ password: "fourteen-chars" }, PASSWORD_LENGTH_MESSAGE],
    [{ email: "not-an-email" }, ACCOUNT_INVALID],
  ];
  for (const [account, message] of refused)
    await expect(claim(t, wrongVerifier(CODE), account)).rejects.toMatchObject({
      name: "ConvexError",
      data: message,
    });
  expect(await dump(t)).toEqual(before);
  const neverOpened = convexTest(schema, modules);
  await expect(
    claim(neverOpened, CODE, { password: "fourteen-chars" }),
  ).rejects.toMatchObject({ data: PASSWORD_LENGTH_MESSAGE });
  await addAccount(t);
  await expect(
    claim(t, CODE, { password: "fourteen-chars" }),
  ).rejects.toMatchObject({ data: PASSWORD_LENGTH_MESSAGE });
});

it("keeps a reopened code's hourly allowance, as the allowance belongs to the code", async () => {
  const t = await opened();
  for (let i = 0; i < SETUP_ATTEMPTS_PER_HOUR; i++)
    expect(await claim(t, wrongVerifier(CODE))).toEqual(INVALID);
  await openSetup(t, CODE);
  expect(await setupRow(t)).toMatchObject({ failedAttempts: 0 });
  await expect(claim(t, CODE)).rejects.toMatchObject({
    data: SETUP_TOO_MANY_ATTEMPTS,
  });
  vi.setSystemTime(OPENED_AT + HOUR);
  expect(await claim(t, CODE)).toEqual({ ok: true });
});

it("audits the opening as deploy and the claim with the account's creation", async () => {
  const t = convexTest(schema, modules);
  const first = await openSetup(t, OTHER_CODE);
  for (const code of [wrongVerifier(OTHER_CODE), wrongVerifier(OTHER_CODE)])
    expect(await claim(t, code)).toEqual(INVALID);
  const replacing = await openSetup(t, CODE);
  vi.setSystemTime(replacing.expiresAt);
  const afterExpiry = await openSetup(t, CODE);
  expect(await claim(t, wrongVerifier(CODE))).toEqual(INVALID);
  expect(await claim(t, CODE)).toEqual({ ok: true });
  const [admin] = await users(t);
  const opening = (
    expiresAt: number,
    replacedPending: boolean,
    replaced?: { failedAttempts: number; expiresAt: number },
  ) => ({
    actorId: "deploy",
    action: "setupCode.opened",
    entityUuid: "setup-code",
    ...(replaced === undefined ? {} : { before: replaced }),
    after: { expiresAt, replacedPending },
  });
  expect(await changeLog(t)).toEqual([
    opening(first.expiresAt, false),
    opening(replacing.expiresAt, true, {
      failedAttempts: 2,
      expiresAt: first.expiresAt,
    }),
    opening(afterExpiry.expiresAt, false, {
      failedAttempts: 0,
      expiresAt: replacing.expiresAt,
    }),
    {
      actorId: admin._id,
      action: "user.created",
      entityUuid: admin._id,
      after: { isAdmin: true, groupIds: [] },
    },
    {
      actorId: admin._id,
      action: "setupCode.claimed",
      entityUuid: "setup-code",
      after: { failedAttempts: 1, openedAt: replacing.expiresAt },
    },
  ]);
});

it("accepts hashes from no function", async () => {
  const { claim: claimFn, open, status } = setupCodeModule;
  expect(Object.keys(setupCodeModule).sort()).toEqual([
    "claim",
    "open",
    "status",
  ]);
  expect([claimFn.isPublic, status.isPublic, open.isInternal]).toEqual([
    true,
    true,
    true,
  ]);
  expect(argumentsOf(status)).toEqual({});
  expect(argumentsOf(claimFn)).toEqual({
    code: "string",
    name: "string",
    email: "string",
    password: "string",
  });
  expect(argumentsOf(open)).toEqual({ fingerprint: "string" });

  const t = await opened();
  const before = await dump(t);
  const hashes = await setupCodeHashes(CODE);
  const withHashes = { ...claimArgs(wrongVerifier(CODE)), ...hashes };
  await expect(t.mutation(api.setupCode.claim, withHashes)).rejects.toThrow(
    "Unexpected field `selectorHash`",
  );
  expect(await dump(t)).toEqual(before);
});

it("makes one administrator of two claims sent together; the other answers closed", async () => {
  const t = await opened();
  const answers = await Promise.all([
    claim(t, CODE, { email: "a@example.test" }),
    claim(t, CODE, { email: "b@example.test" }),
  ]);
  expect(answers).toEqual(expect.arrayContaining([{ ok: true }, CLOSED]));
  expect(await users(t)).toHaveLength(1);
  const claims = (await changeLog(t)).filter(
    (row) => row.action === "setupCode.claimed",
  );
  expect(claims).toHaveLength(1);
});

it("answers waiting for a code never opened or expired, counting nothing", async () => {
  expect(await claim(convexTest(schema, modules), CODE)).toEqual(WAITING);
  const expired = await opened();
  const lastMoment = await opened();
  vi.setSystemTime(OPENED_AT + SETUP_WINDOW_MS);
  const before = await dump(expired);
  expect(await claim(expired, CODE)).toEqual(WAITING);
  expect(await claim(expired, wrongVerifier(CODE))).toEqual(WAITING);
  expect(await dump(expired)).toEqual(before);
  vi.setSystemTime(OPENED_AT + SETUP_WINDOW_MS - 1);
  expect(await claim(lastMoment, CODE)).toEqual({ ok: true });
});

it("answers closed on an install that already has an account, writing nothing", async () => {
  const neverOpened = convexTest(schema, modules);
  await addAccount(neverOpened);
  expect(await claim(neverOpened, CODE)).toEqual(CLOSED);
  const t = await opened();
  await addAccount(t);
  const before = await dump(t);
  expect(await claim(t, CODE)).toEqual(CLOSED);
  expect(await claim(t, wrongVerifier(CODE))).toEqual(CLOSED);
  expect(await dump(t)).toEqual(before);
});

it("answers closed to a replayed code, even once its account is gone", async () => {
  const t = await opened();
  expect(await claim(t, CODE)).toEqual({ ok: true });
  const claimed = await dump(t);
  expect(await claim(t, CODE)).toEqual(CLOSED);
  expect(await claim(t, CODE, { email: "second@example.test" })).toEqual(
    CLOSED,
  );
  expect(await dump(t)).toEqual(claimed);
  const [admin] = await users(t);
  await t.run((ctx) => ctx.db.delete(admin._id));
  expect(await claim(t, CODE, { email: "second@example.test" })).toEqual(
    CLOSED,
  );
  expect(await users(t)).toEqual([]);
});

it("reads a malformed code as invalid without writing, and a code as people type it", async () => {
  const t = await opened();
  const before = await dump(t);
  const malformed = [
    "",
    CODE.slice(1),
    `${CODE}0`,
    `U${CODE.slice(1)}`,
    formatSetupCode(CODE).padEnd(SETUP_CODE_INPUT_MAX + 1, " "),
    "0".repeat(100_000),
  ];
  for (const code of malformed)
    expect(await claim(t, code), code.slice(0, 40)).toEqual(INVALID);
  expect(await dump(t)).toEqual(before);
  const typed = ` ${formatSetupCode(CODE).toLowerCase().replace("0", "o")} `;
  expect(await claim(t, typed)).toEqual({ ok: true });
});

it("refuses a malformed account before writing anything", async () => {
  const t = await opened();
  const before = await dump(t);
  const accounts = [
    { email: "not-an-email" },
    { email: `${"a".repeat(EMAIL_MAX_LENGTH)}@example.test` },
    // Backtracks quadratically in a name@domain.tld pattern without a bound.
    { email: `a@${".".repeat(100_000)}@` },
    { name: "   " },
    { name: "x".repeat(151) },
  ];
  for (const account of accounts)
    await expect(claim(t, CODE, account)).rejects.toMatchObject({
      name: "ConvexError",
      data: ACCOUNT_INVALID,
    });
  expect(await dump(t)).toEqual(before);
});

it("refuses an email an orphaned login holds, whatever its password, without touching it", async () => {
  const t = await opened();
  const { user } = await t.action((ctx) =>
    createAccount(ctx, {
      provider: "password",
      account: { id: FIRST_ADMIN.email, secret: FIRST_ADMIN.password },
      profile: { email: FIRST_ADMIN.email, name: "Gone", active: true },
    }),
  );
  await t.run((ctx) => ctx.db.delete(user._id));
  const before = await dump(t);
  for (const password of [FIRST_ADMIN.password, "Another long phrase 9921"])
    await expect(claim(t, CODE, { password })).rejects.toMatchObject({
      name: "ConvexError",
      data: EMAIL_UNAVAILABLE,
    });
  expect(await dump(t)).toEqual(before);
});

async function opened(): Promise<Convex> {
  const t = convexTest(schema, modules);
  await openSetup(t, CODE);
  return t;
}

// As the deploy step does, from the customer's fingerprint.
async function openSetup(t: Convex, code: string) {
  const fingerprint = fingerprintOf(await setupCodeHashes(code));
  return t.mutation(internal.setupCode.open, { fingerprint });
}

function claimArgs(code: string, account: Account = {}) {
  return { code, ...FIRST_ADMIN, ...account };
}

function claim(t: Convex, code: string, account?: Account) {
  return t.mutation(api.setupCode.claim, claimArgs(code, account));
}

// The last character is the verifier's alone; the first, the selector's.
function wrongVerifier(code: string): string {
  return code.slice(0, -1) + (code.endsWith("0") ? "1" : "0");
}

function wrongSelector(code: string): string {
  return (code.startsWith("0") ? "1" : "0") + code.slice(1);
}

function addAccount(t: Convex) {
  return t.run((ctx) =>
    ctx.db.insert("users", {
      name: "Existing",
      email: "existing@example.test",
      active: true,
      isAdmin: false,
      groupIds: [],
    }),
  );
}

function passwordSignIn(t: Convex, email: string) {
  return t.action(api.auth.signIn, {
    provider: "password",
    params: { flow: "signIn", email, password: FIRST_ADMIN.password },
  }) as Promise<{ tokens: { token: string } | null }>;
}

function setupRow(t: Convex) {
  return t.run((ctx) => ctx.db.query("setupCode").first());
}

function users(t: Convex) {
  return t.run((ctx) => ctx.db.query("users").collect());
}

async function changeLog(t: Convex) {
  const rows = await t.run((ctx) => ctx.db.query("audit").collect());
  return rows.map((row) => {
    const { actorId, action, entityUuid, programUuid, before, after } = row;
    return {
      actorId,
      action,
      entityUuid,
      ...(programUuid === undefined ? {} : { programUuid }),
      ...(before === undefined
        ? {}
        : { before: JSON.parse(before) as unknown }),
      ...(after === undefined ? {} : { after: JSON.parse(after) as unknown }),
    };
  });
}

// Every row of every table, to show that a call wrote nothing.
function dump(t: Convex) {
  return t.run(async (ctx) => {
    const rows = await Promise.all(
      TABLES.map(async (table) => [table, await ctx.db.query(table).collect()]),
    );
    return Object.fromEntries(rows);
  });
}

// The argument validator Convex deploys with a function, as each field's
// type; a function declared without one would take any arguments.
function argumentsOf(fn: object): Record<string, string> {
  if (!("exportArgs" in fn) || typeof fn.exportArgs !== "function")
    throw new Error("Not a Convex function.");
  const exported: ExportedArgs = JSON.parse(fn.exportArgs());
  expect(exported.type).toBe("object");
  return Object.fromEntries(
    Object.entries(exported.value).map(([field, { fieldType, optional }]) => [
      field,
      optional ? `${fieldType.type}?` : fieldType.type,
    ]),
  );
}
