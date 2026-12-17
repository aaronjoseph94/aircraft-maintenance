/**
 * Responsibility: Pins how the aircraft form keeps total time across meters
 *   and which readings it saves, the caution it shows when the typed totals
 *   fall below recorded values or would leave an inspection unreadable
 *   (worked out again only when they or the workspace change), that the
 *   Aircraft page draws a card per aircraft, the status strip's count per
 *   status, who may add aircraft and edit programs, and what a program
 *   transfer offers.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/Fleet.tsx, src/data/demo.ts,
 *   src/domain (components, readings, model), react-dom/server.
 */
// @vitest-environment node
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot, demoWorkspace } from "../data/demo";
import type { Component } from "../domain/components";
import { reviewAircraftCorrection } from "../domain/aircraftCorrectionReview";
import { hoursField } from "../domain/readings";
import type { Aircraft, Inspection, Snapshot } from "../domain/model";
import { AircraftForm, AircraftPage, ProgramsPage } from "./Fleet";

// The root's states are seeded in the order it declares them, and their
// updates recorded; later states are React's own.
const hooks = vi.hoisted(() => ({
  seeds: [] as unknown[],
  updates: [] as unknown[][],
  changes: new Map<string, (e: unknown) => void>(),
  submit: undefined as ((d: FormData) => Promise<void>) | undefined,
  // When set, useMemo keeps its values from one render to the next, as React
  // does for a component that renders again, by order and dependencies.
  memos: undefined as { deps: unknown[]; value: unknown }[] | undefined,
  memoSlot: 0,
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
  const useMemo = (make: () => unknown, deps: unknown[]) => {
    if (!hooks.memos) return react.useMemo(make, deps);
    const slot = hooks.memoSlot++;
    const kept = hooks.memos[slot];
    if (kept?.deps.every((d, i) => Object.is(d, deps[i]))) return kept.value;
    hooks.memos[slot] = { deps, value: make() };
    return hooks.memos[slot].value;
  };
  return { ...react, useState, useMemo };
});
vi.mock("../domain/aircraftCorrectionReview", async (original) => {
  const real =
    await original<typeof import("../domain/aircraftCorrectionReview")>();
  return {
    ...real,
    reviewAircraftCorrection: vi.fn(real.reviewAircraftCorrection),
  };
});
// Tests compile JSX for development, so controls are seen in jsxDEV.
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  type Props = { name?: string; onChange?: (e: unknown) => void };
  const jsxDEV = (type: unknown, props: Props, ...rest: unknown[]) => {
    if (type === "select" || type === "input")
      if (props.onChange)
        hooks.changes.set(`${type}:${props.name ?? ""}`, props.onChange);
    return (runtime.jsxDEV as (...args: unknown[]) => unknown)(
      type,
      props,
      ...rest,
    );
  };
  return { ...runtime, jsxDEV };
});
vi.mock("./ui", async (original) => ({
  ...(await original<typeof import("./ui")>()),
  Modal: (props: { children: ReactNode }) =>
    createElement("section", null, props.children),
  AsyncForm: (props: {
    onSubmit: (d: FormData) => Promise<void>;
    children: ReactNode;
  }) => {
    hooks.submit = props.onSubmit;
    return createElement("form", null, props.children);
  },
}));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("./Costs", () => ({ AircraftCostSummary: () => null }));
vi.mock("./AircraftStatus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./AircraftStatus")>()),
  AircraftStatusReasons: () => null,
}));
vi.mock("./AircraftPhoto", () => ({ AircraftPhoto: () => null }));
vi.mock("./AddressFields", () => ({ AddressFields: () => null }));
vi.mock("./DrsComboBox", () => ({ DrsComboBox: () => null }));
vi.mock("./Components", () => ({ ComponentForm: () => null }));
vi.mock("./Manuals", () => ({ AircraftManuals: () => null }));
vi.mock("./EngineTrends", () => ({ AircraftEngineTrends: () => null }));
vi.mock("./ManagementShared", () => ({ History: () => null }));
const fleet = vi.fn(async (_command: unknown) => {});
const workspace = {
  snapshot: demoSnapshot() as Snapshot,
  online: true,
  connected: true,
  backend: { fleet },
};
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select?: (state: typeof workspace) => unknown) =>
      select ? select(workspace) : workspace,
    { setState: () => {} },
  ),
}));

const HOUR = 3600;
const base = demoSnapshot();
const R66 = {
  ...base.aircraft[0],
  uuid: "r66",
  registration: "N66R",
  model: " r66 ",
  helicopter: true,
  turbine: true,
  meter: "hobbs",
  currentCyclicHobbs: 12 * HOUR,
  flightTimeLog: true,
  currentFlightTimeLog: undefined,
} as Aircraft;
const SECOND = { uuid: "p2", version: 1, name: "Second", address: "" };
const READINGS = ["100.0", "90.0", "0.0"];

beforeEach(() => {
  workspace.snapshot = {
    ...base,
    aircraft: [...base.aircraft, R66],
    programs: [...base.programs!, SECOND],
  } as Snapshot;
  workspace.online = true;
  Object.assign(hooks, {
    seeds: [],
    updates: [],
    submit: undefined,
    memos: undefined,
    memoSlot: 0,
  });
  hooks.changes.clear();
  fleet.mockClear();
});

// Seeds the form's states: meter, the flight time log option and reading,
// turbine, helicopter, collective, Hobbs, tach and adjustment, then what was
// last typed in the form, if the test says. `own` replaces the flight time
// log reading, the turbine option or the collective reading.
function form(
  meter: string,
  initial?: Aircraft,
  options = [false, false],
  typed?: { data: FormData; readings: string[] },
  own: { logReading?: string; turbine?: boolean; cyclic?: string } = {},
) {
  const [flightTimeLog, helicopter] = options;
  hooks.seeds = [
    meter,
    flightTimeLog,
    own.logReading ?? "7.5",
    own.turbine ?? true,
    helicopter,
    own.cyclic ?? "12.0",
    ...(typed?.readings ?? READINGS),
    ...(typed ? [typed.data] : []),
  ];
  hooks.memoSlot = 0;
  return renderToStaticMarkup(
    createElement(AircraftForm, { initial, onDone: () => {} }),
  );
}

describe("AircraftForm", () => {
  it("keeps total time when the meter changes, through the adjustment", () => {
    form("hobbs");
    hooks.changes.get("select:")!({ target: { value: "tach" } });
    expect(hooks.updates[8]).toEqual(["10"]);
    expect(hooks.updates[0]).toEqual(["tach"]);
  });

  it("moves a collective meter to the Hobbs when the helicopter option goes", () => {
    form("cyclic", R66, [false, true]);
    hooks.changes.get("input:helicopter")!({ target: { checked: false } });
    expect(hooks.updates[0]).toEqual(["hobbs"]);
    expect(hooks.updates[4]).toEqual([false]);
  });

  it("keeps the stored option readings while those options are off", async () => {
    form("hobbs", R66);
    const d = new FormData();
    d.set("landings", "5");
    await hooks.submit!(d);
    expect(fleet.mock.calls[0][0]).toMatchObject({
      aircraft: { currentCyclicHobbs: 12 * HOUR, currentHobbs: 100 * HOUR },
    });
  });

  it("labels an R66's cycles as engine starts", () => {
    expect(form("cyclic", R66, [false, true])).toContain("Engine start cycles");
  });
});

describe("the caution on the edit form", () => {
  const stored = base.aircraft[0];
  const CAUTION = "These totals are below recorded values on: ";
  const KEPT =
    " Saving does not change those records. Correct them afterwards.";
  // Typed hours far below the stored aircraft's, the way the form holds them.
  const LOWERED = ["100.0", "90.0", "0.0"];

  // What the person has typed: the stored aircraft's own fields.
  function typed(readings = LOWERED, edit: Record<string, string> = {}) {
    const data = new FormData();
    const fields = {
      registration: stored.registration,
      make: stored.make,
      model: stored.model,
      faaSearchModel: "",
      serial: stored.serial,
      status: stored.operationalStatus,
      cycles: String(stored.cycles),
      landings: String(stored.landings),
      ...edit,
    };
    for (const [name, text] of Object.entries(fields)) data.set(name, text);
    return { data, readings };
  }

  const inspection = (reference: string, lastHours: number): Inspection => ({
    ...base.inspections[0],
    uuid: reference,
    aircraftUuid: stored.uuid,
    reference,
    lastSeconds: lastHours * HOUR,
  });

  const pump = (serial: string, installedHours: number) =>
    ({
      uuid: `pump-${serial}`,
      version: 1,
      kind: "component",
      aircraftUuid: stored.uuid,
      componentType: "Pump",
      serial,
      trackTime: true,
      trackCycles: false,
      installed: true,
      installedSeconds: installedHours * HOUR,
      installedCycles: 0,
      timeSinceNew: 10 * HOUR,
      timeSinceOverhaul: null,
      timeSinceRepair: null,
      cyclesSinceNew: 0,
    }) as unknown as Component;

  const edit = (state = typed()) =>
    form("hobbs", stored, [false, false], state);

  it("names the records the typed totals fall below, and that saving leaves them alone", () => {
    workspace.snapshot.inspections = [
      inspection("Phase 2", 200),
      inspection("Annual", 150),
    ];
    expect(edit()).toContain(`${CAUTION}Phase 2, Annual.${KEPT}`);
  });

  // fleet.css spaces the caution's lines by this class; styles.css gives
  // paragraphs no margin, so without it they run together.
  it("carries the class that spaces its lines apart", () => {
    workspace.snapshot.inspections = [inspection("Phase 2", 200)];
    expect(edit()).toContain("ds-tone-warn fleet-correction");
  });

  it("names the components whose installation reading stops at zero", () => {
    workspace.snapshot.management = [pump("S1", 5), pump("S2", 1)];
    expect(edit()).toContain(
      "Installation readings stop at zero for: Pump · S1, Pump · S2. Their recorded time and cycles are kept.",
    );
  });

  it("names five records, then how many more", () => {
    const names = ["A", "B", "C", "D", "E", "F", "G"];
    workspace.snapshot.inspections = names.map((n) => inspection(n, 200));
    expect(edit()).toContain(`${CAUTION}A, B, C, D, E and 2 more.${KEPT}`);
    workspace.snapshot.inspections = names
      .slice(0, 5)
      .map((n) => inspection(n, 200));
    expect(edit()).toContain(`${CAUTION}A, B, C, D, E.${KEPT}`);
  });

  // The save does not measure inspections, so this line is the only warning
  // for a record the form could not compare with the totals.
  it("says which inspections could not be checked, beside what it could", () => {
    workspace.snapshot.inspections = [
      inspection("Phase 2", 200),
      { ...inspection("Borescope", 200), componentUuid: "gone" },
    ];
    const html = edit();
    expect(html).toContain(`${CAUTION}Phase 2.${KEPT}`);
    expect(html).toContain(
      "Could not be checked against these totals: Borescope. Correct them under Inspections.",
    );
  });

  it("names five unchecked inspections, then how many more", () => {
    workspace.snapshot.inspections = ["A", "B", "C", "D", "E", "F"].map(
      (n) => ({ ...inspection(n, 200), componentUuid: "gone" }),
    );
    expect(edit()).toContain(
      "Could not be checked against these totals: A, B, C, D, E and 1 more. Correct them under Inspections.",
    );
  });

  // The review clones the workspace and runs the save: about 12 ms per MB of
  // snapshot, and the form renders on every key.
  it("works the review out again only when what was typed, or the workspace, changed", () => {
    workspace.snapshot.inspections = [inspection("Phase 2", 200)];
    hooks.memos = [];
    const review = vi.mocked(reviewAircraftCorrection);
    review.mockClear();
    const state = typed();
    edit(state);
    edit(state);
    expect(review).toHaveBeenCalledTimes(1);
    const other = typed(LOWERED, { model: "Other" });
    expect(edit(other)).toContain(CAUTION);
    edit(other);
    expect(review).toHaveBeenCalledTimes(2);
    workspace.snapshot = { ...workspace.snapshot };
    edit(other);
    expect(review).toHaveBeenCalledTimes(3);
    edit({ data: other.data, readings: ["99.0", ...other.readings.slice(1)] });
    expect(review).toHaveBeenCalledTimes(4);
  });

  describe("when saving would leave an inspection unreadable", () => {
    const UNREADABLE =
      "Saving would leave no collective hourmeter reading for the inspections measured on it: Phase 2. Change or remove those inspections under Inspections first, or keep Helicopter selected with a Collective hourmeter reading.";
    const heli = {
      ...stored,
      helicopter: true,
      currentCyclicHobbs: 100 * HOUR,
    } as Aircraft;
    // The typed readings are the stored ones: no counter changed.
    const asStored = typed([
      hoursField(heli.currentHobbs),
      hoursField(heli.currentTach),
      hoursField(heli.adjustmentSeconds),
    ]);
    const collective = (usageMeter: Inspection["usageMeter"]) => ({
      ...inspection("Phase 2", 0),
      dueSeconds: 200 * HOUR,
      usageMeter,
    });
    const editHeli = (helicopter: boolean) =>
      form("hobbs", heli, [false, helicopter], asStored);

    beforeEach(() => {
      workspace.snapshot.aircraft = workspace.snapshot.aircraft.map((a) =>
        a.uuid === heli.uuid ? heli : a,
      );
    });

    it("says so before the save, with no counter changed", () => {
      workspace.snapshot.inspections = [collective("collective")];
      expect(editHeli(false)).toContain(UNREADABLE);
    });

    it.each([
      ["Helicopter stays ticked", true, "collective"],
      [
        "no inspection is measured on the collective hourmeter",
        false,
        "aircraft",
      ],
    ] as const)("says nothing when %s", (_, helicopter, usageMeter) => {
      workspace.snapshot.inspections = [collective(usageMeter)];
      const html = editHeli(helicopter);
      expect(html).not.toContain("Saving would leave");
      expect(html).toContain('<div role="status"></div>');
    });

    // The field is required, so an emptied reading cannot be saved: it is a
    // reading being retyped, and announcing a refusal for it is only noise.
    it("says nothing while the Collective hourmeter reading is emptied to be retyped", () => {
      workspace.snapshot.inspections = [collective("collective")];
      const review = vi.mocked(reviewAircraftCorrection);
      review.mockClear();
      const html = form("hobbs", heli, [false, true], asStored, { cyclic: "" });
      expect(html).not.toContain("Saving would leave");
      expect(html).toContain('<div role="status"></div>');
      expect(review).not.toHaveBeenCalled();
    });

    it("still says so once Helicopter is unticked with the reading emptied", () => {
      workspace.snapshot.inspections = [collective("collective")];
      expect(
        form("hobbs", heli, [false, false], asStored, { cyclic: "" }),
      ).toContain(UNREADABLE);
    });
  });

  // The review clones the workspace, so each thing it reads must start it
  // again: a dependency missing from the memo would keep a stale caution.
  describe("works the review out again when only one input changes", () => {
    const state = typed();
    type Shown = {
      meter: string;
      options: boolean[];
      readings: string[];
      own: { logReading: string; turbine: boolean; cyclic: string };
      initial: Aircraft;
    };
    const shown: Shown = {
      meter: "hobbs",
      options: [true, true],
      readings: LOWERED,
      own: { logReading: "7.5", turbine: true, cyclic: "12.0" },
      initial: stored,
    };
    const show = (s: Shown) =>
      form(
        s.meter,
        s.initial,
        s.options,
        { ...state, readings: s.readings },
        s.own,
      );

    it.each<[string, (s: Shown) => Shown]>([
      ["meter", (s) => ({ ...s, meter: "tach" })],
      ["tach reading", (s) => ({ ...s, readings: ["100.0", "91.0", "0.0"] })],
      ["adjustment", (s) => ({ ...s, readings: ["100.0", "90.0", "1.0"] })],
      ["turbine option", (s) => ({ ...s, own: { ...s.own, turbine: false } })],
      ["helicopter option", (s) => ({ ...s, options: [true, false] })],
      ["flight time log option", (s) => ({ ...s, options: [false, true] })],
      [
        "flight time log reading",
        (s) => ({ ...s, own: { ...s.own, logReading: "8.5" } }),
      ],
      [
        "collective reading",
        (s) => ({ ...s, own: { ...s.own, cyclic: "13.0" } }),
      ],
      ["stored aircraft", (s) => ({ ...s, initial: { ...stored } })],
    ])("the %s", (_, change) => {
      workspace.snapshot.inspections = [inspection("Phase 2", 200)];
      hooks.memos = [];
      const review = vi.mocked(reviewAircraftCorrection);
      review.mockClear();
      show(shown);
      show(shown);
      expect(review).toHaveBeenCalledTimes(1);
      show(change(shown));
      expect(review).toHaveBeenCalledTimes(2);
    });
  });

  it("keeps its live region on the form before any text arrives", () => {
    workspace.snapshot.inspections = [inspection("Phase 2", 200)];
    expect(form("hobbs", stored)).toContain('<div role="status"></div>');
  });

  it("shows nothing while the counters are as stored, whatever is recorded above them", () => {
    workspace.snapshot.inspections = [inspection("Phase 2", 100_000)];
    const readings = [
      hoursField(stored.currentHobbs),
      hoursField(stored.currentTach),
      hoursField(stored.adjustmentSeconds),
    ];
    const html = edit(typed(readings, { model: "Edited model" }));
    expect(html).not.toContain(CAUTION);
    expect(html).toContain('<div role="status"></div>');
  });

  it.each([
    ["a reading still being typed", typed(["1.2.3", "90.0", "0.0"])],
    ["a registration left blank", typed(LOWERED, { registration: "" })],
  ])("shows nothing for %s", (_, state) => {
    workspace.snapshot.inspections = [inspection("Phase 2", 200)];
    expect(edit(state)).not.toContain(CAUTION);
  });

  it("never shows on the add form", () => {
    workspace.snapshot.inspections = [inspection("Phase 2", 200)];
    const html = form("hobbs", undefined, [false, false], typed());
    expect(html).not.toContain(CAUTION);
    expect(html).not.toContain('<div role="status"');
  });
});

describe("AircraftPage", () => {
  const page = () => {
    hooks.seeds = [null, null, ""];
    return renderToStaticMarkup(createElement(AircraftPage));
  };

  it("lets a program administrator add aircraft while connected", () => {
    expect(page()).toMatch(/<button class="button primary">.*Add aircraft/);
    workspace.online = false;
    expect(page()).toMatch(/<button class="button primary" disabled="">/);
    workspace.snapshot.user = base.members.find((m) => m.id === "demo-pilot")!;
    expect(page()).not.toContain("Add aircraft");
  });

  it("lists an aircraft whose meter has no reading, with Edit aircraft", () => {
    const { aircraft } = workspace.snapshot;
    aircraft[0] = {
      ...aircraft[0],
      flightTimeLog: true,
      meter: "flightTimeLog",
      currentFlightTimeLog: undefined,
    };
    const html = page();
    expect(html).toContain(aircraft[0].registration);
    expect(html.match(/Edit aircraft/g)).toHaveLength(aircraft.length);
  });

  it("lists only the meters an aircraft has", () => {
    const html = page();
    expect(html).toContain("Engine starts / landings");
    expect(html).toContain("Not recorded");
    expect(html.match(/Collective hourmeter/g)).toHaveLength(1);
  });

  it("draws one card per aircraft in the list named Aircraft", () => {
    const html = page();
    const count = workspace.snapshot.aircraft.length;
    expect(html).toContain('<ul class="fleet-cards" aria-label="Aircraft">');
    expect(html.match(/<article class="ds-card fleet-card"/g)).toHaveLength(
      count,
    );
    expect(html.match(/<h2 id="fleet-reg-/g)).toHaveLength(count);
    expect(html).not.toContain("ds-list-card");
    expect(html).not.toContain("ops-row");
  });
});

describe("the Aircraft page's status strip", () => {
  const page = () => {
    hooks.seeds = [null, null, ""];
    return renderToStaticMarkup(createElement(AircraftPage));
  };
  // Label and figure of each tile, in the strip's order.
  const strip = () =>
    [
      ...page().matchAll(
        /ds-stat-label">([^<]*)<\/span><strong class="ds-stat-value"><span class="fleet-figure">(\d+)/g,
      ),
    ].map((m) => `${m[1]} ${m[2]}`);

  // N206DF due soon, N208DF airworthy, N182DF still being set up.
  beforeEach(() => {
    workspace.snapshot = demoWorkspace();
  });

  it("counts the demo fleet once per status", () => {
    expect(strip()).toEqual([
      "Airworthy 1",
      "Due soon 1",
      "Setup incomplete 1",
      "Grounded 0",
    ]);
  });

  it("counts an aircraft with a grounding report as grounded", () => {
    workspace.snapshot.discrepancies = workspace.snapshot.discrepancies.map(
      (d) => (d.aircraftUuid === "demo-208" ? { ...d, grounding: true } : d),
    );
    expect(strip()).toEqual([
      "Airworthy 0",
      "Due soon 1",
      "Setup incomplete 1",
      "Grounded 1",
    ]);
  });

  it("counts a fleet of one, and shows no strip for an empty fleet", () => {
    workspace.snapshot.aircraft = workspace.snapshot.aircraft.filter(
      (a) => a.uuid === "demo-208",
    );
    expect(strip()).toEqual([
      "Airworthy 1",
      "Due soon 0",
      "Setup incomplete 0",
      "Grounded 0",
    ]);
    workspace.snapshot.aircraft = [];
    expect(page()).not.toContain("fleet-summary");
  });
});

describe("ProgramsPage", () => {
  const page = () => {
    hooks.seeds = [null];
    return renderToStaticMarkup(createElement(ProgramsPage));
  };
  const edits = (html: string) => html.match(/Edit Flight Program/g)?.length;

  it("shows a program administrator only the active program to edit", () => {
    expect(edits(page())).toBe(2);
    const programAdmin = {
      ...base.groups[0],
      id: "admins",
      programAdmin: true,
    };
    workspace.snapshot.groups = [programAdmin];
    const user = { ...workspace.snapshot.user, isAdmin: false };
    workspace.snapshot.user = { ...user, groupIds: ["admins"] };
    const html = page();
    expect(html).not.toContain("Second");
    expect(edits(html)).toBe(1);
  });

  it("offers stored components for transfer", () => {
    workspace.snapshot.management = [
      { kind: "component", uuid: "c1", componentType: "Engine", serial: "E1" },
    ] as never;
    hooks.seeds = [null, "component", 0];
    const html = renderToStaticMarkup(createElement(ProgramsPage));
    expect(html).toContain('<option value="c1">Engine · E1</option>');
  });
});
