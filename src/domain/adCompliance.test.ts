/**
 * Responsibility: Pins an AD's compliance history as corrected, which entry
 *   on it sets an action's next due, and which entries the screen marks.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/adCompliance.ts, airworthiness.ts.
 */
import { expect, it } from "vitest";
import {
  dueSettingUuids,
  effectiveCompliance,
  lastCompliance,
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
