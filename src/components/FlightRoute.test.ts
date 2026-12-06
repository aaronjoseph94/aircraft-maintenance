/**
 * Responsibility: Pins when Show route shows, that it waits for a
 *   connection, and the route dialog's body for stored routes.
 * Layer: Test. Vitest suite over server-rendered markup; never shipped.
 * Dependencies: src/components/FlightRoute.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain (model, trackingTypes: types),
 *   ./recordDates (TIME_OPTIONS).
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../domain/model";
import type {
  FlightTrack,
  TrackableFlight,
} from "../domain/trackingTypes";
import { FlightRoute, RouteDetails } from "./FlightRoute";
import { TIME_OPTIONS } from "./recordDates";

const workspace = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(workspace.state) : workspace.state,
}));

function render(snapshot: Snapshot, online = true) {
  workspace.state = { snapshot, online, connected: online, backend: null };
  const a = snapshot.aircraft[0];
  const flight: TrackableFlight = {
    uuid: "flight-1",
    aircraftUuid: a.uuid,
    startTime: "2026-12-04T10:00:00Z",
    origin: "KBJC",
    destination: "KCOS",
  };
  return renderToStaticMarkup(
    h(FlightRoute, { flight, registration: a.registration }),
  );
}

const tracked = (): Snapshot => ({
  ...demoSnapshot(),
  tracking: { positions: [] },
});

it("shows nothing while tracking is not shown for the aircraft", () => {
  expect(render(demoSnapshot())).toBe("");
});

it("offers Show route once tracking is on, and only online", () => {
  expect(render(tracked())).toContain(">Show route</button>");
  expect(render(tracked())).not.toContain("disabled");
  expect(render(tracked(), false)).toContain("disabled");
});

describe("the route dialog", () => {
  const flight: TrackableFlight = {
    uuid: "flight-1",
    aircraftUuid: "demo-206",
    startTime: "2026-12-04T10:00:00Z",
    origin: "KBJC",
    destination: "",
  };
  const track = (legs: FlightTrack["legs"]): FlightTrack => ({
    flightUuid: flight.uuid,
    aircraftUuid: flight.aircraftUuid,
    provider: "airnav",
    fetchedAt: Date.parse("2026-12-05T08:00:00Z"),
    found: legs.length > 0,
    legs,
  });
  const twoLegs = track([
    {
      providerFlightId: "an-1",
      departedAt: "2026-12-04T10:05:00Z",
      arrivedAt: "2026-12-04T10:40:00Z",
      from: "KBJC",
      to: "KAPA",
      points: [],
    },
    {
      providerFlightId: "an-2",
      departedAt: "2026-12-04T11:10:00Z",
      from: "KAPA",
      points: [],
    },
  ]);
  const clock = (at: string) =>
    new Date(at).toLocaleTimeString(undefined, TIME_OPTIONS);
  const text = (t: FlightTrack) =>
    renderToStaticMarkup(h(RouteDetails, { track: t, flight }))
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");

  it("joins the legs into one line and lists each", () => {
    const shown = text(twoLegs);
    expect(shown).toContain("KBJC → KAPA → unknown airport");
    expect(shown).toContain(
      `Leg 1: KBJC → KAPA, ${clock("2026-12-04T10:05:00Z")} to ${clock("2026-12-04T10:40:00Z")}`,
    );
    expect(shown).toContain(
      `Leg 2: KAPA → unknown airport, ${clock("2026-12-04T11:10:00Z")} to Not tracked`,
    );
  });

  it("sets the logged times beside the first and last legs' tracked times", () => {
    const shown = text(twoLegs);
    expect(shown).toContain("From KBJC KBJC");
    expect(shown).toContain(
      `Departure ${clock(flight.startTime)} ${clock("2026-12-04T10:05:00Z")}`,
    );
    expect(shown).toContain("To Not logged unknown airport");
    expect(shown).toContain("Arrival Not logged Not tracked");
    expect(shown).toContain("Logged times are the record");
  });

  it("says when to try again for a flight the provider never saw", () => {
    const shown = text(track([]));
    expect(shown).toContain("No tracked flight found.");
    expect(shown).toContain("up to 7 days after the flight");
  });
});
