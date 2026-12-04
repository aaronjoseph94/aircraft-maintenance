/**
 * Responsibility: Pins how a records time zone change is planned, how
 *   setting versions read as a list of changes and as the profile's zone
 *   view, the profile readers, and the zone note lines exports print in
 *   CSVs and page footers.
 * Layer: Test. vitest; never shipped.
 * Dependencies: src/domain (model, recordsSettings, recordsTimeZone,
 *   rejection, settingVersions), src/data/demo.ts (seed),
 *   tests/fixtures (recordsSettings, organizationMaximums).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import { MAX_NAME } from "../../tests/fixtures/organizationMaximums";
import { localDate } from "./model";
import {
  footerZoneNote,
  MAX_LISTED_SETTING_CHANGES,
  planTimeZoneChange,
  recordsOf,
  recordsSettingsOf,
  recordsTodayOf,
  recordsZoneOf,
  settingChanges,
  settingChangeWords,
  statusesAsOfLine,
  pageFooterNoteLines,
  timeZoneCsvNoteLines,
  type LineFit,
  type SettingRow,
} from "./recordsSettings";
import { zoneLabel } from "./recordsTimeZone";
import { Rejection } from "./rejection";
import type { SettingVersion } from "./settingVersions";

const CHICAGO = "America/Chicago";
const NEW_YORK = "America/New_York";
const input = (timeZone: string, reason = "Base moved to Texas") => ({
  timeZone,
  reason,
  version: 3,
});

describe("planTimeZoneChange", () => {
  it("refuses the same zone once confirmed", () => {
    const plan = () =>
      planTimeZoneChange({ zone: CHICAGO, confirmed: true }, input(CHICAGO));
    expect(plan).toThrow(Rejection);
    expect(plan).toThrow("The records time zone is already America/Chicago.");
  });

  it("confirms the same zone while unconfirmed", () => {
    expect(
      planTimeZoneChange({ zone: CHICAGO, confirmed: false }, input(CHICAGO)),
    ).toEqual({
      action: "recordsTimeZone.confirmed",
      reason: "Base moved to Texas",
      payload: {
        timeZone: CHICAGO,
        confirmed: true,
        previousTimeZone: CHICAGO,
      },
    });
  });

  it("changes to another zone, recording the one it replaces", () => {
    expect(
      planTimeZoneChange(
        { zone: "US/Central", confirmed: true },
        input(` ${CHICAGO} `, "  Moved  "),
      ),
    ).toEqual({
      action: "recordsTimeZone.changed",
      reason: "Moved",
      payload: {
        timeZone: CHICAGO,
        confirmed: true,
        previousTimeZone: "US/Central",
      },
    });
  });

  it("refuses a blank reason and a name that is not a listed zone", () => {
    const current = { zone: NEW_YORK, confirmed: false };
    expect(() => planTimeZoneChange(current, input(CHICAGO, "  "))).toThrow(
      "Enter the reason for the change.",
    );
    for (const name of ["US/Central", "america/chicago", "+05:00", "EST"])
      expect(() => planTimeZoneChange(current, input(name))).toThrow(
        "Choose a time zone from the list.",
      );
  });

  it("keeps a reason of 500 characters and refuses a longer one", () => {
    const current = { zone: NEW_YORK, confirmed: false };
    const reason = "r".repeat(500);
    expect(planTimeZoneChange(current, input(CHICAGO, reason)).reason).toBe(
      reason,
    );
    expect(() =>
      planTimeZoneChange(current, input(CHICAGO, reason + "r")),
    ).toThrow("Reason for the change can be at most 500 characters.");
  });
});

describe("settingChanges", () => {
  const names: Record<string, string> = { u1: "Jordan Lee", u2: "Alex Morgan" };
  const nameOf = (id: string) => names[id] ?? "Unknown";

  it("names each change's kind, zones and saver, newest first", () => {
    const rows: SettingRow[] = [
      row(3, "u1", CHICAGO, NEW_YORK, "Base moved to Texas"),
      row(2, "u2", NEW_YORK, NEW_YORK, "Our base keeps New York time."),
      row(1, "system", NEW_YORK, undefined, "Adopted the default."),
    ];
    expect(settingChanges(rows, nameOf)).toEqual({
      moreChanges: false,
      changes: [
        {
          kind: "changed",
          from: NEW_YORK,
          to: CHICAGO,
          at: 3,
          by: "Jordan Lee",
          reason: "Base moved to Texas",
        },
        {
          kind: "confirmed",
          to: NEW_YORK,
          at: 2,
          by: "Alex Morgan",
          reason: "Our base keeps New York time.",
        },
        {
          kind: "adopted",
          to: NEW_YORK,
          at: 1,
          by: "the system",
          reason: "Adopted the default.",
        },
      ],
    });
  });

  it("lists at most 100 changes and says when there are more", () => {
    const rows = Array.from(
      { length: MAX_LISTED_SETTING_CHANGES + 1 },
      (_, i) => row(1000 - i, "u1", `Zone/${i}`, `Zone/${i + 1}`, "Moved"),
    );
    const listed = settingChanges(rows, nameOf);
    expect(listed.changes).toHaveLength(100);
    expect(listed.moreChanges).toBe(true);
    expect(listed.changes[0]).toMatchObject({ at: 1000, to: "Zone/0" });
    expect(listed.changes[99]).toMatchObject({ at: 901, to: "Zone/99" });
    expect(settingChanges(rows.slice(0, 100), nameOf).moreChanges).toBe(false);
  });

  it("reads a version saved without a reason as an empty reason", () => {
    const [change] = settingChanges(
      [{ savedAt: 5, savedBy: "u1", value: CHICAGO, previous: NEW_YORK }],
      nameOf,
    ).changes;
    expect(change.reason).toBe("");
  });
});

function row(
  savedAt: number,
  savedBy: string,
  value: string,
  previous: string | undefined,
  reason: string,
): SettingRow {
  return { savedAt, savedBy, value, previous, reason };
}

function zoneRow(
  version: number,
  payload: unknown,
  savedBy = "u1",
  reason = `reason ${version}`,
): SettingVersion {
  const savedAt = Date.UTC(2026, 10, version, 9, 2);
  return {
    version,
    savedAt,
    savedBy,
    reason,
    payload: JSON.stringify(payload),
  };
}

const ADOPTED = zoneRow(
  1,
  { timeZone: NEW_YORK, confirmed: false },
  "system",
  "Adopted the default; RECORDS_TIME_ZONE was not set.",
);
const CHANGED = zoneRow(2, {
  timeZone: CHICAGO,
  confirmed: true,
  previousTimeZone: NEW_YORK,
});

describe("recordsSettingsOf", () => {
  const names = { u1: "Jordan Lee" };

  it("reports the default zone, unconfirmed, before any version", () => {
    expect(recordsSettingsOf({}, names)).toEqual({
      timeZone: {
        zone: NEW_YORK,
        source: "default",
        confirmed: false,
        damaged: false,
        changes: [],
        moreChanges: false,
      },
    });
  });

  it("reads the newest version and lists every change by name", () => {
    const view = recordsSettingsOf(
      { recordsTimeZone: [CHANGED, ADOPTED] },
      names,
    ).timeZone;
    expect(view).toMatchObject({
      zone: CHICAGO,
      source: "stored",
      confirmed: true,
      damaged: false,
      moreChanges: false,
    });
    expect(view.changes).toEqual([
      {
        kind: "changed",
        from: NEW_YORK,
        to: CHICAGO,
        at: CHANGED.savedAt,
        by: "Jordan Lee",
        reason: "reason 2",
      },
      {
        kind: "adopted",
        to: NEW_YORK,
        at: ADOPTED.savedAt,
        by: "the system",
        reason: ADOPTED.reason,
      },
    ]);
  });

  it("names a saver it has no name for without their id", () => {
    const view = recordsSettingsOf({ recordsTimeZone: [CHANGED] }, {});
    expect(view.timeZone.changes[0].by).toBe("Unknown user");
    const inherited = recordsSettingsOf(
      { recordsTimeZone: [zoneRow(2, CHANGED_PAYLOAD, "constructor")] },
      {},
    );
    expect(inherited.timeZone.changes[0].by).toBe("Unknown user");
  });

  it("falls back to the default for a damaged newest version, never showing its payload", () => {
    const damaged = { ...zoneRow(3, null), payload: '{"timeZone":"SECRET' };
    const view = recordsSettingsOf(
      { recordsTimeZone: [damaged, CHANGED, ADOPTED] },
      names,
    ).timeZone;
    expect(view).toMatchObject({
      zone: NEW_YORK,
      source: "default",
      confirmed: false,
      damaged: true,
    });
    expect(view.changes.map((c) => c.to)).toEqual([CHICAGO, NEW_YORK]);
    expect(JSON.stringify(view)).not.toContain("SECRET");
  });

  it("says earlier changes exist when it reads more versions than it lists", () => {
    const rows = Array.from(
      { length: MAX_LISTED_SETTING_CHANGES + 1 },
      (_, i) => zoneRow(101 - i, CHANGED_PAYLOAD),
    );
    const view = recordsSettingsOf({ recordsTimeZone: rows }, names).timeZone;
    expect(view.changes).toHaveLength(MAX_LISTED_SETTING_CHANGES);
    expect(view.moreChanges).toBe(true);
  });
});

const CHANGED_PAYLOAD = {
  timeZone: CHICAGO,
  confirmed: true,
  previousTimeZone: NEW_YORK,
};

describe("profile readers", () => {
  const records = recordsSettingsOf(
    { recordsTimeZone: [CHANGED, ADOPTED] },
    { u1: "Jordan Lee" },
  );

  it("reads the records settings and zone from a profile", () => {
    const s = withRecords(demoSnapshot(), records);
    expect(recordsOf(s)).toEqual(records);
    expect(recordsZoneOf(s)).toBe(CHICAGO);
  });

  it("reads nothing from a profile cached by an older release or malformed", () => {
    expect(recordsOf({})).toBeUndefined();
    expect(recordsOf({ installProfile: {} })).toBeUndefined();
    const malformed = {
      timeZone: { ...records.timeZone, zone: "Nowhere/Special" },
    };
    expect(
      recordsOf({ installProfile: { records: malformed } }),
    ).toBeUndefined();
    expect(recordsZoneOf({})).toBeUndefined();
  });

  it("counts today in the records zone, or on the device without a profile", () => {
    // 23:30 on 31 December in Chicago is already 1 January in UTC.
    const at = Date.UTC(2027, 0, 1, 5, 30);
    expect(recordsTodayOf({ installProfile: { records } }, at)).toBe(
      "2026-12-31",
    );
    expect(recordsTodayOf({}, at)).toBe(localDate(at));
  });
});

describe("pageFooterNoteLines", () => {
  const rows = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      zoneRow(count - i, {
        timeZone: i % 2 ? NEW_YORK : CHICAGO,
        confirmed: true,
        previousTimeZone: i % 2 ? CHICAGO : NEW_YORK,
      }),
    );
  const header = `Records time zone: ${zoneLabel(CHICAGO)}`;
  // Cuts every whole line to 20 characters, never a name, and never wraps.
  const cut: LineFit = {
    width: Infinity,
    measure: () => 0,
    cut: (text, room) => (room === undefined ? `${text.slice(0, 20)}…` : text),
  };

  it("cuts each listed change to one line, then says where the rest are", () => {
    const records = recordsSettingsOf({ recordsTimeZone: rows(5) }, {});
    expect(pageFooterNoteLines(records, 3, cut)).toEqual([
      header,
      "2026-11-05 09:02 UTC…",
      "2026-11-04 09:02 UTC…",
      "2026-11-03 09:02 UTC…",
      "…and 2 earlier. All, with full reasons, are in records-time-zone.csv in the records package.",
    ]);
  });

  it("says where the full reasons are when every change is listed", () => {
    const records = recordsSettingsOf({ recordsTimeZone: rows(2) }, {});
    expect(pageFooterNoteLines(records, 3, cut).at(-1)).toBe(
      "Full reasons are in records-time-zone.csv in the records package.",
    );
    expect(pageFooterNoteLines(recordsSettingsOf({}, {}), 3, cut)).toEqual([
      `Records time zone: ${zoneLabel(NEW_YORK)} (unconfirmed)`,
    ]);
  });

  it("counts the changes it lists none of, and points to the change log", () => {
    const records = recordsSettingsOf({ recordsTimeZone: rows(101) }, {});
    expect(pageFooterNoteLines(records, 0)).toEqual([
      header,
      "100 changes are listed in records-time-zone.csv in the records package.",
      "Earlier changes are in the change log.",
    ]);
    const one = recordsSettingsOf({ recordsTimeZone: rows(1) }, {});
    expect(pageFooterNoteLines(one, 0)[1]).toBe(
      "1 change is listed in records-time-zone.csv in the records package.",
    );
  });

  // A footer measured in characters: every character is one unit wide.
  const charFit = (width: number): LineFit => ({
    width,
    measure: (text) => text.length,
    cut: (text, room = width) =>
      text.length <= room ? text : `${text.slice(0, room - 1)}…`,
  });
  const second = MAX_RECORDS.timeZone.changes[1];
  // "2026-11-29 23:59 UTC from … to Australia/Eucla by ", 79 characters.
  const head = pageFooterNoteLines(MAX_RECORDS, 3)[2].split(MAX_NAME)[0];
  const linesBy = (fit: LineFit, by = MAX_NAME, reason = second.reason) => {
    const timeZone = {
      ...MAX_RECORDS.timeZone,
      changes: [{ ...second, by, reason }],
    };
    return pageFooterNoteLines({ timeZone }, 3, fit).slice(1, -2);
  };

  it("caps a saver's name at a fifth of a wide line", () => {
    expect(head).toHaveLength(79);
    expect(linesBy(charFit(200))).toEqual([
      `${head}${MAX_NAME.slice(0, 39)}…; reason: ${second.reason.slice(0, 200 - 79 - 40 - 10 - 1)}…`,
    ]);
  });

  it("gives the name only the room the reason's 12-letter reserve leaves", () => {
    // 118 - 79 - "; reason: " - 12 leaves the name 17.
    expect(linesBy(charFit(118))).toEqual([
      `${head}${MAX_NAME.slice(0, 16)}…; reason: ${second.reason.slice(0, 11)}…`,
    ]);
  });

  it("puts the reason on its own indented line when the name would get under 3 letters and …", () => {
    // 104 - 79 - "; reason: " - 12 leaves the name 3, under "nnn…".
    expect(linesBy(charFit(104))).toEqual([
      `${head}${MAX_NAME.slice(0, 24)}…`,
      `    ${second.reason.slice(0, 99)}…`,
    ]);
  });

  it("counts a wrapped change's two lines in the footer's change lines", () => {
    const lines = pageFooterNoteLines(MAX_RECORDS, 3, charFit(96));
    expect(lines).toHaveLength(1 + 2 + 2);
    expect(lines[3]).toBe(
      "…and 99 earlier. All, with full reasons, are in records-time-zone.csv in the records package.",
    );
  });

  it("cuts a change with no reason as one line, its name capped at a fifth", () => {
    expect(linesBy(charFit(200), MAX_NAME, "")).toEqual([
      `${head}${MAX_NAME.slice(0, 39)}…`,
    ]);
    expect(linesBy(charFit(200), "Ann Lee")).toEqual([
      `${head}Ann Lee; reason: ${second.reason.slice(0, 200 - 79 - 7 - 10 - 1)}…`,
    ]);
  });

  it("keeps every name and reason whole without a fit", () => {
    expect(pageFooterNoteLines(MAX_RECORDS, 1)[1]).toContain(
      ` by ${MAX_RECORDS.timeZone.changes[0].by}; reason: `,
    );
  });

  // A Hebrew name and a Hebrew reason joined by ": " alone print as one
  // right-to-left run; a Latin word between them keeps them apart.
  it("joins a Hebrew-ending name and a Hebrew-starting reason with a Latin word", () => {
    const name = "Ann \u05D0\u05D1\u05D2";
    const reason = "\u05D3\u05D4\u05D5 moved";
    expect(linesBy(charFit(200), name, reason)).toEqual([
      `${head}${name}; reason: ${reason}`,
    ]);
  });

  it("keeps a Hebrew reason's own colon as it was written", () => {
    const reason = "\u05E1\u05D9\u05D1\u05D4: \u05EA\u05D9\u05E7\u05D5\u05DF";
    expect(linesBy(charFit(200), "Ann Lee", reason)).toEqual([
      `${head}Ann Lee; reason: ${reason}`,
    ]);
  });

  it("says the zone is not yet known without a profile", () => {
    expect(pageFooterNoteLines(undefined, 3, cut)).toEqual([
      "Records time zone: not yet known on this device",
    ]);
  });
});

describe("timeZoneCsvNoteLines", () => {
  const changes = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      zoneRow(count - i, {
        timeZone: i % 2 ? NEW_YORK : CHICAGO,
        confirmed: true,
        previousTimeZone: i % 2 ? CHICAGO : NEW_YORK,
      }),
    );
  const header = `Records time zone: ${zoneLabel(CHICAGO)}`;

  it("drops hidden characters a saver's name or reason holds", () => {
    const records = recordsSettingsOf({ recordsTimeZone: [CHANGED] }, {});
    const [change] = records.timeZone.changes;
    const lines = timeZoneCsvNoteLines({
      timeZone: {
        ...records.timeZone,
        changes: [
          { ...change, by: "Jor\u202Edan", reason: "Base\u2066 moved\u200F" },
        ],
      },
    });
    expect(lines[1]).toMatch(/by Jordan; reason: Base moved$/);
  });

  it("says the zone is not yet known without a profile", () => {
    expect(timeZoneCsvNoteLines(undefined)).toEqual([
      "Records time zone: not yet known on this device",
    ]);
  });

  it("writes the zone, then each change from one zone to the other, in words", () => {
    const records = recordsSettingsOf(
      { recordsTimeZone: [CHANGED, ADOPTED] },
      { u1: "Jordan Lee" },
    );
    const lines = timeZoneCsvNoteLines(records);
    expect(lines).toEqual([
      header,
      "2026-11-02 09:02 UTC from America/New_York to America/Chicago by Jordan Lee; reason: reason 2",
      "2026-11-01 09:02 UTC adopted America/New_York by the system; reason: Adopted the default; RECORDS_TIME_ZONE was not set.",
    ]);
    for (const line of lines) expect(line).not.toContain("→");
  });

  it("writes a confirmation and marks an unconfirmed zone", () => {
    const confirmed = zoneRow(2, {
      timeZone: NEW_YORK,
      confirmed: true,
      previousTimeZone: NEW_YORK,
    });
    const lines = timeZoneCsvNoteLines(
      recordsSettingsOf({ recordsTimeZone: [confirmed] }, { u1: "Alex" }),
    );
    expect(lines[1]).toBe(
      "2026-11-02 09:02 UTC confirmed America/New_York by Alex; reason: reason 2",
    );
    expect(timeZoneCsvNoteLines(recordsSettingsOf({}, {}))).toEqual([
      `Records time zone: ${zoneLabel(NEW_YORK)} (unconfirmed)`,
    ]);
  });

  // R79: a CSV lists every change the profile holds, as records-time-zone.csv
  // does, never a page footer's few.
  it("lists every change the profile holds, newest first, then points to the change log", () => {
    const records = recordsSettingsOf({ recordsTimeZone: changes(101) }, {});
    const lines = timeZoneCsvNoteLines(records);
    expect(lines).toHaveLength(1 + MAX_LISTED_SETTING_CHANGES + 1);
    const dates = lines.slice(1, -1).map((line) => line.slice(0, 16));
    expect(dates).toEqual([...dates].sort().reverse());
    expect(lines.at(-1)).toBe("Earlier changes are in the change log.");
  });

  it("counts the changes past the listed limit in a profile that holds more", () => {
    const records = recordsSettingsOf({ recordsTimeZone: changes(2) }, {});
    const [first] = records.timeZone.changes;
    const many = Array.from(
      { length: MAX_LISTED_SETTING_CHANGES + 2 },
      () => first,
    );
    const lines = timeZoneCsvNoteLines({
      timeZone: { ...records.timeZone, changes: many },
    });
    expect(lines).toHaveLength(1 + MAX_LISTED_SETTING_CHANGES + 1);
    expect(lines.at(-1)).toBe("…and 2 earlier, listed in About these records.");
  });
});

describe("footerZoneNote", () => {
  it("is the compact footer note on one line: zone, count and the CSV", () => {
    const records = recordsSettingsOf({ recordsTimeZone: [CHANGED] }, {});
    expect(footerZoneNote({ installProfile: { records } })).toBe(
      pageFooterNoteLines(records, 0).join(" "),
    );
    expect(footerZoneNote({})).toBe(
      "Records time zone: not yet known on this device",
    );
  });
});

describe("statusesAsOfLine", () => {
  it("names the records zone the statuses were judged in", () => {
    const records = recordsSettingsOf({ recordsTimeZone: [CHANGED] }, {});
    expect(statusesAsOfLine("2026-12-01", records)).toBe(
      "Statuses as of 2026-12-01, Central Time (America/Chicago)",
    );
  });

  it("marks a zone no one has confirmed, as the zone line does", () => {
    const records = recordsSettingsOf({}, {});
    expect(statusesAsOfLine("2026-12-01", records)).toBe(
      "Statuses as of 2026-12-01, Eastern Time (America/New_York) (unconfirmed)",
    );
  });

  it("says the device's calendar was used without a profile", () => {
    expect(statusesAsOfLine("2026-12-01", undefined)).toBe(
      "Statuses as of 2026-12-01 on this device's calendar",
    );
  });
});

describe("settingChangeWords", () => {
  const change = { at: 0, by: "Jordan Lee", reason: "" };
  it("words each kind of change without an arrow", () => {
    expect(
      settingChangeWords({
        ...change,
        kind: "changed",
        from: NEW_YORK,
        to: CHICAGO,
      }),
    ).toBe("from America/New_York to America/Chicago");
    expect(
      settingChangeWords({ ...change, kind: "changed", to: CHICAGO }),
    ).toBe("changed to America/Chicago");
    expect(
      settingChangeWords({ ...change, kind: "adopted", to: NEW_YORK }),
    ).toBe("adopted America/New_York");
    expect(
      settingChangeWords({ ...change, kind: "confirmed", to: NEW_YORK }),
    ).toBe("confirmed America/New_York");
  });
});
