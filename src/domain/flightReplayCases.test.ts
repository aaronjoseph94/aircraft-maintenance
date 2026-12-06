/**
 * Responsibility: Pins the bounded replay's window, each case in which it asks
 *   for more flights or for every flight, and its refusal to replay from the
 *   baseline when it was given only a window.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: ./flightReplay, ./flightReview, ./flights, ./model,
 *   tests/fixtures/dailyFlights.ts, tests/fixtures/flightHistory.ts.
 */
import { describe, expect, it } from "vitest";
import {
  latestAccepted,
  replayFromCheckpoint,
  type CheckpointReplay,
} from "./flightReplay";
import {
  IncompleteFlightHistory,
  reviewFlight,
  reviewedFlight,
} from "./flightReview";
import { rebuildFlights } from "./flights";
import type { Aircraft, Flight, Snapshot } from "./model";
import {
  acceptAsLogged,
  flownLine,
  heldAfter,
  landingsChange,
  legacyChange,
  loaderWindow,
  outcomeOf,
} from "../../tests/fixtures/dailyFlights";
import { reviewInFull } from "../../tests/fixtures/flightHistory";

const HOUR = 3600;
const HOUR_MS = HOUR * 1000;
const TENTH_HOUR = 360;
// A collective hourmeter reading, in seconds.
const COLLECTIVE = 500 * HOUR;

describe("the bounded replay", () => {
  it("replays from the flight before an old held flight to the next one", () => {
    const { s, flights } = flownLine(40);
    const held = heldAfter(s, flights[4]);
    s.flights.push(held);
    const review = acceptAsLogged(held);
    const window = loaderWindow(s, review);
    const changes = reviewFlight(s, review, window);
    expect(changes.flights.map((f) => f.uuid)).toEqual([
      held.uuid,
      flights[5].uuid,
    ]);
    expect(changes.aircraft).toEqual(reviewInFull(s, review).aircraft);
    expect(changes.aircraft.landings).toBe(s.aircraft[0].landings + 1);
    expect(window!.flights.map((f) => f.uuid)).toEqual(
      [flights[4], flights[5], held].map((f) => f.uuid),
    );
  });

  it("reaches the next flight that reads again a meter the review moves", () => {
    const { s, flights } = flownLine(12, (i) => i >= 5 && i <= 7);
    const held = {
      ...heldAfter(s, flights[4]),
      tachOn: flights[4].tachOn! + TENTH_HOUR,
    };
    s.flights.push(held);
    const review = acceptAsLogged(held);
    expect(replay(s, reviewedFlight(held, review)).kind).toBe("replayed");
    expect(reviewFlight(s, review).flights.map((f) => f.uuid)).toEqual(
      [held, ...flights.slice(5, 9)].map((f) => f.uuid),
    );
    expect(reviewFlight(s, review).aircraft).toEqual(
      reviewInFull(s, review).aircraft,
    );
  });

  it("takes the time source the counter changes give, as the full replay does", () => {
    const { s, flights } = flownLine(12);
    s.aircraft[0] = { ...s.aircraft[0], baselineMeter: "tach" };
    const held = heldAfter(s, flights[4]);
    s.flights.push(held);
    const review = acceptAsLogged(held);
    expect(reviewFlight(s, review).aircraft).toEqual(
      reviewInFull(s, review).aircraft,
    );
    expect(reviewFlight(s, review).aircraft.meter).toBe("tach");
  });

  it("reaches past a later counter change that set the landings it moves", () => {
    const { s, flights } = flownLine(8);
    const changed: Aircraft = {
      ...s.aircraft[0],
      landings: s.aircraft[0].landings + 5,
      counterEvents: [landingsChange(s, flights[7])],
    };
    s.aircraft[0] = changed;
    const held = heldAfter(s, flights[1]);
    s.flights.push(held);
    const review = acceptAsLogged(held);
    const changes = reviewFlight(s, review, loaderWindow(s, review));
    expect(changes.aircraft).toEqual(reviewInFull(s, review).aircraft);
    // The change set the landings, so the held flight's landing before it
    // does not add on; a window settled before the change would add it.
    expect(changes.aircraft.landings).toBe(changed.landings);
  });

  // A change at the flight's own start counts after the flight, so moving
  // the flight later crosses it too.
  it.each([
    ["three hours after its start", 3],
    ["at its start", 0],
  ])(
    "reaches the next landings change when a flight moves across one %s",
    (_, hours) => {
      const { s, flights } = flownLine(8);
      const events = [
        setLandings(s, hoursAfter(flights[4], hours), 100),
        setLandings(s, hoursAfter(flights[6], 3), 200),
      ];
      const stored = { ...s.aircraft[0], counterEvents: events };
      s.aircraft[0] = rebuildFlights(stored, s.flights).aircraft;
      // Moved past the first change, flight 4's landing now counts, until the
      // second change sets the landings again.
      const moved = { ...flights[4], startTime: hoursAfter(flights[4], 6) };
      const review = acceptAsLogged(moved);
      expect(replay(s, moved).kind).toBe("replayed");
      const full = reviewInFull(s, review).aircraft;
      expect(reviewFlight(s, review, loaderWindow(s, review)).aircraft).toEqual(
        full,
      );
      expect(reviewFlight(s, review).aircraft).toEqual(full);
      expect(full.landings).toBe(200 + 1);
    },
  );

  // Characterizes current behaviour: accepted flights sharing an instant are
  // a duplicate the app cannot store. The start index orders them by uuid,
  // which here is neither creation order, so both paths take the highest uuid
  // as the checkpoint and leave the others out, where the full replay
  // refuses the duplicate.
  it("takes the same checkpoint from every flight as from the server's", () => {
    const { s, flights } = flownLine(10);
    const highest = {
      ...flights[4],
      uuid: "ffffffff-0000-4000-8000-000000000004",
    };
    const lowest = {
      ...flights[4],
      uuid: "00000000-0000-4000-0000-000000000004",
    };
    s.flights.splice(5, 0, highest, lowest);
    const held = heldAfter(s, flights[4]);
    s.flights.push(held);
    const review = acceptAsLogged(held);
    const window = loaderWindow(s, review);
    expect(window!.flights).toContain(highest);
    expect(window!.flights).not.toContain(flights[4]);
    expect(window!.flights).not.toContain(lowest);
    const server = reviewFlight(s, review, window);
    const demo = reviewFlight(s, review);
    expect(server.aircraft).toEqual(demo.aircraft);
    expect(server.flights).toEqual(demo.flights);
    expect(server.reviewed).toEqual(demo.reviewed);
  });

  // Characterizes current behaviour: flights 4 and 5 start at one instant,
  // each applied after the one before as the app would apply it, so only
  // flight 5 (the higher uuid) is where flight 6 started. Taking flight 4,
  // the first created, as the checkpoint would not replay to flight 6's start
  // and send the demo to the full replay, which refuses the duplicate, while
  // the server, reading the index, took flight 5 and stored the review.
  it("takes the same checkpoint among differing flights at one instant", () => {
    const { s, flights } = flownLine(10, undefined, (i) => (i === 5 ? 4 : i));
    const held = heldAfter(s, flights[5]);
    s.flights.push(held);
    const review = acceptAsLogged(held);
    const window = loaderWindow(s, review);
    expect(window!.flights).toContain(flights[5]);
    expect(window!.flights).not.toContain(flights[4]);
    const server = outcomeOf(() => reviewFlight(s, review, window));
    const demo = outcomeOf(() => reviewFlight(s, review));
    expect(server.error).toBeUndefined();
    expect(demo.error).toBeUndefined();
    expect(server.value!.aircraft).toEqual(demo.value!.aircraft);
    expect(server.value!.flights).toEqual(demo.value!.flights);
  });
});

describe("the bounded replay needs every flight", () => {
  it("when a counter change does not say what it changed", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[2]);
    s.flights.push(held);
    s.aircraft[0] = { ...s.aircraft[0], counterEvents: [legacyChange(s)] };
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  it("when the checkpoint has no starting readings", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[2]);
    replaceFlight(s, flights[2], { hobbsOff: undefined });
    s.flights.push(held);
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  // A helicopter whose rows were stored before starting readings covered the
  // collective hourmeter: flights 0 and 5 read it, no row holds where it
  // started. The full replay refuses the held flight's lower reading.
  it("when the checkpoint lacks a meter the aircraft carried", () => {
    const { s, flights } = flownLine(8);
    s.aircraft[0] = {
      ...s.aircraft[0],
      helicopter: true,
      baselineCyclicHobbs: COLLECTIVE,
      currentCyclicHobbs: COLLECTIVE + 2 * HOUR,
    };
    replaceFlight(s, flights[0], { cyclicHobbsOn: COLLECTIVE + HOUR });
    replaceFlight(s, flights[5], { cyclicHobbsOn: COLLECTIVE + 2 * HOUR });
    const held = {
      ...heldAfter(s, s.flights[3]),
      cyclicHobbsOn: COLLECTIVE + HOUR / 2,
    };
    s.flights.push(held);
    const review = acceptAsLogged(held);
    expect(replay(s, held)).toEqual({ kind: "full" });
    expect(() => reviewFlight(s, review)).toThrow(
      "Collective hourmeter reading is lower than the current counter.",
    );
  });

  it("when the stored flights do not replay to their starts", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[2]);
    replaceFlight(s, flights[3], { hobbsOff: flights[3].hobbsOff! - HOUR });
    s.flights.push(held);
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  it("when the latest flight does not end on the stored meters", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[4]);
    s.flights.push(held);
    const a = s.aircraft[0];
    s.aircraft[0] = { ...a, currentTach: a.currentTach + HOUR };
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  it("when the latest flight does not end on a count a counter change pinned", () => {
    const { s, flights } = flownLine(8);
    const pinned = landingsChange(s, flights[7]);
    const a = s.aircraft[0];
    s.aircraft[0] = {
      ...a,
      landings: a.landings + 5 + 7,
      counterEvents: [pinned],
    };
    const held = { ...heldAfter(s, flights[6]), landings: 0 };
    s.flights.push(held);
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  it("when the latest flight time names no stored flight", () => {
    const { s, flights } = flownLine(40);
    const held = heldAfter(s, flights[4]);
    s.flights.push(held);
    const a = s.aircraft[0];
    s.aircraft[0] = {
      ...a,
      latestFlightAt: new Date(Date.parse(a.latestFlightAt!) + 1).toISOString(),
    };
    expect(replay(s, held)).toEqual({ kind: "full" });
    expect(loaderWindow(s, acceptAsLogged(held))).toBeUndefined();
  });
});

describe("the bounded replay asks for more", () => {
  it("when the flights given stop short of the latest one", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[2]);
    const latest = latestAccepted(s.flights);
    const outcome = replayFromCheckpoint(
      s.aircraft[0],
      [flights[2], held],
      { ...held, status: "accepted" },
      latest,
    );
    expect(outcome).toEqual({ kind: "more" });
  });
});

describe("a review given a window", () => {
  it("refuses with an internal error when the replay needs every flight", () => {
    const { s, flights } = flownLine(40);
    const held = heldAfter(s, flights[4]);
    const checkpoint = replaceFlight(s, flights[4], { hobbsOff: undefined });
    s.flights.push(held);
    const review = acceptAsLogged(held);
    const window = {
      flights: [checkpoint, held, flights[5]],
      latest: latestAccepted(s.flights),
    };
    expect(() => reviewFlight(s, review, window)).toThrow(
      IncompleteFlightHistory,
    );
    expect(reviewFlight(s, review).aircraft).toEqual(
      reviewInFull(s, review).aircraft,
    );
  });
});

function replay(s: Snapshot, after: Flight): CheckpointReplay {
  return replayFromCheckpoint(
    s.aircraft[0],
    s.flights,
    { ...after, status: "accepted" },
    latestAccepted(s.flights),
  );
}

// An administrator's change that set only the landings.
function setLandings(s: Snapshot, at: string, landings: number) {
  return {
    ...legacyChange(s),
    at,
    landings,
    changed: ["landings" as const],
    previous: { landings: s.aircraft[0].landings },
  };
}

function hoursAfter(flight: Flight, hours: number): string {
  return new Date(Date.parse(flight.startTime) + hours * HOUR_MS).toISOString();
}

// The stored flight as an older release might have left it.
function replaceFlight(s: Snapshot, flight: Flight, change: Partial<Flight>) {
  const replaced = { ...flight, ...change };
  s.flights = s.flights.map((f) => (f.uuid === flight.uuid ? replaced : f));
  return replaced;
}
