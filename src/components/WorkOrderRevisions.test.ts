/**
 * Responsibility: Pins when a work order can be revised, the revise command
 *   sent, and how the current wording and earlier records are listed.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/WorkOrderRevisions.tsx, react-dom/server,
 *   src/data/demo.ts (seed), tests/fixtures/workOrders.ts.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Permission, Snapshot } from "../domain/model";
import {
  newWorkTask,
  saveWorkOrder,
  workOrderFieldsSchema,
  type WorkOrder,
  type WorkOrderCommand,
} from "../domain/workOrders";
import { workOrderCommand } from "../../tests/fixtures/workOrders";
import { WorkOrderRevisions } from "./WorkOrderRevisions";

const ui = vi.hoisted(() => ({
  submit: undefined as undefined | ((data: FormData) => Promise<void>),
  workspace: {} as Record<string, unknown>,
}));
vi.mock("./ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui")>();
  return {
    ...actual,
    AsyncForm: (props: Parameters<typeof actual.AsyncForm>[0]) => {
      ui.submit = props.onSubmit;
      return actual.AsyncForm(props);
    },
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => ui.workspace, {
    getState: () => ui.workspace,
  }),
}));
vi.mock("./LogbookPhotos", () => ({ LogbookPhotoStrip: () => null }));

const NOW = Date.parse("2026-10-02T12:00:00Z");
let s: Snapshot;
let sent: unknown[];

beforeEach(() => {
  s = demoSnapshot();
  sent = [];
  ui.workspace = {
    snapshot: s,
    online: true,
    connected: true,
    backend: { workOrder: async (command: unknown) => sent.push(command) },
  };
});

// A completed order for the first demo inspection, chosen for the logbook
// entry, revised `count` times.
function closedOrder(count = 0) {
  const command = workOrderCommand();
  const inspection = s.inspections[0];
  command.tasks = [
    {
      ...newWorkTask({ kind: "inspection", uuid: inspection.uuid }, "Inspect"),
      includeInLogbook: true,
    },
  ];
  const open = saveWorkOrder(s, command, NOW);
  let order = saveWorkOrder(
    s,
    {
      ...command,
      version: open.version,
      tasks: open.tasks.map((t) => ({ ...t, status: "completed" as const })),
      fields: {
        ...workOrderFieldsSchema.parse(open),
        status: "completed",
        completionDate: "2026-10-02",
        releaseOutcome: "Original release",
      },
    },
    NOW,
  );
  for (let n = 1; n <= count; n++)
    order = saveWorkOrder(s, revise(order, `Fix ${n}`), NOW + n);
  return order;
}

function revise(order: WorkOrder, reason: string): WorkOrderCommand {
  return {
    action: "revise",
    uuid: order.uuid,
    version: order.version,
    reason,
    fields: {
      supervisor: `Supervisor after ${reason}`,
      scope: order.scope,
      releaseOutcome: "Corrected release",
      workPerformed: `Work after ${reason}`,
    },
  };
}

function render(order: WorkOrder, initiallyEditing = false) {
  return renderToStaticMarkup(
    h(WorkOrderRevisions, {
      order,
      onDone: () => sent.push("done"),
      initiallyEditing,
    }),
  );
}

describe("WorkOrderRevisions", () => {
  // Was a "Revise work order" button on the work order screen; that screen
  // corrects through its own form now, so the panel lists history only and the
  // form opens from a job card's dialog (initiallyEditing).
  it("lists the revisions of a closed order and offers the form only when asked, with a connection and maintenance permission", () => {
    const command = workOrderCommand();
    expect(render(saveWorkOrder(s, command, NOW))).toBe("");
    const order = closedOrder(1);
    expect(render({ ...order, revisions: undefined })).toBe("");
    expect(render(order)).toContain("Revisions · Revision 1");
    expect(render(order)).not.toContain("Revise work order");
    expect(render(order)).not.toContain("<form");
    expect(render(order, true)).not.toContain('<fieldset disabled=""');
    ui.workspace.connected = false;
    expect(render(order, true)).toContain('<fieldset disabled=""');
    ui.workspace.connected = true;
    const permissions: Permission[] = ["read", "flight"];
    const group = { ...s.groups[0], programAdmin: false, permissions };
    s.user = { ...s.user, isAdmin: false, groupIds: [group.id] };
    s.groups = [group];
    expect(render(order, true)).toContain('<fieldset disabled=""');
  });

  it("sends the revised record with its reason", async () => {
    const order = closedOrder();
    const form = render(order, true);
    expect(form).toMatch(/name="releaseOutcome" required=""/);
    expect(form).toMatch(/name="workPerformed" required=""/);
    // Wording stored blank before closing required it may stay blank.
    const closeout = { ...order.closeout!, workPerformed: "" };
    expect(render({ ...order, closeout }, true)).not.toMatch(
      /name="workPerformed" required=""/,
    );
    const data = new FormData();
    for (const name of ["reason", "supervisor", "scope", "releaseOutcome"])
      data.set(name, `New ${name}`);
    data.set("workPerformed", "New wording");
    await ui.submit!(data);
    expect(sent).toEqual([
      {
        action: "revise",
        uuid: order.uuid,
        version: order.version,
        reason: "New reason",
        fields: {
          supervisor: "New supervisor",
          scope: "New scope",
          releaseOutcome: "New releaseOutcome",
          workPerformed: "New wording",
        },
      },
      "done",
    ]);
  });

  it("starts the wording from the latest revision, else the closeout", () => {
    const order = closedOrder();
    const closeout = { ...order.closeout!, workPerformed: "Closeout wording" };
    expect(render({ ...order, closeout }, true)).toContain(
      ">Closeout wording</textarea>",
    );
    expect(render(closedOrder(1), true)).toContain(
      ">Work after Fix 1</textarea>",
    );
  });

  // A revision that left a blank close-out blank, or a cancelled order's, says
  // what the logbook entry says.
  it("says no description was recorded for blank current wording", () => {
    const order = { ...closedOrder(1), revisedWorkPerformed: " " };
    expect(render(order)).toContain(
      ">No description of the work performed was recorded.</p>",
    );
  });

  it("lists earlier records newest first, the first as the original", () => {
    const html = render(closedOrder(2));
    expect(html).toContain("Revisions · Revision 2</h3>");
    const summaries = [...html.matchAll(/<summary>Revision (\d)/g)];
    expect(summaries.map((m) => m[1])).toEqual(["2", "1"]);
    expect(html).toContain("<h4>Record before revision 2</h4>");
    expect(html).toContain("<p>Supervisor: Supervisor after Fix 1</p>");
    expect(html).toContain("<h4>Original record</h4>");
    expect(html).toContain("<p>Reason: Fix 1</p>");
  });
});
