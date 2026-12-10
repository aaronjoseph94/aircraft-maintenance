/**
 * Responsibility: Pins the install's email settings: who may save, test and
 *   remove the key, the test email before every save, the sealed row, the
 *   audit that never holds the key, the test allowances, where email comes
 *   from, the mailer the senders get, and that no other server module reads
 *   the deployment's Resend variables.
 * Layer: Test. convex-test suite with a stubbed fetch; never shipped.
 * Dependencies: esbuild (transform only), convex/emailSettings.ts,
 *   convex/secrets.ts, convex/schema, convex/*.ts (as raw text), src/domain
 *   (emailSettings, rejection),
 *   tests/fixtures (sampleRoles, pinnedClock).
 */
import { transformSync } from "esbuild";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
  EMAIL_SECRET,
  emailConfigured,
  loadMailerSettings,
} from "./emailSettings";
import { openSecret, sealSecret } from "./secrets";
import {
  describeEmailRefusal,
  EMAIL_KEY_UNREADABLE,
  EMAIL_REFUSALS,
  SAVE_REFUSAL_SUFFIX,
} from "../src/domain/emailSettings";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { pinClock } from "../tests/fixtures/pinnedClock";
import {
  addMember,
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ENCRYPTION_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
// Built at run time so no literal looks like a credential to a secret
// scanner; "sentinel" marks it wherever it might leak.
const KEY = "re_test_fake_sentinel_" + "0".repeat(12);
// The bytes 0x20 to 0x3f: a second test encryption key, built so no literal
// looks like a key to a secret scanner.
const OTHER_ENCRYPTION_KEY = btoa(
  String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 32)),
);
const ENV_KEY = "re_test_fake_env_" + "0".repeat(12);
const FROM = "alerts@example.com";
const ORG_NAME = "Skyline Flight Training";
const SENDER = `"${ORG_NAME}" <${FROM}>`;
const ROOT_EMAIL = "root@example.test";
const ADMIN_ONLY = "Administrator permission required.";
const NO_SESSION = "An active account and session are required.";
const NO_KEY = "Enter a key under Email sending first.";
const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;

type Caller = SampleRoles["root"];

// Every server module, in any folder, read as raw text.
const SERVER_SOURCES = import.meta.glob<string>(
  [
    "./**/*.{ts,tsx,js,mjs,cjs}",
    "!./**/*.test.ts",
    "!./**/*.d.ts",
    "!./_generated/**",
  ],
  { query: "?raw", import: "default", eager: true },
);

pinClock("2026-12-03T00:30:00Z");

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", ENCRYPTION_KEY);
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("RESEND_FROM", "");
  fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => accepted());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("refuses everyone but a system administrator, before Resend is called", async () => {
  const roles = await world();
  for (const role of NOT_ADMINS) {
    const caller = roles[role];
    await expect(save(caller)).rejects.toThrow(ADMIN_ONLY);
    await expect(caller.action(api.emailSettings.sendTest, {})).rejects.toThrow(
      ADMIN_ONLY,
    );
    await expect(
      caller.mutation(api.emailSettings.remove, { version: 0 }),
    ).rejects.toThrow(ADMIN_ONLY);
    await expect(caller.query(api.emailSettings.status, {})).rejects.toThrow(
      ADMIN_ONLY,
    );
  }
  await expect(save(roles.t)).rejects.toThrow(NO_SESSION);
  await expect(roles.t.query(api.emailSettings.status, {})).rejects.toThrow(
    NO_SESSION,
  );
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await rows(roles)).toEqual([]);
  expect(await auditFor(roles)).toEqual([]);
  expect(await testAllowances(roles)).toEqual([]);
});

it("sends the test only to the saving administrator, with the new key, from the organization's sender", async () => {
  const roles = await world();
  await save(roles.root);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://api.resend.com/emails");
  const body = JSON.parse(String(init?.body));
  expect(body.to).toEqual([ROOT_EMAIL]);
  expect(body.from).toBe(SENDER);
  expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${KEY}`);
});

it("sends from the bare address before the organization has a name", async () => {
  const roles = await seedSampleRoles();
  await save(roles.root);
  const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  expect(body.from).toBe(FROM);
});

it("refuses an administrator without an email address before Resend is called", async () => {
  const roles = await world();
  const subject = await roles.t.run(async (ctx) => {
    const id = await ctx.db.insert("users", { active: true, isAdmin: true });
    const session = await ctx.db.insert("authSessions", {
      userId: id,
      expirationTime: Date.now() + 86_400_000,
    });
    return `${id}|${session}`;
  });
  await expect(save(roles.t.withIdentity({ subject }))).rejects.toThrow(
    "Add an email address to your account first; the test email goes to you.",
  );
  expect(fetchMock).not.toHaveBeenCalled();
});

it("refuses a key or address the rules refuse, or a key it cannot seal, before Resend is called and without spending a test", async () => {
  const roles = await world();
  await expect(save(roles.root, { apiKey: "sk_x" })).rejects.toThrow(
    "Enter a Resend API key. It starts with re_.",
  );
  await expect(
    save(roles.root, { fromAddress: "alerts@resend.dev" }),
  ).rejects.toThrow("Use an address at your own verified domain.");
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", "");
  await expect(save(roles.root)).rejects.toThrow(/CREDENTIALS_ENCRYPTION_KEY/);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await testAllowances(roles)).toEqual([]);
});

it("saves nothing and audits nothing when Resend refuses the key or the domain, or cannot be reached", async () => {
  const roles = await world();
  for (const [status, errorName] of [
    [401, "validation_error"],
    [403, "validation_error"],
  ] as const) {
    fetchMock.mockResolvedValueOnce(refused(status, errorName));
    await expect(save(roles.root)).rejects.toMatchObject({
      data:
        describeEmailRefusal({ kind: "http", status, errorName }) +
        SAVE_REFUSAL_SUFFIX,
    });
  }
  fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
  await expect(save(roles.root)).rejects.toMatchObject({
    data: EMAIL_REFUSALS.unreachable + SAVE_REFUSAL_SUFFIX,
  });
  fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 502 }));
  await expect(save(roles.root)).rejects.toMatchObject({
    data: EMAIL_REFUSALS.unreachable + SAVE_REFUSAL_SUFFIX,
  });
  expect(await rows(roles)).toEqual([]);
  expect(await auditFor(roles)).toEqual([]);
});

it("saves a sealed key once Resend accepts, bumps the version and audits the address only", async () => {
  const roles = await world();
  await save(roles.root);
  const [row] = await rows(roles);
  expect(row.key).toMatch(/^enc:v2:k1:/);
  expect(await openSecret(row.key!, EMAIL_SECRET)).toBe(KEY);
  expect(row).toMatchObject({
    fromAddress: FROM,
    version: 1,
    lastTest: { at: Date.now(), accepted: true },
  });
  await save(roles.root, { fromAddress: "ops@example.com", version: 1 });
  const audits = await auditFor(roles);
  expect(audits.map((a) => a.action)).toEqual([
    "emailSettings.updated",
    "emailSettings.updated",
  ]);
  expect(audits[0].before).toBeUndefined();
  expect(JSON.parse(audits[0].after!)).toEqual({
    fromAddress: FROM,
    version: 1,
  });
  expect(JSON.parse(audits[1].before!)).toEqual({
    fromAddress: FROM,
    version: 1,
  });
  expect(JSON.parse(audits[1].after!)).toEqual({
    fromAddress: "ops@example.com",
    version: 2,
  });
  expect(audits[0].programUuid).toBeUndefined();
});

it("never echoes the key: not in the stored row, the status, any audit row, a refusal, the last test or a log line", async () => {
  const roles = await world();
  const logged = [
    vi.spyOn(console, "error"),
    vi.spyOn(console, "warn"),
    vi.spyOn(console, "log"),
    vi.spyOn(console, "info"),
  ];
  await save(roles.root);
  fetchMock.mockResolvedValueOnce(refused(401, "validation_error"));
  const test = await roles.root.action(api.emailSettings.sendTest, {});
  fetchMock.mockResolvedValueOnce(refused(403, "validation_error"));
  const refusals = [
    await save(roles.root, { version: 1 }).catch((e: unknown) => e),
    await save(roles.root, { version: 0 }).catch((e: unknown) => e),
  ];
  const seen = JSON.stringify([
    await rows(roles),
    await roles.root.query(api.emailSettings.status, {}),
    await roles.t.run((ctx) => ctx.db.query("audit").collect()),
    refusals.map((e) => [String(e), (e as { data?: unknown }).data]),
    test,
    logged.map((spy) => spy.mock.calls),
  ]);
  expect(seen).toContain(EMAIL_REFUSALS.invalidKey);
  expect(seen).not.toContain("sentinel");
});

it("refuses a stale version before any test is sent", async () => {
  const roles = await world();
  await save(roles.root);
  await expect(save(roles.root, { version: 0 })).rejects.toThrow(
    STALE_RECORD_MESSAGE,
  );
  await expect(
    roles.root.mutation(api.emailSettings.remove, { version: 0 }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect((await rows(roles))[0].version).toBe(1);
});

it("allows each administrator 5 tests an hour and the install 20 a day", async () => {
  const roles = await world();
  const hourly =
    "You have sent 5 test emails this hour. Try again within the hour.";
  await save(roles.root);
  for (let i = 0; i < 4; i++) await sendTest(roles.root);
  await expect(sendTest(roles.root)).rejects.toThrow(hourly);
  const other = await secondAdmin(roles);
  for (let hour = 1; hour <= 3; hour++) {
    vi.setSystemTime(Date.parse("2026-12-03T00:30:00Z") + hour * 3_600_000);
    for (let i = 0; i < 5; i++) await sendTest(roles.root);
  }
  await expect(sendTest(other)).rejects.toThrow(
    "Today's test email allowance is used. Try again tomorrow.",
  );
  expect(fetchMock).toHaveBeenCalledTimes(20);
  vi.setSystemTime(Date.parse("2026-12-04T00:30:00Z"));
  await sendTest(other);
});

it("reports where email comes from: app, environment or none", async () => {
  const roles = await world();
  const status = () => roles.root.query(api.emailSettings.status, {});
  const configured = () => roles.t.run(emailConfigured);
  expect(await status()).toEqual({
    source: "none",
    fromAddress: null,
    sender: null,
    version: 0,
    lastTest: null,
  });
  vi.stubEnv("RESEND_API_KEY", ENV_KEY);
  expect((await status()).source).toBe("none");
  expect(await configured()).toBe(false);
  vi.stubEnv("RESEND_FROM", "Ops <ops@example.test>");
  expect(await status()).toMatchObject({
    source: "environment",
    fromAddress: "ops@example.test",
    sender: `"${ORG_NAME}" <ops@example.test>`,
  });
  expect(await configured()).toBe(true);
  await save(roles.root);
  expect(await status()).toEqual({
    source: "app",
    fromAddress: FROM,
    sender: SENDER,
    version: 1,
    lastTest: { at: Date.now(), accepted: true },
  });
  await roles.root.mutation(api.emailSettings.remove, { version: 1 });
  expect(await status()).toMatchObject({ source: "none", sender: null });
  expect(await configured()).toBe(false);
});

it("remove clears the key, keeps the row and ends the environment fallback", async () => {
  const roles = await world();
  vi.stubEnv("RESEND_API_KEY", ENV_KEY);
  vi.stubEnv("RESEND_FROM", "a@example.test");
  await roles.root.mutation(api.emailSettings.remove, { version: 0 });
  expect((await roles.root.query(api.emailSettings.status, {})).source).toBe(
    "none",
  );
  await save(roles.root, { version: 1 });
  await roles.root.mutation(api.emailSettings.remove, { version: 2 });
  const [row] = await rows(roles);
  expect(row.key).toBeUndefined();
  expect(row.lastTest).toBeUndefined();
  expect(row).toMatchObject({ fromAddress: FROM, version: 3 });
  const audits = await auditFor(roles);
  expect(audits.map((a) => a.action)).toEqual([
    "emailSettings.removed",
    "emailSettings.updated",
    "emailSettings.removed",
  ]);
  expect(JSON.parse(audits[2].after!)).toEqual({ version: 3 });
  expect(await loadMailerSettings(actionContext(roles))).toBeUndefined();
});

it("sendTest records the outcome on the row and in the audit and returns it, also when Resend refuses", async () => {
  const roles = await world();
  await expect(sendTest(roles.root)).rejects.toThrow(NO_KEY);
  expect(await testAllowances(roles)).toEqual([]);
  await save(roles.root);
  vi.setSystemTime(Date.parse("2026-12-03T00:40:00Z"));
  fetchMock.mockResolvedValueOnce(refused(403, "validation_error"));
  const failed = await sendTest(roles.root);
  expect(failed).toEqual({
    at: Date.now(),
    accepted: false,
    problem: EMAIL_REFUSALS.unverifiedDomain,
  });
  expect((await rows(roles))[0].lastTest).toEqual(failed);
  expect(await sendTest(roles.root)).toEqual({
    at: Date.now(),
    accepted: true,
  });
  const body = JSON.parse(String(fetchMock.mock.calls[2][1]?.body));
  expect(body).toMatchObject({ to: [ROOT_EMAIL], from: SENDER });
  const tests = (await auditFor(roles)).filter(
    (a) => a.action === "emailSettings.test_sent",
  );
  expect(tests.map((a) => JSON.parse(a.after!))).toEqual([
    { accepted: false, problem: EMAIL_REFUSALS.unverifiedDomain },
    { accepted: true },
  ]);
});

it("keeps an old key's test result off settings saved meanwhile, and still audits it", async () => {
  const roles = await world();
  await save(roles.root);
  await save(roles.root, { version: 1 });
  await roles.root.mutation(internal.emailSettings.recordTest, {
    version: 1,
    test: { at: 1, accepted: false, problem: EMAIL_REFUSALS.invalidKey },
  });
  expect((await rows(roles))[0].lastTest).toMatchObject({ accepted: true });
  expect((await auditFor(roles)).map((a) => a.action)).toContain(
    "emailSettings.test_sent",
  );
});

it("gives the senders the saved key, else the variables only without a row", async () => {
  const roles = await world();
  vi.stubEnv("SITE_URL", "https://records.example.test");
  const load = () => loadMailerSettings(actionContext(roles));
  expect(await load()).toBeUndefined();
  vi.stubEnv("RESEND_API_KEY", ENV_KEY);
  vi.stubEnv("RESEND_FROM", "a@example.test");
  expect(await load()).toEqual({
    apiKey: ENV_KEY,
    from: `"${ORG_NAME}" <a@example.test>`,
    siteUrl: "https://records.example.test",
  });
  await save(roles.root);
  expect(await load()).toEqual({
    apiKey: KEY,
    from: SENDER,
    siteUrl: "https://records.example.test",
  });
});

it("refuses a commit on a stale version, and a key that is not sealed", async () => {
  const roles = await world();
  await save(roles.root);
  const commit = (key: string, version: number) =>
    roles.root.mutation(internal.emailSettings.commit, {
      key,
      fromAddress: FROM,
      version,
      testedAt: Date.now(),
    });
  const sealed = await sealSecret(KEY, EMAIL_SECRET);
  await expect(commit(sealed, 0)).rejects.toThrow(STALE_RECORD_MESSAGE);
  await expect(commit(KEY, 1)).rejects.toThrow();
  const [row] = await rows(roles);
  expect(row.version).toBe(1);
  expect(row.key).toMatch(/^enc:v2:k1:/);
  expect(await auditFor(roles)).toHaveLength(1);
});

it("reports a saved key it cannot open as unreadable, without the variables and without the key in the log", async () => {
  const roles = await world();
  await save(roles.root);
  useOnlyOtherEncryptionKey();
  vi.stubEnv("RESEND_API_KEY", ENV_KEY);
  vi.stubEnv("RESEND_FROM", "a@example.test");
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await loadMailerSettings(actionContext(roles))).toEqual({
    state: "unreadable",
  });
  expect(logged.mock.calls).toEqual([
    [
      "Saved setting cannot be opened.",
      { setting: "emailSettings", keyId: "k1" },
    ],
  ]);
  const [row] = await rows(roles);
  expect(JSON.stringify(logged.mock.calls)).not.toContain(row.key!.slice(10));
});

it("flags a saved key whose encryption key is not configured, and records a test that cannot open it, never holding the key", async () => {
  const roles = await world();
  await save(roles.root);
  const status = () => roles.root.query(api.emailSettings.status, {});
  expect(await status()).not.toHaveProperty("keyUnreadable");
  useOnlyOtherEncryptionKey();
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await status()).toMatchObject({ source: "app", keyUnreadable: true });
  const test = await sendTest(roles.root);
  expect(test).toEqual({
    at: Date.now(),
    accepted: false,
    problem: EMAIL_KEY_UNREADABLE,
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect((await status()).lastTest).toEqual(test);
  const audits = await auditFor(roles);
  expect(JSON.parse(audits.at(-1)!.after!)).toEqual({
    accepted: false,
    problem: EMAIL_KEY_UNREADABLE,
  });
  const seen = JSON.stringify([
    await status(),
    test,
    await roles.t.run((ctx) => ctx.db.query("audit").collect()),
    logged.mock.calls,
  ]);
  expect(seen).not.toContain("sentinel");
  expect(seen).not.toContain((await rows(roles))[0].key!.slice(10));
});

it("records a test that cannot open a key sealed with other material under the same key id, which status alone cannot see", async () => {
  const roles = await world();
  await save(roles.root);
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", OTHER_ENCRYPTION_KEY);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const status = () => roles.root.query(api.emailSettings.status, {});
  expect(await status()).not.toHaveProperty("keyUnreadable");
  expect(await sendTest(roles.root)).toMatchObject({
    accepted: false,
    problem: EMAIL_KEY_UNREADABLE,
  });
  expect((await status()).lastTest?.problem).toBe(EMAIL_KEY_UNREADABLE);
});

it("reads the deployment's Resend variables only inside the loader's module", () => {
  const where = (pattern: RegExp) =>
    Object.entries(SERVER_SOURCES)
      .filter(([, source]) => pattern.test(source))
      .map(([path]) => path)
      .sort();
  expect(SERVER_SOURCES).toHaveProperty("./alerts.ts");
  expect(SERVER_SOURCES).not.toHaveProperty("./_generated/api.js");
  // The variable names in any form: process.env.X, env["X"], destructuring,
  // a string built from "RESEND_", or a comment naming them.
  expect(where(/RESEND_/)).toEqual(["./emailSettings.ts"]);
  // The helper that reads them, under its own name or imported as another,
  // never exported from the loader's module.
  expect(where(/\bmailerSettings\b/)).toEqual(["./emailSettings.ts"]);
  expect(SERVER_SOURCES["./emailSettings.ts"]).not.toMatch(
    /export[^;(]*\bmailerSettings\b/,
  );
  // Nor returned or passed on by another function there: only the loader,
  // and the private status it builds (which holds no key), call it, and
  // only it reads the variables.
  const loaderModule = SERVER_SOURCES["./emailSettings.ts"];
  expect(declarationsMatching(loaderModule, /\bmailerSettings\b/)).toEqual([
    "loadMailerSettings",
    "mailerSettings",
    "statusFrom",
  ]);
  expect(declarationsMatching(loaderModule, /RESEND_/)).toEqual([
    "mailerSettings",
  ]);
  expect(SERVER_SOURCES["./emailSettings.ts"]).not.toMatch(
    /export[^;(]*\bstatusFrom\b/,
  );
  // Only the mailer talks to Resend; only the loader's module sends the one
  // test email; only the alert senders build a mailer.
  expect(where(/api\.resend\.com/i)).toEqual(["./mailer.ts"]);
  expect(where(/\bsendOne\b/)).toEqual(["./emailSettings.ts", "./mailer.ts"]);
  expect(where(/\bcreateMailer\b/)).toEqual([
    "./alerts.ts",
    "./mailer.ts",
    "./urgentAlerts.ts",
  ]);
  for (const sender of ["./alerts.ts", "./urgentAlerts.ts"])
    expect(SERVER_SOURCES[sender]).toMatch(/\bloadMailerSettings\(ctx\)/);
});

const DECLARED_NAME =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+(\w+)/;

// The names of a module's top-level declarations whose code matches a
// pattern, A to Z. esbuild reprints the module first, dropping comments and
// types and starting every top-level statement on a line of its own, so an
// indented or one-line declaration cannot hide inside its neighbour.
function declarationsMatching(source: string, pattern: RegExp): string[] {
  const { code } = transformSync(source, { loader: "ts", format: "esm" });
  return code
    .split(/^(?=\S)(?![}\])])/m)
    .filter((declaration) => pattern.test(declaration))
    .map(
      (declaration) =>
        DECLARED_NAME.exec(declaration)?.[1] ?? declaration.split("\n")[0],
    )
    .sort();
}

async function world(): Promise<SampleRoles> {
  const roles = await seedSampleRoles();
  await roles.root.mutation(api.organization.save, {
    organization: JSON.stringify({ name: ORG_NAME }),
    version: 0,
  });
  return roles;
}

function save(
  caller: Pick<Caller, "action">,
  change: Partial<{
    apiKey: string;
    fromAddress: string;
    version: number;
  }> = {},
) {
  return caller.action(api.emailSettings.save, {
    apiKey: KEY,
    fromAddress: FROM,
    version: 0,
    ...change,
  });
}

function sendTest(caller: Caller) {
  return caller.action(api.emailSettings.sendTest, {});
}

function accepted(): Response {
  return new Response(JSON.stringify({ id: "email-1" }));
}

function refused(status: number, name: string): Response {
  return new Response(
    // Echoes the key, as a careless gateway might, so the leak test covers
    // what Resend sends back.
    JSON.stringify({ statusCode: status, name, message: `Refused ${KEY}.` }),
    { status },
  );
}

function rows(roles: SampleRoles) {
  return roles.t.run((ctx) => ctx.db.query("emailSettings").collect());
}

function auditFor(roles: SampleRoles) {
  return roles.t.run((ctx) =>
    ctx.db
      .query("audit")
      .withIndex("entity", (q) => q.eq("entityUuid", "email-settings"))
      .collect(),
  );
}

async function testAllowances(roles: SampleRoles) {
  const all = await roles.t.run((ctx) => ctx.db.query("rateLimits").collect());
  return all.filter((row) => row.key.startsWith("email-test:"));
}

async function secondAdmin(roles: SampleRoles): Promise<Caller> {
  const { subject } = await roles.t.run(async (ctx) => {
    const member = await addMember(ctx, "second-admin", []);
    await ctx.db.patch(member.id, { isAdmin: true });
    return member;
  });
  return roles.t.withIdentity({ subject });
}

// A deployment restored without the key the saved key was sealed under: k1
// is gone and only k2 is configured.
function useOnlyOtherEncryptionKey() {
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", "");
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEYS", `k2=${OTHER_ENCRYPTION_KEY}`);
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_ID", "k2");
}

// loadMailerSettings needs only runQuery, which convex-test serves directly.
function actionContext(roles: SampleRoles) {
  return {
    runQuery: roles.t.query,
  } as Parameters<typeof loadMailerSettings>[0];
}
