/**
 * Responsibility: Pins the work orders screen and the Add to work order
 *   button: listing and counts, saving and closing an order, staged task
 *   removal, requested work, and which orders can take an item.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/WorkOrders.tsx, react-dom/server,
 *   src/domain/workOrders.ts, src/data/demo.ts (seed), tests/fixtures.
 *
 * Server rendering keeps no state, so the mocks keep the state of the screen,
 * the work order form and the button by component name between renders, and
 * capture click and change handlers by text or label and forms by label.
 * Child panels with their own suites render nothing here.
 */
// @vitest-environment node
import {
  createElement as h,
  type FunctionComponent,
  type ReactElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { localDate, type Snapshot } from "../domain/model";
import {
  newWorkTask,
  saveWorkOrder,
  type WorkOrder,
} from "../domain/workOrders";
import {
  taskCardDefaults,
  taskCardSchema,
  type TaskCard,
} from "../domain/taskCards";
import { workOrderCommand } from "../../tests/fixtures/workOrders";
import { AddToWorkOrder, WorkOrders } from "./WorkOrders";

type Props = Record<string, unknown>;
type Handler = (event?: unknown) => unknown;
const ui = vi.hoisted(() => {
  const tracked = new Set(["WorkOrders", "WorkOrderForm", "AddToWorkOrder"]);
  const frames: { id: string; next: number }[] = [];
  const wrappers = new Map<unknown, unknown>();
  // Runs a tracked component inside a frame, so its useState calls are kept.
  const track = <P extends object>(type: FunctionComponent<P>) => {
    if (!wrappers.has(type))
      wrappers.set(type, (props: P) => {
        frames.push({ id: type.name, next: 0 });
        try {
          return type(props);
        } finally {
          frames.pop();
        }
      });
    return wrappers.get(type) as FunctionComponent<P>;
  };
  return {
    tracked,
    frames,
    track,
    states: new Map<string, unknown[]>(),
    clicks: new Map<string, Handler[]>(),
    forms: new Map<string, (data: FormData) => Promise<void>>(),
    changes: new Map<string, (data: FormData) => void>(),
    workspace: {} as Props,
    confirm: vi.fn(),
    none: (names: string[]) =>
      Object.fromEntries(names.map((name) => [name, () => null])),
  };
});
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const frame = ui.frames.at(-1);
      if (!frame) return react.useState(initial);
      const slots = ui.states.get(frame.id) ?? [];
      ui.states.set(frame.id, slots);
      const slot = frame.next++;
      if (!(slot in slots)) slots[slot] = initial;
      const set = (update: unknown) => {
        slots[slot] =
          typeof update === "function" ? update(slots[slot]) : update;
      };
      return [slots[slot], set];
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import("react/jsx-dev-runtime")>();
  const textOf = (node: unknown): string => {
    if (typeof node === "string" || typeof node === "number")
      return String(node);
    if (Array.isArray(node)) return node.map(textOf).join("");
    return "";
  };
  return {
    ...runtime,
    jsxDEV: (...args: Parameters<typeof runtime.jsxDEV>) => {
      const [type, props] = [args[0], args[1] as Props];
      const handler = props.onClick as Handler | undefined;
      const name = String(props["aria-label"] ?? textOf(props.children).trim());
      if (type === "button" && handler)
        ui.clicks.set(name, [...(ui.clicks.get(name) ?? []), handler]);
      if (typeof type === "function" && ui.tracked.has(type.name))
        args[0] = ui.track(type as FunctionComponent);
      return runtime.jsxDEV(...args);
    },
  };
});
vi.mock("./ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui")>();
  return {
    ...actual,
    AsyncForm: (props: Parameters<typeof actual.AsyncForm>[0]) => {
      ui.forms.set(props.submitLabel ?? "Save", props.onSubmit);
      if (props.onChange)
        ui.changes.set(props.submitLabel ?? "Save", props.onChange);
      return actual.AsyncForm(props);
    },
    Field: (props: Parameters<typeof actual.Field>[0]) => {
      const control = (props.children as { props: Props }).props;
      if (control.onChange)
        ui.clicks.set(props.label, [control.onChange as Handler]);
      return actual.Field(props);
    },
  };
});
vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  createPortal: (node: unknown) => node,
}));
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => ui.workspace, {
    getState: () => ui.workspace,
  }),
}));
const pages = vi.hoisted(() => ({
  older: [] as WorkOrder[],
  list: undefined as unknown,
}));
vi.mock("../data/historyPages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../data/historyPages")>();
  return {
    ...actual,
    useHistoryPages: (list: unknown) => {
      pages.list = list;
      return {
        ...actual.NO_HISTORY,
        records: { ...actual.NO_HISTORY.records, workOrders: pages.older },
        loading: false,
        error: "",
        offline: false,
        loadOlder: () => {},
      };
    },
  };
});
vi.mock("./PartsRequests", () => ui.none(["RequestPartsButton"]));
vi.mock("./RequestedComponentMovement", () =>
  ui.none(["RequestedComponentMovement"]),
);
vi.mock("./ComponentCloseoutCorrection", () =>
  ui.none(["ComponentCloseoutCorrection"]),
);
vi.mock("./WorkOrderRevisions", () => ui.none(["WorkOrderRevisions"]));
vi.mock("./WorkOrderCosts", () => ui.none(["WorkOrderCosts"]));
vi.mock("./WorkOrderComponentWork", () => ui.none(["WorkOrderComponentWork"]));
vi.mock("./ReleaseStatements", () => ui.none(["ReleaseStatements"]));
vi.mock("./LogbookWording", () => ui.none(["LogbookWording"]));
vi.mock("./LogbookSample", () => ui.none(["LogbookSample"]));
vi.mock("./LogbookEntry", () => ui.none(["LogbookEntryButton"]));
vi.mock("./TaskCards", () =>
  ui.none(["ArchivedJobCardButton", "LinkedTaskCards", "WorkItemJobCards"]),
);

const now = Date.parse("2026-10-02T12:00:00Z");
const backend = { workOrder: vi.fn(), resumeWorkOrderTemplates: vi.fn() };
let s: Snapshot;

beforeEach(() => {
  s = demoSnapshot();
  for (const fn of Object.values(backend)) fn.mockReset();
  ui.workspace = { snapshot: s, backend, online: true, connected: true };
  ui.states.clear();
  pages.older = [];
  ui.confirm.mockReset();
  vi.stubGlobal("window", { confirm: ui.confirm });
  vi.stubGlobal("document", { body: {} });
});

function order(tasks: string[] = [], at = now): WorkOrder {
  const cmd = workOrderCommand();
  cmd.tasks = tasks.map((d) =>
    newWorkTask({ kind: "manual", uuid: crypto.randomUUID() }, d),
  );
  return saveWorkOrder(s, cmd, at);
}

function render(element: ReactElement = h(ui.track(WorkOrders))) {
  ui.clicks.clear();
  ui.forms.clear();
  ui.changes.clear();
  return renderToStaticMarkup(element).replace(/<!-- -->/g, "");
}

function act(name: string, event?: unknown, index = 0) {
  render();
  ui.clicks.get(name)![index](event);
  return render();
}

function formData(fields: [string, string][]) {
  const data = new FormData();
  for (const [name, value] of fields) data.append(name, value);
  return data;
}

describe("listing", () => {
  it("lists open orders newest first, then closed ones by completion date, with counts that include closed ones", () => {
    const older = order(["A"], now - 1000);
    const newer = order(["B"], now);
    Object.assign(newer, { status: "in-progress" });
    const closed = order([], now + 1000);
    const month = localDate().slice(0, 7);
    Object.assign(closed, {
      status: "completed",
      completionDate: `${month}-01`,
    });
    const lastYear = order([], now - 2000);
    Object.assign(lastYear, {
      status: "completed",
      completionDate: "2000-01-01",
    });
    const html = render();
    const numbers = html.match(/WO-\d{4}-\d{4}/g);
    expect(numbers).toEqual([newer.number, older.number]);
    const counts = [...html.matchAll(/class="ds-stat-value">(\d+)/g)];
    expect(counts.map((m) => m[1])).toEqual(["2", "1", "1"]);
    ui.states.set("WorkOrders", [null, "", true]);
    expect(render().match(/WO-\d{4}-\d{4}/g)).toEqual([
      newer.number,
      older.number,
      closed.number,
      lastYear.number,
    ]);
  });

  it("lists older closed orders after the workspace's once closed ones are included", () => {
    const recent = order([], now);
    Object.assign(recent, {
      status: "completed",
      completionDate: "2026-09-30",
    });
    const archived = {
      ...recent,
      uuid: crypto.randomUUID(),
      number: "WO-2019-0001",
      completionDate: "2019-05-01",
    };
    pages.older = [archived, { ...recent, scope: "Stale page copy" }];
    expect(render()).not.toContain("Load older");
    ui.states.set("WorkOrders", [null, "N206DF", true]);
    const html = render();
    expect(pages.list).toEqual({ kind: "workOrders", aircraftUuid: "N206DF" });
    ui.states.set("WorkOrders", [null, "", true]);
    const all = render();
    expect(all.match(/WO-\d{4}-\d{4}/g)).toEqual([
      recent.number,
      archived.number,
    ]);
    expect(all).not.toContain("Stale page copy");
    expect(all).toContain("Showing the last 3 months and 1 older work order");
    expect(html).toContain("Load older");
    const counts = [...all.matchAll(/class="ds-stat-value">(\d+)/g)];
    expect(counts.map((m) => m[1])).toEqual(["0", "0", "0"]);
  });

  it("filters the list by a stage pill, and lists every stage once none is left", () => {
    const waiting = order(["A"], now - 1000);
    const working = order(["B"], now);
    Object.assign(working, { status: "in-progress" });
    const pills = (html: string) =>
      [
        ...html.matchAll(
          /aria-pressed="(true|false)">([^<]+)<span[^>]*>(\d+)/g,
        ),
      ].map((m) => `${m[2]} ${m[3]}${m[1] === "true" ? " *" : ""}`);
    expect(pills(render())).toEqual(["All 2 *", "Open 1", "In progress 1"]);
    ui.states.set("WorkOrders", [null, "", false, "", "in-progress"]);
    const html = render();
    expect(html.match(/WO-\d{4}-\d{4}/g)).toEqual([working.number]);
    expect(pills(html)).toContain("In progress 1 *");
    Object.assign(working, { status: "cancelled" });
    expect(render().match(/WO-\d{4}-\d{4}/g)).toEqual([waiting.number]);
  });

  it("explains an empty list, and needs a connection to open an order", () => {
    ui.workspace = { ...ui.workspace, connected: false };
    const html = render();
    expect(html).toContain("Open a work order for an aircraft");
    expect(html).toContain("Cached work orders are available.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Open work order/);
    Object.assign(order(), { status: "cancelled" });
    expect(render()).toContain("No open work orders match.");
  });
});

describe("work order form", () => {
  it("opens a new order with the entered fields", async () => {
    act("Open work order");
    await ui.forms.get("Open work order")!(
      formData([
        ["number", ""],
        ["dateOpened", "2026-01-02"],
        ["supervisor", "Sam"],
        ["scope", ""],
        ["priority", "high"],
        ["completionDate", ""],
        ["releaseOutcome", ""],
      ]),
    );
    expect(backend.workOrder).toHaveBeenCalledWith({
      action: "save",
      uuid: expect.any(String),
      version: 0,
      fields: expect.objectContaining({
        aircraftUuid: s.aircraft[0].uuid,
        dateOpened: "2026-01-02",
        supervisor: "Sam",
        priority: "high",
        status: "open",
      }),
      completionReadings: undefined,
      componentUuids: [],
      componentWork: [],
      tasks: [],
    });
    expect(render()).not.toContain("Save work order");
  });

  it.each([
    [
      "an unfinished task",
      { status: "requested" as const, includeInLogbook: true },
      "Complete or cancel every task and enter a completion date and release outcome before closing.",
    ],
    [
      "no work chosen for the log book entry",
      { status: "completed" as const, includeInLogbook: false },
      "Include a completed task or job card in the log book entry before closing.",
    ],
  ])(
    "says what closing would refuse, for %s, before asking to confirm",
    async (_, task, message) => {
      const open = order(["Wash"]);
      open.tasks = [{ ...open.tasks[0], ...task }];
      act("Details");
      act("Status", { target: { value: "completed" } });
      const close = ui.forms.get("Save work order")!(
        formData([
          ["dateOpened", open.dateOpened],
          ["priority", "routine"],
          ["completionDate", "2026-10-02"],
          ["releaseOutcome", "Released"],
        ]),
      );
      await expect(close).rejects.toThrow(message);
      expect(ui.confirm).not.toHaveBeenCalled();
      expect(backend.workOrder).not.toHaveBeenCalled();
    },
  );

  it("labels priority and status options, keeping the stored values", () => {
    const open = order(["Wash"]);
    open.tasks = [{ ...open.tasks[0], status: "parts-delay" }];
    const html = act("Details");
    expect(html).toContain(
      '<option value="routine" selected="">Routine</option>',
    );
    // The order's select and each task's share these values, so each is read
    // on its own.
    const status = html.match(
      /<select[^>]*aria-label="Work order status"[^>]*>.*?<\/select>/s,
    )?.[0];
    expect(status).toContain(
      '<option value="in-progress">In progress</option>',
    );
    expect(status).toContain(
      '<option value="parts-delay">Parts delay</option>',
    );
    const task = html.match(
      />Task 1 status<\/label><select[^>]*>.*?<\/select>/s,
    )?.[0];
    expect(task).toContain(
      '<option value="parts-delay" selected="">Parts delay',
    );
    expect(task).toContain('<option value="in-progress">In progress</option>');
  });

  it("offers Completed for an item whose job cards are signed off or canceled, and not beside one still open, as saving does (K1, K5)", () => {
    const open = order(["Wash"]);
    const card = (patch: Partial<TaskCard>, index: number) =>
      taskCardSchema.parse({
        ...taskCardDefaults(open.aircraftUuid),
        uuid: crypto.randomUUID(),
        version: 1,
        cardNumber: `TC-TEST-${index}`,
        title: "Item card",
        workOrderUuid: open.uuid,
        workTaskUuid: open.tasks[0].uuid,
        createdAt: now,
        updatedAt: now,
        createdBy: "seed",
        technicianSignoff: null,
        inspectionSignoff: null,
        stepSignoffs: {},
        ...patch,
      });
    const signature = { userId: "u1", name: "Pat", at: now };
    const completed: Partial<TaskCard> = {
      status: "completed",
      technicianSignoff: signature,
    };
    const completedOption = (cards: Partial<TaskCard>[]) => {
      s.taskCards = cards.map(card);
      const html = act("Details");
      const task = html.match(
        />Task 1 status<\/label><select[^>]*>.*?<\/select>/s,
      )?.[0];
      return task?.match(/<option value="completed"[^>]*>/)?.[0];
    };
    const DISABLED = '<option value="completed" disabled="">';
    expect(completedOption([completed, { status: "ready" }])).toBe(DISABLED);
    ui.states.clear();
    expect(completedOption([completed, { status: "canceled" }])).toBe(
      '<option value="completed">',
    );
    // An item whose cards are all canceled is judged as one with no card: with
    // an active template, both wait for the template to be copied.
    const template: Partial<TaskCard> = {
      status: "draft",
      workOrderUuid: "",
      inspectionUuid: "insp-1",
    };
    ui.states.clear();
    expect(completedOption([template])).toBe(DISABLED);
    ui.states.clear();
    expect(completedOption([template, { status: "canceled" }])).toBe(DISABLED);
  });

  it("labels an archived task's status at removal", () => {
    const open = order(["Wash"]);
    open.archivedTasks = [
      {
        task: { ...open.tasks[0], status: "parts-delay" },
        ...{ cardUuids: [], removedAt: now, removedBy: "u1" },
        removedByName: "Pat",
      },
    ];
    expect(act("Details")).toContain("Task status at removal: Parts delay<");
  });

  it("shows a saved order's number read-only", () => {
    const numberInput = (html: string) =>
      html.match(/<input[^>]*name="number"[^>]*>/)?.[0];
    order();
    expect(numberInput(act("Details"))).toContain('readOnly=""');
    act("Close dialog");
    expect(numberInput(act("Open work order"))).not.toContain("readOnly");
  });

  it("closes an order only once confirmed, with readings in seconds", async () => {
    const open = order(["Wash"]);
    open.tasks = [
      { ...open.tasks[0], status: "completed", includeInLogbook: true },
    ];
    act("Details");
    act("Status", { target: { value: "completed" } });
    const html = render();
    expect(html).toContain("Closing this work order is permanent.");
    const close = () =>
      ui.forms.get("Save work order")!(
        formData([
          ["dateOpened", open.dateOpened],
          ["priority", "routine"],
          ["completionDate", "2026-10-02"],
          ["releaseOutcome", "Released"],
          ["completionTotalHours", "2341.25"],
          ["completionHobbs", "10"],
          ["completionTach", "9.5"],
          ["completionLandings", "120"],
        ]),
      );
    ui.confirm.mockReturnValue(false);
    await close();
    expect(ui.confirm.mock.calls[0][0]).toMatch(
      /^Closing this work order is permanent\..*\n\n\n\nClose this work order\?$/s,
    );
    expect(backend.workOrder).not.toHaveBeenCalled();
    ui.confirm.mockReturnValue(true);
    await close();
    expect(backend.workOrder.mock.calls[0][0].completionReadings).toEqual({
      totalSeconds: 8428500,
      hobbs: 36000,
      tach: 34200,
      cyclicHobbs: undefined,
      flightTimeLog: undefined,
      landings: 120,
      cycles: s.aircraft[0].cycles,
    });
  });

  it("stages task removal until the order is saved", () => {
    order(["Wash", "Lube"]);
    act("Details");
    act("Remove tasks");
    act("Select all removable");
    expect(act("Remove selected (2)")).toContain("Remove selected tasks?");
    const html = act("Yes, proceed");
    expect(html).toContain("No requested work added yet.");
    expect(html).toContain("Task removal is pending.");
    expect(html).not.toContain("Select tasks to remove");
  });

  it("adds requested work as an unsaved task", () => {
    order();
    act("Details");
    act("Additional requested work", { target: { value: "  Wash  " } });
    const html = act("Add requested work");
    expect(html).toContain('title="Wash"');
    expect(html).toContain("Remove unsaved task");
  });

  // Was "shows a closed order read-only", with a view-only list and the notice
  // "Tasks and job cards are available to view only": a closed order shows its
  // items once, in the correction form, which is disabled offline.
  it("lists a closed order's items once, in the correction form, disabled when it cannot be saved", () => {
    Object.assign(order(["Wash"]), { status: "cancelled" });
    ui.states.set("WorkOrders", [null, "", true]);
    const html = act("Details").replaceAll("&#x27;", "'");
    expect(html).toContain("Item corrections");
    expect(html).toContain(
      "This work order is closed. Correct each item's notes, parts delay and manual reference here. Open a job card to correct it.",
    );
    expect(html).not.toContain("available to view only");
    expect(html).not.toContain("work-order-task-summary");
    expect(html).not.toContain("Remove tasks");
    ui.workspace = { ...ui.workspace, online: false };
    const offline = render();
    expect(offline).not.toContain("available to view only");
    expect(offline).toContain("Item corrections");
    expect(offline).toMatch(/<fieldset disabled="">/);
  });
});

describe("Add to work order", () => {
  const source = { kind: "inspection" as const, uuid: "demo-insp-1" };
  const button = () =>
    h(ui.track(AddToWorkOrder), { aircraftUuid: s.aircraft[0].uuid, source });
  const open = () => {
    render(button());
    ui.clicks.get("Add to work order")![0]();
    return render(button());
  };

  it("needs maintenance permission on the aircraft", () => {
    s.user = { ...s.user, isAdmin: false, groupIds: [] };
    expect(render(button())).toBe("");
  });

  it("offers only open, prepared orders without the item", () => {
    const free = order();
    const taken = order();
    taken.tasks = [newWorkTask(source, "Annual")];
    Object.assign(order(), { status: "cancelled" });
    const preparing = order();
    preparing.templateCopy = {
      jobId: "j",
      status: "running",
      completed: 0,
      total: 1,
    };
    const options = open().match(/<option value="[^"]*"/g);
    expect(options).toEqual([`<option value="${free.uuid}"`]);
  });

  it("adds the item, then reports the order's job card preparation", async () => {
    const target = order();
    open();
    await ui.forms.get("Add item")!(formData([["order", target.uuid]]));
    expect(backend.workOrder).toHaveBeenCalledWith({
      action: "add",
      uuid: target.uuid,
      version: target.version,
      source,
    });
    expect(render(button())).toContain("Item added. Job card preparation");
    target.templateCopy = {
      jobId: "j",
      status: "failed",
      completed: 1,
      total: 4,
    };
    const html = render(button());
    expect(html).toContain("Preparing job cards: 1 of 4.");
    expect(html).toContain("Retry the remaining cards.");
    await ui.forms.get("Resume preparation")!(formData([]));
    expect(backend.resumeWorkOrderTemplates).toHaveBeenCalledWith(target.uuid);
  });
});

describe("a closed work order's form", () => {
  // A real completed order, so what the form sends can be run through the
  // domain's save.
  function closedOrder(status: "completed" | "cancelled" = "completed") {
    const cmd = workOrderCommand();
    const task = {
      ...newWorkTask({ kind: "manual", uuid: "wash" }, "Wash"),
      includeInLogbook: true,
      notes: "Old note",
    };
    cmd.tasks = [task];
    const open = saveWorkOrder(s, cmd, now);
    const done = status === "completed";
    return saveWorkOrder(
      s,
      {
        ...cmd,
        version: open.version,
        tasks: [{ ...task, status: done ? "completed" : "cancelled" }],
        fields: {
          ...cmd.fields,
          status,
          completionDate: "2026-10-02",
          releaseOutcome: done ? "Released" : "",
        },
      },
      now,
    );
  }

  function openDetails() {
    ui.states.set("WorkOrders", [null, "", true]);
    return act("Details");
  }

  // The fields the form shows, as its inputs hold them.
  function fieldsOf(w: WorkOrder, over: [string, string][] = []) {
    const base: [string, string][] = [
      ["number", w.number],
      ["dateOpened", w.dateOpened],
      ["supervisor", w.supervisor],
      ["priority", w.priority],
      ["scope", w.scope],
      ["completionDate", w.completionDate],
      ["releaseOutcome", w.releaseOutcome],
      ["workPerformed", w.closeout?.workPerformed ?? ""],
      ["reason", "Typo correction"],
    ];
    return formData(
      base.map(([k, v]) => [k, over.find(([o]) => o === k)?.[1] ?? v]),
    );
  }

  it("offers a correction: a required reason, the wording, locked status, and its own button", () => {
    closedOrder();
    const html = openDetails();
    expect(html).toContain("Save correction");
    expect(html).not.toContain("Save work order");
    expect(html).toMatch(/<textarea name="reason" required=""/);
    expect(html).toContain("Work performed / logbook wording");
    expect(html).toContain("Recorded at close-out. It cannot change.");
    expect(html).toMatch(/aria-label="Work order status"[^>]*disabled=""/);
    expect(html).toMatch(/<label[^>]*>Task 1 work notes/);
    expect(html).toContain("Task 1 maintenance manual reference");
  });

  it("sends the correction with its reason, and no component work or close-out readings", async () => {
    const w = closedOrder();
    openDetails();
    await ui.forms.get("Save correction")!(
      fieldsOf(w, [
        ["supervisor", "New supervisor"],
        ["workPerformed", "Corrected wording"],
      ]),
    );
    const [command] = backend.workOrder.mock.calls[0];
    expect(command).toMatchObject({
      action: "save",
      uuid: w.uuid,
      version: w.version,
      reason: "Typo correction",
      workPerformed: "Corrected wording",
      fields: { supervisor: "New supervisor", status: "completed" },
      tasks: w.tasks,
    });
    expect(command).not.toHaveProperty("componentWork");
    expect(command).not.toHaveProperty("completionReadings");
    const saved = saveWorkOrder(s, command, now + 1000);
    expect(saved.revisions).toHaveLength(1);
    expect(saved.supervisor).toBe("New supervisor");
  });

  // Each status in its own test: the harness keeps the form's state between
  // renders of one test.
  it.each(["completed", "cancelled"] as const)(
    "reads an untouched form of a %s order as no change, so the domain says so rather than refusing a locked field",
    async (status) => {
      const w = closedOrder(status);
      openDetails();
      await ui.forms.get("Save correction")!(fieldsOf(w));
      const [command] = backend.workOrder.mock.calls.at(-1)!;
      expect(command.workPerformed).toBeUndefined();
      expect(() => saveWorkOrder(s, command, now + 1000)).toThrow(
        "Change at least one field before saving a revision.",
      );
    },
  );

  it("names the job cards set back after close-out, on a closed order only", () => {
    const w = closedOrder();
    const card = taskCardSchema.parse({
      ...taskCardDefaults(w.aircraftUuid),
      uuid: crypto.randomUUID(),
      version: 1,
      cardNumber: "TC-7",
      title: "Item card",
      workOrderUuid: w.uuid,
      workTaskUuid: w.tasks[0].uuid,
      createdAt: now,
      updatedAt: now,
      createdBy: "seed",
      technicianSignoff: null,
      inspectionSignoff: null,
      stepSignoffs: {},
      status: "ready",
    });
    s.taskCards = [card];
    expect(openDetails()).toContain(
      "Job card TC-7 was set back to Ready after this work order was closed.",
    );
    s.workOrders = [];
    s.taskCards = [{ ...card, workOrderUuid: order(["Wash"]).uuid }];
    expect(openDetails()).not.toContain("was set back to");
  });

  it("says what a correction does, not that saving updates compliance (M1)", () => {
    closedOrder();
    const html = openDetails();
    expect(html).not.toContain("Saving updates compliance");
    expect(html).not.toContain("Confirm the aircraft readings at completion");
    expect(html).not.toContain("Select the installed engines");
    expect(html).toContain(
      "A correction is saved as a revision with your reason. It does not change compliance, component records, job cards or parts.",
    );
    expect(html).toMatch(/<legend>Completion readings<\/legend>/);
    expect(html).toContain(
      "Recorded at close-out. A correction does not change compliance or component records.",
    );
  });

  // The close-out dated its compliance and component records on the order's
  // original completion date; a corrected date does not move them.
  it("says before saving, and after, that compliance keeps the original completion date (M3)", () => {
    const w = closedOrder();
    Object.assign(w, {
      closeout: {
        ...w.closeout!,
        compliance: [
          {
            uuid: "i",
            kind: "inspection",
            description: "Annual",
            date: w.completionDate,
          },
        ],
      },
    });
    const notice = (date: string) =>
      `Compliance and component records from this close-out stay dated ${date}. Correct them under Inspections and Components.`;
    const plain = (html: string) => html.replace(/<[^>]+>/g, "");
    // The live region exists before its text, and holds text only.
    expect(openDetails()).toContain('<div role="status"></div>');
    expect(plain(render())).not.toContain("stay dated");
    ui.changes.get("Save correction")!(
      formData([["completionDate", "2026-09-30"]]),
    );
    const typed = render();
    expect(plain(typed)).toContain(notice(w.completionDate));
    expect(typed).toMatch(
      /<div role="status"><div[^>]*>.*<span class="wo-nowrap">2026-10-02<\/span>/,
    );
    ui.changes.get("Save correction")!(
      formData([["completionDate", w.completionDate]]),
    );
    expect(plain(render())).not.toContain("stay dated");
    // After a save the order holds the corrected date; the notice stays.
    Object.assign(w, { completionDate: "2026-09-30" });
    ui.states.clear();
    expect(plain(openDetails())).toContain(notice("2026-10-02"));
  });

  it("says a component close-out cannot be corrected while the date differs, only for an order with component work", () => {
    const w = closedOrder();
    const base = {
      uuid: "i",
      kind: "inspection",
      description: "Annual",
      date: "2026-10-02",
    };
    const sentence =
      "While the completion date differs, this order's component close-out cannot be corrected: set the date back first.";
    const show = (componentWork: unknown[]) => {
      ui.states.clear();
      Object.assign(w, {
        completionDate: "2026-09-30",
        closeout: { ...w.closeout!, compliance: [base], componentWork },
      });
      return openDetails().replaceAll("&#x27;", "'");
    };
    expect(show([])).not.toContain(sentence);
    const life = {
      timeSinceNew: 0,
      timeSinceOverhaul: 0,
      timeSinceRepair: 0,
      cyclesSinceNew: 0,
      serviceDays: 0,
    };
    const work = {
      componentUuid: "engine",
      version: 0,
      action: "repair",
      description: "",
      reference: "",
      date: "2026-10-02",
      before: life,
      after: life,
    };
    expect(show([work])).toContain(sentence);
  });

  // They sit outside the correction form, whose fieldset disables offline and
  // for a reader, so a card still opens and parts can still be requested.
  it("lists each item's job cards outside the form, offline and for a reader (N2)", () => {
    closedOrder();
    const outside = (html: string) => {
      const [form, rest] = [html.split("</form>")[0], html.split("</form>")[1]];
      expect(form).not.toContain('aria-label="Job cards by item"');
      expect(rest).toContain('aria-label="Job cards by item"');
      expect(rest).toContain("Task 1: Wash");
    };
    outside(openDetails());
    ui.workspace = { ...ui.workspace, online: false };
    outside(render());
    ui.workspace = { ...ui.workspace, online: true };
    s.user = { ...s.user, isAdmin: false, groupIds: [] };
    outside(render());
  });

  it("bounds the completion date by the date opened typed in the same correction (N10)", () => {
    closedOrder();
    expect(openDetails()).toMatch(
      /type="date"[^>]*min="2026-01-01"[^>]*name="completionDate"/,
    );
    ui.changes.get("Save correction")!(
      formData([["dateOpened", "2026-02-15"]]),
    );
    expect(render()).toMatch(/min="2026-02-15"[^>]*name="completionDate"/);
  });

  it("is read-only offline", () => {
    closedOrder();
    ui.workspace = { ...ui.workspace, online: false };
    expect(openDetails()).toMatch(/<fieldset disabled="">/);
  });
});
