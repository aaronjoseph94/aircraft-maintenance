/**
 * Responsibility: Pins, through the real mutations, how a completed or
 *   canceled job card and a card of a closed work order are changed
 *   (ADR-0028): what a save stores, the signoffs and status it leaves, the
 *   refusals that stay, the change-log row, that nothing else is written,
 *   evidence on such a card, and that a canceled card no longer blocks its
 *   work order item.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/taskCards, convex/workOrders, convex/schema,
 *   convex/collections, src/data/demo, src/domain (taskCards, workOrders);
 *   tests/fixtures (task cards, work orders, derived columns).
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Doc, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { encode } from "./collections";
import { syncRecordNumber } from "./recordNumbers";
import { demoSnapshot } from "../src/data/demo";
import { taskCardCommand } from "../tests/fixtures/taskCards";
import { workOrderCommand } from "../tests/fixtures/workOrders";
import { expectDerivedColumns } from "../tests/fixtures/derivedColumns";
import {
  taskCardDefaults,
  taskCardFieldsSchema,
  taskCardSchema,
  type TaskCard,
  type TaskCardFields,
} from "../src/domain/taskCards";
import { workOrderSchema } from "../src/domain/workOrders";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PROGRAM = "demo-program";
const OTHER_PROGRAM = "other-program";
const DAY_MS = 86_400_000;
const [AIRCRAFT] = demoSnapshot().aircraft;
const CARD = "00000000-0000-4000-8000-0000000000c1";
const ORDER = "00000000-0000-4000-8000-0000000000d1";
const SIGNED_AT = Date.parse("2026-11-03T15:00:00Z");
const SIGNATURE = { userId: "signer", name: "Signer", at: SIGNED_AT };
const INSPECTOR = { ...SIGNATURE, userId: "inspector", name: "Inspector" };
const SIGNED_STEP = "00000000-0000-4000-8000-0000000000e1";
const PDF = new TextEncoder().encode("%PDF-1.4 test").buffer;
const ACCESS_DENIED = "Job card maintenance access denied.";
const PARTS_KEPT =
  "Parts used cannot change on a closed work order's job card.";

type Closed = "completed" | "canceled";
type OrderState = "none" | "open" | "completed" | "cancelled";
type Client = "tech" | "reader" | "outsider";
// A closed card beside an order in each state it can be in, and one with no
// order at all.
const CLOSED_CARDS: [Closed, OrderState][] = [
  ["completed", "none"],
  ["completed", "open"],
  ["completed", "completed"],
  ["canceled", "none"],
  ["canceled", "open"],
  ["canceled", "cancelled"],
];

afterEach(() => {
  vi.useRealTimers();
});

async function seedMember(
  ctx: MutationCtx,
  programUuid: string,
  name: string,
  permissions: ("read" | "maintenance")[],
) {
  const group = await ctx.db.insert("groups", {
    programUuid,
    name,
    aircraftIds: [programUuid === PROGRAM ? AIRCRAFT.uuid : "other-aircraft"],
    permissions,
  });
  const user = await ctx.db.insert("users", {
    name,
    active: true,
    isAdmin: false,
    groupIds: [group],
  });
  const session = await ctx.db.insert("authSessions", {
    userId: user,
    expirationTime: Date.now() + DAY_MS,
  });
  return { subject: `${user}|${session}` };
}

/** A work order of the demo aircraft in this state. */
function orderRow(status: "open" | "completed" | "cancelled") {
  const { registration, make, model, serial } = AIRCRAFT;
  const closed = status === "completed";
  return workOrderSchema.parse({
    uuid: ORDER,
    version: 1,
    number: "WO-1",
    aircraftUuid: AIRCRAFT.uuid,
    dateOpened: "2026-01-01",
    supervisor: "Chief inspector",
    scope: "Annual inspection",
    priority: "routine",
    status,
    completionDate: closed ? "2026-01-02" : "",
    releaseOutcome: closed ? "Approved for return to service." : "",
    recordedAt: 1,
    createdBy: "seed",
    aircraft: {
      registration,
      make,
      model,
      serial,
      totalSeconds: 0,
      hobbs: 0,
      tach: 0,
      meter: "hobbs",
      cycles: 0,
    },
    componentReadings: [],
    tasks: [],
  });
}

/** A card closed as the screens close it: both signoffs and a step's. */
function closedCard(status: Closed, order: OrderState): TaskCard {
  return taskCardSchema.parse({
    ...taskCardDefaults(AIRCRAFT.uuid),
    uuid: CARD,
    version: 4,
    cardNumber: "JC-1",
    title: "Replace the fuel filter",
    status,
    workOrderUuid: order === "none" ? "" : ORDER,
    completionDate: "2026-11-03",
    inspectionSignoffRequired: true,
    createdAt: 1,
    updatedAt: SIGNED_AT,
    createdBy: "seed",
    technicianSignoff: SIGNATURE,
    inspectionSignoff: INSPECTOR,
    stepSignoffs: { [SIGNED_STEP]: SIGNATURE },
  });
}

async function fixture(status: Closed, order: OrderState) {
  const t = convexTest(schema, modules);
  const subjects = await t.run(async (ctx) => {
    const s = demoSnapshot();
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    await ctx.db.insert("programs", {
      ...s.programs![0],
      uuid: OTHER_PROGRAM,
      name: "Other",
    });
    for (const i of s.inspections) await ctx.db.insert("inspections", i);
    if (order !== "none")
      await ctx.db.insert("workOrders", encode("workOrders", orderRow(order)));
    const card = encode("taskCards", closedCard(status, order));
    await ctx.db.insert("taskCards", card);
    await syncRecordNumber(ctx, "taskCards", card);
    return {
      tech: await seedMember(ctx, PROGRAM, "Tech", ["read", "maintenance"]),
      reader: await seedMember(ctx, PROGRAM, "Reader", ["read"]),
      outsider: await seedMember(ctx, OTHER_PROGRAM, "Outsider", [
        "read",
        "maintenance",
      ]),
    };
  });
  const send = (as: Client, command: object) =>
    t.withIdentity(subjects[as]).mutation(api.taskCards.save, {
      programUuid: as === "outsider" ? OTHER_PROGRAM : PROGRAM,
      payload: JSON.stringify(command),
    });
  const read = () =>
    t.run(async (ctx) => {
      const cards = (await ctx.db.query("taskCards").collect()).map((row) =>
        taskCardSchema.parse(JSON.parse(row.payload)),
      );
      const audit = await ctx.db.query("audit").collect();
      return { card: cards.find((c) => c.uuid === CARD)!, cards, audit };
    });
  /** Every other record: everything but the job cards and the change log. */
  const records = () =>
    t.run(async (ctx) => {
      const names = (Object.keys(schema.tables) as TableNames[]).filter(
        (name) => name !== "taskCards" && name !== "audit",
      );
      return Promise.all(
        names.map(async (name) => [name, await ctx.db.query(name).collect()]),
      );
    });
  const save = async (as: Client, patch: Partial<TaskCardFields>) => {
    const { card } = await read();
    return send(as, {
      action: "save",
      uuid: CARD,
      version: card.version,
      fields: { ...taskCardFieldsSchema.parse(card), ...patch },
    });
  };
  const sign = async (as: Client, kind: "technician" | "inspection") =>
    send(as, {
      action: "sign",
      uuid: CARD,
      version: (await read()).card.version,
      kind,
    });
  return { t, subjects, send, read, records, save, sign };
}

const refusal = (message: string) => ({ name: "ConvexError", data: message });
const names = (card: TaskCard) =>
  [card.technicianSignoff?.name, card.inspectionSignoff?.name].map(
    (name) => name ?? null,
  );

describe("saving a completed or canceled job card", () => {
  it.each(CLOSED_CARDS)(
    "stores a content change to a %s card (order %s), clearing its signoffs, and sets a completed card back to Ready (J1, J2, J6)",
    async (status, order) => {
      const { read, save, t } = await fixture(status, order);
      await save("tech", { findings: "Seal re-torqued" });
      const { card } = await read();
      expect(card).toMatchObject({
        version: 5,
        findings: "Seal re-torqued",
        status: status === "completed" ? "ready" : "canceled",
        stepSignoffs: {},
      });
      expect(names(card)).toEqual([null, null]);
      await expectDerivedColumns(t, "taskCards", [CARD]);
    },
  );

  it("takes a status change alone with the signoffs kept, and draft with them cleared (J7)", async () => {
    const { read, save } = await fixture("completed", "completed");
    await save("tech", { status: "in-progress" });
    expect((await read()).card).toMatchObject({
      status: "in-progress",
      technicianSignoff: SIGNATURE,
      inspectionSignoff: INSPECTOR,
    });
    await save("tech", { status: "draft" });
    expect(names((await read()).card)).toEqual([null, null]);
  });

  it("writes one change-log row for a reopening, with the signoffs in its before and none in its after (J15)", async () => {
    const { read, save, subjects } = await fixture("completed", "completed");
    const stored = (await read()).card;
    await save("tech", { findings: "Seal re-torqued" });
    const { card, audit } = await read();
    expect(audit).toHaveLength(1);
    const [row] = audit;
    expect(row).toMatchObject({
      programUuid: PROGRAM,
      action: "taskCard.save",
      entityUuid: CARD,
      aircraftUuid: AIRCRAFT.uuid,
    });
    expect(row).not.toHaveProperty("reason");
    expect(JSON.parse(row.before!)).toEqual(stored);
    expect(JSON.parse(row.after!)).toEqual(card);
    expect(names(JSON.parse(row.before!))).toEqual(["Signer", "Inspector"]);
    expect(names(JSON.parse(row.after!))).toEqual([null, null]);
    expect(row.actorId).toBe(subjects.tech.subject.split("|")[0]);
  });

  it.each(CLOSED_CARDS)(
    "writes nothing but the card and its change-log row when a %s card (order %s) is reopened (J13)",
    async (status, order) => {
      const { records, save, read } = await fixture(status, order);
      const before = await records();
      await save("tech", { findings: "Seal re-torqued" });
      expect(await records()).toEqual(before);
      expect((await read()).audit).toHaveLength(1);
    },
  );

  it("refuses to set a card back to completed without what completing needs (J10)", async () => {
    const { read, save } = await fixture("completed", "open");
    await save("tech", { findings: "Seal re-torqued" });
    await expect(save("tech", { status: "completed" })).rejects.toMatchObject(
      refusal(
        "Save the work, then record technician signoff before completing.\nRecord the required inspection signoff before completing.",
      ),
    );
    expect((await read()).card.status).toBe("ready");
  });

  it.each(CLOSED_CARDS)(
    "refuses a person without maintenance access, and another Flight Program's member, for a %s card (order %s) (J4)",
    async (status, order) => {
      const { read, records, save, send, sign } = await fixture(status, order);
      const before = { card: await read(), records: await records() };
      await expect(save("reader", { findings: "x" })).rejects.toMatchObject(
        refusal(ACCESS_DENIED),
      );
      await expect(sign("reader", "technician")).rejects.toMatchObject(
        refusal(ACCESS_DENIED),
      );
      await expect(
        send("outsider", {
          action: "sign",
          uuid: CARD,
          version: before.card.card.version,
          kind: "technician",
        }),
      ).rejects.toMatchObject(refusal(ACCESS_DENIED));
      expect({ card: await read(), records: await records() }).toEqual(before);
    },
  );

  it("refuses another Flight Program's member a change to a closed card, as it refuses one to an open card", async () => {
    const { read, records, send } = await fixture("completed", "completed");
    const before = { card: await read(), records: await records() };
    const stored = before.card.card;
    await expect(
      send("outsider", {
        action: "save",
        uuid: CARD,
        version: stored.version,
        fields: { ...taskCardFieldsSchema.parse(stored), findings: "x" },
      }),
    ).rejects.toMatchObject(refusal(ACCESS_DENIED));
    expect({ card: await read(), records: await records() }).toEqual(before);
  });

  it.each(CLOSED_CARDS)(
    "takes no signoff on a %s card (order %s) until it is Ready, and says so (J8)",
    async (status, order) => {
      const { read, records, sign } = await fixture(status, order);
      const before = { card: await read(), records: await records() };
      for (const kind of ["technician", "inspection"] as const)
        await expect(sign("tech", kind)).rejects.toMatchObject(
          refusal(
            `Set this ${status} job card back to Ready before signing it.`,
          ),
        );
      expect({ card: await read(), records: await records() }).toEqual(before);
    },
  );

  it("takes the technician's signoff once the card is set back to Ready (J8)", async () => {
    const { read, save, sign } = await fixture("canceled", "completed");
    await save("tech", { status: "ready" });
    await sign("tech", "technician");
    expect(names((await read()).card)[0]).toBe("Tech");
  });
});

describe("parts used on a closed work order's job card", () => {
  const part = (patch: object = {}) => ({
    uuid: "00000000-0000-4000-8000-0000000000f1",
    source: "non-stock" as const,
    stockUuid: "",
    locationUuid: "",
    partNumber: "FF-1",
    description: "Fuel filter",
    quantity: 1,
    serialLot: "",
    removedComponent: "",
    installedComponent: "",
    ...patch,
  });

  it.each([
    ["completed", "completed"],
    ["canceled", "cancelled"],
  ] as const)(
    "keeps the parts of a %s card (order %s) whatever else changes (J9)",
    async (status, order) => {
      const { read, records, save } = await fixture(status, order);
      const before = { card: await read(), records: await records() };
      await expect(
        save("tech", { findings: "x", partsUsed: [part()] }),
      ).rejects.toMatchObject(refusal(PARTS_KEPT));
      expect({ card: await read(), records: await records() }).toEqual(before);
      await save("tech", { findings: "x" });
      expect((await read()).card.findings).toBe("x");
    },
  );

  it.each([
    ["completed", "open"],
    ["canceled", "none"],
  ] as const)(
    "lets the parts of a %s card (order %s) change (J1)",
    async (status, order) => {
      const { read, save } = await fixture(status, order);
      await save("tech", { partsUsed: [part()] });
      expect((await read()).card.partsUsed).toEqual([part()]);
    },
  );
});

describe("evidence on a completed or canceled job card", () => {
  const file = (programUuid: string) => ({
    programUuid,
    taskCardUuid: CARD,
    category: "supporting-document" as const,
    name: "certificate.pdf",
    type: "application/pdf",
    bytes: PDF,
  });
  const evidenceRows = (t: Awaited<ReturnType<typeof fixture>>["t"]) =>
    t.run((ctx) => ctx.db.query("taskEvidence").collect());

  it.each(CLOSED_CARDS)(
    "files evidence on a %s card (order %s), which clears the signoffs and sets a completed card back to Ready (J11)",
    async (status, order) => {
      const { t, subjects, read } = await fixture(status, order);
      await t
        .withIdentity(subjects.tech)
        .action(api.taskCards.upload, file(PROGRAM));
      expect(await evidenceRows(t)).toHaveLength(1);
      const { card, audit } = await read();
      expect(card).toMatchObject({
        version: 5,
        status: status === "completed" ? "ready" : "canceled",
        stepSignoffs: {},
      });
      expect(names(card)).toEqual([null, null]);
      expect(audit.map((row) => row.action)).toEqual(["taskCard.evidence"]);
      expect(names(JSON.parse(audit[0].before!))).toEqual([
        "Signer",
        "Inspector",
      ]);
      await expectDerivedColumns(t, "taskCards", [CARD]);
    },
  );

  it("refuses evidence from a reader and from another Flight Program's member", async () => {
    const { t, subjects, read } = await fixture("completed", "completed");
    const before = await read();
    await expect(
      t
        .withIdentity(subjects.reader)
        .action(api.taskCards.upload, file(PROGRAM)),
    ).rejects.toThrow();
    await expect(
      t
        .withIdentity(subjects.outsider)
        .action(api.taskCards.upload, file(OTHER_PROGRAM)),
    ).rejects.toThrow();
    expect(await evidenceRows(t)).toEqual([]);
    expect(await read()).toEqual(before);
  });

  /** Evidence filed before the card's signoffs, as the screens file it. */
  async function withEvidence(
    status: Closed,
    signed: boolean,
    order: OrderState = "open",
  ) {
    const world = await fixture(status, order);
    const id = await world.t.run(async (ctx) => {
      const [row] = await ctx.db.query("taskCards").collect();
      if (!signed)
        await ctx.db.patch(row._id, {
          payload: JSON.stringify({
            ...JSON.parse(row.payload),
            technicianSignoff: null,
            inspectionSignoff: null,
            stepSignoffs: {},
          }),
        });
      return ctx.db.insert("taskEvidence", {
        taskCardUuid: CARD,
        storageId: await ctx.storage.store(new Blob(["x"])),
        name: "photo.jpg",
        size: 1,
        uploadedAt: 2,
        category: "photo",
      });
    });
    const remove = () =>
      world.t
        .withIdentity(world.subjects.tech)
        .mutation(api.taskCards.removeEvidence, { id, programUuid: PROGRAM });
    return { ...world, remove };
  }

  it.each(["completed", "canceled"] as const)(
    "removes evidence from a %s card of an open order that carries no signoff (J11)",
    async (status) => {
      const { t, remove } = await withEvidence(status, false);
      await remove();
      expect(await evidenceRows(t)).toEqual([]);
    },
  );

  it.each(["completed", "canceled"] as const)(
    "keeps evidence on a %s card that carries a signoff (J11)",
    async (status) => {
      const { t, remove } = await withEvidence(status, true);
      await expect(remove()).rejects.toMatchObject(
        refusal(
          "Evidence can be removed only from a job card that carries no signoff.",
        ),
      );
      expect(await evidenceRows(t)).toHaveLength(1);
    },
  );

  it.each([
    ["completed", "completed"],
    ["canceled", "cancelled"],
  ] as const)(
    "keeps the evidence of a %s card on a %s work order, signed or not (H1)",
    async (status, order) => {
      for (const signed of [true, false]) {
        const { t, remove } = await withEvidence(status, signed, order);
        await expect(remove()).rejects.toMatchObject(
          refusal(
            "Evidence cannot be removed from a closed work order's job card.",
          ),
        );
        expect(await evidenceRows(t)).toHaveLength(1);
      }
    },
  );

  it("keeps a closed order's evidence file through a reopening: the edit clears the signoffs, the removal is still refused (H1)", async () => {
    const { t, save, read, subjects } = await withEvidence(
      "completed",
      true,
      "completed",
    );
    await save("tech", { notesRemarks: "." });
    const { card } = await read();
    expect(card.status).toBe("ready");
    expect(names(card)).toEqual([null, null]);
    const [row] = await evidenceRows(t);
    await expect(
      t.withIdentity(subjects.tech).mutation(api.taskCards.removeEvidence, {
        id: row._id,
        programUuid: PROGRAM,
      }),
    ).rejects.toMatchObject(
      refusal(
        "Evidence cannot be removed from a closed work order's job card.",
      ),
    );
    expect(
      await t.run((ctx) => ctx.storage.getUrl(row.storageId)),
    ).not.toBeNull();
  });

  it("refuses evidence on an archived card, and its removal (J3)", async () => {
    const { t, subjects } = await fixture("completed", "completed");
    // Archiving moves the card out of the live job cards, evidence staying.
    const id = await t.run(async (ctx) => {
      const [row] = await ctx.db.query("taskCards").collect();
      await ctx.db.insert("archivedTaskCards", {
        uuid: CARD,
        aircraftUuid: AIRCRAFT.uuid,
        payload: row.payload,
      });
      await ctx.db.delete(row._id);
      return ctx.db.insert("taskEvidence", {
        taskCardUuid: CARD,
        storageId: await ctx.storage.store(new Blob(["x"])),
        name: "photo.jpg",
        size: 1,
        uploadedAt: 2,
        category: "photo",
      });
    });
    const tech = t.withIdentity(subjects.tech);
    await expect(
      tech.action(api.taskCards.upload, file(PROGRAM)),
    ).rejects.toThrow(
      "Maintenance access to this aircraft and an unarchived job card are required.",
    );
    await expect(
      tech.mutation(api.taskCards.removeEvidence, { id, programUuid: PROGRAM }),
    ).rejects.toMatchObject(refusal("Evidence not found."));
    expect(await evidenceRows(t)).toHaveLength(1);
  });
});

describe("what a completed or canceled card still refuses", () => {
  it.each(["completed", "canceled"] as const)(
    "refuses to link a %s card, which the screens never offer (M1)",
    async (status) => {
      const { send, read } = await fixture(status, "completed");
      const before = await read();
      await expect(
        send("tech", {
          action: "link",
          uuid: CARD,
          version: before.card.version,
          link: {
            kind: "inspection",
            uuid: demoSnapshot().inspections[0].uuid,
          },
        }),
      ).rejects.toMatchObject(
        refusal(`Set this ${status} job card back to Ready before linking it.`),
      );
      expect(await read()).toEqual(before);
    },
  );

  it("refuses a content edit of a canceled card that sends Completed, for the signoffs the edit clears (M2)", async () => {
    const { save, read } = await fixture("canceled", "open");
    const before = await read();
    await expect(
      save("tech", { status: "completed", findings: "Seal worn" }),
    ).rejects.toMatchObject(
      refusal(
        "Save the work, then record technician signoff before completing.\nRecord the required inspection signoff before completing.",
      ),
    );
    expect(await read()).toEqual(before);
  });

  it.each(["completed", "cancelled"] as const)(
    "refuses a loose card that joins a %s work order, and lets a card already on one stay (M3)",
    async (state) => {
      const loose = await fixture("completed", "none");
      await loose.t.run(async (ctx) => {
        await ctx.db.insert(
          "workOrders",
          encode("workOrders", orderRow(state)),
        );
      });
      await expect(
        loose.save("tech", { workOrderUuid: ORDER }),
      ).rejects.toMatchObject(
        refusal("Select an open work order for this aircraft."),
      );
      const onOrder = await fixture("completed", state);
      await onOrder.save("tech", { status: "ready" });
      expect((await onOrder.read()).card.status).toBe("ready");
    },
  );
});

describe("completing a work order item whose job cards are signed off or canceled", () => {
  beforeEach(() => vi.useFakeTimers());

  const SIGN_OFF =
    "Complete and sign off every job card for this item on this work order before marking it completed.";

  /** An open order with one inspection item and its template's copy. */
  async function orderWithItem() {
    const t = convexTest(schema, modules);
    const s = demoSnapshot();
    const template = {
      ...taskCardCommand().fields,
      inspectionUuid: s.inspections[0].uuid,
      steps: [],
    };
    const subject = await t.run(async (ctx) => {
      for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
      await ctx.db.insert("programs", s.programs![0]);
      for (const i of s.inspections) await ctx.db.insert("inspections", i);
      const userId = await ctx.db.insert("users", {
        name: "Maintainer",
        active: true,
        isAdmin: true,
      });
      const session = await ctx.db.insert("authSessions", {
        userId,
        expirationTime: Date.now() + DAY_MS,
      });
      await ctx.db.insert(
        "taskCards",
        encode(
          "taskCards",
          taskCardSchema.parse({
            ...template,
            uuid: crypto.randomUUID(),
            version: 1,
            cardNumber: "TEMPLATE-1",
            createdAt: 1,
            updatedAt: 1,
            createdBy: "seed",
            technicianSignoff: null,
            inspectionSignoff: null,
            stepSignoffs: {},
          }),
        ),
      );
      return `${userId}|${session}`;
    });
    const user = t.withIdentity({ subject });
    const command = workOrderCommand();
    const save = (payload: object) =>
      user.mutation(api.workOrders.save, {
        programUuid: PROGRAM,
        payload: JSON.stringify(payload),
      });
    await save(command);
    await save({
      action: "add",
      uuid: command.uuid,
      version: 1,
      source: { kind: "inspection", uuid: s.inspections[0].uuid },
    });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    return { t, command, save };
  }

  const readOrder = (t: Awaited<ReturnType<typeof orderWithItem>>["t"]) =>
    t.run(async (ctx) => {
      const rows = await ctx.db.query("workOrders").collect();
      const order = workOrderSchema.parse(JSON.parse(rows[0].payload));
      const cards = (await ctx.db.query("taskCards").collect()).filter(
        (c) => JSON.parse(c.payload).workOrderUuid,
      );
      return { order, cards };
    });

  const patchCard = (
    t: Awaited<ReturnType<typeof orderWithItem>>["t"],
    id: Doc<"taskCards">["_id"],
    patch: object,
  ) =>
    t.run(async (ctx) => {
      const row = (await ctx.db.get(id))!;
      await ctx.db.patch(id, {
        payload: JSON.stringify({ ...JSON.parse(row.payload), ...patch }),
      });
    });

  it("completes the item once its signed card is joined by a canceled one, and refuses it beside a card still open (K1, K2)", async () => {
    const { t, command, save } = await orderWithItem();
    const { order, cards } = await readOrder(t);
    expect(cards).toHaveLength(1);
    const copy = JSON.parse(cards[0].payload) as TaskCard;
    await patchCard(t, cards[0]._id, {
      status: "completed",
      technicianSignoff: SIGNATURE,
    });
    const extra = { ...copy, uuid: crypto.randomUUID(), cardNumber: "JC-X" };
    await t.run((ctx) =>
      ctx.db.insert(
        "taskCards",
        encode(
          "taskCards",
          taskCardSchema.parse({ ...extra, status: "ready" }),
        ),
      ),
    );
    const done = {
      ...command,
      version: order.version,
      tasks: order.tasks.map((task) => ({ ...task, status: "completed" })),
    };
    await expect(save(done)).rejects.toMatchObject(refusal(SIGN_OFF));
    const open = (await readOrder(t)).cards.find(
      (c) => JSON.parse(c.payload).uuid === extra.uuid,
    )!;
    await patchCard(t, open._id, { status: "canceled" });
    await save(done);
    expect((await readOrder(t)).order.tasks[0].status).toBe("completed");
  });
  it("refuses the item when its only card is canceled, as it refuses an item with no card (K3)", async () => {
    const { t, command, save } = await orderWithItem();
    const { order, cards } = await readOrder(t);
    await patchCard(t, cards[0]._id, { status: "canceled" });
    await expect(
      save({
        ...command,
        version: order.version,
        tasks: order.tasks.map((task) => ({ ...task, status: "completed" })),
      }),
    ).rejects.toMatchObject(
      refusal(
        "Add the associated job card templates to this work order before completing this item.",
      ),
    );
  });
});
