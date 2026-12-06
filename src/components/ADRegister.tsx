/**
 * Responsibility: The AD register: an aircraft's airworthiness directives
 *   grouped into the airframe and each component, one table row per AD.
 * Layer: UI. React component; actions are handed to the parent screen.
 * Dependencies: react, @phosphor-icons/react, src/domain/airworthiness.ts,
 *   src/domain/model.ts (types), ./adRegister.css, ./ADWorkOrderButton,
 *   ./MaintenanceUi, ./DataTable, ./design, ./statusTone, ./ui.
 *
 * Each group is a table built from ARIA roles on plain elements, so its rows
 * can restack on a phone without losing the table a screen reader hears.
 */
import { useMemo } from "react";
import {
  ArrowSquareOut,
  CalendarCheck,
  CaretDown,
  CheckCircle,
  Clock,
  MinusCircle,
  Question,
  Warning,
  WarningCircle,
} from "@phosphor-icons/react";
import type { AD, StaleInitialLimit } from "../domain/airworthiness";
import {
  adStatus,
  staleInitialLimitNotice,
  staleInitialLimits,
} from "../domain/airworthiness";
import type { Snapshot } from "../domain/model";
import "./adRegister.css";
import { ADWorkOrderButton } from "./ADWorkOrderButton";
import { FactLabel } from "./MaintenanceUi";
import {
  Pager,
  SortableColumnHeader,
  useTableView,
  type TableSorts,
} from "./DataTable";
import { StatusPill, useBreakpoint, type IconType } from "./design";
import { adStatusTone } from "./statusTone";
import { safeHref } from "./ui";

/** A sortable column of the AD register. */
export type ADSortKey = "directive" | "issued" | "effective" | "status";
const COLUMNS: readonly { label: string; sort?: ADSortKey }[] = [
  { label: "Directive", sort: "directive" },
  { label: "Issued", sort: "issued" },
  { label: "Effective", sort: "effective" },
  { label: "Status", sort: "status" },
  { label: "Actions" },
];
// Statuses not listed here (closed applicability, a removed component) are
// settled and take the settled icon.
const STATUS_ICONS: Record<string, IconType> = {
  Overdue: Warning,
  "Due soon": Clock,
  "Needs review": WarningCircle,
  "Counter unavailable": Question,
  "Due not set": Question,
  Scheduled: CalendarCheck,
  Complied: CheckCircle,
  "Previously Complied With (PCW)": CheckCircle,
};
// STATUS_ICONS lists the statuses most urgent first.
const STATUS_URGENCY = Object.keys(STATUS_ICONS);
const CARET_SIZE = 18;
const LINK_ICON_SIZE = 14;

type RegisterProps = {
  records: AD[];
  expanded?: boolean;
  state: Snapshot;
  aircraftUuid: string;
  editable: boolean;
  onEdit: (record: AD) => void;
  onView: (record: AD) => void;
  onClearInitialLimit: (record: AD, stale: StaleInitialLimit) => void;
};
type RowProps = Omit<RegisterProps, "records" | "aircraftUuid" | "expanded"> & {
  record: AD;
};

/**
 * The AD register for one aircraft: a collapsible group for the airframe and
 * for each component with ADs, in the order the records first name them, each
 * counting its ADs, those overdue, due soon or needing review, and stale
 * one-time limits. A group shows ten ADs a page; its counts cover them all.
 *
 * @param props.records - The aircraft's AD records.
 * @param props.expanded - Opens every group; otherwise each starts closed.
 * @param props.editable - Enables Edit and Clear initial limit.
 * @param props.onClearInitialLimit - Receives the AD and one of its one-time
 *   limits that compliance should have cleared.
 * @returns The register. A row offers its AD to a work order only while the
 *   AD is Scheduled, Due soon or Overdue.
 */
export function ADRegister({
  records,
  aircraftUuid,
  expanded,
  ...row
}: RegisterProps) {
  const groups = new Map<string, AD[]>();
  for (const record of records) {
    const key = record.componentUuid || "airframe";
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  return (
    <div className="ad-register">
      {[...groups].map(([id, entries]) => (
        <ADGroup
          key={id}
          {...row}
          open={expanded}
          id={id}
          entries={entries}
          aircraftUuid={aircraftUuid}
        />
      ))}
    </div>
  );
}

function ADGroup(
  props: Omit<RowProps, "record"> & {
    id: string;
    entries: AD[];
    aircraftUuid: string;
    open?: boolean;
  },
) {
  const { state, entries } = props;
  const { title, detail } = groupHeading(state, props);
  return (
    <details className="ad-register-group" open={props.open || undefined}>
      <summary>
        <CaretDown
          className="ad-register-caret"
          size={CARET_SIZE}
          aria-hidden="true"
        />
        <strong>{title}</strong>
        <span>{detail}</span>
        <GroupCounts state={state} entries={entries} />
      </summary>
      <ADTable {...props} title={title} />
    </details>
  );
}

function GroupCounts({ state, entries }: { state: Snapshot; entries: AD[] }) {
  const statuses = entries.map((record) => adStatus(state, record));
  const count = (status: string) => statuses.filter((x) => x === status).length;
  const needsReview = count("Needs review");
  const staleLimits = entries.filter(
    (record) => staleInitialLimits(record).length,
  ).length;
  return (
    <b>
      {entries.length} AD{entries.length === 1 ? "" : "s"}
      <UrgentCount tone="alert" label="Overdue" count={count("Overdue")} />
      <UrgentCount tone="pending" label="Due soon" count={count("Due soon")} />
      <span
        className={needsReview ? "ad-review-count review" : "ad-review-count"}
      >
        Needs review: {needsReview}
      </span>
      {staleLimits > 0 && (
        <span className="ad-review-count pending">
          One-time limits to check: {staleLimits}
        </span>
      )}
    </b>
  );
}

// Shown only when there is something to act on: a zero would bury the
// counts that matter on a group with nothing due.
function UrgentCount(props: {
  tone: "alert" | "pending";
  label: string;
  count: number;
}) {
  if (props.count === 0) return null;
  return (
    <span className={"ad-review-count " + props.tone}>
      {props.label}: {props.count}
    </span>
  );
}

// The rows are not keyed by the view's motion key: a row's work-order
// dialog holds state.
function ADTable(
  props: Omit<RowProps, "record"> & {
    entries: AD[];
    title: string;
  },
) {
  const { state, entries } = props;
  const sorts = useMemo(
    () => adRegisterSorts(state, entries),
    [state, entries],
  );
  const view = useTableView(entries, sorts);
  // Below desktop width the header row is visually hidden, and a focusable
  // button there would take keyboard focus out of sight.
  const sortable = useBreakpoint() === "desktop";
  return (
    <div className="ad-register-table">
      <div role="table" aria-label={`${props.title} airworthiness directives`}>
        <div role="rowgroup" className="ad-register-head">
          <div role="row" className="ad-register-row">
            {COLUMNS.map(({ label, sort }) => (
              <SortableColumnHeader
                key={label}
                {...(sortable && sort && view.th(sort))}
              >
                {label}
              </SortableColumnHeader>
            ))}
          </div>
        </div>
        <div role="rowgroup">
          {view.rows.map((r) => (
            <ADRow key={r.uuid} {...props} record={r} />
          ))}
        </div>
      </div>
      <Pager {...view.pager} label={`${props.title} AD pages`} />
    </div>
  );
}

/**
 * How the register's columns sort a group's ADs: Directive by number,
 * Issued and Effective by date, Status by urgency.
 *
 * @param state - The workspace each AD's status is read from.
 * @param entries - The group's ADs; each status is worked out once here,
 *   not on every comparison.
 * @returns Sort rules for {@link useTableView}. Ascending Status runs
 *   Overdue, Due soon, Needs review, Counter unavailable, Due not set,
 *   Scheduled, Complied, PCW, then settled statuses.
 */
export function adRegisterSorts(
  state: Snapshot,
  entries: readonly AD[],
): TableSorts<AD, ADSortKey> {
  const urgency = new Map(
    entries.map((r) => [r.uuid, statusUrgency(adStatus(state, r))]),
  );
  return {
    directive: { type: "text", value: (r) => r.source.number },
    issued: { type: "date", value: (r) => r.source.issued },
    effective: { type: "date", value: (r) => r.source.effective },
    status: { type: "number", value: (r) => urgency.get(r.uuid) },
  };
}

function statusUrgency(status: string): number {
  const rank = STATUS_URGENCY.indexOf(status);
  return rank === -1 ? STATUS_URGENCY.length : rank;
}

function ADRow(props: RowProps) {
  const { record: r } = props;
  const status = adStatus(props.state, r);
  const stale = staleInitialLimits(r);
  return (
    <div role="row" className="ad-register-row">
      <ADMainCell {...props} />
      <div role="cell" className="ad-register-date">
        <FactLabel>Issued</FactLabel>
        {r.source.issued || "—"}
      </div>
      <div role="cell" className="ad-register-date">
        <FactLabel>Effective</FactLabel>
        {r.source.effective || "—"}
      </div>
      <ADStatusCell record={r} status={status} stale={stale} />
      <ADActions {...props} stale={stale} />
    </div>
  );
}

function ADMainCell({ record: r, onView }: RowProps) {
  const url = safeHref(r.source.url);
  return (
    <div role="cell" className="ad-register-main">
      <span className="ad-register-subject">
        {r.source.subject}
        {r.source.supersededBy && (
          <small>Superseded by: {r.source.supersededBy}</small>
        )}
      </span>
      <span className="ad-register-meta">
        <button
          className="ad-register-link"
          onClick={() => onView(r)}
          aria-label={`View AD ${r.source.number}`}
        >
          {r.source.number}
        </button>
        {url && (
          <a href={url} target="_blank" rel="noreferrer">
            FAA
            <ArrowSquareOut size={LINK_ICON_SIZE} aria-hidden="true" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
        <span>Recurring: {r.source.recurring}</span>
      </span>
    </div>
  );
}

function ADStatusCell(props: {
  record: AD;
  status: string;
  stale: StaleInitialLimit[];
}) {
  const { record: r, status } = props;
  return (
    <div role="cell" className="ad-register-status">
      <StatusPill
        tone={adStatusTone(status)}
        icon={STATUS_ICONS[status] ?? MinusCircle}
      >
        {status}
      </StatusPill>
      {r.applicability !== status && <small>{r.applicability}</small>}
      {props.stale.map((limit) => (
        <small className="ad-stale-limit" key={limit.taskUuid}>
          {staleInitialLimitNotice(r, limit)}
        </small>
      ))}
    </div>
  );
}

function ADActions(props: RowProps & { stale: StaleInitialLimit[] }) {
  const { record: r, editable } = props;
  return (
    <div role="cell" className="ad-register-actions">
      <button
        className="button small"
        disabled={!editable}
        onClick={() => props.onEdit(r)}
        aria-label="Review / edit AD"
      >
        Edit
      </button>
      <button
        className="button small"
        onClick={() => props.onView(r)}
        aria-label={`Details for AD ${r.source.number}`}
      >
        Details
      </button>
      {props.stale.map((limit) => (
        <button
          className="button small"
          key={limit.taskUuid}
          disabled={!editable}
          onClick={() => props.onClearInitialLimit(r, limit)}
          aria-label={`Clear initial limit on AD ${r.source.number}: ${r.tasks.find((t) => t.uuid === limit.taskUuid)?.description ?? ""}`}
        >
          Clear initial limit
        </button>
      ))}
      <ADWorkOrderButton state={props.state} record={r} />
    </div>
  );
}

function groupHeading(
  state: Snapshot,
  {
    id,
    entries,
    aircraftUuid,
  }: { id: string; entries: AD[]; aircraftUuid: string },
) {
  const aircraft = state.aircraft.find((a) => a.uuid === aircraftUuid);
  const found = state.management?.find(
    (c) => c.kind === "component" && c.uuid === id,
  );
  const c = found?.kind === "component" ? found : null;
  if (!c)
    return {
      title: `Airframe: ${aircraft?.make ?? ""} / ${aircraft?.model ?? ""}`,
      detail: aircraft?.registration,
    };
  return {
    title: `${entries[0].source.section}: ${c.manufacturer} / ${c.model || c.componentType}`,
    detail: `${c.installPosition || ""} · S/N ${c.serial || "—"}`,
  };
}
