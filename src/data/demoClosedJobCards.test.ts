/**
 * Responsibility: Pins in the demo how a completed or canceled job card and a
 *   card of a closed work order are changed (ADR-0028), and that a canceled
 *   card no longer blocks its work order item, as the server does: the stored
 *   card, the refusals and the change-log row.
 * Layer: Test. Vitest suite over fake-indexeddb; never shipped in the build.
 * Dependencies: src/data/store.ts, src/data/local.ts, src/data/demo.ts,
 *   src/domain (taskCards, workOrders, model types); tests/fixtures (task
 *   cards, work orders).
 *
 * The demo mirrors convex/taskCards.ts and convex/workOrders.ts; the same
 * rules are pinned on the server in convex/closedJobCards.test.ts.
 */
import "fake-indexeddb/auto";
import { it, expect, vi } from "vitest";
import { readSnapshot, saveSnapshot } from "./local";
import { demoSnapshot } from "./demo";
import {
  saveTaskCard,
  taskCardFieldsSchema,
  type TaskCard,
  type TaskCardFields,
} from "../domain/taskCards";
import type { Snapshot } from "../domain/model";
import { newWorkTask, saveWorkOrder } from "../domain/workOrders";
import { taskCardCommand } from "../../tests/fixtures/taskCards";
import { workOrderCommand } from "../../tests/fixtures/workOrders";

const SIGNED = { userId: "demo-admin", name: "Alex Morgan", at: 1 };
const ACCESS_DENIED = "Job card maintenance access denied.";
const SIGN_OFF =
  "Complete and sign off every job card for this item on this work order before marking it completed.";
type Closed = "completed" | "canceled";
type OrderState = "open" | "completed";

// A demo workspace over its own copy of the seed, online.
async function demo(namespace: string, edit: (s: Snapshot) => void) {
  vi.stubGlobal("navigator", { onLine: true });
  const seed = demoSnapshot();
  edit(seed);
  await saveSnapshot(namespace + ":all", seed);
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true });
  return {
    backend: useWorkspace.getState().backend!,
    stored: async () => (await readSnapshot(namespace + ":all"))!,
  };
}

/** A card on the order, both signoffs recorded, then closed as given. */
function seedClosedCard(status: Closed, order: OrderState) {
  return (s: Snapshot) => {
    s.taskCards = [];
    s.workOrders = [];
    const placed = saveWorkOrder(s, workOrderCommand());
    const command = taskCardCommand();
    command.fields.workOrderUuid = placed.uuid;
    command.fields.steps = [];
    const card = saveTaskCard(s, command);
    s.taskCards = [
      {
        ...card,
        status,
        inspectionSignoffRequired: true,
        technicianSignoff: SIGNED,
        inspectionSignoff: { ...SIGNED, userId: "inspector", name: "Insp" },
      },
    ];
    s.workOrders = s.workOrders.map((w) => ({ ...w, status: order }));
  };
}

const cardOf = async (stored: () => Promise<Snapshot>) =>
  (await stored()).taskCards![0];
const edited = (card: TaskCard, patch: Partial<TaskCardFields>) => ({
  action: "save" as const,
  uuid: card.uuid,
  version: card.version,
  fields: { ...taskCardFieldsSchema.parse(card), ...patch },
});
const signed = (card: TaskCard) =>
  [card.technicianSignoff?.name, card.inspectionSignoff?.name].map(
    (name) => name ?? null,
  );

it.each<[Closed, OrderState]>([
  ["completed", "open"],
  ["completed", "completed"],
  ["canceled", "open"],
  ["canceled", "completed"],
])(
  "saves a content change to a %s card (order %s): signoffs cleared, a completed card set back to Ready, one change-log row (J1, J2, J6, J15)",
  async (status, order) => {
    const { backend, stored } = await demo(
      `demo-closed-${status}-${order}`,
      seedClosedCard(status, order),
    );
    const before = await cardOf(stored);
    const orderBefore = (await stored()).workOrders;
    await backend.taskCard(edited(before, { findings: "Seal re-torqued" }));
    const s = await stored();
    expect(s.taskCards![0]).toMatchObject({
      version: before.version + 1,
      findings: "Seal re-torqued",
      status: status === "completed" ? "ready" : "canceled",
      stepSignoffs: {},
    });
    expect(signed(s.taskCards![0])).toEqual([null, null]);
    expect(s.workOrders).toEqual(orderBefore);
    expect(s.audit[0]).toMatchObject({
      programUuid: "demo-program",
      action: "taskCard.save",
      entityUuid: before.uuid,
      aircraftUuid: before.aircraftUuid,
      before: JSON.stringify(before),
      after: JSON.stringify(s.taskCards![0]),
    });
    expect(s.audit[0]).not.toHaveProperty("reason");
  },
);

it.each<Closed>(["completed", "canceled"])(
  "takes no signoff on a %s card, and refuses a person without maintenance access (J8, J4)",
  async (status) => {
    const { backend, stored } = await demo(
      `demo-closed-sign-${status}`,
      seedClosedCard(status, "completed"),
    );
    const card = await cardOf(stored);
    const sign = (kind: "technician" | "inspection") =>
      backend.taskCard({
        action: "sign",
        uuid: card.uuid,
        version: card.version,
        kind,
      });
    const refused = `Set this ${status} job card back to Ready before signing it.`;
    await expect(sign("technician")).rejects.toThrow(refused);
    await expect(sign("inspection")).rejects.toThrow(refused);
    expect(await cardOf(stored)).toEqual(card);
  },
);

it("refuses a person without maintenance access a closed card, and keeps the parts of a closed order's card (J4, J9)", async () => {
  const noAccess = await demo("demo-closed-no-access", (s) => {
    seedClosedCard("completed", "completed")(s);
    s.user = { ...s.user, isAdmin: false, groupIds: [] };
    s.groups = [];
  });
  const card = await cardOf(noAccess.stored);
  await expect(
    noAccess.backend.taskCard(edited(card, { findings: "x" })),
  ).rejects.toThrow(ACCESS_DENIED);
  const keeps = await demo(
    "demo-closed-parts",
    seedClosedCard("completed", "completed"),
  );
  const closed = await cardOf(keeps.stored);
  await expect(
    keeps.backend.taskCard(
      edited(closed, {
        partsUsed: [
          {
            uuid: crypto.randomUUID(),
            source: "non-stock",
            stockUuid: "",
            locationUuid: "",
            partNumber: "FF-1",
            description: "Fuel filter",
            quantity: 1,
            serialLot: "",
            removedComponent: "",
            installedComponent: "",
          },
        ],
      }),
    ),
  ).rejects.toThrow(
    "Parts used cannot change on a closed work order's job card.",
  );
  expect(await cardOf(keeps.stored)).toEqual(closed);
});

it("files evidence on a completed card, which sets it back to Ready with its signoffs cleared, and keeps evidence on a signed card (J11)", async () => {
  const { backend, stored } = await demo(
    "demo-closed-evidence",
    seedClosedCard("completed", "open"),
  );
  const card = await cardOf(stored);
  const file = new File(["%PDF-1.4"], "scan.pdf", { type: "application/pdf" });
  await backend.attachTaskEvidence(card.uuid, "photo", file);
  const s = await stored();
  expect(s.taskCards![0]).toMatchObject({
    version: card.version + 1,
    status: "ready",
    stepSignoffs: {},
  });
  expect(signed(s.taskCards![0])).toEqual([null, null]);
  expect(s.audit[0]).toMatchObject({
    action: "taskCard.evidence",
    before: JSON.stringify(card),
  });
  // A signed card keeps its evidence: sign it again, then try to remove.
  await backend.taskCard({
    action: "sign",
    uuid: card.uuid,
    version: s.taskCards![0].version,
    kind: "technician",
  });
  const [evidence] = (await stored()).taskEvidence!;
  await expect(backend.removeTaskEvidence(evidence.uuid)).rejects.toThrow(
    "Evidence can be removed only from a job card that carries no signoff.",
  );
});

it("keeps the evidence of a card on a closed work order through a reopening, and refuses to link a closed card (H1, M1)", async () => {
  const { backend, stored } = await demo(
    "demo-closed-order-evidence",
    seedClosedCard("completed", "completed"),
  );
  const card = await cardOf(stored);
  const file = new File(["%PDF-1.4"], "scan.pdf", { type: "application/pdf" });
  await backend.attachTaskEvidence(card.uuid, "photo", file);
  const [evidence] = (await stored()).taskEvidence!;
  expect(signed(await cardOf(stored))).toEqual([null, null]);
  await expect(backend.removeTaskEvidence(evidence.uuid)).rejects.toThrow(
    "Evidence cannot be removed from a closed work order's job card.",
  );
  expect((await stored()).taskEvidence).toHaveLength(1);
  const canceled = await demo(
    "demo-closed-link",
    seedClosedCard("canceled", "open"),
  );
  const closed = await cardOf(canceled.stored);
  await expect(
    canceled.backend.taskCard({
      action: "link",
      uuid: closed.uuid,
      version: closed.version,
      link: { kind: "inspection", uuid: demoSnapshot().inspections[0].uuid },
    }),
  ).rejects.toThrow(
    "Set this canceled job card back to Ready before linking it.",
  );
});

it("completes an item whose job cards are signed off or canceled, and refuses it beside one still open (K1)", async () => {
  const command = workOrderCommand();
  const { backend, stored } = await demo("demo-closed-item", (s) => {
    s.taskCards = [];
    s.workOrders = [];
    const template = taskCardCommand();
    template.fields.inspectionUuid = s.inspections[0].uuid;
    saveTaskCard(s, template);
    command.tasks = [
      newWorkTask({ kind: "inspection", uuid: s.inspections[0].uuid }, "Insp"),
    ];
    const order = saveWorkOrder(s, command);
    const copy = s.taskCards!.find((t) => t.workOrderUuid === order.uuid)!;
    const extra = { ...copy, uuid: crypto.randomUUID(), cardNumber: "JC-X" };
    s.taskCards = [
      ...s.taskCards!.filter((t) => t.uuid !== copy.uuid),
      { ...copy, status: "completed", technicianSignoff: SIGNED },
      { ...extra, status: "ready" },
    ];
  });
  const order = (await stored()).workOrders![0];
  const done = {
    ...command,
    version: order.version,
    tasks: order.tasks.map((task) => ({
      ...task,
      status: "completed" as const,
    })),
  };
  await expect(backend.workOrder(done)).rejects.toThrow(SIGN_OFF);
  const open = (await stored()).taskCards!.find(
    (t) => t.cardNumber === "JC-X",
  )!;
  await backend.taskCard(edited(open, { status: "canceled" }));
  await backend.workOrder(done);
  expect((await stored()).workOrders![0].tasks[0].status).toBe("completed");
});
