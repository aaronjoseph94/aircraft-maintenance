/**
 * Responsibility: The Flight log screen: log a flight, the search and
 *   filters, the flights, and their figures and weekly charts.
 * Layer: UI. Screen over the workspace snapshot; holds no business rules.
 * Dependencies: react, @phosphor-icons/react, @tanstack/react-router,
 *   src/data (store, historyPages, pendingEntries), src/domain (model,
 *   programs, flights, flightLog, flightFluids, optionLabels, retention),
 *   ./design, ./DataTable, ./HistoryPager, ./AircraftSelect, ./FlightForm,
 *   ./FlightLogList, ./FlightLogCharts, ./FlightSession, ./FlightLogImport,
 *   ./LogbookPhotos, ./PaperCheck.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ArrowsClockwise, Plus } from "@phosphor-icons/react";
import { useWorkspace, type Workspace } from "../data/store";
import {
  HistoryRecordsContext,
  useHistoryPages,
  withHistory,
} from "../data/historyPages";
import { ownEntries } from "../data/pendingEntries";
import { can, type Flight, type Snapshot } from "../domain/model";
import { programPermission } from "../domain/programs";
import { flightStatusLabels } from "../domain/flights";
import { previousFlights } from "../domain/flightFluids";
import {
  flightLogRows,
  type FlightLogFilters,
  type FlightStatusFilter,
} from "../domain/flightLog";
import { optionLabel } from "../domain/optionLabels";
import { historyWindowMonths } from "../domain/retention";
import {
  Dialog,
  PageHeader,
  SearchField,
  Segmented,
  Toolbar,
  useBreakpoint,
} from "./design";
import { useTableView, type TableSorts } from "./DataTable";
import { HistoryPager, windowSummary } from "./HistoryPager";
import { AircraftSelect } from "./AircraftSelect";
import { FlightForm } from "./FlightForm";
import {
  FlightList,
  photoTarget,
  pilotOf,
  type CorrectAction,
  type FlightLog,
  type FlightSortKey,
} from "./FlightLogList";
import { FlightLogCharts, FlightLogSummary } from "./FlightLogCharts";
import { FlightSessions } from "./FlightSession";
import { FlightLogImportButton } from "./FlightLogImport";
import { LogbookPhotoPrompt, type LogbookPhotoTarget } from "./LogbookPhotos";
import { PaperCheckButton } from "./PaperCheck";
import "../styles/screens/records.css";

const NO_FLIGHT_FILTERS: FlightLogFilters = {
  search: "",
  aircraftUuid: "",
  status: "all",
};
const FLIGHT_FILTERS: { value: FlightStatusFilter; label: string }[] = [
  { value: "all", label: "All flights" },
  { value: "accepted", label: "Accepted" },
  { value: "review", label: "Needs review" },
  { value: "rejected", label: "Rejected" },
];
type FlightLogView = ReturnType<typeof useFlightLogView>;
type QueuedEntry = Workspace["queue"][number];

/**
 * The flight log: Start flight and Log a completed flight in the header
 * (for a person who may fly an aircraft), any flight in progress under it,
 * then the program's flights, newest first, narrowed by a search, an aircraft
 * and a status, with a link to the Sync center while the user's flights wait
 * on this device.
 *
 * @returns Summary figures, then the flights, 10 a page: stacked rows on a
 *   phone, otherwise a sortable table followed by two weekly charts (Hobbs
 *   hours and count); a filter or sort change returns to page 1.
 *   Load older adds the flights the workspace's window leaves out, filtered
 *   by aircraft and status on the server (H2). The search, figures, charts
 *   and status counts (by search and aircraft) cover the flights loaded, as a
 *   line under the search says. Collective, flight time log, cycles and
 *   engine start readings show only when an aircraft or a matching flight has
 *   them. Each flight shows its logbook photos and, with flight permission,
 *   the control to add one; a flight just saved is offered one at the top.
 *   Administrators correct a flight, or review a held one, while connected.
 */
export function Flights() {
  const { snapshot: s, queue, online, connected } = useWorkspace();
  const [modal, setModal] = useState<"new" | Flight | null>(null),
    [saved, setSaved] = useState<LogbookPhotoTarget | null>(null);
  useWarmSyncCenter();
  const view = useFlightLogView(s!);
  const log = flightLog(view.s, view, {
    disabled: !online || !connected,
    open: setModal,
  });
  const offerPhoto = (f: { uuid: string; aircraftUuid: string }) =>
    setSaved(photoTarget(f));
  return (
    <HistoryRecordsContext.Provider value={view.s}>
      <FlightLogTop
        s={s!}
        onNew={() => setModal("new")}
        onFlightSaved={offerPhoto}
      />
      {saved && (
        <LogbookPhotoPrompt target={saved} onDismiss={() => setSaved(null)} />
      )}
      <FlightLogSummary flights={view.rows.flights} />
      <FlightToolbar
        s={s!}
        pending={pendingFlightCount(s!, queue)}
        view={view}
      />
      <FlightLogBody view={view} log={log} />
      {modal && (
        <FlightDialog
          modal={modal}
          onSaved={offerPhoto}
          onClose={() => setModal(null)}
        />
      )}
    </HistoryRecordsContext.Provider>
  );
}

// The Sync center is its own chunk, so a pilot who logs a flight offline soon
// after the first load would find the chip that leads to it dead until the
// service worker has cached every chunk. Fetching it with the log keeps it
// open then, as it was when both screens shared a file.
function useWarmSyncCenter() {
  useEffect(() => {
    // A failed warm-up changes nothing: the route fetches the chunk again.
    void import("./Records").catch(() => undefined);
  }, []);
}

// Load older stays under the pager on every page, so the flights the
// workspace leaves out are always one press away. The charts summarise the
// list, so they follow it rather than push the flights below the fold.
function FlightLogBody({ view, log }: { view: FlightLogView; log: FlightLog }) {
  const phone = useBreakpoint() === "phone";
  return (
    <>
      {!!view.filters.search && <SearchScope view={view} />}
      <FlightList log={log} phone={phone} />
      <HistoryPager
        pages={view.older}
        summary={windowSummary("flights", view.olderCount, "flight")}
      />
      {!phone && <FlightLogCharts flights={view.rows.flights} />}
    </>
  );
}

// Changing a filter starts the list again at its first page, and the
// aircraft and status choose the older flights the server pages (H2).
function useFlightLogView(workspace: Snapshot) {
  const [filters, setFilters] = useState(NO_FLIGHT_FILTERS);
  const pages = useHistoryPages({
    kind: "flights",
    aircraftUuid: filters.aircraftUuid || undefined,
    status: filters.status === "all" ? undefined : filters.status,
  });
  const s = useMemo(
    () => withHistory(workspace, { ...pages.records, members: pages.members }),
    [workspace, pages.records, pages.members],
  );
  const rows = flightLogRows(s, filters);
  const sorts = useMemo(() => flightSorts(s), [s]);
  const table = useTableView(rows.flights, sorts, {
    resetKey: [filters.search, filters.aircraftUuid, filters.status].join("|"),
  });
  return {
    s,
    filters,
    rows,
    table,
    older: pages,
    olderCount: s.flights.length - workspace.flights.length,
    change: (patch: Partial<FlightLogFilters>) =>
      setFilters({ ...filters, ...patch }),
  };
}

// "Aircraft · date" orders by registration and then by start time, as the
// heading reads; with one aircraft chosen that is a sort by date.
function flightSorts(s: Snapshot): TableSorts<Flight, FlightSortKey> {
  const registration = (f: Flight) =>
    s.aircraft.find((a) => a.uuid === f.aircraftUuid)?.registration ?? "";
  return {
    aircraft: {
      type: "custom",
      compare: (a, b) =>
        registration(a).localeCompare(registration(b)) ||
        a.startTime.localeCompare(b.startTime),
    },
    route: { type: "text", value: (f) => `${f.origin} ${f.destination}` },
    pilot: { type: "text", value: (f) => pilotOf(s, f) },
    hobbs: { type: "number", value: (f) => f.hobbsOn },
    tach: { type: "number", value: (f) => f.tachOn },
    landings: { type: "number", value: (f) => f.landings },
    status: {
      type: "text",
      value: (f) => optionLabel(flightStatusLabels[f.status]),
    },
  };
}

// Columns follow every matching flight, so they stay put from page to page.
function flightLog(
  s: Snapshot,
  view: FlightLogView,
  correct: CorrectAction,
): FlightLog {
  const { flights } = view.rows;
  return {
    s,
    flights: view.table.rows,
    table: view.table,
    anyFlights: s.flights.length > 0,
    previous: previousFlights(s.flights),
    columns: {
      engineStarts: flights.some((f) => f.engineStarts?.length),
      collective:
        s.aircraft.some((a) => a.helicopter) ||
        flights.some((f) => f.cyclicHobbsOn !== undefined),
      flightTimeLog:
        s.aircraft.some((a) => a.flightTimeLog) ||
        flights.some((f) => f.flightTimeLogOn !== undefined),
      cycles: s.aircraft.some((a) => a.turbine),
    },
    correct: programPermission(s, "admin") ? correct : undefined,
  };
}

function pendingFlightCount(s: Snapshot, queue: QueuedEntry[]) {
  return ownEntries(queue, s.user.id).filter(
    (q) =>
      q.operation.programUuid === s.activeProgramUuid &&
      q.operation.kind === "flight",
  ).length;
}

// The header carries Start flight, and any flight in progress follows it.
function FlightLogTop({
  s,
  onNew,
  onFlightSaved,
}: {
  s: Snapshot;
  onNew: () => void;
  onFlightSaved: (flight: { uuid: string; aircraftUuid: string }) => void;
}) {
  return (
    <FlightSessions onFlightSaved={onFlightSaved}>
      {({ start, inFlight }) => (
        <>
          <FlightLogHeader s={s} start={start} onNew={onNew} />
          {inFlight}
        </>
      )}
    </FlightSessions>
  );
}

// Start flight and Log a completed flight show only to a person who may fly
// an aircraft here; the server refuses anyone else's flight either way.
function FlightLogHeader({
  s,
  start,
  onNew,
}: {
  s: Snapshot;
  start: ReactNode;
  onNew: () => void;
}) {
  const flies = s.aircraft.some((a) => can(s, a.uuid, "flight"));
  return (
    <PageHeader
      eyebrow="FLIGHT OPERATIONS"
      title="Flight"
      accent="log"
      description="Every flight recorded. Every change accounted for."
      actions={
        <>
          <PaperCheckButton state={s} />
          {flies && <FlightLogImportButton />}
          {start}
          {flies && (
            <button type="button" className="button primary" onClick={onNew}>
              <Plus size={18} aria-hidden="true" /> Log a completed flight
            </button>
          )}
        </>
      }
    />
  );
}

function FlightToolbar({
  s,
  pending,
  view,
}: {
  s: Snapshot;
  pending: number;
  view: FlightLogView;
}) {
  const { filters, change } = view;
  return (
    <Toolbar
      className="rec-toolbar"
      end={
        <>
          <FlightStatusSegments
            value={filters.status}
            counts={view.rows.counts}
            onChange={(status) => change({ status })}
          />
          {!!pending && <PendingFlightsLink count={pending} />}
        </>
      }
    >
      <SearchField
        className="rec-search"
        label="Search flights"
        placeholder="Aircraft, pilot, route, remarks or date"
        value={filters.search}
        onChange={(search) => change({ search })}
      />
      <AircraftSelect
        s={s}
        allLabel="All aircraft"
        value={filters.aircraftUuid}
        onChange={(aircraftUuid) => change({ aircraftUuid })}
      />
    </Toolbar>
  );
}

function FlightStatusSegments({
  value,
  counts,
  onChange,
}: {
  value: FlightStatusFilter;
  counts: FlightLogView["rows"]["counts"];
  onChange: (status: FlightStatusFilter) => void;
}) {
  return (
    <Segmented
      label="Flight status"
      value={value}
      onChange={(status) => onChange(status as FlightStatusFilter)}
      options={FLIGHT_FILTERS.map((o) => ({
        ...o,
        count: counts[o.value] || undefined,
      }))}
    />
  );
}

// H2: the server filters older flights by aircraft and status, but the
// search reads only the flights this screen has loaded.
function SearchScope({ view }: { view: FlightLogView }) {
  const months = historyWindowMonths("flights");
  const older = view.olderCount ? ` and ${view.olderCount} older` : "";
  return (
    <p className="rec-search-scope muted">
      Searches the last {months} months{older}. Load older for more.
    </p>
  );
}

function PendingFlightsLink({ count }: { count: number }) {
  return (
    <Link to="/sync" className="rec-sync-chip">
      <ArrowsClockwise size={16} aria-hidden="true" />
      {count} flight {count === 1 ? "entry" : "entries"} awaiting sync
      <span className="rec-sync-chip-link">
        Sync center <ArrowRight size={14} aria-hidden="true" />
      </span>
    </Link>
  );
}

function FlightDialog({
  modal,
  onSaved,
  onClose,
}: {
  modal: "new" | Flight;
  onSaved: (flight: { uuid: string; aircraftUuid: string }) => void;
  onClose: () => void;
}) {
  const isNew = modal === "new";
  return (
    <Dialog
      className="rec-dialog"
      title={isNew ? "Log a flight" : "Review flight record"}
      subtitle={isNew ? "Saved on this device first, then synced." : undefined}
      dismissOnScrim={false}
      onClose={onClose}
    >
      <FlightForm
        initial={isNew ? undefined : modal}
        onSaved={onSaved}
        onDone={onClose}
        onCancel={onClose}
      />
    </Dialog>
  );
}
