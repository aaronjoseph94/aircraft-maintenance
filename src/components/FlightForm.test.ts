/**
 * Responsibility: Pins what the flight form collects in each phase, how it
 *   saves new flights (behind the user's own unsynced legs too), preflights
 *   and reviews, the dispatch gate, and the types of operation it offers.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/FlightForm.tsx, src/data/demo.ts
 *   (demoSnapshot), src/domain/model.ts (types), react, react-dom/server.
 */
// @vitest-environment node
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { QueuedOperation } from "../domain/model";
import { FlightForm } from "./FlightForm";
let snapshot = demoSnapshot();
let online = true;
let queue: QueuedOperation[] = [];
const enqueue = vi.fn();
const replace = vi.fn();
const backend = { review: vi.fn() };
let submit: ((data: FormData) => Promise<void>) | undefined;
// Server rendering keeps no state, so a test that renders an open form again
// turns this on: each useState slot then keeps its value across renders.
const kept = vi.hoisted(() => ({
  on: false,
  states: [] as unknown[],
  next: 0,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  const useState = (initial: unknown) => {
    if (!kept.on) return react.useState(initial);
    const slot = kept.next++;
    if (!(slot in kept.states))
      kept.states[slot] = typeof initial === "function" ? initial() : initial;
    return [kept.states[slot], () => {}];
  };
  return { ...react, useState };
});
vi.mock("./ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui")>();
  return {
    ...actual,
    AsyncForm: (props: ComponentProps<typeof actual.AsyncForm>) => {
      submit = props.onSubmit;
      return createElement(actual.AsyncForm, props);
    },
  };
});
// Term tips link through the router, which these tests do not mount.
vi.mock("./TermTip", () => ({ TermTip: () => null }));
vi.mock("../data/store", () => {
  const state = () => ({
    snapshot,
    queue,
    enqueue,
    replace,
    backend,
    online,
    connected: true,
  });
  return { useWorkspace: Object.assign(state, { getState: state }) };
});
beforeEach(() => {
  snapshot = demoSnapshot();
  online = true;
  queue = [];
  enqueue.mockReset();
  replace.mockReset();
  backend.review.mockReset();
});
function render(phase: "preflight" | "end", turbine: boolean, twin = false) {
  snapshot.aircraft[0].turbine = turbine;
  snapshot.aircraft[0].twin = twin;
  return renderToStaticMarkup(
    createElement(FlightForm, {
      aircraftUuid: snapshot.aircraft[0].uuid,
      phase,
      onDone: () => {},
    }),
  );
}
const flightData = () => {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    pilot: snapshot.user.id,
    time: "2026-01-01T10:00",
    hobbs: "123.4",
    tach: "123.4",
    origin: "AAA",
    destination: "BBB",
    landings: "1",
    operation: "Private (Part 91)",
    rules: "VFR",
    reason: "Counter corrected",
  }))
    data.set(key, value);
  return data;
};
const form = (props: Partial<ComponentProps<typeof FlightForm>>) =>
  renderToStaticMarkup(
    createElement(FlightForm, {
      aircraftUuid: snapshot.aircraft[0].uuid,
      onDone: () => {},
      ...props,
    }),
  );
it("collects preflight fluids without closing meters or engine start readings", () => {
  const html = render("preflight", true);
  expect(html).toContain("Save preflight &amp; start flight");
  expect(html).toContain("Fuel starting level");
  expect(html).toContain("oil starting level");
  expect(html).not.toContain('name="hobbs"');
  expect(html).not.toContain('name="tach"');
  expect(html).not.toContain("Start max EGT");
  expect(html).not.toContain("Fuel shutdown level");
  expect(html).not.toContain('name="discrepancy"');
});
it("collects closing meters and turbine start readings at end flight", () => {
  const html = render("end", true, true);
  expect(html).toContain('name="hobbs"');
  expect(html).toContain('name="left-start-duration"');
  expect(html).toContain('name="right-start-egt"');
  expect(html).toContain("Fuel shutdown level");
  expect(html).not.toContain("oil starting level");
  expect(html).toContain("End flight &amp; save");
});
it("omits engine start fields for non-turbine aircraft", () => {
  const html = render("end", false, true);
  expect(html).not.toContain("-start-duration");
  expect(html).not.toContain("-start-egt");
});

it("prefills the discrepancy a failed entry carried on Edit and retry", () => {
  const html = form({
    prefill: { discrepancy: "Left brake pedal soft on rollout" },
    replaces: crypto.randomUUID(),
  });
  expect(html).toMatch(
    /<textarea name="discrepancy"[^>]*>Left brake pedal soft on rollout<\/textarea>/,
  );
});

it("retains the plan link when ending a restored session without the plan object", async () => {
  const planUuid = crypto.randomUUID();
  renderToStaticMarkup(
    createElement(FlightForm, {
      aircraftUuid: snapshot.aircraft[0].uuid,
      phase: "end",
      prefill: { flightPlanUuid: planUuid },
      onDone: () => {},
    }),
  );
  const data = new FormData();
  for (const [key, value] of Object.entries({
    pilot: snapshot.user.id,
    time: "2026-01-01T10:00",
    hobbs: "123.4",
    tach: "123.4",
    origin: "AAA",
    destination: "BBB",
    cycles: "1",
    landings: "1",
    operation: "Private (Part 91)",
    rules: "VFR",
  }))
    data.set(key, value);
  await submit!(data);
  expect(enqueue).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "flight",
      input: expect.objectContaining({ flightPlanUuid: planUuid }),
    }),
    undefined,
  );
});
it("shows grounding reasons, asks maintenance or an administrator for an override and disables saving for others", () => {
  snapshot.discrepancies.push({
    uuid: "grounding",
    aircraftUuid: snapshot.aircraft[0].uuid,
    description: "Alternator inoperative",
    status: "open",
    grounding: true,
    authorId: snapshot.user.id,
    createdAt: 0,
  });
  const html = render("preflight", false);
  expect(html).toContain("N206DF is grounded.");
  expect(html).toContain("Open discrepancy: Alternator inoperative");
  expect(html).toContain("Override reason (maintenance or administrator)");
  // Administrators stay enabled with a required override field.
  expect(html).toContain("<form><fieldset>");
  expect(html).toMatch(/<textarea[^>]*minLength="10"[^>]*required/);
  const pilot = renderToStaticMarkup(
    createElement(FlightForm, {
      aircraftUuid: snapshot.aircraft[0].uuid,
      onDone: () => {},
      dispatchOverrideReason: "Ferry flight to repair shop",
    }),
  );
  expect(pilot).toContain("Ferry flight to repair shop");
  snapshot.user = { ...snapshot.members[1] };
  const blocked = renderToStaticMarkup(
    createElement(FlightForm, {
      aircraftUuid: snapshot.aircraft[0].uuid,
      onDone: () => {},
    }),
  );
  expect(blocked).toContain(
    "Maintenance or an administrator must resolve, defer or override",
  );
  expect(blocked).not.toContain("Override reason");
  expect(blocked).toContain('<form><fieldset disabled="">');
  // A pilot who also holds maintenance access may override (ADR-0022).
  snapshot.groups.push({
    id: "mechanics",
    name: "Mechanics",
    programUuid: snapshot.aircraft[0].programUuid!,
    aircraftIds: [],
    permissions: ["read", "maintenance"],
  });
  snapshot.user = {
    ...snapshot.members[1],
    groupIds: [...snapshot.members[1].groupIds, "mechanics"],
  };
  const mechanic = renderToStaticMarkup(
    createElement(FlightForm, {
      aircraftUuid: snapshot.aircraft[0].uuid,
      onDone: () => {},
    }),
  );
  expect(mechanic).toContain("Override reason (maintenance or administrator)");
  expect(mechanic).toContain("<form><fieldset>");
});
it("lets a pilot end a flight the aircraft was grounded after it began, to be held", async () => {
  const startTime = "2026-01-01T10:00:00.000Z";
  const report = (createdAt: number) => ({
    uuid: `grounding-${createdAt}`,
    aircraftUuid: snapshot.aircraft[0].uuid,
    description: "Hard landing",
    status: "open" as const,
    grounding: true,
    authorId: snapshot.user.id,
    createdAt,
  });
  snapshot.user = { ...snapshot.members[1] };
  snapshot.discrepancies.push(report(Date.parse(startTime) + 60_000));
  const end = () => form({ phase: "end", prefill: { startTime } });
  const html = end();
  expect(html).toContain("N206DF was grounded during this flight.");
  expect(html).not.toContain("N206DF is grounded.");
  expect(html).toContain("<form><fieldset>");
  await submit!(flightData());
  expect(enqueue).toHaveBeenCalledWith(
    expect.objectContaining({ dispatchOverrideReason: undefined }),
    undefined,
  );
  // Logging a new flight is still gated, as is an end when the aircraft
  // was grounded before take-off.
  expect(form({})).toContain('<form><fieldset disabled="">');
  snapshot.discrepancies.push(report(Date.parse(startTime) - 60_000));
  expect(end()).toContain('<form><fieldset disabled="">');
});
it("refuses a preflight it has no way to save", async () => {
  form({ phase: "preflight" });
  await expect(submit!(flightData())).rejects.toThrow(
    "Preflight saving is unavailable.",
  );
  expect(enqueue).not.toHaveBeenCalled();
});
it("departs IFR from a plan filed I or Y, and VFR otherwise", () => {
  const plan = (flightRules: string) =>
    ({
      uuid: crypto.randomUUID(),
      aircraftUuid: snapshot.aircraft[0].uuid,
      departureAt: "2026-11-05T08:00:00.000Z",
      flightRules,
      route: "DCT",
    }) as ComponentProps<typeof FlightForm>["plan"];
  const checked = (rules: string) =>
    form({ plan: plan(rules) }).match(/checked="" value="(\w+)"/)?.[1];
  expect(form({}).match(/checked="" value="(\w+)"/)?.[1]).toBe("VFR");
  expect(["I", "Y", "V", "Z"].map(checked)).toEqual([
    "IFR",
    "IFR",
    "VFR",
    "VFR",
  ]);
});
it("names an R66's turbine cycles as engine starts", () => {
  snapshot.aircraft[0].turbine = true;
  snapshot.aircraft[0].model = " r66 ";
  expect(form({})).toContain("Engine start cycles");
  snapshot.aircraft[0].model = "206";
  expect(form({})).not.toContain("Engine start cycles");
});
it("queues a new flight against its opening version without legacy oil ends", async () => {
  const oil = [
    { engine: "single" as const, unit: "US qt" as const, start: 5, end: 6 },
  ];
  snapshot.aircraft[0].version = 4;
  form({ prefill: { oil } });
  await submit!(flightData());
  expect(enqueue).toHaveBeenCalledWith(
    expect.objectContaining({
      baseVersion: 4,
      input: expect.objectContaining({
        oil: [{ engine: "single", unit: "US qt", start: 5 }],
      }),
    }),
    undefined,
  );
});
it("opens behind the user's own unsynced leg on its ending readings and version", async () => {
  const a = snapshot.aircraft[0];
  a.version = 4;
  queue = [
    {
      queuedAt: 1,
      operation: {
        kind: "flight",
        uuid: "leg-1",
        authorId: snapshot.user.id,
        baseVersion: 4,
        input: {
          aircraftUuid: a.uuid,
          pilotId: snapshot.user.id,
          startTime: "2026-01-01T08:00:00.000Z",
          hobbsOn: a.currentHobbs + 3600,
          tachOn: a.currentTach + 3600,
          landings: 1,
          cycles: 0,
          origin: "AAA",
          destination: "BBB",
          operation: "Private (Part 91)",
          flightRules: "VFR",
          remarks: "",
          discrepancy: "",
        },
      },
    },
  ];
  const html = form({});
  expect(html).toContain(((a.currentHobbs + 3600) / 3600).toFixed(1));
  expect(html).not.toContain("readings changed");
  await submit!(flightData());
  expect(enqueue).toHaveBeenCalledWith(
    expect.objectContaining({ baseVersion: 5 }),
    undefined,
  );
  // Edit and retry of that same entry does not count it as an earlier leg.
  form({ replaces: "leg-1" });
  await submit!(flightData());
  expect(replace).toHaveBeenCalledWith(
    "leg-1",
    expect.objectContaining({ baseVersion: 4 }),
  );
});
it("reviews a held flight online only, keeping its stored oil", async () => {
  const held = {
    uuid: "held",
    aircraftUuid: snapshot.aircraft[0].uuid,
    startTime: "2026-01-01T10:00:00.000Z",
    status: "review",
    oil: [
      { engine: "single" as const, unit: "US qt" as const, start: 5, end: 6 },
    ],
  } as ComponentProps<typeof FlightForm>["initial"];
  online = false;
  expect(form({ initial: held })).toContain('<form><fieldset disabled="">');
  online = true;
  form({ initial: held });
  await submit!(flightData());
  expect(backend.review).toHaveBeenCalledWith(
    "held",
    "accept",
    "Counter corrected",
    expect.objectContaining({ oil: held!.oil }),
  );
});

describe("type of operation", () => {
  const list = {
    types: [
      { id: "private-91", label: "Private (Part 91)", retired: false },
      { id: "maintenance-ferry", label: "Maintenance/ferry", retired: true },
      { id: "discovery-flight", label: "Discovery flight", retired: false },
      { id: "banner-tow", label: "Banner tow", retired: false },
    ],
    defaultId: "discovery-flight",
  };
  beforeEach(() => {
    snapshot = { ...snapshot, installProfile: { flightTypes: list } };
  });

  it("offers the install's active types and starts on its default", () => {
    expect(operationOptions(form({}))).toEqual([
      "Private (Part 91)",
      "* Discovery flight",
      "Banner tow",
    ]);
  });

  it("shows a retired type held by an entry being edited as (retired)", () => {
    const html = form({ prefill: { operation: "Maintenance/ferry" } });
    expect(operationOptions(html)).toEqual([
      "Private (Part 91)",
      "Discovery flight",
      "Banner tow",
      "* Maintenance/ferry (retired)",
    ]);
    expect(html).toContain('value="Maintenance/ferry"');
  });

  it("says \"not on this device's list yet\" for a held type the device's list does not have", () => {
    const initial = {
      uuid: "held",
      aircraftUuid: snapshot.aircraft[0].uuid,
      startTime: "2026-01-01T10:00:00.000Z",
      status: "review",
      operation: "Glider tow",
    } as ComponentProps<typeof FlightForm>["initial"];
    const html = form({ initial });
    expect(operationOptions(html).at(-1)).toBe(
      "* Glider tow (not on this device's list yet)",
    );
    expect(html).toContain('value="Glider tow"');
    expect(html).not.toContain("Glider tow (retired)");
  });

  it("keeps offering the types it opened with while it stays open", () => {
    kept.on = true;
    try {
      const opened = operationOptions(form({}));
      const types = list.types.map((t) => ({
        ...t,
        retired: t.label !== "Private (Part 91)",
      }));
      const retired = { ...list, types, defaultId: "private-91" };
      snapshot = { ...snapshot, installProfile: { flightTypes: retired } };
      kept.next = 0;
      expect(operationOptions(form({}))).toEqual(opened);
    } finally {
      Object.assign(kept, { on: false, states: [], next: 0 });
    }
  });

  it("keeps no prefilled type unless it is a started flight's", async () => {
    form({ prefill: { operation: "Maintenance/ferry" } });
    const data = flightData();
    data.set("operation", "Maintenance/ferry");
    await submit!(data);
    expect(enqueue).toHaveBeenCalledWith(expect.anything(), undefined);
  });

  it("passes a started flight's type to the outbox as kept", async () => {
    form({
      prefill: { operation: "Maintenance/ferry" },
      keptType: "Maintenance/ferry",
    });
    const data = flightData();
    data.set("operation", "Maintenance/ferry");
    await submit!(data);
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ operation: "Maintenance/ferry" }),
      }),
      "Maintenance/ferry",
    );
  });
});

// The type-of-operation options as shown, the selected one marked "* ".
function operationOptions(html: string) {
  const select = html.match(/<select name="operation"[^>]*>(.*?)<\/select>/);
  const options = select![1].matchAll(/<option([^>]*)>([^<]*)<\/option>/g);
  return [...options].map(([, attributes, text]) => {
    const shown = text.replaceAll("&#x27;", "'");
    return attributes.includes('selected=""') ? `* ${shown}` : shown;
  });
}
