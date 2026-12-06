/**
 * Responsibility: Pins how a fixed option's stored value reads on a screen
 *   or a printed PDF, and which values the rule would damage.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/optionLabels.ts, src/domain (workOrders,
 *   taskCards).
 */
import { describe, expect, it } from "vitest";
import { labelOptionColumns, optionLabel } from "./optionLabels";
import { evidenceCategories, taskCardStatuses } from "./taskCards";
import {
  taskStatuses,
  workOrderFieldsSchema,
  workOrderStatuses,
} from "./workOrders";

describe("optionLabel", () => {
  it("starts a stored value with a capital letter", () => {
    expect(optionLabel("routine")).toBe("Routine");
    expect(optionLabel("high")).toBe("High");
    expect(optionLabel("urgent")).toBe("Urgent");
    expect(optionLabel("open")).toBe("Open");
    expect(optionLabel("requested")).toBe("Requested");
  });

  it("reads hyphens and underscores as spaces, in sentence case", () => {
    expect(optionLabel("in-progress")).toBe("In progress");
    expect(optionLabel("awaiting-parts")).toBe("Awaiting parts");
    expect(optionLabel("awaiting-inspection")).toBe("Awaiting inspection");
    expect(optionLabel("life_limit")).toBe("Life limit");
    expect(optionLabel("form-337")).toBe("Form 337");
    expect(optionLabel("as removed")).toBe("As removed");
  });

  it("labels every status, priority and evidence category in use", () => {
    const stored = [
      ...workOrderFieldsSchema.shape.priority.options,
      ...workOrderStatuses,
      ...taskStatuses,
      ...taskCardStatuses,
      ...evidenceCategories,
    ];
    expect(stored.map(optionLabel)).toEqual([
      ...["Routine", "High", "Urgent"],
      ...["Open", "In progress", "Awaiting approval", "Parts delay"],
      ...["Completed", "Cancelled"],
      ...["Requested", "In progress", "Parts delay", "Completed", "Cancelled"],
      ...["Draft", "Ready", "In progress", "Awaiting parts"],
      ...["Awaiting inspection", "Completed", "Canceled"],
      ...["Photo", "Supporting document", "Parts traceability"],
    ]);
  });

  it("leaves acronyms and values that already read as labels alone", () => {
    for (const label of [
      "P1 AOG",
      "VFR",
      "TSN",
      "US qt",
      "Needs review",
      "On purchase order",
      "Received / awaiting issue",
      "Previously Complied With (PCW)",
    ])
      expect(optionLabel(label)).toBe(label);
  });

  it("changes nothing when applied twice, and keeps an empty value empty", () => {
    expect(optionLabel(optionLabel("awaiting-approval"))).toBe(
      "Awaiting approval",
    );
    expect(optionLabel("")).toBe("");
  });

  // Characterizes current behaviour: the rule knows nothing about what a value
  // means, so text a person typed, a unit or a code must never be passed in.
  it("would damage a part number, a registration, a unit, a name or a code", () => {
    expect(optionLabel("MS20995-C32")).toBe("MS20995 C32");
    expect(optionLabel("c-gabc")).toBe("C gabc");
    expect(optionLabel("kg")).toBe("Kg");
    expect(optionLabel("lb")).toBe("Lb");
    expect(optionLabel("Alex Morgan-Reyes")).toBe("Alex Morgan Reyes");
    expect(optionLabel("FROM_LAST_COMPLIED")).toBe("FROM LAST COMPLIED");
    expect(optionLabel("flightTimeLog")).toBe("FlightTimeLog");
  });
});

describe("labelOptionColumns", () => {
  it("labels the named columns only, in new rows", () => {
    const rows = [
      ["WO-0007", "in-progress", "routine", "Fit MS20995-C32 safety wire"],
      ["WO-0008", "parts-delay", "urgent", "Re-torque the c-clamp"],
    ];
    expect(labelOptionColumns(rows, [1, 2])).toEqual([
      ["WO-0007", "In progress", "Routine", "Fit MS20995-C32 safety wire"],
      ["WO-0008", "Parts delay", "Urgent", "Re-torque the c-clamp"],
    ]);
    expect(rows[0].slice(1, 3)).toEqual(["in-progress", "routine"]);
  });

  it("returns no rows for no rows", () => {
    expect(labelOptionColumns([], [0])).toEqual([]);
  });
});
