/**
 * Responsibility: The Overview's AD alerts panel: tracked ADs that need
 *   attention and FAA documents awaiting review.
 * Layer: UI. React components; AD rules live in src/domain.
 * Dependencies: src/data/store.ts, src/domain (adOwnership, airworthiness,
 *   model, overviewPanels, pilotView), ./design, ./statusTone, ./DataTable,
 *   ./panelPaging.
 *
 * Its own module, apart from the AD screen, so the Overview loads only this
 * panel and not the AD screen with the work-order and parts screens it pulls
 * in.
 */
import type { CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { Info } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { adAircraftUuid } from "../domain/adOwnership";
import {
  adStatus,
  staleInitialLimitNotice,
  staleInitialLimits,
  type AD,
} from "../domain/airworthiness";
import type { Snapshot } from "../domain/model";
import { adAlertRecords, pendingFaaReviews } from "../domain/overviewPanels";
import { isPilotView } from "../domain/pilotView";
import { Pager } from "./DataTable";
import { StatusPill } from "./design";
import { adStatusTone } from "./statusTone";
import { usePanelPage } from "./panelPaging";

const PENDING_ICON_SIZE = 16;

/**
 * The AD alerts panel: tracked ADs that still need attention, and FAA
 * documents awaiting maintenance review.
 *
 * @param props.aircraftUuid - One aircraft's ADs; all aircraft when omitted.
 * @param props.pageSize - Rows a page holds; every row on one page when
 *   omitted. The FAA review notice, when there is one, is the first row.
 * @returns The panel: overdue ADs first, then due soon, then the rest, each
 *   with its aircraft and item (airframe or component), and a pager while
 *   the rows run past one page. Pilot view gets plain text where others get
 *   links to the AD screen, and no link to manage ADs.
 */
export function ADAlerts({
  aircraftUuid,
  pageSize,
}: {
  aircraftUuid?: string;
  pageSize?: number;
}) {
  const s = useWorkspace((x) => x.snapshot)!;
  const pilotView = isPilotView(s);
  const records = adAlertRecords(s, aircraftUuid);
  const pending = pendingFaaReviews(s, aircraftUuid);
  const rows = [
    ...(pending > 0
      ? [<PendingReviews key="pending" count={pending} pilotView={pilotView} />]
      : []),
    ...records.map((r) => (
      <ADAlert key={r.uuid} s={s} record={r} pilotView={pilotView} />
    )),
  ];
  const size = pageSize ?? Math.max(1, rows.length);
  const list = usePanelPage(rows, size, "Airworthiness directive pages");
  return (
    <div className="dash-ad-panel">
      <ADAlertsHead count={records.length} pilotView={pilotView} />
      <div
        className="dash-panel-list"
        style={{ "--panel-rows": size } as CSSProperties}
      >
        {list.rows}
        {!records.length && (
          <p className="dash-panel-empty">No AD alerts in recorded data.</p>
        )}
      </div>
      <Pager {...list.pager} />
    </div>
  );
}

function ADAlertsHead({
  count,
  pilotView,
}: {
  count: number;
  pilotView: boolean;
}) {
  return (
    <div className="dash-panel-head">
      <h3>Airworthiness directives</h3>
      <StatusPill tone={count ? "warn" : "neutral"} dot={false}>
        {count} {count === 1 ? "alert" : "alerts"}
      </StatusPill>
      {!pilotView && (
        <Link to="/airworthiness" className="ds-link dash-panel-link">
          Manage ADs and compliance reports
        </Link>
      )}
    </div>
  );
}

function PendingReviews({
  count,
  pilotView,
}: {
  count: number;
  pilotView: boolean;
}) {
  return (
    <p className="dash-ad-pending">
      <Info size={PENDING_ICON_SIZE} aria-hidden="true" />
      {pilotView ? (
        `${count} FAA document(s) awaiting maintenance review.`
      ) : (
        <Link to="/airworthiness">
          {count} new or changed FAA documents need review
        </Link>
      )}
    </p>
  );
}

function ADAlert({
  s,
  record: r,
  pilotView,
}: {
  s: Snapshot;
  record: AD;
  pilotView: boolean;
}) {
  const label = <>AD {r.source.number}</>;
  const status = adStatus(s, r);
  return (
    <div className="list-row dash-ad-row">
      <span className="dash-ad-text">
        {pilotView ? (
          <strong>{label}</strong>
        ) : (
          <Link to="/airworthiness">{label}</Link>
        )}
        <small>
          <span className="dash-reg-chip">
            {
              s.aircraft.find((a) => a.uuid === adAircraftUuid(s, r))
                ?.registration
            }
          </span>{" "}
          · {adItemLabel(s, r)}
        </small>
        {staleInitialLimits(r).map((stale) => (
          <small className="ad-stale-limit" key={stale.taskUuid}>
            {staleInitialLimitNotice(r, stale)}
          </small>
        ))}
      </span>
      <StatusPill tone={adStatusTone(status)}>{status}</StatusPill>
    </div>
  );
}

// One AD can be recorded once per engine or propeller, so the item it applies
// to tells two rows with the same number apart.
function adItemLabel(s: Snapshot, r: AD) {
  if (!r.componentUuid) return "Airframe";
  const found = s.management?.find(
    (c) => c.kind === "component" && c.uuid === r.componentUuid,
  );
  if (found?.kind !== "component") return "Component not on record";
  const name = found.model || found.componentType;
  return [found.installPosition, name, found.serial && `S/N ${found.serial}`]
    .filter(Boolean)
    .join(" · ");
}
