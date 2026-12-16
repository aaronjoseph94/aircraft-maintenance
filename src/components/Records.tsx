/**
 * Responsibility: The flight log, Sync center and change history screens.
 * Layer: UI. Screens over the workspace snapshot; holds no business rules.
 * Dependencies: src/data (store, auditHistory, historyPages, pendingEntries,
 *   logbookPhotos), src/domain (model, programs, flights, flightLog,
 *   flightFluids, auditHistory, optionLabels, retention), ./design,
 *   ./statusTone, ./DataTable, ./HistoryPager, ./ui, ./recordDates,
 *   ./AuditValues, ./Discrepancies (the report dialog), ./FlightRoute,
 *   ./StrandedWork (work from an earlier server), ./GroundingOverride,
 *   ./AircraftSelect, and the flight, logbook photo, paper check, chart,
 *   summary and records package components.
 */
import "../styles/screens/records.css";
import { ReportDialog } from "./Discrepancies";
import { StrandedWorkSection } from "./StrandedWork";
import { dateTime, shortDate, TIME_OPTIONS } from "./recordDates";
import { WeeklySummary } from "./AuditSummary";
import { AuditValues } from "./AuditValues";
import { programPermission } from "../domain/programs";
import { optionLabel } from "../domain/optionLabels";
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Airplane,
  AirplaneTakeoff,
  AirplaneTilt,
  ArrowRight,
  ArrowsClockwise,
  Books,
  Buildings,
  Camera,
  CheckCircle,
  ClipboardText,
  ClockCounterClockwise,
  CurrencyCircleDollar,
  DownloadSimple,
  Fan,
  ListChecks,
  ListMagnifyingGlass,
  MapPin,
  PencilSimple,
  Plus,
  Stack,
  UserPlus,
  Users,
  Warning,
  WifiSlash,
} from "@phosphor-icons/react";
import { useWorkspace, type Workspace } from "../data/store";
import { useAuditHistory } from "../data/auditHistory";
import {
  HistoryRecordsContext,
  useHistoryPages,
  withHistory,
} from "../data/historyPages";
import { ownEntries, pendingEntriesFile } from "../data/pendingEntries";
import {
  ownPendingPhotos,
  type PendingLogbookPhoto,
} from "../data/logbookPhotos";
import { previousFlights } from "../domain/flightFluids";
import { auditEntryTitle } from "../domain/auditHistory";
import { flightStatusLabels } from "../domain/flights";
import {
  flightLogRows,
  type FlightLogFilters,
  type FlightStatusFilter,
} from "../domain/flightLog";
import {
  CHANGE_HISTORY_SUMMARY,
  changeHistoryPages,
  HistoryPager,
  windowSummary,
} from "./HistoryPager";
import { historyWindowMonths } from "../domain/retention";
import { ExportRecordsPackage } from "./ExportRecordsPackage";
import {
  can,
  type AuditEntry,
  type Flight,
  type Snapshot,
} from "../domain/model";
import { download } from "./ui";
import {
  Dialog,
  EmptyState,
  ListCard,
  ListRow,
  NoticeBar,
  PageHeader,
  SearchField,
  Segmented,
  StatTile,
  StatsStrip,
  StatusPill,
  Toolbar,
  useBreakpoint,
  type IconType,
  type Tone,
} from "./design";
import { FlightForm } from "./FlightForm";
import {
  Pager,
  usePagedList,
  useTableView,
  type TableSorts,
} from "./DataTable";
import { FlightLogCharts, FlightLogSummary } from "./FlightLogCharts";
import { FlightSessions } from "./FlightSession";
import { FlightLogImportButton } from "./FlightLogImport";
import {
  LogbookPhotoPrompt,
  PendingThumbnail,
  type LogbookPhotoTarget,
} from "./LogbookPhotos";
import { PaperCheckButton } from "./PaperCheck";
import {
  FlightList,
  pilotOf,
  type CorrectAction,
  type FlightLog,
  type FlightSortKey,
} from "./FlightLogList";
import { AircraftSelect } from "./AircraftSelect";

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
// The audit icon follows the record type before the first dot
// ("flight.reviewed" → flight): an unknown type gets the edit icon, or the
// history icon when the action has no verb.
const AUDIT_ICONS: Record<string, IconType> = {
  flight: AirplaneTilt,
  plan: AirplaneTakeoff,
  discrepancy: Warning,
  aircraft: Airplane,
  inspection: ListMagnifyingGlass,
  component: Fan,
  stock: Stack,
  inventory: Stack,
  manual: Books,
  program: Buildings,
  user: UserPlus,
  group: Users,
  checklist: ListChecks,
  address: MapPin,
  record: ClipboardText,
  budget: CurrencyCircleDollar,
  labor: CurrencyCircleDollar,
};

type FlightLogView = ReturnType<typeof useFlightLogView>;
type QueuedEntry = Workspace["queue"][number];

/**
 * The flight log: the program's flights, newest first, narrowed by a search,
 * an aircraft and a status, with a link to the Sync center while the user's
 * flights wait on this device.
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
  const view = useFlightLogView(s!);
  const log = flightLog(view.s, view, {
    disabled: !online || !connected,
    open: setModal,
  });
  const offerPhoto = (f: { uuid: string; aircraftUuid: string }) =>
    setSaved({
      aircraftUuid: f.aircraftUuid,
      linkedKind: "flight",
      linkedUuid: f.uuid,
    });
  return (
    <HistoryRecordsContext.Provider value={view.s}>
      <FlightLogHeader s={s!} onNew={() => setModal("new")} />
      {saved && (
        <LogbookPhotoPrompt target={saved} onDismiss={() => setSaved(null)} />
      )}
      <FlightSessions onFlightSaved={offerPhoto} />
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

function FlightLogHeader({ s, onNew }: { s: Snapshot; onNew: () => void }) {
  return (
    <PageHeader
      eyebrow="FLIGHT OPERATIONS"
      title="Flight"
      accent="log"
      description="Every flight recorded. Every change accounted for."
      actions={
        <>
          <PaperCheckButton state={s} />
          {s.aircraft.some((a) => can(s, a.uuid, "flight")) && (
            <>
              <FlightLogImportButton />
              <button type="button" className="button primary" onClick={onNew}>
                <Plus size={18} aria-hidden="true" /> Log a completed flight
              </button>
            </>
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

/**
 * The Sync center: the signed-in user's entries waiting on this device until
 * the server acknowledges them; entries needing attention first, all of them,
 * then the waiting ones oldest first, 10 a page.
 *
 * @returns The entries with their errors, and Export and Sync now; syncing
 *   needs a connection, and an entry from another program syncs only from
 *   that program. Discarding a failed entry asks to confirm; if it fails,
 *   the workspace error reads "Could not discard the entry. Try again."
 *   Below them, any work an earlier server left on the device.
 */
export function SyncCenter() {
  const {
    snapshot: s,
    queue,
    pendingPhotos,
    online,
    connected,
  } = useWorkspace();
  const [editing, setEditing] = useState<QueuedEntry | null>(null);
  const own = ownEntries(queue, s!.user.id);
  const photos = ownPendingPhotos(pendingPhotos, s!.user.id);
  const live = online && connected;
  return (
    <>
      <PageHeader
        eyebrow="DEVICE"
        title="Sync"
        accent="center"
        description="Entries recorded on this device wait here until the server acknowledges them."
        actions={<SyncActions own={own} live={live} />}
      />
      <SyncStats s={s!} own={own} photos={photos} />
      <SyncList
        s={s!}
        own={own}
        photos={photos}
        live={live}
        onEdit={setEditing}
      />
      <StrandedWorkSection />
      {editing && (
        <RetryDialog s={s!} entry={editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

// Entries needing attention are listed first and never paged: a failed record
// must stay in sight. Only the entries still waiting their turn are paged.
function SyncList({
  s,
  own,
  photos,
  live,
  onEdit,
}: {
  s: Snapshot;
  own: QueuedEntry[];
  photos: PendingLogbookPhoto[];
  live: boolean;
  onEdit: (entry: QueuedEntry) => void;
}) {
  const { queue } = useWorkspace();
  const rows = syncRows(s, queue, own, photos);
  const waiting = usePagedList(rows.filter((row) => !row.attention));
  const renderRow = (row: SyncRow) =>
    row.kind === "entry" ? (
      <QueuedEntryRow
        key={row.entry.operation.uuid}
        s={s}
        entry={row.entry}
        onEdit={() => onEdit(row.entry)}
      />
    ) : (
      <PendingPhotoRow key={row.photo.key} s={s} photo={row.photo} />
    );
  return (
    <ListCard className="rec-list-card">
      <SyncListHead s={s} count={rows.length} live={live} />
      {rows.filter((row) => row.attention).map(renderRow)}
      {waiting.items.map(renderRow)}
      <Pager {...waiting.pager} label="Waiting entries" />
      {!rows.length && <AllSynced />}
    </ListCard>
  );
}

function AllSynced() {
  return (
    <EmptyState title="Everything is synchronized">
      There are no pending entries for this account.
    </EmptyState>
  );
}

type SyncRow =
  | { kind: "entry"; entry: QueuedEntry; attention: boolean }
  | { kind: "photo"; photo: PendingLogbookPhoto; attention: boolean };

function syncRows(
  s: Snapshot,
  queue: QueuedEntry[],
  own: QueuedEntry[],
  photos: PendingLogbookPhoto[],
): SyncRow[] {
  return [
    ...own.map((entry) => ({
      kind: "entry" as const,
      entry,
      attention: !!entry.error,
    })),
    ...photos.map((photo) => ({
      kind: "photo" as const,
      photo,
      attention: !!photo.error || isOrphanPhoto(s, queue, photo),
    })),
  ];
}

// Edit and retry: the failed entry's form, prefilled, saving a new entry in
// its place. A flight starts from the aircraft's readings as they are now.
function RetryDialog({
  s,
  entry,
  onClose,
}: {
  s: Snapshot;
  entry: QueuedEntry;
  onClose: () => void;
}) {
  const op = entry.operation;
  if (op.kind === "discrepancy")
    return (
      <ReportDialog
        aircraft={s.aircraft.filter((a) => can(s, a.uuid, "discrepancy"))}
        initial={op}
        replaces={op.uuid}
        onClose={onClose}
      />
    );
  return (
    <Dialog
      className="rec-dialog"
      title="Edit and retry flight"
      subtitle="Saved as a new entry in place of the failed one."
      dismissOnScrim={false}
      onClose={onClose}
    >
      <FlightForm
        aircraftUuid={op.input.aircraftUuid}
        prefill={op.input}
        dispatchOverrideReason={op.dispatchOverrideReason}
        replaces={op.uuid}
        onDone={onClose}
        onCancel={onClose}
      />
    </Dialog>
  );
}

function SyncActions({ own, live }: { own: QueuedEntry[]; live: boolean }) {
  const { snapshot: s, queue, syncing, flush } = useWorkspace();
  return (
    <>
      {!!own.length && (
        <button
          type="button"
          className="button"
          onClick={() => {
            const file = pendingEntriesFile(queue, s!.user.id);
            download(file.name, file.text);
          }}
        >
          <DownloadSimple size={18} aria-hidden="true" /> Export pending entries
        </button>
      )}
      <button
        type="button"
        className="button primary"
        disabled={!live || syncing}
        onClick={() => void flush(true)}
      >
        <ArrowsClockwise
          size={18}
          className={syncing ? "spin" : undefined}
          aria-hidden="true"
        />{" "}
        Sync now
      </button>
    </>
  );
}

function SyncStats({
  s,
  own,
  photos,
}: {
  s: Snapshot;
  own: QueuedEntry[];
  photos: PendingLogbookPhoto[];
}) {
  const synced = new Date(s.syncedAt);
  const failed = [...own, ...photos].filter((q) => q.error).length;
  return (
    <StatsStrip className="rec-sync-stats">
      <StatTile label="Pending upload" value={own.length + photos.length} />
      <StatTile label="Needs attention" value={failed} />
      <StatTile
        label="Last snapshot"
        value={
          <>
            {synced.toLocaleTimeString(undefined, TIME_OPTIONS)}
            <span className="rec-stat-date">{shortDate(s.syncedAt)}</span>
          </>
        }
      />
    </StatsStrip>
  );
}

function SyncListHead({
  s,
  count,
  live,
}: {
  s: Snapshot;
  count: number;
  live: boolean;
}) {
  return (
    <>
      <div className="rec-list-head">
        <h2>
          {count} pending {count === 1 ? "entry" : "entries"}
        </h2>
        <StatusPill tone={live ? "good" : "warn"}>
          {live ? "Connected" : "Offline / reconnecting"}
        </StatusPill>
      </div>
      <p className="rec-list-note">
        Last snapshot: {new Date(s.syncedAt).toLocaleString()}. Conflicting
        flights are sent to administrator review and excluded from totals.
      </p>
    </>
  );
}

function QueuedEntryRow({
  s,
  entry: q,
  onEdit,
}: {
  s: Snapshot;
  entry: QueuedEntry;
  onEdit: () => void;
}) {
  const op = q.operation;
  return (
    <div className="rec-entry">
      <ListRow
        icon={op.kind === "flight" ? AirplaneTakeoff : Warning}
        tone={q.error ? "danger" : "warn"}
        title={entryTitle(s, op)}
        sub={entrySummary(op)}
        meta={dateTime(q.queuedAt)}
        badge={
          <StatusPill tone={q.error ? "danger" : "warn"}>
            {q.error ? "Needs attention" : "Awaiting sync"}
          </StatusPill>
        }
        action={
          q.error && (
            <span className="rec-entry-actions">
              <EditRetryButton onClick={onEdit} />
              <DiscardButton uuid={op.uuid} />
            </span>
          )
        }
      />
      <QueuedEntryDetails s={s} entry={q} />
    </div>
  );
}

function entryTitle(s: Snapshot, op: QueuedEntry["operation"]) {
  const uuid = op.kind === "flight" ? op.input.aircraftUuid : op.aircraftUuid;
  return (
    <>
      {op.kind === "flight" ? "Flight" : "Discrepancy"} ·{" "}
      {s.aircraft.find((a) => a.uuid === uuid)?.registration ?? uuid} ·{" "}
      {programName(s, op.programUuid)}
    </>
  );
}

function entrySummary(op: QueuedEntry["operation"]) {
  if (op.kind !== "flight") return op.description;
  const { origin, destination, startTime } = op.input;
  return `${origin || "—"} → ${destination || "—"} · ${dateTime(startTime)}`;
}

const programName = (s: Snapshot, uuid?: string) =>
  uuid
    ? (s.programs?.find((p) => p.uuid === uuid)?.name ?? "another program")
    : "Unassigned records";

function QueuedEntryDetails({
  s,
  entry: q,
}: {
  s: Snapshot;
  entry: QueuedEntry;
}) {
  const op = q.operation;
  return (
    <div className="rec-entry-extra">
      {op.programUuid !== s.activeProgramUuid && (
        <p>Switch to {programName(s, op.programUuid)} to sync this entry.</p>
      )}
      {q.error && (
        <p role="alert" className="error">
          {q.error}
        </p>
      )}
      <details>
        <summary>View saved entry</summary>
        <pre>{JSON.stringify(op, null, 2)}</pre>
      </details>
    </div>
  );
}

// A photo waits for its flight to reach the server; one whose flight is on
// neither this device nor the server can only be discarded.
function PendingPhotoRow({
  s,
  photo,
}: {
  s: Snapshot;
  photo: PendingLogbookPhoto;
}) {
  const { queue } = useWorkspace();
  const orphan = isOrphanPhoto(s, queue, photo);
  const record = photo.linkedKind === "flight" ? "flight" : "work order";
  const registration =
    s.aircraft.find((a) => a.uuid === photo.aircraftUuid)?.registration ??
    photo.aircraftUuid;
  return (
    <div className="rec-entry">
      <ListRow
        icon={Camera}
        tone={photo.error || orphan ? "danger" : "warn"}
        title={
          <>
            Logbook photo · {registration} · {programName(s, photo.programUuid)}
          </>
        }
        sub={`${photo.name} · for a ${record}`}
        meta={dateTime(photo.queuedAt)}
        badge={
          <StatusPill tone={photo.error || orphan ? "danger" : "warn"}>
            {photo.error ? "Needs attention" : "Photo waiting"}
          </StatusPill>
        }
        action={
          (photo.error || orphan) && <DiscardPhotoButton photoKey={photo.key} />
        }
      />
      <PendingPhotoNotes photo={photo} orphan={orphan} record={record} />
    </div>
  );
}

function isOrphanPhoto(
  s: Snapshot,
  queue: QueuedEntry[],
  photo: PendingLogbookPhoto,
) {
  const queued = queue.some((q) => q.operation.uuid === photo.linkedUuid);
  const synced =
    s.flights.some((f) => f.uuid === photo.linkedUuid) ||
    (s.workOrders ?? []).some((w) => w.uuid === photo.linkedUuid);
  return !photo.olderRecord && !queued && !synced;
}

function DiscardPhotoButton({ photoKey }: { photoKey: string }) {
  const { syncing, discardPhoto } = useWorkspace();
  return (
    <button
      type="button"
      className="button small"
      disabled={syncing}
      onClick={() => discardPhotoEntry(photoKey, discardPhoto)}
    >
      Discard photo
    </button>
  );
}

function PendingPhotoNotes({
  photo,
  orphan,
  record,
}: {
  photo: PendingLogbookPhoto;
  orphan: boolean;
  record: string;
}) {
  return (
    <div className="rec-entry-extra">
      <PendingThumbnail photo={photo} />
      {photo.error && (
        <p role="alert" className="error">
          {photo.error}
        </p>
      )}
      {!photo.error && !orphan && (
        <p>
          {photo.olderRecord
            ? "Uploads when connected."
            : `Uploads once its ${record} has synced.`}
        </p>
      )}
      {orphan && (
        <p>
          Its {record} is not on this device or the server, so the photo cannot
          be filed.
        </p>
      )}
    </div>
  );
}

function discardPhotoEntry(key: string, discard: Workspace["discardPhoto"]) {
  if (
    !confirm(
      "Discard this photo from this device? It has not reached the server and cannot be recovered.",
    )
  )
    return;
  discard(key).catch(() =>
    useWorkspace.setState({ error: "Could not discard the photo. Try again." }),
  );
}

function EditRetryButton({ onClick }: { onClick: () => void }) {
  const { syncing } = useWorkspace();
  return (
    <button
      type="button"
      className="button small primary"
      disabled={syncing}
      onClick={onClick}
    >
      Edit and retry
    </button>
  );
}

function DiscardButton({ uuid }: { uuid: string }) {
  const { syncing, discard } = useWorkspace();
  return (
    <button
      type="button"
      className="button small"
      disabled={syncing}
      onClick={() => discardEntry(uuid, discard)}
    >
      Discard entry
    </button>
  );
}

function discardEntry(uuid: string, discard: Workspace["discard"]) {
  if (
    !confirm(
      "Discard this failed entry from this device? It has not reached the server and cannot be recovered. Export pending entries first if you need a copy.",
    )
  )
    return;
  // The entry stays queued, so saying so lets the user try again.
  discard(uuid).catch(() =>
    useWorkspace.setState({
      error: "Could not discard the entry. Try again.",
    }),
  );
}

/**
 * The program's append-only change history, newest first, for all records or
 * one aircraft, loaded a page at a time; Flight Program administrators also
 * get the Summary tab (src/components/AuditSummary.tsx).
 *
 * @returns The entries with their reasons and recorded values. Offline it
 *   lists only the recent changes saved on this device.
 */
export function History() {
  const { snapshot: s } = useWorkspace();
  const [tab, setTab] = useState<"log" | "summary">("log");
  const admin = programPermission(s!, "admin");
  return (
    <>
      <PageHeader
        eyebrow="AUDIT"
        title="Change"
        accent="history"
        description="An append-only record of every change."
        actions={
          admin && (
            <Segmented
              className="rec-history-view"
              label="History view"
              options={[
                { value: "log", label: "Change log" },
                { value: "summary", label: "Summary" },
              ]}
              value={tab}
              onChange={(value) => setTab(value as "log" | "summary")}
            />
          )
        }
      />
      {admin && tab === "summary" ? <WeeklySummary /> : <ChangeLog s={s!} />}
    </>
  );
}

function ChangeLog({ s }: { s: Snapshot }) {
  const [aircraftUuid, setAircraftUuid] = useState("");
  const history = useAuditHistory({ aircraftUuid: aircraftUuid || undefined });
  return (
    <>
      <AircraftFilter
        s={s}
        aircraftUuid={aircraftUuid}
        onChange={setAircraftUuid}
      />
      {history.offline && (
        <NoticeBar tone="warn" icon={WifiSlash}>
          Showing changes on this device. Reconnect for full history.
        </NoticeBar>
      )}
      <ListCard className="rec-list-card">
        {history.entries.map((entry) => (
          <AuditRow key={entry.uuid} s={s} entry={entry} />
        ))}
        {!history.entries.length && history.isDone && (
          <EmptyState title="No changes recorded yet">
            New entries and administrative changes will appear here.
          </EmptyState>
        )}
        <HistoryPager
          className="rec-pager"
          pages={changeHistoryPages(history)}
          summary={CHANGE_HISTORY_SUMMARY}
        />
      </ListCard>
    </>
  );
}

// A chosen aircraft offers its records package (maintenance permission only).
function AircraftFilter({
  s,
  aircraftUuid,
  onChange,
}: {
  s: Snapshot;
  aircraftUuid: string;
  onChange: (aircraftUuid: string) => void;
}) {
  return (
    <Toolbar
      end={
        aircraftUuid && (
          <ExportRecordsPackage state={s} aircraftUuid={aircraftUuid} />
        )
      }
    >
      <AircraftSelect
        s={s}
        allLabel="All aircraft and program records"
        value={aircraftUuid}
        onChange={onChange}
      />
    </Toolbar>
  );
}

function AuditRow({ s, entry }: { s: Snapshot; entry: AuditEntry }) {
  const look = auditLook(entry.action);
  const registration =
    entry.aircraftUuid &&
    (s.aircraft.find((a) => a.uuid === entry.aircraftUuid)?.registration ??
      entry.aircraftUuid);
  return (
    <div className="rec-entry">
      <ListRow
        icon={look.icon}
        tone={look.tone}
        title={auditEntryTitle(entry, s.members)}
        sub={
          <>
            {s.members.find((m) => m.id === entry.actorId)?.name ?? "User"}
            {registration && ` · ${registration}`}
          </>
        }
        meta={new Date(entry.at).toLocaleString()}
      />
      {(entry.reason || entry.before || entry.after) && (
        <div className="rec-entry-extra">
          {entry.reason && <p className="rec-reason">{entry.reason}</p>}
          {(entry.before || entry.after) && <AuditValues entry={entry} />}
        </div>
      )}
    </div>
  );
}

function auditLook(action: string): { icon: IconType; tone: Tone } {
  const [type, ...rest] = action.split(".");
  const verb = rest.join(".");
  if (/resolved|complete/.test(verb))
    return { icon: CheckCircle, tone: "good" };
  return {
    icon: AUDIT_ICONS[type] ?? (verb ? PencilSimple : ClockCounterClockwise),
    tone: /deferred|held|override/.test(verb) ? "warn" : "blue",
  };
}
