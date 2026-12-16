/**
 * Responsibility: The flight log's list of flights: a sortable table, or a
 *   card per flight on a phone, both paged.
 * Layer: UI. Presentation over the flights it is given; no business rules.
 * Dependencies: react, @phosphor-icons/react, src/domain (model, flights,
 *   optionLabels), ./design, ./DataTable, ./statusTone, ./recordDates,
 *   ./FlightFluids, ./FlightRoute, ./GroundingOverride, ./LogbookPhotos.
 */
import type { ReactNode } from "react";
import {
  ArrowRight,
  CheckCircle,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import {
  hours,
  type Aircraft,
  type EngineStart,
  type Flight,
  type Snapshot,
} from "../domain/model";
import { flightStatusLabels } from "../domain/flights";
import { optionLabel } from "../domain/optionLabels";
import { EmptyState, StatusPill, type IconType } from "./design";
import { Pager, SortableTh, type TableView } from "./DataTable";
import { flightTone } from "./statusTone";
import { dateTime } from "./recordDates";
import { FlightFluidSummary } from "./FlightFluids";
import { FlightRoute } from "./FlightRoute";
import {
  GroundingOverrideNote,
  GroundingOverridePill,
} from "./GroundingOverride";
import { LogbookPhotoStrip, type LogbookPhotoTarget } from "./LogbookPhotos";

const FLIGHT_PHOTO_LABEL = "Add a photo of the logbook line";

const FLIGHT_ICONS: Record<Flight["status"], IconType> = {
  accepted: CheckCircle,
  review: WarningCircle,
  rejected: XCircle,
};
const ENGINE_LABELS: Record<EngineStart["engine"], string> = {
  single: "Engine",
  left: "Left",
  right: "Right",
};

/** The flight log's rows and the columns and actions they show. */
export interface FlightLog {
  s: Snapshot;
  /** The page of matching flights shown, in the chosen order. */
  flights: Flight[];
  /** The table's sort and pager over every matching flight. */
  table: TableView<Flight, FlightSortKey>;
  /** Whether the program has any flight, matching or not. */
  anyFlights: boolean;
  /** Each flight's previous accepted or held flight on its aircraft, by start
   * time: oil used is measured from it. */
  previous: Map<string, Flight>;
  columns: Record<
    "engineStarts" | "collective" | "flightTimeLog" | "cycles",
    boolean
  >;
  /** Set for administrators: Correct, or Review for a held flight. */
  correct?: CorrectAction;
}
/** Opens a flight for correction, or for review when it is held. */
export interface CorrectAction {
  disabled: boolean;
  open: (flight: Flight) => void;
}
type FlightProps = { log: FlightLog; flight: Flight };
/** The columns the flight table sorts by. */
export type FlightSortKey =
  "aircraft" | "route" | "pilot" | "hobbs" | "tach" | "landings" | "status";

/**
 * The page of flights: each with its aircraft, date, route, pilot, readings,
 * landings, fuel and oil, logbook photos and status, and Correct or Review
 * for an administrator.
 *
 * @param props.log - The flights and what they show.
 * @param props.phone - Draws a card per flight instead of the table.
 * @returns The list with its pager; or "No flights in this view", telling
 *   the person to try another search, aircraft or status while the program
 *   has flights, and otherwise to log the first one.
 */
export function FlightList({ log, phone }: { log: FlightLog; phone: boolean }) {
  if (!log.flights.length)
    return (
      <EmptyState title="No flights in this view">
        {log.anyFlights
          ? "Try another search, aircraft or status."
          : "Log your first flight to start building the aircraft record."}
      </EmptyState>
    );
  if (!phone) return <FlightTable log={log} />;
  return (
    <div className="ds-rows rec-flight-cards">
      <div key={log.table.motionKey} className="dt-body">
        {log.flights.map((f) => (
          <article className="rec-flight-card" key={f.uuid}>
            <FlightCard log={log} flight={f} />
          </article>
        ))}
      </div>
      <Pager {...log.table.pager} label="Flight pages" />
    </div>
  );
}

function FlightCard({ log, flight: f }: FlightProps) {
  const aircraft = aircraftOf(log.s, f);
  const fluids = !!(f.fuel || f.oil?.length || f.checklistRun);
  return (
    <>
      <FlightCardHead log={log} flight={f} aircraft={aircraft} />
      <FlightFacts log={log} flight={f} aircraft={aircraft} />
      {f.dispatchOverride && (
        <GroundingOverrideNote override={f.dispatchOverride} />
      )}
      {!!f.engineStarts?.length && (
        <div className="rec-card-extra rec-starts">
          <h3>Engine starts</h3>
          <EngineStarts flight={f} />
        </div>
      )}
      {fluids && (
        <div className="rec-card-extra">
          <h3>Fuel / oil / checklist</h3>
          <div className="rec-fluids">
            <FluidSummary log={log} flight={f} aircraft={aircraft} />
          </div>
        </div>
      )}
      <div className="rec-card-extra">
        <h3>Logbook page</h3>
        <LogbookPhotoStrip
          target={photoTarget(f)}
          label={FLIGHT_PHOTO_LABEL}
          compact
        />
      </div>
      <FlightCardActions log={log} flight={f} />
    </>
  );
}

// A card ends in one line of actions. The row hides when empty (records.css):
// a pilot has no Correct.
function FlightCardActions({ log, flight: f }: FlightProps) {
  return (
    <div className="rec-card-actions">
      {log.correct && (
        <CorrectButton flight={f} correct={log.correct} className="button" />
      )}
    </div>
  );
}

function FlightCardHead({
  log,
  flight: f,
  aircraft,
}: FlightProps & { aircraft?: Aircraft }) {
  return (
    <div className="rec-flight-card-head">
      <div>
        <strong>{aircraft?.registration}</strong>
        <span className="rec-when">
          {dateTime(f.startTime)} · {pilotOf(log.s, f)}
        </span>
      </div>
      <FlightStatus flight={f} />
    </div>
  );
}

function FlightFacts({
  log,
  flight: f,
  aircraft,
}: FlightProps & { aircraft?: Aircraft }) {
  const { columns } = log;
  return (
    <dl className="rec-facts">
      <Fact term="Route">
        <Place code={f.origin} /> → <Place code={f.destination} />
      </Fact>
      <Fact term="Type of operation">{f.operation}</Fact>
      <Fact term="Hobbs">{span(f.hobbsOff, f.hobbsOn)}</Fact>
      <Fact term="Tach">{span(f.tachOff, f.tachOn)}</Fact>
      {columns.collective && (
        <Fact term="Collective hourmeter">
          {span(f.cyclicHobbsOff, f.cyclicHobbsOn)}
        </Fact>
      )}
      {columns.flightTimeLog && (
        <Fact term="Flight time log">
          {span(f.flightTimeLogOff, f.flightTimeLogOn)}
        </Fact>
      )}
      <Fact term={columns.cycles ? "Landings / cycles" : "Landings"}>
        <Landings flight={f} aircraft={aircraft} />
      </Fact>
    </dl>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function FlightTable({ log }: { log: FlightLog }) {
  return (
    <section className="ds-rows rec-table-card">
      <div className="rec-table-scroll">
        <table className="rec-table data-table">
          <FlightTableHead log={log} />
          <tbody key={log.table.motionKey} className="dt-body">
            {log.flights.map((f) => (
              <FlightRow key={f.uuid} log={log} flight={f} />
            ))}
          </tbody>
        </table>
      </div>
      <Pager {...log.table.pager} label="Flight pages" />
    </section>
  );
}

function FlightTableHead({ log }: { log: FlightLog }) {
  const { th } = log.table;
  return (
    <thead>
      <tr>
        <SortableTh {...th("aircraft")}>Aircraft · date</SortableTh>
        <SortableTh {...th("route")}>Route · operation</SortableTh>
        <SortableTh {...th("pilot")}>Pilot</SortableTh>
        <ReadingHeadings log={log} />
        {log.columns.engineStarts && <th scope="col">Engine starts</th>}
        <th scope="col" className="rec-wrap">
          Fuel / oil / checklist
        </th>
        <th scope="col">Logbook page</th>
        <SortableTh className={statusClass(log)} {...th("status")}>
          Status
        </SortableTh>
        {log.correct && (
          <th scope="col" className="rec-actions">
            <span className="sr-only">Actions</span>
          </th>
        )}
      </tr>
    </thead>
  );
}

function ReadingHeadings({ log }: { log: FlightLog }) {
  const { columns } = log;
  const { th } = log.table;
  return (
    <>
      <SortableTh numeric {...th("hobbs")}>
        Hobbs
      </SortableTh>
      <SortableTh numeric {...th("tach")}>
        Tach
      </SortableTh>
      {columns.collective && (
        <NumberHeading>Collective hourmeter</NumberHeading>
      )}
      {columns.flightTimeLog && <NumberHeading>Flight time log</NumberHeading>}
      <SortableTh numeric {...th("landings")}>
        {columns.cycles ? "Landings / cycles" : "Landings"}
      </SortableTh>
    </>
  );
}

function NumberHeading({ children }: { children: ReactNode }) {
  return (
    <th scope="col" className="rec-num dt-num">
      {children}
    </th>
  );
}

function FlightRow({ log, flight: f }: FlightProps) {
  const aircraft = aircraftOf(log.s, f);
  return (
    <tr>
      <AircraftCell flight={f} aircraft={aircraft} />
      <RouteCell flight={f} aircraft={aircraft} />
      <td>{pilotOf(log.s, f)}</td>
      <ReadingCells log={log} flight={f} />
      <td className="rec-num dt-num">
        <Landings flight={f} aircraft={aircraft} />
      </td>
      {log.columns.engineStarts && (
        <td className="rec-starts">
          <EngineStarts flight={f} />
        </td>
      )}
      <td className="rec-fluids">
        <FluidSummary log={log} flight={f} aircraft={aircraft} />
      </td>
      <PhotoCell flight={f} />
      <td className={statusClass(log)}>
        <FlightStatus flight={f} />
      </td>
      {log.correct && (
        <td className="rec-actions">
          <CorrectButton
            flight={f}
            correct={log.correct}
            className="button small"
          />
        </td>
      )}
    </tr>
  );
}

function AircraftCell({
  flight: f,
  aircraft,
}: {
  flight: Flight;
  aircraft?: Aircraft;
}) {
  return (
    <td>
      <strong className="rec-reg">{aircraft?.registration}</strong>
      <span className="rec-when">{dateTime(f.startTime)}</span>
      {f.dispatchOverride && (
        <GroundingOverridePill override={f.dispatchOverride} />
      )}
    </td>
  );
}

function PhotoCell({ flight: f }: { flight: Flight }) {
  return (
    <td className="rec-photos">
      <LogbookPhotoStrip
        target={photoTarget(f)}
        label={FLIGHT_PHOTO_LABEL}
        compact
      />
    </td>
  );
}

// Tracking cross-checks accepted flights only: a held or rejected flight
// gets no route.
function RouteCell({
  flight: f,
  aircraft,
}: {
  flight: Flight;
  aircraft?: Aircraft;
}) {
  return (
    <td className="rec-route-cell">
      <span className="rec-route">
        <Place code={f.origin} />
        <ArrowRight size={14} aria-hidden="true" />
        <span className="sr-only">to</span>
        <Place code={f.destination} />
      </span>
      <span className="rec-operation">{f.operation}</span>
      {f.status === "accepted" && aircraft && (
        <FlightRoute
          flight={f}
          registration={aircraft.registration}
          className="button small tracking-route-button"
        />
      )}
    </td>
  );
}

function ReadingCells({ log, flight: f }: FlightProps) {
  return (
    <>
      <td className="rec-num dt-num">
        <Reading start={f.hobbsOff} end={f.hobbsOn} />
      </td>
      <td className="rec-num dt-num">
        <Reading start={f.tachOff} end={f.tachOn} />
      </td>
      {log.columns.collective && (
        <td className="rec-num dt-num">
          <Reading start={f.cyclicHobbsOff} end={f.cyclicHobbsOn} />
        </td>
      )}
      {log.columns.flightTimeLog && (
        <td className="rec-num dt-num">
          <Reading start={f.flightTimeLogOff} end={f.flightTimeLogOn} />
        </td>
      )}
    </>
  );
}

function FluidSummary({
  log,
  flight,
  aircraft,
}: FlightProps & { aircraft?: Aircraft }) {
  return (
    <FlightFluidSummary
      previousFlight={log.previous.get(flight.uuid)}
      flight={flight}
      aircraft={aircraft}
    />
  );
}

function CorrectButton({
  flight,
  correct,
  className,
}: {
  flight: Flight;
  correct: CorrectAction;
  className: string;
}) {
  return (
    <button
      type="button"
      className={className}
      disabled={correct.disabled}
      onClick={() => correct.open(flight)}
    >
      {flight.status === "review" ? "Review" : "Correct"}
    </button>
  );
}

const aircraftOf = (s: Snapshot, f: Flight) =>
  s.aircraft.find((a) => a.uuid === f.aircraftUuid);
/**
 * The pilot's name as the log shows and sorts it.
 *
 * @param s - The snapshot holding the program's members.
 * @param f - The flight.
 * @returns The member's name, or "Unknown pilot" for someone not listed.
 */
export const pilotOf = (s: Snapshot, f: Flight) =>
  s.members.find((m) => m.id === f.pilotId)?.name ?? "Unknown pilot";
/**
 * The logbook photos of a flight, as a target for the photo controls.
 *
 * @param f - The flight, or one just saved.
 * @returns The flight's uuid and aircraft as the photo's link.
 */
export const photoTarget = (f: {
  uuid: string;
  aircraftUuid: string;
}): LogbookPhotoTarget => ({
  aircraftUuid: f.aircraftUuid,
  linkedKind: "flight",
  linkedUuid: f.uuid,
});
// Status (and Correct / Review) stay pinned while the table scrolls.
const statusClass = (log: FlightLog) =>
  log.correct ? "rec-status before-actions" : "rec-status";

function FlightStatus({ flight }: { flight: Flight }) {
  return (
    <StatusPill
      tone={flightTone(flight.status)}
      icon={FLIGHT_ICONS[flight.status]}
    >
      {optionLabel(flightStatusLabels[flight.status])}
    </StatusPill>
  );
}
// Ending reading with its starting reading beneath ("2,342.2 from 2,341.2").
function Reading({ start, end }: { start?: number; end?: number }) {
  if (start === undefined && end === undefined) return <>—</>;
  return (
    <>
      {end === undefined ? "—" : hours(end)}
      {start !== undefined && (
        <>
          {" "}
          <span className="rec-from">from {hours(start)}</span>
        </>
      )}
    </>
  );
}
// Starting → ending reading, for the phone cards.
const span = (start?: number, end?: number) =>
  `${start === undefined ? "—" : hours(start)} → ${end === undefined ? "—" : hours(end)}`;
function Place({ code }: { code: string }) {
  return code ? <>{code}</> : <span className="rec-unset">Unspecified</span>;
}
function Landings({
  flight: f,
  aircraft,
}: {
  flight: Flight;
  aircraft?: Aircraft;
}) {
  return (
    <>
      {f.landings}
      {f.landingSurface
        ? ` ${f.landingSurface === "sea" ? "Sea" : "Land"}`
        : ""}{" "}
      {aircraft?.turbine && <>/ {f.cycles}</>}
    </>
  );
}
function EngineStarts({ flight: f }: { flight: Flight }) {
  if (!f.engineStarts?.length) return <>—</>;
  return (
    <>
      {f.engineStarts.map((start) => (
        <div key={start.engine}>
          {ENGINE_LABELS[start.engine]}:{" "}
          {start.durationSeconds === undefined
            ? "—"
            : `${start.durationSeconds} s`}{" "}
          · max EGT {start.maxEgtC === undefined ? "—" : `${start.maxEgtC} °C`}
        </div>
      ))}
    </>
  );
}
