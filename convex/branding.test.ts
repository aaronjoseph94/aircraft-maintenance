/**
 * Responsibility: Pins how system administrators change the branding: who
 *   may, one version and one change-log row per real change in the same
 *   transaction, stale, command and reason refusals that write nothing, the
 *   reset that repairs a damaged row, the server's read, which never fails
 *   on a damaged row, and the public branding built from it.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/values, convex/branding.ts, convex/_generated,
 *   src/domain (branding, rejection, settingVersions),
 *   tests/fixtures/sampleRoles.ts.
 */
import { ConvexError } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { readBranding } from "./branding";
import { DEFAULT_BRANDING } from "../src/domain/branding";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { settingTable } from "../src/domain/settingVersions";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ADMIN_ONLY = "Administrator permission required.";
const NO_SESSION = "An active account and session are required.";
const REASON = "Match the hangar signs";
const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;
const PLUM = { kind: "accent", accent: "plum" };

type Caller = SampleRoles["root"];

function change(
  caller: Caller,
  command: unknown,
  version: number,
  reason?: string,
) {
  return caller.mutation(api.branding.command, {
    command: JSON.stringify(command),
    version,
    reason,
  });
}

// The user sees a refusal only as a ConvexError: production shows any other
// error as "Server Error", while convex-test passes it through.
async function expectRefusal(call: Promise<unknown>, message: string) {
  const error = await call.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConvexError);
  expect(error).toMatchObject({ data: message });
}

function stored({ t }: SampleRoles) {
  return t.run(async (ctx) => ({
    versions: await ctx.db.query(settingTable("branding")).collect(),
    audit: (await ctx.db.query("audit").order("desc").collect()).filter(
      (row) => row.entityUuid === "branding",
    ),
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("lets only system administrators change branding", async () => {
  const roles = await seedSampleRoles();
  for (const name of NOT_ADMINS)
    await expectRefusal(change(roles[name], PLUM, 0), ADMIN_ONLY);
  await expect(change(roles.t, PLUM, 0)).rejects.toThrow(NO_SESSION);
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
});

it("appends a brandingVersions row and its branding.accent_updated row in one transaction", async () => {
  const roles = await seedSampleRoles();
  expect(await change(roles.root, PLUM, 0, `  ${REASON} `)).toEqual({
    version: 1,
  });
  const [first] = (await stored(roles)).versions;
  expect(
    await change(roles.root, { kind: "accent", accent: "slate" }, 1),
  ).toEqual({ version: 2 });
  const { versions, audit } = await stored(roles);
  expect(versions.map((row) => row.version)).toEqual([1, 2]);
  expect(versions[0]).toEqual(first);
  expect(first).toMatchObject({
    savedBy: roles.ids.root,
    reason: REASON,
    payload: JSON.stringify({ accent: "plum" }),
  });
  expect(audit).toHaveLength(2);
  for (const row of audit) {
    expect(row.action).toBe("branding.accent_updated");
    expect(row.actorId).toBe(roles.ids.root);
    expect(row.programUuid).toBeUndefined();
  }
  expect(audit[1].reason).toBe(REASON);
  expect(JSON.parse(audit[1].before!)).toEqual({ accent: "cobalt" });
  expect(JSON.parse(audit[1].after!)).toEqual({ accent: "plum" });
  expect(JSON.parse(audit[0].after!)).toEqual({ accent: "slate" });
});

it("writes nothing for the accent already chosen, and still refuses a stale form", async () => {
  const roles = await seedSampleRoles();
  expect(
    await change(roles.root, { kind: "accent", accent: "cobalt" }, 0),
  ).toEqual({ version: 0 });
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
  await change(roles.root, PLUM, 0);
  const before = await stored(roles);
  await expectRefusal(
    change(roles.root, { kind: "accent", accent: "navy" }, 0),
    STALE_RECORD_MESSAGE,
  );
  await expectRefusal(change(roles.root, PLUM, 0), STALE_RECORD_MESSAGE);
  expect(await stored(roles)).toEqual(before);
});

it("refuses an accent outside the presets, an unknown command and a long reason, writing nothing", async () => {
  const roles = await seedSampleRoles();
  await expectRefusal(
    change(roles.root, { kind: "accent", accent: "teal" }, 0),
    "Choose one of the accent colors.",
  );
  await expectRefusal(
    change(roles.root, { kind: "accent", accent: "url(evil)" }, 0),
    "Choose one of the accent colors.",
  );
  await expect(
    change(roles.root, { kind: "logo", logo: "0123456789abcdef" }, 0),
  ).rejects.toBeInstanceOf(ConvexError);
  await expectRefusal(
    change(roles.root, PLUM, 0, "x".repeat(501)),
    "Keep the reason to 500 characters.",
  );
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
});

it("reads the saved branding on the server, or the defaults before any save", async () => {
  const roles = await seedSampleRoles();
  expect(await roles.t.run(readBranding)).toEqual(DEFAULT_BRANDING);
  await change(roles.root, PLUM, 0);
  expect(await roles.t.run(readBranding)).toEqual({ accent: "plum" });
});

// The accent command keeps the stored images, so it must not guess at a
// value it cannot read; the server's read still serves the defaults.
it("refuses to change a damaged branding row, and reads it as the defaults with a log", async () => {
  const roles = await seedSampleRoles();
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("branding"), {
      version: 1,
      savedAt: Date.now(),
      savedBy: roles.ids.root,
      payload: "not json",
    }),
  );
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await roles.t.run(readBranding)).toEqual(DEFAULT_BRANDING);
  expect(logged).toHaveBeenCalledWith("Stored setting cannot be read.", {
    key: "branding",
    version: 1,
  });
  expect(JSON.stringify(logged.mock.calls)).not.toContain("not json");
  const before = await stored(roles);
  await expect(change(roles.root, PLUM, 1)).rejects.toThrow(
    "The stored branding setting, version 1, cannot be read.",
  );
  expect(await stored(roles)).toEqual(before);
});

const RESET = { kind: "reset" };

function insertDamaged({ t, ids }: SampleRoles) {
  return t.run((ctx) =>
    ctx.db.insert(settingTable("branding"), {
      version: 1,
      savedAt: Date.now(),
      savedBy: ids.root,
      payload: '{"accent":"RAW-SENTINEL"',
    }),
  );
}

it("lets only system administrators reset branding", async () => {
  const roles = await seedSampleRoles();
  await insertDamaged(roles);
  const before = await stored(roles);
  for (const name of NOT_ADMINS)
    await expectRefusal(change(roles[name], RESET, 1), ADMIN_ONLY);
  await expect(change(roles.t, RESET, 1)).rejects.toThrow(NO_SESSION);
  expect(await stored(roles)).toEqual(before);
});

it("repairs a damaged row by a reset against its version, never copying its payload", async () => {
  const roles = await seedSampleRoles();
  await insertDamaged(roles);
  const damaged = await stored(roles);
  await expectRefusal(change(roles.root, RESET, 0), STALE_RECORD_MESSAGE);
  expect(await stored(roles)).toEqual(damaged);
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await change(roles.root, RESET, 1, REASON)).toEqual({ version: 2 });
  const { versions, audit } = await stored(roles);
  expect(versions[0]).toEqual(damaged.versions[0]);
  expect(versions[1]).toMatchObject({
    version: 2,
    payload: JSON.stringify(DEFAULT_BRANDING),
  });
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({
    action: "branding.reset",
    actorId: roles.ids.root,
    reason: REASON,
  });
  expect(JSON.parse(audit[0].before!)).toEqual({ damaged: true });
  expect(JSON.parse(audit[0].after!)).toEqual({ accent: "cobalt" });
  expect(JSON.stringify(audit)).not.toContain("RAW-SENTINEL");
  expect(await roles.t.run(readBranding)).toEqual(DEFAULT_BRANDING);
  expect(await change(roles.root, PLUM, 2)).toEqual({ version: 3 });
});

// A deliberate "back to the defaults" works on a readable row too, and
// writes nothing when the branding already is the defaults.
it("resets readable branding to the defaults, or writes nothing when already there", async () => {
  const roles = await seedSampleRoles();
  expect(await change(roles.root, RESET, 0)).toEqual({ version: 0 });
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
  await change(roles.root, PLUM, 0);
  expect(await change(roles.root, RESET, 1)).toEqual({ version: 2 });
  const { audit } = await stored(roles);
  expect(audit[0].action).toBe("branding.reset");
  expect(JSON.parse(audit[0].before!)).toEqual({ accent: "plum" });
  expect(JSON.parse(audit[0].after!)).toEqual({ accent: "cobalt" });
  expect(await roles.t.run(readBranding)).toEqual(DEFAULT_BRANDING);
});

it("gives the public route the organization's names and the branding's versions only", async () => {
  const roles = await seedSampleRoles();
  const publicBranding = () =>
    roles.t.query(internal.branding.publicBranding, {});
  expect(await publicBranding()).toEqual({
    schemaVersion: 1,
    accent: "cobalt",
  });
  await roles.root.mutation(api.organization.save, {
    organization: JSON.stringify({
      name: "Skyline Aviation",
      shortName: "Skyline",
      website: "https://skyline.example",
      certificateNumber: "SKY123",
    }),
    version: 0,
  });
  await change(roles.root, PLUM, 0);
  expect(await publicBranding()).toEqual({
    schemaVersion: 1,
    name: "Skyline Aviation",
    shortName: "Skyline",
    accent: "plum",
  });
});

it("gives the public route the defaults for a damaged branding row", async () => {
  const roles = await seedSampleRoles();
  await insertDamaged(roles);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const shown = await roles.t.query(internal.branding.publicBranding, {});
  expect(shown).toEqual({ schemaVersion: 1, accent: "cobalt" });
  expect(JSON.stringify(shown)).not.toContain("RAW-SENTINEL");
});

it("lets only system administrators read the branding record", async () => {
  const roles = await seedSampleRoles();
  for (const name of NOT_ADMINS)
    await expectRefusal(roles[name].query(api.branding.get, {}), ADMIN_ONLY);
  await expect(roles.t.query(api.branding.get, {})).rejects.toThrow(NO_SESSION);
});

it("reads the branding with its version for the administrators' form", async () => {
  const roles = await seedSampleRoles();
  expect(await roles.root.query(api.branding.get, {})).toEqual({
    value: DEFAULT_BRANDING,
    version: 0,
    damaged: false,
  });
  await change(roles.root, PLUM, 0);
  expect(await roles.root.query(api.branding.get, {})).toEqual({
    value: { accent: "plum" },
    version: 1,
    damaged: false,
  });
});

it("reports a damaged row by key and version only, with the defaults as its value", async () => {
  const roles = await seedSampleRoles();
  await insertDamaged(roles);
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const record = await roles.root.query(api.branding.get, {});
  expect(record).toEqual({
    value: DEFAULT_BRANDING,
    version: 1,
    damaged: true,
  });
  expect(JSON.stringify(record)).not.toContain("SENTINEL");
  expect(logged).toHaveBeenCalledWith("Stored setting cannot be read.", {
    key: "branding",
    version: 1,
  });
  expect(JSON.stringify(logged.mock.calls)).not.toContain("SENTINEL");
});
