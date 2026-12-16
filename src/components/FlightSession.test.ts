/**
 * Responsibility: Pins Start flight / End flight: which saved preflights are
 *   listed, the checks before a preflight is saved, the type End flight
 *   keeps, what is removed when, and which plans' preflights can be resumed.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/FlightSession.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain (flightSession, flightTypes).
 *
 * Server rendering keeps no state and calls no handlers, so mocks keep
 * useState values in call order and capture buttons, forms and the flight
 * form's props; localStorage and window.confirm are fakes.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  startFlightSession,
  type FlightSession,
} from "../domain/flightSession";
import type { FlightPlan } from "../domain/flightPlans";
import { DEFAULT_FLIGHT_TYPES } from "../domain/flightTypes";
import type {
  FlightInput,
  Permission,
  QueuedOperation,
  Snapshot,
} from "../domain/model";
import {
  FlightSessions,
  useResumablePlans,
  type FlightSessionParts,
} from "./FlightSession";

type Parts = (parts: FlightSessionParts) => ReactNode;
type SessionId = ReturnType<typeof crypto.randomUUID>;
type Handlers = { children?: unknown; onClick?: () => unknown };
type FormProps = {
  onSavePreflight?: (input: FlightInput) => Promise<void>;
  onDone: () => void;
  prefill?: Partial<FlightInput>;
  keptType?: string;
};

const ui = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  buttons: new Map<string, () => unknown>(),
  forms: new Map<string, () => Promise<void>>(),
  flightForm: undefined as FormProps | undefined,
  workspace: {} as Record<string, unknown>,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const slot = ui.next++;
      if (!(slot in ui.states))
        ui.states[slot] = typeof initial === "function" ? initial() : initial;
      const set = (update: unknown) => {
        ui.states[slot] =
          typeof update === "function" ? update(ui.states[slot]) : update;
      };
      return [ui.states[slot], set];
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import("react/jsx-dev-runtime")>();
  return {
    ...runtime,
    jsxDEV: (...args: Parameters<typeof runtime.jsxDEV>) => {
      const [type, element] = args;
      const props = element as Handlers;
      if (type === "button" && props.onClick)
        ui.buttons.set(textOf(props.children), props.onClick);
      return runtime.jsxDEV(...args);
    },
  };
});
vi.mock("./ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui")>();
  return {
    ...actual,
    AsyncForm: (props: Parameters<typeof actual.AsyncForm>[0]) => {
      const submit = props.onSubmit;
      ui.forms.set(props.submitLabel ?? "Save", () => submit(new FormData()));
      return actual.AsyncForm(props);
    },
  };
});
vi.mock("./FlightForm", () => ({
  FlightForm: (props: FormProps) => {
    ui.flightForm = props;
    return null;
  },
}));
vi.mock("./PreflightMaintenance", () => ({ PreflightMaintenance: () => null }));
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => ui.workspace, {
    getState: () => ui.workspace,
  }),
}));

const VERIFIED_AT = "2026-01-01T10:00:00.000Z";
const FIRST = "40000000-0000-4000-8000-000000000001";
const SECOND = "40000000-0000-4000-8000-000000000002";
const PLAN = "30000000-0000-4000-8000-000000000001";
let s: Snapshot;
let storage: Map<string, string>;
let confirmed: boolean;

beforeEach(() => {
  s = demoSnapshot();
  storage = new Map();
  confirmed = true;
  ui.states = [];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal("window", { confirm: () => confirmed });
  ui.workspace = {
    snapshot: s,
    namespace: "demo",
    queue: [],
    online: true,
    connected: true,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function textOf(node: unknown): string {
  if (typeof node === "string") return node.trim();
  return Array.isArray(node) ? node.map(textOf).join(" ").trim() : "";
}

// A non-administrator in one group over every aircraft, or in none.
function inGroup(permissions: Permission[]): Snapshot {
  const groups = permissions.length
    ? [
        {
          id: "test-group",
          name: "Test group",
          programUuid: s.activeProgramUuid,
          aircraftIds: s.aircraft.map((a) => a.uuid),
          permissions,
        },
      ]
    : [];
  return {
    ...s,
    groups,
    user: {
      ...s.user,
      isAdmin: false,
      groupIds: groups.map((g) => g.id),
    },
  };
}

function key() {
  return `mr-flight-sessions:demo:${s.user.id}:${s.activeProgramUuid}`;
}

function input(aircraftUuid: string, fields: Partial<FlightInput> = {}) {
  return {
    aircraftUuid,
    pilotId: s.user.id,
    startTime: VERIFIED_AT,
    origin: "KPAO",
    destination: "KSQL",
    landings: 1,
    cycles: 0,
    flightRules: "VFR",
    operation: "Private (Part 91)",
    remarks: "",
    discrepancy: "",
    fuel: { unit: "US gal", start: 50, added: 0 },
    oil: [{ engine: "single", unit: "US qt", start: 6, added: 0 }],
    ...fields,
  } as FlightInput;
}

function saved(uuid: SessionId, index: number, fields?: Partial<FlightInput>) {
  const aircraft = { ...s.aircraft[index], twin: false };
  const entry = input(aircraft.uuid, fields);
  return startFlightSession(aircraft, entry, VERIFIED_AT, uuid);
}

function store(sessions: FlightSession[]) {
  storage.set(key(), JSON.stringify(sessions));
}

function stored(): FlightSession[] {
  return JSON.parse(storage.get(key()) ?? "[]");
}

function render(plan?: FlightPlan, children?: Parts) {
  ui.next = 0;
  ui.buttons.clear();
  ui.forms.clear();
  ui.flightForm = undefined;
  return renderToStaticMarkup(h(Sessions, { plan, children }));
}

// FlightSessions's props default to {}, which createElement cannot type.
function Sessions({ plan, children }: { plan?: FlightPlan; children?: Parts }) {
  return FlightSessions({ plan, children });
}

// A page that lays the parts out itself: Start flight in its header.
const header: Parts = ({ start, inFlight }) =>
  h("div", null, h("header", null, "HEADER", start), inFlight);

async function press(text: string) {
  const handler = ui.buttons.get(text);
  if (!handler) throw new Error(`No "${text}" button.`);
  await handler();
}

describe("FlightSessions", () => {
  it("lists saved preflights until their flight is logged or queued", async () => {
    store([saved(FIRST, 0), saved(SECOND, 1)]);
    const queued = { operation: { uuid: SECOND } } as QueuedOperation;
    ui.workspace.queue = [queued];
    const html = render();
    expect(html.match(/End flight<\/button>/g)).toHaveLength(1);
    expect(html).toContain(`<strong>${s.aircraft[0].registration}</strong>`);
    await press("End flight");
    render();
    ui.flightForm!.onDone();
    expect(stored().map((f) => f.uuid)).toEqual([SECOND]);
  });

  // Characterizes current behaviour: the whole tree a Flight Log (no plan)
  // gets from FlightSessions, with icons and the saved-at time reduced.
  it("renders the panel, the saved flight and no dialog as one tree", () => {
    store([saved(FIRST, 0)]);
    const html = render()
      .replace(/<svg.*?<\/svg>/g, "<svg/>")
      .replace(/Preflight saved [^·]*·/, "Preflight saved <SAVED_AT> ·");
    expect(html).toMatchInlineSnapshot(
      `"<section class="panel flight-session-panel flight-session"><div class="flight-session-head"><span class="ds-icon-tile md ds-tone-blue" aria-hidden="true"><svg/></span><div class="flight-session-intro"><h2>Start flight / End flight</h2></div><button class="button"><svg/> Start flight</button></div><p class="flight-note">Preflight is saved in this browser on this device. Return here to end the flight. Aircraft totals update after the completed flight is accepted.</p><div class="flight-session-list"><div class="flight-session-row"><span class="ds-icon-tile md ds-tone-blue" aria-hidden="true"><svg/></span><div class="flight-session-text"><span class="flight-session-route"><strong>N206DF</strong> · KPAO → KSQL</span><small>Preflight saved <SAVED_AT> · Opening Hobbs 2,341.2 h</small></div><div class="flight-session-actions"><button class="button primary small"><svg/> End flight</button><button class="button small">Cancel flight</button></div></div></div></section>"`,
    );
  });

  it("hands a page Start flight and the saved flights to place, with no panel of its own", async () => {
    store([saved(FIRST, 0)]);
    const html = render(undefined, header);
    expect(html).not.toContain("Start flight / End flight");
    expect(html).toMatch(
      /<header>HEADER<button class="button">.*Start flight/s,
    );
    expect(html).toContain('aria-label="Flights in progress"');
    expect(html.match(/End flight<\/button>/g)).toHaveLength(1);
    await press("Start flight");
    expect(render(undefined, header)).toContain(
      "Start flight · Verify aircraft",
    );
  });

  it("gives a page no saved-flights panel while nothing is saved", () => {
    const html = render(undefined, header);
    expect(html).toContain("Start flight");
    expect(html).not.toContain("Flights in progress");
  });

  // None may fly. The read-only member and the mechanic read every aircraft,
  // so only the flight permission, not read, tells them from a pilot; the
  // person in no group reads none.
  it.each([
    ["a person in no group", []],
    ["a read-only member", ["read"]],
    ["a mechanic", ["read", "discrepancy", "resolve", "maintenance"]],
  ] as [string, Permission[]][])(
    "gives %s no Start flight to place",
    (_who, permissions) => {
      ui.workspace.snapshot = inGroup(permissions);
      const html = render(undefined, header);
      expect(html).toBe("<div><header>HEADER</header></div>");
    },
  );

  it("gives a member whose group may fly Start flight to place", () => {
    ui.workspace.snapshot = inGroup(["read", "flight"]);
    expect(render(undefined, header)).toMatch(
      /<header>HEADER<button class="button">.*Start flight/s,
    );
  });

  it("keeps Start flight disabled, and names the error, when saved data is unreadable", () => {
    storage.set(key(), "{not json");
    const html = render(undefined, header);
    expect(html).toMatch(/<button class="button" disabled="">.*Start flight/s);
    expect(html).toContain("Saved preflight data could not be read.");
  });

  it("does not call the page's layout for a flight plan, which shows dialogs only", () => {
    const plan = {
      uuid: PLAN,
      aircraftUuid: s.aircraft[1].uuid,
    } as FlightPlan;
    const html = render(plan, header);
    expect(html).not.toContain("HEADER");
  });

  it("keeps Start flight a secondary button, with no step line under the title", () => {
    const html = render();
    expect(html).toMatch(/<button class="button">.*Start flight<\/button>/s);
    expect(html).not.toContain('class="button primary"');
    expect(html).not.toContain("Verify → details");
  });

  it("shows where a preflight is kept only once a flight is started", () => {
    const note = "Preflight is saved in this browser on this device.";
    expect(render()).not.toContain(note);
    ui.states = [];
    store([saved(FIRST, 0)]);
    expect(render()).toContain(note);
  });

  it("keeps unreadable saved data and disables Start flight", () => {
    storage.set(key(), "{not json");
    const html = render();
    expect(html).toContain("Saved preflight data could not be read.");
    expect(html).toMatch(/<button class="button" disabled="">/);
    expect(storage.get(key())).toBe("{not json");
  });

  it("removes a started flight only once the pilot confirms", async () => {
    store([saved(FIRST, 0)]);
    confirmed = false;
    render();
    await press("Cancel flight");
    expect(stored()).toHaveLength(1);
    confirmed = true;
    await press("Cancel flight");
    expect(stored()).toEqual([]);
  });

  it("refuses a second preflight on the same aircraft", async () => {
    store([saved(FIRST, 0)]);
    render();
    await press("Start flight");
    render();
    await expect(
      ui.forms.get("Verified — continue to flight information")!(),
    ).rejects.toThrow("This aircraft already has saved preflight data");
  });

  it("saves a verified preflight, and refuses one whose readings changed", async () => {
    render();
    await press("Start flight");
    render();
    await ui.forms.get("Verified — continue to flight information")!();
    render();
    const form = ui.flightForm!;
    await form.onSavePreflight!(input(s.aircraft[0].uuid));
    expect(stored().map((f) => f.input.aircraftUuid)).toEqual([
      s.aircraft[0].uuid,
    ]);
    s.aircraft[0] = { ...s.aircraft[0], version: s.aircraft[0].version + 1 };
    await expect(
      form.onSavePreflight!(input(s.aircraft[0].uuid)),
    ).rejects.toThrow(
      "Aircraft readings changed. Go back and verify the latest readings.",
    );
  });

  it("refuses a preflight whose type was retired while the form was open", async () => {
    const types = DEFAULT_FLIGHT_TYPES.types.map((t) => ({
      ...t,
      retired: t.label === "Maintenance/ferry",
    }));
    render();
    await press("Start flight");
    render();
    await ui.forms.get("Verified — continue to flight information")!();
    render();
    const flightTypes = { ...DEFAULT_FLIGHT_TYPES, types };
    ui.workspace.snapshot = { ...s, installProfile: { flightTypes } };
    render();
    const ferry = input(s.aircraft[0].uuid, { operation: "Maintenance/ferry" });
    await expect(ui.flightForm!.onSavePreflight!(ferry)).rejects.toThrow(
      "“Maintenance/ferry” is retired. Choose a current type of operation.",
    );
    expect(stored()).toEqual([]);
  });

  it("keeps the type a started flight was flown under at End flight", async () => {
    store([saved(FIRST, 0, { operation: "Banner tow" })]);
    render();
    await press("End flight");
    render();
    expect(ui.flightForm!.keptType).toBe("Banner tow");
  });

  it("opens a plan's saved preflight as End flight, without the panel", () => {
    const plan = {
      uuid: PLAN,
      aircraftUuid: s.aircraft[1].uuid,
    } as FlightPlan;
    store([saved(SECOND, 1, { flightPlanUuid: plan.uuid })]);
    const html = render(plan);
    expect(html).not.toContain("Start flight / End flight");
    expect(ui.flightForm!.prefill).toMatchObject({ flightPlanUuid: plan.uuid });
  });

  it("names the plans whose saved preflight is not yet logged or queued", () => {
    const OTHER_PLAN = "30000000-0000-4000-8000-000000000002";
    store([
      saved(FIRST, 0, { flightPlanUuid: PLAN }),
      saved(SECOND, 1, { flightPlanUuid: OTHER_PLAN }),
      saved("40000000-0000-4000-8000-000000000003", 2),
    ]);
    ui.workspace.queue = [{ operation: { uuid: SECOND } } as QueuedOperation];
    const Probe = () => [...useResumablePlans()].join(",");
    expect(renderToStaticMarkup(h(Probe))).toBe(PLAN);
    storage.set(key(), "{not json");
    expect(renderToStaticMarkup(h(Probe))).toBe("");
  });
});
