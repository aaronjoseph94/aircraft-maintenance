/**
 * Responsibility: The summary, parts and actions cells of an inspection list
 *   row: title, status and facts; parts availability; every row action.
 * Layer: UI. React components; schedule rules live in src/domain.
 * Dependencies: react, @phosphor-icons/react, src/domain (model,
 *   inspectionSummary, partsRequests), ./design, ./Manuals, ./RequiredParts,
 *   ./PartsRequests, ./PurchaseOrders, ./TaskCards, ./WorkOrders.
 */
import type { ReactNode } from "react";
import { Airplane, Check } from "@phosphor-icons/react";
import type { Aircraft, Inspection } from "../domain/model";
import type { RequestSource } from "../domain/partsRequests";
import { summarizeInspection } from "../domain/inspectionSummary";
import { StatusPill, type IconType, type Tone } from "./design";
import { ManualLink } from "./Manuals";
import { PartsAvailability } from "./RequiredParts";
import { RequestPartsButton } from "./PartsRequests";
import { InspectionPOButton } from "./PurchaseOrders";
import { LinkedTaskCards } from "./TaskCards";
import { AddToWorkOrder } from "./WorkOrders";

/** How a schedule's status reads: its pill's word, tone and icon. */
export type InspectionLook = { label: string; tone: Tone; icon: IconType };

type RowRecord = { inspection: Inspection; aircraft: Aircraft };

/**
 * The row's first cell: the title with its aircraft and status beside it,
 * then the description's notes and the schedule's facts (interval, source,
 * manual reference, materials), each shown only when the record has it.
 *
 * @param props.look - The status pill, archived included.
 */
export function InspectionSummaryCell({
  inspection: i,
  aircraft: a,
  look,
}: RowRecord & { look: InspectionLook }) {
  const summary = summarizeInspection(i);
  return (
    <td role="cell" className="mx-insp-main">
      <span className="mx-insp-heading">
        <strong className="mx-insp-title">
          {i.reference || i.description}
        </strong>
        <span className="mx-insp-chip">
          <Airplane size={14} aria-hidden="true" />
          {a.registration}
        </span>
        {i.usageMeter === "collective" && (
          <span className="mx-insp-chip">Collective time</span>
        )}
        <StatusPill tone={look.tone} icon={look.icon}>
          {look.label}
        </StatusPill>
      </span>
      {summary.notes && <span className="mx-insp-notes">{summary.notes}</span>}
      <dl className="mx-insp-facts">
        <InspectionFact label="Interval">{summary.repeat}</InspectionFact>
        <InspectionFact label="Source">{summary.source}</InspectionFact>
        <InspectionFact label="Manual">
          {i.manualReference && <ManualLink reference={i.manualReference} />}
        </InspectionFact>
        <InspectionFact label="Materials">{i.materials}</InspectionFact>
      </dl>
    </td>
  );
}

/**
 * The row's parts cell: availability of the schedule's required parts, or
 * of its parts request's lines, as a small table under its badge. Empty
 * (and hidden) without parts.
 */
export function InspectionPartsCell({
  inspection: i,
}: {
  inspection: Inspection;
}) {
  return (
    <td role="cell" className="mx-insp-parts">
      <PartsAvailability
        parts={i.requiredParts}
        source={inspectionSource(i.uuid)}
        layout="table"
      />
    </td>
  );
}

/**
 * The row's actions on one line: Complete and Details, then the parts and
 * work tools (parts / repair requests, purchase order, job card templates,
 * add to work order), each keeping its own permission and offline rules.
 *
 * @param props.completable - Whether Complete shows: a live schedule the
 *   user may maintain.
 * @param props.urgent - Fills Complete, for due-soon and overdue schedules.
 * @param props.writable - Online and connected; Complete is disabled
 *   without it.
 * @param props.onOpen - Opens the schedule's dialog, to record completion
 *   when `completing`.
 */
export function InspectionActionsCell({
  inspection: i,
  aircraft: a,
  completable,
  urgent,
  writable,
  onOpen,
}: RowRecord & {
  completable: boolean;
  urgent: boolean;
  writable: boolean;
  onOpen: (completing: boolean) => void;
}) {
  return (
    <td role="cell" className="mx-insp-actions">
      <span className="mx-insp-main-actions">
        {completable && (
          <button
            className={"button small" + (urgent ? " primary" : "")}
            disabled={!writable}
            onClick={() => onOpen(true)}
          >
            <Check size={16} aria-hidden="true" />
            Complete
          </button>
        )}
        <button className="button small" onClick={() => onOpen(false)}>
          Details
        </button>
      </span>
      <InspectionTools inspection={i} aircraft={a} />
    </td>
  );
}

/**
 * The parts-request source an inspection's requests are filed under.
 *
 * @param uuid - The schedule's uuid.
 */
export function inspectionSource(uuid: string): RequestSource {
  return { kind: "inspection", uuid, workOrderUuid: "" };
}

function InspectionFact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  if (!children) return null;
  return (
    <div className="mx-insp-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function InspectionTools({ inspection: i, aircraft: a }: RowRecord) {
  return (
    <span className="mx-insp-tools">
      <RequestPartsButton source={inspectionSource(i.uuid)} />
      <InspectionPOButton inspection={i} />
      <LinkedTaskCards
        aircraftUuid={a.uuid}
        link={{ kind: "inspection", uuid: i.uuid }}
      />
      {!i.archived && (
        <AddToWorkOrder
          aircraftUuid={a.uuid}
          source={{ kind: "inspection", uuid: i.uuid }}
        />
      )}
    </span>
  );
}
