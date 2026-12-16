/**
 * Responsibility: Pins the job card form's save warnings, why its signoff
 *   buttons cannot sign, the notice that a save reopens a card, and the
 *   messages it builds from a refused save.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/taskCardValidation.ts, taskCards.ts, model.ts;
 *   src/data/demo.ts and tests/fixtures/taskCards.ts (fixtures).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { demoSnapshot } from "../data/demo";
import { taskCardCommand } from "../../tests/fixtures/taskCards";
import { latestLocalDate, localDate, type Snapshot } from "./model";
import {
  saveTaskCard,
  taskCardFieldsSchema,
  type TaskCard,
  type TaskCardFields,
  type TaskCardSave,
} from "./taskCards";
import {
  evidenceSignoffNotice,
  taskCardReopenNotice,
  taskCardSaveWarnings,
  taskCardSignoffRefusal,
  taskCardValidationMessages,
} from "./taskCardValidation";
const now = Date.parse("2026-10-01T12:00:00Z");
/** The save a form sends for a stored card with these edits. */
const saveOf = (
  stored: TaskCard,
  edits: Partial<TaskCardFields> = {},
): TaskCardSave => ({
  action: "save",
  uuid: stored.uuid,
  version: stored.version,
  fields: { ...taskCardFieldsSchema.parse(stored), ...edits },
});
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
it("permits a blank date in the form: the save or the technician's signoff fills it in", () => {
  const s = demoSnapshot(),
    cmd = taskCardCommand();
  const t = saveTaskCard(s, cmd, now);
  // As a card stored before saves filled the date in.
  t.completionDate = "";
  expect(taskCardSaveWarnings(s, saveOf(t))).toEqual([]);
  expect(taskCardSignoffRefusal(s, t, undefined, "technician")).toBe(undefined);
  const signed = saveTaskCard(
    s,
    { action: "sign", uuid: t.uuid, version: t.version, kind: "technician" },
    now,
    { today: "2026-10-01" },
  );
  expect(signed.completionDate).toBe("2026-10-01");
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
  expect(taskCardSaveWarnings(s, { ...cmd, fields })).toEqual([
    "Enter the title.",
    "Step 1: Enter the step instruction.",
  ]);
  expect(s).toEqual(snapshot);
  const card = saveTaskCard(s, cmd, now);
  const warnings = taskCardSaveWarnings(
    s,
    saveOf(card, { status: "completed", inspectionSignoffRequired: true }),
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

describe("why a signoff button on the form cannot sign", () => {
  const CLEARS_TECHNICIAN =
    "Your unsaved changes would clear the technician signoff. Save the job card and have the technician sign again before the inspection signoff.";
  const closes = (status: string) =>
    `Your unsaved changes would set the job card to ${status}, and a ${status} job card cannot be signed. Sign it before changing the status, or set the status back.`;
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  const certify = (s: Snapshot, id: string) => {
    s.user = { ...s.user, id, licenseNumber: "A1", certificateType: "A&P" };
  };
  /**
   * A saved Ready card and the form's refusal for a signoff on it. Saved and
   * signed by the clock, as the form judges a signoff by the device's date.
   */
  function form(patch: Partial<TaskCardFields> = {}) {
    const s = demoSnapshot();
    const command = taskCardCommand();
    command.fields = { ...command.fields, steps: [], ...patch };
    const card = saveTaskCard(s, command);
    const refusal = (
      kind: "technician" | "inspection",
      edits: Partial<TaskCardFields> = {},
      stored: TaskCard = card,
    ) => {
      const dirty = Object.keys(edits).length > 0;
      const unsaved = dirty ? saveOf(stored, edits) : undefined;
      return taskCardSignoffRefusal(s, stored, unsaved, kind);
    };
    return { s, card, refusal };
  }

  it("lets a saved Ready card be signed, with or without unsaved changes", () => {
    const { s, refusal } = form();
    const before = structuredClone(s);
    expect(refusal("technician")).toBeUndefined();
    expect(refusal("technician", { findings: "Seal worn" })).toBeUndefined();
    expect(s).toEqual(before);
  });

  it("judges the status the form would save, not the stored one", () => {
    const draft = form({ status: "draft" });
    const refused = "Make the task ready before signing.";
    expect(draft.refusal("technician")).toBe(refused);
    expect(draft.refusal("technician", { status: "ready" })).toBeUndefined();
    expect(form().refusal("technician", { status: "draft" })).toBe(refused);
  });

  it("gives a refused save's messages, one per line", () => {
    const { refusal } = form();
    expect(refusal("technician", { title: "" })).toBe("Enter the title.");
    expect(refusal("technician", { completionDate: "9999-12-31" })).toBe(
      "Completion date cannot be in the future.",
    );
  });

  const SIGNING_DATE =
    "Enter a completion date (today or earlier) before signing or completing this job card.";
  // 23:30 on 3 Dec in Los Angeles: already 4 Dec in a records zone east of
  // it, whose date the server fills in.
  function datedAheadOfTheDevice() {
    vi.stubEnv("TZ", "America/Los_Angeles");
    vi.useFakeTimers({
      now: Date.parse("2026-12-04T07:30:00Z"),
      toFake: ["Date"],
    });
    expect(localDate()).toBe("2026-12-03");
    const s = demoSnapshot();
    const command = taskCardCommand();
    command.fields.steps = [];
    const card = saveTaskCard(s, command, Date.now(), { today: "2026-12-04" });
    expect(card).toMatchObject({
      completionDate: "2026-12-04",
      completionDateFilled: true,
    });
    return { s, card };
  }

  it("never finds a date the server filled in in the future, west of the records zone", () => {
    const { s, card } = datedAheadOfTheDevice();
    expect(
      taskCardSignoffRefusal(s, card, undefined, "technician"),
    ).toBeUndefined();
    const edited = saveOf(card, { findings: "Seal worn" });
    expect(
      taskCardSignoffRefusal(s, card, edited, "technician"),
    ).toBeUndefined();
  });

  it("refuses a date a person entered that is after the device's date, though the server takes it", () => {
    // 10:00 on 3 Dec in New York: the latest date anywhere, the bound the
    // server keeps, is already 4 Dec.
    vi.stubEnv("TZ", "America/New_York");
    vi.useFakeTimers({
      now: Date.parse("2026-12-03T15:00:00Z"),
      toFake: ["Date"],
    });
    expect([localDate(), latestLocalDate()]).toEqual([
      "2026-12-03",
      "2026-12-04",
    ]);
    const { s, card, refusal } = form();
    const tomorrow = { completionDate: "2026-12-04" };
    expect(refusal("technician", tomorrow)).toBe(SIGNING_DATE);
    expect(refusal("inspection", tomorrow)).toBe(SIGNING_DATE);
    const entered = saveTaskCard(s, saveOf(card, tomorrow));
    expect(entered.completionDateFilled).toBeUndefined();
    expect(refusal("technician", {}, entered)).toBe(SIGNING_DATE);
  });

  it("judges the save as the form sends it, a kept date included", () => {
    const { s, card } = datedAheadOfTheDevice();
    // Kept, the server's date is the person's, and after their own day.
    const kept = { ...saveOf(card), keepCompletionDate: true };
    expect(taskCardSignoffRefusal(s, card, kept, "technician")).toBe(
      SIGNING_DATE,
    );
    const inspectionUuid = s.inspections[0].uuid;
    const template = saveOf(card, { inspectionUuid });
    expect(taskCardSaveWarnings(s, template)).toEqual([]);
    expect(
      taskCardSaveWarnings(s, { ...template, keepCompletionDate: true }),
    ).toEqual([
      "Reusable templates contain instructions only. Record work results and completion on a work-order job card.",
    ]);
  });

  it("refuses a signoff whose unsaved status would close the card, saving nothing", () => {
    const { s, card, refusal } = form();
    const before = structuredClone(s);
    expect(refusal("technician", { status: "canceled" })).toBe(
      closes("canceled"),
    );
    expect(s).toEqual(before);
    const signed = saveTaskCard(s, {
      action: "sign",
      uuid: card.uuid,
      version: card.version,
      kind: "technician",
    });
    // Completing a signed card is a save that succeeds, and closes it.
    expect(refusal("technician", { status: "completed" }, signed)).toBe(
      closes("completed"),
    );
    certify(s, "inspector");
    expect(refusal("inspection", { status: "completed" }, signed)).toBe(
      closes("completed"),
    );
  });

  it("gives the reason a stored card is read-only, before anything its unsaved changes would do", () => {
    const { s, card, refusal } = form();
    const archived = "This job card is archived and read-only.";
    s.archivedTaskCards = [card];
    expect(refusal("technician")).toBe(archived);
    expect(refusal("technician", { title: "" })).toBe(archived);
    s.archivedTaskCards = [];
    s.user = { ...s.user, isAdmin: false, groupIds: [] };
    s.groups = [];
    const noAccess =
      "You need maintenance access to this aircraft to change or sign its job cards.";
    expect(refusal("technician")).toBe(noAccess);
    expect(refusal("technician", { findings: "Seal worn" })).toBe(noAccess);
  });

  it.each(["completed", "canceled"] as const)(
    "says to set a %s card back to Ready before signing it, unless the unsaved changes would do that",
    (status) => {
      const { s, card, refusal } = form();
      const signed = saveTaskCard(s, {
        action: "sign",
        uuid: card.uuid,
        version: card.version,
        kind: "technician",
      });
      const closed = saveTaskCard(s, saveOf(signed, { status }));
      const refused = `Set this ${status} job card back to Ready before signing it.`;
      expect(refusal("technician", {}, closed)).toBe(refused);
      // A save of changes that would be refused is what the button reports.
      expect(refusal("technician", { title: "" }, closed)).toBe(
        taskCardSaveWarnings(s, saveOf(closed, { title: "" })).join("\n"),
      );
      // A content change to a completed card sets it back to Ready first; to a
      // canceled card it leaves it canceled.
      expect(refusal("technician", { findings: "Seal worn" }, closed)).toBe(
        status === "completed" ? undefined : refused,
      );
      expect(
        refusal("technician", { status: "ready" }, closed),
      ).toBeUndefined();
    },
  );

  it("refuses an inspection signoff whose technician signoff the changes would clear", () => {
    const { s, card, refusal } = form();
    const signed = saveTaskCard(s, {
      action: "sign",
      uuid: card.uuid,
      version: card.version,
      kind: "technician",
    });
    expect(refusal("inspection", {}, signed)).toBe(
      "Inspection signoff must be by a different person than the technician.",
    );
    certify(s, "inspector");
    expect(refusal("inspection", {}, signed)).toBeUndefined();
    expect(
      refusal("inspection", { status: "awaiting-inspection" }, signed),
    ).toBeUndefined();
    expect(refusal("inspection", { findings: "Seal worn" }, signed)).toBe(
      CLEARS_TECHNICIAN,
    );
    expect(refusal("inspection", {}, card)).toBe(
      "Technician signoff is required before inspection signoff.",
    );
  });
});

describe("the notice that saving reopens a job card", () => {
  const NOTICE =
    "Saving these changes sets this job card back to Ready and clears its signoffs.";
  const CLEARS = "Saving these changes clears this job card's signoffs.";
  function completed(patch: Partial<TaskCardFields> = {}) {
    const s = demoSnapshot();
    const command = taskCardCommand();
    command.fields = { ...command.fields, steps: [], ...patch };
    const card = saveTaskCard(s, command, now);
    const signed = saveTaskCard(
      s,
      {
        action: "sign",
        uuid: card.uuid,
        version: card.version,
        kind: "technician",
      },
      now,
    );
    return {
      s,
      card: saveTaskCard(s, saveOf(signed, { status: "completed" }), now),
    };
  }

  it("is given for a change to the content of a completed, signed card", () => {
    const { s, card } = completed();
    const before = structuredClone(s);
    expect(
      taskCardReopenNotice(s, saveOf(card, { findings: "Seal worn" })),
    ).toBe(NOTICE);
    expect(s).toEqual(before);
  });

  it.each([
    ["a change of status only, which keeps the signoffs", { status: "ready" }],
    ["a save with no change", {}],
  ] as const)("is not given for %s", (_, edits) => {
    const { s, card } = completed();
    expect(taskCardReopenNotice(s, saveOf(card, edits))).toBeUndefined();
  });

  it.each([
    ["a move to draft", { status: "draft" }],
    [
      "a content change that also picks another status",
      { findings: "x", status: "in-progress" },
    ],
  ] as const)(
    "says only that the signoffs are cleared for %s, which does not set the card to Ready (L1)",
    (_, edits) => {
      const { s, card } = completed();
      expect(taskCardReopenNotice(s, saveOf(card, edits))).toBe(CLEARS);
    },
  );

  it("says the signoffs are cleared for a content change to a signed, canceled card (L1)", () => {
    const { s, card } = completed();
    const canceled = saveTaskCard(s, saveOf(card, { status: "canceled" }), now);
    expect(canceled.technicianSignoff).not.toBeNull();
    expect(taskCardReopenNotice(s, saveOf(canceled, { findings: "x" }))).toBe(
      CLEARS,
    );
    expect(
      taskCardReopenNotice(s, saveOf(canceled, { status: "ready" })),
    ).toBeUndefined();
  });

  it("says before an upload that a signed card loses its signoffs, and a completed one is set back to Ready (M4)", () => {
    const { s, card } = completed();
    expect(evidenceSignoffNotice(card)).toBe(
      "Adding evidence sets this job card back to Ready and clears its signoffs.",
    );
    const canceled = saveTaskCard(s, saveOf(card, { status: "canceled" }), now);
    expect(evidenceSignoffNotice(canceled)).toBe(
      "Adding evidence clears this job card's signoffs.",
    );
    expect(
      evidenceSignoffNotice({ ...card, technicianSignoff: null }),
    ).toBeUndefined();
  });

  it("is not given for a card that is not completed, or holds no signoff, or a save that would be refused", () => {
    const { s, card } = completed();
    expect(
      taskCardReopenNotice(s, saveOf(card, { findings: "x", title: "" })),
    ).toBeUndefined();
    const open = saveTaskCard(s, saveOf(card, { status: "in-progress" }), now);
    expect(
      taskCardReopenNotice(s, saveOf(open, { findings: "x" })),
    ).toBeUndefined();
    const unsigned = { ...card, technicianSignoff: null };
    s.taskCards = [unsigned];
    expect(
      taskCardReopenNotice(s, saveOf(unsigned, { findings: "x" })),
    ).toBeUndefined();
  });
});
