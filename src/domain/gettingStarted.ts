/**
 * Responsibility: Decides each Getting started item from live facts about
 *   the install, and reads whether the list is hidden.
 * Layer: Domain. Pure functions shared by the server, the browser and the
 *   demo; no I/O, no React.
 * Dependencies: zod, ./aircraftSetup, ./emailSettings,
 *   ./installProfile (type), ./legalTexts, ./model (type),
 *   ./offsiteBackups, ./programs, ./settingsAnchors, ./settingVersions.
 *
 * Nothing is ever stored as "done": each item is judged on every load from
 * its fact, and a fact not known yet is never done, so the list cannot
 * claim a setup step that did not happen.
 */
import { z } from "zod";
import { setupStatus } from "./aircraftSetup";
import { EMAIL_KEY_UNREADABLE, type EmailSource } from "./emailSettings";
import { LEGAL_KINDS, type LegalKind } from "./legalTexts";
import type { ProfileHolder } from "./installProfile";
import type { Snapshot } from "./model";
import { offsiteFreshness } from "./offsiteBackups";
import { activeProgram } from "./programs";
import { settingsHref } from "./settingsAnchors";
import {
  newestVersion,
  readPayload,
  type SettingHistory,
} from "./settingVersions";

/** The items, in the order the list shows them. */
export const GETTING_STARTED_KEYS = [
  "organization",
  "recordsDefaults",
  "email",
  "privacyAndTerms",
  "firstProgram",
  "people",
  "firstAircraft",
  "offsiteBackups",
] as const;

/** One Getting started item. */
export type GettingStartedKey = (typeof GETTING_STARTED_KEYS)[number];

/**
 * "waiting" is for a step someone else does (the vendor runs backups);
 * "unavailable" for one this install cannot do (the demo).
 */
export type GettingStartedState = "done" | "todo" | "waiting" | "unavailable";

/** One line of the list, as the card and Settings show it. */
export interface GettingStartedItem {
  key: GettingStartedKey;
  label: string;
  state: GettingStartedState;
  /** What was found, or what to do next. */
  detail: string;
  /** Where the step is done. */
  href: string;
}

/**
 * A fact about the install: its value, "unavailable" where this install
 * cannot have it (the demo), or undefined while it is not known.
 */
export type Fact<T> = T | "unavailable" | undefined;

/** Where alert email comes from and whether it works; never the key. */
export interface EmailFact {
  source: EmailSource;
  lastTestAccepted: boolean;
  keyUnreadable?: true;
}

/** The facts the server reports to system administrators. */
export interface ServerGettingStartedFacts {
  /** `done` with a name and a contact (organizationDone). */
  organization: Fact<{ done: boolean; name: string | null }>;
  /** The records time zone in force, and whether an administrator saved
   * it; one adopted from the deployment is not confirmed. */
  recordsDefaults: Fact<{ timeZone: string; timeZoneConfirmed: boolean }>;
  /** A saved key that cannot be read (as after a restore without its
   * encryption key) has `keyUnreadable` and `lastTestAccepted: false`,
   * whatever its last test said. */
  email: Fact<EmailFact>;
  /** Whether each legal text has a readable published version. */
  legal: Fact<Record<LegalKind, boolean>>;
  programCount: Fact<number>;
  /** Whether an active account holds a group in a Flight Program. */
  peopleAssigned: Fact<boolean>;
  latestOffsiteCopy: Fact<{ completedAt: number } | null>;
  /** Whether the list is hidden from the overview, for the whole install. */
  hidden: boolean;
  /** The version hiding or showing must name; 0 before any. */
  version: number;
}

/** The server's facts with the one the device's snapshot holds. */
export interface GettingStartedFacts extends ServerGettingStartedFacts {
  /** The active Flight Program's first aircraft; `registration` is null
   * while it has none. */
  firstAircraft: Fact<{
    programName: string;
    registration: string | null;
    complete: boolean;
  }>;
}

/** The stored choice to hide or show the list. */
export const gettingStartedPayloadSchema = z.object({ hidden: z.boolean() });

type Judgement = Pick<GettingStartedItem, "state" | "detail">;
type FirstAircraft = Exclude<
  GettingStartedFacts["firstAircraft"],
  "unavailable" | undefined
>;

const NOT_KNOWN = "Not known yet";
const NOT_IN_DEMO = "Not part of the demo";

const LEGAL_NAMES: Record<LegalKind, string> = {
  privacyNotice: "the privacy notice",
  termsOfUse: "the terms of use",
};

const ITEMS: Record<
  GettingStartedKey,
  {
    label: string;
    href: string;
    judge: (facts: GettingStartedFacts, now: number) => Judgement;
  }
> = {
  organization: {
    label: "Organization details",
    href: settingsHref("organization-details"),
    judge: (f) => known(f.organization, organizationState),
  },
  recordsDefaults: {
    label: "Records time zone",
    href: settingsHref("records-time-zone"),
    judge: (f) => known(f.recordsDefaults, zoneState),
  },
  email: {
    label: "Email sending",
    href: settingsHref("email-sending"),
    judge: (f) => known(f.email, emailState),
  },
  privacyAndTerms: {
    label: "Privacy notice and terms of use",
    href: settingsHref("privacy-and-terms"),
    judge: (f) => known(f.legal, legalState),
  },
  firstProgram: {
    label: "First Flight Program",
    href: "/programs",
    judge: (f) => known(f.programCount, programState),
  },
  people: {
    label: "People and permission groups",
    href: "/admin",
    judge: (f) => known(f.peopleAssigned, peopleState),
  },
  firstAircraft: {
    label: "First aircraft",
    href: "/aircraft/setup",
    judge: (f) =>
      f.firstAircraft === undefined && f.programCount === 0
        ? { state: "todo", detail: "Create a Flight Program first" }
        : known(f.firstAircraft, aircraftState),
  },
  offsiteBackups: {
    label: "Off-site backups",
    href: settingsHref("offsite-backups"),
    judge: (f, now) =>
      known(f.latestOffsiteCopy, (copy) => backupState(copy, now)),
  },
};

/**
 * The Getting started list for the install's facts.
 *
 * @param facts - The server's facts and the snapshot's first aircraft.
 * @param now - The time backups are judged at, in epoch milliseconds.
 * @returns The eight items in {@link GETTING_STARTED_KEYS} order. An
 *   undefined fact gives todo "Not known yet", an "unavailable" one gives
 *   unavailable "Not part of the demo", and only a fact that passes its
 *   check gives done. With no Flight Program, the first aircraft says
 *   "Create a Flight Program first".
 */
export function gettingStartedItems(
  facts: GettingStartedFacts,
  now: number,
): GettingStartedItem[] {
  return GETTING_STARTED_KEYS.map((key) => {
    const { label, href, judge } = ITEMS[key];
    return { key, label, href, ...judge(facts, now) };
  });
}

/**
 * How far setup has come.
 *
 * @param items - The list from {@link gettingStartedItems}.
 * @returns The done items, of those that apply: unavailable ones are left
 *   out of both counts.
 */
export function gettingStartedProgress(items: GettingStartedItem[]): {
  done: number;
  of: number;
} {
  const apply = items.filter((i) => i.state !== "unavailable");
  return {
    done: apply.filter((i) => i.state === "done").length,
    of: apply.length,
  };
}

/**
 * The first-aircraft fact, judged only in the active Flight Program, so the
 * list never counts an aircraft the administrator is not looking at.
 *
 * @param s - The device's snapshot.
 * @returns The first aircraft with no setup gaps, else the program's first
 *   aircraft, else `registration: null`; undefined with no active program
 *   (the unassigned records).
 */
export function firstAircraftFact(
  s: Snapshot,
): GettingStartedFacts["firstAircraft"] {
  const programUuid = activeProgram(s);
  const program = s.programs?.find((p) => p.uuid === programUuid);
  if (!program) return undefined;
  const aircraft = s.aircraft.filter((a) => a.programUuid === program.uuid);
  const complete = aircraft.find(
    (a) => setupStatus(s, a.uuid).gaps.length === 0,
  );
  const first = complete ?? aircraft[0];
  return {
    programName: program.name,
    registration: first?.registration ?? null,
    complete: Boolean(complete),
  };
}

/**
 * The profile's build line: whether the list is hidden.
 *
 * @param history - Each setting's newest versions.
 * @returns The newest stored choice; shown (`hidden: false`) when never
 *   saved or when the stored row cannot be read.
 */
export function gettingStartedFrom(history: SettingHistory): {
  hidden: boolean;
} {
  const read = readPayload(
    "gettingStarted",
    newestVersion(history, "gettingStarted"),
    gettingStartedPayloadSchema,
  );
  return { hidden: read.state === "read" && read.value.hidden };
}

/**
 * Whether the overview leaves the Getting started card out.
 *
 * @param s - Anything holding the device's install profile.
 * @returns The profile's choice; true with no profile, or one cached by a
 *   release without the field, so the card never shows before it is known.
 */
export function gettingStartedHidden(s: ProfileHolder): boolean {
  const cached = gettingStartedPayloadSchema.safeParse(
    s.installProfile?.gettingStarted,
  );
  return cached.success ? cached.data.hidden : true;
}

function known<T>(fact: Fact<T>, decide: (value: T) => Judgement): Judgement {
  if (fact === undefined) return { state: "todo", detail: NOT_KNOWN };
  if (fact === "unavailable")
    return { state: "unavailable", detail: NOT_IN_DEMO };
  return decide(fact);
}

function organizationState(fact: {
  done: boolean;
  name: string | null;
}): Judgement {
  return fact.done && fact.name
    ? { state: "done", detail: fact.name }
    : { state: "todo", detail: "Add the name and a contact" };
}

function zoneState(fact: {
  timeZone: string;
  timeZoneConfirmed: boolean;
}): Judgement {
  return fact.timeZoneConfirmed
    ? { state: "done", detail: fact.timeZone }
    : { state: "todo", detail: `Confirm ${fact.timeZone}` };
}

// Only a key saved in the app and accepted by Resend counts: the
// deployment's variables are read for one release only.
function emailState(fact: EmailFact): Judgement {
  if (fact.source === "none")
    return { state: "todo", detail: "Add your Resend key" };
  if (fact.source === "environment")
    return {
      state: "todo",
      detail: "Move the deployment's email settings here",
    };
  if (fact.keyUnreadable)
    return { state: "todo", detail: EMAIL_KEY_UNREADABLE };
  return fact.lastTestAccepted
    ? { state: "done", detail: "Test email accepted" }
    : { state: "todo", detail: "The last test was not accepted" };
}

function legalState(published: Record<LegalKind, boolean>): Judgement {
  const missing = LEGAL_KINDS.filter((kind) => !published[kind]).map(
    (kind) => LEGAL_NAMES[kind],
  );
  if (missing.length === 0)
    return { state: "done", detail: "Both are published" };
  return { state: "todo", detail: `Publish ${missing.join(" and ")}` };
}

function programState(count: number): Judgement {
  if (count < 1) return { state: "todo", detail: "Add a Flight Program" };
  const noun = count === 1 ? "Flight Program" : "Flight Programs";
  return { state: "done", detail: `${count} ${noun}` };
}

function peopleState(assigned: boolean): Judgement {
  return assigned
    ? { state: "done", detail: "People hold permission groups" }
    : { state: "todo", detail: "Add someone to a permission group" };
}

function aircraftState(fact: FirstAircraft): Judgement {
  const where = `(in ${fact.programName})`;
  if (fact.registration === null)
    return { state: "todo", detail: `No aircraft yet in ${fact.programName}` };
  return fact.complete
    ? { state: "done", detail: `${fact.registration} is set up ${where}` }
    : {
        state: "todo",
        detail: `${fact.registration}: Setup incomplete ${where}`,
      };
}

// The vendor runs backups for now, so an install without a fresh copy is
// waiting on the vendor, never given a task.
function backupState(
  copy: { completedAt: number } | null,
  now: number,
): Judgement {
  if (copy === null)
    return {
      state: "waiting",
      detail: "Waiting for the first copy (your vendor runs it)",
    };
  const freshness = offsiteFreshness(copy, now);
  return {
    state: freshness.status === "ok" ? "done" : "waiting",
    detail: freshness.message,
  };
}
