/**
 * Responsibility: Pins the Getting started rules: eight items in a fixed
 *   order, each done only when its own fact passes, unknown facts never
 *   done, demo-only items unavailable, backups waiting, the progress count,
 *   the first aircraft judged in the active Flight Program, and whether the
 *   list is hidden.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/gettingStarted.ts, src/data/demo.ts,
 *   ./aircraftSetup, ./airworthiness, ./components, ./emailSettings, ./model,
 *   ./offsiteBackups, ./settingVersions.
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { setupStatus } from "./aircraftSetup";
import { blankAD } from "./airworthiness";
import { componentSchema } from "./components";
import { EMAIL_KEY_UNREADABLE } from "./emailSettings";
import {
  firstAircraftFact,
  GETTING_STARTED_KEYS,
  gettingStartedFrom,
  gettingStartedHidden,
  gettingStartedItems,
  gettingStartedProgress,
  type GettingStartedFacts,
  type GettingStartedItem,
  type GettingStartedKey,
} from "./gettingStarted";
import { OFFSITE_STALE_AFTER_MS } from "./offsiteBackups";
import type { Snapshot } from "./model";
import type { SettingVersion } from "./settingVersions";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const HOUR = 3_600_000;

const ALL_DONE: GettingStartedFacts = {
  organization: { done: true, name: "Skyline Aviation" },
  recordsDefaults: { timeZone: "America/Chicago", timeZoneConfirmed: true },
  email: { source: "app", lastTestAccepted: true },
  legal: { privacyNotice: true, termsOfUse: true },
  programCount: 2,
  peopleAssigned: true,
  firstAircraft: {
    programName: "Flight School",
    registration: "N123AB",
    complete: true,
  },
  latestOffsiteCopy: { completedAt: NOW - HOUR },
  hidden: false,
  version: 0,
};

const ALL_UNKNOWN: GettingStartedFacts = {
  organization: undefined,
  recordsDefaults: undefined,
  email: undefined,
  legal: undefined,
  programCount: undefined,
  peopleAssigned: undefined,
  firstAircraft: undefined,
  latestOffsiteCopy: undefined,
  hidden: false,
  version: 0,
};

// The demo's facts: no email, legal texts or backups in a browser-only
// install.
const DEMO_LIKE: GettingStartedFacts = {
  ...ALL_DONE,
  recordsDefaults: { timeZone: "America/New_York", timeZoneConfirmed: false },
  peopleAssigned: false,
  email: "unavailable",
  legal: "unavailable",
  latestOffsiteCopy: "unavailable",
};

// Each item's fact set to one that fails its check.
const FAILING: Record<GettingStartedKey, Partial<GettingStartedFacts>> = {
  organization: { organization: { done: false, name: "Skyline Aviation" } },
  recordsDefaults: {
    recordsDefaults: { timeZone: "America/Chicago", timeZoneConfirmed: false },
  },
  email: { email: { source: "app", lastTestAccepted: false } },
  privacyAndTerms: { legal: { privacyNotice: true, termsOfUse: false } },
  firstProgram: { programCount: 0 },
  people: { peopleAssigned: false },
  firstAircraft: {
    firstAircraft: {
      programName: "Flight School",
      registration: "N123AB",
      complete: false,
    },
  },
  offsiteBackups: { latestOffsiteCopy: null },
};

function items(facts: GettingStartedFacts): GettingStartedItem[] {
  return gettingStartedItems(facts, NOW);
}

function item(
  facts: GettingStartedFacts,
  key: GettingStartedKey,
): GettingStartedItem {
  const found = items(facts).find((i) => i.key === key);
  if (!found) throw new Error(`No ${key} item.`);
  return found;
}

// Gives an aircraft an installed component and a decided AD, the two steps
// the demo's aircraft lack.
function completeSetup(s: Snapshot, aircraftUuid: string): void {
  const ad = blankAD(aircraftUuid);
  ad.applicability = "Not applicable";
  s.airworthiness = [ad];
  s.management = [
    componentSchema.parse({
      uuid: "pump",
      kind: "component",
      version: 1,
      aircraftUuid,
      componentType: "Pump",
      partNumber: "PN",
      serial: "SN1",
      manufacturer: "",
      notes: "",
      trackTime: true,
      trackCycles: true,
      trackCalendar: true,
      installed: true,
      installedDate: "2026-01-01",
      installedSeconds: 0,
      installedCycles: 0,
      timeSinceNew: 0,
      timeSinceOverhaul: null,
      timeSinceRepair: null,
      cyclesSinceNew: 0,
      serviceDaysBase: 0,
    }),
  ];
}

function row(payload: string): SettingVersion {
  return { version: 2, savedAt: 1, savedBy: "user", payload };
}

describe("gettingStartedItems", () => {
  it("lists the eight items in a fixed order, with their labels and links", () => {
    expect(
      items(ALL_DONE).map(({ key, label, href }) => [key, label, href]),
    ).toEqual([
      [
        "organization",
        "Organization details",
        "/settings#organization-details",
      ],
      ["recordsDefaults", "Records time zone", "/settings#records-time-zone"],
      ["email", "Email sending", "/settings#email-sending"],
      [
        "privacyAndTerms",
        "Privacy notice and terms of use",
        "/settings#privacy-and-terms",
      ],
      ["firstProgram", "First Flight Program", "/programs"],
      ["people", "People and permission groups", "/admin"],
      ["firstAircraft", "First aircraft", "/aircraft/setup"],
      ["offsiteBackups", "Off-site backups", "/settings#offsite-backups"],
    ]);
    expect(items(ALL_DONE).map((i) => i.key)).toEqual([
      ...GETTING_STARTED_KEYS,
    ]);
  });

  it.each(GETTING_STARTED_KEYS)(
    "marks %s done only when its own fact passes",
    (key) => {
      expect(item(ALL_DONE, key).state).toBe("done");
      const failing = items({ ...ALL_DONE, ...FAILING[key] });
      expect(failing.find((i) => i.key === key)?.state).not.toBe("done");
      expect(failing.filter((i) => i.state !== "done")).toHaveLength(1);
    },
  );

  it("never marks an item done from an unknown fact", () => {
    const unknown = items(ALL_UNKNOWN);
    expect(unknown.filter((i) => i.state === "done")).toEqual([]);
    for (const { state, detail } of unknown)
      expect([state, detail]).toEqual(["todo", "Not known yet"]);
  });

  it("marks the demo's missing parts unavailable, never done or open", () => {
    for (const key of ["email", "privacyAndTerms", "offsiteBackups"] as const)
      expect(item(DEMO_LIKE, key)).toMatchObject({
        state: "unavailable",
        detail: "Not part of the demo",
      });
  });

  it("does not count a time zone adopted from the deployment until it is confirmed", () => {
    expect(item(DEMO_LIKE, "recordsDefaults")).toMatchObject({
      state: "todo",
      detail: "Confirm America/New_York",
      href: "/settings#records-time-zone",
    });
    expect(item(ALL_DONE, "recordsDefaults").detail).toBe("America/Chicago");
  });

  it("does not count email from the deployment's variables, or a key whose last test was refused", () => {
    const email = (fact: GettingStartedFacts["email"]) =>
      item({ ...ALL_DONE, email: fact }, "email");
    expect(email({ source: "none", lastTestAccepted: false })).toMatchObject({
      state: "todo",
      detail: "Add your Resend key",
    });
    expect(
      email({ source: "environment", lastTestAccepted: true }),
    ).toMatchObject({
      state: "todo",
      detail: "Move the deployment's email settings here",
    });
    expect(email({ source: "app", lastTestAccepted: false })).toMatchObject({
      state: "todo",
      detail: "The last test was not accepted",
    });
  });

  it("says a saved key that cannot be read must be entered again, whatever its last test said", () => {
    const unreadable = item(
      {
        ...ALL_DONE,
        email: { source: "app", lastTestAccepted: false, keyUnreadable: true },
      },
      "email",
    );
    expect(unreadable).toMatchObject({
      state: "todo",
      detail: EMAIL_KEY_UNREADABLE,
    });
    expect(EMAIL_KEY_UNREADABLE).toBe(
      "The saved email key cannot be read. Enter it again.",
    );
  });

  it("counts privacy and terms only when both are published", () => {
    const legal = (privacyNotice: boolean, termsOfUse: boolean) =>
      item(
        { ...ALL_DONE, legal: { privacyNotice, termsOfUse } },
        "privacyAndTerms",
      );
    expect(legal(false, false)).toMatchObject({
      state: "todo",
      detail: "Publish the privacy notice and the terms of use",
    });
    expect(legal(true, false)).toMatchObject({
      state: "todo",
      detail: "Publish the terms of use",
    });
    expect(legal(false, true)).toMatchObject({
      state: "todo",
      detail: "Publish the privacy notice",
    });
    expect(legal(true, true).state).toBe("done");
  });

  it("names the organization, the programs and the people when done", () => {
    expect(item(ALL_DONE, "organization").detail).toBe("Skyline Aviation");
    expect(item(ALL_DONE, "firstProgram").detail).toBe("2 Flight Programs");
    expect(item({ ...ALL_DONE, programCount: 1 }, "firstProgram").detail).toBe(
      "1 Flight Program",
    );
    expect(
      item({ ...ALL_DONE, ...FAILING.organization }, "organization").detail,
    ).toBe("Add the name and a contact");
    expect(
      item({ ...ALL_DONE, ...FAILING.firstProgram }, "firstProgram").detail,
    ).toBe("Add a Flight Program");
    expect(item({ ...ALL_DONE, ...FAILING.people }, "people").detail).toBe(
      "Add someone to a permission group",
    );
  });

  it("names the first aircraft and the program it was judged in", () => {
    const aircraft = (fact: GettingStartedFacts["firstAircraft"]) =>
      item({ ...ALL_DONE, firstAircraft: fact }, "firstAircraft").detail;
    expect(aircraft(ALL_DONE.firstAircraft)).toBe(
      "N123AB is set up (in Flight School)",
    );
    expect(aircraft(FAILING.firstAircraft.firstAircraft)).toBe(
      "N123AB: Setup incomplete (in Flight School)",
    );
    expect(
      aircraft({
        programName: "Flight School",
        registration: null,
        complete: false,
      }),
    ).toBe("No aircraft yet in Flight School");
  });

  it("asks for a Flight Program first when there is none to hold an aircraft", () => {
    const none = { ...ALL_DONE, programCount: 0, firstAircraft: undefined };
    expect(item(none, "firstAircraft")).toMatchObject({
      state: "todo",
      detail: "Create a Flight Program first",
    });
    // With programs but no active one (the unassigned records), the
    // aircraft is still not known.
    expect(item({ ...none, programCount: 2 }, "firstAircraft").detail).toBe(
      "Not known yet",
    );
  });

  it("shows backups as waiting, never as a task, until a fresh copy exists", () => {
    const backups = (fact: GettingStartedFacts["latestOffsiteCopy"]) =>
      item({ ...ALL_DONE, latestOffsiteCopy: fact }, "offsiteBackups");
    expect(backups(null)).toMatchObject({
      state: "waiting",
      detail: "Waiting for the first copy (your vendor runs it)",
    });
    const stale = backups({ completedAt: NOW - OFFSITE_STALE_AFTER_MS - HOUR });
    expect(stale.state).toBe("waiting");
    expect(stale.detail).toMatch(/^No off-site backup for /);
    expect(backups({ completedAt: NOW - HOUR })).toMatchObject({
      state: "done",
      detail: "Last off-site backup 1 hour ago.",
    });
  });
});

it("counts progress over the items that apply, leaving out unavailable ones", () => {
  expect(gettingStartedProgress(items(DEMO_LIKE))).toEqual({ done: 3, of: 5 });
  expect(gettingStartedProgress(items(ALL_DONE))).toEqual({ done: 8, of: 8 });
  expect(gettingStartedProgress(items(ALL_UNKNOWN))).toEqual({
    done: 0,
    of: 8,
  });
});

describe("firstAircraftFact", () => {
  it("judges the first aircraft in the active program only, and names that program", () => {
    const s = demoSnapshot();
    const [first] = s.aircraft;
    expect(setupStatus(s, first.uuid).gaps).not.toEqual([]);
    expect(firstAircraftFact(s)).toEqual({
      programName: "Demo Flight Operations",
      registration: first.registration,
      complete: false,
    });
    completeSetup(s, first.uuid);
    s.aircraft = s.aircraft.map((a) => ({ ...a, programUuid: "elsewhere" }));
    expect(firstAircraftFact(s)).toEqual({
      programName: "Demo Flight Operations",
      registration: null,
      complete: false,
    });
  });

  it("counts an aircraft whose setup has no gaps, naming it", () => {
    const s = demoSnapshot();
    const [, second] = s.aircraft;
    completeSetup(s, second.uuid);
    expect(setupStatus(s, second.uuid).gaps).toEqual([]);
    expect(firstAircraftFact(s)).toEqual({
      programName: "Demo Flight Operations",
      registration: second.registration,
      complete: true,
    });
  });

  it("is not known without an active program", () => {
    const s = demoSnapshot();
    s.user = { ...s.user, activeProgramUuid: "" };
    expect(firstAircraftFact(s)).toBeUndefined();
  });
});

describe("hiding the list", () => {
  it("reads the stored choice, shown when never saved or unreadable", () => {
    expect(gettingStartedFrom({})).toEqual({ hidden: false });
    expect(
      gettingStartedFrom({ gettingStarted: [row('{"hidden":true}')] }),
    ).toEqual({ hidden: true });
    expect(gettingStartedFrom({ gettingStarted: [row("{")] })).toEqual({
      hidden: false,
    });
  });

  it("keeps the card hidden until the profile says it is shown", () => {
    expect(gettingStartedHidden({})).toBe(true);
    expect(gettingStartedHidden({ installProfile: {} })).toBe(true);
    expect(
      gettingStartedHidden({
        installProfile: { gettingStarted: { hidden: false } },
      }),
    ).toBe(false);
    expect(
      gettingStartedHidden({
        installProfile: { gettingStarted: { hidden: true } },
      }),
    ).toBe(true);
  });
});
