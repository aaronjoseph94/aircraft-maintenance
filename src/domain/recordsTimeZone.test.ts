/**
 * Responsibility: Pins the records-time-zone arithmetic: dates, midnights and
 *   hours across daylight saving, the zone rule, labels and change notes.
 * Layer: Test. vitest; never shipped.
 * Dependencies: src/domain/recordsTimeZone.ts.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_RECORDS_TIME_ZONE,
  RECOMMENDED_TIME_ZONES,
  dateInZone,
  dateShift,
  deviceOffsetNote,
  hourInZone,
  isTimeZone,
  midnightInZone,
  recordsTimeZonePayloadSchema,
  recordsTimeZoneSchema,
  currentZoneName,
  resolvedZone,
  timeZoneChoices,
  zoneLabel,
} from "./recordsTimeZone";

const at = (iso: string) => Date.parse(iso);

describe("dates and midnights", () => {
  it("gives the US Eastern date by default, not the UTC date", () => {
    const zone = DEFAULT_RECORDS_TIME_ZONE;
    expect(dateInZone(zone, at("2026-11-11T01:00:00Z"))).toBe("2026-11-10");
    expect(dateInZone(zone, at("2026-11-11T04:59:59Z"))).toBe("2026-11-10");
    expect(dateInZone(zone, at("2026-11-11T05:00:00Z"))).toBe("2026-11-11");
    expect(dateInZone(zone, at("2026-07-01T03:59:59Z"))).toBe("2026-06-30");
    expect(dateInZone(zone, at("2026-07-01T04:00:00Z"))).toBe("2026-07-01");
  });

  it("starts a New York day at the offset in force at that midnight", () => {
    const zone = "America/New_York";
    expect(midnightInZone(zone, "2026-11-01")).toBe(at("2026-11-01T04:00:00Z"));
    expect(midnightInZone(zone, "2026-11-02")).toBe(at("2026-11-02T05:00:00Z"));
    expect(midnightInZone(zone, "2026-03-08")).toBe(at("2026-03-08T05:00:00Z"));
    expect(midnightInZone(zone, "2026-03-09")).toBe(at("2026-03-09T04:00:00Z"));
  });

  it("keeps Chicago's dates across spring forward and fall back", () => {
    const zone = "America/Chicago";
    expect(midnightInZone(zone, "2027-03-14")).toBe(at("2027-03-14T06:00:00Z"));
    expect(midnightInZone(zone, "2027-03-15")).toBe(at("2027-03-15T05:00:00Z"));
    expect(midnightInZone(zone, "2026-11-01")).toBe(at("2026-11-01T05:00:00Z"));
    expect(midnightInZone(zone, "2026-11-02")).toBe(at("2026-11-02T06:00:00Z"));
    expect(hourInZone(zone, at("2027-03-14T07:30:00Z"))).toBe(1);
    // 02:00 to 03:00 is skipped.
    expect(hourInZone(zone, at("2027-03-14T08:30:00Z"))).toBe(3);
    // 01:00 to 02:00 happens twice on 1 Nov.
    expect(hourInZone(zone, at("2026-11-01T06:30:00Z"))).toBe(1);
    expect(hourInZone(zone, at("2026-11-01T07:30:00Z"))).toBe(1);
  });

  it("turns Chicago's date at its midnight, either side of a change", () => {
    const zone = "America/Chicago";
    expect(dateInZone(zone, at("2027-03-14T05:59:59Z"))).toBe("2027-03-13");
    expect(dateInZone(zone, at("2027-03-14T06:00:00Z"))).toBe("2027-03-14");
    expect(dateInZone(zone, at("2026-11-02T05:59:59Z"))).toBe("2026-11-01");
    expect(dateInZone(zone, at("2026-11-02T06:00:00Z"))).toBe("2026-11-02");
    expect(hourInZone(zone, at("2026-11-02T06:00:00Z"))).toBe(0);
  });

  it("starts a date whose midnight is skipped at its first moment", () => {
    // Cuba springs forward from 00:00 straight to 01:00 on 14 Mar 2027.
    const zone = "America/Havana";
    expect(midnightInZone(zone, "2027-03-14")).toBe(at("2027-03-14T05:00:00Z"));
    expect(dateInZone(zone, at("2027-03-14T04:59:59Z"))).toBe("2027-03-13");
    expect(dateInZone(zone, at("2027-03-14T05:00:00Z"))).toBe("2027-03-14");
    expect(hourInZone(zone, at("2027-03-14T04:59:59Z"))).toBe(23);
    expect(hourInZone(zone, at("2027-03-14T05:00:00Z"))).toBe(1);
    expect(midnightInZone(zone, "2027-03-15")).toBe(at("2027-03-15T04:00:00Z"));
  });

  it("starts a date whose midnight repeats at the first one", () => {
    // Cuba falls back from 01:00 to 00:00 on 1 Nov 2026.
    const zone = "America/Havana";
    expect(midnightInZone(zone, "2026-11-01")).toBe(at("2026-11-01T04:00:00Z"));
    expect(dateInZone(zone, at("2026-11-01T03:59:59Z"))).toBe("2026-10-31");
    expect(hourInZone(zone, at("2026-11-01T05:30:00Z"))).toBe(0);
    expect(midnightInZone(zone, "2026-11-02")).toBe(at("2026-11-02T05:00:00Z"));
  });

  it("starts a date whose midnight repeats east of UTC at the first one", () => {
    // Jordan fell back from 01:00 to 00:00 on 29 Oct 2021, at UTC+3 then +2.
    expect(midnightInZone("Asia/Amman", "2021-10-29")).toBe(
      at("2021-10-28T21:00:00Z"),
    );
  });

  it("keeps southern-hemisphere midnights across daylight saving", () => {
    // Chile springs forward from 00:00 to 01:00 on 6 Sep 2026.
    const santiago = "America/Santiago";
    expect(midnightInZone(santiago, "2026-09-06")).toBe(
      at("2026-09-06T04:00:00Z"),
    );
    expect(hourInZone(santiago, at("2026-09-06T04:00:00Z"))).toBe(1);
    expect(midnightInZone("Pacific/Auckland", "2026-09-27")).toBe(
      at("2026-09-26T12:00:00Z"),
    );
  });

  it("starts a UTC date at UTC midnight", () => {
    expect(midnightInZone("UTC", "2026-12-01")).toBe(
      at("2026-12-01T00:00:00Z"),
    );
  });

  it("turns the date at half- and three-quarter-hour offsets", () => {
    const newYear = "2026-12-31T18:30:00Z";
    expect(dateInZone("Asia/Kolkata", at("2026-12-31T18:29:59Z"))).toBe(
      "2026-12-31",
    );
    expect(dateInZone("Asia/Kolkata", at(newYear))).toBe("2027-01-01");
    expect(dateInZone("Asia/Kathmandu", at("2026-12-31T18:14:59Z"))).toBe(
      "2026-12-31",
    );
    expect(dateInZone("Asia/Kathmandu", at("2026-12-31T18:15:00Z"))).toBe(
      "2027-01-01",
    );
    expect(dateInZone("Pacific/Chatham", at("2026-12-31T10:15:00Z"))).toBe(
      "2027-01-01",
    );
  });

  it("is two dates apart across the international date line", () => {
    const moment = at("2026-12-31T10:30:00Z");
    expect([
      dateInZone("Pacific/Pago_Pago", moment),
      dateInZone("Pacific/Kiritimati", moment),
    ]).toEqual(["2026-12-30", "2027-01-01"]);
  });

  it("throws a RangeError for a zone Intl does not know", () => {
    expect(() => dateInZone("Nowhere/Special", 0)).toThrow(RangeError);
  });
});

describe("the zone rule", () => {
  it("accepts current IANA names that the runtime lists under older ids", () => {
    const current = [
      "Asia/Kolkata",
      "Asia/Ho_Chi_Minh",
      "Europe/Kyiv",
      "Asia/Kathmandu",
      "Asia/Yangon",
    ];
    for (const name of current) expect(isTimeZone(name)).toBe(true);
    expect(isTimeZone("Asia/Calcutta")).toBe(true);
  });

  it("accepts UTC and every Area/Location zone the runtime lists", () => {
    expect(isTimeZone("UTC")).toBe(true);
    const listed = Intl.supportedValuesOf("timeZone").filter((zone) =>
      zone.includes("/"),
    );
    expect(listed.filter((zone) => !isTimeZone(zone))).toEqual([]);
  });

  it("refuses offsets, abbreviations, wrong case and unknown names", () => {
    const refused = [
      "+05:30",
      "+05:00",
      "-04:00",
      "UTC+5",
      "Etc/GMT+5",
      "Etc/UTC",
      "EST",
      "PST",
      "US/Central",
      "america/new_york",
      "America/new_york",
      "America/New_york",
      "AMERICA/CHICAGO",
      "Asia/KolKata",
      "Asia/YanGon",
      "Europe/KyIv",
      "Asia/Ho_chi_Minh",
      "Asia/Ho_Chi_minh",
      "America/NuUk",
      "Pacific/KanTon",
      "America/Port-Au-Prince",
      "Africa/Dar_es_salaam",
      "utc",
      "Nowhere/Special",
      "Asia/Nowhere",
      "",
    ];
    expect(refused.filter((name) => isTimeZone(name))).toEqual([]);
  });

  it("resolves any name Intl accepts, and nothing else", () => {
    // Characterizes current behaviour: aliases and case resolve to a
    // listed id, offsets stay as given.
    expect(resolvedZone("US/Central")).toBe("America/Chicago");
    expect(resolvedZone("america/chicago")).toBe("America/Chicago");
    expect(resolvedZone("+05:30")).toBe("+05:30");
    expect(resolvedZone("Nowhere/Special")).toBeUndefined();
  });

  it("names ICU's older ids by their current IANA names", () => {
    expect(currentZoneName("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(currentZoneName("Europe/Kiev")).toBe("Europe/Kyiv");
    expect(currentZoneName("Asia/Saigon")).toBe("Asia/Ho_Chi_Minh");
    expect(currentZoneName("Asia/Katmandu")).toBe("Asia/Kathmandu");
    expect(currentZoneName("Asia/Rangoon")).toBe("Asia/Yangon");
    expect(currentZoneName("America/Chicago")).toBe("America/Chicago");
    expect(currentZoneName("Asia/Kolkata")).toBe("Asia/Kolkata");
  });

  it("names the IANA aliases of UTC as UTC, the name the setting stores", () => {
    expect(currentZoneName("Etc/UTC")).toBe("UTC");
    expect(currentZoneName("Etc/GMT")).toBe("UTC");
    expect(currentZoneName("GMT")).toBe("UTC");
    expect(currentZoneName("Etc/GMT+5")).toBe("Etc/GMT+5");
  });

  it("offers the recommended zones first, then every other zone A to Z", () => {
    const choices = timeZoneChoices();
    expect(choices.slice(0, 11)).toEqual(RECOMMENDED_TIME_ZONES);
    expect(RECOMMENDED_TIME_ZONES[10]).toBe("UTC");
    const rest = choices.slice(11);
    expect(rest).toEqual([...rest].sort());
    expect(new Set(choices).size).toBe(choices.length);
    for (const zone of RECOMMENDED_TIME_ZONES)
      expect(isTimeZone(zone)).toBe(true);
  });

  it("trims a name and refuses others with the list message", () => {
    expect(recordsTimeZoneSchema.parse(" America/Chicago ")).toBe(
      "America/Chicago",
    );
    const refusal = recordsTimeZoneSchema.safeParse("Nowhere/Special");
    expect(refusal.error?.issues[0]?.message).toBe(
      "Choose a time zone from the list.",
    );
    expect(recordsTimeZoneSchema.parse(" Asia/Kolkata")).toBe("Asia/Kolkata");
  });

  it("reads the stored payload", () => {
    const payload = {
      timeZone: "America/Chicago",
      confirmed: true,
      previousTimeZone: "America/New_York",
    };
    expect(recordsTimeZonePayloadSchema.parse(payload)).toEqual(payload);
    expect(
      recordsTimeZonePayloadSchema.safeParse({
        timeZone: "+05:30",
        confirmed: false,
      }).success,
    ).toBe(false);
  });
});

describe("labels and notes", () => {
  it("labels zones", () => {
    expect(zoneLabel("America/Chicago")).toBe("Central Time (America/Chicago)");
    expect(zoneLabel("UTC")).toBe("Coordinated Universal Time (UTC)");
  });

  it("notes a device on another offset only", () => {
    const noon = at("2026-12-01T12:00:00Z");
    expect(
      deviceOffsetNote("America/Chicago", noon, "America/Los_Angeles"),
    ).toBe(
      "Emails judge dates in Central Time (America/Chicago); this device is on Pacific Time.",
    );
    // Saskatchewan keeps Central Standard Time all year.
    expect(
      deviceOffsetNote("America/Chicago", noon, "America/Regina"),
    ).toBeUndefined();
  });

  it("notes Phoenix only while Denver keeps daylight time", () => {
    const winter = at("2026-12-01T12:00:00Z");
    const summer = at("2026-07-01T12:00:00Z");
    expect(deviceOffsetNote("America/Denver", winter, "America/Phoenix")).toBe(
      undefined,
    );
    expect(
      deviceOffsetNote("America/Denver", summer, "America/Phoenix"),
    ).toBeDefined();
  });

  it("reports the date shift of a change", () => {
    expect(
      dateShift("America/New_York", "UTC", at("2027-01-01T04:30:00Z")),
    ).toEqual({ from: "2026-12-31", to: "2027-01-01" });
    expect(
      dateShift(
        "America/New_York",
        "America/Chicago",
        at("2026-12-01T12:00:00Z"),
      ),
    ).toBeUndefined();
  });
});
