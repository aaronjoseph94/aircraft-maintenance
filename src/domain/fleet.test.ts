/**
 * Responsibility: Pins saving Flight Programs and aircraft: the refusals and
 *   their order, name limits, counter changes, installed-component baselines,
 *   and that totals may be corrected below recorded compliance and
 *   installation readings without changing any record.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/fleet.ts, flights.ts, components.ts, airworthiness.ts,
 *   model.ts, rejection.ts, src/data/demo.ts (fixture).
 */
import { describe, it, expect } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  FLEET_NAME_MAX_LENGTH,
  applyFleet,
  aircraftInputSchema,
  carryBelowZero,
  normalizeWebsite,
  websiteSchema,
  parseAdjustment,
  programSchema,
  type AircraftInput,
  type FleetCommand,
  type Program,
} from "./fleet";
import { Rejection, STALE_RECORD_MESSAGE } from "./rejection";
import {
  applyFlight,
  rebuildFlights,
  conflictReason,
  validateFlight,
} from "./flights";
import { componentTotals, type Component } from "./components";
import { blankAD } from "./airworthiness";
import {
  totalSeconds,
  type Aircraft,
  type Flight,
  type Snapshot,
} from "./model";
const common = () => ({
  requestUuid: crypto.randomUUID(),
  reason: "Verified aircraft records",
});
const program: Program = {
  uuid: "program",
  version: 0,
  name: "Training outreach",
  address: "Hangar 2",
  email: "ops@example.test",
  contactName: "Casey",
  website: "https://example.test",
};
describe("aircraft and programs", () => {
  it("creates a program, assigns its ID, and resolves renamed programs without changing aircraft counters", () => {
    const s = demoSnapshot();
    applyFleet(s, { ...common(), action: "program.save", program });
    s.user.activeProgramUuid = program.uuid;
    applyFleet(s, {
      ...common(),
      action: "aircraft.save",
      aircraft: {
        ...aircraftInputSchema.parse(s.aircraft[0]),
        uuid: "new-aircraft",
        registration: " n123xy ",
        programUuid: program.uuid,
        meter: "tach",
        adjustmentSeconds: 360000,
      },
    });
    const a = s.aircraft.find((a) => a.uuid === "new-aircraft")!;
    expect(a.registration).toBe("N123XY");
    expect(a.program).toBe("Training outreach");
    expect(totalSeconds(a)).toBe(a.currentTach + 360000);
    applyFleet(s, {
      ...common(),
      action: "program.save",
      program: { ...program, version: 1, name: "Regional outreach" },
    });
    expect(s.aircraft.find((a) => a.uuid === "new-aircraft")?.version).toBe(0);
    expect(s.aircraft.find((a) => a.uuid === "new-aircraft")?.program).toBe(
      "Regional outreach",
    );
    expect(() =>
      applyFleet(s, { ...common(), action: "program.save", program }),
    ).toThrow("changed");
  });
  it("writes a program row under the saved program and aircraft rows under the aircraft's", () => {
    const s = demoSnapshot();
    const now = Date.parse("2026-06-15T12:00:00Z");
    const save = common();
    applyFleet(s, { ...save, action: "program.save", program }, now);
    applyFleet(
      s,
      {
        ...common(),
        action: "aircraft.save",
        aircraft: aircraftInputSchema.parse(s.aircraft[0]),
      },
      now,
    );
    const [aircraftRow, programRow] = s.audit;
    const storedKeys = (row: object) =>
      Object.keys(JSON.parse(JSON.stringify(row)));
    expect(storedKeys(programRow)).toEqual([
      "uuid",
      "programUuid",
      "actorId",
      "at",
      "action",
      "entityUuid",
      "reason",
      "after",
    ]);
    expect(programRow).toMatchObject({
      uuid: save.requestUuid,
      programUuid: program.uuid,
      actorId: s.user.id,
      at: now,
      action: "program.created",
      entityUuid: program.uuid,
      reason: save.reason,
    });
    expect(storedKeys(aircraftRow)).toEqual([
      "uuid",
      "programUuid",
      "actorId",
      "at",
      "action",
      "entityUuid",
      "aircraftUuid",
      "reason",
      "before",
      "after",
    ]);
    expect(aircraftRow.programUuid).toBe(s.aircraft[0].programUuid);
  });
  it("preserves installed component usage when total-time/cycle baselines are corrected", () => {
    const s = demoSnapshot(),
      a = s.aircraft[0];
    const c: Component = {
      uuid: "c",
      version: 1,
      kind: "component",
      aircraftUuid: a.uuid,
      componentType: "Pump",
      partNumber: "P1",
      serial: "S1",
      manufacturer: "",
      notes: "",
      trackTime: true,
      trackCycles: true,
      trackCalendar: true,
      installed: true,
      installPosition: "MAIN",
      installedDate: "2026-01-01",
      installedSeconds: totalSeconds(a) - 36000,
      installedCycles: a.cycles - 10,
      timeSinceNew: 360000,
      timeSinceOverhaul: null,
      timeSinceRepair: null,
      cyclesSinceNew: 50,
      serviceDaysBase: 0,
    };
    s.management = [c];
    const before = componentTotals(c, a);
    const change = applyFleet(s, {
      ...common(),
      action: "aircraft.save",
      aircraft: {
        ...aircraftInputSchema.parse(a),
        adjustmentSeconds: 360000,
        cycles: a.cycles + 20,
      },
    });
    expect(componentTotals(change.components[0], change.aircraft)).toEqual(
      before,
    );
    expect(totalSeconds(change.aircraft!)).toBe(totalSeconds(a) + 360000);
    expect(JSON.parse(s.audit[0].before!).installedSeconds).toBe(
      c.installedSeconds,
    );
    expect(s.audit[0]).toMatchObject({
      action: "component.aircraft_baseline_adjusted",
      entityUuid: c.uuid,
      aircraftUuid: a.uuid,
      programUuid: a.programUuid,
    });
    expect(change.components[0].version).toBe(2);
  });
  it("replays meter/counter changes without overwriting historic flight readings", () => {
    const s = demoSnapshot(),
      a = s.aircraft[0];
    const first: Flight = {
      uuid: "f1",
      aircraftUuid: a.uuid,
      authorId: s.user.id,
      pilotId: s.user.id,
      submittedAt: 0,
      status: "accepted",
      startTime: "2026-01-01T10:00:00Z",
      hobbsOn: a.currentHobbs + 3600,
      cycles: 1,
      landings: 1,
      origin: "",
      destination: "",
      operation: "Private (Part 91)",
      flightRules: "VFR",
      remarks: "",
      discrepancy: "",
    };
    s.aircraft[0] = applyFlight(a, first);
    const current = s.aircraft[0];
    const result = applyFleet(
      s,
      {
        ...common(),
        action: "aircraft.save",
        aircraft: {
          ...aircraftInputSchema.parse(current),
          meter: "tach",
          currentTach: 0,
          adjustmentSeconds: totalSeconds(current),
        },
      },
      Date.parse("2026-01-02T12:00:00Z"),
    );
    const next = result.aircraft!;
    expect(totalSeconds(next)).toBe(totalSeconds(current));
    expect(() => validateFlight(next, first)).not.toThrow();
    const second: Flight = {
      ...first,
      uuid: "f2",
      startTime: "2026-01-03T10:00:00Z",
      hobbsOn: undefined,
      tachOn: 3600,
    };
    const rebuilt = rebuildFlights(next, [first, second]);
    expect(rebuilt.flights[0]).toMatchObject({
      hobbsOff: a.currentHobbs,
      hobbsOn: first.hobbsOn,
    });
    expect(rebuilt.flights[1].tachOff).toBe(0);
    expect(rebuilt.aircraft.currentTach).toBe(3600);
    expect(totalSeconds(rebuilt.aircraft)).toBe(totalSeconds(current) + 3600);
    expect(conflictReason(next, first, next.version)).toContain(
      "counter change",
    );
  });
  it("validates adjustments, stale versions, program references, and scoped writes", () => {
    expect(parseAdjustment("-10.2")).toBe(-36720);
    expect(() => parseAdjustment("1.23")).toThrow("decimal");
    const s = demoSnapshot(),
      a = s.aircraft[0];
    const input = aircraftInputSchema.parse(a);
    expect(() =>
      applyFleet(s, {
        ...common(),
        action: "aircraft.save",
        aircraft: { ...input, adjustmentSeconds: -a.currentHobbs - 360 },
      }),
    ).toThrow("nonnegative");
    expect(() =>
      applyFleet(s, {
        ...common(),
        action: "aircraft.save",
        aircraft: { ...input, version: 99 },
      }),
    ).toThrow("changed");
    expect(() =>
      applyFleet(s, {
        ...common(),
        action: "aircraft.save",
        aircraft: { ...input, programUuid: "missing" },
      }),
    ).toThrow("Program not found");
    s.user = { ...s.user, isAdmin: false, groupIds: ["tech"] };
    s.groups = [
      {
        id: "tech",
        name: "Maintenance",
        programUuid: "demo-program",
        aircraftIds: [a.uuid],
        permissions: ["read", "maintenance"],
      },
    ];
    expect(() =>
      applyFleet(s, { ...common(), action: "program.save", program }),
    ).toThrow("Administrator");
    expect(() =>
      applyFleet(s, {
        ...common(),
        action: "aircraft.save",
        aircraft: { ...input, uuid: "new" },
      }),
    ).toThrow("permission");
    expect(
      applyFleet(s, {
        ...common(),
        action: "aircraft.save",
        aircraft: { ...input, model: "Updated model" },
      }).aircraft?.model,
    ).toBe("Updated model");
  });
  it("links a typed website, keeping anything that reads as a scheme", () => {
    expect(normalizeWebsite(" example.org ")).toBe("https://example.org");
    expect(normalizeWebsite("//example.org")).toBe("https://example.org");
    expect(normalizeWebsite("HTTP://example.org")).toBe("HTTP://example.org");
    expect(normalizeWebsite("mailto:ops@example.org")).toBe(
      "mailto:ops@example.org",
    );
    expect(normalizeWebsite(" ")).toBe("");
    const website = (value: string) =>
      programSchema.safeParse({ ...program, website: value });
    expect(website("example.org").data?.website).toBe("https://example.org");
    expect(website("mailto:ops@example.org").error?.issues[0].message).toBe(
      "Enter a valid website address.",
    );
    // Characterizes current behaviour: a host with a port reads as a scheme,
    // so it is kept as typed and then refused.
    expect(normalizeWebsite("example.org:8080")).toBe("example.org:8080");
    expect(website("example.org:8080").success).toBe(false);
  });
  // A link with a user name or password reads as the host before the "@" on
  // printed records, so "https://trusted.example@evil.example" would spoof.
  it("refuses a website that carries a user name or password", () => {
    const refusal = (value: string) =>
      websiteSchema.safeParse(value).error?.issues[0].message;
    for (const value of [
      "https://user:pw@example.org",
      "https://trusted.example@evil.example",
      "user:pw@example.org",
    ])
      expect(refusal(value)).toBe("Enter a valid website address.");
    expect(websiteSchema.parse("https://example.org/@team")).toBe(
      "https://example.org/@team",
    );
  });
  it("refuses adjustments with a Rejection", () => {
    expect(() => parseAdjustment("1.23")).toThrow(Rejection);
    expect(() => parseAdjustment("9".repeat(20))).toThrow(
      Error("Total time adjustment is too large."),
    );
    expect(() => parseAdjustment("9".repeat(20))).toThrow(Rejection);
  });
  it("writes a structured program address into the text fields", () => {
    const s = demoSnapshot();
    const { program: saved } = applyFleet(s, {
      ...common(),
      action: "program.save",
      program: {
        ...program,
        addressDetails: {
          organization: "",
          street: "1 Ramp Road",
          street2: "",
          city: "Salina",
          region: "KS",
          postalCode: "67401",
          country: "US",
          contactName: "Robin",
          email: "robin@example.test",
          phone: "",
          confirmed: false,
        },
      },
    });
    expect(saved).toMatchObject({
      address:
        "1 Ramp Road\nSalina, KS, 67401\nUS\nContact: Robin\nEmail: robin@example.test",
      email: "robin@example.test",
      contactName: "Robin",
      version: 1,
    });
  });
  it("times a counter change after the latest flight when the clock is behind", () => {
    const s = demoSnapshot();
    s.aircraft[0].latestFlightAt = "2030-01-01T00:00:00.000Z";
    const saved = applyFleet(
      s,
      {
        ...common(),
        action: "aircraft.save",
        aircraft: { ...aircraftInputSchema.parse(s.aircraft[0]), cycles: 1 },
      },
      Date.parse("2026-01-01T00:00:00Z"),
    ).aircraft!;
    expect(saved.counterEvents!.at(-1)!.at).toBe("2030-01-01T00:00:00.001Z");
  });
});

function refusal(s: Parameters<typeof applyFleet>[0], command: FleetCommand) {
  try {
    applyFleet(s, command);
  } catch (error) {
    return [error instanceof Rejection, (error as Error).message];
  }
  return [false, "saved"];
}

describe("fleet refusals", () => {
  it("refuses a program save in check order, each as a Rejection", () => {
    const s = demoSnapshot();
    s.programs!.push({ ...program, uuid: "other", name: "Other" });
    const save = (p: Program) =>
      refusal(s, { ...common(), action: "program.save", program: p });
    const current = { ...s.programs![0], name: "OTHER", version: 9 };
    s.user = { ...s.user, active: false, isAdmin: false };
    expect(save(current)).toEqual([true, "An active account is required."]);
    s.user.active = true;
    expect(save(current)).toEqual([true, "Administrator permission required."]);
    s.user.isAdmin = true;
    expect(save(current)).toEqual([true, STALE_RECORD_MESSAGE]);
    expect(save({ ...current, version: 1 })).toEqual([
      true,
      "Program name already exists.",
    ]);
    expect(save({ ...current, version: 1, name: "Renamed" })).toEqual([
      false,
      "saved",
    ]);
  });
  it("refuses an aircraft save in check order, each as a Rejection", () => {
    const s = demoSnapshot();
    const [a, b] = s.aircraft;
    s.programs!.push({ ...program, uuid: "other", name: "Other" });
    s.user = { ...s.user, isAdmin: false, groupIds: ["crew"] };
    s.groups = [
      {
        id: "crew",
        name: "Crew",
        programUuid: "demo-program",
        aircraftIds: [],
        permissions: ["read"],
      },
    ];
    s.management = [
      {
        uuid: "pump",
        version: 1,
        kind: "component",
        aircraftUuid: a.uuid,
        componentType: "Pump",
        partNumber: "P1",
        serial: "S1",
        manufacturer: "",
        notes: "",
        trackTime: true,
        trackCycles: false,
        trackCalendar: false,
        installed: true,
        installPosition: "MAIN",
        installedDate: "2026-01-01",
        installedSeconds: 0,
        installedCycles: 0,
        timeSinceNew: 0,
        timeSinceOverhaul: null,
        timeSinceRepair: null,
        cyclesSinceNew: 0,
        serviceDaysBase: 0,
      },
    ];
    a.programUuid = "other";
    const input = {
      ...aircraftInputSchema.parse(a),
      programUuid: "missing",
      version: a.version + 1,
      meter: "cyclic" as AircraftInput["meter"],
      helicopter: false,
      registration: b.registration.toLowerCase(),
      adjustmentSeconds: -totalSeconds(a) - 3600,
    };
    const save = () =>
      refusal(s, { ...common(), action: "aircraft.save", aircraft: input });
    expect(save()).toEqual([
      true,
      "Aircraft belongs to another Flight Program.",
    ]);
    a.programUuid = "demo-program";
    expect(save()).toEqual([true, "Program not found."]);
    input.programUuid = "other";
    expect(save()).toEqual([true, "Use an explicit Flight Program transfer."]);
    input.programUuid = "demo-program";
    expect(save()).toEqual([true, "Aircraft management permission required."]);
    s.groups[0].permissions.push("maintenance");
    expect(save()).toEqual([true, STALE_RECORD_MESSAGE]);
    input.version = a.version;
    expect(save()).toEqual([
      true,
      "Select Helicopter and enter a Collective hourmeter reading to use it as the time source.",
    ]);
    input.meter = "flightTimeLog";
    expect(save()).toEqual([
      true,
      "Select Flight time log and enter its reading to use it as the time source.",
    ]);
    input.meter = a.meter;
    expect(save()).toEqual([true, "Registration already exists."]);
    input.registration = a.registration;
    expect(save()).toEqual([true, "Aircraft total time must be nonnegative."]);
    input.adjustmentSeconds = a.adjustmentSeconds;
    expect(save()).toEqual([false, "saved"]);
  });
});

const parsesProgram = (patch: Partial<Program>) =>
  programSchema.safeParse({ ...program, ...patch }).success;
const parsesAircraft = (patch: Partial<AircraftInput>) =>
  aircraftInputSchema.safeParse({
    ...aircraftInputSchema.parse(demoSnapshot().aircraft[0]),
    ...patch,
  }).success;
const NAME_FIELDS: [string, (text: string) => boolean][] = [
  ["program name", (name) => parsesProgram({ name })],
  ["contact name", (contactName) => parsesProgram({ contactName })],
  ["registration", (registration) => parsesAircraft({ registration })],
  ["make", (make) => parsesAircraft({ make })],
  ["model", (model) => parsesAircraft({ model })],
  ["serial number", (serial) => parsesAircraft({ serial })],
  ["FAA search model", (faaSearchModel) => parsesAircraft({ faaSearchModel })],
];

it.each(NAME_FIELDS)("caps the %s at FLEET_NAME_MAX_LENGTH", (_, parses) => {
  expect(parses("x".repeat(FLEET_NAME_MAX_LENGTH))).toBe(true);
  expect(parses("x".repeat(FLEET_NAME_MAX_LENGTH + 1))).toBe(false);
});

it("names the Flight Program name field in its refusals", () => {
  const message = (name: string) =>
    programSchema.safeParse({ ...program, name }).error?.issues[0].message;
  expect(message("   ")).toBe("Enter a Flight Program name.");
  expect(message("x".repeat(FLEET_NAME_MAX_LENGTH + 1))).toBe(
    `Enter a Flight Program name of up to ${FLEET_NAME_MAX_LENGTH} characters.`,
  );
});

describe("carryBelowZero", () => {
  it.each([
    ["raised", 10, 5, { reading: 15, carried: 0 }],
    ["lowered, still above zero", 10, -4, { reading: 6, carried: 0 }],
    ["lowered to exactly zero", 10, -10, { reading: 0, carried: 0 }],
    ["lowered below zero", 10, -14, { reading: 0, carried: 4 }],
    ["unchanged", 10, 0, { reading: 10, carried: 0 }],
    ["lowered from zero", 0, -3, { reading: 0, carried: 3 }],
    ["raised from zero", 0, 3, { reading: 3, carried: 0 }],
  ])("%s", (_, reading, delta, expected) => {
    expect(carryBelowZero(reading, delta)).toEqual(expected);
  });
});

const HOUR = 3600;
const NOW = Date.parse("2026-06-15T12:00:00Z");
const TODAY = "2026-06-15";

// A component installed at 5 h on the aircraft's total time and 4 cycles,
// with 100 h, 20 h and 30 h since new, overhaul and repair and 50 cycles.
function pump(aircraftUuid: string, extra: Partial<Component> = {}): Component {
  return {
    uuid: "pump",
    version: 1,
    kind: "component",
    aircraftUuid,
    componentType: "Pump",
    partNumber: "P1",
    serial: "S1",
    manufacturer: "",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: false,
    installed: true,
    installPosition: "MAIN",
    installedDate: "2026-01-01",
    installedSeconds: 5 * HOUR,
    installedCycles: 4,
    timeSinceNew: 100 * HOUR,
    timeSinceOverhaul: 20 * HOUR,
    timeSinceRepair: 30 * HOUR,
    cyclesSinceNew: 50,
    serviceDaysBase: 0,
    ...extra,
  };
}

// Applies a change of total time (seconds), cycles and landings to the
// snapshot's first aircraft through the fleet form's command.
function correct(
  s: Snapshot,
  delta: { seconds?: number; cycles?: number; landings?: number },
) {
  const a = s.aircraft[0];
  return applyFleet(
    s,
    {
      ...common(),
      action: "aircraft.save",
      aircraft: {
        ...aircraftInputSchema.parse(a),
        adjustmentSeconds: a.adjustmentSeconds + (delta.seconds ?? 0),
        cycles: a.cycles + (delta.cycles ?? 0),
        landings: a.landings + (delta.landings ?? 0),
      },
    },
    NOW,
  );
}

const usage = (c: Component, a: Aircraft) => {
  const { timeSinceNew, timeSinceOverhaul, timeSinceRepair, cyclesSinceNew } =
    componentTotals(c, a, TODAY);
  return { timeSinceNew, timeSinceOverhaul, timeSinceRepair, cyclesSinceNew };
};

const storedComponent = (s: Snapshot, uuid = "pump") =>
  s.management!.find((r) => r.uuid === uuid) as Component;

const componentRows = (s: Snapshot) =>
  s.audit.filter((e) => e.action === "component.aircraft_baseline_adjusted");

// Each case lowers or raises the totals under a pump installed at 5 h and
// 4 cycles; `kept` is what the stored component must read afterwards.
const BASELINE_CASES: {
  name: string;
  pump?: Partial<Component>;
  delta: { seconds?: number; cycles?: number };
  kept: Partial<Component>;
  rows: number;
}[] = [
  {
    name: "raises time and cycles",
    delta: { seconds: 10 * HOUR, cycles: 6 },
    kept: { installedSeconds: 15 * HOUR, installedCycles: 10 },
    rows: 1,
  },
  {
    name: "lowers time above zero",
    delta: { seconds: -2 * HOUR },
    kept: { installedSeconds: 3 * HOUR },
    rows: 1,
  },
  {
    name: "lowers time to exactly zero",
    delta: { seconds: -5 * HOUR },
    kept: { installedSeconds: 0 },
    rows: 1,
  },
  {
    name: "lowers time below zero and carries the rest to every time since",
    delta: { seconds: -8 * HOUR },
    kept: {
      installedSeconds: 0,
      timeSinceNew: 103 * HOUR,
      timeSinceOverhaul: 23 * HOUR,
      timeSinceRepair: 33 * HOUR,
    },
    rows: 1,
  },
  {
    name: "lowers cycles below zero and carries the rest",
    delta: { cycles: -6 },
    kept: { installedCycles: 0, cyclesSinceNew: 52 },
    rows: 1,
  },
  {
    name: "lowers time and cycles below zero",
    delta: { seconds: -8 * HOUR, cycles: -6 },
    kept: {
      installedSeconds: 0,
      installedCycles: 0,
      timeSinceNew: 103 * HOUR,
      timeSinceOverhaul: 23 * HOUR,
      timeSinceRepair: 33 * HOUR,
      cyclesSinceNew: 52,
    },
    rows: 1,
  },
  {
    name: "keeps a time since overhaul that is not recorded",
    pump: { timeSinceOverhaul: null },
    delta: { seconds: -8 * HOUR },
    kept: {
      installedSeconds: 0,
      timeSinceNew: 103 * HOUR,
      timeSinceOverhaul: null,
      timeSinceRepair: 33 * HOUR,
    },
    rows: 1,
  },
  {
    name: "keeps a time since repair that is not recorded",
    pump: { timeSinceRepair: null },
    delta: { seconds: -8 * HOUR },
    kept: {
      installedSeconds: 0,
      timeSinceNew: 103 * HOUR,
      timeSinceOverhaul: 23 * HOUR,
      timeSinceRepair: null,
    },
    rows: 1,
  },
  {
    name: "leaves the cycles of a component that tracks time only",
    pump: { trackCycles: false },
    delta: { seconds: -8 * HOUR, cycles: -6 },
    kept: { installedSeconds: 0, installedCycles: 4, timeSinceNew: 103 * HOUR },
    rows: 1,
  },
  {
    name: "leaves the time of a component that tracks cycles only",
    pump: { trackTime: false },
    delta: { seconds: -8 * HOUR, cycles: -6 },
    kept: {
      installedSeconds: 5 * HOUR,
      installedCycles: 0,
      cyclesSinceNew: 52,
    },
    rows: 1,
  },
  {
    name: "changes nothing for a component that tracks neither",
    pump: { trackTime: false, trackCycles: false },
    delta: { seconds: -8 * HOUR, cycles: -6 },
    kept: { installedSeconds: 5 * HOUR, installedCycles: 4 },
    rows: 0,
  },
  {
    name: "carries all of a lowering to a baseline already at zero",
    pump: { installedSeconds: 0 },
    delta: { seconds: -2 * HOUR },
    kept: { installedSeconds: 0, timeSinceNew: 102 * HOUR },
    rows: 1,
  },
];

describe("aircraft totals corrected below the installation baselines", () => {
  it.each(BASELINE_CASES)("$name", ({ pump: extra, delta, kept, rows }) => {
    const s = demoSnapshot();
    const before = pump(s.aircraft[0].uuid, extra);
    s.management = [before];
    const usageBefore = usage(before, s.aircraft[0]);
    const { aircraft } = correct(s, delta);
    const after = storedComponent(s);
    expect(after).toMatchObject({
      ...{ installedSeconds: before.installedSeconds },
      ...{ installedCycles: before.installedCycles },
      ...kept,
    });
    // The component reads what it read before, for any correction.
    expect(usage(after, aircraft!)).toEqual(usageBefore);
    expect(after.version).toBe(rows ? before.version + 1 : before.version);
    expect(componentRows(s)).toHaveLength(rows);
  });

  it("writes the component row with the aircraft tagged, the reason, and the component before and after", () => {
    const s = demoSnapshot();
    const before = pump(s.aircraft[0].uuid);
    s.management = [before];
    const save = common();
    const a = s.aircraft[0];
    applyFleet(
      s,
      {
        ...save,
        action: "aircraft.save",
        aircraft: {
          ...aircraftInputSchema.parse(a),
          adjustmentSeconds: a.adjustmentSeconds - 8 * HOUR,
        },
      },
      NOW,
    );
    const [row] = componentRows(s);
    expect(row).toMatchObject({
      uuid: `${save.requestUuid}-pump`,
      entityUuid: "pump",
      aircraftUuid: a.uuid,
      programUuid: a.programUuid,
      reason: save.reason,
    });
    expect(JSON.parse(row.before!)).toMatchObject({
      installedSeconds: 5 * HOUR,
      timeSinceNew: 100 * HOUR,
      version: 1,
    });
    expect(JSON.parse(row.after!)).toMatchObject({
      installedSeconds: 0,
      timeSinceNew: 103 * HOUR,
      version: 2,
    });
    expect(s.audit.map((e) => e.action).sort()).toEqual([
      "aircraft.updated",
      "component.aircraft_baseline_adjusted",
    ]);
  });

  it("carries on the collective hourmeter for a collective component", () => {
    const s = demoSnapshot();
    s.aircraft[0] = {
      ...s.aircraft[0],
      helicopter: true,
      currentCyclicHobbs: 100 * HOUR,
    };
    const before = pump(s.aircraft[0].uuid, { usageMeter: "collective" });
    s.management = [before];
    const usageBefore = usage(before, s.aircraft[0]);
    const input = aircraftInputSchema.parse(s.aircraft[0]);
    const { aircraft } = applyFleet(
      s,
      {
        ...common(),
        action: "aircraft.save",
        aircraft: { ...input, currentCyclicHobbs: 92 * HOUR },
      },
      NOW,
    );
    expect(storedComponent(s)).toMatchObject({
      installedSeconds: 0,
      timeSinceNew: 103 * HOUR,
    });
    expect(usage(storedComponent(s), aircraft!)).toEqual(usageBefore);
  });

  it("moves each installed component of the aircraft, and no other", () => {
    const s = demoSnapshot();
    const [a, other] = s.aircraft;
    const second = pump(a.uuid, { uuid: "second", installedSeconds: 3 * HOUR });
    const stored = pump(a.uuid, { uuid: "stored", installed: false });
    const elsewhere = pump(other.uuid, { uuid: "elsewhere" });
    s.management = [pump(a.uuid), second, stored, elsewhere];
    const untouched = structuredClone([stored, elsewhere]);
    correct(s, { seconds: -8 * HOUR });
    expect(storedComponent(s)).toMatchObject({ installedSeconds: 0 });
    expect(storedComponent(s, "second")).toMatchObject({
      installedSeconds: 0,
      timeSinceNew: 105 * HOUR,
    });
    expect([
      storedComponent(s, "stored"),
      storedComponent(s, "elsewhere"),
    ]).toEqual(untouched);
    expect(
      componentRows(s)
        .map((e) => e.entityUuid)
        .sort(),
    ).toEqual(["pump", "second"]);
  });
});

describe("aircraft totals corrected below recorded compliance", () => {
  // Recorded values at or above the totals, whatever the new totals are.
  function recordedAbove(s: Snapshot) {
    const a = s.aircraft[0];
    s.inspections = [
      {
        ...s.inspections[0],
        aircraftUuid: a.uuid,
        lastSeconds: totalSeconds(a),
        lastCycles: a.cycles,
        lastLandings: a.landings,
      },
    ];
    const ad = blankAD(a.uuid);
    ad.source = { ...ad.source, number: "2026-01-01" };
    ad.history = [
      {
        uuid: "done",
        taskUuid: "task",
        date: "2026-01-01",
        hours: totalSeconds(a) / HOUR,
        cycles: a.cycles,
        landings: a.landings,
        method: "Inspected",
        serviceBulletin: "",
        terminatedBy: "",
        workOrderUuid: "",
        mechanic: "A Mechanic",
        certificate: "",
        evidence: "",
        recordedAt: 0,
        recordedBy: "",
      },
    ];
    s.airworthiness = [ad];
    s.flights = [
      {
        uuid: "f1",
        aircraftUuid: a.uuid,
        authorId: s.user.id,
        pilotId: s.user.id,
        submittedAt: 0,
        status: "accepted",
        startTime: "2026-01-01T10:00:00Z",
        hobbsOn: a.currentHobbs,
        cycles: 1,
        landings: 1,
        origin: "",
        destination: "",
        operation: "Private (Part 91)",
        flightRules: "VFR",
        remarks: "",
        discrepancy: "",
      },
    ];
    s.management = [
      pump(a.uuid),
      {
        uuid: "service",
        version: 1,
        kind: "componentRequirement",
        componentUuid: "pump",
        aircraftUuid: a.uuid,
        requirementType: "Inspection Requirement",
        description: "Replace the filter",
        notes: "",
        calendarIntervalUnit: "MONTHS",
        timeBasis: "TSN",
        timeLimitMode: "ABSOLUTE",
        cycleLimitMode: "ABSOLUTE",
        warningCalendarMonths: 0,
        warningSeconds: 0,
        warningCycles: 0,
        intervalLandings: 100,
        lastLandings: a.landings,
      } as never,
      ...(s.management ?? []),
    ];
  }

  // Everything but the edited aircraft, the change log and the installed
  // component: no other record may change with a correction.
  const recorded = (s: Snapshot, edited: string) => {
    const rest = { ...s, aircraft: [], audit: [], management: [] };
    const kept = s.management!.filter((r) => r.uuid !== "pump");
    const others = s.aircraft.filter((a) => a.uuid !== edited);
    return structuredClone({ rest, kept, others });
  };

  it.each([
    ["total time", { seconds: -HOUR }],
    ["cycles", { cycles: -1 }],
    ["landings", { landings: -1 }],
  ])("saves %s lowered below inspections, ADs and service", (_, delta) => {
    const s = demoSnapshot();
    recordedAbove(s);
    const edited = s.aircraft[0].uuid;
    const before = recorded(s, edited);
    expect(() => correct(s, delta)).not.toThrow();
    expect(recorded(s, edited)).toEqual(before);
    expect(s.audit.map((e) => e.action)).toContain("aircraft.updated");
  });

  it("saves totals raised or kept while a record is already above them", () => {
    const s = demoSnapshot();
    recordedAbove(s);
    s.inspections[0].lastSeconds = totalSeconds(s.aircraft[0]) + 100 * HOUR;
    s.airworthiness![0].history[0].hours = 5000;
    expect(() => correct(s, { seconds: HOUR, cycles: 1 })).not.toThrow();
    expect(() => correct(s, {})).not.toThrow();
  });
});

describe("aircraft saves that would leave an inspection unreadable", () => {
  const UNREADABLE =
    "Saving would leave no collective hourmeter reading for the inspections measured on it: Phase 2. Change or remove those inspections under Inspections first, or keep Helicopter selected with a Collective hourmeter reading.";

  // A helicopter with a collective hourmeter and a phase inspection due on it.
  function collectiveInspection(
    s: Snapshot,
    extra: Partial<Snapshot["inspections"][number]> = {},
  ) {
    s.aircraft[0] = {
      ...s.aircraft[0],
      helicopter: true,
      currentCyclicHobbs: 100 * HOUR,
    };
    s.inspections = [
      {
        uuid: "phase",
        aircraftUuid: s.aircraft[0].uuid,
        reference: "Phase 2",
        description: "Phase inspection",
        dueSeconds: 200 * HOUR,
        usageMeter: "collective",
        ...extra,
      },
    ];
  }

  const save = (s: Snapshot, patch: Partial<AircraftInput>) =>
    refusal(s, {
      ...common(),
      action: "aircraft.save",
      aircraft: { ...aircraftInputSchema.parse(s.aircraft[0]), ...patch },
    });

  it("refuses unticking Helicopter, names the inspection, and writes nothing", () => {
    const s = demoSnapshot();
    collectiveInspection(s);
    const before = structuredClone(s);
    expect(save(s, { helicopter: false })).toEqual([true, UNREADABLE]);
    expect(s).toEqual(before);
  });

  // Characterizes current behaviour: the demo refuses it too, but JSON drops a
  // reading that is left out, so the server keeps the stored one and saves
  // (convex/fleet.test.ts). The edit form cannot send it.
  it("refuses a command with the collective hourmeter reading cleared, the same way", () => {
    const s = demoSnapshot();
    collectiveInspection(s);
    expect(save(s, { currentCyclicHobbs: undefined })).toEqual([
      true,
      UNREADABLE,
    ]);
  });

  it("names up to five inspections, then counts the rest", () => {
    const s = demoSnapshot();
    collectiveInspection(s);
    s.inspections = Array.from({ length: 7 }, (_, n) => ({
      ...s.inspections[0],
      uuid: `phase-${n}`,
      reference: `Phase ${n + 1}`,
    }));
    const [, message] = save(s, { helicopter: false });
    expect(message).toContain(
      "Phase 1, Phase 2, Phase 3, Phase 4, Phase 5 and 2 more.",
    );
  });

  it("saves unticking Helicopter when only another aircraft has an inspection on the collective hourmeter", () => {
    const s = demoSnapshot();
    collectiveInspection(s);
    s.inspections[0].aircraftUuid = s.aircraft[1].uuid;
    expect(save(s, { helicopter: false })).toEqual([false, "saved"]);
  });

  it("names only the saved aircraft's inspections, not another aircraft's", () => {
    const s = demoSnapshot();
    collectiveInspection(s);
    s.inspections.push({
      ...s.inspections[0],
      uuid: "elsewhere",
      reference: "Elsewhere 1",
      aircraftUuid: s.aircraft[1].uuid,
    });
    expect(save(s, { helicopter: false })).toEqual([true, UNREADABLE]);
  });

  it("still saves unticking Helicopter when no inspection is measured on the collective hourmeter", () => {
    const s = demoSnapshot();
    collectiveInspection(s, { usageMeter: "aircraft" });
    expect(save(s, { helicopter: false })).toEqual([false, "saved"]);
  });

  it("still saves unticking Helicopter when the inspection sets no hours limit", () => {
    const s = demoSnapshot();
    collectiveInspection(s, { dueSeconds: undefined, dueDate: "2099-01-01" });
    expect(save(s, { helicopter: false })).toEqual([false, "saved"]);
  });

  // The base refused this through the installation check; the carry that
  // moves the baseline reads the same meter, so the refusal is still there.
  it("still refuses unticking Helicopter under an installed collective component that tracks time", () => {
    const s = demoSnapshot();
    collectiveInspection(s, { usageMeter: "aircraft" });
    s.management = [pump(s.aircraft[0].uuid, { usageMeter: "collective" })];
    expect(save(s, { helicopter: false })).toEqual([
      true,
      "Collective component tracking requires a helicopter collective hourmeter reading.",
    ]);
  });

  it("does not block a save over an inspection that was unreadable already", () => {
    const s = demoSnapshot();
    collectiveInspection(s);
    s.aircraft[0].helicopter = false;
    const landings = s.aircraft[0].landings + 1;
    expect(save(s, { landings })).toEqual([false, "saved"]);
  });
});
