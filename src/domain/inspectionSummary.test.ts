/**
 * Responsibility: Pins how an inspection row words its repeat rule and splits
 *   a stored description into notes and source.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/inspectionSummary.ts, src/domain/model.ts (types).
 */
import { describe, expect, it } from "vitest";
import { summarizeInspection } from "./inspectionSummary";
import type { Inspection } from "./model";

const HOURS = 3600;
const C441_PHASE_2 =
  "Repeat: 100 hours or 12 months. Whichever occurs first. Source: 5-10-00, TR 5-3; tasks: 5-10-01, TR 5-4.";

function schedule(overrides: Partial<Inspection>): Inspection {
  return {
    uuid: "i",
    aircraftUuid: "a",
    reference: "C441 Phase 2",
    description: "",
    ...overrides,
  };
}

describe("summarizeInspection", () => {
  it("leaves out a repeat statement the intervals say, and splits the source", () => {
    const summary = summarizeInspection(
      schedule({
        description: C441_PHASE_2,
        intervalSeconds: 100 * HOURS,
        intervalMonths: 12,
      }),
    );
    expect(summary).toEqual({
      repeat: "Every 100 h or 12 months, whichever first",
      notes: "",
      source: "5-10-00, TR 5-3; tasks: 5-10-01, TR 5-4.",
    });
  });

  it("keeps a repeat statement the intervals do not match", () => {
    const summary = summarizeInspection(
      schedule({ description: C441_PHASE_2, intervalSeconds: 200 * HOURS }),
    );
    expect(summary.repeat).toBe("Every 200 h");
    expect(summary.notes).toBe(
      "Repeat: 100 hours or 12 months. Whichever occurs first.",
    );
  });

  it("keeps the months of a calendar-exempt schedule's statement in the notes", () => {
    const summary = summarizeInspection(
      schedule({
        description: C441_PHASE_2,
        intervalSeconds: 100 * HOURS,
        intervalMonths: 12,
        calendarExempt: true,
      }),
    );
    expect(summary.repeat).toBe("Every 100 h");
    expect(summary.notes).toMatch(/^Repeat: 100 hours or 12 months/);
  });

  it("moves sentences after the source to the notes", () => {
    const summary = summarizeInspection(
      schedule({
        description:
          "Initial: 6,000 hours; repeat: 2,000 hours. Source: 5-10-00, TR 5-3. Combined Phases 4, 5 and 6; use as the alternative program.",
        intervalSeconds: 2000 * HOURS,
      }),
    );
    expect(summary).toEqual({
      repeat: "Every 2,000 h",
      notes:
        "Initial: 6,000 hours; repeat: 2,000 hours. Combined Phases 4, 5 and 6; use as the alternative program.",
      source: "5-10-00, TR 5-3.",
    });
  });

  it("lists three limits with one 'or' and singular units", () => {
    const summary = summarizeInspection(
      schedule({
        intervalSeconds: 50.5 * HOURS,
        intervalCycles: 1,
        intervalLandings: 300,
      }),
    );
    expect(summary.repeat).toBe(
      "Every 50.5 h, 1 cycle or 300 landings, whichever first",
    );
  });

  it("calls a schedule with a due limit but no interval one time", () => {
    expect(
      summarizeInspection(schedule({ dueDate: "2027-01-01" })).repeat,
    ).toBe("One time");
    expect(summarizeInspection(schedule({})).repeat).toBeUndefined();
  });

  it("keeps the description as notes without a source", () => {
    expect(
      summarizeInspection(
        schedule({ description: "Airframe and engine inspection" }),
      ).notes,
    ).toBe("Airframe and engine inspection");
  });

  it("gives no notes when the description is the title", () => {
    const summary = summarizeInspection(
      schedule({ reference: "", description: C441_PHASE_2 }),
    );
    expect(summary).toMatchObject({ notes: "", source: "" });
  });
});
