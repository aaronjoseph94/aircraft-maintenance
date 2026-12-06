/**
 * Responsibility: A logged flight's route: Show route, and a dialog with the
 *   tracked legs and the logged and tracked times side by side.
 * Layer: UI. React components; the Backend returns the stored route or looks
 *   it up once, and never changes the logged flight.
 * Dependencies: react, src/data/store.ts, src/domain (tracking,
 *   trackingAccess, trackingGeo, trackingProviders, trackingTypes),
 *   ./recordDates, ./ui, src/styles/tracking.css.
 *
 * The flight log and logbook stay the legal record (14 CFR 91.417); the
 * tracked times only cross-check them, and the dialog says so. The route is
 * text, not a map: a basemap's tiles would come from a third party.
 */
import { useState } from "react";
import { useWorkspace } from "../data/store";
import { ROUTE_WINDOW_DAYS } from "../domain/tracking";
import { trackingShown } from "../domain/trackingAccess";
import { routeSummary } from "../domain/trackingGeo";
import { TRACKING_UNAVAILABLE_MESSAGE } from "../domain/trackingProviders";
import type {
  FlightTrack,
  TrackableFlight,
  TrackedLeg,
} from "../domain/trackingTypes";
import { dateTime, TIME_OPTIONS } from "./recordDates";
import { Modal, errorText } from "./ui";
import "../styles/tracking.css";

type RouteView =
  | { state: "closed" }
  | { state: "busy" }
  | { state: "shown"; track: FlightTrack }
  | { state: "failed"; message: string };

const CLOSED: RouteView = { state: "closed" };
const BUSY: RouteView = { state: "busy" };
const NOT_LOGGED = "Not logged";
const NOT_TRACKED = "Not tracked";
const UNKNOWN_AIRPORT = "unknown airport";

/**
 * Show route for a logged flight: it opens a dialog and asks the Backend for
 * the route, the stored copy when there is one. Needs a connection.
 *
 * @param props.flight - The flight's uuid, aircraft, start and airports;
 *   only an accepted flight gets a route, so callers pass no other.
 * @param props.registration - The aircraft's, for the dialog's title.
 * @param props.className - The button's classes; "button" by default.
 * @returns Nothing unless `trackingShown` allows the aircraft. The dialog
 *   shows a refusal verbatim, any other failure as "Tracking is unavailable
 *   right now.", and a flight the provider never saw as "No tracked flight
 *   found."
 */
export function FlightRoute(props: RouteProps) {
  const s = useWorkspace((x) => x.snapshot);
  if (!s || !trackingShown(s, props.flight.aircraftUuid)) return null;
  return <RouteButton {...props} />;
}

interface RouteProps {
  flight: TrackableFlight;
  registration: string;
  className?: string;
}

function RouteButton({
  flight,
  registration,
  className = "button",
}: RouteProps) {
  const { online, connected } = useWorkspace();
  const { view, show, close } = useRouteView(flight.uuid);
  const busy = view.state === "busy";
  const title = `Route · ${registration} · ${dateTime(flight.startTime)}`;
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={`Show route, ${registration} ${dateTime(flight.startTime)}`}
        disabled={busy || !online || !connected}
        onClick={() => void show()}
      >
        Show route
      </button>
      {view.state !== "closed" && (
        // Closing waits for the answer, which would otherwise reopen it.
        <Modal
          wide
          title={title}
          onClose={() => {
            if (!busy) close();
          }}
        >
          <RouteAnswer view={view} flight={flight} />
        </Modal>
      )}
    </>
  );
}

// The dialog's state: the stored or newly looked-up route, or why it failed.
function useRouteView(flightUuid: string) {
  const backend = useWorkspace((x) => x.backend);
  const [view, setView] = useState<RouteView>(CLOSED);
  async function show() {
    setView(BUSY);
    try {
      setView({
        state: "shown",
        track: await backend!.trackingRoute(flightUuid),
      });
    } catch (error) {
      setView({
        state: "failed",
        message: errorText(error, TRACKING_UNAVAILABLE_MESSAGE),
      });
    }
  }
  return { view, show, close: () => setView(CLOSED) };
}

function RouteAnswer({
  view,
  flight,
}: {
  view: RouteView;
  flight: TrackableFlight;
}) {
  if (view.state === "busy") return <p role="status">Looking up the route…</p>;
  if (view.state === "failed") return <p role="alert">{view.message}</p>;
  if (view.state !== "shown") return null;
  return <RouteDetails track={view.track} flight={flight} />;
}

/**
 * The route dialog's body for a stored route: the legs in one line, the
 * logged and tracked times side by side, and each leg.
 *
 * @param props.track - The stored route; `found: false` says the provider
 *   never saw the flight, and otherwise it holds at least one leg.
 * @param props.flight - The logged flight it cross-checks.
 * @returns "No tracked flight found." with when to try again, or the route.
 *   A time the provider did not give reads "Not tracked", an airport
 *   "unknown airport".
 */
export function RouteDetails({
  track,
  flight,
}: {
  track: FlightTrack;
  flight: TrackableFlight;
}) {
  if (!track.found)
    return (
      <div className="tracking-route">
        <p>No tracked flight found.</p>
        <p className="tracking-note">
          Try again tomorrow, up to {ROUTE_WINDOW_DAYS} days after the flight.
        </p>
      </div>
    );
  const { legs } = track;
  return (
    <div className="tracking-route">
      <p className="tracking-route-line">{routeSummary(legs)}</p>
      <TimesTable flight={flight} legs={legs} />
      <p className="tracking-note">
        Logged times are the record; tracked times are a cross-check.
      </p>
      <ol className="tracking-legs">
        {legs.map((leg, i) => (
          <li key={leg.providerFlightId}>{legLine(leg, i)}</li>
        ))}
      </ol>
    </div>
  );
}

// The logged flight has a start time and airports but no arrival time.
function TimesTable({
  flight,
  legs,
}: {
  flight: TrackableFlight;
  legs: TrackedLeg[];
}) {
  const first = legs[0];
  const last = legs[legs.length - 1];
  const rows: [string, string, string][] = [
    ["From", flight.origin || NOT_LOGGED, first.from ?? UNKNOWN_AIRPORT],
    ["Departure", clock(flight.startTime), clock(first.departedAt)],
    ["To", flight.destination || NOT_LOGGED, last.to ?? UNKNOWN_AIRPORT],
    ["Arrival", NOT_LOGGED, clock(last.arrivedAt)],
  ];
  return (
    <table className="tracking-times">
      <caption className="sr-only">Logged and tracked times</caption>
      <thead>
        <tr>
          <th scope="col">
            <span className="sr-only">Times</span>
          </th>
          <th scope="col">Logged</th>
          <th scope="col">Tracked</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, logged, tracked]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{logged}</td>
            <td>{tracked}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function legLine(leg: TrackedLeg, index: number) {
  const from = leg.from ?? UNKNOWN_AIRPORT;
  const to = leg.to ?? UNKNOWN_AIRPORT;
  return `Leg ${index + 1}: ${from} → ${to}, ${clock(leg.departedAt)} to ${clock(leg.arrivedAt)}`;
}

function clock(at: string | undefined) {
  if (at === undefined) return NOT_TRACKED;
  return new Date(at).toLocaleTimeString(undefined, TIME_OPTIONS);
}
