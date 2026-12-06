/**
 * Responsibility: The read-only owner portal: an owner's aircraft with their
 *   totals, upcoming maintenance, completed work and reports.
 * Layer: UI. React components; reads the owner's snapshot and changes no
 *   records.
 * Dependencies: react, @phosphor-icons/react, src/data/store.ts,
 *   src/data/adReport.ts (on demand), src/domain (model, discrepancyList,
 *   ownerDue, ownerView, retention), ./AircraftFiles, ./AircraftPicture,
 *   ./AircraftStatus, ./DataTable, ./ExportAircraftStatus, ./design,
 *   ./statusTone, ./ui, ./useExportIdentity.
 */
import { useState } from "react";
import { useExportIdentity } from "./useExportIdentity";
import {
  CalendarCheck,
  Question,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { useWorkspace, previewDemoOwner } from "../data/store";
import {
  aircraftMeterLabels,
  hours,
  localDate,
  recordedTotalSeconds,
  type Aircraft,
  type Snapshot,
} from "../domain/model";
import { reportStanding } from "../domain/discrepancyList";
import { ownerDueItems, type DueItem } from "../domain/ownerDue";
import { ownerPortalAircraft } from "../domain/ownerView";
import { RECENT_COMPLETED_WORK_ORDERS } from "../domain/retention";
import { AircraftStatusSummary } from "./AircraftStatus";
import { ExportAircraftStatus } from "./ExportAircraftStatus";
import { AircraftForm337 } from "./AircraftFiles";
import { Empty, PageTitle, errorText } from "./ui";
import { AircraftPicture } from "./AircraftPicture";
import { Pager, usePagedList } from "./DataTable";
import { Facts, StatusPill } from "./design";
import { dueTone, standingTone } from "./statusTone";
import "../styles/screens/board.css";

const OWNER_ART_WIDTH = 200;
const DUE_BADGES = {
  overdue: { label: "Overdue", icon: XCircle },
  "due-soon": { label: "Due soon", icon: WarningCircle },
  ok: { label: "Scheduled", icon: CalendarCheck },
  unknown: { label: "Needs review", icon: Question },
} as const;

type AircraftProps = { state: Snapshot; aircraft: Aircraft };

/**
 * The owner portal, shown for every route of an owner view: each of the
 * owner's aircraft with its totals, next due items, open discrepancies, five
 * most recently completed work orders, Form 337 copies and reports. In the
 * demo's owner preview it offers a way back.
 *
 * @returns The portal; it changes no records.
 */
export function OwnerPortal() {
  const { snapshot: s, demo } = useWorkspace();
  const [error, setError] = useState("");
  // An owner who also sits on the board holds other aircraft for the board
  // view; the portal lists only their own.
  const owned = ownerPortalAircraft(s!);
  return (
    <div className="owner">
      <PageTitle
        eyebrow="OWNER PORTAL"
        title="Your aircraft"
        description="Totals, upcoming and completed work. Read-only."
        action={demo && <ExitPreviewButton onError={setError} />}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {owned.map((a) => (
        <OwnerAircraft key={a.uuid} state={s!} aircraft={a} />
      ))}
      {!owned.length && (
        <Empty title="No aircraft assigned">
          Ask your program administrator to assign one.
        </Empty>
      )}
      <p className="muted">
        Recorded status only. Missing information never implies aircraft
        readiness; this is not a maintenance release.
      </p>
    </div>
  );
}

function ExitPreviewButton({ onError }: { onError: (error: string) => void }) {
  return (
    <button
      className="button"
      onClick={() =>
        previewDemoOwner(false).catch((e) => onError(errorText(e)))
      }
    >
      Exit owner preview
    </button>
  );
}

function OwnerAircraft({ state, aircraft: a }: AircraftProps) {
  return (
    <section
      className="ds-card owner-aircraft"
      aria-labelledby={`owner-${a.uuid}`}
    >
      <OwnerHead aircraft={a} />
      <Facts
        facts={[
          {
            label: `Total time (${aircraftMeterLabels[a.meter]})`,
            value: totalLabel(a),
          },
          { label: "Cycles", value: a.cycles.toLocaleString() },
          { label: "Landings", value: a.landings.toLocaleString() },
        ]}
      />
      <div className="owner-lists">
        <NextDue items={ownerDueItems(state, a)} />
        <OpenDiscrepancies state={state} aircraft={a} />
        <RecentWork state={state} aircraft={a} />
      </div>
      <AircraftForm337 state={state} aircraft={a} />
      <div className="owner-reports">
        <ExportAircraftStatus state={state} aircraftUuid={a.uuid} />
        <ADReportButton state={state} aircraft={a} />
      </div>
    </section>
  );
}

function OwnerHead({ aircraft: a }: { aircraft: Aircraft }) {
  return (
    <div className="owner-head">
      <div className="owner-id">
        <h2 id={`owner-${a.uuid}`}>{a.registration}</h2>
        <p className="muted">
          {a.make} {a.model} · Serial {a.serial}
        </p>
        <AircraftStatusSummary
          aircraftUuid={a.uuid}
          registration={a.registration}
        />
      </div>
      <AircraftPicture
        aircraft={a}
        width={OWNER_ART_WIDTH}
        className="owner-art"
      />
    </div>
  );
}

// Only damaged data has a meter without a reading.
function totalLabel(a: Aircraft) {
  const total = recordedTotalSeconds(a);
  return total === undefined ? "Not recorded" : <>{hours(total)} h</>;
}

function NextDue({ items }: { items: DueItem[] }) {
  const list = usePagedList(items);
  return (
    <div>
      <h3>Next due</h3>
      {items.length ? (
        list.items.map((i) => (
          <div className="owner-row" key={i.uuid}>
            <div>
              <strong>{i.label}</strong>
              <small>
                {i.kind} · {i.remaining}
              </small>
            </div>
            <StatusPill
              tone={dueTone(i.status)}
              icon={DUE_BADGES[i.status].icon}
            >
              {DUE_BADGES[i.status].label}
            </StatusPill>
          </div>
        ))
      ) : (
        <p className="muted">
          No inspections, component limits or ADs recorded.
        </p>
      )}
      <Pager {...list.pager} label="Next due pages" />
    </div>
  );
}

function OpenDiscrepancies({ state, aircraft }: AircraftProps) {
  const reports = state.discrepancies.filter(
    (d) => d.aircraftUuid === aircraft.uuid && d.status === "open",
  );
  const today = localDate();
  const list = usePagedList(reports);
  return (
    <div>
      <h3>Open discrepancies</h3>
      {reports.length ? (
        list.items.map((d) => (
          <div className="owner-row" key={d.uuid}>
            <div>
              <strong>{d.description}</strong>
            </div>
            <StatusPill
              tone={standingTone(reportStanding(d, today))}
              icon={WarningCircle}
            >
              Open
            </StatusPill>
          </div>
        ))
      ) : (
        <p className="muted">No open discrepancies.</p>
      )}
      <Pager {...list.pager} label="Open discrepancy pages" />
    </div>
  );
}

function RecentWork({ state, aircraft }: AircraftProps) {
  const orders = (state.workOrders ?? [])
    .filter((w) => w.aircraftUuid === aircraft.uuid && w.status === "completed")
    .sort((x, y) => y.completionDate.localeCompare(x.completionDate))
    .slice(0, RECENT_COMPLETED_WORK_ORDERS);
  return (
    <div>
      <h3>Recently completed work</h3>
      {orders.length ? (
        orders.map((w) => (
          <div className="owner-row" key={w.uuid}>
            <div>
              <strong>
                {w.number || "Work order"} · {w.completionDate}
              </strong>
              <small>{w.scope || "No summary recorded"}</small>
            </div>
          </div>
        ))
      ) : (
        <p className="muted">No completed work orders.</p>
      )}
    </div>
  );
}

function ADReportButton({ state, aircraft }: AircraftProps) {
  const identity = useExportIdentity();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      // Loaded on demand, so jsPDF stays out of the portal until it is used.
      const { saveADReport } = await import("../data/adReport");
      await saveADReport(state, aircraft.uuid, identity);
    } catch (e) {
      setError(errorText(e, "Unable to export AD report."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <button className="button" disabled={busy} onClick={save}>
        {busy ? "Generating PDF…" : "AD compliance report"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
