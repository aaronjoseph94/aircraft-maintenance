/**
 * Responsibility: Seeds a convex-test deployment with two Flight Programs,
 *   one overdue inspection each, and signed-in members of each, and the
 *   email settings saved in the app, for the suites that send alerts.
 * Layer: Test. Fixture for convex-test suites; never shipped.
 * Dependencies: convex-test, convex/schema.ts, convex/_generated,
 *   convex/emailSettings.ts, convex/secrets.ts, convex/settingVersions.ts,
 *   src/domain/organization.ts, src/data/demo.ts, vitest.
 */
import { convexTest, type TestConvex } from "convex-test";
import { vi } from "vitest";
import schema from "../../convex/schema";
import { internal } from "../../convex/_generated/api";
import { EMAIL_SECRET } from "../../convex/emailSettings";
import { sealSecret } from "../../convex/secrets";
import { appendVersion } from "../../convex/settingVersions";
import { organizationSchema } from "../../src/domain/organization";
import { demoSnapshot } from "../../src/data/demo";

const DAY_MS = 86_400_000;
// Overdue for years: the inspection also grounds its aircraft, so each
// member sees two urgent alerts.
const OVERDUE_ON = "2000-01-01";

/** The convex-test modules glob every suite uses. */
export const modules = import.meta.glob([
  "../../convex/**/*.ts",
  "../../convex/_generated/*.js",
  "!../../convex/**/*.test.ts",
  "!../../convex/**/*.d.ts",
]);

/** The demo program's uuid, as the seed stores it. */
export const DEMO_PROGRAM = "demo-program";

/** The second program's uuid. */
export const OTHER_PROGRAM = "other-program";

type Convex = TestConvex<typeof schema>;

/**
 * Seeds the alert world: the demo program with its first aircraft and the
 * other program with the second, an inspection overdue since 2000 on each,
 * and three members with sessions: `a` (demo program administrator),
 * `reader` (demo, read only) and `b` (other program administrator).
 *
 * @returns The deployment, each member's user id and signed-in client, and
 *   the demo aircraft's uuid.
 */
export async function seedAlertProgram() {
  const t: Convex = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const demo = demoSnapshot();
    await ctx.db.insert("programs", demo.programs![0]);
    await ctx.db.insert("programs", {
      ...demo.programs![0],
      uuid: OTHER_PROGRAM,
      name: "Other",
    });
    const [ours, theirs] = demo.aircraft;
    await ctx.db.insert("aircraft", ours);
    await ctx.db.insert("aircraft", { ...theirs, programUuid: OTHER_PROGRAM });
    for (const a of [ours, theirs])
      await ctx.db.insert("inspections", {
        uuid: "insp-" + a.uuid,
        aircraftUuid: a.uuid,
        reference: "Annual " + a.registration,
        description: "Calendar inspection",
        dueDate: OVERDUE_ON,
      });
    const member = async (
      name: string,
      programUuid: string,
      admin: boolean,
    ) => {
      const groupId = await ctx.db.insert("groups", {
        programUuid,
        name: name + " group",
        programAdmin: admin,
        aircraftIds: [],
        permissions: ["read"],
      });
      const userId = await ctx.db.insert("users", {
        active: true,
        isAdmin: false,
        name,
        email: name + "@example.test",
        groupIds: [groupId],
        activeProgramUuid: programUuid,
      });
      const session = await ctx.db.insert("authSessions", {
        userId,
        expirationTime: Date.now() + DAY_MS,
      });
      return { userId, identity: { subject: `${userId}|${session}` } };
    };
    return {
      aircraftUuid: ours.uuid,
      a: await member("admin", DEMO_PROGRAM, true),
      reader: await member("reader", DEMO_PROGRAM, false),
      b: await member("other", OTHER_PROGRAM, true),
    };
  });
  // Accounts inserted directly predate the memberships index; backfill it.
  await t.mutation(internal.memberships.backfill, {});
  return {
    t,
    ids,
    a: t.withIdentity(ids.a.identity),
    reader: t.withIdentity(ids.reader.identity),
    b: t.withIdentity(ids.b.identity),
  };
}

/** The seeded world, as {@link seedAlertProgram} returns it. */
export type AlertWorld = Awaited<ReturnType<typeof seedAlertProgram>>;

/**
 * Stubs Resend's environment and replaces fetch with a mock answering every
 * request with `status`.
 *
 * @returns The fetch mock, to inspect the requests made.
 */
export function stubResend(status = 200) {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("RESEND_FROM", "Maintenance Records <alerts@example.test>");
  vi.stubEnv("SITE_URL", "https://app.example.test");
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () => new Response(JSON.stringify({ id: "1" }), { status }),
    );
  vi.stubGlobal("fetch", request);
  return request;
}

/** The JSON body of each email the mock saw, in order. */
export function sentEmails(request: ReturnType<typeof stubResend>) {
  return request.mock.calls.map(
    ([, init]) =>
      JSON.parse(String(init?.body)) as {
        from: string;
        to: string[];
        subject: string;
        text: string;
        html: string;
      },
  );
}

// Any 32 bytes do: the tests seal and open with the same key.
const TEST_ENCRYPTION_KEY = btoa(
  String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i)),
);

/**
 * Stores the email settings an administrator saved in the app, as
 * `emailSettings.commit` would: the key sealed under the test encryption key
 * (k1), and the organization's name when given. Stubs the encryption key and
 * leaves the deployment's Resend variables as they are.
 *
 * @param settings - The plain key (omitted for email turned off), the sender
 *   address and, optionally, the organization's name.
 */
export async function saveEmailSettings(
  t: Convex,
  settings: { key?: string; fromAddress: string; organizationName?: string },
) {
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", TEST_ENCRYPTION_KEY);
  const { key, fromAddress, organizationName } = settings;
  const sealed =
    key === undefined ? undefined : await sealSecret(key, EMAIL_SECRET);
  await t.run(async (ctx) => {
    await ctx.db.insert("emailSettings", {
      key: sealed,
      fromAddress,
      version: 1,
      updatedAt: Date.now(),
    });
    if (organizationName === undefined) return;
    const organization = { name: organizationName };
    await appendVersion(ctx, "organization", {
      expectedVersion: 0,
      savedBy: "system",
      payload: organization,
      schema: organizationSchema,
      action: "organization.updated",
      after: organization,
    });
  });
}
