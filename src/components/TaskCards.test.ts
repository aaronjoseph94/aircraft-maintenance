/**
 * Responsibility: Pins how job card lists filter and order cards, which cards
 *   a linked record lists and offers, how removing links stops at a refusal,
 *   which links, stock and choices the card editor offers, how a card
 *   older than the workspace opens, who a list says signed a card, that
 *   the signoff buttons of a list and of the form stay clickable, say why
 *   a click cannot sign and judge a date a person entered by the device's
 *   date, that the form's button saves unsaved changes first, how the
 *   form offers and sends "Keep this date", what a completed or canceled
 *   card offers and says before it is changed, and the spaced line a record
 *   with no job cards shows. Saving from the form and
 *   uploads need a browser: tests/e2e/task-cards.spec.ts.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/TaskCards.tsx, src/data/demo.ts
 *   (demoSnapshot), react-dom/server.
 */
// @vitest-environment node
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { localDate } from "../domain/model";
import {
  taskCardDefaults,
  taskCardFieldsSchema,
  taskCardStatuses,
  type TaskCard,
  type TaskEvidence,
  type TaskCardFields,
} from "../domain/taskCards";
import {
  ArchivedJobCardButton,
  LinkedTaskCards,
  TaskCards,
  WorkItemJobCards,
} from "./TaskCards";
import { CARD_SORTS, type CardLine } from "./TaskCards";
import { sortRows } from "../domain/tableView";

// The root's states are seeded in the order it declares them, and their
// updates recorded; later states are React's own.
const hooks = vi.hoisted(() => ({
  seeds: [] as unknown[],
  updates: [] as unknown[][],
  clicks: new Map<string, () => unknown>(),
}));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useState = (init: unknown) => {
    const slot = hooks.updates.length;
    if (!hooks.seeds.length) return react.useState(init);
    hooks.updates.push([]);
    const update = (next: unknown) => hooks.updates[slot].push(next);
    return [hooks.seeds.shift(), update];
  };
  return { ...react, useState };
});
// Tests compile JSX for development, so buttons are seen in jsxDEV.
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  type Props = { onClick?: () => unknown; children?: ReactNode };
  const jsxDEV = (type: unknown, props: Props, ...rest: unknown[]) => {
    if (type === "button" && props.onClick)
      hooks.clicks.set(textOf(props.children), props.onClick);
    return (runtime.jsxDEV as (...args: unknown[]) => unknown)(
      type,
      props,
      ...rest,
    );
  };
  return { ...runtime, jsxDEV };
});
vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  createPortal: (node: ReactNode) => node,
}));
vi.mock("./ui", async (original) => ({
  ...(await original<typeof import("./ui")>()),
  Modal: (props: { children: ReactNode }) =>
    createElement("section", null, props.children),
  AsyncForm: (props: { submitLabel: string; children: ReactNode }) =>
    createElement("form", { "data-label": props.submitLabel }, props.children),
}));
vi.mock("./PartsRequests", () => ({ RequestPartsButton: () => null }));
vi.mock("./WorkOrderRevisions", () => ({ WorkOrderRevisions: () => null }));
vi.mock("./LogbookWording", () => ({ LogbookWording: () => null }));
vi.mock("./TaskCsvImport", () => ({ TaskCsvImportButton: () => null }));
vi.mock("./Manuals", () => ({ ManualReferenceFields: () => null }));
vi.stubGlobal("document", { body: null });
const taskCard = vi.fn(async (_command: { uuid: string }) => {});
const workspace = {
  snapshot: demoSnapshot(),
  online: true,
  connected: true,
  backend: { taskCard },
};
vi.mock("../data/store", () => ({ useWorkspace: () => workspace }));
const older = vi.hoisted(() => ({
  loaded: { loading: false, error: "", offline: false } as Record<
    string,
    unknown
  >,
  asked: [] as (string | undefined)[],
}));
vi.mock("../data/historyPages", async (original) => ({
  ...(await original<typeof import("../data/historyPages")>()),
  useWorkOrderHistory: (uuid?: string) => {
    older.asked.push(uuid);
    return older.loaded;
  },
}));

const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${10 + n}`;
const card = (n: number, extra: Partial<TaskCard> = {}): TaskCard => ({
  ...taskCardDefaults("demo-206"),
  uuid: uuid(n),
  version: 1,
  cardNumber: `TC-${n}`,
  title: `Card ${n}`,
  ...{ createdAt: 0, createdBy: "", updatedAt: 0, stepSignoffs: {} },
  ...{ technicianSignoff: null, inspectionSignoff: null },
  ...extra,
});
const OPEN = { uuid: uuid(90), number: "WO-1", status: "open" };
const CLOSED = { uuid: uuid(91), number: "WO-2", status: "completed" };
const STOCK = {
  kind: "stock",
  locationUuid: "store",
  programUuid: "demo-program",
};
const snapshot = (cards: TaskCard[], evidence: TaskEvidence[] = []) =>
  ({
    ...demoSnapshot(),
    taskCards: cards,
    taskEvidence: evidence,
    workOrders: [OPEN, CLOSED].map((w) => ({ ...w, aircraftUuid: "demo-206" })),
    management: [
      {
        kind: "location",
        uuid: "store",
        name: "Store",
        programUuid: "demo-program",
      },
      {
        ...STOCK,
        uuid: "oil",
        partNumber: "OIL",
        description: "Oil",
        quantity: 2,
      },
      {
        ...STOCK,
        uuid: "old",
        partNumber: "OLD",
        description: "Old lot",
        quantity: 1,
        expirationDate: "2020-01-01",
      },
      {
        ...STOCK,
        uuid: "aged",
        partNumber: "AGED",
        description: "Aged lot",
        quantity: 1,
        expirationDate: "2020-01-01",
      },
      {
        kind: "component",
        uuid: "fitted",
        aircraftUuid: "demo-206",
        componentType: "Engine",
        serial: "E1",
        installed: true,
      },
      {
        kind: "component",
        uuid: "removed",
        aircraftUuid: "demo-206",
        componentType: "Prop",
        serial: "P1",
        installed: false,
      },
      {
        kind: "component",
        uuid: "spare",
        aircraftUuid: "demo-206",
        componentType: "Prop",
        serial: "P2",
        installed: false,
      },
    ],
  }) as unknown as typeof workspace.snapshot;
const render = (root: unknown, props: object, seeds: unknown[]) => {
  hooks.seeds = [...seeds];
  hooks.updates = [];
  hooks.clicks.clear();
  return renderToStaticMarkup(createElement(root as never, props));
};
// The first <select> whose opening tag carries `attribute`, options and all.
const selectWith = (html: string, attribute: string) =>
  html.match(
    new RegExp(`<select[^>]*${attribute}[^>]*>.*?</select>`, "s"),
  )?.[0];
// Card numbers in order of first appearance.
const order = (html: string) => [...new Set(html.match(/TC-\d+/g))];
const TEMPLATE = card(1, { inspectionUuid: "demo-insp-1" });
const COPY = card(2, {
  ...{ workOrderUuid: OPEN.uuid, sourceTaskCardUuid: TEMPLATE.uuid },
  ...{ inspectionUuid: "demo-insp-1", status: "in-progress" },
});

beforeEach(() => {
  workspace.online = true;
  taskCard.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("filters templates and job cards by status apart", () => {
  workspace.snapshot = snapshot([
    TEMPLATE,
    COPY,
    card(3, { workOrderUuid: OPEN.uuid }),
  ]);
  const listed = (status: string) =>
    order(render(TaskCards, {}, [undefined, "", status, "", "number"]));
  expect(listed("template")).toEqual(["TC-1"]);
  // A new card starts as Ready; the template is a draft, and not listed.
  expect(listed("ready")).toEqual(["TC-3"]);
  expect(listed("draft")).toEqual([]);
});

it("shows each status as a label and keeps the stored value", () => {
  workspace.snapshot = snapshot([card(5, { status: "in-progress" })]);
  const html = render(TaskCards, {}, [undefined, "", "", "", "number"]);
  // The row's select and the status filter share these values, so each is
  // read on its own.
  const row = selectWith(html, 'class="job-card-status-select"');
  expect(row).toContain('title="In progress"');
  expect(row).toContain('<option value="in-progress" selected="">In progress');
  expect(row).toContain(
    '<option value="awaiting-parts">Awaiting parts</option>',
  );
  const filter = selectWith(html, 'aria-label="Task status filter"');
  expect(filter).toContain('<option value="in-progress">In progress</option>');
  expect(filter).toContain(
    '<option value="awaiting-parts">Awaiting parts</option>',
  );
});

it("labels the job card form's status options, keeping the stored values", () => {
  workspace.snapshot = snapshot([]);
  const archived = card(15, {
    workOrderUuid: CLOSED.uuid,
    status: "awaiting-inspection",
  });
  older.loaded = {
    ...{ loading: false, error: "", offline: false },
    history: {
      workOrder: { ...CLOSED, aircraftUuid: "demo-206" },
      ...{ taskCards: [], archivedTaskCards: [archived], costs: [] },
      ...{ taskEvidence: [], workOrderAttachments: [], partsRequests: [] },
    },
  };
  const html = render(ArchivedJobCardButton, { card: archived }, [true]);
  const status = html.match(
    />Task status<\/label><select[^>]*>.*?<\/select>/s,
  )?.[0];
  expect(status).toContain(
    '<option value="awaiting-inspection" selected="">Awaiting inspection',
  );
  expect(status).toContain(
    '<option value="awaiting-parts">Awaiting parts</option>',
  );
});

it("orders by zone with zoneless cards last, or by card number", () => {
  const onItem = { workOrderUuid: OPEN.uuid, workTaskUuid: uuid(50) };
  const cards = [
    card(10, { ...onItem, description: "Zone: 200" }),
    card(9, onItem),
    card(8, { ...onItem, description: "Zone: 100" }),
  ];
  workspace.snapshot = snapshot(cards);
  const item = { uuid: uuid(50), description: "", source: { kind: "x" } };
  const list = (by: string) =>
    order(
      render(WorkItemJobCards, { workOrderUuid: OPEN.uuid, item }, [
        undefined,
        by,
      ]),
    );
  expect(list("zone")).toEqual(["TC-8", "TC-10", "TC-9"]);
  expect(list("number")).toEqual(["TC-8", "TC-9", "TC-10"]);
});

it("shows a long description's first 157 characters and an ellipsis", () => {
  workspace.snapshot = snapshot([card(4, { description: "x".repeat(161) })]);
  const html = render(TaskCards, {}, [undefined, "", "", "", "zone"]);
  expect(html).toContain(`${"x".repeat(157)}…<`);
});

it("counts job cards by stage and lists 10 a page under sortable headers", () => {
  const cards = Array.from({ length: 11 }, (_, i) =>
    card(20 + i, { status: i ? "draft" : "in-progress" }),
  );
  workspace.snapshot = snapshot([TEMPLATE, ...cards]);
  const html = render(TaskCards, {}, [undefined, "", "", "", "number"]);
  const figures = [...html.matchAll(/class="ds-stat-value">(\d+)/g)];
  // Job cards, in progress, awaiting parts, awaiting inspection: the
  // template is never worked, so it is not counted.
  expect(figures.map((m) => m[1])).toEqual(["11", "1", "0", "0"]);
  expect(html).toContain("Showing 1–10 of 12");
  expect(html.match(/aria-label="Details for /g)).toHaveLength(10);
  expect(html.match(/aria-sort="none"/g)).toHaveLength(4);
});

it("lists cached cards offline but offers no new card", () => {
  workspace.snapshot = snapshot([TEMPLATE]);
  workspace.online = false;
  const html = render(TaskCards, {}, [undefined, "", "", "", "zone"]);
  expect(html).toContain("Cached job cards are available.");
  // The button's plus icon sits between the tag and its words.
  expect(html).toMatch(
    /disabled=""><svg[^>]*><path[^>]*><\/path><\/svg>New job card/,
  );
});

it("lists and offers cards by the kind of linked record", () => {
  const other = card(4, { requirementUuid: uuid(40) });
  workspace.snapshot = snapshot([TEMPLATE, COPY, other, card(5)]);
  const linked = (link: object) =>
    render(LinkedTaskCards, { aircraftUuid: "demo-206", link }, [
      true,
      undefined,
      "number",
      false,
      [],
      false,
      "",
    ]);
  const inspection = linked({ kind: "inspection", uuid: "demo-insp-1" });
  expect(order(inspection.split("<form")[0])).toEqual(["TC-1"]);
  expect(order(inspection.split("<form")[1])).toEqual(["TC-4", "TC-5"]);
  const workOrder = linked({ kind: "workOrder", uuid: OPEN.uuid });
  expect(order(workOrder.split("<form")[0])).toEqual(["TC-2"]);
  expect(order(workOrder.split("<form")[1])).toEqual(["TC-5"]);
  const closed = linked({ kind: "workOrder", uuid: CLOSED.uuid });
  expect(closed).toMatch(/disabled="">Create linked job card/);
});

it("says so, spaced from the buttons below, when a record links no job card", () => {
  const linked = (uuid: string) =>
    render(
      LinkedTaskCards,
      { aircraftUuid: "demo-206", link: { kind: "workOrder", uuid } },
      [true, undefined, "number", false, [], false, ""],
    );
  workspace.snapshot = snapshot([TEMPLATE, COPY]);
  expect(linked(CLOSED.uuid)).toContain(
    '<p class="job-card-empty">No job cards linked yet.</p>',
  );
  expect(linked(OPEN.uuid)).not.toContain("No job cards linked yet.");
});

it("stops removing links at the first refusal and keeps the rest selected", async () => {
  const cards = [
    card(6, { inspectionUuid: "demo-insp-1" }),
    card(7, { inspectionUuid: "demo-insp-1" }),
  ];
  workspace.snapshot = snapshot(cards);
  taskCard.mockImplementation(async ({ uuid: id }) => {
    if (id === cards[1].uuid) throw new Error("Refused.");
  });
  const ids = cards.map((c) => c.uuid);
  render(
    LinkedTaskCards,
    {
      aircraftUuid: "demo-206",
      link: { kind: "inspection", uuid: "demo-insp-1" },
    },
    [true, undefined, "zone", true, ids, false, ""],
  );
  hooks.clicks.get("Remove selected (2)")!();
  await new Promise((settled) => setTimeout(settled));
  const [removing, removeIds, , removeError] = hooks.updates.slice(3);
  expect(removing).toEqual([]);
  expect((removeIds[0] as (ids: string[]) => string[])(ids)).toEqual([ids[1]]);
  expect(removeError).toEqual(["", "Refused."]);
});

it("locks a template's work order and saved links, and a copy's every link", () => {
  const editor = (c: TaskCard) => {
    workspace.snapshot = snapshot([c]);
    return render(ArchivedJobCardButton, { card: c }, [true]);
  };
  const locked = (html: string, label: string) =>
    new RegExp(`${label}</label><select[^>]*disabled=""`).test(html);
  const template = editor(TEMPLATE);
  expect(locked(template, "Work order")).toBe(true);
  expect(locked(template, "Inspection")).toBe(true);
  expect(locked(template, "Component")).toBe(false);
  expect(locked(editor(COPY), "Component")).toBe(true);
});

it("lists a removed component only while the card links it", () => {
  workspace.snapshot = snapshot([card(8, { componentUuid: "removed" })]);
  const html = render(
    ArchivedJobCardButton,
    { card: card(8, { componentUuid: "removed" }) },
    [true],
  );
  expect(html).toContain("Engine · E1");
  expect(html).toContain("Prop · P1");
  expect(html).not.toContain("Prop · P2");
});

it("offers an expired lot only when the part already uses it", () => {
  const part = {
    uuid: uuid(30),
    partNumber: "AGED",
    description: "",
    quantity: 1,
  };
  const stocked = card(9, {
    partsUsed: [
      {
        ...part,
        source: "stock",
        locationUuid: "store",
        stockUuid: "aged",
        serialLot: "",
        removedComponent: "",
        installedComponent: "",
      },
    ],
  });
  workspace.snapshot = snapshot([stocked]);
  const html = render(ArchivedJobCardButton, { card: stocked }, [true]);
  expect(html).toContain(
    '<option value="oil">OIL · Oil · Available: 2</option>',
  );
  expect(html).toContain(
    '<option value="old" disabled="">OLD · Old lot · Expired 2020-01-01</option>',
  );
  expect(html).toMatch(
    /<option value="aged" selected="">AGED · Aged lot · Expired/,
  );
});

const SIGNED = { userId: "maya", name: "Maya Chen", at: 1796310000000 };
const ITEM = { uuid: uuid(50), description: "", source: { kind: "x" } };
const ON_ITEM = { workOrderUuid: OPEN.uuid, workTaskUuid: uuid(50) };
// The list's own states, then the first card's: its status select's busy
// and error, then its signoffs' busy and reason.
const LIST_STATES = [undefined, "number", false, ""];
const SIGN_BUSY = 4;
const SIGN_REASON = 5;
const NO_REASON = { text: "", version: 0 };
// A reason is said of one version of the card; every test card is version 1.
const said = (text: string) => ({ text, version: 1 });
// The server's refusal holds on later versions of the card.
const serverSaid = (text: string, version = 1) => ({
  text,
  version,
  holds: true,
});
const STALE_CARD = "Job card changed. Reopen it before saving.";
const STALE_SIGNOFF =
  "Someone else changed this job card, so it was not signed. Reload it and sign again.";
const SAVED_NOT_SIGNED = "Your changes were saved but not signed.";
const listCards = (cards: TaskCard[], signing?: string, reason = NO_REASON) => {
  workspace.snapshot = snapshot(cards);
  return render(
    WorkItemJobCards,
    { workOrderUuid: cards[0].workOrderUuid, item: ITEM },
    [...LIST_STATES, signing, reason],
  );
};
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ :/g, ":");
const settled = () => new Promise((done) => setTimeout(done));

it("says who signed off and when under each card's text, and Pending until then", () => {
  const html = listCards([
    card(20, {
      ...ON_ITEM,
      technicianSignoff: SIGNED,
      inspectionSignoffRequired: true,
    }),
    card(21, ON_ITEM),
    card(22, { ...ON_ITEM, inspectionSignoff: SIGNED }),
  ]);
  const [both, plain, inspected] = html.split("<li>").slice(1).map(words);
  const on = `Signed off on ${new Date(SIGNED.at).toLocaleString()}`;
  expect(both).toContain(`Technician: Signed off by Maya Chen ${on}`);
  expect(both).toContain("Inspection: Pending");
  expect(plain).toContain("Technician: Pending");
  // An inspection neither required nor recorded is not listed.
  expect(plain).not.toContain("Inspection:");
  expect(inspected).toContain(`Inspection: Signed off by Maya Chen ${on}`);
});

it("signs from the list in one click, ignoring clicks while the request is in flight", async () => {
  const ready = card(23, ON_ITEM);
  const html = listCards([ready]);
  expect(html).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*sign/i);
  await hooks.clicks.get("Technician signoff")!();
  expect(taskCard.mock.calls).toEqual([
    [{ action: "sign", uuid: ready.uuid, version: 1, kind: "technician" }],
  ]);
  expect(hooks.updates[SIGN_BUSY]).toEqual(["technician", undefined]);
  expect(hooks.updates[SIGN_REASON]).toEqual([said("")]);
  taskCard.mockClear();
  const busy = listCards([ready], "technician");
  expect(busy).toMatch(/<button[^>]*aria-busy="true"[^>]*>Signing…/);
  expect(busy).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*sign/i);
  await hooks.clicks.get("Inspection signoff")!();
  expect(taskCard).not.toHaveBeenCalled();
  expect(hooks.updates[SIGN_REASON]).toEqual([]);
});

it.each<[string, Partial<TaskCard>, () => void, "Technician" | "Inspection"]>([
  [
    "Make the task ready before signing.",
    { status: "draft" },
    () => {},
    "Technician",
  ],
  [
    "Technician signoff is required before inspection signoff.",
    {},
    () => {},
    "Inspection",
  ],
  [
    "You are offline. Reconnect to sign this job card.",
    {},
    () => {
      workspace.online = false;
    },
    "Technician",
  ],
  [
    "You need maintenance access to this aircraft to change or sign its job cards.",
    {},
    () => {
      const { user } = workspace.snapshot;
      workspace.snapshot.user = { ...user, isAdmin: false, groupIds: [] };
    },
    "Technician",
  ],
  [
    "Set this completed job card back to Ready before signing it.",
    { workOrderUuid: CLOSED.uuid, status: "completed" },
    () => {},
    "Technician",
  ],
  [
    "Set this canceled job card back to Ready before signing it.",
    { status: "canceled" },
    () => {},
    "Technician",
  ],
])(
  "keeps the signoff buttons clickable and says why a click cannot sign: %s",
  async (reason, patch, arrange, signer) => {
    workspace.snapshot = snapshot([card(24, { ...ON_ITEM, ...patch })]);
    arrange();
    const html = render(
      WorkItemJobCards,
      { workOrderUuid: patch.workOrderUuid ?? OPEN.uuid, item: ITEM },
      [...LIST_STATES, undefined, NO_REASON],
    );
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*sign/i);
    await hooks.clicks.get(`${signer} signoff`)!();
    expect(taskCard).not.toHaveBeenCalled();
    expect(hooks.updates[SIGN_REASON]).toEqual([said(reason)]);
    expect(hooks.updates[SIGN_BUSY]).toEqual([]);
  },
);

it("shows the server's refusal beside the buttons, still once the card has changed", async () => {
  const refusal = "Job card maintenance access denied.";
  const refused = card(25, ON_ITEM);
  listCards([refused]);
  taskCard.mockRejectedValue(new Error(refusal));
  await hooks.clicks.get("Technician signoff")!();
  await settled();
  const held = serverSaid(refusal);
  expect(hooks.updates[SIGN_REASON]).toEqual([said(""), held]);
  const shown = /role="alert"[^>]*>Job card maintenance access denied\./;
  expect(listCards([refused], undefined, held)).toMatch(shown);
  // A change by someone else may be why the server refused.
  const changed = { ...refused, version: 2 };
  expect(listCards([changed], undefined, held)).toMatch(shown);
});

it("says from a list that someone else changed the card, when the server finds it stale", async () => {
  listCards([card(25, ON_ITEM)]);
  taskCard.mockRejectedValue(new Error(STALE_CARD));
  await hooks.clicks.get("Technician signoff")!();
  await settled();
  expect(hooks.updates[SIGN_REASON].at(-1)).toEqual(serverSaid(STALE_SIGNOFF));
});

const SIGNING_DATE =
  "Enter a completion date (today or earlier) before signing or completing this job card.";
const TOMORROW = "2026-12-04";
const filledOn = (completionDate: string) =>
  ({ completionDate, completionDateFilled: true }) as const;

function deviceClock(zone: string, now: string) {
  vi.stubEnv("TZ", zone);
  vi.useFakeTimers({ now: Date.parse(now), toFake: ["Date"] });
  expect(localDate()).toBe("2026-12-03");
}

// 10:00 on 3 Dec in New York, which is also the records zone's date.
const morningInNewYork = () =>
  deviceClock("America/New_York", "2026-12-03T15:00:00Z");

// 23:30 on 3 Dec in Los Angeles: already 4 Dec in a records zone east of
// it, whose date the server fills in.
function lateInTheWest() {
  deviceClock("America/Los_Angeles", "2026-12-04T07:30:00Z");
  return filledOn(TOMORROW);
}

it("signs a card the server dated, from a list on a device west of the records zone", async () => {
  const dated = card(26, { ...ON_ITEM, ...lateInTheWest() });
  listCards([dated]);
  await hooks.clicks.get("Technician signoff")!();
  expect(hooks.updates[SIGN_REASON]).toEqual([said("")]);
  expect(taskCard).toHaveBeenCalledTimes(1);
});

it("refuses, from a list, a date a person entered that is after the device's date", async () => {
  morningInNewYork();
  listCards([card(27, { ...ON_ITEM, completionDate: TOMORROW })]);
  await hooks.clicks.get("Technician signoff")!();
  expect(taskCard).not.toHaveBeenCalled();
  expect(hooks.updates[SIGN_REASON]).toEqual([said(SIGNING_DATE)]);
});

// The button's open state, the dialog's signoff in flight and reason, then
// the form's uuid, fields, revising and whether its date is kept.
const FORM_BUSY = 1;
const FORM_REASON = 2;
const FORM_KEPT = 6;
const openForm = (
  stored: TaskCard,
  edits: Partial<TaskCardFields> = {},
  {
    signing = undefined as string | undefined,
    reason = NO_REASON,
    kept = false,
    evidence = [] as TaskEvidence[],
  } = {},
) => {
  workspace.snapshot = snapshot([stored], evidence);
  const fields = { ...taskCardFieldsSchema.parse(stored), ...edits };
  return render(ArchivedJobCardButton, { card: stored }, [
    ...[true, signing, reason],
    ...[stored.uuid, fields, false, kept],
  ]);
};
const sent = () => taskCard.mock.calls.map(([command]) => command);
const SIGN = { action: "sign", uuid: uuid(30), kind: "technician" };

it("signs from the form in one click, saving unsaved changes first", async () => {
  const stored = card(30);
  openForm(stored);
  await hooks.clicks.get("Technician signoff")!();
  expect(sent()).toEqual([{ ...SIGN, version: 1 }]);
  expect(hooks.updates[FORM_REASON]).toEqual([NO_REASON]);
  taskCard.mockClear();
  const html = openForm(stored, { findings: "Seal worn" });
  expect(html).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*signoff/i);
  await hooks.clicks.get("Technician signoff")!();
  expect(sent()).toMatchObject([
    { action: "save", version: 1, fields: { findings: "Seal worn" } },
    { ...SIGN, version: 2 },
  ]);
  expect(hooks.updates[FORM_BUSY]).toEqual(["technician", undefined]);
});

it("ignores a click on the form while a signoff is in flight", async () => {
  const html = openForm(
    card(30),
    { findings: "Seal worn" },
    {
      signing: "technician",
    },
  );
  expect(html).toMatch(/<button[^>]*aria-busy="true"[^>]*>Technician signoff/);
  await hooks.clicks.get("Technician signoff")!();
  await hooks.clicks.get("Inspection signoff")!();
  expect(taskCard).not.toHaveBeenCalled();
  expect(hooks.updates[FORM_REASON]).toEqual([]);
});

it.each<[string, Partial<TaskCardFields>, () => void]>([
  ["Enter the title.", { title: "" }, () => {}],
  [
    "Your unsaved changes would set the job card to canceled, and a canceled job card cannot be signed. Sign it before changing the status, or set the status back.",
    { status: "canceled" },
    () => {},
  ],
  [
    "You are offline. Reconnect to sign this job card.",
    { findings: "Seal worn" },
    () => {
      workspace.online = false;
    },
  ],
])(
  "saves nothing from the form for a signoff that cannot follow: %s",
  async (reason, edits, arrange) => {
    arrange();
    openForm(card(30), edits);
    await hooks.clicks.get("Technician signoff")!();
    expect(taskCard).not.toHaveBeenCalled();
    expect(hooks.updates[FORM_REASON]).toEqual([said(reason)]);
    expect(hooks.updates[FORM_BUSY]).toEqual([]);
  },
);

it("says why the server refused the form's save, and signs nothing", async () => {
  openForm(card(30), { findings: "Seal worn" });
  taskCard.mockRejectedValueOnce(new Error(STALE_CARD));
  await hooks.clicks.get("Technician signoff")!();
  await settled();
  expect(sent()).toMatchObject([{ action: "save" }]);
  expect(hooks.updates[FORM_REASON].at(-1)).toEqual(serverSaid(STALE_SIGNOFF));
  expect(hooks.updates[FORM_BUSY]).toEqual(["technician", undefined]);
});

it.each([
  ["Make the task ready.", "Make the task ready."],
  ["a stale version", STALE_CARD, STALE_SIGNOFF],
])(
  "says the form's save was kept when the server refuses its signoff: %s",
  async (_name, refusal, shown = refusal) => {
    const stored = card(30);
    openForm(stored, { findings: "Seal worn" });
    taskCard.mockResolvedValueOnce(undefined);
    taskCard.mockRejectedValueOnce(new Error(refusal));
    await hooks.clicks.get("Technician signoff")!();
    await settled();
    expect(sent()).toMatchObject([{ action: "save" }, { ...SIGN, version: 2 }]);
    const reason = serverSaid(`${SAVED_NOT_SIGNED} ${shown}`);
    expect(hooks.updates[FORM_REASON].at(-1)).toEqual(reason);
    // Shown on the saved card, and on a card someone else changed since.
    for (const version of [2, 3]) {
      const html = openForm({ ...stored, version }, {}, { reason });
      expect(words(html)).toContain(`${SAVED_NOT_SIGNED} ${shown}`);
    }
  },
);

it("shows the form's reason until the card changes or the form is edited", () => {
  const stored = card(30);
  const reason = said("Make the task ready before signing.");
  const shown = /role="alert"[^>]*>Make the task ready before signing\./;
  expect(openForm(stored, {}, { reason })).toMatch(shown);
  hooks.clicks.get("Add part used")!();
  expect(hooks.updates[FORM_REASON]).toEqual([NO_REASON]);
  expect(openForm({ ...stored, version: 2 }, {}, { reason })).not.toMatch(
    shown,
  );
});

it("refuses, from the form, a date a person entered that is after the device's date", async () => {
  morningInNewYork();
  openForm(card(30), { completionDate: TOMORROW });
  await hooks.clicks.get("Technician signoff")!();
  expect(taskCard).not.toHaveBeenCalled();
  expect(hooks.updates[FORM_REASON]).toEqual([said(SIGNING_DATE)]);
});

it("signs from the form a card the server dated, on a device west of the records zone", async () => {
  openForm(card(30, lateInTheWest()), { findings: "Seal worn" });
  await hooks.clicks.get("Technician signoff")!();
  expect(sent()).toMatchObject([
    { action: "save", fields: { completionDate: TOMORROW } },
    { ...SIGN, version: 2 },
  ]);
});

it("lets the date field take the device's date at most, or a later date the server filled in", () => {
  const filledAhead = card(30, lateInTheWest());
  expect(openForm(filledAhead)).toMatch(/type="date"[^>]*max="2026-12-04"/);
  const deviceDate = /type="date"[^>]*max="2026-12-03"/;
  // The same date without the mark is a person's.
  expect(openForm(card(30, { completionDate: TOMORROW }))).toMatch(deviceDate);
  expect(openForm(card(30))).toMatch(deviceDate);
  expect(openForm(card(30, FILLED))).toMatch(deviceDate);
});

const FILLED = filledOn("2026-12-01");
const FILLED_HINT =
  "Set to the signing day. Enter it if the work finished another day.";
const KEEP_HINT =
  "Moves to the signing day unless you choose Keep this date or enter the finish day.";
const ENTERED_HINT =
  "Entered by hand; signing won’t change it. Clear it to auto-fill.";
const SIGNED_HINT =
  "Set when the technician signed; signing again won’t change it.";
const RESIGN_HINT =
  "Your changes clear the signoffs, so signing again moves this date to the signing day unless you choose Keep this date.";
const offersToKeep = (html: string) =>
  html.includes(">Keep this date</button>");

it("says whose date the completion date is, and what to do about one filled in", () => {
  morningInNewYork();
  const filled = openForm(card(30, FILLED));
  expect(filled).toContain(KEEP_HINT);
  expect(offersToKeep(filled)).toBe(true);
  const blank = openForm(card(30));
  expect(blank).toContain(FILLED_HINT);
  expect(offersToKeep(blank)).toBe(false);
  for (const person of [
    openForm(card(30, { completionDate: FILLED.completionDate })),
    openForm(card(30, FILLED), { completionDate: "2026-12-02" }),
  ]) {
    expect(person).toContain(ENTERED_HINT);
    expect(person).not.toContain("Filled in for you");
    expect(offersToKeep(person)).toBe(false);
  }
});

it("says a technician-signed card's filled-in date stays, and offers no keeping", () => {
  morningInNewYork();
  const signed = card(30, { ...FILLED, technicianSignoff: SIGNED });
  const html = openForm(signed);
  expect(html).toContain(SIGNED_HINT);
  expect(offersToKeep(html)).toBe(false);
  // A changed date is the person's, and its save clears the signoffs.
  expect(openForm(signed, { completionDate: "2026-12-02" })).toContain(
    ENTERED_HINT,
  );
  expect(openForm(signed, { completionDate: "" })).toContain(FILLED_HINT);
  // A status change keeps the signoff, and so its date.
  expect(openForm(signed, { status: "in-progress" })).toContain(SIGNED_HINT);
});

it("says a signed card's date moves when unsaved changes clear the signoff, and offers keeping it", () => {
  morningInNewYork();
  const signed = card(30, { ...FILLED, technicianSignoff: SIGNED });
  for (const edits of [
    { findings: "Seal worn" },
    { status: "draft" as const },
  ]) {
    const html = openForm(signed, edits);
    expect(html).toContain(RESIGN_HINT);
    expect(html).not.toContain(SIGNED_HINT);
    expect(offersToKeep(html)).toBe(true);
  }
});

it("offers to keep a date only once this device has reached it, on a card that can be changed", () => {
  morningInNewYork();
  expect(offersToKeep(openForm(card(30, filledOn("2026-12-03"))))).toBe(true);
  // A person here cannot vouch for a day that has not begun for them.
  const ahead = openForm(card(30, filledOn(TOMORROW)));
  expect(offersToKeep(ahead)).toBe(false);
  expect(ahead).toContain(FILLED_HINT);
  workspace.online = false;
  const readOnly = openForm(card(30, FILLED));
  expect(offersToKeep(readOnly)).toBe(false);
  expect(readOnly).toContain(FILLED_HINT);
});

it("keeps the date in one click: the form is unsaved, and the next save sends the choice", async () => {
  morningInNewYork();
  const stored = card(30, FILLED);
  const reason = said("Make the task ready before signing.");
  const unsaved = "Unsaved changes: signing saves them";
  expect(openForm(stored, {}, { reason })).not.toContain(unsaved);
  hooks.clicks.get("Keep this date")!();
  expect(hooks.updates[FORM_KEPT]).toEqual([true]);
  // A reason said of the form before the choice no longer describes it.
  expect(hooks.updates[FORM_REASON]).toEqual([NO_REASON]);
  const kept = openForm(stored, {}, { kept: true });
  expect(kept).toContain(ENTERED_HINT);
  expect(kept).not.toContain("Keep this date");
  expect(kept).toContain(unsaved);
  await hooks.clicks.get("Technician signoff")!();
  expect(sent()).toEqual([
    {
      action: "save",
      uuid: stored.uuid,
      version: 1,
      fields: taskCardFieldsSchema.parse(stored),
      keepCompletionDate: true,
    },
    { ...SIGN, version: 2 },
  ]);
});

it.each([
  ["another date", "2026-12-02"],
  ["a blank date", ""],
])(
  "sends no choice to keep with %s, which is the person's or filled in anyway",
  async (_name, completionDate) => {
    morningInNewYork();
    openForm(card(30, FILLED), { completionDate }, { kept: true });
    await hooks.clicks.get("Technician signoff")!();
    expect(sent()).toHaveLength(2);
    expect(sent()[0]).toMatchObject({ fields: { completionDate } });
    expect(sent()[0]).not.toHaveProperty("keepCompletionDate");
  },
);

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node.trim();
  if (Array.isArray(node)) return node.map(textOf).join("").trim();
  if (isValidElement<{ children?: ReactNode }>(node))
    return textOf(node.props.children);
  return "";
}

it("opens a card the workspace does not hold by loading its work order", () => {
  workspace.snapshot = snapshot([]);
  const archived = card(12, { workOrderUuid: CLOSED.uuid, title: "Older" });
  older.asked = [];
  older.loaded = { loading: true, error: "", offline: false };
  const loading = render(ArchivedJobCardButton, { card: archived }, [true]);
  expect(older.asked).toContain(CLOSED.uuid);
  expect(loading).toContain("Loading the job card…");
  expect(loading).not.toContain('data-label="Save job card"');
  older.loaded = {
    ...{ loading: false, error: "", offline: false },
    history: {
      workOrder: { ...CLOSED, aircraftUuid: "demo-206" },
      taskCards: [],
      archivedTaskCards: [archived],
      costs: [],
      taskEvidence: [],
      workOrderAttachments: [],
      partsRequests: [],
    },
  };
  const opened = render(ArchivedJobCardButton, { card: archived }, [true]);
  expect(opened).toContain('value="Older"');
});

it("says an older card needs a connection, or was not found, never a blank new card", () => {
  workspace.snapshot = snapshot([]);
  older.loaded = { loading: false, error: "", offline: true };
  const offline = render(
    ArchivedJobCardButton,
    { card: card(13, { workOrderUuid: CLOSED.uuid }) },
    [true],
  );
  expect(offline).toContain("Reconnect to open it.");
  older.loaded = { loading: false, error: "", offline: false };
  const unknown = render(ArchivedJobCardButton, { card: card(14) }, [true]);
  expect(unknown).toContain("Job card not found.");
  expect(unknown).not.toContain('data-label="Save job card"');
});

it("sorts job card rows by number in natural order, and by aircraft", () => {
  const line = (n: number, registration: string): CardLine => ({
    card: card(n),
    registration,
    orderNumber: "",
  });
  const rows = [line(10, "N206DF"), line(2, "N208DF"), line(1, "N182DF")];
  const numbers = (key: keyof typeof CARD_SORTS, dir: "asc" | "desc") =>
    sortRows(rows, CARD_SORTS[key], dir).map((l) => l.card.cardNumber);
  expect(numbers("card", "asc")).toEqual(["TC-1", "TC-2", "TC-10"]);
  expect(numbers("card", "desc")).toEqual(["TC-10", "TC-2", "TC-1"]);
  expect(numbers("aircraft", "asc")).toEqual(["TC-1", "TC-10", "TC-2"]);
});

const BACK_TO_WORK = ["draft", "ready", "in-progress", "completed", "canceled"];
const closedCard = (status: "completed" | "canceled", n = 40) =>
  card(n, {
    ...{ status, technicianSignoff: SIGNED, inspectionSignoff: SIGNED },
    ...{ workOrderUuid: CLOSED.uuid },
  });
const statusValues = (html: string, label: RegExp) =>
  [...(html.match(label)?.[1] ?? "").matchAll(/<option value="([^"]*)"/g)].map(
    (option) => option[1],
  );
const FORM_STATUS = /Task status<\/label><select[^>]*>(.*?)<\/select>/s;
const LIST_STATUS = /aria-label="Task status for [^"]*"[^>]*>(.*?)<\/select>/s;

it.each(["completed", "canceled"] as const)(
  "offers a %s card its way back to work in the form and the list, with its evidence upload open (J5, J11)",
  (status) => {
    const form = openForm(closedCard(status));
    expect(statusValues(form, FORM_STATUS)).toEqual(BACK_TO_WORK);
    expect(form).toContain('data-label="Upload evidence"');
    older.loaded = { loading: false, error: "", offline: false };
    const list = listCards([{ ...closedCard(status), ...ON_ITEM }]);
    expect(statusValues(list, LIST_STATUS)).toEqual(BACK_TO_WORK);
    expect(list).not.toMatch(/<select[^>]*job-card-status-select[^>]*disabled/);
  },
);

it("offers a card that is not closed every status", () => {
  const form = openForm(card(41));
  expect(statusValues(form, FORM_STATUS)).toEqual(taskCardStatuses);
});

it("says, before saving, that a change to a completed card sets it back to Ready and clears its signoffs, and says nothing else (J14)", () => {
  const NOTICE =
    "Saving these changes sets this job card back to Ready and clears its signoffs.";
  const shown = `<div role="status"><p class="notice">${NOTICE}</p></div>`;
  const stored = closedCard("completed");
  expect(openForm(stored, { findings: "Seal worn" })).toContain(shown);
  // The live region stays on the page when there is nothing to say.
  for (const edits of [{}, { status: "ready" as const }]) {
    const html = openForm(stored, edits);
    expect(html).toContain('<div role="status"></div>');
    expect(html).not.toContain(NOTICE);
  }
  for (const other of [closedCard("canceled"), card(42)])
    expect(openForm(other, { findings: "Seal worn" })).not.toContain(NOTICE);
});

it("says, beside the upload, that adding evidence clears a signed card's signoffs, and sets a completed one back to Ready (M4)", () => {
  const notice = (text: string) =>
    `<div role="status"><p class="notice">${text.replace("'", "&#x27;")}</p></div>`;
  const READY =
    "Adding evidence sets this job card back to Ready and clears its signoffs.";
  const CLEARS = "Adding evidence clears this job card's signoffs.";
  expect(openForm(closedCard("completed"))).toContain(notice(READY));
  expect(openForm(closedCard("canceled"))).toContain(notice(CLEARS));
  const unsigned = openForm(card(44));
  expect(unsigned).not.toContain(READY);
  expect(unsigned).not.toContain(CLEARS);
});

it("says that a content change clears the signoffs of a canceled card, which stays canceled (L1)", () => {
  const html = openForm(closedCard("canceled"), { findings: "Seal worn" });
  expect(html).toContain(
    '<div role="status"><p class="notice">Saving these changes clears this job card&#x27;s signoffs.</p></div>',
  );
});

it("offers to delete evidence on a card of an open order, and not on a card of a closed one (H1)", () => {
  const evidence = (taskCardUuid: string): TaskEvidence[] => [
    {
      uuid: "ev-1",
      taskCardUuid,
      name: "scan.pdf",
      size: 1,
      uploadedAt: 1,
      category: "photo",
    },
  ];
  const unsigned = {
    ...{ technicianSignoff: null, inspectionSignoff: null, stepSignoffs: {} },
  };
  const open = card(45, { status: "ready", ...unsigned, ...ON_ITEM });
  expect(openForm(open, {}, { evidence: evidence(open.uuid) })).toContain(
    'aria-label="Delete scan.pdf"',
  );
  const closed = { ...closedCard("completed"), ...unsigned };
  expect(
    openForm(closed, {}, { evidence: evidence(closed.uuid) }),
  ).not.toContain('aria-label="Delete scan.pdf"');
});

it.each(["completed", "canceled"] as const)(
  "says, from the form, to set a %s card back to Ready before signing it, and saves nothing (J8)",
  async (status) => {
    openForm(closedCard(status));
    await hooks.clicks.get("Technician signoff")!();
    expect(taskCard).not.toHaveBeenCalled();
    expect(hooks.updates[FORM_REASON]).toEqual([
      said(`Set this ${status} job card back to Ready before signing it.`),
    ]);
  },
);
