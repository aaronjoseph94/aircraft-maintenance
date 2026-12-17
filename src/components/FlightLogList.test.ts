/**
 * Responsibility: Pins the flight list's shared helpers and its two empty
 *   states: the pilot's shown name, a flight's photo target, and what an
 *   empty page says for a program with and without flights.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/FlightLogList.tsx, src/data/demo.ts,
 *   react-dom/server.
 *
 * The rows, cards and columns are pinned through the screen in
 * FlightLog.test.ts.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Flight } from "../domain/model";
import {
  FlightList,
  photoTarget,
  pilotOf,
  type FlightLog,
} from "./FlightLogList";

const S = demoSnapshot();
const FLIGHT = {
  uuid: "flight-1",
  aircraftUuid: S.aircraft[0].uuid,
  pilotId: "demo-pilot",
} as Flight;

function emptyLog(anyFlights: boolean): FlightLog {
  return { s: S, flights: [], anyFlights } as unknown as FlightLog;
}

describe("pilotOf", () => {
  it("names the member who flew, and an unlisted pilot Unknown pilot", () => {
    expect(pilotOf(S, FLIGHT)).toBe("Jordan Lee");
    expect(pilotOf(S, { ...FLIGHT, pilotId: "someone-gone" })).toBe(
      "Unknown pilot",
    );
  });
});

describe("photoTarget", () => {
  it("links a logbook photo to the flight on its aircraft", () => {
    expect(photoTarget(FLIGHT)).toEqual({
      aircraftUuid: S.aircraft[0].uuid,
      linkedKind: "flight",
      linkedUuid: "flight-1",
    });
  });
});

describe("FlightList", () => {
  it("tells a program with flights to try another search, aircraft or status", () => {
    const html = renderToStaticMarkup(
      h(FlightList, { log: emptyLog(true), phone: false }),
    );
    expect(html).toContain("No flights in this view");
    expect(html).toContain("Try another search, aircraft or status.");
    expect(html).not.toContain("Log your first flight");
  });

  it("tells a program with no flight to log the first one", () => {
    const html = renderToStaticMarkup(
      h(FlightList, { log: emptyLog(false), phone: true }),
    );
    expect(html).toContain("No flights in this view");
    expect(html).toContain(
      "Log your first flight to start building the aircraft record.",
    );
    expect(html).not.toContain("Try another search");
  });
});
