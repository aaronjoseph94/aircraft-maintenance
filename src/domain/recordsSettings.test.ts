/**
 * Responsibility: Pins how a records time zone change is planned and how
 *   setting versions read as a list of changes.
 * Layer: Test. vitest; never shipped.
 * Dependencies: src/domain/recordsSettings.ts, src/domain/rejection.ts.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_LISTED_SETTING_CHANGES,
  planTimeZoneChange,
  settingChanges,
  type SettingRow,
} from "./recordsSettings";
import { Rejection } from "./rejection";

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
