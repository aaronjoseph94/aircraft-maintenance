/**
 * Responsibility: Pins how system administrators save and read the
 *   organization: who may, one version and one change-log row per real
 *   change, stale, field and reason refusals that write nothing, a damaged
 *   row logged by key and version, and the full record, contact included,
 *   for administrators only; the name mail reads.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/values, convex/organization.ts,
 *   convex/installProfile.ts, convex/settingVersions.ts, convex/_generated,
 *   src/domain (organization, rejection, settingVersions),
 *   tests/fixtures/sampleRoles.ts.
 */
import { ConvexError } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { readOrganization } from "./organization";
import { latestVersion } from "./settingVersions";
import {
  organizationSchema,
  type Organization,
} from "../src/domain/organization";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { settingTable } from "../src/domain/settingVersions";
import {
  addMember,
  PROGRAM,
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ADMIN_ONLY = "Administrator permission required.";
const NO_SESSION = "An active account and session are required.";
const REASON = "New hangar address";
const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;
const ORG: Organization = organizationSchema.parse({
  name: "Skyline Aviation",
  certificateNumber: "SKY123",
  address: {
    street: "1 Hangar Way",
    city: "Wichita",
    country: "US",
    contactName: "Pat Doe",
    email: "pat@skyline.example",
  },
});

type Caller = SampleRoles["root"];

function save(
  caller: Caller,
  organization: unknown,
  version: number,
  reason?: string,
) {
  return caller.mutation(api.organization.save, {
    organization: JSON.stringify(organization),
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

// The stored versions and the organization's change-log rows, newest first.
function stored({ t }: SampleRoles) {
  return t.run(async (ctx) => ({
    versions: await ctx.db.query(settingTable("organization")).collect(),
    audit: (await ctx.db.query("audit").order("desc").collect()).filter(
      (row) => row.entityUuid === "organization",
    ),
  }));
}

it("lets only system administrators save the organization", async () => {
  const roles = await seedSampleRoles();
  for (const name of NOT_ADMINS)
    await expectRefusal(save(roles[name], ORG, 0), ADMIN_ONLY);
  await expect(save(roles.t, ORG, 0)).rejects.toThrow(NO_SESSION);
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
});

it("lets only system administrators read the full record", async () => {
  const roles = await seedSampleRoles();
  await save(roles.root, ORG, 0);
  for (const name of NOT_ADMINS)
    await expectRefusal(
      roles[name].query(api.organization.get, {}),
      ADMIN_ONLY,
    );
  await expect(roles.t.query(api.organization.get, {})).rejects.toThrow(
    NO_SESSION,
  );
});

it("appends a version per save and never patches an old one", async () => {
  const roles = await seedSampleRoles();
  expect(await save(roles.root, ORG, 0)).toEqual({ version: 1 });
  const [first] = (await stored(roles)).versions;
  const renamed = { ...ORG, name: "Skyline Air" };
  expect(await save(roles.root, renamed, 1, REASON)).toEqual({ version: 2 });
  const { versions } = await stored(roles);
  expect(versions.map((row) => row.version)).toEqual([1, 2]);
  expect(versions[0]).toEqual(first);
  expect(versions[1]).toMatchObject({
    savedBy: roles.ids.root,
    reason: REASON,
    payload: JSON.stringify(renamed),
  });
});

it("refuses a stale version with the stale-save message", async () => {
  const roles = await seedSampleRoles();
  await save(roles.root, ORG, 0);
  const before = await stored(roles);
  await expectRefusal(
    save(roles.root, { ...ORG, name: "Other" }, 0),
    STALE_RECORD_MESSAGE,
  );
  // A form opened before a save is stale even when it would change nothing.
  await expectRefusal(save(roles.root, ORG, 0), STALE_RECORD_MESSAGE);
  expect(await stored(roles)).toEqual(before);
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("refuses a reason over 500 characters and writes nothing", async () => {
  const roles = await seedSampleRoles();
  await expectRefusal(
    save(roles.root, ORG, 0, "x".repeat(501)),
    "Keep the reason to 500 characters.",
  );
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
});

it("shows a field rule's refusal and writes nothing", async () => {
  const roles = await seedSampleRoles();
  await expectRefusal(
    save(roles.root, { ...ORG, name: "Sky\nline" }, 0),
    "Use no control characters or line breaks.",
  );
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
});

// Escapes only: the source guard refuses raw bidi characters.
it("refuses a name with hidden reading-direction characters and writes nothing", async () => {
  const roles = await seedSampleRoles();
  await expectRefusal(
    save(roles.root, { ...ORG, name: "Acme \u202Eriaper Air" }, 0),
    "Remove the hidden characters, such as reading-direction marks.",
  );
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
});

it("writes one organization.updated row with only the changed fields", async () => {
  const roles = await seedSampleRoles();
  await save(roles.root, ORG, 0);
  await save(roles.root, { ...ORG, shortName: "Skyline" }, 1, REASON);
  const { audit } = await stored(roles);
  expect(audit).toHaveLength(2);
  for (const row of audit) {
    expect(row.action).toBe("organization.updated");
    expect(row.actorId).toBe(roles.ids.root);
    expect(row.programUuid).toBeUndefined();
  }
  expect(JSON.parse(audit[1].after!)).toEqual(ORG);
  expect(audit[1].before).toBe("{}");
  expect(audit[0].reason).toBe(REASON);
  expect(JSON.parse(audit[0].before!)).toEqual({});
  expect(JSON.parse(audit[0].after!)).toEqual({ shortName: "Skyline" });
});

it("writes nothing for a save that changes nothing", async () => {
  const roles = await seedSampleRoles();
  await save(roles.root, ORG, 0);
  const before = await stored(roles);
  expect(await save(roles.root, ORG, 1)).toEqual({ version: 1 });
  expect(await stored(roles)).toEqual(before);
});

it("gives administrators the full record with its version, time and saver", async () => {
  const roles = await seedSampleRoles();
  expect(await roles.root.query(api.organization.get, {})).toEqual({
    organization: null,
    version: 0,
    damaged: false,
  });
  await save(roles.root, ORG, 0);
  const [row] = (await stored(roles)).versions;
  expect(await roles.root.query(api.organization.get, {})).toEqual({
    organization: ORG,
    version: 1,
    savedAt: row.savedAt,
    savedBy: "Root",
    damaged: false,
  });
});

// One organization per install: whichever Flight Program an administrator
// works in, the record is the install's own and carries no program's data.
it("reads the install's one organization, whatever program the administrator is in", async () => {
  const roles = await seedSampleRoles();
  await save(roles.root, ORG, 0);
  const elsewhere = await roles.t.run(async (ctx) => {
    const added = await addMember(ctx, "second-admin", []);
    await ctx.db.patch(added.id, {
      isAdmin: true,
      activeProgramUuid: "another-program",
    });
    return added;
  });
  const fromRoot = await roles.root.query(api.organization.get, {});
  const fromElsewhere = await roles.t
    .withIdentity(elsewhere)
    .query(api.organization.get, {});
  expect(fromElsewhere).toEqual(fromRoot);
  expect(JSON.stringify(fromRoot)).not.toContain(PROGRAM);
});

it("reports a damaged newest row, and a save against its version replaces it", async () => {
  const roles = await seedSampleRoles();
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("organization"), {
      version: 1,
      savedAt: Date.now(),
      savedBy: roles.ids.root,
      payload: "not json",
    }),
  );
  expect(await roles.root.query(api.organization.get, {})).toMatchObject({
    organization: null,
    version: 1,
    damaged: true,
  });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await roles.t.run(readOrganization)).toBeNull();
  // The key and version say which row to repair; the payload may hold a
  // contact person, so it never reaches the log.
  expect(logged).toHaveBeenCalledWith("Stored setting cannot be read.", {
    key: "organization",
    version: 1,
  });
  expect(JSON.stringify(logged.mock.calls)).not.toContain("not json");
  expect(await save(roles.root, ORG, 1)).toEqual({ version: 2 });
  expect(await roles.t.run(readOrganization)).toEqual(ORG);
});

it("reads the saved organization on the server, or null before any save", async () => {
  const roles = await seedSampleRoles();
  expect(await roles.t.run(readOrganization)).toBeNull();
  await save(roles.root, ORG, 0);
  expect(await roles.t.run(readOrganization)).toEqual(ORG);
  expect(
    (await roles.t.run((ctx) => latestVersion(ctx, "organization")))?.version,
  ).toBe(1);
});

it("gives mail the saved organization's name, or null before any save", async () => {
  const roles = await seedSampleRoles();
  const name = () =>
    roles.t.query(internal.installProfile.organizationName, {});
  expect(await name()).toBeNull();
  await save(roles.root, ORG, 0);
  expect(await name()).toBe("Skyline Aviation");
});
