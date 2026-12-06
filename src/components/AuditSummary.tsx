/**
 * Responsibility: The Summary tab of Change history: a period picker, the
 *   period's figures, its changes by kind of work as one bar, the sortable
 *   per-actor table by action family, the notable events with links to
 *   their screens, and the CSV export.
 * Layer: UI. React components; the summary itself comes from the backend
 *   (src/domain/auditSummary on the server or in the demo).
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store.ts, src/domain (auditSummary, auditHistory, csv, model,
 *   recordsSettings), ./design, ./DataTable, ./charts, ./ui.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "@tanstack/react-router";
import { Warning, WifiSlash } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import type { Backend } from "../data/backend";
import {
  AUDIT_SUMMARY_CSV_COLUMNS,
  auditSummaryCsvRows,
  familyShares,
  FAMILY_LABELS,
  FAMILY_ORDER,
  summaryPeriod,
  withZoneBounds,
  type ActionFamily,
  type ActorSummary,
  type AuditSummary,
  type AuditSummaryResult,
  type NotableEvent,
  type NotableKind,
  type SummaryPeriod,
} from "../domain/auditSummary";
import { auditActionLabel } from "../domain/auditHistory";
import { appendNoteRows, toCsv } from "../domain/csv";
import type { Snapshot } from "../domain/model";
import {
  recordsOf,
  recordsTodayOf,
  recordsZoneOf,
  timeZoneCsvNoteLines,
} from "../domain/recordsSettings";
import {
  EmptyState,
  ListCard,
  ListRow,
  NoticeBar,
  SectionHeading,
  Segmented,
  StatsStrip,
  StatTile,
  StatusPill,
  Toolbar,
  type Tone,
} from "./design";
import {
  Pager,
  SortableTh,
  usePagedList,
  useTableView,
  type ColumnSort,
  type TableSorts,
  type ThSortProps,
} from "./DataTable";
import { StackedBar } from "./charts";
import { download } from "./ui";

const CSV_TYPE = "text/csv;charset=utf-8";
/** Which period the summary covers. */
export type PeriodKind = "7d" | "30d" | "custom";
const PERIOD_OPTIONS: { value: PeriodKind; label: string }[] = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "custom", label: "Custom" },
];
const NOTABLE_LABELS: Record<NotableKind, { label: string; tone: Tone }> = {
  "dispatch-override": { label: "Dispatch override", tone: "danger" },
  "permission-change": { label: "Permission change", tone: "warn" },
  "account-change": { label: "Account change", tone: "warn" },
  archive: { label: "Archived or deleted", tone: "neutral" },
  correction: { label: "Correction", tone: "blue" },
};
/** An actor's row with the name the table shows and sorts by. */
type ActorRowData = ActorSummary & { name: string };
type ActorSortKey = "name" | "total" | ActionFamily;
const ACTOR_SORTS: TableSorts<ActorRowData, ActorSortKey> = {
  name: { type: "text", value: (row) => row.name },
  total: { type: "number", value: (row) => row.total },
  ...familySorts(),
};
// Where a notable entry's record lives, by its action type; records without
// a screen of their own stay unlinked.
const ROUTES_BY_TYPE: Record<string, string> = {
  flight: "/flights",
  discrepancy: "/discrepancies",
  plan: "/flight-plans",
  inspection: "/inspections",
  component: "/components",
  ad: "/airworthiness",
  taskCard: "/task-cards",
  workOrder: "/work-orders",
  stock: "/inventory",
  partsRequest: "/parts-requests",
  po: "/purchase-orders",
  user: "/admin",
  group: "/admin",
  program: "/programs",
  checklist: "/checklists",
  manual: "/manuals",
};

/**
 * The weekly summary of the active program's change log, for Flight Program
 * administrators: the last 7 days by default, the last 30 or a custom range,
 * on the records calendar; one row per actor with counts per action
 * family; the notable events (dispatch overrides, permission and account
 * changes, archives, corrections with their reasons) linked to their
 * screens; and a CSV of the table.
 *
 * @returns The tab. Offline it says the summary needs a connection.
 */
export function WeeklySummary() {
  const { snapshot, backend, online, connected } = useWorkspace();
  const s = snapshot!;
  const [kind, setKind] = useState<PeriodKind>("7d");
  const [custom, setCustom] = useState<SummaryPeriod>(() =>
    summaryPeriod("7d", recordsTodayOf(s, Date.now())),
  );
  const period = currentRequest(s, kind, custom);
  const live = !!backend && online && connected;
  const { result, error, loading } = useSummary(backend, live, period);
  return (
    <>
      <SummaryToolbar
        kind={kind}
        onKind={setKind}
        custom={custom}
        onCustom={setCustom}
        onExport={result && (() => exportCsv(s, result, period))}
      />
      {!live && (
        <NoticeBar tone="warn" icon={WifiSlash}>
          The summary needs a connection.
        </NoticeBar>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {loading && <p role="status">Loading summary…</p>}
      {result && <SummaryBody s={s} result={result} />}
    </>
  );
}

// Read on every render, as the device date was, so an open tab moves to the
// next records day on its next update.
function currentRequest(
  s: Snapshot,
  kind: PeriodKind,
  custom: SummaryPeriod,
): SummaryPeriod {
  return summaryRequest(s, kind, custom, Date.now());
}

function SummaryToolbar({
  kind,
  onKind,
  custom,
  onCustom,
  onExport,
}: {
  kind: PeriodKind;
  onKind: (kind: PeriodKind) => void;
  custom: SummaryPeriod;
  onCustom: (period: SummaryPeriod) => void;
  /** Absent until a summary has loaded. */
  onExport?: () => void;
}) {
  return (
    <Toolbar className="rise">
      <Segmented
        label="Summary period"
        options={PERIOD_OPTIONS}
        value={kind}
        onChange={(value) => onKind(value as PeriodKind)}
      />
      {kind === "custom" && (
        <CustomPeriod period={custom} onChange={onCustom} />
      )}
      {onExport && (
        <button type="button" className="button small" onClick={onExport}>
          Export CSV
        </button>
      )}
    </Toolbar>
  );
}

// State is written only after the backend answers, and only for the newest
// request; "loading" is the gap between the period asked for and the one
// answered, so nothing is set while rendering.
function useSummary(
  backend: Backend | null,
  live: boolean,
  period: SummaryPeriod,
) {
  const { from, to } = period;
  const { answer, load } = useSummaryLoader(backend, period);
  useEffect(() => {
    if (live) void load();
  }, [live, load]);
  const current =
    answer && answer.period.from === from && answer.period.to === to;
  return {
    result: current ? answer.result : undefined,
    error: current ? answer.error : "",
    loading: live && !current,
  };
}

function useSummaryLoader(
  backend: Backend | null,
  { from, to, fromMs, toMs }: SummaryPeriod,
) {
  const [answer, setAnswer] = useState<Answer>();
  const request = useRef(0);
  const load = useCallback(async () => {
    if (!backend) return;
    const id = ++request.current;
    const period = { from, to };
    try {
      const result = await backend.auditSummary({ from, to, fromMs, toMs });
      if (id === request.current) setAnswer({ period, result, error: "" });
    } catch (e) {
      if (id === request.current)
        setAnswer({ period, error: describeLoadError(e) });
    }
  }, [backend, from, to, fromMs, toMs]);
  return { answer, load };
}

/** The backend's answer to one period: a result, or the failure message. */
type Answer = {
  period: SummaryPeriod;
  result?: AuditSummaryResult;
  error: string;
};

function describeLoadError(e: unknown): string {
  return e instanceof Error ? e.message : "Could not load the summary.";
}

function CustomPeriod({
  period,
  onChange,
}: {
  period: SummaryPeriod;
  onChange: (period: SummaryPeriod) => void;
}) {
  const fromId = useId();
  const toId = useId();
  return (
    <div className="rec-period">
      <label htmlFor={fromId}>From</label>
      <input
        id={fromId}
        type="date"
        value={period.from}
        max={period.to}
        onChange={(e) => onChange({ ...period, from: e.target.value })}
      />
      <label htmlFor={toId}>To</label>
      <input
        id={toId}
        type="date"
        value={period.to}
        min={period.from}
        onChange={(e) => onChange({ ...period, to: e.target.value })}
      />
    </div>
  );
}

function SummaryBody({
  s,
  result: { summary, truncated, accountWide },
}: {
  s: Snapshot;
  result: AuditSummaryResult;
}) {
  return (
    <>
      {truncated && (
        <NoticeBar tone="warn" icon={Warning} role="status">
          The period has more entries than one summary reads. Older entries in
          it are not counted; choose a shorter period.
        </NoticeBar>
      )}
      <SummaryFigures summary={summary} />
      <p className="muted">
        {summary.period.from} to {summary.period.to}: {summary.total}{" "}
        {summary.total === 1 ? "entry" : "entries"}
      </p>
      {!accountWide && (
        <p className="muted">
          Password resets, ended sessions, permissions set by a system
          administrator and changes to organization and system settings belong
          to no Flight Program. System administrators review them under
          Unassigned records.
        </p>
      )}
      <FamilyBar summary={summary} />
      <ActorTable s={s} summary={summary} />
      <NotableList s={s} events={summary.notable} />
    </>
  );
}

function SummaryFigures({
  summary,
}: {
  summary: AuditSummaryResult["summary"];
}) {
  return (
    <StatsStrip className="rise">
      <StatTile label="Entries" value={summary.total.toLocaleString()} />
      <StatTile label="People" value={summary.actors.length} />
      <StatTile label="Notable events" value={summary.notable.length} />
    </StatsStrip>
  );
}

// The same counts as the table's column totals, so nothing here is new.
function FamilyBar({ summary }: { summary: AuditSummaryResult["summary"] }) {
  const shares = familyShares(summary.families);
  if (!shares.length) return null;
  return (
    <section className="ds-card rec-family-bar rise">
      <SectionHeading
        title="Changes by kind of work"
        note={`${summary.period.from} to ${summary.period.to}`}
      />
      <StackedBar label="Changes by kind of work" segments={shares} />
    </section>
  );
}

// Unsorted, the rows keep the summary's order: most active first.
function ActorTable({
  s,
  summary,
}: {
  s: Snapshot;
  summary: AuditSummaryResult["summary"];
}) {
  const rows = useMemo(
    () => summary.actors.map((a) => ({ ...a, name: actorName(s, a.actorId) })),
    [s, summary.actors],
  );
  const view = useTableView(rows, ACTOR_SORTS, {
    resetKey: `${summary.period.from}/${summary.period.to}`,
  });
  if (!rows.length)
    return (
      <EmptyState title="No changes in this period">
        Entries recorded in the period will be counted here by who made them.
      </EmptyState>
    );
  return (
    <div className="ds-rows rec-table-card">
      <div className="rec-table-scroll">
        <table className="rec-table rec-summary-table data-table">
          <caption>Changes by person</caption>
          <ActorHeader th={view.th} />
          <tbody key={view.motionKey} className="dt-body">
            {view.rows.map((actor) => (
              <ActorRow key={actor.actorId} actor={actor} />
            ))}
          </tbody>
        </table>
      </div>
      <Pager {...view.pager} label="Changes by person pages" />
    </div>
  );
}

function ActorHeader({ th }: { th: (key: ActorSortKey) => ThSortProps }) {
  return (
    <thead>
      <tr>
        <SortableTh {...th("name")}>Person</SortableTh>
        {FAMILY_ORDER.map((f) => (
          <SortableTh key={f} {...th(f)} numeric className="rec-num">
            {FAMILY_LABELS[f]}
          </SortableTh>
        ))}
        <SortableTh {...th("total")} numeric className="rec-num">
          Total
        </SortableTh>
      </tr>
    </thead>
  );
}

function ActorRow({ actor }: { actor: ActorRowData }) {
  return (
    <tr>
      <th scope="row">{actor.name}</th>
      {FAMILY_ORDER.map((f) => (
        <td key={f} className="rec-num">
          {actor.counts[f] || ""}
        </td>
      ))}
      <td className="rec-num">
        <strong>{actor.total}</strong>
      </td>
    </tr>
  );
}

function NotableList({ s, events }: { s: Snapshot; events: NotableEvent[] }) {
  const paged = usePagedList(events);
  return (
    <ListCard title="Notable events" className="rec-list-card">
      {paged.items.map((event) => (
        <NotableRow key={event.uuid} s={s} event={event} />
      ))}
      <Pager {...paged.pager} label="Notable events pages" />
      {!events.length && (
        <EmptyState title="Nothing notable">
          No dispatch override, permission or account change, archive or
          correction in this period.
        </EmptyState>
      )}
    </ListCard>
  );
}

function NotableRow({ s, event }: { s: Snapshot; event: NotableEvent }) {
  const look = NOTABLE_LABELS[event.kind];
  const registration =
    event.aircraftUuid &&
    (s.aircraft.find((a) => a.uuid === event.aircraftUuid)?.registration ??
      event.aircraftUuid);
  const to = ROUTES_BY_TYPE[event.action.split(".")[0]];
  return (
    <ListRow
      title={auditActionLabel(event.action)}
      sub={
        <>
          {actorName(s, event.actorId)}
          {registration && ` · ${registration}`}
          {event.reason && ` · ${event.reason}`}
        </>
      }
      meta={new Date(event.at).toLocaleString()}
      badge={<StatusPill tone={look.tone}>{look.label}</StatusPill>}
      action={
        to && (
          // ROUTES_BY_TYPE lists route paths the router registers; the
          // router's Link type cannot see through the lookup table.
          <Link to={to as "/flights"} className="button small">
            Open
          </Link>
        )
      }
    />
  );
}

function familySorts() {
  return Object.fromEntries(
    FAMILY_ORDER.map((family) => [
      family,
      { type: "number", value: (row: ActorRowData) => row.counts[family] },
    ]),
  ) as Record<ActionFamily, ColumnSort<ActorRowData>>;
}

function actorName(s: Snapshot, actorId: string) {
  if (actorId === "system") return "System";
  return s.members.find((m) => m.id === actorId)?.name ?? "User";
}

/**
 * The period a change summary asks the backend for: its dates counted on
 * the records calendar and its bounds at the records zone's midnights, so
 * the days counted are the ones the CSV's zone note names (R12). Without a
 * known zone, this device's calendar and midnights.
 *
 * @param s - The snapshot whose cached profile names the zone.
 * @param kind - The period chosen.
 * @param custom - The dates a custom period covers; ignored otherwise.
 * @param now - The moment the last 7 or 30 days end on (epoch ms).
 * @returns The dates with `fromMs` and `toMs` set.
 */
export function summaryRequest(
  s: Snapshot,
  kind: PeriodKind,
  custom: SummaryPeriod,
  now: number,
): SummaryPeriod {
  const { from, to } =
    kind === "custom" ? custom : summaryPeriod(kind, recordsTodayOf(s, now));
  return withZoneBounds({ from, to }, recordsZoneOf(s));
}

/**
 * The change summary as a CSV file: one row per actor, then the records time
 * zone notes, since the period's dates are counted on that calendar (R12).
 *
 * @param s - The snapshot, for actor names and the cached profile's zone.
 * @param summary - The period's summary.
 * @returns The CSV text: actors most active first, a blank row, then every
 *   zone note under "Actor".
 */
export function changeSummaryCsv(s: Snapshot, summary: AuditSummary): string {
  const rows = auditSummaryCsvRows(summary, (id) => actorName(s, id));
  const notes = timeZoneCsvNoteLines(recordsOf(s));
  return toCsv(appendNoteRows(rows, "Actor", notes), AUDIT_SUMMARY_CSV_COLUMNS);
}

function exportCsv(s: Snapshot, result: AuditSummaryResult, p: SummaryPeriod) {
  const csv = changeSummaryCsv(s, result.summary);
  download(`change-summary-${p.from}-to-${p.to}.csv`, csv, CSV_TYPE);
}
