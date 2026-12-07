/**
 * Responsibility: The maintenance summary a pilot reviews when starting a
 *   flight: aircraft status, inspections needing review, open discrepancies
 *   and open work orders on one aircraft.
 * Layer: UI. Renders the snapshot it is given; due status and open work
 *   orders are decided in src/domain.
 * Dependencies: src/domain/model.ts (types), src/domain/management.ts
 *   (inspection counters), src/domain/maintenance.ts (due date and status),
 *   src/domain/workOrders.ts (open work orders), src/domain/fleet.ts
 *   (manual status labels), src/domain/optionLabels.ts, ./design.tsx
 *   (NoticeBar), @phosphor-icons/react, react.
 *
 * The count tiles reuse the flight form's reading tiles (flight.css), so
 * step 1 of Start flight reads like step 2 beside it.
 */
import type {
  Aircraft,
  Discrepancy,
  Inspection,
  Snapshot,
} from "../domain/model";
import { inspectionCounters } from "../domain/management";
import { inspectionDueDate, inspectionStatus } from "../domain/maintenance";
import { isOpenWorkOrder, type WorkOrder } from "../domain/workOrders";
import { operationalStatusLabels } from "../domain/fleet";
import { optionLabel } from "../domain/optionLabels";
import { CaretDown, CheckCircle } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { NoticeBar } from "./design";

type InspectionReview = ReturnType<typeof inspectionStatus> & {
  inspection: Inspection;
};
type ReviewStatus = InspectionReview["status"];
type MaintenanceSummary = ReturnType<typeof summarizeMaintenance>;
type MetricTone = "attention" | "upcoming";
type Metric = [
  shown: boolean,
  tone: MetricTone,
  label: string,
  value: string | number,
];

const REVIEW_ORDER: Record<ReviewStatus, number> = {
  overdue: 0,
  unknown: 1,
  "due-soon": 2,
  scheduled: 3,
};

// Names what is missing, where the domain's inspectionStatusLabels says
// "Unknown".
const STATUS_LABELS: Record<ReviewStatus, string> = {
  overdue: "Overdue",
  unknown: "Due data missing",
  "due-soon": "Due soon",
  scheduled: "Scheduled",
};

/**
 * The maintenance summary a pilot reviews before starting a flight.
 *
 * @param props.aircraft - The aircraft about to fly.
 * @param props.snapshot - Workspace data holding its inspections,
 *   discrepancies and work orders; archived inspections are left out.
 * @returns A "Maintenance summary" section: label-over-value count tiles
 *   for what needs review, each with a status dot, an all-clear note when
 *   nothing does, and collapsible lists of inspections needing review
 *   (overdue, then missing due data, then due soon; by reference within
 *   each), open discrepancies and open work orders.
 */
export function PreflightMaintenance({
  aircraft,
  snapshot,
}: {
  aircraft: Aircraft;
  snapshot: Snapshot;
}) {
  const summary = summarizeMaintenance(aircraft, snapshot);
  return (
    <section className="preflight-maintenance" aria-label="Maintenance summary">
      <dl className="flight-readings preflight-metrics">
        {listMetrics(aircraft, summary).map(([, tone, label, value]) => (
          <div key={label} className={`preflight-metric ${tone}`}>
            <dt>
              <span className="ds-pill-dot" aria-hidden="true" />
              {label}
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {isAllClear(aircraft, summary) && (
        <NoticeBar tone="good" icon={CheckCircle}>
          No due inspections or items needing review in the recorded maintenance
          data.
        </NoticeBar>
      )}
      <InspectionDetails summary={summary} />
      <DiscrepancyDetails discrepancies={summary.discrepancies} />
      <WorkOrderDetails orders={summary.orders} />
    </section>
  );
}

function summarizeMaintenance(aircraft: Aircraft, snapshot: Snapshot) {
  const inspections = reviewInspections(aircraft, snapshot);
  const count = (status: ReviewStatus) =>
    inspections.filter((review) => review.status === status).length;
  return {
    inspections,
    needingReview: inspections.filter(
      (review) => review.status !== "scheduled",
    ),
    overdue: count("overdue"),
    upcoming: count("due-soon"),
    unknown: count("unknown"),
    discrepancies: snapshot.discrepancies.filter(
      (d) => d.aircraftUuid === aircraft.uuid && d.status === "open",
    ),
    orders: (snapshot.workOrders ?? []).filter(
      (w) => w.aircraftUuid === aircraft.uuid && isOpenWorkOrder(w),
    ),
  };
}

function reviewInspections(
  aircraft: Aircraft,
  snapshot: Snapshot,
): InspectionReview[] {
  return snapshot.inspections
    .filter((i) => i.aircraftUuid === aircraft.uuid && !i.archived)
    .map((inspection) => ({
      inspection,
      ...inspectionStatus(
        inspection,
        aircraft,
        undefined,
        inspectionCounters(inspection, aircraft, snapshot.management),
      ),
    }))
    .sort(
      (a, b) =>
        REVIEW_ORDER[a.status] - REVIEW_ORDER[b.status] ||
        a.inspection.reference.localeCompare(b.inspection.reference),
    );
}

function listMetrics(aircraft: Aircraft, summary: MaintenanceSummary) {
  const { inspections, overdue, upcoming, unknown } = summary;
  const { discrepancies, orders } = summary;
  const status = aircraft.operationalStatus;
  const metrics: Metric[] = [
    [
      status !== "airworthy",
      "attention",
      "Recorded status (manual)",
      operationalStatusLabels[status],
    ],
    [!!overdue, "attention", "Overdue inspections", overdue],
    [!!upcoming, "upcoming", "Due soon", upcoming],
    [!!unknown, "upcoming", "Missing due data", unknown],
    [
      !inspections.length,
      "upcoming",
      "Inspection data to review",
      "Not recorded",
    ],
    [
      !!discrepancies.length,
      "attention",
      "Open discrepancies",
      discrepancies.length,
    ],
    [!!orders.length, "upcoming", "Open work orders", orders.length],
  ];
  return metrics.filter(([shown]) => shown);
}

function isAllClear(aircraft: Aircraft, summary: MaintenanceSummary) {
  return (
    aircraft.operationalStatus === "airworthy" &&
    !!summary.inspections.length &&
    !summary.needingReview.length &&
    !summary.discrepancies.length &&
    !summary.orders.length
  );
}

function InspectionDetails({ summary }: { summary: MaintenanceSummary }) {
  const { needingReview, overdue, upcoming, unknown } = summary;
  if (!needingReview.length) return null;
  return (
    <ReviewDetails
      summary={
        <>
          Inspections needing review ({needingReview.length}) · {overdue}{" "}
          overdue · {upcoming} due soon · {unknown} missing due data
        </>
      }
    >
      <div className="table-wrap">
        <table className="inspection-table">
          <thead>
            <tr>
              <th>Inspection</th>
              <th>Status</th>
              <th>Due / remaining</th>
            </tr>
          </thead>
          <tbody>
            {needingReview.map((review) => (
              <InspectionRow key={review.inspection.uuid} review={review} />
            ))}
          </tbody>
        </table>
      </div>
    </ReviewDetails>
  );
}

function InspectionRow({ review }: { review: InspectionReview }) {
  const { inspection, status, hoursRemaining } = review;
  const { cyclesRemaining, landingsRemaining } = review;
  return (
    <tr>
      <td>
        <strong>{inspection.reference}</strong>
        <br />
        {inspection.description}
      </td>
      <td>{STATUS_LABELS[status]}</td>
      <td>
        {inspection.calendarExempt
          ? "Calendar exempt"
          : inspectionDueDate(inspection)}
        {hoursRemaining !== undefined && (
          <div>{describeRemaining(hoursRemaining, "h", 1)}</div>
        )}
        {landingsRemaining !== undefined && (
          <span>{describeRemaining(landingsRemaining, "landings")}</span>
        )}
        {cyclesRemaining !== undefined && (
          <div>{describeRemaining(cyclesRemaining, "cycles")}</div>
        )}
        {status === "unknown" && "No due thresholds recorded"}
      </td>
    </tr>
  );
}

function DiscrepancyDetails({
  discrepancies,
}: {
  discrepancies: Discrepancy[];
}) {
  if (!discrepancies.length) return null;
  return (
    <ReviewDetails summary={`Open discrepancies (${discrepancies.length})`}>
      {discrepancies.map((d) => (
        <p key={d.uuid}>{d.description}</p>
      ))}
    </ReviewDetails>
  );
}

function WorkOrderDetails({ orders }: { orders: WorkOrder[] }) {
  if (!orders.length) return null;
  return (
    <ReviewDetails summary={`Open work orders (${orders.length})`}>
      {orders.map((w) => (
        <p key={w.uuid}>
          <strong>{w.number}</strong> · {optionLabel(w.status)} ·{" "}
          {w.tasks.length} tasks
        </p>
      ))}
    </ReviewDetails>
  );
}

function ReviewDetails({
  summary,
  children,
}: {
  summary: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="preflight-review-details">
      <summary>
        <span>{summary}</span>
        <CaretDown
          className="preflight-review-caret"
          size={18}
          aria-hidden="true"
        />
      </summary>
      <div className="preflight-review-body">{children}</div>
    </details>
  );
}

// A counter at its limit reads as due, as the domain's overdue rule counts it.
function describeRemaining(
  remaining: number,
  unit: string,
  decimals?: number,
): string {
  const amount = Math.abs(remaining);
  const shown = decimals === undefined ? amount : amount.toFixed(decimals);
  return `${shown} ${unit} ${remaining <= 0 ? "overdue / due now" : "remaining"}`;
}
