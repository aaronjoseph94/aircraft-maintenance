/**
 * Responsibility: Pins the job card form's save and signing warnings and the
 *   messages it builds from a refused save.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/taskCardValidation.ts, taskCards.ts;
 *   src/data/demo.ts and tests/fixtures/taskCards.ts (fixtures).
 */
import { expect, it } from "vitest";
import { ZodError } from "zod";
import { demoSnapshot } from "../data/demo";
import { taskCardCommand } from "../../tests/fixtures/taskCards";
import { saveTaskCard, taskCardFieldsSchema } from "./taskCards";
import {
  taskCardSaveWarnings,
  taskCardSigningWarnings,
  taskCardValidationMessages,
} from "./taskCardValidation";
const now = Date.parse("2026-10-01T12:00:00Z");
it("allows saving, signing and completing without actual work text", () => {
  const s = demoSnapshot(),
    cmd = taskCardCommand();
  let t = saveTaskCard(s, cmd, now);
  t = saveTaskCard(
    s,
    {
      ...cmd,
      version: t.version,
      fields: {
        ...taskCardFieldsSchema.parse(t),
        status: "in-progress",
        actualWork: "",
        completionDate: "2026-10-01",
        steps: [],
      },
    },
    now,
  );
  t = saveTaskCard(
    s,
    { action: "sign", uuid: t.uuid, version: t.version, kind: "technician" },
    now,
  );
  const completed = saveTaskCard(
    s,
    {
      ...cmd,
      version: t.version,
      fields: { ...taskCardFieldsSchema.parse(t), status: "completed" },
    },
    now,
  );
  expect(completed.status).toBe("completed");
  expect(completed.actualWork).toBe("");
});
it("permits a blank date in the form: the save fills it in", () => {
  const s = demoSnapshot(),
    cmd = taskCardCommand();
  let t = saveTaskCard(s, cmd, now);
  t = saveTaskCard(
    s,
    {
      ...cmd,
      version: t.version,
      fields: { ...taskCardFieldsSchema.parse(t), status: "in-progress" },
    },
    now,
  );
  expect(
    taskCardSaveWarnings(s, t.uuid, taskCardFieldsSchema.parse(t), t),
  ).toEqual([]);
  expect(
    taskCardSigningWarnings(taskCardFieldsSchema.parse(t), false, t),
  ).toEqual([]);
  expect(t.completionDate).not.toBe("");
  const signed = saveTaskCard(
    s,
    { action: "sign", uuid: t.uuid, version: t.version, kind: "technician" },
    now,
  );
  expect(signed.completionDate).toBe(t.completionDate);
});
it("lists missing save fields and all completion blockers without changing stored records", () => {
  const s = demoSnapshot(),
    cmd = taskCardCommand();
  const snapshot = structuredClone(s);
  const fields = {
    ...cmd.fields,
    title: "",
    steps: cmd.fields.steps.map((step) => ({ ...step, instruction: "" })),
  };
  expect(taskCardSaveWarnings(s, cmd.uuid, fields)).toEqual([
    "Enter the title.",
    "Step 1: Enter the step instruction.",
  ]);
  expect(s).toEqual(snapshot);
  const card = saveTaskCard(s, cmd, now);
  const warnings = taskCardSaveWarnings(
    s,
    card.uuid,
    {
      ...taskCardFieldsSchema.parse(card),
      status: "completed",
      inspectionSignoffRequired: true,
    },
    card,
  ).join(" ");
  // The save fills the completion date in, so it is no blocker.
  expect(warnings).toBe(
    "Save the work, then record technician signoff before completing. Record the required inspection signoff before completing.",
  );
});

it("shows each refused field's own message, inside its step or part, and falls back for other errors", () => {
  const { fields } = taskCardCommand();
  const part = {
    uuid: crypto.randomUUID(),
    partNumber: "P1",
    description: "",
    quantity: 1,
    serialLot: "",
    removedComponent: "",
    installedComponent: "",
  };
  const refused = taskCardFieldsSchema.safeParse({
    ...fields,
    maintenanceReference: "m".repeat(10001),
    partsUsed: [part, { ...part, partNumber: " ", quantity: 0 }],
  });
  expect(taskCardValidationMessages(refused.error)).toEqual([
    "Maintenance-data reference can be at most 10,000 characters.",
    "Part 2: Enter the part number.",
    "Part 2: Part quantity must be more than zero.",
  ]);
  expect(
    taskCardValidationMessages(
      new ZodError([{ code: "custom", path: ["title"], message: "Too long" }]),
    ),
  ).toEqual(["Too long"]);
  const tooMany = taskCardFieldsSchema.safeParse({
    ...fields,
    steps: Array.from({ length: 201 }, () => fields.steps[0]),
    partsUsed: Array.from({ length: 201 }, () => part),
  });
  expect(taskCardValidationMessages(tooMany.error)).toEqual([
    "A job card can have at most 200 steps.",
    "A job card can list at most 200 parts.",
  ]);
  expect(taskCardValidationMessages(Error("First\nSecond"))).toEqual([
    "First",
    "Second",
  ]);
  expect(taskCardValidationMessages("down")).toEqual([
    "Unable to save the job card.",
  ]);
});

it("lists every reason a job card cannot be signed yet, in order", () => {
  const fields = { ...taskCardCommand().fields, status: "draft" as const };
  const stored = saveTaskCard(demoSnapshot(), taskCardCommand(), now);
  expect(
    taskCardSigningWarnings({ ...fields, completionDate: "9999-12-31" }, true),
  ).toEqual([
    "Completion date cannot be in the future.",
    "Save the job card first: Task status unlocks after the first save. Then change it to Ready or In progress and save again before signing.",
  ]);
  expect(taskCardSigningWarnings({ ...fields, status: "ready" }, true)).toEqual(
    ["Save the job card before signing."],
  );
  expect(taskCardSigningWarnings(fields, true, stored)).toEqual([
    "Change Task status to Ready or In progress and save before signing.",
    "Save your changes before signing. Changes clear existing signoffs.",
  ]);
  expect(
    taskCardSigningWarnings({ ...fields, status: "ready" }, false, stored),
  ).toEqual([]);
});
