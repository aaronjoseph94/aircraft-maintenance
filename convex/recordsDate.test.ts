/**
 * Responsibility: Pins the server's calendar "today" and the moment each
 *   records day begins: the records time zone from RECORDS_TIME_ZONE, its US
 *   Eastern default, and the fallback for a name that is not a zone.
 * Layer: Test. vitest; never shipped.
 * Dependencies: convex/recordsDate.ts.
 */
import { afterEach, expect, it, vi } from "vitest";
import { recordsDate, recordsMidnight } from "./recordsDate";

// 20:00 on 10 Nov in New York, 17:00 in Los Angeles, 01:00 UTC on 11 Nov.
const EVENING = Date.parse("2026-11-11T01:00:00Z");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("gives the US Eastern date by default, not the UTC date", () => {
  expect(recordsDate(EVENING)).toBe("2026-11-10");
  // 23:59 and 00:00 Eastern Standard Time.
  expect(recordsDate(Date.parse("2026-11-11T04:59:59Z"))).toBe("2026-11-10");
  expect(recordsDate(Date.parse("2026-11-11T05:00:00Z"))).toBe("2026-11-11");
  // Daylight time: midnight is 04:00 UTC.
  expect(recordsDate(Date.parse("2026-07-01T03:59:59Z"))).toBe("2026-06-30");
  expect(recordsDate(Date.parse("2026-07-01T04:00:00Z"))).toBe("2026-07-01");
});

it("follows RECORDS_TIME_ZONE", () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "Pacific/Auckland");
  expect(recordsDate(EVENING)).toBe("2026-11-11");
  vi.stubEnv("RECORDS_TIME_ZONE", "America/Los_Angeles");
  expect(recordsDate(Date.parse("2026-11-11T07:59:59Z"))).toBe("2026-11-10");
  expect(recordsDate(Date.parse("2026-11-11T08:00:00Z"))).toBe("2026-11-11");
});

it("falls back to US Eastern, with a logged error, for a name that is not a zone", () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "Nowhere/Special");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(recordsDate(EVENING)).toBe("2026-11-10");
  expect(error).toHaveBeenCalledWith(
    "RECORDS_TIME_ZONE is not an IANA time zone; using",
    "America/New_York",
  );
});

it("starts a records day at the zone's midnight, across daylight saving", () => {
  const at = (iso: string) => Date.parse(iso);
  expect(recordsMidnight("2026-11-10")).toBe(at("2026-11-10T05:00:00Z"));
  expect(recordsMidnight("2026-07-01")).toBe(at("2026-07-01T04:00:00Z"));
  // Clocks fall back at 02:00 on 1 Nov and spring forward on 8 Mar: each
  // midnight keeps the offset in force at that midnight.
  expect(recordsMidnight("2026-11-01")).toBe(at("2026-11-01T04:00:00Z"));
  expect(recordsMidnight("2026-11-02")).toBe(at("2026-11-02T05:00:00Z"));
  expect(recordsMidnight("2026-03-08")).toBe(at("2026-03-08T05:00:00Z"));
  expect(recordsMidnight("2026-03-09")).toBe(at("2026-03-09T04:00:00Z"));
});

it("starts a records day in RECORDS_TIME_ZONE", () => {
  // Chicago is on standard time (UTC-6) in November.
  vi.stubEnv("RECORDS_TIME_ZONE", "America/Chicago");
  expect(recordsMidnight("2026-11-10")).toBe(
    Date.parse("2026-11-10T06:00:00Z"),
  );
  vi.stubEnv("RECORDS_TIME_ZONE", "Pacific/Auckland");
  expect(recordsMidnight("2026-11-11")).toBe(
    Date.parse("2026-11-10T11:00:00Z"),
  );
});

it("starts a day whose midnight is skipped at its first moment", () => {
  // Cuba springs forward at 00:00 on 14 Mar 2027 straight to 01:00, so the
  // date begins at 05:00 UTC, never 23:00 on the 13th.
  vi.stubEnv("RECORDS_TIME_ZONE", "America/Havana");
  expect(recordsMidnight("2027-03-14")).toBe(
    Date.parse("2027-03-14T05:00:00Z"),
  );
  expect(recordsDate(Date.parse("2027-03-14T05:00:00Z"))).toBe("2027-03-14");
  // Falling back at 01:00 on 1 Nov 2026 repeats midnight; the first counts.
  expect(recordsMidnight("2026-11-01")).toBe(
    Date.parse("2026-11-01T04:00:00Z"),
  );
});
