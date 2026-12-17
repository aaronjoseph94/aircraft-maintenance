/**
 * Responsibility: One aircraft's card on the Aircraft page: identity and
 *   total time, its meter readout, what keeps it from airworthy, and its
 *   actions.
 * Layer: UI. Presentational: no hook and no state; status, setup gaps and
 *   permissions are read from src/domain.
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
// A narrow readout wraps after the slash of "Hobbs / tach", never before a
// lone "h" left on a line of its own.
const NO_BREAK_SPACE = "\u00a0";

/** What the Aircraft page passes to draw one aircraft's card. */
export interface FleetCardProps {
  aircraft: Aircraft;
  /** The user's scoped snapshot: status, setup and permissions read from it. */
  s: Snapshot;
  /** False offline: Add component and Edit aircraft show but are disabled. */
  writable: boolean;
  onEdit: () => void;
  onAddComponent: () => void;
}

/**
 * The aircraft's card: picture, registration, status and total time, every
 * meter in one readout, what keeps it from airworthy, and its actions.
 *
 * @returns A `li` holding an `article` named by the registration. Add
 *   component and Edit aircraft show only with maintenance on this aircraft
 *   (`can`); setup chips only for a program administrator.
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

// A program administrator sees the setup gaps as chips that open the wizard,
// so the reason list leaves them out rather than naming each gap twice. A
// grounded aircraft's reasons are all grounding ones, so the level decides
// the dots' colour.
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

// Each gap opens the wizard at the step that fills it.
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

// Only damaged data has a meter without a reading (the form requires one),
// and this page is where it is repaired, so the card says so, not the page.
function AircraftTotal({ a }: { a: Aircraft }) {
  const seconds = recordedTotalSeconds(a);
  if (seconds === undefined) return <>Not recorded</>;
  return <HoursValue seconds={seconds} />;
}

// A string, not markup, so the card can show it whole as the line's title. No
// program: the screen shows only the program chosen in the account menu.
function aircraftSub(a: Aircraft) {
  return [aircraftType(a), a.serial && `Serial ${a.serial}`, aircraftOptions(a)]
    .filter(Boolean)
    .join(" · ");
}

// A meter or counter is listed only when the aircraft has it.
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

// The adjustment sits on its own line under the meter's name; the hidden
// comma keeps the two apart when read aloud or matched as text.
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
