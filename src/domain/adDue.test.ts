/**
 * Responsibility: Pins which compliance entry sets an AD action's next due
 *   (the latest date, a tie to the later original), the counters an entry
 *   must carry, the limits it gives, and when a correction recalculates them.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/adDue.ts, ./airworthiness (blankADTask, types),
 *   ./rejection.
 */
import { describe, expect, it } from "vitest";
import {
  DUE_INPUT_FIELDS,
  dueAfterCorrection,
  dueFrom,
  dueSettingEntry,
  hasInterval,
  MISSING_COUNTER_MESSAGE,
  missingDueCounters,
  movesDue,
} from "./adDue";
import {
  adComplianceSchema,
  blankADTask,
  type ADCompliance,
  type ADTask,
} from "./airworthiness";
import { Rejection } from "./rejection";

const TASK = "11111111-1111-4111-8111-111111111111";
const entry = (patch: Partial<ADCompliance> = {}): ADCompliance => ({
  uuid: crypto.randomUUID(),
  taskUuid: TASK,
  date: "2026-01-10",
  hours: 1000,
  cycles: 500,
  landings: 300,
  method: "Inspected per paragraph (g)",
  serviceBulletin: "",
  terminatedBy: "",
  workOrderUuid: "",
  mechanic: "Test mechanic",
  certificate: "12345",
  evidence: "",
  recordedAt: 0,
  recordedBy: "",
  ...patch,
});
const action = (patch: Partial<ADTask> = {}): ADTask => ({
  ...blankADTask(),
  uuid: TASK,
  ...patch,
});
// The case table's action: every 100 hours and 365 days.
const A = action({ intervalHours: 100, intervalDays: 365 });

describe("dueSettingEntry", () => {
  it("is undefined for no entries and the entry itself for one", () => {
    expect(dueSettingEntry([])).toBeUndefined();
    const only = entry();
    expect(dueSettingEntry([only])).toBe(only);
  });

  it("takes the latest date, whatever order the entries were recorded in", () => {
    const early = entry({ date: "2026-01-10" });
    const late = entry({ date: "2026-03-10" });
    const middle = entry({ date: "2026-02-10" });
    expect(dueSettingEntry([early, late, middle])).toBe(late);
    expect(dueSettingEntry([late, middle, early])).toBe(late);
    expect(dueSettingEntry([middle, early, late])).toBe(late);
  });

  it("gives a tie on the date to the entry whose original was recorded last", () => {
    const first = entry({ date: "2026-03-10" });
    const second = entry({ date: "2026-03-10" });
    const third = entry({ date: "2026-03-10" });
    expect(dueSettingEntry([first, second])).toBe(second);
    expect(dueSettingEntry([first, second, third])).toBe(third);
    const earlier = entry({ date: "2026-01-01" });
    expect(dueSettingEntry([first, second, earlier])).toBe(second);
  });
});

describe("dueSettingEntry and corrections", () => {
  it("keeps a corrected entry in its original's place, so it loses a tie it lost before", () => {
    const first = entry({ date: "2026-01-10", recordedAt: 1 });
    const second = entry({ date: "2026-03-10", recordedAt: 2 });
    // Recorded last of all, but it takes the first entry's place in the list.
    const firstCorrected = {
      ...first,
      uuid: crypto.randomUUID(),
      corrects: first.uuid,
      date: "2026-03-10",
      recordedAt: 3,
    };
    expect(dueSettingEntry([firstCorrected, second])).toBe(second);
  });
});

describe("missingDueCounters", () => {
  it("lists a counter only when an interval counts from it, in a fixed order", () => {
    const blank = entry({ hours: null, cycles: null, landings: null });
    const every = action({
      intervalHours: 100,
      intervalCycles: 50,
      intervalLandings: 20,
    });
    expect(missingDueCounters(every, blank)).toEqual([
      "hours",
      "cycles",
      "landings",
    ]);
    expect(missingDueCounters(action({ intervalCycles: 50 }), blank)).toEqual([
      "cycles",
    ]);
    expect(missingDueCounters(action({ intervalDays: 30 }), blank)).toEqual([]);
    expect(missingDueCounters(every, entry())).toEqual([]);
  });

  it("treats landings that were never recorded like landings left blank", () => {
    const unrecorded = entry({ landings: undefined });
    expect(
      missingDueCounters(action({ intervalLandings: 20 }), unrecorded),
    ).toEqual(["landings"]);
  });
});

describe("dueFrom", () => {
  it.each([
    ["days", { intervalDays: 365 }, "2027-01-10", null, null, null],
    ["hours", { intervalHours: 100 }, "", 1100, null, null],
    ["cycles", { intervalCycles: 50 }, "", null, 550, null],
    ["landings", { intervalLandings: 20 }, "", null, null, 320],
  ])(
    "counts a repeat interval in %s from the entry alone",
    (_unit, interval, dueDate, dueHours, dueCycles, dueLandings) => {
      expect(dueFrom(action(interval), entry())).toEqual({
        dueDate,
        dueHours,
        dueCycles,
        dueLandings,
      });
    },
  );

  it("counts every interval together", () => {
    const every = action({
      intervalDays: 30,
      intervalHours: 100,
      intervalCycles: 50,
      intervalLandings: 20,
    });
    expect(dueFrom(every, entry())).toEqual({
      dueDate: "2026-02-09",
      dueHours: 1100,
      dueCycles: 550,
      dueLandings: 320,
    });
  });

  it("carries a day interval over a leap day", () => {
    const yearly = action({ intervalDays: 366 });
    expect(dueFrom(yearly, entry({ date: "2023-12-31" }))?.dueDate).toBe(
      "2024-12-31",
    );
  });

  it("leaves the limits alone for an entry that ends the action or an action that does not repeat", () => {
    expect(dueFrom(A, entry({ terminatedBy: "Replaced per (h)" }))).toBe(
      undefined,
    );
    expect(dueFrom(action({ dueHours: 2000 }), entry())).toBeUndefined();
  });

  it("refuses an entry without a counter an interval needs", () => {
    const act = () => dueFrom(A, entry({ hours: null }));
    expect(act).toThrow(Rejection);
    expect(act).toThrow(MISSING_COUNTER_MESSAGE);
    expect(MISSING_COUNTER_MESSAGE).toBe(
      "Record the counter needed to calculate the next due.",
    );
  });
});

// An action that repeats by days, hours, cycles and landings: every due input
// of an entry feeds one of its limits.
const EVERY_INTERVAL = action({
  intervalDays: 30,
  intervalHours: 100,
  intervalCycles: 50,
  intervalLandings: 20,
});

describe("DUE_INPUT_FIELDS", () => {
  // Every field of the stored entry has a value, so each can be varied.
  const SAMPLE = entry({
    corrects: crypto.randomUUID(),
    correctionReason: "Wrong logbook page",
  });
  const TIED = entry({ date: SAMPLE.date });

  function varied(key: keyof ADCompliance): ADCompliance {
    const value = SAMPLE[key];
    if (key === "date") return { ...SAMPLE, date: "2026-01-11" };
    if (typeof value === "number") return { ...SAMPLE, [key]: value + 1 };
    if (typeof value === "string") return { ...SAMPLE, [key]: value + "x" };
    throw new Error(`Give the sample entry a value for ${key}.`);
  }
  // What the due rules make of an entry: its limits, and whether it beats a
  // tied entry recorded after it.
  function outcome(h: ADCompliance) {
    let limits: unknown;
    try {
      limits = dueFrom(EVERY_INTERVAL, h);
    } catch (error) {
      limits = String(error);
    }
    return JSON.stringify([limits, dueSettingEntry([h, TIED])?.uuid]);
  }

  it("names exactly the entry fields that change what the due rules give", () => {
    expect(Object.keys(SAMPLE).sort()).toEqual(
      Object.keys(adComplianceSchema.shape).sort(),
    );
    const feeding = Object.keys(SAMPLE).filter(
      (key) => outcome(varied(key as keyof ADCompliance)) !== outcome(SAMPLE),
    );
    expect(feeding.sort()).toEqual([...DUE_INPUT_FIELDS].sort());
  });
});

describe("movesDue", () => {
  it.each([
    ["the date", { date: "2026-01-11" }],
    ["the hours", { hours: 1001 }],
    ["the hours, made blank", { hours: null }],
    ["the cycles", { cycles: 501 }],
    ["the landings", { landings: 301 }],
    ["the landings, made blank", { landings: null }],
    ["whether the action ended", { terminatedBy: "Replaced per (h)" }],
  ])("is true when a correction changes %s", (_name, patch) => {
    expect(movesDue(EVERY_INTERVAL, entry(), entry(patch))).toBe(true);
  });

  it.each([
    ["the method", { method: "Inspected again" }],
    ["the service bulletin", { serviceBulletin: "SB 12-3" }],
    ["the work order", { workOrderUuid: "wo-1" }],
    ["the mechanic", { mechanic: "Another mechanic" }],
    ["the certificate", { certificate: "99999" }],
    ["the evidence", { evidence: "Logbook page 43" }],
  ])("is false when a correction changes only %s", (_name, patch) => {
    expect(movesDue(EVERY_INTERVAL, entry(), entry(patch))).toBe(false);
  });

  it("reads landings never recorded as landings left blank, and an ended action by whether it ends", () => {
    const blank = movesDue(
      EVERY_INTERVAL,
      entry({ landings: undefined }),
      entry({ landings: null }),
    );
    expect(blank).toBe(false);
    const ended = entry({ terminatedBy: "Replaced per (h)" });
    const reworded = entry({ terminatedBy: "Replaced per (j)" });
    expect(movesDue(EVERY_INTERVAL, ended, reworded)).toBe(false);
    // An entry that stops ending the action gives limits again.
    expect(movesDue(EVERY_INTERVAL, ended, entry())).toBe(true);
  });

  // The limits an action takes from an entry count from the date only for a
  // day interval, and from a counter only for an interval in that counter.
  it.each([
    ["days", { intervalDays: 30 }, { date: "2026-01-11" }],
    ["hours", { intervalHours: 100 }, { hours: 1001 }],
    ["cycles", { intervalCycles: 50 }, { cycles: 501 }],
    ["landings", { intervalLandings: 20 }, { landings: 301 }],
  ])(
    "is true for a change an action repeating by %s counts from",
    (_unit, interval, patch) => {
      expect(movesDue(action(interval), entry(), entry(patch))).toBe(true);
    },
  );

  it.each([
    ["days", { intervalDays: 30 }, { hours: 1001, cycles: 501, landings: 301 }],
    ["hours", { intervalHours: 100 }, { date: "2026-01-11", cycles: 501 }],
    ["cycles", { intervalCycles: 50 }, { date: "2026-01-11", hours: 1001 }],
    ["landings", { intervalLandings: 20 }, { date: "2026-01-11", hours: 1001 }],
  ])(
    "is false for a change an action repeating by %s does not count from",
    (_unit, interval, patch) => {
      expect(movesDue(action(interval), entry(), entry(patch))).toBe(false);
    },
  );
});

describe("hasInterval", () => {
  it("is true for any one repeat interval and false for none", () => {
    expect(hasInterval(action())).toBe(false);
    for (const interval of [
      { intervalDays: 1 },
      { intervalHours: 1 },
      { intervalCycles: 1 },
      { intervalLandings: 1 },
    ])
      expect(hasInterval(action(interval))).toBe(true);
  });
});

// The case table of ADR-0027: E1 on 2026-01-10 at 1,000 h, E2 on 2026-03-10
// at 1,100 h, recorded after it, on an action due every 100 h and 365 days.
const E1 = entry({ date: "2026-01-10", hours: 1000 });
const E2 = entry({ date: "2026-03-10", hours: 1100 });
const correction = (
  of: ADCompliance,
  patch: Partial<ADCompliance>,
): ADCompliance => ({
  ...of,
  uuid: crypto.randomUUID(),
  corrects: of.corrects ?? of.uuid,
  correctionReason: "Wrong logbook page",
  ...patch,
});
const MISSING_HOURS =
  "This correction would make the entry of 2026-01-10 set the next due, and it lacks the hours the interval needs. Correct that entry first.";
const LIMITS_FROM_E2 = {
  dueDate: "2027-03-10",
  dueHours: 1200,
  dueCycles: null,
  dueLandings: null,
};
const LIMITS_FROM_E1 = {
  dueDate: "2027-01-10",
  dueHours: 1100,
  dueCycles: null,
  dueLandings: null,
};

describe("dueAfterCorrection", () => {
  const after = (
    at: number,
    patch: Partial<ADCompliance>,
    entries: ADCompliance[] = [E1, E2],
    t: ADTask = A,
  ) => dueAfterCorrection(t, entries, at, correction(entries[at], patch));

  it("recalculates from the corrected entry when it sets the due", () => {
    expect(after(1, { hours: 1090 })).toEqual({
      dueDate: "2027-03-10",
      dueHours: 1190,
      dueCycles: null,
      dueLandings: null,
    });
    // Above the aircraft's totals is the caller's business, not the due's.
    expect(after(1, { hours: 9999 })?.dueHours).toBe(10_099);
  });

  it("moves to the earlier entry when the correction takes the later one back before it", () => {
    expect(after(1, { date: "2026-01-05" })).toEqual(LIMITS_FROM_E1);
    const terminated = entry({ ...E2, terminatedBy: "Replaced per (h)" });
    expect(after(1, { date: "2026-01-05" }, [E1, terminated])).toEqual(
      LIMITS_FROM_E1,
    );
  });

  it("moves to the corrected entry when it is dated past the one that set the due", () => {
    expect(after(0, { date: "2026-04-01" })).toEqual({
      dueDate: "2027-04-01",
      dueHours: 1100,
      dueCycles: null,
      dueLandings: null,
    });
  });

  it("leaves every limit alone when the correction to the setter changes only what describes the work", () => {
    expect(after(1, { evidence: "Logbook page 43" })).toBeUndefined();
    expect(after(1, { method: "Inspected again" })).toBeUndefined();
    expect(after(1, { mechanic: "Another mechanic" })).toBeUndefined();
    expect(after(1, { certificate: "99999" })).toBeUndefined();
    expect(after(1, { serviceBulletin: "SB 12-3" })).toBeUndefined();
    expect(after(1, { workOrderUuid: "wo-1" })).toBeUndefined();
  });

  it("recalculates when the correction to the setter changes a date or counter an interval of the action counts from", () => {
    const every = (patch: Partial<ADCompliance>) =>
      after(1, patch, [E1, E2], EVERY_INTERVAL);
    expect(every({ cycles: 510 })).toEqual({
      dueDate: "2026-04-09",
      dueHours: 1200,
      dueCycles: 560,
      dueLandings: 320,
    });
    expect(every({ landings: 310 })?.dueLandings).toBe(330);
    expect(every({ date: "2026-03-11" })?.dueDate).toBe("2026-04-10");
  });

  it("leaves every limit alone when the corrected date or counter is one no interval of the action counts from", () => {
    // A counts hours and days only: cycles and landings cannot move its due.
    expect(after(1, { cycles: 510 })).toBeUndefined();
    expect(after(1, { landings: 310 })).toBeUndefined();
    const hoursOnly = action({ intervalHours: 100 });
    const daysOnly = action({ intervalDays: 365 });
    const on = (t: ADTask, patch: Partial<ADCompliance>) =>
      after(1, patch, [E1, E2], t);
    expect(on(hoursOnly, { date: "2026-03-11" })).toBeUndefined();
    expect(on(hoursOnly, { cycles: 510, landings: 310 })).toBeUndefined();
    expect(on(daysOnly, { hours: 1090 })).toBeUndefined();
    // The same corrections do move what the action counts from.
    expect(on(hoursOnly, { hours: 1090 })?.dueHours).toBe(1190);
    expect(on(daysOnly, { date: "2026-03-11" })?.dueDate).toBe("2027-03-11");
  });

  it("leaves the limits alone on a tie that only moves the date of an action with no day interval", () => {
    const hoursOnly = action({ intervalHours: 100 });
    // E2 stays the setter on the tie, and its due counts from its hours only.
    expect(after(1, { date: "2026-01-10" }, [E1, E2], hoursOnly)).toBe(
      undefined,
    );
    expect(after(0, { date: "2026-03-10" }, [E1, E2], hoursOnly)).toBe(
      undefined,
    );
  });

  it("recalculates when the setter stops ending the action, and not for another reading of what ended it", () => {
    const ended = entry({ ...E2, terminatedBy: "Replaced per (h)" });
    expect(after(1, { terminatedBy: "" }, [E1, ended])).toEqual(LIMITS_FROM_E2);
    expect(
      after(1, { terminatedBy: "Replaced per (j)" }, [E1, ended]),
    ).toBeUndefined();
  });

  it("does not refuse a correction of a setter that lacks a counter when nothing is recalculated", () => {
    const bare = entry({ date: "2026-03-10", hours: null });
    expect(
      after(1, { evidence: "Logbook page 43" }, [E1, bare]),
    ).toBeUndefined();
    // Cycles are not what A counts from, so the missing hours stay missing.
    expect(after(1, { cycles: 510 }, [E1, bare])).toBeUndefined();
  });

  it("leaves the limits alone when another entry sets the due before and after", () => {
    expect(after(0, { hours: 990 })).toBeUndefined();
    expect(after(0, { hours: 1150 })).toBeUndefined();
    expect(after(0, { hours: null })).toBeUndefined();
    expect(after(0, { date: "2026-03-10" })).toBeUndefined();
  });

  it("leaves the limits alone when the entry that takes over gives the limits the old setter gave", () => {
    const hoursOnly = action({ intervalHours: 100 });
    const take = (
      at: number,
      patch: Partial<ADCompliance>,
      entries: ADCompliance[],
    ) => after(at, patch, entries, hoursOnly);
    // E1 dated past E2 at E2's hours: the date is not what the action counts.
    expect(take(0, { date: "2026-04-01", hours: 1100 }, [E1, E2])).toBe(
      undefined,
    );
    // E2 taken back before E1, whose hours are E2's.
    const level = entry({ date: "2026-01-10", hours: 1100 });
    expect(take(1, { date: "2026-01-05" }, [level, E2])).toBeUndefined();
    // Both on one date, E2 winning the tie; E2 moved earlier hands it to E1.
    const tied = [
      entry({ date: "2026-03-10", hours: 1100 }),
      entry({ date: "2026-03-10", hours: 1100 }),
    ];
    expect(take(1, { date: "2026-03-09" }, tied)).toBeUndefined();
  });

  it("recalculates when the entry that takes over gives other limits", () => {
    const hoursOnly = action({ intervalHours: 100 });
    expect(
      after(0, { date: "2026-04-01", hours: 1150 }, [E1, E2], hoursOnly)
        ?.dueHours,
    ).toBe(1250);
    // A counts days too, so a later date alone gives other limits.
    expect(after(0, { date: "2026-04-01", hours: 1100 })).toEqual({
      dueDate: "2027-04-01",
      dueHours: 1200,
      dueCycles: null,
      dueLandings: null,
    });
    const tied = [E1, entry({ date: "2026-01-10", hours: 1100 })];
    expect(after(1, { date: "2026-01-05" }, tied)).toEqual(LIMITS_FROM_E1);
  });

  it("recalculates when the entry that takes over has a counter the old setter lacked", () => {
    const bare = entry({ date: "2026-03-10", hours: null });
    expect(after(1, { date: "2026-01-05" }, [E1, bare])).toEqual(
      LIMITS_FROM_E1,
    );
  });

  it("still refuses an entry that takes over without a counter, though the old setter lacked it too", () => {
    const hoursOnly = action({ intervalHours: 100 });
    const bare = [
      entry({ date: "2026-01-10", hours: null }),
      entry({ date: "2026-03-10", hours: null }),
    ];
    expect(() => after(1, { date: "2026-01-05" }, bare, hoursOnly)).toThrow(
      MISSING_HOURS,
    );
    expect(() => after(0, { date: "2026-04-01" }, bare, hoursOnly)).toThrow(
      MISSING_COUNTER_MESSAGE,
    );
  });

  it("gives a tie to the later original", () => {
    expect(after(1, { date: "2026-01-10" })).toEqual({
      dueDate: "2027-01-10",
      dueHours: 1200,
      dueCycles: null,
      dueLandings: null,
    });
  });

  it("leaves the limits alone when the action ends, does not repeat, or the setter is terminated", () => {
    expect(after(1, { terminatedBy: "Replaced per (h)" })).toBeUndefined();
    expect(after(1, { hours: 1090 }, [E1, E2], action())).toBeUndefined();
  });

  it("does not ask for a counter from the setter when the correction ends the action", () => {
    expect(
      after(1, { terminatedBy: "Replaced per (h)", hours: null }),
    ).toBeUndefined();
  });

  it("does not ask for a counter from an entry that ended the action and takes over the setting", () => {
    const ended = entry({
      date: "2026-01-10",
      hours: null,
      terminatedBy: "Replaced per (h)",
    });
    expect(after(1, { date: "2026-01-05" }, [ended, E2])).toBeUndefined();
  });

  it("refuses a correction that would set the due without a counter the interval needs", () => {
    const refuse = () => after(1, { hours: null });
    expect(refuse).toThrow(Rejection);
    expect(refuse).toThrow(MISSING_COUNTER_MESSAGE);
  });

  it("refuses naming the entry that would take over, and says which counters it lacks", () => {
    const bare = entry({ date: "2026-01-10", hours: null });
    expect(() => after(1, { date: "2026-01-05" }, [bare, E2])).toThrow(
      MISSING_HOURS,
    );
    const blank = entry({ date: "2026-01-10", hours: null, cycles: null });
    const every = action({ intervalHours: 100, intervalCycles: 50 });
    expect(() => after(1, { date: "2026-01-05" }, [blank, E2], every)).toThrow(
      "it lacks the hours and cycles the interval needs",
    );
    const none = entry({
      date: "2026-01-10",
      hours: null,
      cycles: null,
      landings: null,
    });
    const all = action({
      intervalHours: 100,
      intervalCycles: 50,
      intervalLandings: 20,
    });
    expect(() => after(1, { date: "2026-01-05" }, [none, E2], all)).toThrow(
      "it lacks the hours, cycles and landings the interval needs",
    );
  });

  it("does not refuse a correction to another entry for the setter's missing counters", () => {
    const bare = entry({ date: "2026-03-10", hours: null });
    expect(after(0, { method: "Inspected again" }, [E1, bare])).toBeUndefined();
  });
});
