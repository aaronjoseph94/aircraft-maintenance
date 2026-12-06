/**
 * Responsibility: The Flight tracking screen: the counts, the sortable list
 *   of aircraft at their last positions found, the chosen one's card, All
 *   aircraft, and Refresh positions.
 * Layer: UI. React components; the rows are src/domain/fleetTracking, and
 *   the server decides what a lookup costs and who may start one.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store.ts, src/domain (fleetTracking, tracking, trackingAccess,
 *   trackingGeo, trackingProviders, trackingTypes), ./DataTable, ./design,
 *   ./PositionCredit, ./ui, src/styles/screens/flight-tracking.css.
 *
 * Positions are text, not a map: a basemap would load tiles from a third
 * party, which the install's content security policy does not allow. A paid
 * lookup starts only from Refresh positions; All aircraft reads stored
 * positions. Ages are as of the last load or refresh; nothing ticks.
 */
import { Link } from "@tanstack/react-router";
import { ArrowsClockwise, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "../data/store";
import {
  fleetCounts,
  focusedRow,
  refreshNote,
  refreshSummary,
  refreshTargets,
  reportedRecently,
  trackingRows,
  type TrackedRow,
} from "../domain/fleetTracking";
import { MAX_REFRESH_AIRCRAFT } from "../domain/tracking";
import { trackingOn, trackingPermitted } from "../domain/trackingAccess";
import {
  flightFacts,
  lastSeen,
  positionCoordinates,
} from "../domain/trackingGeo";
import { TRACKING_UNAVAILABLE_MESSAGE } from "../domain/trackingProviders";
import type { FleetPosition, RefreshResult } from "../domain/trackingTypes";
import {
  Pager,
  SortableTh,
  useTableView,
  type TableSorts,
  type TableView,
} from "./DataTable";
import {
  EmptyState,
  NoticeBar,
  PageHeader,
  StatusPill,
  Switch,
} from "./design";
import { PositionCredit } from "./PositionCredit";
import { errorText } from "./ui";
import "../styles/screens/flight-tracking.css";

type Refresh =
  | { state: "idle" }
  | { state: "busy" }
  | { state: "done"; results: RefreshResult[] }
  | { state: "failed"; message: string };
type SortKey = "registration" | "program" | "seen";

const ICON_PX = 18;
const TIME_OF_DAY: Intl.DateTimeFormatOptions = {
  hour: "numeric",
  minute: "2-digit",
};
const FLEET_UNAVAILABLE = "The fleet's positions couldn’t load.";
// One series colour per Flight Program, by the order the list meets them.
const PROGRAM_TONES = 4;
const SORTS: TableSorts<TrackedRow, SortKey> = {
  registration: { type: "text", value: (row) => row.registration },
  program: { type: "text", value: (row) => row.program },
  seen: { type: "date", value: (row) => row.position?.reportedAt },
};

/**
 * The Flight tracking screen.
 *
 * @param props.focus - A registration from `?aircraft=`, already checked;
 *   its row of the active program is chosen when the screen opens, and an
 *   unknown one is ignored.
 * @returns "Flight tracking access required" to a user
 *   `trackingPermitted` refuses, whatever the address; "Flight tracking
 *   needs a connection" while offline, so no stored
 *   position passes for a current one; the list while tracking is on; else
 *   "Flight tracking is off", with a link to its settings for a system
 *   administrator.
 */
export function FlightTracking({ focus }: { focus?: string }) {
  const s = useWorkspace((x) => x.snapshot)!;
  const { online, connected } = useWorkspace();
  const status = s.tracking?.status;
  const on = s.tracking !== undefined && (!status || trackingOn(status));
  const offline = !online || !connected;
  if (!trackingPermitted(s))
    return (
      <EmptyState title="Flight tracking access required">
        A group with See flight tracking gives access.
      </EmptyState>
    );
  if (on && !offline) return <TrackingBoard focus={focus} />;
  return (
    <div className="flight-tracking">
      <TrackingHeader />
      {offline ? (
        <TrackingOffline />
      ) : (
        <TrackingOff admin={s.user.active && s.user.isAdmin} />
      )}
    </div>
  );
}

function TrackingBoard({ focus }: { focus?: string }) {
  const s = useWorkspace((x) => x.snapshot)!;
  const [all, setAll] = useState(false);
  const fleet = useFleet(all);
  const rows = trackingRows(s, all ? (fleet.positions ?? []) : null);
  const refresh = useRefresh();
  const [selected, setSelected] = useState(
    () => focusedRow(trackingRows(s, null), focus)?.key,
  );
  const targets = refreshTargets(rows);
  const now = refresh.at ?? fleet.at;
  return (
    <div className="flight-tracking">
      <TrackingHeader
        actions={
          <RefreshButton
            busy={refresh.state === "busy"}
            disabled={targets.length === 0}
            onRefresh={() => void refresh.run(targets)}
          />
        }
      />
      <TrackingToolbar
        all={all}
        onAll={setAll}
        rows={rows}
        refresh={refresh}
        fleetError={fleet.error}
      />
      <div className="tracking-board">
        <TrackingCounts rows={rows} now={now} refreshedAt={refresh.at} />
        <AircraftList
          rows={rows}
          selected={selected}
          onSelect={setSelected}
          results={refresh.state === "done" ? refresh.results : []}
          now={now}
          loading={all && !fleet.positions && !fleet.error}
        />
      </div>
    </div>
  );
}

interface ListProps {
  rows: TrackedRow[];
  selected?: string;
  onSelect: (key?: string) => void;
  results: RefreshResult[];
  /** What ages are counted from: the last load or refresh. */
  now: number;
  loading: boolean;
}

// How many aircraft are listed and placed, how many reported recently, and
// when this visit last refreshed.
function TrackingCounts({
  rows,
  now,
  refreshedAt,
}: {
  rows: TrackedRow[];
  now: number;
  refreshedAt?: number;
}) {
  const counts = fleetCounts(rows, now);
  const refreshed = refreshedAt
    ? new Date(refreshedAt).toLocaleTimeString([], TIME_OF_DAY)
    : "Not yet";
  return (
    <dl className="tracking-counts">
      <div>
        <dt>With a position</dt>
        <dd>
          {counts.mapped}
          <span> of {counts.listed}</span>
        </dd>
      </div>
      <div>
        <dt>Seen in the last 5 min</dt>
        <dd>{counts.recent}</dd>
      </div>
      <div>
        <dt>Last refresh</dt>
        <dd>{refreshed}</dd>
      </div>
    </dl>
  );
}

function TrackingHeader({ actions }: { actions?: ReactNode }) {
  return (
    <PageHeader
      eyebrow="FLY"
      title="Flight tracking"
      description="Where the fleet was last seen."
      actions={actions}
    />
  );
}

function TrackingOff({ admin }: { admin: boolean }) {
  return (
    <EmptyState
      title="Flight tracking is off"
      action={
        admin && (
          <Link to="/settings" hash="system" className="button">
            Open Flight tracking settings
          </Link>
        )
      }
    >
      {admin
        ? "Add a provider's key and turn it on in Settings → System → Flight tracking."
        : "A system administrator can switch it on."}
    </EmptyState>
  );
}

function TrackingOffline() {
  return (
    <EmptyState title="Flight tracking needs a connection">
      Positions are looked up online and are not kept on this device. Reconnect
      to see where the fleet was last seen.
    </EmptyState>
  );
}

function RefreshButton({
  busy,
  disabled,
  onRefresh,
}: {
  busy: boolean;
  disabled: boolean;
  onRefresh: () => void;
}) {
  return (
    <button
      type="button"
      className="button primary"
      disabled={busy || disabled}
      onClick={onRefresh}
    >
      <ArrowsClockwise size={ICON_PX} weight="regular" aria-hidden="true" />
      {busy ? "Refreshing…" : "Refresh positions"}
    </button>
  );
}

function TrackingToolbar({
  all,
  onAll,
  rows,
  refresh,
  fleetError,
}: {
  all: boolean;
  onAll: (all: boolean) => void;
  rows: TrackedRow[];
  refresh: Refresh;
  fleetError?: string;
}) {
  const capped =
    rows.filter((r) => r.refreshable).length > MAX_REFRESH_AIRCRAFT;
  const failure = refresh.state === "failed" ? refresh.message : fleetError;
  return (
    <div className="tracking-toolbar">
      <div className="tracking-toolbar-notes" aria-live="polite">
        {capped && (
          <p>
            Refresh checks up to {MAX_REFRESH_AIRCRAFT} aircraft, longest unseen
            first.
          </p>
        )}
        {refresh.state === "done" && <p>{refreshSummary(refresh.results)}</p>}
      </div>
      <Switch
        className="tracking-all-switch"
        checked={all}
        onChange={onAll}
        label="All aircraft"
      />
      {failure && (
        <NoticeBar tone="danger" role="alert">
          {failure}
        </NoticeBar>
      )}
    </div>
  );
}

function AircraftList(props: ListProps) {
  const { rows, selected, onSelect, now, loading } = props;
  const view = useTableView(rows, SORTS);
  const chosen = rows.find((row) => row.key === selected);
  return (
    <section className="tracking-list" aria-label="Aircraft">
      {loading && <p className="tracking-note">Loading every aircraft…</p>}
      {rows.length === 0 && !loading && (
        <p className="tracking-note">No aircraft to show.</p>
      )}
      <AircraftTable {...props} view={view} />
      <Pager {...view.pager} label="Aircraft pages" />
      <PositionCredit providers={rows.map((row) => row.position?.provider)} />
      {chosen && (
        <AircraftCard
          row={chosen}
          now={now}
          onClose={() => onSelect(undefined)}
        />
      )}
    </section>
  );
}

function AircraftTable({
  rows,
  selected,
  onSelect,
  results,
  now,
  view,
}: ListProps & { view: TableView<TrackedRow, SortKey> }) {
  const programs = [...new Set(rows.map((row) => row.program))];
  return (
    <div className="table-wrap">
      <table className="data-table tracking-table">
        <caption className="sr-only">
          Aircraft and where each was last seen
        </caption>
        <thead>
          <tr>
            <SortableTh {...view.th("registration")}>Aircraft</SortableTh>
            <SortableTh {...view.th("program")}>Flight Program</SortableTh>
            <SortableTh {...view.th("seen")}>Last seen</SortableTh>
            <th scope="col">Flying</th>
          </tr>
        </thead>
        <tbody key={view.motionKey} className="dt-body">
          {view.rows.map((row) => (
            <AircraftRow
              key={row.key}
              row={row}
              chosen={row.key === selected}
              onSelect={onSelect}
              result={results.find((r) => r.aircraftUuid === row.aircraftUuid)}
              now={now}
              tone={programs.indexOf(row.program) % PROGRAM_TONES}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AircraftRow({
  row,
  chosen,
  onSelect,
  result,
  now,
  tone,
}: {
  row: TrackedRow;
  chosen: boolean;
  onSelect: (key: string) => void;
  result?: RefreshResult;
  now: number;
  /** Which series colour marks the row's Flight Program. */
  tone: number;
}) {
  return (
    <tr
      className="tracking-row"
      data-tone={tone}
      data-recent={reportedRecently(row, now)}
    >
      <td>
        <button
          type="button"
          className="tracking-pick"
          aria-pressed={chosen}
          onClick={() => onSelect(row.key)}
        >
          {row.registration}
        </button>
        <span className="tracking-row-sub">{row.model}</span>
        {result && (
          <span className="tracking-row-note">{refreshNote(result)}</span>
        )}
      </td>
      <td>{row.program}</td>
      <td>
        <SeenPill row={row} now={now} />
      </td>
      <td className="tracking-facts">
        {row.position ? flightFacts(row.position).join(" · ") : "—"}
      </td>
    </tr>
  );
}

// Blue while the position is recent, neutral once it is older.
function SeenPill({ row, now }: { row: TrackedRow; now: number }) {
  if (!row.position)
    return <StatusPill tone="neutral">No position yet</StatusPill>;
  const tone = reportedRecently(row, now) ? "blue" : "neutral";
  return <StatusPill tone={tone}>{lastSeen(row.position, now)}</StatusPill>;
}

function AircraftCard({
  row,
  now,
  onClose,
}: {
  row: TrackedRow;
  now: number;
  onClose: () => void;
}) {
  const { position } = row;
  const card = useRef<HTMLElement>(null);
  // The card sits under the list and pager, off-screen on a phone, so a
  // tap on a row brings it into view.
  useEffect(() => {
    card.current?.scrollIntoView({ block: "nearest" });
  }, [row.key]);
  return (
    <aside
      ref={card}
      className="tracking-card"
      aria-label={`${row.registration} details`}
    >
      <div className="tracking-card-head">
        <h3>{row.registration}</h3>
        <button
          type="button"
          className="ds-round-button"
          aria-label="Close details"
          onClick={onClose}
        >
          <X size={ICON_PX} weight="regular" aria-hidden="true" />
        </button>
      </div>
      <p className="tracking-card-sub">
        {row.model} · {row.program}
      </p>
      <p>{position ? lastSeen(position, now) : "No position yet"}</p>
      {position && <p>{flightFacts(position).join(" · ")}</p>}
      {position && <p>{positionCoordinates(position)}</p>}
      <PositionCredit providers={[position?.provider]} />
      {row.opensAircraft && (
        <Link to="/aircraft" className="button small">
          View aircraft
        </Link>
      )}
    </aside>
  );
}

// Every aircraft's stored position, loaded each time the switch turns on;
// the last load stays in view until the next one answers.
function useFleet(all: boolean) {
  const backend = useWorkspace((x) => x.backend);
  const [loaded, setLoaded] = useState<{
    positions?: FleetPosition[];
    error?: string;
    at: number;
  }>(() => ({ at: Date.now() }));
  useEffect(() => {
    if (!all || !backend) return;
    let current = true;
    backend.trackingFleet().then(
      (positions) => current && setLoaded({ positions, at: Date.now() }),
      (error: unknown) =>
        current &&
        setLoaded({
          error: errorText(error, FLEET_UNAVAILABLE),
          at: Date.now(),
        }),
    );
    return () => {
      current = false;
    };
  }, [all, backend]);
  return loaded;
}

// Refresh positions: one paid refresh per press, its results or why not.
function useRefresh() {
  const backend = useWorkspace((x) => x.backend);
  const [refresh, setRefresh] = useState<Refresh>({ state: "idle" });
  const [at, setAt] = useState<number>();
  async function run(targets: string[]) {
    setRefresh({ state: "busy" });
    try {
      const results = await backend!.trackingRefresh(targets);
      setRefresh({ state: "done", results });
    } catch (error) {
      setRefresh({
        state: "failed",
        message: errorText(error, TRACKING_UNAVAILABLE_MESSAGE),
      });
    } finally {
      setAt(Date.now());
    }
  }
  return { ...refresh, at, run };
}
