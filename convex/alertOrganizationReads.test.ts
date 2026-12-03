/**
 * Responsibility: Pins that each alert sending action reads the organization
 *   once per run, whatever the number of programs or recipients.
 * Layer: Test. convex-test suite with a stubbed Resend; never shipped.
 * Dependencies: convex/alerts.ts, convex/urgentAlerts.ts,
 *   convex/organization.ts (spied), tests/fixtures/alertProgram.ts.
 *
 * Each run reads it twice: once in loadMailerSettings for the sender, once
 * for the heading. A read per program or per recipient would add more.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { readOrganization } from "./organization";
import {
  DEMO_PROGRAM,
  saveEmailSettings,
  seedAlertProgram,
  stubResend,
} from "../tests/fixtures/alertProgram";

vi.mock("./organization", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./organization")>();
  return { ...actual, readOrganization: vi.fn(actual.readOrganization) };
});

// The sender's read and the heading's read.
const READS_PER_RUN = 2;
const APP_SETTINGS = {
  key: "re_test_fake_app_" + "0".repeat(12),
  fromAddress: "alerts@example.com",
  organizationName: "Skyline",
};

beforeEach(() => vi.stubEnv("RECORDS_TIME_ZONE", ""));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.mocked(readOrganization).mockClear();
});

async function seededWithEmail() {
  const world = await seedAlertProgram();
  stubResend();
  await saveEmailSettings(world.t, APP_SETTINGS);
  vi.mocked(readOrganization).mockClear();
  return world;
}

it("reads the organization once per digest run, across every program and recipient", async () => {
  const { t, ids } = await seededWithEmail();
  await t.run((ctx) => ctx.db.patch(ids.a.userId, { isAdmin: true }));
  // Two programs' digests and a backup warning in one run.
  expect(await t.action(internal.alerts.sendDigests, {})).toMatchObject({
    sent: 2,
  });
  expect(readOrganization).toHaveBeenCalledTimes(READS_PER_RUN);
});

it("reads the organization once per urgent run, however many members are emailed", async () => {
  const { t, reader } = await seededWithEmail();
  await reader.mutation(api.urgentAlerts.setUrgentEmailPreference, {
    enabled: true,
  });
  vi.mocked(readOrganization).mockClear();
  expect(
    await t.action(internal.urgentAlerts.sendImmediate, {
      programUuid: DEMO_PROGRAM,
    }),
  ).toMatchObject({ sent: 2 });
  expect(readOrganization).toHaveBeenCalledTimes(READS_PER_RUN);
});

it("reads the organization once per share warning, however many administrators get it", async () => {
  const { t, ids } = await seededWithEmail();
  await t.run(async (ctx) => {
    await ctx.db.patch(ids.a.userId, { isAdmin: true });
    await ctx.db.patch(ids.b.userId, { isAdmin: true });
  });
  expect(
    await t.action(internal.urgentAlerts.sendShareWarning, {
      programUuid: DEMO_PROGRAM,
      share: 1,
    }),
  ).toMatchObject({ sent: 2 });
  expect(readOrganization).toHaveBeenCalledTimes(READS_PER_RUN);
});
