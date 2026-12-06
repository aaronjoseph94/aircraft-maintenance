/**
 * Responsibility: Pins when Show route shows, and that it waits for a
 *   connection.
 * Layer: Test. Vitest suite over server-rendered markup; never shipped.
 * Dependencies: src/components/FlightRoute.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain (model, trackingTypes: types).
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../domain/model";
import type { TrackableFlight } from "../domain/trackingTypes";
import { FlightRoute } from "./FlightRoute";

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
