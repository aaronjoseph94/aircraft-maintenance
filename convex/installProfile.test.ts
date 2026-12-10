/**
 * Responsibility: Pins what installProfile.get serves: the same profile to
 *   every role, owner and board views and an account in no group included,
 *   with exactly the listed fields and nothing of who saved a setting or
 *   why outside the records time zone's change list, nor of the
 *   organization's contact person or a legal text's text;
 *   defaults in place of a damaged stored setting; nothing without an
 *   active session.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/installProfile.ts, convex/settingVersions.ts,
 *   convex/alerts.ts (a checkContext query), src/domain (branding,
 *   flightTypes, legalTexts, organization, settingVersions),
 *   tests/fixtures/sampleRoles.ts.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { appendVersion } from "./settingVersions";
import {
  brandingStateSchema,
  DEFAULT_BRANDING,
  type BrandingState,
} from "../src/domain/branding";
import {
  applyFlightTypeCommand,
  DEFAULT_FLIGHT_TYPES,
  flightTypeListSchema,
} from "../src/domain/flightTypes";
import { legalTextPayloadSchema } from "../src/domain/legalTexts";
import {
  organizationIdentity,
  organizationSchema,
} from "../src/domain/organization";
import { SETTING_KEYS, settingTable } from "../src/domain/settingVersions";
import {
  addMember,
  PROGRAM,
  seedSampleRoles,
} from "../tests/fixtures/sampleRoles";

const REASON = "REASON-SENTINEL";
const CONTACT = {
  contactName: "CONTACT-NAME-SENTINEL",
  email: "contact-sentinel@example.test",
  phone: "316 555 0199",
};
const ORGANIZATION = organizationSchema.parse({
  name: "Skyline Aviation",
  certificateNumber: "SKY123",
  address: { street: "1 Hangar Way", city: "Wichita", ...CONTACT },
});
const BRANDING: BrandingState = {
  accent: "plum",
  logo: "0123456789abcdef",
};
const NEVER_SAVED = Object.fromEntries(SETTING_KEYS.map((key) => [key, 0]));
const LEGAL_TEXT = "LEGAL-TEXT-SENTINEL";
const DEFAULT_RECORDS = {
  timeZone: {
    zone: "America/New_York",
    source: "default",
    confirmed: false,
    damaged: false,
    changes: [],
    moreChanges: false,
  },
};
const ROLES = [
  "root",
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;

// Expect the default zone, whatever the shell exports.
beforeEach(() => vi.stubEnv("RECORDS_TIME_ZONE", ""));
afterEach(() => vi.unstubAllEnvs());

it("gives every role the same profile with exactly these fields", async () => {
  const roles = await seedSampleRoles();
  const rootId = roles.ids.root;
  const added = applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, {
    action: "add",
    label: "Banner tow",
  }).list;
  const retired = applyFlightTypeCommand(added, {
    action: "retire",
    id: "maintenance-ferry",
  });
  await roles.t.run((ctx) =>
    appendVersion(ctx, "flightType", {
      expectedVersion: 0,
      savedBy: rootId,
      reason: REASON,
      payload: retired.list,
      schema: flightTypeListSchema,
      action: retired.action,
      after: retired.after,
    }),
  );
  await roles.t.run((ctx) =>
    appendVersion(ctx, "branding", {
      expectedVersion: 0,
      savedBy: rootId,
      reason: REASON,
      payload: BRANDING,
      schema: brandingStateSchema,
      action: "branding.accent_updated",
      after: BRANDING,
    }),
  );
  await roles.t.run((ctx) =>
    appendVersion(ctx, "organization", {
      expectedVersion: 0,
      savedBy: rootId,
      reason: REASON,
      payload: ORGANIZATION,
      schema: organizationSchema,
      action: "organization.updated",
      after: ORGANIZATION,
    }),
  );
  await roles.t.run((ctx) =>
    appendVersion(ctx, "privacyNotice", {
      expectedVersion: 0,
      savedBy: rootId,
      reason: REASON,
      payload: { text: LEGAL_TEXT },
      schema: legalTextPayloadSchema,
      action: "privacyNotice.published",
    }),
  );
  const published = await roles.t.query(api.legalTexts.published, {
    kind: "privacyNotice",
  });
  // The fixture's owner is a real reduced view, and its retired board member holds a
  // retired board group, which gives no program: a program query refuses
  // each.
  await expect(
    roles.owner.query(api.alerts.readKeys, { programUuid: PROGRAM }),
  ).rejects.toThrow("Aircraft owner access is read-only.");
  await expect(
    roles.retiredBoard.query(api.alerts.readKeys, { programUuid: PROGRAM }),
  ).rejects.toThrow("Flight Program permission denied.");
  const inNoGroup = await roles.t.run((ctx) => addMember(ctx, "none", []));
  const callers = [
    ...ROLES.map((name) => roles[name]),
    roles.t.withIdentity(inNoGroup),
  ];
  const rootProfile = await roles.root.query(api.installProfile.get, {});
  expect(rootProfile).toEqual({
    branding: BRANDING,
    flightTypes: retired.list,
    gettingStarted: { hidden: false },
    legal: {
      privacyNotice: { version: 1, savedAt: published!.savedAt },
      termsOfUse: null,
    },
    organization: organizationIdentity(ORGANIZATION),
    records: DEFAULT_RECORDS,
    versions: {
      ...NEVER_SAVED,
      branding: 1,
      flightType: 1,
      organization: 1,
      privacyNotice: 1,
    },
  });
  // What each field may show: flightTypes and versions, values only;
  // gettingStarted, whether the list is hidden;
  // branding, its accent id and image versions; organization, its identity
  // and postal lines, never its contact person; legal, each text's version
  // and date only, never the text; records, the zone in force, its source,
  // confirmation and damage, and the zone's changes with each saver's name
  // and reason, never a user id (its keys are pinned in
  // convex/recordsSettings.test.ts).
  for (const caller of callers) {
    const profile = await caller.query(api.installProfile.get, {});
    expect(profile).toEqual(rootProfile);
    expect(Object.keys(profile!).sort()).toEqual([
      "branding",
      "flightTypes",
      "gettingStarted",
      "legal",
      "organization",
      "records",
      "versions",
    ]);
    expect(Object.keys(profile!.legal.privacyNotice!).sort()).toEqual([
      "savedAt",
      "version",
    ]);
    const text = JSON.stringify(profile);
    for (const hidden of [
      rootId,
      REASON,
      LEGAL_TEXT,
      ...Object.values(CONTACT),
    ])
      expect(text).not.toContain(hidden);
  }
});

// The device orders profiles by arrival and trusts one a snapshot carries
// (the demo's), so the server's snapshot must never bring its own.
it("leaves the profile out of every role's workspace snapshot", async () => {
  const roles = await seedSampleRoles();
  for (const name of ROLES) {
    const snapshot = await roles[name].query(api.operations.snapshot, {});
    expect(snapshot).not.toBeNull();
    expect(snapshot).not.toHaveProperty("installProfile");
  }
});

it("gives every role the default flight types when the stored list is damaged", async () => {
  const roles = await seedSampleRoles();
  // A row no save could write now: appendVersion parses every payload.
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("flightType"), {
      version: 1,
      savedAt: Date.now(),
      savedBy: roles.ids.root,
      payload: JSON.stringify({ types: [], defaultId: "private-91" }),
    }),
  );
  for (const name of ROLES)
    expect(await roles[name].query(api.installProfile.get, {})).toEqual({
      branding: DEFAULT_BRANDING,
      flightTypes: DEFAULT_FLIGHT_TYPES,
      gettingStarted: { hidden: false },
      legal: { privacyNotice: null, termsOfUse: null },
      organization: null,
      records: DEFAULT_RECORDS,
      versions: { ...NEVER_SAVED, flightType: 1 },
    });
});

it("answers null without an active session", async () => {
  const roles = await seedSampleRoles();
  expect(await roles.t.query(api.installProfile.get, {})).toBeNull();
  await roles.t.run((ctx) => ctx.db.patch(roles.ids.pilot, { active: false }));
  expect(await roles.pilot.query(api.installProfile.get, {})).toBeNull();
});
