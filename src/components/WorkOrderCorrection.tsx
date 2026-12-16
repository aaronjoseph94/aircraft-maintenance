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
import { recordedWorkPerformed } from "../domain/workOrderCorrection";
import {
  WORK_ORDER_TEXT_MAX_LENGTH,
  type WorkOrder,
  type WorkTask,
} from "../domain/workOrders";
import { NoticeBar } from "./design";
import { Field } from "./ui";

/** The hint every field a correction cannot change carries. */
export const LOCKED_HINT = "Recorded at close-out. It cannot change.";

const WORDING_MAX_LENGTH = 100_000;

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

/**
 * The closed order's scope, which a correction may change; the open form
 * keeps it in a hidden field.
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
      {tasks.map((task, index) => (
        <CorrectionItem
          key={task.uuid}
          task={task}
          index={index}
          onChange={(patch) => onChange(task.uuid, patch)}
        />
      ))}
    </section>
  );
}

function CorrectionItem({
  task,
  index,
  onChange,
}: {
  task: WorkTask;
  index: number;
  onChange: (patch: ItemPatch) => void;
}) {
  const label = (what: string) => `Task ${index + 1} ${what}`;
  return (
    <div className="panel work-order-task-card">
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
    </div>
  );
}

/**
 * The work performed wording the log book entry prints, which a correction
 * may rewrite; a completed order's recorded wording may not be cleared.
 *
 * @param props.s - The snapshot, for the wording an order without a close-out
 *   falls back to.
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
        maxLength={WORDING_MAX_LENGTH}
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
 */
export function changedWording(
  opened: string,
  typed: string,
): string | undefined {
  return typed.trim() === opened.trim() ? undefined : typed.trim();
}
