/**
 * Responsibility: Pins the simpler job card signoff: the status
 *   a new card starts in; the completion date a save and a technician
 *   signoff fill in, that the card remembers whether a person entered it,
 *   and how a person keeps the date the app filled in; the day a screen
 *   judges a date on; what may become a template; what counts as recorded
 *   work; and why a card is read-only: no access or archived, never
 *   completed, canceled or on a closed order.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/taskCards.ts, ./workOrders, ./model, ./rejection;
 *   tests/fixtures (task cards, work orders); src/data/demo.ts.
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { taskCardCommand } from "../../tests/fixtures/taskCards";
import { workOrderCommand } from "../../tests/fixtures/workOrders";
import {
  canUnlinkTaskCard,
  latestCompletionDate,
  saveTaskCard,
  signoffRefusals,
  taskCardDefaults,
  taskCardFieldsSchema,
  taskReadOnlyReason,
  taskWritable,
  type TaskCard,
  type TaskCardCommand,
  type TaskCardFields,
} from "./taskCards";
import { saveWorkOrder } from "./workOrders";
import { localDate, type Snapshot } from "./model";
import { Rejection } from "./rejection";

const now = Date.parse("2026-10-01T12:00:00Z");
// The records date the server would pass: neither the runtime's local date
// of `now` nor the latest date anywhere, so a fill names its source.
const RECORDS_DATE = "2026-09-30";
const numbering = { today: RECORDS_DATE };
const LATER = { today: "2026-10-01" };
const EARLIER = "2026-09-15";
const TEMPLATE_REFUSAL =
  "Reusable templates contain instructions only. Record work results and completion on a work-order job card.";
const FUTURE_DATE = "Completion date cannot be in the future.";
const SIGNING_DATE =
  "Enter a completion date (today or earlier) before signing or completing this job card.";

const create = (patch: Partial<TaskCardFields> = {}) => {
  const c = taskCardCommand();
  return { ...c, fields: { ...c.fields, steps: [], ...patch } };
};
const edit = (t: TaskCard, patch: Partial<TaskCardFields> = {}) => ({
  action: "save" as const,
  uuid: t.uuid,
  version: t.version,
  fields: { ...taskCardFieldsSchema.parse(t), ...patch },
});
/** A save by which the person keeps the date sent as the day of the work. */
const keep = (t: TaskCard, patch: Partial<TaskCardFields> = {}) => ({
  ...edit(t, patch),
  keepCompletionDate: true,
});
const sign = (
  t: TaskCard,
  kind: "technician" | "inspection",
): TaskCardCommand => ({
  action: "sign",
  uuid: t.uuid,
  version: t.version,
  kind,
});
const signature = (userId: string) => ({ userId, name: userId, at: now });
const linkTo = (t: TaskCard, uuid: string): TaskCardCommand => ({
  action: "link",
  uuid: t.uuid,
  version: t.version,
  link: { kind: "inspection", uuid },
});
/** Leaves a stored card as a work-order copy starts: no date, no mark. */
function undate(t: TaskCard) {
  t.completionDate = "";
  delete t.completionDateFilled;
}

/** A saved job card, and the stored copy tests alter in place. */
function world(patch: Partial<TaskCardFields> = {}) {
  const s = demoSnapshot();
  const card = saveTaskCard(s, create(patch), now, numbering);
  const stored = () => s.taskCards!.find((t) => t.uuid === card.uuid)!;
  return { s, card, stored, inspection: s.inspections[0].uuid };
}

/** Signs a card as its technician and then as a certificated inspector. */
function signBoth(s: Snapshot, card: TaskCard) {
  const technician = s.user;
  const signed = saveTaskCard(s, sign(card, "technician"), now, numbering);
  s.user = {
    ...technician,
    id: "inspector",
    licenseNumber: "A1",
    certificateType: "A&P",
  };
  const inspected = saveTaskCard(s, sign(signed, "inspection"), now, numbering);
  s.user = technician;
  return inspected;
}
const BOTH_SIGNED = {
  technicianSignoff: { userId: demoSnapshot().user.id },
  inspectionSignoff: { userId: "inspector" },
};

describe("the status a new card starts in", () => {
  it("starts a job card as Ready, and still takes Draft", () => {
    const aircraft = demoSnapshot().aircraft[0].uuid;
    expect(taskCardDefaults(aircraft).status).toBe("ready");
    expect(world().card.status).toBe("ready");
    expect(world({ status: "draft" }).card.status).toBe("draft");
  });

  it.each(["in-progress", "awaiting-inspection", "completed", "canceled"])(
    "refuses a new job card that starts as %s",
    (status) => {
      const s = demoSnapshot();
      const command = create({ status: status as TaskCardFields["status"] });
      expect(() => saveTaskCard(s, command, now)).toThrow(
        new Rejection("New job cards must start as Ready or Draft."),
      );
    },
  );

  it("keeps a new template in Draft, with no completion date", () => {
    const { s, inspection } = world();
    const template = saveTaskCard(
      s,
      create({ inspectionUuid: inspection }),
      now,
      numbering,
    );
    expect(template).toMatchObject({ status: "draft", completionDate: "" });
    expect(() =>
      saveTaskCard(
        s,
        create({ inspectionUuid: inspection, status: "canceled" }),
        now,
      ),
    ).toThrow("New job cards must start as Ready or Draft.");
  });
});

describe("the completion date fills itself", () => {
  it("fills a blank date with the records date on every save, and marks it filled in", () => {
    const { s, card, stored } = world();
    expect(card).toMatchObject({
      completionDate: RECORDS_DATE,
      completionDateFilled: true,
    });
    // A card stored before the rule, or copied onto a work order, has none.
    undate(stored());
    const saved = saveTaskCard(
      s,
      edit(stored(), { title: "Renamed" }),
      now,
      LATER,
    );
    expect(saved).toMatchObject({
      completionDate: LATER.today,
      completionDateFilled: true,
    });
  });

  it("keeps a filled-in date, still marked, when a save sends it back", () => {
    const { s, card } = world();
    const saved = saveTaskCard(s, edit(card, { title: "Renamed" }), now, LATER);
    expect(saved).toMatchObject({
      completionDate: RECORDS_DATE,
      completionDateFilled: true,
    });
  });

  it("marks a date a person sends as entered, and fills a cleared field again", () => {
    const { s, card } = world();
    const entered = saveTaskCard(
      s,
      edit(card, { completionDate: EARLIER }),
      now,
      numbering,
    );
    expect(entered.completionDate).toBe(EARLIER);
    expect(entered.completionDateFilled).toBeUndefined();
    const resaved = saveTaskCard(
      s,
      edit(entered, { title: "Renamed" }),
      now,
      LATER,
    );
    expect(resaved.completionDate).toBe(EARLIER);
    expect(resaved.completionDateFilled).toBeUndefined();
    const cleared = saveTaskCard(
      s,
      edit(resaved, { completionDate: "" }),
      now,
      LATER,
    );
    expect(cleared).toMatchObject({
      completionDate: LATER.today,
      completionDateFilled: true,
    });
  });

  it("takes the device's date where no records date is passed (the demo)", () => {
    const s = demoSnapshot();
    expect(saveTaskCard(s, create(), now).completionDate).toBe(localDate(now));
  });

  // A card stored before dates were marked holds its date the same way: a
  // date and no mark.
  it("never changes a date a person entered, on a save or a signoff", () => {
    const { s, card } = world({ completionDate: EARLIER });
    expect(card.completionDate).toBe(EARLIER);
    expect(card.completionDateFilled).toBeUndefined();
    const saved = saveTaskCard(s, edit(card, { title: "Renamed" }), now, LATER);
    expect(saved.completionDate).toBe(EARLIER);
    const signed = saveTaskCard(s, sign(saved, "technician"), now, LATER);
    expect(signed.completionDate).toBe(EARLIER);
    expect(signed.completionDateFilled).toBeUndefined();
  });

  it("brings a filled-in date up to the day the technician signs, and the inspection leaves it", () => {
    const { s, card } = world();
    expect(card.completionDate).toBe(RECORDS_DATE);
    const signed = saveTaskCard(s, sign(card, "technician"), now, LATER);
    expect(signed).toMatchObject({
      completionDate: LATER.today,
      completionDateFilled: true,
    });
    s.user = {
      ...s.user,
      id: "inspector",
      licenseNumber: "A1",
      certificateType: "A&P",
    };
    const inspected = saveTaskCard(
      s,
      sign(signed, "inspection"),
      now,
      numbering,
    );
    expect(inspected).toMatchObject({
      completionDate: LATER.today,
      completionDateFilled: true,
      inspectionSignoff: { userId: "inspector" },
    });
  });

  it("does not fill a blank date on a save that cancels the card", () => {
    const { s, stored } = world();
    undate(stored());
    const canceled = saveTaskCard(
      s,
      edit(stored(), { status: "canceled" }),
      now,
      numbering,
    );
    expect(canceled.completionDate).toBe("");
    expect(canceled.completionDateFilled).toBeUndefined();
  });

  it("still refuses a future date, entered or stored", () => {
    const { s, card, stored } = world();
    const future = "2026-10-03";
    expect(() =>
      saveTaskCard(s, edit(card, { completionDate: future }), now, numbering),
    ).toThrow(new Rejection(FUTURE_DATE));
    stored().completionDate = future;
    expect(() =>
      saveTaskCard(s, sign(card, "technician"), now, numbering),
    ).toThrow(new Rejection(SIGNING_DATE));
  });

  it("judges on a screen a date a person entered by the device's date, and never one the app filled in", () => {
    const { s, stored } = world();
    const today = "2026-10-01";
    const tomorrow = "2026-10-02";
    const UNSIGNED =
      "Technician signoff is required before inspection signoff.";
    // The app's date is the records zone's, which can be a day ahead.
    stored().completionDate = tomorrow;
    expect(signoffRefusals(stored(), s.user, today)).toEqual({
      technician: undefined,
      inspection: UNSIGNED,
    });
    expect(latestCompletionDate(stored(), today)).toBe(tomorrow);
    delete stored().completionDateFilled;
    expect(signoffRefusals(stored(), s.user, today)).toEqual({
      technician: SIGNING_DATE,
      inspection: SIGNING_DATE,
    });
    expect(signoffRefusals(stored(), s.user, tomorrow).technician).toBe(
      undefined,
    );
    expect(latestCompletionDate(stored(), today)).toBe(today);
    stored().completionDateFilled = true;
    expect(latestCompletionDate(stored(), "2026-10-03")).toBe("2026-10-03");
    expect(latestCompletionDate(undefined, today)).toBe(today);
  });

  it("clears the signoffs when a cleared date is refilled with another day's date", () => {
    const { s, card } = world();
    const signed = signBoth(s, card);
    // The same day the refill stores the date the card held: no change.
    const same = saveTaskCard(
      s,
      edit(signed, { completionDate: "" }),
      now,
      numbering,
    );
    expect(same).toMatchObject({
      completionDate: RECORDS_DATE,
      completionDateFilled: true,
      ...BOTH_SIGNED,
    });
    const refilled = saveTaskCard(
      s,
      edit(same, { completionDate: "" }),
      now,
      LATER,
    );
    expect(refilled).toMatchObject({
      completionDate: LATER.today,
      completionDateFilled: true,
      technicianSignoff: null,
      inspectionSignoff: null,
    });
  });

  it("fills a blank date when the technician signs, and refuses an inspection on an undated card", () => {
    const { s, card, stored } = world();
    undate(stored());
    expect(signoffRefusals(stored(), s.user, RECORDS_DATE).technician).toBe(
      undefined,
    );
    const signed = saveTaskCard(s, sign(card, "technician"), now, numbering);
    expect(signed).toMatchObject({
      completionDate: RECORDS_DATE,
      completionDateFilled: true,
      technicianSignoff: { userId: s.user.id, at: now },
    });
    undate(stored());
    s.user = {
      ...s.user,
      id: "inspector",
      licenseNumber: "A1",
      certificateType: "A&P",
    };
    // Only imported or older records reach the inspector undated.
    expect(signoffRefusals(stored(), s.user, RECORDS_DATE).inspection).toBe(
      SIGNING_DATE,
    );
    expect(() =>
      saveTaskCard(s, sign(stored(), "inspection"), now, LATER),
    ).toThrow(new Rejection(SIGNING_DATE));
  });

  it("refuses an undated signed card before the inspector's own checks, as the base did, but not an unsigned one", () => {
    const { s, stored } = world();
    undate(stored());
    expect(signoffRefusals(stored(), s.user, RECORDS_DATE).inspection).toBe(
      "Technician signoff is required before inspection signoff.",
    );
    // The same person, uncertified: the base said the date first.
    stored().technicianSignoff = signature(s.user.id);
    expect(signoffRefusals(stored(), s.user, RECORDS_DATE).inspection).toBe(
      SIGNING_DATE,
    );
  });

  it("keeps a signed card's date when the technician signs again", () => {
    const { s, card } = world();
    const signed = saveTaskCard(s, sign(card, "technician"), now, numbering);
    s.user = { ...s.user, id: "second-technician" };
    const again = saveTaskCard(s, sign(signed, "technician"), now, LATER);
    expect(again).toMatchObject({
      completionDate: RECORDS_DATE,
      completionDateFilled: true,
      technicianSignoff: { userId: "second-technician" },
    });
  });

  it("fills a blank date on completion, keeping the signoffs", () => {
    const { s, card, stored } = world();
    undate(stored());
    stored().technicianSignoff = signature("technician");
    const done = saveTaskCard(
      s,
      edit(stored(), { status: "completed" }),
      now,
      numbering,
    );
    expect(done).toMatchObject({
      uuid: card.uuid,
      status: "completed",
      completionDate: RECORDS_DATE,
      technicianSignoff: { userId: "technician" },
    });
  });

  it("keeps signoffs through a status change that fills the date, and clears them when a date is typed", () => {
    const legacy = () => {
      const w = world();
      undate(w.stored());
      w.stored().technicianSignoff = signature("technician");
      return w;
    };
    const kept = legacy();
    const moved = saveTaskCard(
      kept.s,
      edit(kept.stored(), { status: "awaiting-inspection" }),
      now,
      numbering,
    );
    expect(moved.completionDate).toBe(RECORDS_DATE);
    expect(moved.technicianSignoff).not.toBeNull();
    const typed = legacy();
    const dated = saveTaskCard(
      typed.s,
      edit(typed.stored(), { completionDate: EARLIER }),
      now,
      numbering,
    );
    expect(dated.technicianSignoff).toBeNull();
  });

  it("gives a card linked to a work order no date: linking is not a save", () => {
    const { s, card, stored } = world();
    undate(stored());
    const order = saveWorkOrder(s, workOrderCommand(), now);
    const linked = saveTaskCard(
      s,
      {
        action: "link",
        uuid: card.uuid,
        version: card.version,
        link: { kind: "workOrder", uuid: order.uuid },
      },
      now,
      numbering,
    );
    expect(linked).toMatchObject({
      workOrderUuid: order.uuid,
      completionDate: "",
    });
  });
});

describe("keeping the date the app filled in", () => {
  it("stores the date as the person's, which the technician's signoff leaves alone", () => {
    const { s, card } = world();
    expect(card.completionDateFilled).toBe(true);
    const kept = saveTaskCard(s, keep(card), now, LATER);
    expect(kept.completionDate).toBe(RECORDS_DATE);
    expect(kept.completionDateFilled).toBeUndefined();
    const signed = saveTaskCard(s, sign(kept, "technician"), now, LATER);
    expect(signed.completionDate).toBe(RECORDS_DATE);
    expect(signed.completionDateFilled).toBeUndefined();
  });

  it("keeps both signoffs, as the date does not change, and clears them with another date", () => {
    const { s, card } = world();
    const signed = signBoth(s, card);
    const kept = saveTaskCard(s, keep(signed), now, LATER);
    expect(kept).toMatchObject({
      completionDate: RECORDS_DATE,
      ...BOTH_SIGNED,
    });
    expect(kept.completionDateFilled).toBeUndefined();
    const other = world();
    const changed = saveTaskCard(
      other.s,
      keep(signBoth(other.s, other.card), { completionDate: EARLIER }),
      now,
      LATER,
    );
    expect(changed).toMatchObject({
      completionDate: EARLIER,
      technicianSignoff: null,
      inspectionSignoff: null,
    });
  });

  it("only ever removes the mark: false, a blank date and an entered date change nothing", () => {
    const { s, card } = world();
    const unkept = { ...edit(card), keepCompletionDate: false };
    const filled = saveTaskCard(s, unkept, now, LATER);
    expect(filled).toMatchObject({
      completionDate: RECORDS_DATE,
      completionDateFilled: true,
    });
    const blank = keep(filled, { completionDate: "" });
    expect(saveTaskCard(s, blank, now, LATER)).toMatchObject({
      completionDate: LATER.today,
      completionDateFilled: true,
    });
    const entered = world({ completionDate: EARLIER });
    for (const keepCompletionDate of [true, false]) {
      const again = { ...edit(entered.stored()), keepCompletionDate };
      const saved = saveTaskCard(entered.s, again, now, LATER);
      expect(saved.completionDate).toBe(EARLIER);
      expect(saved.completionDateFilled).toBeUndefined();
    }
  });

  it("is refused as a template, as any date a person entered is", () => {
    const { s, card, stored, inspection } = world();
    const refusal = new Rejection(TEMPLATE_REFUSAL);
    // Kept and linked in one save: the date is not dropped unannounced.
    expect(() =>
      saveTaskCard(s, keep(card, { inspectionUuid: inspection }), now, LATER),
    ).toThrow(refusal);
    expect(stored()).toEqual(card);
    const kept = saveTaskCard(s, keep(card), now, LATER);
    expect(() => saveTaskCard(s, linkTo(kept, inspection), now, LATER)).toThrow(
      refusal,
    );
    expect(stored()).toEqual(kept);
  });
});

describe("a filled-in date alone is not recorded work", () => {
  it("turns an untouched Ready card into a Draft template with no date", () => {
    const { s, card, inspection } = world();
    expect(card).toMatchObject({
      status: "ready",
      completionDate: RECORDS_DATE,
    });
    const template = saveTaskCard(s, linkTo(card, inspection), now, numbering);
    expect(template).toMatchObject({
      inspectionUuid: inspection,
      status: "draft",
      completionDate: "",
    });
    expect(template.completionDateFilled).toBeUndefined();
    const resaved = saveTaskCard(
      s,
      edit(template, { title: "Renamed" }),
      now,
      numbering,
    );
    expect(resaved.completionDate).toBe("");
  });

  it("saves the same card as a template from its form", () => {
    const { s, card, inspection } = world();
    const template = saveTaskCard(
      s,
      edit(card, { inspectionUuid: inspection }),
      now,
      numbering,
    );
    expect(template).toMatchObject({ status: "draft", completionDate: "" });
    expect(template.completionDateFilled).toBeUndefined();
  });

  it("refuses to make a template of a signed card, whatever status is sent", () => {
    const { s, card, stored, inspection } = world();
    const signed = saveTaskCard(s, sign(card, "technician"), now, numbering);
    for (const status of ["draft", "ready", "canceled"] as const)
      expect(() =>
        saveTaskCard(
          s,
          edit(signed, { status, inspectionUuid: inspection }),
          now,
          numbering,
        ),
      ).toThrow(new Rejection(TEMPLATE_REFUSAL));
    expect(() =>
      saveTaskCard(s, linkTo(signed, inspection), now, numbering),
    ).toThrow(new Rejection(TEMPLATE_REFUSAL));
    expect(stored()).toEqual(signed);
  });

  it("refuses a template a date a person entered, never dropping it", () => {
    const { s, card, stored, inspection } = world({ completionDate: EARLIER });
    const refusal = new Rejection(TEMPLATE_REFUSAL);
    expect(() =>
      saveTaskCard(s, linkTo(card, inspection), now, numbering),
    ).toThrow(refusal);
    expect(() =>
      saveTaskCard(
        s,
        edit(card, { inspectionUuid: inspection }),
        now,
        numbering,
      ),
    ).toThrow(refusal);
    expect(stored().completionDate).toBe(EARLIER);
    const dated = { inspectionUuid: inspection, completionDate: EARLIER };
    expect(() => saveTaskCard(s, create(dated), now, numbering)).toThrow(
      refusal,
    );
    // A date typed over the one the app filled in is a person's too.
    const filled = world();
    expect(() =>
      saveTaskCard(filled.s, edit(filled.card, dated), now, numbering),
    ).toThrow(refusal);
  });

  it("still refuses a signed or worked card as a template", () => {
    const signed = world();
    signed.stored().technicianSignoff = signature("technician");
    expect(() =>
      saveTaskCard(
        signed.s,
        linkTo(signed.card, signed.inspection),
        now,
        numbering,
      ),
    ).toThrow(new Rejection(TEMPLATE_REFUSAL));
    const worked = world();
    worked.stored().actualWork = "Replaced the seal";
    expect(() =>
      saveTaskCard(
        worked.s,
        linkTo(worked.card, worked.inspection),
        now,
        numbering,
      ),
    ).toThrow(new Rejection(TEMPLATE_REFUSAL));
    const underway = world();
    underway.stored().status = "in-progress";
    expect(() =>
      saveTaskCard(
        underway.s,
        linkTo(underway.card, underway.inspection),
        now,
        numbering,
      ),
    ).toThrow(new Rejection(TEMPLATE_REFUSAL));
  });

  it("lets a card whose only entry is a date be removed from its linked item", () => {
    const { s, inspection } = world();
    const template = saveTaskCard(
      s,
      create({ inspectionUuid: inspection }),
      now,
    );
    const link = { kind: "inspection" as const, uuid: inspection };
    const stored = s.taskCards!.find((t) => t.uuid === template.uuid)!;
    // No save stores a template with a date; set here to show that a date
    // alone decides nothing.
    stored.completionDate = EARLIER;
    expect(canUnlinkTaskCard(s, stored, link)).toBe(true);
    const removed = saveTaskCard(
      s,
      { action: "unlink", uuid: stored.uuid, version: stored.version, link },
      now,
    );
    expect(removed.inspectionUuid).toBe("");
    stored.actualLabor = 1;
    expect(canUnlinkTaskCard(s, stored, link)).toBe(false);
  });

  it("keeps a signed card on its linked item", () => {
    const { s, inspection } = world();
    const link = { kind: "inspection" as const, uuid: inspection };
    const template = saveTaskCard(
      s,
      create({ inspectionUuid: inspection }),
      now,
    );
    expect(canUnlinkTaskCard(s, template, link)).toBe(true);
    const signed = { ...template, technicianSignoff: signature("technician") };
    expect(canUnlinkTaskCard(s, signed, link)).toBe(false);
  });
});

describe("why a card is read-only", () => {
  const onOrder = () => {
    const s = demoSnapshot();
    const order = saveWorkOrder(s, workOrderCommand(), now);
    const card = saveTaskCard(s, create({ workOrderUuid: order.uuid }), now);
    return { s, order, card };
  };
  const reasons: [string, (w: ReturnType<typeof onOrder>) => void][] = [
    [
      "You need maintenance access to this aircraft to change or sign its job cards.",
      (w) => {
        w.s.user = { ...w.s.user, isAdmin: false, groupIds: [] };
        w.s.groups = [];
      },
    ],
    [
      "This job card is archived and read-only.",
      (w) => {
        w.s.archivedTaskCards = [w.card];
      },
    ],
  ];

  it("gives no reason for a card the user may change", () => {
    const w = onOrder();
    expect(taskReadOnlyReason(w.s, w.card)).toBeUndefined();
    expect(taskWritable(w.s, w.card)).toBe(true);
  });

  it.each(reasons)("says: %s", (reason, arrange) => {
    const w = onOrder();
    arrange(w);
    expect(taskReadOnlyReason(w.s, w.card)).toBe(reason);
    expect(taskWritable(w.s, w.card)).toBe(false);
  });

  it.each([
    ["completed", "completed"],
    ["canceled", "completed"],
    ["completed", "cancelled"],
    ["canceled", "open"],
  ] as const)(
    "gives no reason for a %s card on a %s order, which a correction may change",
    (status, orderStatus) => {
      const w = onOrder();
      w.card.status = status;
      w.s.workOrders!.find((o) => o.uuid === w.order.uuid)!.status =
        orderStatus;
      expect(taskReadOnlyReason(w.s, w.card)).toBeUndefined();
      expect(taskWritable(w.s, w.card)).toBe(true);
    },
  );
});
