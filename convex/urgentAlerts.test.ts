/**
 * Responsibility: Pins urgent alerts reaching people at once: who is emailed,
 *   no second email for the same alert on any channel, the digest still
 *   listing them, the daily cap, a refused send retried later, the email
 *   choice, the check running after a mutation, a grounding problem report
 *   reaching both the urgent email and the digest, calendar limits judged
 *   on the records time zone's date, de-duplication per occurrence (an alert
 *   that cleared and returned is sent, and unread, again), deployment-wide
 *   dates sent once to system administrators, whatever their groups, and a
 *   program's alerts reaching a system administrator only through its groups,
 *   a member's problem-report backlog reaching the administrators at once,
 *   and the organization's name heading each urgent email and share warning.
 * Layer: Test. convex-test suite with a stubbed Resend; never shipped.
 * Dependencies: convex/urgentAlerts.ts, convex/alerts.ts,
 *   convex/expiringItems.ts, convex/rateLimits.ts, convex/schema.ts,
 *   src/domain (alerts, recordsTimeZone, reportBacklog), tests/fixtures
 *   (alertProgram, recordsSettings).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { DAY } from "./rateLimits";
import { IMMEDIATE_CAP_KEY, IMMEDIATE_EMAILS_PER_DAY } from "./urgentAlerts";
import { computeAlerts } from "../src/domain/alerts";
import {
  DEFAULT_RECORDS_TIME_ZONE,
  dateInZone,
} from "../src/domain/recordsTimeZone";
import { MAX_OPEN_REPORTS_PER_MEMBER } from "../src/domain/reportBacklog";
import {
  DEMO_PROGRAM,
  OTHER_PROGRAM,
  saveEmailSettings,
  seedAlertProgram,
  sentEmails,
  stubResend,
  type AlertWorld,
} from "../tests/fixtures/alertProgram";
import { insertZoneRow } from "../tests/fixtures/recordsSettings";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardFields,
} from "../tests/fixtures/retiredBoardGroups";

const inProgram = { programUuid: DEMO_PROGRAM };
// Built at run time so no literal looks like a credential to a secret
// scanner.
const APP_KEY = "re_test_fake_app_" + "0".repeat(12);
const APP_SETTINGS = {
  key: APP_KEY,
  fromAddress: "alerts@example.com",
  organizationName: "Skyline",
};
const SUBJECT = "Demo Flight Operations: 2 urgent alerts";

// Today below is US Eastern, the default zone, so a RECORDS_TIME_ZONE
// exported in the shell must not reach the server.
beforeEach(() => vi.stubEnv("RECORDS_TIME_ZONE", ""));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const deliveries = (t: AlertWorld["t"]) =>
  t.run((ctx) => ctx.db.query("alertDeliveries").collect());
const sendImmediate = (t: AlertWorld["t"]) =>
  t.action(internal.urgentAlerts.sendImmediate, inProgram);
const scheduledNames = async (t: AlertWorld["t"]) =>
  (
    await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
  ).map((job) => job.name);

// A deployment restored without the key the settings were sealed under: k1
// is gone and only k2 is configured.
function useOnlyOtherEncryptionKey() {
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", "");
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEYS", `k2=${"A".repeat(43)}=`);
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_ID", "k2");
}

// Push counts as set up once all three VAPID variables are present.
function stubPushKeys() {
  vi.stubEnv("VAPID_PUBLIC_KEY", "B".repeat(87));
  vi.stubEnv("VAPID_PRIVATE_KEY", "k".repeat(43));
  vi.stubEnv("VAPID_SUBJECT", "mailto:alerts@example.test");
}

function addDevice(t: AlertWorld["t"], userId: Id<"users">) {
  return t.run((ctx) =>
    ctx.db.insert("pushSubscriptions", {
      userId,
      endpoint: "https://fcm.googleapis.com/fcm/send/admin-phone",
      keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) },
      createdAt: 0,
      lastSeenAt: 0,
    }),
  );
}

it("emails new urgent alerts at once to opted-in members, and never the same alert twice", async () => {
  const { t } = await seedAlertProgram();
  const request = stubResend();
  // The program administrator defaults on; the reader has no maintenance
  // permission and has not opted in.
  expect(await sendImmediate(t)).toEqual({
    sent: 1,
    failed: 0,
    capped: 0,
    pushed: 0,
    skipped: false,
  });
  const [email] = sentEmails(request);
  expect(email.to).toEqual(["admin@example.test"]);
  expect(email.subject).toBe(SUBJECT);
  expect(email.text).toContain("Inspection overdue: Annual N206DF");
  expect(email.text).toContain("N206DF is grounded");
  expect(email.text).toContain("https://app.example.test/inspections");
  expect(email.text).not.toContain("N208DF");
  const rows = await deliveries(t);
  expect(rows).toHaveLength(2);
  expect(rows.every((r) => r.channel === "immediate")).toBe(true);
  expect(await sendImmediate(t)).toMatchObject({ sent: 0 });
  expect(request).toHaveBeenCalledTimes(1);
});

it("skips alerts the digest already emailed, while the digest still lists what went out at once", async () => {
  const { t } = await seedAlertProgram();
  const request = stubResend();
  await t.action(internal.alerts.sendDigests, {});
  expect(request).toHaveBeenCalledTimes(2);
  expect(await sendImmediate(t)).toMatchObject({ sent: 0 });
  expect(request).toHaveBeenCalledTimes(2);

  const fresh = await seedAlertProgram();
  const again = stubResend();
  expect(await sendImmediate(fresh.t)).toMatchObject({ sent: 1 });
  expect(await fresh.t.action(internal.alerts.sendDigests, {})).toMatchObject({
    sent: 2,
  });
  const subjects = sentEmails(again).map((e) => e.subject);
  expect(subjects).toEqual([
    SUBJECT,
    "Demo Flight Operations: 2 maintenance alerts",
    "Other: 2 maintenance alerts",
  ]);
  const channels = (await deliveries(fresh.t)).map((r) => r.channel).sort();
  expect(channels).toEqual([
    "digest",
    "digest",
    "digest",
    "digest",
    "immediate",
    "immediate",
  ]);
});

it("holds alerts back once the day's immediate emails are spent; the digest still sends them", async () => {
  const { t } = await seedAlertProgram();
  const request = stubResend();
  const now = Date.now();
  await t.run((ctx) =>
    ctx.db.insert("rateLimits", {
      key: IMMEDIATE_CAP_KEY,
      windowStart: now - (now % DAY),
      count: IMMEDIATE_EMAILS_PER_DAY,
    }),
  );
  expect(await sendImmediate(t)).toMatchObject({ sent: 0, capped: 1 });
  expect(request).not.toHaveBeenCalled();
  expect(await deliveries(t)).toEqual([]);
  expect(await t.action(internal.alerts.sendDigests, {})).toMatchObject({
    sent: 2,
  });
});

it("counts each immediate email against the cap", async () => {
  const { t } = await seedAlertProgram();
  stubResend();
  await sendImmediate(t);
  const [row] = await t.run((ctx) =>
    ctx.db
      .query("rateLimits")
      .withIndex("key", (q) => q.eq("key", IMMEDIATE_CAP_KEY))
      .collect(),
  );
  expect(row.count).toBe(1);
});

it("spends the day's cap only on emails the provider accepted", async () => {
  const { t } = await seedAlertProgram();
  stubResend(503);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  for (let i = 0; i < IMMEDIATE_EMAILS_PER_DAY; i++)
    expect(await sendImmediate(t)).toMatchObject({ sent: 0, failed: 1 });
  error.mockRestore();
  const count = async () =>
    (
      await t.run((ctx) =>
        ctx.db
          .query("rateLimits")
          .withIndex("key", (q) => q.eq("key", IMMEDIATE_CAP_KEY))
          .unique(),
      )
    )?.count;
  expect(await count()).toBe(0);
  // The provider recovers; the cap is still whole.
  const request = stubResend(200);
  expect(await sendImmediate(t)).toMatchObject({ sent: 1, capped: 0 });
  expect(request).toHaveBeenCalledTimes(1);
  expect(await count()).toBe(1);
});

it("releases the claim when the provider refuses, so the next check retries", async () => {
  const { t, ids } = await seedAlertProgram();
  stubResend(503);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await sendImmediate(t)).toMatchObject({ sent: 0, failed: 1 });
  expect(await deliveries(t)).toEqual([]);
  expect(error).toHaveBeenCalledWith(
    "Urgent alert email not sent",
    ids.a.userId,
    "Email provider rejected the request (503).",
  );
  expect(JSON.stringify(error.mock.calls)).not.toContain("@example.test");
  error.mockRestore();
  stubResend(200);
  expect(await sendImmediate(t)).toMatchObject({ sent: 1 });
  expect(await deliveries(t)).toHaveLength(2);
});

it("retries a failed email by itself, a few times with growing delays", async () => {
  const { t } = await seedAlertProgram();
  vi.useFakeTimers();
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  // One transient refusal: the retry five minutes later delivers.
  let answers = [503, 200];
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () => new Response("{}", { status: answers.shift() ?? 200 }),
    );
  stubResend();
  vi.stubGlobal("fetch", request);
  expect(await sendImmediate(t)).toMatchObject({ sent: 0, failed: 1 });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(request).toHaveBeenCalledTimes(2);
  expect(await deliveries(t)).toHaveLength(2);
  // A provider that keeps refusing gets three retries, then the alert waits
  // for the next change or the daily check.
  const failing = await seedAlertProgram();
  answers = Array(10).fill(503);
  request.mockClear();
  await sendImmediate(failing.t);
  await failing.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(request).toHaveBeenCalledTimes(4);
  error.mockRestore();
});

it("sends urgent emails with the key saved in the app, from the organization's sender", async () => {
  const { t } = await seedAlertProgram();
  const request = stubResend();
  await saveEmailSettings(t, APP_SETTINGS);
  expect(await sendImmediate(t)).toMatchObject({ sent: 1, skipped: false });
  const [, init] = request.mock.calls[0];
  expect(new Headers(init?.headers).get("Authorization")).toBe(
    `Bearer ${APP_KEY}`,
  );
  expect(sentEmails(request)[0].from).toBe('"Skyline" <alerts@example.com>');
});

it("opens urgent emails and the share warning with the organization's name, keeping subjects, from the organization's sender", async () => {
  const { t, ids } = await seedAlertProgram();
  const request = stubResend();
  await t.run((ctx) => ctx.db.patch(ids.a.userId, { isAdmin: true }));
  await saveEmailSettings(t, APP_SETTINGS);
  expect(await sendImmediate(t)).toMatchObject({ sent: 1 });
  expect(
    await t.action(internal.urgentAlerts.sendShareWarning, {
      ...inProgram,
      share: 1,
    }),
  ).toMatchObject({ sent: 1 });
  const [urgent, warning] = sentEmails(request);
  expect(urgent.subject).toBe(SUBJECT);
  expect(warning.subject).toBe(
    "System: Demo Flight Operations reached its share of urgent alert emails",
  );
  for (const email of [urgent, warning]) {
    expect(email.text.startsWith("Skyline\n\n")).toBe(true);
    expect(email.html.startsWith("<p><strong>Skyline</strong></p>")).toBe(true);
    expect(email.from).toBe('"Skyline" <alerts@example.com>');
  }
});

it("opens urgent emails with no heading line before the organization has a name", async () => {
  const { t } = await seedAlertProgram();
  const request = stubResend();
  await saveEmailSettings(t, {
    key: APP_KEY,
    fromAddress: "alerts@example.com",
  });
  await sendImmediate(t);
  const [email] = sentEmails(request);
  expect(email.text.startsWith(`${SUBJECT}\n`)).toBe(true);
  expect(email.html.startsWith(`<p><strong>${SUBJECT}</strong></p>`)).toBe(
    true,
  );
});

it("sends no share warning for saved settings without a key, even with the variables set", async () => {
  const { t, ids } = await seedAlertProgram();
  const request = stubResend();
  await t.run((ctx) => ctx.db.patch(ids.a.userId, { isAdmin: true }));
  const warn = () =>
    t.action(internal.urgentAlerts.sendShareWarning, {
      ...inProgram,
      share: 1,
    });
  expect(await warn()).toMatchObject({ sent: 1 });
  request.mockClear();
  await saveEmailSettings(t, { fromAddress: "alerts@example.com" });
  expect(await warn()).toEqual({ sent: 0, failed: 0, capped: 0 });
  expect(request).not.toHaveBeenCalled();
});

it("still pushes urgent alerts while the saved key cannot be read, and sends no email", async () => {
  const { t, ids } = await seedAlertProgram();
  const request = stubResend();
  await saveEmailSettings(t, APP_SETTINGS);
  useOnlyOtherEncryptionKey();
  stubPushKeys();
  await addDevice(t, ids.a.userId);
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await sendImmediate(t)).toEqual({
    sent: 0,
    failed: 0,
    capped: 0,
    pushed: 1,
    skipped: false,
  });
  expect(request).not.toHaveBeenCalled();
  expect(await scheduledNames(t)).toEqual(["push:sendUrgent"]);
  expect(logged).toHaveBeenCalledWith("Saved setting cannot be opened.", {
    setting: "emailSettings",
    keyId: "k1",
  });
});

it("sends no share warning while the saved key cannot be read, never falling back to the variables", async () => {
  const { t, ids } = await seedAlertProgram();
  const request = stubResend();
  await t.run((ctx) => ctx.db.patch(ids.a.userId, { isAdmin: true }));
  await saveEmailSettings(t, APP_SETTINGS);
  useOnlyOtherEncryptionKey();
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(
    await t.action(internal.urgentAlerts.sendShareWarning, {
      ...inProgram,
      share: 1,
    }),
  ).toEqual({ sent: 0, failed: 0, capped: 0 });
  expect(request).not.toHaveBeenCalled();
});

it("queues urgent push before loading the email settings, so a loader that fails cannot hold it back", async () => {
  const { t, ids } = await seedAlertProgram();
  const request = stubResend();
  stubPushKeys();
  await addDevice(t, ids.a.userId);
  // Two settings rows: reading them throws, as any fault in the loader would.
  await saveEmailSettings(t, APP_SETTINGS);
  await saveEmailSettings(t, { fromAddress: "alerts@example.com" });
  await expect(sendImmediate(t)).rejects.toThrow(
    "Alert email settings could not be loaded.",
  );
  expect(request).not.toHaveBeenCalled();
  expect(await scheduledNames(t)).toEqual(["push:sendUrgent"]);
});

it("honours the urgent email choice", async () => {
  const { t, a, reader } = await seedAlertProgram();
  const request = stubResend();
  await a.mutation(api.urgentAlerts.setUrgentEmailPreference, {
    enabled: false,
  });
  await reader.mutation(api.urgentAlerts.setUrgentEmailPreference, {
    enabled: true,
  });
  expect(await sendImmediate(t)).toMatchObject({ sent: 1 });
  expect(sentEmails(request)[0].to).toEqual(["reader@example.test"]);
});

it("skips quietly until email and push are both unconfigured", async () => {
  const { t } = await seedAlertProgram();
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);
  expect(await sendImmediate(t)).toEqual({
    sent: 0,
    failed: 0,
    capped: 0,
    pushed: 0,
    skipped: true,
  });
  expect(request).not.toHaveBeenCalled();
  expect(
    await t.action(internal.urgentAlerts.sendImmediate, {
      programUuid: "no-such-program",
    }),
  ).toMatchObject({ skipped: true });
});

it("counts push as configured only once every VAPID variable is set", async () => {
  const { t } = await seedAlertProgram();
  vi.stubGlobal("fetch", vi.fn<typeof fetch>());
  vi.stubEnv("VAPID_PUBLIC_KEY", "B".repeat(87));
  vi.stubEnv("VAPID_PRIVATE_KEY", "k".repeat(43));
  vi.stubEnv("VAPID_SUBJECT", "");
  expect(await sendImmediate(t)).toMatchObject({ skipped: true });
  vi.stubEnv("VAPID_SUBJECT", "mailto:alerts@example.test");
  expect(await sendImmediate(t)).toMatchObject({ skipped: false });
});

it("runs after a mutation that can create an urgent state", async () => {
  const { t, a } = await seedAlertProgram();
  vi.useFakeTimers();
  const request = stubResend();
  // Already-urgent alerts go out with the first check; an expired date adds
  // a third.
  await a.mutation(api.expiringItems.save, {
    ...inProgram,
    payload: JSON.stringify({
      action: "save",
      item: {
        uuid: "11111111-1111-4111-8111-111111111111",
        programUuid: DEMO_PROGRAM,
        kind: "insurance",
        label: "Hull policy",
        expiresOn: "2020-01-01",
        version: 0,
      },
    }),
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(request).toHaveBeenCalledTimes(1);
  const [email] = sentEmails(request);
  expect(email.subject).toBe("Demo Flight Operations: 3 urgent alerts");
  expect(email.text).toContain("Hull policy expired on 2020-01-01");
});

it("schedules every program's check, and the deployment's dates', from the daily cron", async () => {
  const { t } = await seedAlertProgram();
  vi.useFakeTimers();
  const request = stubResend();
  expect(await t.action(internal.urgentAlerts.daily, {})).toEqual({
    scheduled: 3,
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(
    sentEmails(request)
      .map((e) => e.to[0])
      .sort(),
  ).toEqual(["admin@example.test", "other@example.test"]);
});

const REPORT = "Nose gear oleo flat after landing";

// No other urgent alert: the seeded inspections are far from due.
const clearInspections = (t: AlertWorld["t"]) =>
  t.run(async (ctx) => {
    for (const i of await ctx.db.query("inspections").collect())
      await ctx.db.patch(i._id, { dueDate: "2999-01-01" });
  });

it("emails an aircraft grounded by a synced problem report at once, and lists it in the digest", async () => {
  const world = await seedAlertProgram();
  vi.useFakeTimers();
  await clearInspections(world.t);
  await world.t.run(async (ctx) => {
    const reader = await ctx.db.get(world.ids.reader.userId);
    await ctx.db.patch(reader!.groupIds![0], {
      permissions: ["read", "flight", "discrepancy"],
    });
  });
  const request = stubResend();
  await world.reader.mutation(api.operations.submit, {
    operation: {
      programUuid: DEMO_PROGRAM,
      kind: "discrepancy",
      uuid: crypto.randomUUID(),
      authorId: world.ids.reader.userId,
      aircraftUuid: world.ids.aircraftUuid,
      description: REPORT,
      grounding: true,
    },
  });
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  const [urgent] = sentEmails(request);
  expect(urgent.subject).toBe("Demo Flight Operations: 1 urgent alert");
  expect(urgent.text).toContain("N206DF is grounded");
  expect(urgent.text).toContain("Open discrepancy: " + REPORT);
  await world.t.action(internal.alerts.sendDigests, {});
  const [, digest] = sentEmails(request);
  expect(digest.subject).toBe("Demo Flight Operations: 1 maintenance alert");
  expect(digest.text).toContain("N206DF is grounded");
});

it("emails the administrators at once when a member's open problem reports pile up", async () => {
  const world = await seedAlertProgram();
  vi.useFakeTimers();
  await clearInspections(world.t);
  const { userId } = world.ids.reader;
  await world.t.run(async (ctx) => {
    const reader = await ctx.db.get(userId);
    await ctx.db.patch(reader!.groupIds![0], {
      permissions: ["read", "flight", "discrepancy"],
    });
    for (let i = 1; i < MAX_OPEN_REPORTS_PER_MEMBER / 2; i++)
      await ctx.db.insert("discrepancies", {
        uuid: `open-${i}`,
        aircraftUuid: world.ids.aircraftUuid,
        description: "Short",
        status: "open",
        authorId: userId,
        createdAt: 0,
      });
  });
  const request = stubResend();
  await world.reader.mutation(api.operations.submit, {
    operation: {
      programUuid: DEMO_PROGRAM,
      kind: "discrepancy",
      uuid: crypto.randomUUID(),
      authorId: userId,
      aircraftUuid: world.ids.aircraftUuid,
      description: "Short",
    },
  });
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  const [urgent] = sentEmails(request);
  expect(urgent.to).toEqual(["admin@example.test"]);
  expect(urgent.subject).toBe("Demo Flight Operations: 1 urgent alert");
  expect(urgent.text).toContain(
    `reader has ${MAX_OPEN_REPORTS_PER_MEMBER / 2} open problem reports`,
  );
  expect(urgent.text).toContain("https://app.example.test/discrepancies");
});

it("emails an aircraft grounded by an expired deferral, and nothing for a resolved report", async () => {
  const { t, ids } = await seedAlertProgram();
  await clearInspections(t);
  const report = {
    aircraftUuid: ids.aircraftUuid,
    description: REPORT,
    authorId: ids.reader.userId,
    createdAt: 0,
  };
  await t.run(async (ctx) => {
    await ctx.db.insert("discrepancies", {
      ...report,
      uuid: "resolved-report",
      status: "resolved",
      grounding: true,
    });
  });
  const request = stubResend();
  expect(await sendImmediate(t)).toMatchObject({ sent: 0 });
  await t.run(async (ctx) => {
    await ctx.db.insert("discrepancies", {
      ...report,
      uuid: "deferred-report",
      status: "open",
      deferral: {
        type: "mel",
        melItem: "32-1",
        category: "B",
        placard: "INOP",
        deferredOn: "2020-01-01",
        deferredAt: 0,
        deferredBy: ids.a.userId,
        deferredByName: "admin",
        expiresOn: "2020-01-04",
      },
    });
  });
  expect(await sendImmediate(t)).toMatchObject({ sent: 1 });
  expect(sentEmails(request)[0].text).toContain("deferral expired 2020-01-04");
});

it("judges calendar limits on the records time zone's date, not the UTC date", async () => {
  // The clock is set before the seed: a convex-test function never runs
  // earlier than the deployment's last write, so a seed written at the real
  // time would hold every check at that time instead.
  vi.useFakeTimers({ toFake: ["Date"] });
  // 20:00 on the due date in New York is already 11 Nov in UTC. GLOSSARY
  // "Overdue": a calendar limit is overdue from the day after its due date.
  vi.setSystemTime(new Date("2026-11-11T01:00:00Z"));
  const { t } = await seedAlertProgram();
  await t.run(async (ctx) => {
    for (const i of await ctx.db.query("inspections").collect())
      await ctx.db.patch(i._id, { dueDate: "2026-11-10" });
  });
  const request = stubResend();
  expect(await sendImmediate(t)).toMatchObject({ sent: 0 });
  const digests = await t.action(internal.alerts.sendDigests, {});
  expect(digests).toMatchObject({ sent: 2 });
  expect(sentEmails(request)[0].text).toContain("Inspection due soon");
  expect(sentEmails(request)[0].text).not.toContain("grounded");
  // Midnight in New York.
  vi.setSystemTime(new Date("2026-11-11T05:00:00Z"));
  expect(await sendImmediate(t)).toMatchObject({ sent: 1 });
  expect(sentEmails(request)[2].text).toContain("N206DF is grounded");
  // An install further west keeps its records in Pacific time.
  const west = await seedAlertProgram();
  await west.t.run(async (ctx) => {
    for (const i of await ctx.db.query("inspections").collect())
      await ctx.db.patch(i._id, { dueDate: "2026-11-10" });
  });
  await insertZoneRow(west.t, "America/Los_Angeles");
  expect(await sendImmediate(west.t)).toMatchObject({ sent: 0 });
});

const ground = (world: AlertWorld, grounded: boolean) =>
  world.t.run(async (ctx) => {
    const aircraft = (await ctx.db.query("aircraft").collect()).find(
      (a) => a.uuid === world.ids.aircraftUuid,
    )!;
    await ctx.db.patch(aircraft._id, {
      operationalStatus: grounded ? "grounded" : "airworthy",
    });
  });

it("emails an urgent alert again when it cleared and came back, and once per occurrence", async () => {
  const world = await seedAlertProgram();
  const { t } = world;
  await clearInspections(t);
  const request = stubResend();
  await ground(world, true);
  expect(await sendImmediate(t)).toMatchObject({ sent: 1 });
  expect(await sendImmediate(t)).toMatchObject({ sent: 0 });
  // Returned to service: the check finds the alert gone, which ends the
  // occurrence although nothing new is sent.
  await ground(world, false);
  expect(await sendImmediate(t)).toMatchObject({ sent: 0 });
  expect(await deliveries(t)).toEqual([]);
  // Grounded again for the same reason: the same key, a new occurrence.
  await ground(world, true);
  expect(await sendImmediate(t)).toMatchObject({ sent: 1 });
  expect(await sendImmediate(t)).toMatchObject({ sent: 0 });
  expect(sentEmails(request).map((e) => e.subject)).toEqual([
    "Demo Flight Operations: 1 urgent alert",
    "Demo Flight Operations: 1 urgent alert",
  ]);
});

it("lists an alert in the digest again when it cleared and came back", async () => {
  const world = await seedAlertProgram();
  const { t } = world;
  await clearInspections(t);
  const request = stubResend();
  const sendDigests = () => t.action(internal.alerts.sendDigests, {});
  await ground(world, true);
  expect(await sendDigests()).toMatchObject({ sent: 1 });
  expect(await sendDigests()).toMatchObject({ sent: 0 });
  await ground(world, false);
  expect(await sendDigests()).toMatchObject({ sent: 0 });
  await ground(world, true);
  expect(await sendDigests()).toMatchObject({ sent: 1 });
  expect(sentEmails(request)[1].text).toContain("N206DF is grounded");
});

it("keeps a claim while its alert lasts, whatever a check running beside it saw", async () => {
  const world = await seedAlertProgram();
  const { t, ids } = world;
  stubResend();
  await sendImmediate(t);
  const claimed = (await deliveries(t)).map((r) => r.key).sort();
  expect(claimed).toHaveLength(2);
  // A second check that computed its alerts before these arose claims
  // another alert; the claims it never saw must stay, or they go out twice.
  await t.mutation(internal.urgentAlerts.claimDeliveries, {
    userId: ids.a.userId,
    ...inProgram,
    channel: "immediate",
    keys: ["another-alert"],
  });
  const kept = (await deliveries(t)).map((r) => r.key).sort();
  expect(kept).toEqual([...claimed, "another-alert"].sort());
  expect(await sendImmediate(t)).toMatchObject({ sent: 0 });
});

it("makes a returning alert unread again, and keeps the marks of alerts that last", async () => {
  const world = await seedAlertProgram();
  const { t, a } = world;
  stubResend();
  await ground(world, true);
  const shown = async () => {
    const snapshot = await a.query(api.operations.snapshot, {});
    return computeAlerts(
      snapshot!,
      dateInZone(DEFAULT_RECORDS_TIME_ZONE, Date.now()),
    ).map((x) => x.key);
  };
  const before = await shown();
  const grounded = before.find((k) => k.startsWith("aircraft-grounded"))!;
  await a.mutation(api.alerts.markRead, { ...inProgram, keys: before });
  await sendImmediate(t);
  expect((await a.query(api.alerts.readKeys, inProgram)).sort()).toEqual(
    [...before].sort(),
  );
  // The profile grounding ends: the reasons, and so the key, change.
  await ground(world, false);
  await sendImmediate(t);
  const lasting = await shown();
  expect(lasting).not.toContain(grounded);
  expect(await a.query(api.alerts.readKeys, inProgram)).not.toContain(grounded);
  await ground(world, true);
  await sendImmediate(t);
  expect(await shown()).toContain(grounded);
  expect(await a.query(api.alerts.readKeys, inProgram)).not.toContain(grounded);
});

it("keeps a read mark for an alert a device ahead of the records date already shows", async () => {
  // Set before the seed, as in the records time zone test above.
  vi.useFakeTimers({ toFake: ["Date"] });
  // 10 Nov in New York, already 11 Nov in Auckland, where the inspection
  // reads overdue.
  vi.setSystemTime(new Date("2026-11-10T15:00:00Z"));
  const { t, a } = await seedAlertProgram();
  await t.run(async (ctx) => {
    for (const i of await ctx.db.query("inspections").collect())
      await ctx.db.patch(i._id, { dueDate: "2026-11-10" });
  });
  stubResend();
  const snapshot = await a.query(api.operations.snapshot, {});
  const overdue = computeAlerts(snapshot!, "2026-11-11")
    .filter((x) => x.kind === "inspection-overdue")
    .map((x) => x.key);
  expect(overdue).toHaveLength(1);
  await a.mutation(api.alerts.markRead, {
    ...inProgram,
    keys: [...overdue, "gone-everywhere"],
  });
  await sendImmediate(t);
  expect(await a.query(api.alerts.readKeys, inProgram)).toEqual(overdue);
});

const SECRET = {
  uuid: "33333333-3333-4333-8333-333333333333",
  kind: "secret",
  label: "Entra client secret",
  expiresOn: "2020-01-01",
  version: 1,
};
const SECRET_LINE = "Entra client secret expired on 2020-01-01";
const linesAbout = (request: ReturnType<typeof stubResend>, text: string) =>
  sentEmails(request).filter((e) => e.text.includes(text));

// A system administrator in no permission group, as a setup-code claim creates
// the first one, with both email switches on.
async function addRoot(t: AlertWorld["t"]) {
  const subject = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      active: true,
      isAdmin: true,
      name: "root",
      email: "root@example.test",
      groupIds: [],
      activeProgramUuid: "",
      emailAlerts: true,
      urgentAlertEmails: true,
    });
    const session = await ctx.db.insert("authSessions", {
      userId,
      expirationTime: Date.now() + DAY,
    });
    return `${userId}|${session}`;
  });
  return t.withIdentity({ subject });
}

it("emails a deployment-wide expired date to a system administrator in no group, at once and in the digest", async () => {
  const { t } = await seedAlertProgram();
  vi.useFakeTimers();
  const root = await addRoot(t);
  const request = stubResend();
  // Saved while working in no Flight Program.
  await root.mutation(api.expiringItems.save, {
    payload: JSON.stringify({
      action: "save",
      item: { ...SECRET, version: 0 },
    }),
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const urgent = linesAbout(request, SECRET_LINE);
  expect(urgent.map((e) => [e.to[0], e.subject])).toEqual([
    ["root@example.test", "System: 1 urgent alert"],
  ]);
  await t.action(internal.alerts.sendDigests, {});
  const digest = linesAbout(request, SECRET_LINE).slice(1);
  expect(digest.map((e) => [e.to[0], e.subject])).toEqual([
    ["root@example.test", "System: 1 maintenance alert"],
  ]);
  // Nobody outside the system administrators hears of it.
  expect(
    sentEmails(request).filter(
      (e) => e.to[0] !== "root@example.test" && e.text.includes("Entra"),
    ),
  ).toEqual([]);
});

it("sends a deployment-wide date once, not once per Flight Program, and only by the switches the administrator sees", async () => {
  const { t, ids } = await seedAlertProgram();
  vi.useFakeTimers();
  await t.run(async (ctx) => {
    const other = await ctx.db.get(ids.b.userId);
    const admin = await ctx.db.get(ids.a.userId);
    // An administrator of both programs, urgent emails on by default there.
    await ctx.db.patch(ids.a.userId, {
      isAdmin: true,
      groupIds: [...admin!.groupIds!, ...other!.groupIds!],
    });
    await ctx.db.insert("expiringItems", {
      uuid: SECRET.uuid,
      payload: JSON.stringify(SECRET),
    });
  });
  await t.mutation(internal.memberships.backfill, {});
  const root = await addRoot(t);
  await root.mutation(api.urgentAlerts.setUrgentEmailPreference, {
    enabled: false,
  });
  const request = stubResend();
  await t.action(internal.urgentAlerts.daily, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const urgent = linesAbout(request, SECRET_LINE);
  expect(urgent.map((e) => [e.to[0], e.subject])).toEqual([
    ["admin@example.test", "System: 1 urgent alert"],
  ]);
  await t.action(internal.urgentAlerts.daily, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(linesAbout(request, SECRET_LINE)).toHaveLength(1);
});

it("sends a system administrator in no group none of a program's alerts, until they join one of its groups", async () => {
  const { t } = await seedAlertProgram();
  const root = await addRoot(t);
  const request = stubResend();
  const toRoot = () =>
    sentEmails(request)
      .filter((e) => e.to[0] === "root@example.test")
      .map((e) => e.subject);
  const patchRoot = (fields: { activeProgramUuid?: string; group?: string }) =>
    t.run(async (ctx) => {
      const users = await ctx.db.query("users").collect();
      const user = users.find((u) => u.email === "root@example.test")!;
      const groups = await ctx.db.query("groups").collect();
      const joined = groups.find((g) => g.name === fields.group);
      await ctx.db.patch(user._id, {
        activeProgramUuid: fields.activeProgramUuid,
        ...(joined ? { groupIds: [joined._id] } : {}),
      });
    });
  // Working in the program, their bell shows its overdue inspection.
  await patchRoot({ activeProgramUuid: DEMO_PROGRAM });
  const bell = await root.query(api.operations.snapshot, {});
  expect(computeAlerts(bell!, "2026-11-11").length).toBeGreaterThan(0);
  await sendImmediate(t);
  await t.action(internal.urgentAlerts.sendImmediate, {
    programUuid: OTHER_PROGRAM,
  });
  await t.action(internal.alerts.sendDigests, {});
  // The off-site backup warning is the system administrators' own.
  const BACKUP = "Off-site backup warning";
  expect(toRoot()).toEqual([BACKUP]);
  await patchRoot({ activeProgramUuid: DEMO_PROGRAM, group: "reader group" });
  await t.mutation(internal.memberships.backfill, {});
  await sendImmediate(t);
  expect(toRoot()).toEqual([BACKUP, SUBJECT]);
});

// ADR-0026: a stored board group subscribes nobody to a program's alerts. A
// system administrator is the case that matters: they read every program, so
// only a group that reads it makes them one of its recipients.
describe.each(RETIRED_BOARD_KINDS)(
  "a person whose only group in the program is retired board group %s",
  (kind) => {
    async function world(isAdmin: boolean) {
      const { t } = await seedAlertProgram();
      stubPushKeys();
      const holder = await t.run(async (ctx) => {
        const groupId = await ctx.db.insert(
          "groups",
          retiredBoardFields(kind, DEMO_PROGRAM, "any-aircraft"),
        );
        return ctx.db.insert("users", {
          active: true,
          isAdmin,
          name: "holder",
          email: "holder@example.test",
          groupIds: [groupId],
          activeProgramUuid: DEMO_PROGRAM,
          emailAlerts: true,
          urgentAlertEmails: true,
        });
      });
      await t.mutation(internal.memberships.backfill, {});
      await addDevice(t, holder);
      return { t, holder };
    }
    const today = "2026-11-11";

    it.each([
      ["a system administrator", true],
      ["an ordinary member", false],
    ])(
      "%s is no recipient of urgent email, push or the digest",
      async (_who, isAdmin) => {
        const { t, holder } = await world(isAdmin);
        const urgent = await t.query(internal.urgentAlerts.urgentRecipients, {
          programUuid: DEMO_PROGRAM,
          today,
        });
        const digest = await t.query(internal.alerts.digestRecipients, {
          programUuid: DEMO_PROGRAM,
          today,
        });
        expect(JSON.stringify(urgent.recipients)).not.toContain(holder);
        expect(JSON.stringify(digest)).not.toContain(holder);
      },
    );

    it("is sent no email by the checks, as a system administrator", async () => {
      const { t } = await world(true);
      const request = stubResend();
      await sendImmediate(t);
      await t.action(internal.alerts.sendDigests, {});
      const toHolder = sentEmails(request)
        .filter((e) => e.to[0] === "holder@example.test")
        .map((e) => e.subject);
      // Only the off-site backup warning, which is every administrator's own.
      expect(toHolder.filter((s) => s !== "Off-site backup warning")).toEqual(
        [],
      );
    });
  },
);

it("still lists a system administrator who holds a group that reads the program", async () => {
  const { t } = await seedAlertProgram();
  const holder = await t.run(async (ctx) => {
    const reader = (
      await ctx.db
        .query("groups")
        .withIndex("program", (q) => q.eq("programUuid", DEMO_PROGRAM))
        .collect()
    ).find((g) => g.name === "admin group")!;
    return ctx.db.insert("users", {
      active: true,
      isAdmin: true,
      name: "holder",
      email: "holder@example.test",
      groupIds: [reader._id],
      activeProgramUuid: DEMO_PROGRAM,
      emailAlerts: true,
      urgentAlertEmails: true,
    });
  });
  await t.mutation(internal.memberships.backfill, {});
  const digest = await t.query(internal.alerts.digestRecipients, {
    programUuid: DEMO_PROGRAM,
    today: "2026-11-11",
  });
  expect(JSON.stringify(digest)).toContain(holder);
});
