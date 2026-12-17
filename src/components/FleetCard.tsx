/**
 * Responsibility: Draws one aircraft of the Aircraft page as a card: who it
 *   is, its meters, what needs attention, and the buttons that act on it.
 * Layer: UI. Presentational, with no hook and no state; the rules for status,
 *   setup gaps and who sees a button are called from src/domain.
 * Dependencies: @tanstack/react-router, @phosphor-icons/react, src/domain
 *   (aircraftStatus, aircraftSetup, aircraftType, fleet, model, programs),
 *   ./AircraftCard, ./AircraftPicture, ./AircraftStatus, ./EngineTrends,
 *   ./Manuals, ./OpsList, ./TrackFlightLink, src/styles/screens/fleet.css.
 */
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { PencilSimple, Plus } from "@phosphor-icons/react";
import {
  shownAircraftStatus,
  type ShownAircraftStatus,
} from "../domain/aircraftStatus";
import {
  SETUP_GAPS,
  setupStatus,
  type SetupGap,
} from "../domain/aircraftSetup";
import { aircraftType } from "../domain/aircraftType";
import { operationalStatusLabels } from "../domain/fleet";
import {
  aircraftMeterLabels,
  can,
  hours,
  logsEngineStartsAsCycles,
  recordedTotalSeconds,
  type Aircraft,
  type Snapshot,
} from "../domain/model";
import { programPermission } from "../domain/programs";
import { HoursValue } from "./AircraftCard";
import { AircraftPicture } from "./AircraftPicture";
import {
  AircraftStatusBadge,
  AircraftStatusReasons,
  STATUS_TONE,
} from "./AircraftStatus";
import { AircraftEngineTrends } from "./EngineTrends";
import { AircraftManuals } from "./Manuals";
import { OpsMeters } from "./OpsList";
import { TrackFlightLink } from "./TrackFlightLink";
import "../styles/screens/fleet.css";

const CARD_ART_WIDTH = 128;
const ICON_PX = 18;
// Keeps "h" glued to the tach figure: when the Hobbs / tach value wraps in a
// narrow readout, it breaks at the slash and never strands the unit.
const NO_BREAK_SPACE = "\u00a0";

/** What a card needs from the page that lists it. */
export interface FleetCardProps {
  aircraft: Aircraft;
  /** The user's scoped snapshot, which status, setup and access come from. */
  s: Snapshot;
  /** False while offline: the two editing buttons stay but cannot be used. */
  writable: boolean;
  onEdit: () => void;
  onAddComponent: () => void;
}

/**
 * One aircraft as a card, from its picture and status down to its buttons.
 *
 * @returns A list item holding an article that the registration heading
 *   names. The editing buttons appear only for a user with maintenance on
 *   this aircraft (`can`), and the setup chips only for a program
 *   administrator.
 */
export function FleetCard(props: FleetCardProps) {
  const { aircraft: a, s } = props;
  const status = shownAircraftStatus(s, a.uuid);
  const headingId = `fleet-reg-${a.uuid}`;
  return (
    <li className="fleet-card-item">
      <article className="ds-card fleet-card" aria-labelledby={headingId}>
        <CardHead aircraft={a} status={status} headingId={headingId} />
        <OpsMeters className="fleet-readout" items={aircraftMeters(a)} />
        <CardNotes s={s} aircraft={a} status={status} />
        <CardActions {...props} maintenance={can(s, a.uuid, "maintenance")} />
      </article>
    </li>
  );
}

function CardHead({
  aircraft: a,
  status,
  headingId,
}: {
  aircraft: Aircraft;
  status: ShownAircraftStatus;
  headingId: string;
}) {
  const sub = aircraftSub(a);
  return (
    <header className="fleet-card-head">
      <AircraftPicture
        aircraft={a}
        width={CARD_ART_WIDTH}
        className="fleet-art"
      />
      <div className="fleet-card-id">
        <div className="fleet-card-title">
          <h2 id={headingId}>{a.registration}</h2>
          <AircraftStatusBadge status={status} />
        </div>
        <p className="fleet-card-sub" title={sub}>
          {sub}
        </p>
      </div>
      <p className="fleet-card-total">
        <span className="fleet-card-label">
          Total time<span className="sr-only">: </span>
        </span>
        <strong>
          <AircraftTotal a={a} />
        </strong>
      </p>
    </header>
  );
}

// A program administrator gets each setup gap as a chip into the wizard, so
// the list drops those reasons instead of saying everything twice. Reasons on
// a grounded aircraft are all grounding reasons, so the level alone picks the
// colour of the dots.
function CardNotes({
  s,
  aircraft: a,
  status,
}: {
  s: Snapshot;
  aircraft: Aircraft;
  status: ShownAircraftStatus;
}) {
  const admin = programPermission(s, "admin");
  const gaps = admin ? setupStatus(s, a.uuid).gaps : [];
  const listed = admin ? withoutSetupReasons(status) : status;
  if (!listed.reasons.length && !gaps.length) return null;
  const tone = STATUS_TONE[status.level];
  return (
    <div className={`fleet-card-notes fleet-card-notes-${tone}`}>
      {listed.reasons.length > 0 && (
        <>
          <p className="fleet-card-notes-title">{reasonsTitle(status)}</p>
          <AircraftStatusReasons
            status={listed}
            label={`${a.registration} status reasons`}
          />
        </>
      )}
      <SetupChips aircraft={a} gaps={gaps} />
    </div>
  );
}

// A chip leads straight to the wizard step that supplies the missing data.
function SetupChips({
  aircraft: a,
  gaps,
}: {
  aircraft: Aircraft;
  gaps: SetupGap[];
}) {
  if (!gaps.length) return null;
  return (
    <p className="setup-chips" aria-label={`${a.registration} setup`}>
      <span className="fleet-card-label">Finish setup</span>
      {gaps.map((gap) => (
        <Link
          key={gap}
          className="setup-chip"
          to="/aircraft/setup/$aircraftUuid"
          params={{ aircraftUuid: a.uuid }}
          search={{ step: SETUP_GAPS[gap].step }}
        >
          {SETUP_GAPS[gap].label}
        </Link>
      ))}
    </p>
  );
}

function CardActions({
  aircraft: a,
  writable,
  maintenance,
  onEdit,
  onAddComponent,
}: FleetCardProps & { maintenance: boolean }) {
  return (
    <footer className="ds-card-foot fleet-card-foot">
      <div className="fleet-card-tools">
        <TrackFlightLink aircraftUuid={a.uuid} registration={a.registration} />
        {maintenance && (
          <button
            type="button"
            className="button small"
            disabled={!writable}
            onClick={onAddComponent}
          >
            <Plus size={ICON_PX} aria-hidden="true" /> Add component
          </button>
        )}
        <AircraftManuals aircraftUuid={a.uuid} />
        <AircraftEngineTrends
          aircraftUuid={a.uuid}
          registration={a.registration}
        />
      </div>
      {maintenance && (
        <button
          type="button"
          className="button small"
          disabled={!writable}
          onClick={onEdit}
        >
          <PencilSimple size={ICON_PX} aria-hidden="true" /> Edit aircraft
        </button>
      )}
    </footer>
  );
}

function withoutSetupReasons(status: ShownAircraftStatus): ShownAircraftStatus {
  return {
    ...status,
    reasons: status.reasons.filter((r) => r.kind !== "setup"),
  };
}

function reasonsTitle(status: ShownAircraftStatus) {
  return status.level === "grounded" ? "Why it is grounded" : "Needs attention";
}

// The aircraft form requires a reading, so a meter without one means damaged
// data; the card says "Not recorded" because this page is where it is fixed.
function AircraftTotal({ a }: { a: Aircraft }) {
  const seconds = recordedTotalSeconds(a);
  if (seconds === undefined) return <>Not recorded</>;
  return <HoursValue seconds={seconds} />;
}

// Plain text so the same string can be the line's title when it is clipped.
// It omits the Flight Program: the screen lists only the one chosen in the
// account menu.
function aircraftSub(a: Aircraft) {
  return [aircraftType(a), a.serial && `Serial ${a.serial}`, aircraftOptions(a)]
    .filter(Boolean)
    .join(" · ");
}

// Only meters and counters the aircraft actually has get an entry.
function aircraftMeters(a: Aircraft) {
  const meters: [string, ReactNode][] = [
    ["Total time source", meterSource(a)],
    [
      a.helicopter ? "Run-time hourmeter / tach" : "Hobbs / tach",
      `${hours(a.currentHobbs)} / ${hours(a.currentTach)}${NO_BREAK_SPACE}h`,
    ],
  ];
  if (a.flightTimeLog)
    meters.push(["Flight time log", optionalHours(a.currentFlightTimeLog)]);
  if (a.helicopter && a.currentCyclicHobbs !== undefined)
    meters.push(["Collective hourmeter", `${hours(a.currentCyclicHobbs)} h`]);
  meters.push(countersMeter(a));
  meters.push(["Profile", operationalStatusLabels[a.operationalStatus]]);
  return meters;
}

// The adjustment goes on a line of its own below the meter's name; the
// hidden comma separates the two for screen readers and text matching.
function meterSource(a: Aircraft) {
  return (
    <>
      {aircraftMeterLabels[a.meter]}
      <span className="sr-only">, </span>
      <span className="fleet-readout-note">
        Adjustment {hours(a.adjustmentSeconds)} h
      </span>
    </>
  );
}

function optionalHours(seconds: number | undefined) {
  return seconds === undefined ? "Not recorded" : `${hours(seconds)} h`;
}

function countersMeter(a: Aircraft): [string, string] {
  const counts = a.turbine ? `${a.cycles} / ${a.landings}` : String(a.landings);
  return [countersLabel(a), counts];
}

function countersLabel(a: Aircraft) {
  if (logsEngineStartsAsCycles(a.model)) return "Engine starts / landings";
  return a.turbine ? "Cycles / landings" : "Landings";
}

function aircraftOptions(a: Aircraft) {
  return [
    a.helicopter && "Helicopter",
    a.twin && "Twin",
    a.turbine && "Turbine",
    a.flightTimeLog && "Flight time log",
    a.amphibious && "Amphibious",
  ]
    .filter(Boolean)
    .join(" · ");
}
