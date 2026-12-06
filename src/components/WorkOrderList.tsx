/**
 * Responsibility: The work orders list: one row per order with its status,
 *   progress and requested work, sortable and paged.
 * Layer: UI. Presentational components; progress rules live in src/domain.
 * Dependencies: react, @phosphor-icons/react, src/domain (model,
 *   workOrders), ./DataTable, ./design,
 *   src/styles/screens/work-orders.css.
 *
 * The list is a real <table> at every width (work-orders.css stacks each row
 * into a card on narrow screens), because rows and cells are what people's
 * screen readers and the browser specs go by.
 */
import { useId, useMemo, useState } from "react";
import {
  CaretDown,
  CheckCircle,
  Circle,
  ClipboardText,
  Hourglass,
  Package,
  Prohibit,
  Wrench,
} from "@phosphor-icons/react";
import type { Snapshot } from "../domain/model";
import {
  workOrderProgress,
  type WorkOrder,
  type WorkTask,
} from "../domain/workOrders";
import {
  Pager,
  SortableTh,
  useTableView,
  type TableSorts,
  type TableView,
} from "./DataTable";
import {
  ProgressTrack,
  StatusPill,
  type IconType,
  type PillTone,
  type Tone,
} from "./design";
import "../styles/screens/work-orders.css";

type Status = WorkOrder["status"];
type Progress = ReturnType<typeof workOrderProgress>;
type OrderLine = { order: WorkOrder; progress: Progress };
type OrderView = TableView<OrderLine, keyof typeof ORDER_SORTS>;
type TasksToggle = { open: boolean; listId: string; onToggle: () => void };

// Gold marks an order that waits on parts, violet one that waits on an
// approval, and green only a finished one.
const STATUS_LOOK: Record<Status, { tone: PillTone; icon: IconType }> = {
  open: { tone: "neutral", icon: ClipboardText },
  "in-progress": { tone: "blue", icon: Wrench },
  "awaiting-approval": { tone: "review", icon: Hourglass },
  "parts-delay": { tone: "warn", icon: Package },
  completed: { tone: "good", icon: CheckCircle },
  cancelled: { tone: "neutral", icon: Prohibit },
};

const TASK_ICON: Record<WorkTask["status"], IconType> = {
  requested: Circle,
  "in-progress": Wrench,
  "parts-delay": Package,
  completed: CheckCircle,
  cancelled: Prohibit,
};

const ORDER_SORTS = {
  number: { type: "text", value: (l) => l.order.number },
  opened: { type: "date", value: (l) => l.order.dateOpened },
  supervisor: { type: "text", value: (l) => l.order.supervisor },
  work: { type: "number", value: (l) => share(l.progress) },
  discrepancies: {
    type: "number",
    value: (l) => l.progress.outstandingDiscrepancies,
  },
  partsDelays: { type: "number", value: (l) => l.progress.partsDelays },
  jobCards: { type: "number", value: (l) => l.progress.taskCardsTotal },
} satisfies TableSorts<OrderLine>;

/**
 * The work orders as a table: number and aircraft, status, a progress bar
 * with the count of finished tasks, and the order's facts. The task count is
 * a toggle that lists the order's tasks in place under its row.
 *
 * @param props.list - The orders, in the order shown until a column is
 *   sorted.
 * @param props.onSelect - Called with an order when its Details is pressed.
 * @param props.resetKey - The screen's filters; the list returns to page 1
 *   when it changes.
 * @returns A table named "Work orders" with one row per order, 10 a page.
 */
export function WorkOrderCards({
  s,
  list,
  onSelect,
  resetKey,
}: {
  s: Snapshot;
  list: WorkOrder[];
  onSelect: (order: WorkOrder) => void;
  resetKey?: string;
}) {
  const lines = useMemo(
    () =>
      list.map((order) => ({ order, progress: workOrderProgress(s, order) })),
    [s, list],
  );
  const view = useTableView(lines, ORDER_SORTS, { resetKey });
  return (
    <section className="wo-list wo-orders" aria-label="Work orders">
      <p className="wo-list-note">
        <strong>{list.length}</strong>{" "}
        {list.length === 1 ? "work order" : "work orders"}
      </p>
      <div className="wo-scroll">
        <table className="data-table">
          <OrderHead th={view.th} />
          {/* Not keyed by the view's motion key: a row's open task list is
              state that a remount would close. */}
          <tbody>
            {view.rows.map((line) => (
              <OrderRow key={line.order.uuid} line={line} onSelect={onSelect} />
            ))}
          </tbody>
        </table>
      </div>
      <Pager {...view.pager} label="Work order pages" />
    </section>
  );
}

/**
 * A work order's status as a pill: the status in words with its icon.
 *
 * @param props.status - Such as "parts-delay", shown as "Parts delay".
 */
export function WorkOrderStatusPill({
  status,
  className,
}: {
  status: Status;
  className?: string;
}) {
  const { tone, icon } = STATUS_LOOK[status];
  return (
    <StatusPill tone={tone} icon={icon} className={className}>
      {statusLabel(status)}
    </StatusPill>
  );
}

function OrderHead({ th }: { th: OrderView["th"] }) {
  return (
    <thead>
      <tr>
        <SortableTh {...th("number")}>Work order</SortableTh>
        <SortableTh {...th("opened")}>Opened / status</SortableTh>
        <SortableTh {...th("supervisor")}>Supervisor</SortableTh>
        <SortableTh {...th("work")}>Requested work</SortableTh>
        <SortableTh {...th("discrepancies")}>Open discrepancies</SortableTh>
        <SortableTh {...th("partsDelays")}>Parts delays</SortableTh>
        <SortableTh {...th("jobCards")}>Job cards</SortableTh>
        <SortableTh>Actions</SortableTh>
        <SortableTh>Tasks</SortableTh>
      </tr>
    </thead>
  );
}

function OrderRow({
  line: { order: w, progress },
  onSelect,
}: {
  line: OrderLine;
  onSelect: (order: WorkOrder) => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const toggle = w.tasks.length
    ? { open, listId, onToggle: () => setOpen(!open) }
    : undefined;
  return (
    <tr>
      <OrderFacts order={w} />
      <ProgressCell
        progress={progress}
        done={w.status === "completed"}
        toggle={toggle}
      />
      <CountCell label="Open discrepancies" tone="warn">
        {progress.outstandingDiscrepancies}
      </CountCell>
      <CountCell label="Parts delays" tone="warn">
        {progress.partsDelays}
      </CountCell>
      <td className="wo-nowrap" data-label="Job cards">
        {progress.taskCardsCompleted} of {progress.taskCardsTotal}
      </td>
      <td className="wo-actions">
        <button className="button small" onClick={() => onSelect(w)}>
          Details
        </button>
      </td>
      <td className="wo-tasks">
        <OrderTasks id={listId} tasks={w.tasks} open={open} />
      </td>
    </tr>
  );
}

function OrderFacts({ order: w }: { order: WorkOrder }) {
  return (
    <>
      <td className="wo-lead">
        <strong>{w.number}</strong>
        <small>{w.aircraft.registration}</small>
      </td>
      <td className="wo-opened" data-label="Opened">
        {w.dateOpened}
        <WorkOrderStatusPill status={w.status} className="wo-status" />
      </td>
      <td className="wo-supervisor" data-label="Supervisor">
        <span title={w.supervisor || undefined}>
          {w.supervisor || "Unassigned"}
        </span>
        <small>{w.priority}</small>
      </td>
    </>
  );
}

function ProgressCell({
  progress,
  done,
  toggle,
}: {
  progress: Progress;
  done: boolean;
  toggle?: TasksToggle;
}) {
  const { completed, total } = progress;
  const count = `${completed} of ${total} ${total === 1 ? "task" : "tasks"}`;
  return (
    <td className="wo-progress">
      {toggle ? (
        <TasksButton toggle={toggle}>{count}</TasksButton>
      ) : (
        <span>{count}</span>
      )}
      <ProgressTrack tone={done ? "good" : "blue"} value={share(progress)} />
    </td>
  );
}

function TasksButton({
  toggle: { open, listId, onToggle },
  children: count,
}: {
  toggle: TasksToggle;
  children: string;
}) {
  return (
    <button
      type="button"
      className="wo-tasks-toggle"
      aria-expanded={open}
      aria-controls={listId}
      onClick={onToggle}
    >
      <span className="sr-only">Requested work: </span>
      <span>{count}</span>
      <CaretDown size={14} aria-hidden="true" />
    </button>
  );
}

// A count of zero is muted; any other count is a chip in the given tone, so
// the figure never rests on colour alone.
function CountCell({
  label,
  tone,
  children: count,
}: {
  label: string;
  tone: Tone;
  children: number;
}) {
  return (
    <td data-label={label}>
      {count ? (
        <StatusPill tone={tone}>{count}</StatusPill>
      ) : (
        <span className="wo-zero">{count}</span>
      )}
    </td>
  );
}

// The list stays in the page while folded, so finding an order by one of its
// tasks still works.
function OrderTasks({
  id,
  tasks,
  open,
}: {
  id: string;
  tasks: WorkTask[];
  open: boolean;
}) {
  if (!tasks.length) return null;
  return (
    <ul id={id} hidden={!open}>
      {tasks.map((task) => (
        <TaskLine key={task.uuid} task={task} />
      ))}
    </ul>
  );
}

function TaskLine({ task }: { task: WorkTask }) {
  const Icon = TASK_ICON[task.status];
  const done = task.status === "completed";
  return (
    <li className={done ? "done" : undefined}>
      <Icon size={18} aria-hidden="true" />
      <span>{task.description}</span>
      <small>
        {statusLabel(task.status)}
        {task.partsDelay && `: ${task.partsDelay}`}
      </small>
    </li>
  );
}

// The finished share of an order's tasks, 0 for an order without tasks.
function share({ completed, total }: Progress) {
  return total ? completed / total : 0;
}

// "parts-delay" reads "Parts delay".
function statusLabel(status: string): string {
  const words = status.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
