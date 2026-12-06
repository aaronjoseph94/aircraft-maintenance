/**
 * Responsibility: Pins submitting outbox entries: checks in the server's order,
 *   held flights, stored changes, change-log entries, refusal classes, the
 *   type of operation against the install's list, and the aircraft a later
 *   offline leg starts from.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/flightSubmission.ts, src/domain/flights.ts,
 *   src/domain/flightTypes.ts, src/domain/model.ts, src/domain/rejection.ts,
 *   src/data/demo.ts (fixture).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { FLIGHT_OPERATIONS, type Flight, type Snapshot } from "./model";
import type { ManagedRecord, Stock } from "./management";
import {
  aircraftAfterPendingFlights,
  FlightRejection,
  submitOperation,
  type FlightOperation,
  type DiscrepancyOperation,
} from "./flightSubmission";
import { applyFlight } from "./flights";
import { DEFAULT_FLIGHT_TYPES, type FlightTypeList } from "./flightTypes";
import { Rejection } from "./rejection";

const now = Date.parse("2026-10-20T12:00:00Z");
const options = { now, today: "2026-10-20" };
// flight() starts at 10:00 on the same day.
const BEFORE_TAKEOFF = Date.parse("2026-10-20T09:00:00Z");
const location: ManagedRecord = {
  kind: "location",
  uuid: "oil-store",
  version: 0,
  programUuid: "demo-program",
  name: "Oil store",
  address: "",
  contact: "",
};
const oilStock = (over: Partial<Stock> = {}): Stock => ({
  kind: "stock",
  uuid: "oil-part",
  version: 0,
  programUuid: "demo-program",
  locationUuid: "oil-store",
  partNumber: "OIL-1",
  description: "Engine oil quart",
  category: "supply",
  condition: "new",
  alternates: "",
  quantity: 5,
  minimum: 0,
  vendor: "",
  invoiceNumber: "",
  poRef: "",
  cost: 0,
  oil: true,
  ...over,
});
// The demo program with nothing grounding its first aircraft.
function world(): Snapshot {
  const s = demoSnapshot();
  s.discrepancies = [];
  s.inspections = [];
  s.management = [location, oilStock()];
  s.airworthiness = [];
  return s;
}
function flight(
  s: Snapshot,
  over: Partial<FlightOperation["input"]> = {},
  op: Partial<FlightOperation> = {},
): FlightOperation {
  const a = s.aircraft[0];
  return {
    kind: "flight",
    programUuid: "demo-program",
    uuid: "11111111-1111-4111-8111-111111111111",
    authorId: s.user.id,
    baseVersion: a.version,
    input: {
      aircraftUuid: a.uuid,
      pilotId: s.user.id,
      startTime: "2026-10-20T10:00:00Z",
      hobbsOn: a.currentHobbs + 3600,
      tachOn: a.currentTach + 3240,
      landings: 2,
      cycles: 1,
      origin: "AAA",
      destination: "BBB",
      operation: "Private (Part 91)",
      flightRules: "VFR",
      remarks: "",
      discrepancy: "",
      ...over,
    },
    ...op,
  };
}
const oilAdded = (stockUuid = "oil-part") => ({
  oil: [
    {
      engine: "single" as const,
      unit: "US qt" as const,
      start: 6,
      added: 1,
      inventory: { locationUuid: "oil-store", stockUuid, quantity: 1 },
    },
  ],
});
// A change-log entry as auditEntry stamps it for the demo administrator.
const stamped = (s: Snapshot, change: object) => ({
  uuid: expect.any(String),
  programUuid: "demo-program",
  actorId: s.user.id,
  at: now,
  ...change,
});
const rejection = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection.");
};

describe("submitting a flight", () => {
  it("judges a flight's age and future start by the clock it is given", () => {
    const s = world();
    const later = {
      now: Date.parse("2027-11-01T12:00:00Z"),
      today: "2027-11-01",
    };
    // 2026-10-20 is more than a year before the given clock.
    const held = submitOperation(s, flight(s), later);
    expect(held.changes!.flight!.reviewReason).toBe(
      "Flight date is more than a year in the past and requires a chronology review.",
    );
    const earlier = {
      now: Date.parse("2026-10-20T09:00:00Z"),
      today: "2026-10-20",
    };
    expect(
      (rejection(() => submitOperation(s, flight(s), earlier)) as Error)
        .message,
    ).toBe("Flight time cannot be in the future.");
  });
  it("holds a manual flight over a year old; a logbook import is exempt", () => {
    const s = world();
    const old = { startTime: "2024-03-01T10:00:00Z" };
    const manual = submitOperation(s, flight(s, old), options);
    expect(manual.status).toBe("review");
    expect(manual.changes!.flight!.reviewReason).toBe(
      "Flight date is more than a year in the past and requires a chronology review.",
    );
    const imported = submitOperation(
      s,
      flight(s, old, { imported: true }),
      options,
    );
    expect(imported.status).toBe("accepted");
    expect(
      imported.changes!.audit.find((a) => a.action === "flight.created")
        ?.reason,
    ).toBe("Logbook import");
    expect(
      manual.changes!.audit.find((a) => a.action === "flight.held")?.reason,
    ).toBeUndefined();
    const impossible = rejection(() =>
      submitOperation(
        s,
        flight(s, { startTime: "1900-01-01T00:00:00Z" }, { imported: true }),
        options,
      ),
    );
    expect(impossible).toBeInstanceOf(Rejection);
  });
  it("accepts an in-sequence flight, applies its counters and audits it", () => {
    const s = world();
    const op = flight(s);
    const { status, changes } = submitOperation(s, op, options);
    expect(status).toBe("accepted");
    expect(changes!.flight).toMatchObject({
      uuid: op.uuid,
      authorId: op.authorId,
      submittedAt: now,
      status: "accepted",
      hobbsOff: s.aircraft[0].currentHobbs,
      tachOff: s.aircraft[0].currentTach,
    });
    expect(changes!.aircraft).toEqual(applyFlight(s.aircraft[0], op.input));
    expect(changes!.stock).toEqual([]);
    expect(changes!.discrepancy).toBeUndefined();
    expect(changes!.audit).toEqual([
      stamped(s, {
        action: "flight.created",
        entityUuid: op.uuid,
        aircraftUuid: s.aircraft[0].uuid,
        after: JSON.stringify(changes!.flight),
      }),
    ]);
  });
  it("gives the report a held flight files its own creation row", () => {
    const s = world();
    const op = flight(
      s,
      { discrepancy: "Left brake pedal soft on rollout" },
      { baseVersion: s.aircraft[0].version + 1 },
    );
    const { status, changes } = submitOperation(s, op, options);
    expect(status).toBe("review");
    const reportUuid = `${op.uuid}-discrepancy`;
    expect(changes!.discrepancy).toMatchObject({
      uuid: reportUuid,
      status: "open",
    });
    expect(changes!.audit.map((e) => [e.action, e.entityUuid])).toEqual([
      ["flight.held", op.uuid],
      ["discrepancy.created", reportUuid],
    ]);
    expect(JSON.parse(changes!.audit[1].after!)).toEqual(changes!.discrepancy);
  });
  it("holds a stale or out-of-sequence flight for review without changing totals", () => {
    const s = world();
    const stale = submitOperation(
      s,
      flight(s, {}, { baseVersion: s.aircraft[0].version + 1 }),
      options,
    );
    expect(stale.status).toBe("review");
    expect(stale.changes!.aircraft).toBeUndefined();
    expect(stale.changes!.flight!.reviewReason).toBe(
      "Aircraft totals changed after this entry was started.",
    );
    expect(stale.changes!.audit.map((e) => e.action)).toEqual(["flight.held"]);
    s.aircraft[0].counterEvents = [
      {
        at: "2026-10-20T11:00:00Z",
        meter: "hobbs",
        adjustmentSeconds: 0,
        currentHobbs: s.aircraft[0].currentHobbs,
        currentTach: s.aircraft[0].currentTach,
        cycles: s.aircraft[0].cycles,
        landings: s.aircraft[0].landings,
      },
    ];
    const predates = submitOperation(s, flight(s), options);
    expect(predates.status).toBe("review");
    expect(predates.changes!.flight!.reviewReason).toBe(
      "Flight predates an aircraft counter change and requires chronology review.",
    );
  });
  it("files the flight's problem report, trimmed", () => {
    const s = world();
    const op = flight(s, { discrepancy: "  Landing light out  " });
    const { changes } = submitOperation(s, op, options);
    expect(changes!.discrepancy).toEqual({
      uuid: op.uuid + "-discrepancy",
      aircraftUuid: s.aircraft[0].uuid,
      flightUuid: op.uuid,
      description: "Landing light out",
      status: "open",
      authorId: op.authorId,
      createdAt: now,
    });
  });
  it("draws down oil stock and audits only the stock id and quantities", () => {
    const s = world();
    const op = flight(s, oilAdded());
    const { changes } = submitOperation(s, op, options);
    expect(changes!.stock).toHaveLength(1);
    expect(changes!.stock[0].after).toMatchObject({ quantity: 4, version: 1 });
    expect(changes!.audit[0]).toEqual(
      stamped(s, {
        action: "stock.oil_used",
        entityUuid: "oil-part",
        aircraftUuid: s.aircraft[0].uuid,
        reason: `Oil added for flight ${op.uuid}`,
        before: JSON.stringify({ stockUuid: "oil-part", quantity: 5 }),
        after: JSON.stringify({ stockUuid: "oil-part", quantity: 4 }),
      }),
    );
    expect(changes!.audit[1].action).toBe("flight.created");
  });
  it("refuses stock that is not oil, or an expired lot, with a message the Sync center shows", () => {
    const tire = world();
    tire.management = [
      location,
      oilStock({ uuid: "tire", partNumber: "TIRE-1", oil: undefined }),
    ];
    const notOil = rejection(() =>
      submitOperation(tire, flight(tire, oilAdded("tire")), options),
    );
    expect(notOil).toBeInstanceOf(FlightRejection);
    expect(notOil).toBeInstanceOf(Rejection);
    expect((notOil as Error).message).toMatch(/TIRE-1 is not marked as oil/);
    const expired = world();
    expired.management = [location, oilStock({ expirationDate: "2026-09-20" })];
    const lot = rejection(() =>
      submitOperation(expired, flight(expired, oilAdded()), options),
    );
    expect(lot).toBeInstanceOf(FlightRejection);
    expect((lot as Error).message).toBe(
      "OIL-1 expired on 2026-09-20. Expired stock cannot be issued or reserved.",
    );
  });
  it("re-checks the dispatch gate and records an administrator's override", () => {
    const s = world();
    s.discrepancies = [
      {
        uuid: "grounding",
        aircraftUuid: s.aircraft[0].uuid,
        description: "Cracked windshield",
        grounding: true,
        status: "open",
        authorId: s.user.id,
        createdAt: BEFORE_TAKEOFF,
      },
    ];
    const grounded = rejection(() => submitOperation(s, flight(s), options));
    expect(grounded).toBeInstanceOf(FlightRejection);
    expect(grounded).toBeInstanceOf(Rejection);
    expect((grounded as Error).message).toMatch(
      /is grounded: Open discrepancy/,
    );
    const reason = "Ferry flight to the repair station";
    const op = flight(s, {}, { dispatchOverrideReason: reason });
    const { changes } = submitOperation(s, op, options);
    const items = [
      {
        kind: "discrepancy",
        label: "Open discrepancy: Cracked windshield",
        entityUuid: "grounding",
      },
    ];
    const override = { by: s.user.id, name: s.user.name, reason, at: now };
    expect(changes!.flight!.dispatchOverride).toEqual({ ...override, items });
    // The override resolves nothing: no report is changed or closed.
    expect(changes!.discrepancy).toBeUndefined();
    expect(changes!.audit.at(-1)).toEqual(
      stamped(s, {
        action: "flight.dispatch_override",
        entityUuid: op.uuid,
        aircraftUuid: s.aircraft[0].uuid,
        reason,
        after: JSON.stringify(changes!.flight!.dispatchOverride),
      }),
    );
  });
  it("holds a flight the aircraft was grounded after it began, unless an administrator overrides", () => {
    const s = world();
    const report = (uuid: string, createdAt: number) => ({
      uuid,
      aircraftUuid: s.aircraft[0].uuid,
      description: "Hard landing",
      grounding: true,
      status: "open" as const,
      authorId: s.user.id,
      createdAt,
    });
    s.discrepancies = [report("after-landing", now)];
    const { status, changes } = submitOperation(s, flight(s), options);
    expect(status).toBe("review");
    expect(changes!.flight).toMatchObject({
      reviewReason: "The aircraft was grounded during this flight.",
      dispatchOverride: undefined,
    });
    expect(changes!.aircraft).toBeUndefined();
    const reason = "Ferry flight to the repair station";
    const op = flight(s, {}, { dispatchOverrideReason: reason });
    expect(submitOperation(s, op, options).status).toBe("accepted");
    s.discrepancies.push(report("before-takeoff", BEFORE_TAKEOFF));
    expect(
      rejection(() => submitOperation(s, flight(s), options)),
    ).toBeInstanceOf(FlightRejection);
  });
  it("requires an active pilot and copilot from the aircraft's Flight Program", () => {
    const s = world();
    const pilot = s.members.find((m) => m.id === "demo-pilot")!;
    expect(
      submitOperation(s, flight(s, { pilotId: pilot.id }), options),
    ).toMatchObject({ status: "accepted" });
    expect(() =>
      submitOperation(s, flight(s, { copilotId: "nobody" }), options),
    ).toThrow("Pilot must belong to this Flight Program.");
    pilot.groupIds = [];
    expect(() =>
      submitOperation(s, flight(s, { pilotId: pilot.id }), options),
    ).toThrow("Pilot must belong to this Flight Program.");
    s.members = s.members.map((m) =>
      m.id === s.user.id ? { ...m, active: false } : m,
    );
    expect(() => submitOperation(s, flight(s), options)).toThrow(
      "Select an active pilot.",
    );
  });
  it("validates in the server's order: checklist, plan, crew, readings, dispatch", () => {
    const s = world();
    s.discrepancies = [
      {
        uuid: "grounding",
        aircraftUuid: s.aircraft[0].uuid,
        description: "Cracked windshield",
        grounding: true,
        status: "open",
        authorId: s.user.id,
        createdAt: BEFORE_TAKEOFF,
      },
    ];
    const everything = flight(s, {
      checklistRun: {
        sessionUuid: "44444444-4444-4444-8444-444444444444",
        checklistUuid: "55555555-5555-4555-8555-555555555555",
        checklistVersion: 1,
        checklistName: "Preflight",
        startedAt: "2026-10-20T09:00:00Z",
        metersVerifiedAt: "2026-10-20T09:10:00Z",
        preflight: { hobbs: 0, tach: 0 },
        checked: [],
        skipped: [],
        totalChecks: 0,
      },
      flightPlanUuid: "33333333-3333-4333-8333-333333333333",
      copilotId: "nobody",
      hobbsOn: undefined,
    });
    const steps = [
      "Checklist is unavailable for this aircraft or Flight Program.",
      "Flight plan is unavailable for this aircraft.",
      "Pilot must belong to this Flight Program.",
      "The hobbs reading is required for this aircraft.",
      /is grounded/,
    ];
    let op = everything;
    for (const [i, message] of steps.entries()) {
      expect(() => submitOperation(s, op, options)).toThrow(message);
      op = flight(s, {
        ...op.input,
        ...[
          { checklistRun: undefined },
          { flightPlanUuid: undefined },
          { copilotId: undefined },
          { hobbsOn: s.aircraft[0].currentHobbs + 3600 },
          {},
        ][i],
      });
    }
  });
  it("checks active crew before the dispatch gate, and the gate before oil stock", () => {
    const s = world();
    s.management = [location, oilStock({ expirationDate: "2026-09-20" })];
    s.discrepancies = [
      {
        uuid: "grounding",
        aircraftUuid: s.aircraft[0].uuid,
        description: "Cracked windshield",
        grounding: true,
        status: "open",
        authorId: s.user.id,
        createdAt: BEFORE_TAKEOFF,
      },
    ];
    const grounded = flight(s, oilAdded());
    s.members = s.members.map((m) =>
      m.id === s.user.id ? { ...m, active: false } : m,
    );
    expect(() => submitOperation(s, grounded, options)).toThrow(
      "Select an active pilot.",
    );
    s.members = demoSnapshot().members;
    expect(() => submitOperation(s, grounded, options)).toThrow(/is grounded/);
    const override = { dispatchOverrideReason: "Ferry flight to the shop" };
    expect(() =>
      submitOperation(s, flight(s, oilAdded(), override), options),
    ).toThrow(/expired/);
  });
  it("reports a resubmitted entry's status and never lets another author reuse its id", () => {
    const s = world();
    const op = flight(s);
    const held = {
      ...submitOperation(s, op, options).changes!.flight!,
      status: "review",
    } as Flight;
    s.flights.push(held);
    expect(submitOperation(s, op, options)).toEqual({ status: "review" });
    expect(() =>
      submitOperation(s, { ...op, authorId: "demo-pilot" }, options),
    ).toThrow("Entry ID already used.");
  });
});

describe("submitting a problem report", () => {
  const report = (
    s: Snapshot,
    over: Partial<DiscrepancyOperation> = {},
  ): DiscrepancyOperation => ({
    kind: "discrepancy",
    programUuid: "demo-program",
    uuid: "22222222-2222-4222-8222-222222222222",
    authorId: s.user.id,
    aircraftUuid: s.aircraft[0].uuid,
    description: "Oil leak at the left cowl",
    grounding: true,
    ...over,
  });
  it("refuses a blank or whitespace-only description, grounding or not", () => {
    const s = world();
    for (const description of ["", "   ", " \n\t \n"])
      for (const grounding of [true, false]) {
        const refused = rejection(() =>
          submitOperation(s, report(s, { description, grounding }), options),
        );
        expect(refused).toBeInstanceOf(FlightRejection);
        expect((refused as Error).message).toBe(
          "Describe what was observed in 1\u20135000 characters.",
        );
      }
  });
  it("files and audits the report", () => {
    const s = world();
    const op = report(s);
    const { status, changes } = submitOperation(s, op, options);
    expect(status).toBe("accepted");
    const filed = {
      uuid: op.uuid,
      aircraftUuid: op.aircraftUuid,
      flightUuid: undefined,
      description: op.description,
      grounding: true,
      status: "open",
      authorId: op.authorId,
      createdAt: now,
    };
    expect(changes).toEqual({
      stock: [],
      discrepancy: filed,
      audit: [
        stamped(s, {
          action: "discrepancy.created",
          entityUuid: op.uuid,
          aircraftUuid: op.aircraftUuid,
          after: JSON.stringify(filed),
        }),
      ],
    });
    s.discrepancies.push(changes!.discrepancy!);
    expect(submitOperation(s, op, options)).toEqual({ status: "accepted" });
    expect(() =>
      submitOperation(s, { ...op, authorId: "demo-pilot" }, options),
    ).toThrow("Entry ID already used.");
    expect(() =>
      submitOperation(s, { ...op, description: "Oil leak, right" }, options),
    ).toThrow(/^This report was already received with different details/);
    expect(() =>
      submitOperation(s, { ...op, grounding: false }, options),
    ).toThrow(FlightRejection);
  });
  it("links only a flight of the same aircraft", () => {
    const s = world();
    const logged = submitOperation(s, flight(s), options).changes!.flight!;
    s.flights.push(logged);
    expect(
      submitOperation(s, report(s, { flightUuid: logged.uuid }), options)
        .changes!.discrepancy!.flightUuid,
    ).toBe(logged.uuid);
    expect(() =>
      submitOperation(
        s,
        report(s, {
          flightUuid: logged.uuid,
          aircraftUuid: s.aircraft[1].uuid,
        }),
        options,
      ),
    ).toThrow("Linked flight does not belong to this aircraft.");
  });
});

describe("legs logged behind the user's own unsynced legs", () => {
  const leg = (s: Snapshot, uuid: string, hobbsHours: number, hour: number) =>
    flight(
      s,
      {
        hobbsOn: s.aircraft[0].currentHobbs + hobbsHours * 3600,
        tachOn: undefined,
        startTime: `2026-10-20T0${hour}:00:00Z`,
      },
      { uuid },
    );

  it("start from what the earlier legs leave, and are accepted in order", () => {
    const s = world();
    const a = s.aircraft[0];
    const legs: FlightOperation[] = [];
    for (const [i, hours] of [1, 2, 3].entries()) {
      const next = leg(s, `leg-${hours}`, hours, 6 + i);
      next.baseVersion = aircraftAfterPendingFlights(s, a.uuid, legs)!.version;
      legs.push(next);
    }
    expect(legs.map((l) => l.baseVersion)).toEqual([
      a.version,
      a.version + 1,
      a.version + 2,
    ]);
    expect(aircraftAfterPendingFlights(s, a.uuid, legs.slice(0, 2))).toEqual(
      applyFlight(applyFlight(a, legs[0].input), legs[1].input),
    );
    for (const op of legs) {
      const { status, changes } = submitOperation(s, op, options);
      expect(status).toBe("accepted");
      s.aircraft[0] = changes!.aircraft!;
    }
    expect(s.aircraft[0].currentHobbs).toBe(a.currentHobbs + 3 * 3600);
  });

  it("hold the later leg when an earlier one is held", () => {
    const s = world();
    const a = s.aircraft[0];
    const first = leg(s, "leg-1", 1, 6);
    const second = leg(s, "leg-2", 2, 7);
    second.baseVersion = aircraftAfterPendingFlights(s, a.uuid, [
      first,
    ])!.version;
    first.baseVersion = a.version - 1;
    expect(submitOperation(s, first, options).status).toBe("review");
    expect(submitOperation(s, second, options).changes!.flight).toMatchObject({
      status: "review",
      reviewReason: "Aircraft totals changed after this entry was started.",
    });
  });

  it("count only the user's pending flights on that aircraft not yet synced", () => {
    const s = world();
    const a = s.aircraft[0];
    const synced = leg(s, "synced", 1, 6);
    s.flights = [{ uuid: "synced" } as Flight];
    const other = leg(s, "other", 1, 6);
    other.authorId = "someone-else";
    const elsewhere = leg(s, "elsewhere", 1, 6);
    elsewhere.input.aircraftUuid = s.aircraft[1].uuid;
    expect(
      aircraftAfterPendingFlights(s, a.uuid, [synced, other, elsewhere]),
    ).toBe(a);
    expect(aircraftAfterPendingFlights(s, "missing", [])).toBeUndefined();
  });
});

describe("a submitted flight's type of operation", () => {
  const FERRY = "Maintenance/ferry";
  const COMMERCIAL = "Commercial (Part 135)";
  const notListed = (label: string) =>
    `“${label}” is not a type of operation on this install. Edit the entry and choose one from the list.`;
  const withTypes = (s: Snapshot, flightTypes: FlightTypeList): Snapshot => ({
    ...s,
    installProfile: { flightTypes },
  });
  // The standard list with one type retired, or left off.
  const retiring = (label: string): FlightTypeList => ({
    ...DEFAULT_FLIGHT_TYPES,
    types: DEFAULT_FLIGHT_TYPES.types.map((type) =>
      type.label === label ? { ...type, retired: true } : type,
    ),
  });
  const without = (label: string): FlightTypeList => ({
    ...DEFAULT_FLIGHT_TYPES,
    types: DEFAULT_FLIGHT_TYPES.types.filter((type) => type.label !== label),
  });

  it("accepts each of the four standard types when the snapshot holds no install profile", () => {
    for (const operation of FLIGHT_OPERATIONS) {
      const s: Snapshot = { ...world(), installProfile: undefined };
      const submitted = submitOperation(s, flight(s, { operation }), options);
      expect(submitted.status).toBe("accepted");
      expect(submitted.changes!.flight!.operation).toBe(operation);
    }
  });
  it("accepts a flight whose type was retired after it was queued", () => {
    const s = withTypes(world(), retiring(FERRY));
    const op = flight(s, { operation: FERRY });
    const submitted = submitOperation(s, op, options);
    expect(submitted.status).toBe("accepted");
    expect(submitted.changes!.flight!.operation).toBe(FERRY);
  });
  it("refuses a type the install does not list, with the Sync center message", () => {
    const s = withTypes(world(), without(COMMERCIAL));
    const op = flight(s, { operation: COMMERCIAL });
    const error = rejection(() => submitOperation(s, op, options));
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message: notListed(COMMERCIAL) });
  });
  it("checks the type after the readings and before active crew", () => {
    const s = withTypes(world(), without(COMMERCIAL));
    s.members = s.members.map((m) =>
      m.id === s.user.id ? { ...m, active: false } : m,
    );
    const unread = { operation: COMMERCIAL, hobbsOn: undefined } as const;
    expect(() => submitOperation(s, flight(s, unread), options)).toThrow(
      "The hobbs reading is required for this aircraft.",
    );
    const unlisted = flight(s, { operation: COMMERCIAL });
    expect(() => submitOperation(s, unlisted, options)).toThrow(
      notListed(COMMERCIAL),
    );
    expect(() => submitOperation(s, flight(s), options)).toThrow(
      "Select an active pilot.",
    );
  });
  it("answers a resent entry without checking its type again", () => {
    const s = withTypes(world(), without(COMMERCIAL));
    const op = flight(s, { operation: COMMERCIAL });
    const listed = withTypes(s, DEFAULT_FLIGHT_TYPES);
    s.flights.push(submitOperation(listed, op, options).changes!.flight!);
    expect(submitOperation(s, op, options)).toEqual({ status: "accepted" });
  });
  it("refuses a resent entry whose type differs from the one stored", () => {
    const s = withTypes(world(), without(COMMERCIAL));
    const op = flight(s);
    s.flights.push(submitOperation(s, op, options).changes!.flight!);
    const retyped = flight(s, { operation: COMMERCIAL });
    const error = rejection(() => submitOperation(s, retyped, options));
    expect(error).toBeInstanceOf(FlightRejection);
    expect(error).toMatchObject({
      message: expect.stringMatching(
        /^This entry was already received with different details/,
      ),
    });
  });
});
