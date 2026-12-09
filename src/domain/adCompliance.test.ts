/**
 * Responsibility: Pins an AD's compliance history as corrected, which entry
 *   on it sets an action's next due or is its latest, which entries the
 *   screen marks, and the one-line summary of a history.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/adCompliance.ts, airworthiness.ts.
 */
import { expect, it } from "vitest";
import {
  dueSettingUuids,
  effectiveCompliance,
  lastCompliance,
  latestADCompliance,
  summarizeComplianceHistory,
} from "./adCompliance";
import {
  blankAD,
  blankADTask,
  type AD,
  type ADCompliance,
} from "./airworthiness";

const entry = (
  uuid: string,
  taskUuid: string,
  corrects?: string,
  date = "2026-11-01",
): ADCompliance => ({
  uuid,
  taskUuid,
  corrects,
  date,
  hours: 100,
  cycles: 10,
  method: "Inspected",
  serviceBulletin: "",
  terminatedBy: "",
  workOrderUuid: "",
  mechanic: "",
  certificate: "",
  evidence: "",
  recordedAt: 0,
  recordedBy: "",
});

it("shows each entry's latest correction in its place and finds the last per required action", () => {
  const r = {
    ...blankAD("demo-206"),
    history: [
      entry("first", "inspect"),
      entry("part", "replace"),
      entry("first-fix", "inspect", "first"),
      entry("second", "inspect"),
      entry("first-fix-2", "inspect", "first"),
    ],
  };
  expect(effectiveCompliance(r).map((h) => h.uuid)).toEqual([
    "first-fix-2",
    "part",
    "second",
  ]);
  expect(lastCompliance(r, "inspect")?.uuid).toBe("second");
  expect(lastCompliance(r, "replace")?.uuid).toBe("part");
  expect(lastCompliance(r, "none")).toBeUndefined();
});

it("finds the entry that sets the due: the latest date, not the last in history, and on a tie the later original", () => {
  const dated = {
    ...blankAD("demo-206"),
    history: [
      entry("later", "inspect", undefined, "2026-12-01"),
      entry("earlier", "inspect", undefined, "2026-11-01"),
    ],
  };
  expect(lastCompliance(dated, "inspect")?.uuid).toBe("later");
  // A correction recorded last keeps its original's place in a tie.
  const tied = {
    ...blankAD("demo-206"),
    history: [
      entry("first", "inspect"),
      entry("second", "inspect"),
      entry("first-fix", "inspect", "first"),
    ],
  };
  expect(effectiveCompliance(tied).map((h) => h.uuid)).toEqual([
    "first-fix",
    "second",
  ]);
  expect(lastCompliance(tied, "inspect")?.uuid).toBe("second");
});

// Two actions: one repeats every 100 hours, one has no interval.
function adWithActions(history: ADCompliance[]): AD {
  const repeats = { ...blankADTask(), uuid: "inspect", intervalHours: 100 };
  const once = { ...blankADTask(), uuid: "replace" };
  return { ...blankAD("demo-206"), tasks: [repeats, once], history };
}

it("marks the corrected entry that sets the due of each action that repeats", () => {
  const r = adWithActions([
    entry("later", "inspect", undefined, "2026-12-01"),
    entry("earlier", "inspect", undefined, "2026-11-01"),
    entry("earlier-fix", "inspect", "earlier", "2026-11-02"),
    entry("part", "replace"),
  ]);
  expect([...dueSettingUuids(r)]).toEqual(["later"]);
  const moved = adWithActions([
    ...r.history,
    entry("later-fix", "inspect", "later", "2026-10-01"),
  ]);
  expect([...dueSettingUuids(moved)]).toEqual(["earlier-fix"]);
});

it("marks no entry that ends its action", () => {
  const ended = entry("ended", "inspect");
  ended.terminatedBy = "AD 2026-01-01 terminating action";
  expect(dueSettingUuids(adWithActions([ended])).size).toBe(0);
});

// The report, the workbook and the stale-save review show an AD's latest
// compliance; each must name the entry the app marks, not their own pick.
it("finds the AD's latest entry across its actions by the rule that sets a due", () => {
  expect(latestADCompliance(blankAD("demo-206"))).toBeUndefined();
  const across = adWithActions([
    entry("repeats", "inspect", undefined, "2026-12-01"),
    entry("part", "replace", undefined, "2026-11-01"),
  ]);
  expect(latestADCompliance(across)?.uuid).toBe("repeats");
  // On a tie the later original wins, though the earlier entry was corrected
  // after it and so was recorded last of all.
  const tied = adWithActions([
    entry("first", "inspect"),
    entry("second", "replace"),
    entry("first-fix", "inspect", "first"),
  ]);
  expect(latestADCompliance(tied)?.uuid).toBe("second");
});

it("summarizes a history as its count and its latest entry by the same rule", () => {
  const march = {
    ...entry("march", "inspect", undefined, "2026-03-10"),
    mechanic: "Pat",
  };
  const january = {
    ...entry("january", "inspect", undefined, "2026-01-10"),
    mechanic: "Sam",
  };
  expect(summarizeComplianceHistory([])).toBe("No entries");
  expect(summarizeComplianceHistory([january])).toBe(
    "1 entry; latest 2026-01-10 at 100 h by Sam",
  );
  expect(summarizeComplianceHistory([march, january])).toBe(
    "2 entries; latest 2026-03-10 at 100 h by Pat",
  );
  const tied = { ...january, uuid: "tied", date: "2026-03-10" };
  const fix = { ...march, uuid: "march-fix", corrects: "march" };
  expect(summarizeComplianceHistory([march, tied, fix])).toBe(
    "3 entries; latest 2026-03-10 at 100 h by Sam",
  );
  expect(summarizeComplianceHistory([{ ...january, hours: null }])).toBe(
    "1 entry; latest 2026-01-10 by Sam",
  );
});
