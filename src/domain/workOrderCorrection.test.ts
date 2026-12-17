/**
 * Responsibility: Pins what a save may change on a closed work order: every
 *   field of the stored order and of its items is either correctable or
 *   refused, and a round trip of an untouched order changes nothing.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/workOrderCorrection.ts, ./workOrders,
 *   src/data/demo.ts (seed), tests/fixtures/workOrders.ts.
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  workOrderCommand,
  workOrderComponent,
} from "../../tests/fixtures/workOrders";
import {
  changesClosedOrder,
  closeoutDatesApart,
  componentCorrectionDateRefusal,
  closedOrderChangeRefusal,
  CLOSED_CHANGE_REFUSAL,
  CLOSED_STATUS_REFUSAL,
  proposedClosedOrder,
} from "./workOrderCorrection";
import {
  componentReading,
  newWorkTask,
  saveWorkOrder,
  workOrderFieldsSchema,
  workOrderSchema,
  type WorkOrder,
} from "./workOrders";

const NOW = Date.parse("2026-10-02T12:00:00Z");
// Written out, not imported, so widening the lists in the module fails here.
const CORRECTABLE_ORDER_FIELDS = [
  "dateOpened",
  "supervisor",
  "scope",
  "priority",
  "completionDate",
  "releaseOutcome",
];
const CORRECTABLE_ITEM_FIELDS = ["notes", "partsDelay", "maintenanceReference"];
// Set by every correction; not part of the record a person corrects.
const BOOKKEEPING = ["revisions", "revisedWorkPerformed", "version"];

function closedOrder() {
  const s = demoSnapshot();
  const command = workOrderCommand();
  command.tasks = [
    {
      ...newWorkTask({ kind: "manual", uuid: "a" }, "First"),
      notes: "n1",
      includeInLogbook: true,
    },
    newWorkTask({ kind: "manual", uuid: "b" }, "Second"),
  ];
  const open = saveWorkOrder(s, command, NOW);
  const order = saveWorkOrder(
    s,
    {
      ...command,
      version: open.version,
      tasks: open.tasks.map((t) => ({ ...t, status: "completed" as const })),
      fields: {
        ...workOrderFieldsSchema.parse(open),
        status: "completed",
        completionDate: "2026-10-02",
        releaseOutcome: "Released",
      },
    },
    NOW,
  );
  // A header reading the order recorded when it was opened.
  const engine = workOrderComponent();
  const reading = componentReading(engine, s.aircraft[0], "2026-10-02", NOW);
  return { ...order, componentReadings: [reading] };
}

// The save a form sends for an order it changed nothing in.
function untouched(order: WorkOrder) {
  return {
    action: "save" as const,
    uuid: order.uuid,
    version: order.version,
    fields: workOrderFieldsSchema.parse(order),
    componentUuids: order.componentReadings.map((r) => r.componentUuid),
    tasks: order.tasks,
  };
}

// A value that differs from `value` in kind-appropriate ways, so any field
// of the schema can be changed without knowing its type.
function changed(value: unknown): unknown {
  if (typeof value === "string") return value + "x";
  if (typeof value === "number") return value + 1;
  if (typeof value === "boolean") return !value;
  if (Array.isArray(value)) return [...value, "extra"];
  if (value && typeof value === "object") return { ...value, extra: "x" };
  return "x";
}

describe("closedOrderChangeRefusal", () => {
  it("allows a save that changes only the correctable fields", () => {
    const stored = closedOrder();
    const proposed: WorkOrder = {
      ...stored,
      ...Object.fromEntries(
        CORRECTABLE_ORDER_FIELDS.map((key) => [
          key,
          key === "priority"
            ? "urgent"
            : key.endsWith("Date")
              ? "2026-10-01"
              : "changed",
        ]),
      ),
      tasks: stored.tasks.map((t) => ({
        ...t,
        notes: "new note",
        partsDelay: "late",
        maintenanceReference: "AMM 1",
      })),
    };
    expect(closedOrderChangeRefusal(stored, proposed)).toBeUndefined();
    expect(changesClosedOrder(stored, proposed)).toBe(true);
  });

  // Generated from the schema: a field added later is refused here until a
  // person lists it as correctable.
  it.each(Object.keys(workOrderSchema.shape))(
    "order field %s is correctable or refused",
    (key) => {
      const stored = closedOrder();
      const proposed = { ...stored, [key]: changed(Reflect.get(stored, key)) };
      const allowed = [...CORRECTABLE_ORDER_FIELDS, ...BOOKKEEPING];
      if (key === "status")
        expect(closedOrderChangeRefusal(stored, proposed)).toBe(
          CLOSED_STATUS_REFUSAL,
        );
      else if (allowed.includes(key))
        expect(closedOrderChangeRefusal(stored, proposed)).toBeUndefined();
      else
        expect(closedOrderChangeRefusal(stored, proposed)).toBe(
          CLOSED_CHANGE_REFUSAL,
        );
    },
  );

  it.each(Object.keys(workOrderSchema.shape.tasks.element.shape))(
    "item field %s is correctable or refused",
    (key) => {
      const stored = closedOrder();
      const [first, ...rest] = stored.tasks;
      const item = { ...first, [key]: changed(Reflect.get(first, key)) };
      const proposed = { ...stored, tasks: [item, ...rest] };
      expect(closedOrderChangeRefusal(stored, proposed)).toBe(
        CORRECTABLE_ITEM_FIELDS.includes(key)
          ? undefined
          : CLOSED_CHANGE_REFUSAL,
      );
    },
  );

  it("locks a key the schema does not know, on the order and on an item", () => {
    const stored = closedOrder();
    const onOrder = { ...stored, madeUp: 1 };
    const onItem = {
      ...stored,
      tasks: [{ ...stored.tasks[0], madeUp: 1 }, ...stored.tasks.slice(1)],
    };
    expect(closedOrderChangeRefusal(stored, onOrder)).toBe(
      CLOSED_CHANGE_REFUSAL,
    );
    expect(closedOrderChangeRefusal(stored, onItem)).toBe(
      CLOSED_CHANGE_REFUSAL,
    );
  });

  it("refuses an item added, removed or reordered", () => {
    const stored = closedOrder();
    const [first, second] = stored.tasks;
    const proposals = [
      { ...stored, tasks: [first] },
      { ...stored, tasks: [second, first] },
      { ...stored, tasks: [...stored.tasks, { ...first, uuid: "other" }] },
    ];
    for (const proposed of proposals)
      expect(closedOrderChangeRefusal(stored, proposed)).toBe(
        CLOSED_CHANGE_REFUSAL,
      );
  });

  it("names the status before anything else that changed", () => {
    const stored = closedOrder();
    const proposed = { ...stored, status: "open" as const, number: "WO-X" };
    expect(closedOrderChangeRefusal(stored, proposed)).toBe(
      CLOSED_STATUS_REFUSAL,
    );
  });

  it("ignores key order", () => {
    const stored = closedOrder();
    const proposed = Object.fromEntries(
      Object.entries(stored).reverse(),
    ) as WorkOrder;
    expect(closedOrderChangeRefusal(stored, proposed)).toBeUndefined();
    expect(changesClosedOrder(stored, proposed)).toBe(false);
  });
});

describe("proposedClosedOrder", () => {
  it("reads an untouched round trip of the order as no change", () => {
    const stored = closedOrder();
    const proposed = proposedClosedOrder(stored, untouched(stored));
    expect(closedOrderChangeRefusal(stored, proposed)).toBeUndefined();
    expect(changesClosedOrder(stored, proposed)).toBe(false);
  });

  it("keeps the stored number for a blank one and the stored component work", () => {
    const stored = closedOrder();
    const command = untouched(stored);
    command.fields = { ...command.fields, number: "" };
    const proposed = proposedClosedOrder(stored, command);
    expect(proposed.number).toBe(stored.number);
    expect(proposed.componentWork).toEqual(stored.componentWork);
  });

  it("asks for the changes it is given, so a locked one is refused", () => {
    const stored = closedOrder();
    const command = untouched(stored);
    const proposals = [
      { ...command, componentUuids: [] },
      { ...command, componentUuids: ["unknown"] },
      { ...command, tasks: [{ ...stored.tasks[0], status: "open" }] },
    ];
    for (const edit of proposals)
      expect(
        closedOrderChangeRefusal(
          stored,
          proposedClosedOrder(stored, edit as typeof command),
        ),
      ).toBe(CLOSED_CHANGE_REFUSAL);
  });
});

describe("componentCorrectionDateRefusal", () => {
  const closedOn = "2026-10-02";
  const withCompliance = (order: WorkOrder, date: string): WorkOrder => ({
    ...order,
    closeout: {
      ...order.closeout!,
      compliance: [{ uuid: "i", kind: "inspection", description: "A", date }],
    },
  });

  it("names the date to set back to while the completion date was corrected", () => {
    const order = withCompliance(closedOrder(), closedOn);
    const corrected = { ...order, completionDate: "2025-12-31" };
    expect(componentCorrectionDateRefusal(corrected)).toBe(
      `This work order's completion date was corrected after close-out, which dated its records ${closedOn}. Set the completion date back to ${closedOn} with Save correction, correct the component work, then change the date again.`,
    );
  });

  it("allows it while every close-out record carries the completion date, or none was dated", () => {
    const order = withCompliance(closedOrder(), closedOn);
    expect(
      componentCorrectionDateRefusal({ ...order, completionDate: closedOn }),
    ).toBeUndefined();
    expect(
      componentCorrectionDateRefusal({ ...order, closeout: undefined }),
    ).toBeUndefined();
  });
});

describe("closeoutDatesApart", () => {
  const withRecords = (order: WorkOrder): WorkOrder => ({
    ...order,
    closeout: {
      ...order.closeout!,
      compliance: [
        { uuid: "i", kind: "inspection", description: "A", date: "2026-10-02" },
        { uuid: "j", kind: "inspection", description: "B", date: "2026-10-02" },
      ],
      componentWork: [],
    },
  });

  it("lists the recorded dates a different completion date leaves behind, once each", () => {
    const order = withRecords(closedOrder());
    expect(closeoutDatesApart(order, "2026-09-30")).toEqual(["2026-10-02"]);
    expect(closeoutDatesApart(order, "")).toEqual(["2026-10-02"]);
  });

  it("is empty when the date matches, or nothing was recorded", () => {
    const order = withRecords(closedOrder());
    expect(closeoutDatesApart(order, "2026-10-02")).toEqual([]);
    const none = { ...order, closeout: { ...order.closeout!, compliance: [] } };
    expect(closeoutDatesApart(none, "2026-09-30")).toEqual([]);
    expect(closeoutDatesApart({ ...order, closeout: undefined }, "x")).toEqual(
      [],
    );
  });

  it("counts component work dates too", () => {
    const order = withRecords(closedOrder());
    const work = {
      componentUuid: "engine",
      version: 0,
      action: "repair" as const,
      description: "",
      reference: "",
      date: "2026-10-01",
    };
    const withWork = {
      ...order,
      closeout: {
        ...order.closeout!,
        componentWork: [
          {
            ...work,
            before: order.closeout!.components as never,
            after: {} as never,
          },
        ],
      },
    } as unknown as WorkOrder;
    expect(closeoutDatesApart(withWork, "2026-09-30")).toEqual([
      "2026-10-01",
      "2026-10-02",
    ]);
  });
});
