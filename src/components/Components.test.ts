/**
 * Responsibility: Pins how the Components screen groups, searches and flags
 *   components, that a row's Add Service/Inspections button is outlined,
 *   how a limit it cannot compute fails it, what the component, requirement,
 *   baseline and service forms save and refuse, the caution the baseline form
 *   shows, the service date an overhaul or repair is saved with, and the
 *   classes that space the component form's attachments and tag fold.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/Components.tsx, src/data/demo.ts,
 *   src/domain (components, model), convex/values, react-dom/server.
 */
// @vitest-environment node
import { ConvexError } from "convex/values";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { componentSchema, requirementSchema } from "../domain/components";
import { localDate, totalSeconds, type Snapshot } from "../domain/model";
import {
  BaselineForm,
  ComponentForm,
  Components,
  RequirementForm,
  ServiceForm,
} from "./Components";
import {
  MOVEMENT_SORTS,
  REQUIREMENT_SORTS,
  type RequirementTableRow,
} from "./Components";
import { sortRows } from "../domain/tableView";

// The root's states are seeded in the order it declares them, and their
// updates recorded; later states are React's own.
const hooks = vi.hoisted(() => ({
  seeds: [] as unknown[],
  updates: [] as unknown[][],
  effects: [] as (() => void)[],
  forms: new Map<string, FormProps>(),
  search: {} as { item?: string },
}));
type FormProps = {
  onSubmit: (d: FormData) => Promise<void>;
  onChange?: (d: FormData) => void;
};
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useState = (init: unknown) => {
    const slot = hooks.updates.length;
    if (!hooks.seeds.length) return react.useState(init);
    hooks.updates.push([]);
    const update = (next: unknown) => hooks.updates[slot].push(next);
    return [hooks.seeds.shift(), update];
  };
  const useEffect = (effect: () => void) => hooks.effects.push(effect);
  return { ...react, useState, useEffect };
});
vi.mock("./ui", async (original) => ({
  ...(await original<typeof import("./ui")>()),
  Modal: (props: { title: string; children: ReactNode }) =>
    createElement("section", { "data-title": props.title }, props.children),
  AsyncForm: (
    props: FormProps & { submitLabel: string; children: ReactNode },
  ) => {
    hooks.forms.set(props.submitLabel, props);
    return createElement("form", null, props.children);
  },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: () => null,
  useSearch: () => hooks.search,
  useNavigate: () => () => Promise.resolve(),
}));
vi.mock("./PartsRequests", () => ({
  RequestPartsButton: () => "[RequestPartsButton]",
}));
vi.mock("./InventoryScanner", () => ({ ScanButton: () => null }));
vi.mock("./DrsComboBox", () => ({ DrsComboBox: () => null }));
vi.mock("./PlanComponentMovement", () => ({
  PlanComponentMovement: () => createElement("i", null, "Movement plan"),
}));
vi.mock("./InventoryPrinting", () => ({
  InventoryPrintButtons: () => "[InventoryPrintButtons]",
}));
vi.mock("./InventoryAttachments", () => ({
  InventoryAttachments: () => "[InventoryAttachments]",
  InventoryFilePicker: () => "[InventoryFilePicker]",
}));
vi.mock("./TaskCards", () => ({ LinkedTaskCards: () => null }));
vi.mock("./WorkOrders", () => ({ AddToWorkOrder: () => "[AddToWorkOrder]" }));
vi.mock("./AtaChapterField", () => ({ AtaChapterField: () => null }));
vi.mock("./RequiredParts", () => ({
  RequiredPartsFields: () => null,
  PartsAvailability: () => null,
  requiredPartsFromForm: () => [],
}));
vi.mock("./ManagementShared", async (original) => ({
  ...(await original<typeof import("./ManagementShared")>()),
  History: () => null,
}));
vi.mock("./Manuals", () => ({
  ManualLink: () => null,
  ManualReferenceFields: () => null,
  manualReferenceFromForm: () => null,
}));
const manage = vi.fn(async (_command: unknown) => {});
const attachInventoryFile = vi.fn(async (_uuid: string, _file: File) => {});
const workspace = {
  snapshot: demoSnapshot() as Snapshot,
  online: true,
  connected: true,
  backend: { manage, attachInventoryFile },
};
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => workspace, { setState: () => {} }),
}));

const HOUR = 3600;
const base = demoSnapshot();
const n206 = base.aircraft.find((a) => a.uuid === "demo-206")!;
const component = (uuid: string, extra: object = {}) =>
  componentSchema.parse({
    uuid,
    version: 1,
    kind: "component",
    aircraftUuid: "demo-206",
    componentType: "Engine",
    partNumber: "PN",
    serial: "SN-" + uuid,
    manufacturer: "",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: false,
    installed: true,
    installedDate: "2026-01-01",
    installedSeconds: totalSeconds(n206),
    installedCycles: n206.cycles,
    timeSinceNew: 100 * HOUR,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 20,
    serviceDaysBase: 0,
    ...extra,
  });
const requirement = (uuid: string, c: string, extra: object) =>
  requirementSchema.parse({
    uuid,
    version: 1,
    kind: "componentRequirement",
    componentUuid: c,
    aircraftUuid: "demo-206",
    requirementType: "Life Limits",
    description: "Limit " + uuid,
    notes: "",
    calendarIntervalUnit: "MONTHS",
    timeBasis: "TSN",
    timeLimitMode: "ABSOLUTE",
    cycleLimitMode: "ABSOLUTE",
    warningCalendarMonths: 0,
    warningSeconds: 10 * HOUR,
    warningCycles: 0,
    ...extra,
  });
const ENGINE = component("engine", { ataChapter: "72" });
const PUMP = component("pump", {
  componentType: "Appliance",
  aircraftUuid: "demo-208",
  installedSeconds: totalSeconds(base.aircraft[1]),
  installedCycles: base.aircraft[1].cycles,
});
const SPARE = component("spare", { installed: false, aircraftUuid: "" });
const fileOf = (name: string) =>
  new File(["x"], name, { type: "application/pdf" });
const form = (label: string) => hooks.forms.get(label)!;
const fields = (entries: Record<string, string>) => {
  const d = new FormData();
  for (const [k, v] of Object.entries(entries)) d.set(k, v);
  return d;
};

beforeEach(() => {
  workspace.snapshot = { ...base, management: [ENGINE, PUMP, SPARE] };
  workspace.online = true;
  Object.assign(hooks, { seeds: [], updates: [], effects: [], search: {} });
  hooks.forms.clear();
  manage.mockClear();
  attachInventoryFile.mockReset();
});

// The tone of the dotted status pill that reads `status`.
function pillTone(html: string, status: string) {
  const dot = '"><span class="ds-pill-dot" aria-hidden="true"></span>';
  return new RegExp(`ds-tone-(\\w+)${dot}${status}<`).exec(html)?.[1];
}

function page(search = "", location = "all") {
  hooks.seeds = [null, "details", undefined, search, location];
  return renderToStaticMarkup(createElement(Components));
}

describe("the component list", () => {
  it("groups under each aircraft or Inventory, sorted by label", () => {
    const groups = [
      ...page().matchAll(/<table[^>]* aria-label="([^"]+) components"/g),
    ];
    expect(groups.map((m) => m[1])).toEqual(["Inventory", "N206DF", "N208DF"]);
  });

  it("searches registration and ATA chapter", () => {
    expect(page("n208")).toContain('aria-label="N208DF components"');
    expect(page("n208")).not.toContain('aria-label="N206DF components"');
    expect(page("ata 72")).toContain("SN-engine");
    expect(page("ata 72")).not.toContain("SN-pump");
  });

  it("flags a usage limit at zero (Due now) as Past due", () => {
    const limit = { dueCycles: ENGINE.cyclesSinceNew };
    workspace.snapshot.management!.push(requirement("r", "engine", limit));
    expect(page()).toContain("0 cycles");
    expect(page()).toContain(">Past due<");
  });
});

describe("the component row's Add Service/Inspections button", () => {
  // A soft fill would vanish on a highlighted row, so it is outlined.
  it("is outlined, not soft, in every row that can be serviced", () => {
    const cells = page().match(
      /<td role="cell" class="mx-cell-actions">.*?<\/td>/g,
    );
    const classes = (cells ?? []).flatMap((cell) =>
      [
        ...cell.matchAll(
          /<button class="([^"]*)"[^>]*>(?:<svg.*?<\/svg>)?Add Service\/Inspections</g,
        ),
      ].map((m) => m[1].split(" ")),
    );
    expect(classes.length).toBeGreaterThan(0);
    for (const names of classes) {
      expect(names).toContain("accent");
      expect(names).not.toContain("soft");
    }
  });
});

describe("requirement statuses", () => {
  it("fails on a limit it cannot compute (Characterizes current behaviour)", () => {
    const early = component("early", {
      installedSeconds: totalSeconds(n206) + HOUR,
    });
    workspace.snapshot.management = [early, requirement("r", "early", {})];
    expect(() => page()).toThrow(
      "Aircraft readings or date precede the installation baseline.",
    );
    const far = { lastDate: "2026-01-01", calendarIntervalValue: 10_000 };
    const limit = { ...far, calendarIntervalUnit: "YEARS" };
    workspace.snapshot.management = [ENGINE, requirement("r", "engine", limit)];
    expect(() => page()).toThrow("Calendar interval exceeds supported dates.");
  });

  it("tones each requirement's status by its level", () => {
    const cycles = ENGINE.cyclesSinceNew;
    workspace.snapshot.management!.push(
      requirement("past", "engine", { dueCycles: cycles - 1 }),
      requirement("soon", "engine", {
        dueCycles: cycles + 1,
        warningCycles: 5,
      }),
      requirement("fine", "engine", { dueCycles: cycles + 100 }),
      requirement("land", "engine", {
        dueLandings: 1,
        landingReferenceAircraftUuid: "demo-208",
      }),
    );
    hooks.seeds = [ENGINE, "details", undefined, "", "all"];
    const html = renderToStaticMarkup(createElement(Components));
    expect(pillTone(html, "Past due")).toBe("danger");
    expect(pillTone(html, "Due soon")).toBe("warn");
    expect(pillTone(html, "Tracked")).toBe("neutral");
    expect(pillTone(html, "Set landing baseline")).toBe("neutral");
  });
});

describe("requirement actions", () => {
  it("offers parts and work order actions on an installed component's requirement", () => {
    workspace.snapshot.management!.push(
      requirement("r", "engine", { dueCycles: ENGINE.cyclesSinceNew + 100 }),
    );
    hooks.seeds = [ENGINE, "details", undefined, "", "all"];
    const html = renderToStaticMarkup(createElement(Components));
    const actions = html.match(/<span class="mx-table-actions">.*?<\/span>/)!;
    expect(actions[0]).toContain("[RequestPartsButton]");
    expect(actions[0]).toContain("[AddToWorkOrder]");
  });
});

describe("a ?item= link", () => {
  it("opens the linked component's details", () => {
    hooks.search = { item: "pump" };
    page();
    hooks.effects[0]();
    expect(hooks.updates.slice(0, 2)).toEqual([[PUMP], ["details"]]);
  });
});

const onDone = vi.fn();
const NEW_SPARE = { componentType: "Engine", serial: "SN-9" };
const render = (files: File[], record?: typeof ENGINE) => {
  hooks.seeds = [files, undefined, ""];
  renderToStaticMarkup(createElement(ComponentForm, { onDone, record }));
  return form(record ? "Save component details" : "Save component");
};

describe("ComponentForm attachments", () => {
  it("refuses attachments offline before saving anything", async () => {
    workspace.online = false;
    await expect(
      render([fileOf("a.pdf")]).onSubmit(fields(NEW_SPARE)),
    ).rejects.toThrow("Reconnect before saving a component with attachments.");
    expect(manage).not.toHaveBeenCalled();
  });

  it("offers the failed file and the rest for retry, with the refusal", async () => {
    attachInventoryFile
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ConvexError("File refused."));
    const files = ["a.pdf", "b.pdf", "c.pdf"].map(fileOf);
    await render(files).onSubmit(fields(NEW_SPARE));
    const [filesLeft, saved, error] = hooks.updates;
    expect(filesLeft[0]).toEqual(files.slice(1));
    expect(error).toEqual(["File refused."]);
    expect(saved[0]).toMatchObject({ serial: "SN-9", version: 1 });
    expect(onDone).not.toHaveBeenCalled();
  });

  it("shows no server internals for a failed upload", async () => {
    attachInventoryFile.mockRejectedValue(
      new Error("[CONVEX A(files:attach)] [Request ID: 1] Server Error"),
    );
    await render([fileOf("a.pdf")]).onSubmit(fields(NEW_SPARE));
    expect(hooks.updates[2]).toEqual(["Upload failed."]);
  });
});

describe("ComponentForm spacing hooks", () => {
  it("gives the attachments block and the folded tag fields their own classes", () => {
    hooks.seeds = [[], undefined, ""];
    const html = renderToStaticMarkup(createElement(ComponentForm, { onDone }));
    expect(html).toContain(
      '<section class="component-attachments" aria-label="8130 / supporting attachments"><h3>8130 / supporting attachments</h3><p class="muted">Uploaded on save.',
    );
    expect(html).toContain(
      '<details class="component-tag-details"><summary>Incoming component tag / 8130 details</summary>',
    );
  });
});

describe("ComponentForm for an edit", () => {
  it("keeps the stored readings when editing", async () => {
    const readings = {
      installedSeconds: "1",
      timeSinceNew: "2",
      cyclesSinceNew: "3",
    };
    await render([], ENGINE).onSubmit(fields({ ...NEW_SPARE, ...readings }));
    expect(manage.mock.calls[0][0]).toMatchObject({
      record: {
        installedSeconds: ENGINE.installedSeconds,
        timeSinceNew: ENGINE.timeSinceNew,
        cyclesSinceNew: ENGINE.cyclesSinceNew,
        version: ENGINE.version,
      },
    });
  });
});

describe("ComponentForm for a new component", () => {
  it("installs a trackable part in its assembly's position", async () => {
    const parent = { ...ENGINE, installPosition: "LEFT" as const };
    hooks.seeds = [[], undefined, ""];
    const props = {
      onDone,
      parentComponent: parent,
      initialAircraftUuid: "demo-206",
    };
    renderToStaticMarkup(createElement(ComponentForm, props));
    await form("Save component").onSubmit(
      fields({
        ...NEW_SPARE,
        installPosition: "RIGHT",
        installedSeconds: "1",
        installedCycles: "1",
      }),
    );
    expect(manage.mock.calls[0][0]).toMatchObject({
      record: { installPosition: "LEFT", parentComponentUuid: "engine" },
    });
  });

  it("starts pre-filled readings blank instead of at zero", () => {
    const tsn = (html: string) =>
      /<input[^>]*name="timeSinceNew"[^>]*>/.exec(html)![0];
    const blank = renderToStaticMarkup(
      createElement(ComponentForm, {
        onDone,
        defaults: { componentType: "Pump" },
      }),
    );
    const fresh = renderToStaticMarkup(
      createElement(ComponentForm, { onDone }),
    );
    expect(tsn(blank)).not.toContain("value=");
    expect(tsn(fresh)).toContain('value="0"');
  });
});

describe("RequirementForm", () => {
  const renderRequirement = (c = ENGINE, defaults?: object) => {
    const onDone = () => {};
    return renderToStaticMarkup(
      createElement(RequirementForm, { c, defaults, onDone }),
    );
  };

  it("previews when pre-filled limits fall due, first reached", () => {
    hooks.seeds = [{ time: true, calendar: false, cycles: true }, ""];
    renderRequirement(ENGINE, { description: "Life" });
    const preview = (entries: Record<string, string>) => {
      form("Calculate and save").onChange!(fields(entries));
      return hooks.updates[1].at(-1);
    };
    const limits = { intervalSeconds: "200", intervalCycles: "50" };
    const life = { requirementType: "Life Limits", description: "Life" };
    expect(preview({ ...life, ...limits })).toBe(
      "Next due: 200 TSN hours or 50 cycles (first reached).",
    );
    expect(preview({ ...life, intervalSeconds: "abc" })).toBe(
      "Enter limits and verified history to calculate due values.",
    );
  });

  it("offers landings only for an installed component", () => {
    const landings = (html: string) => /<input[^>]*>Landings</.exec(html)![0];
    expect(landings(renderRequirement(ENGINE))).not.toContain("disabled");
    expect(landings(renderRequirement(SPARE))).toContain("disabled");
  });
});

describe("ServiceForm", () => {
  it("plans an installed component's removal on a work order", () => {
    const html = renderToStaticMarkup(
      createElement(ServiceForm, { c: ENGINE, onDone: () => {} }),
    );
    expect(html).toContain("Movement plan");
  });

  it("records a stored component's overhaul with today's date", async () => {
    hooks.seeds = ["overhaul"];
    renderToStaticMarkup(
      createElement(ServiceForm, { c: SPARE, onDone: () => {} }),
    );
    await form("Save service event").onSubmit(fields({ reason: "Overhauled" }));
    expect(manage.mock.calls[0][0]).toMatchObject({
      action: "component.service",
      uuid: "spare",
      operation: "overhaul",
      reason: "Overhauled",
      date: localDate(),
    });
  });
});

describe("ServiceForm's service date", () => {
  const render = (...seeds: unknown[]) => {
    hooks.seeds = ["overhaul", ...seeds];
    return renderToStaticMarkup(
      createElement(ServiceForm, { c: SPARE, onDone: () => {} }),
    );
  };
  const dateField = (html: string) =>
    /<input[^>]*name="date"[^>]*>/.exec(html)![0];

  it("offers a date field that defaults to today and cannot pass it", () => {
    const field = dateField(render());
    expect(field).toContain('type="date"');
    expect(field).toContain(`value="${localDate()}"`);
    expect(field).toContain(`max="${localDate()}"`);
    expect(field).toContain("required");
    expect(render()).toContain("Service date");
  });
  it("says later compliance is left alone only for an earlier date", () => {
    const hint =
      "Requirements with compliance after this date are left as they are.";
    expect(render(localDate())).not.toContain(hint);
    expect(render("2026-01-10")).toContain(hint);
  });
  it("returns the date to today when the service action changes", () => {
    hooks.seeds = ["overhaul", "2026-01-10"];
    const shown = ServiceForm({ c: SPARE, onDone: () => {} }) as ReactElement<{
      onOperation: (operation: string) => void;
    }>;
    shown.props.onOperation("repair");
    expect(hooks.updates[0]).toEqual(["repair"]);
    expect(hooks.updates[1]).toEqual([]);
    shown.props.onOperation("install");
    expect(hooks.updates[1]).toEqual([localDate()]);
  });
  it("follows the date typed, falling back to today when it is cleared", () => {
    render(localDate());
    form("Save service event").onChange!(fields({ date: "2026-01-10" }));
    form("Save service event").onChange!(fields({ date: "" }));
    expect(hooks.updates[1]).toEqual(["2026-01-10", localDate()]);
  });
  it.each(["overhaul", "repair"] as const)(
    "saves the %s on the date chosen",
    async (operation) => {
      hooks.seeds = [operation];
      renderToStaticMarkup(
        createElement(ServiceForm, { c: SPARE, onDone: () => {} }),
      );
      await form("Save service event").onSubmit(
        fields({ reason: "Shop visit", date: "2026-01-10" }),
      );
      expect(manage.mock.calls[0][0]).toMatchObject({
        action: "component.service",
        operation,
        date: "2026-01-10",
      });
    },
  );
  it("has no date field to change when planning an installation or removal", () => {
    for (const c of [SPARE, ENGINE]) {
      const html = renderToStaticMarkup(
        createElement(ServiceForm, { c, onDone: () => {} }),
      );
      expect(html).toContain("Movement plan");
      expect(html).not.toContain('name="date"');
    }
  });
});

describe("BaselineForm's review", () => {
  const ABOVE_NAME = "Limit above";
  const withRequirement = (extra: object) => {
    workspace.snapshot = {
      ...base,
      management: [
        SPARE,
        requirement("above", "spare", { description: ABOVE_NAME, ...extra }),
      ],
    };
  };
  const reading = (hours: string) =>
    fields({
      timeSinceNew: hours,
      timeSinceOverhaul: "",
      timeSinceRepair: "",
      cyclesSinceNew: "20",
    });
  const typed = (entries: FormData) => {
    hooks.seeds = [[]];
    renderToStaticMarkup(
      createElement(BaselineForm, { c: SPARE, onDone: () => {} }),
    );
    form("Save verified baseline").onChange!(entries);
    return hooks.updates[0].at(-1);
  };

  it("lists recorded compliance above the typed readings", () => {
    withRequirement({ intervalSeconds: 200 * HOUR, lastSeconds: 50 * HOUR });
    expect(typed(reading("10"))).toEqual([
      {
        kind: "requirement",
        uuid: "above",
        name: ABOVE_NAME,
        measure: "hours",
      },
    ]);
  });
  it("lists nothing at or above the recorded compliance", () => {
    withRequirement({ intervalSeconds: 200 * HOUR, lastSeconds: 50 * HOUR });
    expect(typed(reading("50"))).toEqual([]);
  });
  it("lists nothing while a reading is still being typed", () => {
    withRequirement({ intervalSeconds: 200 * HOUR, lastSeconds: 50 * HOUR });
    expect(typed(reading("1.23"))).toEqual([]);
  });
  it("shows the caution when the form opens on readings already below compliance", () => {
    withRequirement({ intervalSeconds: 200 * HOUR, lastSeconds: 150 * HOUR });
    const html = renderToStaticMarkup(
      createElement(BaselineForm, { c: SPARE, onDone: () => {} }),
    );
    expect(html).toContain(
      `Recorded compliance is above this baseline on: ${ABOVE_NAME}.`,
    );
    expect(html).toContain('role="status"');
  });
  it("shows the caution for what the review found, and nothing for none", () => {
    const render = (above: unknown[]) => {
      hooks.seeds = [above];
      return renderToStaticMarkup(
        createElement(BaselineForm, { c: SPARE, onDone: () => {} }),
      );
    };
    const found = [
      {
        kind: "requirement",
        uuid: "above",
        name: ABOVE_NAME,
        measure: "hours",
      },
    ];
    expect(render(found)).toContain(
      `Recorded compliance is above this baseline on: ${ABOVE_NAME}.`,
    );
    expect(render([])).not.toContain("Recorded compliance is above");
  });
  it("still saves a baseline below recorded compliance", async () => {
    withRequirement({ intervalSeconds: 200 * HOUR, lastSeconds: 50 * HOUR });
    hooks.seeds = [[]];
    renderToStaticMarkup(
      createElement(BaselineForm, { c: SPARE, onDone: () => {} }),
    );
    await form("Save verified baseline").onSubmit(reading("10"));
    expect(manage.mock.calls[0][0]).toMatchObject({
      action: "component.baseline",
      uuid: "spare",
      timeSinceNew: 10 * HOUR,
    });
  });
});

describe("requirement and movement sorts", () => {
  it("orders requirements by description and movements by time", () => {
    const row = (uuid: string, description: string) =>
      ({
        r: requirement(uuid, "engine", { description }),
      }) as RequirementTableRow;
    const rows = [row("b", "Overhaul"), row("a", "Inspect"), row("c", "Test")];
    expect(
      sortRows(rows, REQUIREMENT_SORTS.requirement, "asc").map((x) => x.r.uuid),
    ).toEqual(["a", "b", "c"]);
    type Movement = Parameters<typeof MOVEMENT_SORTS.date.value>[0];
    const moves = [2, 3, 1].map((at) => ({ at }) as Movement);
    expect(
      sortRows(moves, MOVEMENT_SORTS.date, "desc").map((m) => m.at),
    ).toEqual([3, 2, 1]);
  });
});

// The demo user as a non-administrator in one group of the program.
function asMember(permissions: string[], aircraftIds: string[] = []) {
  workspace.snapshot = {
    ...base,
    groups: [
      {
        id: "g",
        name: "Group",
        programUuid: "demo-program",
        aircraftIds,
        permissions,
      } as Snapshot["groups"][number],
    ],
    management: [ENGINE, PUMP, SPARE],
    user: { ...base.user, isAdmin: false, groupIds: ["g"] },
  };
}

describe("a component's files and labels follow who manages it (ADR-0029)", () => {
  // The page with the named component selected, on its details.
  const details = (uuid: string) => {
    const selected = workspace.snapshot.management!.find(
      (r) => r.uuid === uuid,
    );
    hooks.seeds = [selected, "details", undefined, "", "all"];
    return renderToStaticMarkup(createElement(Components));
  };
  it("shows a mechanic of its aircraft the file section and the print buttons", () => {
    asMember(["read", "maintenance"], ["demo-206"]);
    const html = details("engine");
    expect(html).toContain("[InventoryAttachments]");
    expect(html).toContain("[InventoryPrintButtons]");
  });
  it("shows neither to a read-only member, nor for a component on an aircraft the mechanic does not maintain", () => {
    asMember(["read"], ["demo-206"]);
    expect(details("engine")).not.toContain("[InventoryAttachments]");
    asMember(["read", "maintenance"], ["demo-206"]);
    expect(details("pump")).not.toContain("[InventoryAttachments]");
  });
  it("offers a component held in stock to any member who manages the inventory", () => {
    asMember(["read", "maintenance"], ["demo-206"]);
    expect(details("spare")).toContain("[InventoryAttachments]");
  });
  it("offers file picking on a new component to a mechanic, not to a read-only member", () => {
    asMember(["read", "maintenance"], ["demo-206"]);
    hooks.seeds = [[], undefined, ""];
    expect(
      renderToStaticMarkup(createElement(ComponentForm, { onDone })),
    ).toContain("[InventoryFilePicker]");
    asMember(["read"], ["demo-206"]);
    hooks.seeds = [[], undefined, ""];
    expect(
      renderToStaticMarkup(createElement(ComponentForm, { onDone })),
    ).not.toContain("[InventoryFilePicker]");
  });
});
