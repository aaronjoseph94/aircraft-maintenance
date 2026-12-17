/**
 * Responsibility: The parts of the work order form that correct a closed
 *   order: the notice about job cards set back after close-out, the scope,
 *   item notes, parts delay and manual reference fields, the work performed
 *   wording and the required reason.
 * Layer: UI. React components; which changes are allowed is decided by
 *   src/domain/workOrderCorrection.ts and again by the server.
 * Dependencies: src/domain (workOrders, workOrderCards, workOrderCorrection,
 *   optionLabels, model), ./ui.tsx, ./design.tsx.
 */
import { optionLabel } from "../domain/optionLabels";
import type { Snapshot } from "../domain/model";
import { reopenedCards } from "../domain/workOrderCards";
import {
  closeoutDatesApart,
  recordedWorkPerformed,
} from "../domain/workOrderCorrection";
import {
  WORK_ORDER_TEXT_MAX_LENGTH,
  WORK_PERFORMED_MAX_LENGTH,
  type WorkOrder,
  type WorkTask,
} from "../domain/workOrders";
import { NoticeBar } from "./design";
import { Field } from "./ui";

/** The hint every field a correction cannot change carries. */
export const LOCKED_HINT = "Recorded at close-out. It cannot change.";

/** What a correction does, once, above the fields it may change. */
export const CORRECTION_NOTE =
  "A correction is saved as a revision with your reason. It does not change compliance, component records, job cards or parts.";

/** The hint on the close-out readings, which a correction cannot change. */
export const LOCKED_CLOSEOUT_HINT =
  "Recorded at close-out. A correction does not change compliance or component records.";

type ItemPatch = Partial<
  Pick<WorkTask, "notes" | "partsDelay" | "maintenanceReference">
>;

/**
 * Says which job cards were set back after the work order closed, one line
 * each; a card edit never reopens the order or changes its close-out.
 *
 * @param props.s - The snapshot holding the order's job cards.
 * @param props.order - The work order.
 * @returns Nothing for an open order or when no card was set back.
 */
export function ReopenedCardsNotice({
  s,
  order,
}: {
  s: Snapshot;
  order: WorkOrder;
}) {
  const cards = reopenedCards(s, order.uuid);
  if (!cards.length) return null;
  return (
    <NoticeBar tone="warn">
      {cards.map((card) => (
        <p key={card.uuid}>
          Job card {card.cardNumber} was set back to {optionLabel(card.status)}{" "}
          after this work order was closed.
        </p>
      ))}
    </NoticeBar>
  );
}

// Each date stays on one line: an ISO date breaks at its hyphen on a phone.
function DateList({ dates }: { dates: string[] }) {
  return dates.map((date, index) => (
    <span key={date}>
      {index > 0 && " and "}
      <span className="wo-nowrap">{date}</span>
    </span>
  ));
}

/**
 * Says that compliance and component records written at close-out keep the
 * date they were recorded under when the completion date differs, so the
 * person corrects them separately.
 *
 * @param props.order - The closed order.
 * @param props.completionDate - The completion date the order holds, or the
 *   one typed in the form before saving.
 * @returns Nothing when no close-out record carries a different date. For an
 *   order with component work it adds that the component close-out cannot be
 *   corrected while the dates differ.
 */
export function CloseoutDateNotice({
  order,
  completionDate,
}: {
  order: WorkOrder;
  completionDate: string;
}) {
  const dates = closeoutDatesApart(order, completionDate);
  if (!dates.length) return null;
  return (
    <NoticeBar tone="warn">
      <p>
        Compliance and component records from this close-out stay dated{" "}
        <DateList dates={dates} />. Correct them under Inspections and
        Components.
      </p>
      {!!order.closeout?.componentWork?.length && (
        <p>
          While the completion date differs, this order's component close-out
          cannot be corrected: set the date back first.
        </p>
      )}
    </NoticeBar>
  );
}

/**
 * The notices a closed order carries at its top: job cards set back after it
 * closed, and a completion date that now differs from its close-out records.
 *
 * @param props.s - The snapshot holding the order's job cards.
 * @param props.order - The work order; open orders show nothing.
 */
export function ClosedOrderNotices({
  s,
  order,
}: {
  s: Snapshot;
  order: WorkOrder;
}) {
  return (
    <>
      <ReopenedCardsNotice s={s} order={order} />
      <CloseoutDateNotice order={order} completionDate={order.completionDate} />
    </>
  );
}

/**
 * The closed order's scope, which a correction may change; the open form
 * keeps it in a hidden field.
 *
 * @param props.order - The closed order.
 */
export function CorrectionScope({ order }: { order: WorkOrder }) {
  return (
    <Field label="Scope">
      <textarea
        name="scope"
        defaultValue={order.scope}
        maxLength={WORK_ORDER_TEXT_MAX_LENGTH}
      />
    </Field>
  );
}

type ItemProps = {
  task: WorkTask;
  index: number;
  onChange: (patch: ItemPatch) => void;
};

/**
 * Each item's notes, parts delay and manual reference, which a correction may
 * change, and its status, which it cannot.
 *
 * @param props.tasks - The form's items, in order.
 * @param props.onChange - Receives an item's uuid and its changed fields.
 */
export function CorrectionItems({
  tasks,
  onChange,
}: {
  tasks: WorkTask[];
  onChange: (uuid: string, patch: ItemPatch) => void;
}) {
  if (!tasks.length) return null;
  return (
    <section aria-label="Item corrections">
      <h3>Item corrections</h3>
      <p className="muted">
        This work order is closed. Correct each item's notes, parts delay and
        manual reference here. Open a job card to correct it.
      </p>
      {tasks.map((task, index) => (
        <div key={task.uuid} className="panel work-order-task-card">
          <CorrectionItem
            task={task}
            index={index}
            onChange={(patch) => onChange(task.uuid, patch)}
          />
        </div>
      ))}
    </section>
  );
}

function CorrectionItem({ task, index, onChange }: ItemProps) {
  const label = (what: string) => `Task ${index + 1} ${what}`;
  return (
    <>
      <h4>
        Task {index + 1}: {task.description}
      </h4>
      <Field label={label("status")} hint={LOCKED_HINT}>
        <select value={task.status} disabled>
          <option value={task.status}>{optionLabel(task.status)}</option>
        </select>
      </Field>
      {(task.includeInLogbook ?? true) && (
        <Field label={label("maintenance manual reference")}>
          <input
            value={task.maintenanceReference ?? ""}
            maxLength={WORK_ORDER_TEXT_MAX_LENGTH}
            onChange={(e) => onChange({ maintenanceReference: e.target.value })}
          />
        </Field>
      )}
      <ItemNotes task={task} label={label} onChange={onChange} />
    </>
  );
}

function ItemNotes({
  task,
  label,
  onChange,
}: {
  task: WorkTask;
  label: (what: string) => string;
  onChange: (patch: ItemPatch) => void;
}) {
  return (
    <>
      <Field label={label("parts delay")}>
        <input
          value={task.partsDelay}
          maxLength={WORK_ORDER_TEXT_MAX_LENGTH}
          onChange={(e) => onChange({ partsDelay: e.target.value })}
        />
      </Field>
      <Field label={label("work notes")}>
        <textarea
          value={task.notes}
          maxLength={WORK_ORDER_TEXT_MAX_LENGTH}
          onChange={(e) => onChange({ notes: e.target.value })}
        />
      </Field>
    </>
  );
}

/**
 * The work performed wording the log book entry prints, which a correction
 * may rewrite; a completed order's recorded wording may not be cleared.
 *
 * @param props.s - The snapshot, for the wording an order without a close-out
 *   falls back to.
 * @param props.order - The closed order.
 */
export function CorrectionWording({
  s,
  order,
}: {
  s: Snapshot;
  order: WorkOrder;
}) {
  const recorded = recordedWorkPerformed(s, order);
  return (
    <Field
      label="Work performed / logbook wording"
      hint="Correct the written account here. The original task and job-card records are retained."
    >
      <textarea
        name="workPerformed"
        defaultValue={recorded}
        required={order.status === "completed" && !!recorded.trim()}
        rows={10}
        maxLength={WORK_PERFORMED_MAX_LENGTH}
      />
    </Field>
  );
}

/**
 * The reason every correction of a closed order records with the change.
 */
export function CorrectionReason() {
  return (
    <Field label="Reason for the change">
      <textarea name="reason" required maxLength={WORK_ORDER_TEXT_MAX_LENGTH} />
    </Field>
  );
}

/**
 * The wording a save names: the text typed, or nothing when it is the wording
 * the form opened with, so an untouched field never counts as a change.
 *
 * @param opened - The wording the form started with.
 * @param typed - The wording in the field now.
 * @returns The typed wording, trimmed, when it differs from the opening
 *   wording ignoring surrounding space; otherwise undefined.
 */
export function changedWording(
  opened: string,
  typed: string,
): string | undefined {
  return typed.trim() === opened.trim() ? undefined : typed.trim();
}
