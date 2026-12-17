/**
 * Responsibility: The inspections screen (schedules, due limits, completion)
 *   and the inventory screen (stock, stored components, storage locations,
 *   stock movements and attachments).
 * Layer: UI. React components; schedule and stock rules live in src/domain.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store.ts, src/domain (model, management, maintenance, forecast,
 *   shelfLife, componentInventory, partsPlanning, ata, programs, addresses,
 *   costs, inventoryAttachments, remainingMeters, rejection, fieldDiff,
 *   keepMineRules), sibling screens' parts (Components, PartsRequests,
 *   InspectionRowCells, Manuals, RequiredParts, StockCostFields, Inventory*,
 *   TaskCsvImport), ./RemainingMeter, ./ui, ./design, ./statusTone and
 *   ./DataTable.
 *
 * Record lists keep real <table> markup restyled as CSS-grid cards, with
 * explicit table roles because some browsers drop table semantics when display
 * changes; .oxlintrc.json turns off the two jsx-a11y rules those roles trip.
 */
import { ScheduleTracking } from "./ScheduleTracking";
import { CalendarExemptionFields } from "./CalendarExemptionFields";
import { AddressFields } from "./AddressFields";
import { addressFromForm } from "../domain/addresses";
import { formatCents } from "../domain/costs";
import { CENTS_PER_DOLLAR } from "../domain/costs/units";
import { RequestPartsButton } from "./PartsRequests";
import { InventoryPrintButtons } from "./InventoryPrinting";
import { ScanButton } from "./InventoryScanner";
import {
  EXPIRING_SOON_DAYS,
  matchesShelfLife,
  shelfLifeLabels,
  shelfLifeStatus,
  usableQuantity,
  type ShelfLife,
} from "../domain/shelfLife";
import { Link, useSearch, useNavigate } from "@tanstack/react-router";
import { ComponentForm, ServiceForm } from "./Components";
import { componentStorage } from "../domain/componentInventory";
import { validateInventoryFile } from "../domain/inventoryAttachments";
import { useWorkspace } from "../data/store";
import type { Backend } from "../data/backend";
import {
  InventoryAttachments,
  InventoryFilePicker,
} from "./InventoryAttachments";
import {
  maintenancePartsPlans,
  plannedNeedsFor,
} from "../domain/partsPlanning";
import { PartsAvailability, requiredPartsFromForm } from "./RequiredParts";
import { StockCostFields } from "./StockCostFields";
import { TaskCsvImportButton } from "./TaskCsvImport";
import { ManualReferenceFields, manualReferenceFromForm } from "./Manuals";
import {
  InspectionActionsCell,
  InspectionPartsCell,
  InspectionSummaryCell,
  inspectionSource,
  type InspectionLook,
} from "./InspectionRowCells";
import { managesInventory, programPermission } from "../domain/programs";
import { ataChapterSchema } from "../domain/ata";
import { AtaChapterField } from "./AtaChapterField";
import {
  useState,
  useEffect,
  useId,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import {
  can,
  hours,
  recordedTotalSeconds,
  type Aircraft,
  type Inspection,
  type Snapshot,
} from "../domain/model";
import { Rejection } from "../domain/rejection";
import {
  INSPECTION_REFERENCE_MAX_LENGTH,
  PURCHASE_REFERENCE_MAX_LENGTH,
  STOCK_VENDOR_MAX_LENGTH,
  inspectionCounters,
  inventoryCounts,
  mayMaintain,
  needsReorder,
  stockSchema,
  tracksLandings,
  type Component,
  type ManagedRecord,
  type ManagementCommand,
  type Stock,
  type Location,
} from "../domain/management";
import {
  inspectionDueDate,
  inspectionStatus,
  inspectionStatusLabels,
  type InspectionDimension,
} from "../domain/maintenance";
import { inspectionProjections } from "../domain/forecast";
import {
  inspectionRemainingMeters,
  type RemainingMeter as RemainingMeterValue,
} from "../domain/remainingMeters";
import { RemainingMeter } from "./RemainingMeter";
import { AsyncForm, Field, Modal, errorText, value } from "./ui";
import {
  useStaleSave,
  type StaleSaveAttempt,
  type StaleSaveOptions,
} from "./StaleSave";
import type { FieldSpecs } from "../domain/fieldDiff";
import { INSPECTION_KEEP_MINE } from "../domain/keepMineRules";
import {
  EmptyState,
  IconTile,
  ListCard,
  NoticeBar,
  PageHeader,
  SearchField,
  Segmented,
  StatTile,
  StatsStrip,
  StatusPill,
  Switch,
  Toolbar,
  useBreakpoint,
  type IconType,
  type Tone,
} from "./design";
import { dueTone } from "./statusTone";
import { Pager, SortableTh, usePagedList, type ThSortProps } from "./DataTable";
import {
  Airplane,
  Archive,
  ArrowsDownUp,
  CalendarBlank,
  CalendarCheck,
  ClipboardText,
  Clock,
  Drop,
  Engine,
  Hourglass,
  MapPin,
  PencilSimple,
  Plus,
  SortAscending,
  SortDescending,
  Stack,
  Warehouse,
  Warning,
  WifiSlash,
} from "@phosphor-icons/react";
import { FactLabel, IconSelect } from "./MaintenanceUi";
import "../styles/screens/maintenance.css";
import {
  today,
  NumberField,
  num,
  secs,
  History,
  useManagement,
  Reason,
} from "./ManagementShared";
export { Components } from "./Components";

const HOUR_SECONDS = 3600;
const UNMEASURED: ReturnType<typeof inspectionStatus> = {
  hoursRemaining: undefined,
  cyclesRemaining: undefined,
  landingsRemaining: undefined,
  daysRemaining: undefined,
  status: "unknown",
};

type Basis = "h" | "cycles" | "landings" | "days";
const DIMENSION_OF_BASIS: Record<Basis, InspectionDimension> = {
  h: "hours",
  cycles: "cycles",
  landings: "landings",
  days: "days",
};
const units: Record<Basis, [string, string]> = {
  h: ["h", "h"],
  cycles: ["cycle", "cycles"],
  landings: ["landing", "landings"],
  days: ["day", "days"],
};

/**
 * The inspections screen: every schedule of one or all aircraft, sorted by
 * phase or by a due limit, with how much of each interval is used, and the
 * dialogs to create, edit and record completion of a schedule.
 *
 * @returns The screen. Saving and completing call `backend.manage`
 *   (`inspection.save`, `inspection.complete`), which the server audits; every
 *   change needs a connection and maintenance permission on the aircraft.
 */
export function Inspections() {
  const { s, writable, execute } = useManagement();
  const screen = useInspectionScreen();
  const editable = s.aircraft.filter((a) => can(s, a.uuid, "maintenance"));
  const { list, measures } = useInspectionList(s, screen);
  const props = { s, writable, screen, editable, measures };
  return (
    <>
      <InspectionsHeader {...props} />
      {list.length > 0 && <InspectionStats measures={measures} list={list} />}
      <InspectionFilters
        s={s}
        screen={screen}
        measures={measures}
        list={list}
      />
      {!writable && <CachedNotice />}
      {list.length ? (
        <InspectionList {...props} list={list} />
      ) : (
        <EmptyState title="No inspection schedules">
          Create a schedule after an aircraft is configured.
        </EmptyState>
      )}
      <InspectionPartsRequest screen={screen} />
      {screen.selected && (
        <InspectionDialog
          {...props}
          selected={screen.selected}
          execute={execute}
        />
      )}
    </>
  );
}

function InspectionPartsRequest({ screen }: { screen: InspectionScreen }) {
  if (!screen.requestInspectionUuid) return null;
  return (
    <RequestPartsButton
      key={screen.requestInspectionUuid}
      initialOpen
      label="Add parts / repair request"
      source={inspectionSource(screen.requestInspectionUuid)}
      onClose={() => screen.setRequestInspectionUuid("")}
    />
  );
}

/**
 * The inventory screen for those who manage the inventory: stock and stored
 * components with shelf life, reorder and planned needs, storage locations,
 * and the dialogs to create, move and attach files to them. A link to one
 * item (`?item=`) opens it.
 *
 * @returns The screen, or a notice for anyone else. Saving and moving call
 *   `backend.manage` (`record.save`, `stock.move`) and attachments
 *   `backend.attachInventoryFile`; every change needs a connection.
 */
export function Inventory() {
  const backend = useWorkspace((state) => state.backend);
  const files = useInventoryFiles();
  const { s, writable, execute } = useManagement();
  const view = useInventoryView();
  const link = useLinkedItem(s, view, files);
  if (!managesInventory(s))
    return (
      <EmptyState title="Maintenance access required">
        Members with maintenance permission manage the inventory of the active
        Flight Program. Ask a Flight Program administrator for a group that
        grants it.
      </EmptyState>
    );
  const stock = inventoryStock(s);
  const props = { s, writable, execute, backend: backend!, files, view, link };
  return (
    <>
      <InventoryHeader {...props} stock={stock} />
      {link.linked.item && !link.linkedRecord && (
        <LinkedItemNotice {...props} />
      )}
      <InventoryStats stock={stock} />
      <InventoryFilters view={view} />
      <InventoryList {...props} stock={stock} />
      <StorageLocations locations={stock.locations} view={view} />
      {view.selected && <InventoryDialog {...props} stock={stock} />}
    </>
  );
}

function CachedNotice() {
  return (
    <NoticeBar tone="neutral" icon={WifiSlash}>
      Cached schedules are available. Reconnect to make changes.
    </NoticeBar>
  );
}

/** "8.8 h remaining", "3 landings overdue", "Due today". */
function remainingLabel(value: number, basis: Basis) {
  if (value === 0) return basis === "days" ? "Due today" : "Due now";
  const amount = Math.abs(value);
  const [one, many] = units[basis];
  const text =
    basis === "h"
      ? `${hours(amount * HOUR_SECONDS)} h`
      : `${amount} ${amount === 1 ? one : many}`;
  return `${text} ${value < 0 ? "overdue" : "remaining"}`;
}

type StatusName = ReturnType<typeof inspectionStatus>["status"];
type StatusCounts = Record<StatusName, number>;

// Most pressing first, as the filter pills and the summary tiles read.
const STATUS_ORDER: readonly StatusName[] = [
  "overdue",
  "due-soon",
  "scheduled",
  "unknown",
];
const STATUS_ICONS: Record<StatusName, IconType> = {
  overdue: Warning,
  "due-soon": Clock,
  scheduled: CalendarCheck,
  unknown: CalendarBlank,
};
const ALL_STATUSES = "";
const PHASE_SORT = "phase";
const DATE_SORT = "date";

function inspectionLook(
  status: ReturnType<typeof inspectionStatus>["status"],
  archived?: boolean,
): InspectionLook {
  if (archived) return { label: "Archived", tone: "neutral", icon: Archive };
  return {
    label: inspectionStatusLabels[status],
    tone: dueTone(status),
    icon: STATUS_ICONS[status],
  };
}

type InspectionScreen = ReturnType<typeof useInspectionScreen>;
type InspectionProps = {
  s: Snapshot;
  writable: boolean;
  screen: InspectionScreen;
  editable: Aircraft[];
  measures: Measures;
};
type Measured = ReturnType<typeof measureInspection>;
/** Each listed schedule's aircraft and status, by schedule uuid. */
type Measures = Map<string, Measured>;
type ListKeys = Pick<
  InspectionScreen,
  "filter" | "showArchived" | "sortBy" | "sortDescending"
>;

function useInspectionScreen() {
  const [requestInspectionUuid, setRequestInspectionUuid] = useState("");
  const [filter, setFilter] = useState(""),
    [selected, setSelected] = useState<Inspection | "new" | null>(null),
    [complete, setComplete] = useState(false),
    [showArchived, setShowArchived] = useState(false),
    [sortBy, setSortBy] = useState(PHASE_SORT),
    [sortDescending, setSortDescending] = useState(false),
    [status, setStatus] = useState(ALL_STATUSES);
  const open = (inspection: Inspection | "new", completing: boolean) => {
    setSelected(inspection);
    setComplete(completing);
  };
  return {
    ...{ requestInspectionUuid, setRequestInspectionUuid, filter, setFilter },
    ...{ selected, setSelected, complete, setComplete, open },
    ...{ showArchived, setShowArchived, sortBy, setSortBy },
    ...{ sortDescending, setSortDescending, status, setStatus },
  };
}

// The listed schedules, and each one measured once: the counts, the status
// filter and the rows all read the same measures.
function useInspectionList(s: Snapshot, screen: InspectionScreen) {
  const { filter, showArchived, sortBy, sortDescending } = screen;
  const list = useMemo(
    () =>
      sortedInspections(s, { filter, showArchived, sortBy, sortDescending }),
    [s, filter, showArchived, sortBy, sortDescending],
  );
  const measures = useMemo(
    (): Measures => new Map(list.map((i) => [i.uuid, measureInspection(s, i)])),
    [s, list],
  );
  return { list, measures };
}

function measureOf(measures: Measures, i: Inspection): Measured {
  const measured = measures.get(i.uuid);
  if (!measured)
    throw new Error(`Inspection ${i.uuid} is not among the listed schedules.`);
  return measured;
}

// How many live schedules hold each status. An archived schedule has no
// live status, so it is counted nowhere.
function statusCounts(measures: Measures, list: Inspection[]): StatusCounts {
  const counts = { overdue: 0, "due-soon": 0, scheduled: 0, unknown: 0 };
  for (const i of list) {
    if (!i.archived) counts[measureOf(measures, i).status.status] += 1;
  }
  return counts;
}

function withStatus(measures: Measures, list: Inspection[], status: string) {
  if (status === ALL_STATUSES) return list;
  return list.filter(
    (i) => !i.archived && measureOf(measures, i).status.status === status,
  );
}

function sortedInspections(
  s: Snapshot,
  { filter, showArchived, sortBy, sortDescending }: ListKeys,
) {
  const direction = sortDescending ? -1 : 1;
  return s.inspections
    .filter(
      (i) =>
        (!filter || i.aircraftUuid === filter) && (showArchived || !i.archived),
    )
    .sort((a, b) =>
      sortBy === PHASE_SORT
        ? direction * phaseCompare(a, b)
        : compareDue(a, b, sortBy, direction),
    );
}

// "Phase 2" sorts by its phase number; other references sort by themselves.
function phaseCompare(a: Inspection, b: Inspection) {
  const phase = (i: Inspection) =>
    i.reference.match(/\bphase\s+([\da-z]+)/i)?.[1] ?? i.reference;
  return (
    phase(a).localeCompare(phase(b), undefined, {
      numeric: true,
      sensitivity: "base",
    }) || a.reference.localeCompare(b.reference, undefined, { numeric: true })
  );
}

// Missing deadlines stay last in either direction. Never compare unlike units.
function compareDue(
  a: Inspection,
  b: Inspection,
  sortBy: string,
  direction: number,
) {
  const av = dueValue(a, sortBy),
    bv = dueValue(b, sortBy);
  if (av === undefined) return bv === undefined ? phaseCompare(a, b) : 1;
  if (bv === undefined) return -1;
  return direction * (av < bv ? -1 : av > bv ? 1 : 0) || phaseCompare(a, b);
}

function dueValue(i: Inspection, sortBy: string) {
  if (sortBy === DATE_SORT) return inspectionDueDate(i) || undefined;
  if (sortBy === "hours") return i.dueSeconds;
  if (sortBy === "landings") return i.dueLandings;
  return i.dueCycles;
}

function InspectionsHeader({ writable, screen, editable }: InspectionProps) {
  return (
    <PageHeader
      eyebrow="MAINTENANCE"
      title="Inspections"
      description="Schedules, compliance records and materials."
      actions={
        <>
          <TaskCsvImportButton initialKind="inspection" />
          <Link to="/inspection-templates" className="button">
            <ClipboardText size={18} aria-hidden="true" />
            Templates
          </Link>
          <button
            className="button primary"
            disabled={!writable || !editable.length}
            onClick={() => screen.open("new", false)}
          >
            <Plus size={18} aria-hidden="true" />
            New inspection
          </button>
        </>
      }
    />
  );
}

// The counts stay on screen whatever page or status the list shows, so an
// overdue schedule on a later page is never out of sight unannounced.
function InspectionStats({
  measures,
  list,
}: {
  measures: Measures;
  list: Inspection[];
}) {
  const counts = statusCounts(measures, list);
  const shown = STATUS_ORDER.filter(
    (status) => status !== "unknown" || counts.unknown > 0,
  );
  return (
    <StatsStrip className="mx-stats">
      <StatTile label="Schedules" value={list.length} />
      {shown.map((status) => (
        <StatTile
          key={status}
          label={
            <>
              <span
                className={"mx-stat-dot mx-tone-" + dueTone(status)}
                aria-hidden="true"
              />
              {inspectionStatusLabels[status]}
            </>
          }
          value={counts[status]}
        />
      ))}
    </StatsStrip>
  );
}

function StatusFilter({
  measures,
  screen,
  list,
}: Pick<InspectionProps, "measures" | "screen"> & { list: Inspection[] }) {
  const counts = statusCounts(measures, list);
  const options = STATUS_ORDER.filter(
    (status) => counts[status] > 0 || status === screen.status,
  ).map((status) => ({
    value: status as string,
    label: inspectionStatusLabels[status],
    count: counts[status],
  }));
  return (
    <Segmented
      className="mx-status-filter"
      label="Filter by status"
      value={screen.status}
      onChange={screen.setStatus}
      options={[
        { value: ALL_STATUSES, label: "All", count: list.length },
        ...options,
      ]}
    />
  );
}

// One row: the status pills on the left, the list's selects and switch on
// the right; it wraps on narrower screens rather than scrolling the page.
function InspectionFilters({
  s,
  screen,
  measures,
  list,
}: Pick<InspectionProps, "s" | "screen" | "measures"> & {
  list: Inspection[];
}) {
  return (
    <Toolbar
      className="mx-insp-filters"
      end={
        <>
          <AircraftSelect s={s} screen={screen} />
          <SortSelect screen={screen} />
          <SortOrderSelect screen={screen} />
          <Switch
            label="Show archived"
            checked={screen.showArchived}
            onChange={screen.setShowArchived}
          />
        </>
      }
    >
      {list.length > 0 && (
        <StatusFilter measures={measures} screen={screen} list={list} />
      )}
    </Toolbar>
  );
}

function AircraftSelect({ s, screen }: Pick<InspectionProps, "s" | "screen">) {
  return (
    <IconSelect
      icon={Airplane}
      label="Aircraft"
      value={screen.filter}
      onChange={screen.setFilter}
    >
      <option value="">All aircraft</option>
      {s.aircraft.map((a) => (
        <option key={a.uuid} value={a.uuid}>
          {a.registration}
        </option>
      ))}
    </IconSelect>
  );
}

function SortOrderSelect({ screen }: { screen: InspectionScreen }) {
  const { sortDescending } = screen;
  return (
    <IconSelect
      icon={sortDescending ? SortDescending : SortAscending}
      label="Sort order"
      value={sortDescending ? "descending" : "ascending"}
      onChange={(v) => screen.setSortDescending(v === "descending")}
    >
      <option value="ascending">Ascending</option>
      <option value="descending">Descending</option>
    </IconSelect>
  );
}

function SortSelect({ screen }: { screen: InspectionScreen }) {
  return (
    <IconSelect
      icon={ArrowsDownUp}
      label="Sort inspections by"
      value={screen.sortBy}
      onChange={screen.setSortBy}
    >
      <option value={PHASE_SORT}>Phase</option>
      <option value={DATE_SORT}>Next due date</option>
      <option value="hours">Next due hours</option>
      <option value="cycles">Next due cycles</option>
      <option value="landings">Next due landings</option>
    </IconSelect>
  );
}

// Ten schedules a page, in the order the sort selects and headers give. The status
// pills above carry every count and reach any schedule on a later page.
function InspectionList(props: InspectionProps & { list: Inspection[] }) {
  const { measures, screen } = props;
  const matching = withStatus(measures, props.list, screen.status);
  const page = usePagedList(matching, inspectionViewKey(screen));
  if (!matching.length)
    return (
      <EmptyState
        title="No inspections match these filters"
        action={
          <button
            className="button primary"
            onClick={() => screen.setStatus(ALL_STATUSES)}
          >
            Show all
          </button>
        }
      >
        No listed schedule holds this status.
      </EmptyState>
    );
  return (
    <section className="mx-insp-card ds-rows" aria-label="Inspection list">
      <InspectionTable
        {...props}
        list={page.items}
        motionKey={page.motionKey}
      />
      <Pager {...page.pager} label="Inspection pages" className="no-print" />
    </section>
  );
}

function inspectionViewKey(screen: InspectionScreen) {
  const { filter, status, sortBy, sortDescending, showArchived } = screen;
  return [filter, status, sortBy, sortDescending, showArchived].join("|");
}

function InspectionTable(
  props: InspectionProps & { list: Inspection[]; motionKey: string },
) {
  const projected = inspectionProjections(props.s);
  // Below desktop width the header is visually hidden, and a focusable
  // button there would take keyboard focus out of sight; the sort selects
  // above the list serve every width.
  const sortable = useBreakpoint() === "desktop";
  const sorts = sortable ? inspectionHeaderSorts(props.screen) : undefined;
  return (
    <table className="mx-insp-table" role="table" aria-label="Inspections">
      <thead className="mx-insp-head" role="rowgroup">
        <tr role="row">
          <SortableTh role="columnheader" {...sorts?.inspection}>
            Inspection
          </SortableTh>
          <SortableTh role="columnheader" {...sorts?.due}>
            Next due
          </SortableTh>
          <SortableTh role="columnheader" className="sr-only">
            Parts
          </SortableTh>
          <SortableTh role="columnheader" className="sr-only">
            Actions
          </SortableTh>
        </tr>
      </thead>
      <tbody role="rowgroup" key={props.motionKey} className="dt-body">
        {props.list.map((i) => (
          <InspectionRow
            key={i.uuid}
            {...props}
            inspection={i}
            projected={projected}
          />
        ))}
      </tbody>
    </table>
  );
}

// The column headers drive the same sort as the selects, so both always
// show one order. "Next due" owns every due-limit sort and starts with the
// date; a third click returns to the default phase order.
function inspectionHeaderSorts(screen: InspectionScreen) {
  return {
    inspection: headerSort(screen, (by) => by === PHASE_SORT, PHASE_SORT),
    due: headerSort(screen, (by) => by !== PHASE_SORT, DATE_SORT),
  };
}

function headerSort(
  screen: InspectionScreen,
  owns: (sortBy: string) => boolean,
  first: string,
): ThSortProps {
  const active = owns(screen.sortBy);
  const sortTo = (sortBy: string, descending: boolean) => {
    screen.setSortBy(sortBy);
    screen.setSortDescending(descending);
  };
  return {
    sort: active ? (screen.sortDescending ? "desc" : "asc") : null,
    onSort: () => {
      if (!active) return sortTo(first, false);
      if (!screen.sortDescending) return sortTo(screen.sortBy, true);
      sortTo(PHASE_SORT, false);
    },
  };
}

type DueLine = {
  key: string;
  due: string;
  basis?: string;
  remaining?: number;
  unit?: Basis;
};
type Projections = ReturnType<typeof inspectionProjections>;
type RowProps = InspectionProps & {
  inspection: Inspection;
  aircraft: Aircraft;
  look: InspectionLook;
};

function InspectionRow({
  projected,
  ...props
}: InspectionProps & {
  inspection: Inspection;
  projected: Projections;
}) {
  const { s, measures, screen, inspection: i } = props;
  const { aircraft: a, status } = measureOf(measures, i);
  const look = inspectionLook(status.status, i.archived);
  const row = { ...props, aircraft: a, look };
  return (
    <tr role="row" className="mx-insp-row">
      <InspectionSummaryCell inspection={i} aircraft={a} look={look} />
      <DueCell {...row} status={status} projected={projected} />
      <InspectionPartsCell inspection={i} />
      <InspectionActionsCell
        inspection={i}
        aircraft={a}
        completable={!i.archived && can(s, a.uuid, "maintenance")}
        // One filled button per row, and only where the work is pressing.
        urgent={look.tone === "danger" || look.tone === "warn"}
        writable={props.writable}
        onOpen={(completing) => screen.open(i, completing)}
      />
    </tr>
  );
}

function measureInspection(s: Snapshot, i: Inspection) {
  const aircraft = s.aircraft.find((a) => a.uuid === i.aircraftUuid)!;
  const counters = readCounters(i, aircraft, s.management);
  const status = counters
    ? inspectionStatus(i, aircraft, undefined, counters)
    : UNMEASURED;
  return { aircraft, status };
}

// An aircraft whose meter has no reading (only damaged data: the aircraft
// form requires one) has no usage to measure. Its schedules show an unknown
// status, as in the due list, and completion opens blank; the command is
// still refused.
function readCounters(
  i: Inspection,
  a: Aircraft,
  records: Snapshot["management"],
) {
  try {
    return inspectionCounters(i, a, records);
  } catch (error) {
    if (error instanceof Rejection && recordedTotalSeconds(a) === undefined)
      return undefined;
    throw error;
  }
}

// Each limit's remaining amount sits beside a meter of the share of its
// interval left; an archived schedule shows the amounts without meters.
function DueCell({
  inspection: i,
  look,
  status,
  projected,
}: RowProps & {
  status: ReturnType<typeof inspectionStatus>;
  projected: Projections;
}) {
  const lines = dueLines(i, status);
  const meters = inspectionRemainingMeters(i, status);
  const lead = leadLine(lines, meters);
  const meterOf = (l: DueLine) =>
    i.archived || !l.unit ? undefined : findMeter(meters, l.unit);
  return (
    <td role="cell" className="mx-insp-due">
      {lines.map((l) => (
        <DueLineView
          key={l.key}
          line={l}
          lead={l === lead}
          tone={look.tone}
          meter={meterOf(l)}
          item={i.reference || i.description}
        />
      ))}
      {!lines.length && (
        <span className="mx-due-what">No due limit recorded</span>
      )}
      {projected.has(i.uuid) && (
        <span className="mx-insp-note">Projected ~{projected.get(i.uuid)}</span>
      )}
    </td>
  );
}

function findMeter(meters: RemainingMeterValue[], unit: Basis) {
  return meters.find((m) => m.dimension === DIMENSION_OF_BASIS[unit]);
}

// The basis that drives the status: the first one past due, else the one
// with the least of its interval left, else the first with a known remainder.
function leadLine(lines: DueLine[], meters: RemainingMeterValue[]) {
  const shareOf = (l: DueLine) =>
    l.unit ? findMeter(meters, l.unit)?.share : undefined;
  const least = lines.reduce<DueLine | undefined>((best, l) => {
    const share = shareOf(l);
    if (share === undefined) return best;
    return best && shareOf(best)! <= share ? best : l;
  }, undefined);
  return (
    lines.find((l) => l.remaining !== undefined && l.remaining <= 0) ??
    least ??
    lines.find((l) => l.remaining !== undefined)
  );
}

function DueLineView({
  line: l,
  lead,
  tone,
  meter,
  item,
}: {
  line: DueLine;
  lead: boolean;
  tone: Tone;
  meter?: RemainingMeterValue;
  item: string;
}) {
  const left = l.remaining !== undefined && l.unit && (
    <strong className={"mx-due-left" + (lead ? " lead mx-tone-" + tone : "")}>
      {remainingLabel(l.remaining, l.unit)}
    </strong>
  );
  return (
    <span className="mx-due-line">
      <span className="mx-due-what">
        <span className="mx-nowrap">{l.due}</span>
        {l.basis && (
          <>
            {" "}
            <span className="mx-due-basis">{l.basis}</span>
          </>
        )}
      </span>
      {meter ? (
        <RemainingMeter meter={meter} item={item}>
          {left}
        </RemainingMeter>
      ) : (
        left
      )}
    </span>
  );
}

function dueLines(
  i: Inspection,
  status: ReturnType<typeof inspectionStatus>,
): DueLine[] {
  const lines: DueLine[] = [];
  if (i.dueSeconds !== undefined)
    lines.push({
      key: "hours",
      due: `Due ${hours(i.dueSeconds)} h`,
      basis: hourBasis(i),
      remaining: status.hoursRemaining,
      unit: "h",
    });
  if (i.dueLandings !== undefined)
    lines.push(countLine(i, "landings", status.landingsRemaining));
  if (i.dueCycles !== undefined)
    lines.push(countLine(i, "cycles", status.cyclesRemaining));
  const calendar = calendarLine(i, status);
  if (calendar) lines.push(calendar);
  return lines;
}

// An aircraft inspection's hours are total time (meter plus adjustment), so
// naming the meter would send a pilot to fly to the wrong Hobbs reading.
function hourBasis(i: Inspection) {
  if (i.componentUuid) return "Component TSN";
  if (i.usageMeter === "collective") return "Collective hourmeter";
  return "Total time";
}

function countLine(
  i: Inspection,
  unit: "landings" | "cycles",
  remaining: number | undefined,
): DueLine {
  const due = unit === "landings" ? i.dueLandings! : i.dueCycles!;
  return { key: unit, due: `Due ${due} ${unit}`, remaining, unit };
}

function calendarLine(
  i: Inspection,
  status: ReturnType<typeof inspectionStatus>,
): DueLine | undefined {
  if (i.calendarExempt) return { key: "calendar", due: "Calendar exempt" };
  const dueDate = inspectionDueDate(i);
  if (!dueDate) return undefined;
  return {
    key: "calendar",
    due: `Due ${dueDate}`,
    remaining: status.daysRemaining,
    unit: "days",
  };
}

type Execute = (command: ManagementCommand) => Promise<void>;

// How the stale-save review names and formats an inspection's fields;
// required parts are named by their stock lot's part number.
function inspectionStaleSave(s: Snapshot): StaleSaveOptions<Inspection> {
  const records = s.management ?? [];
  const partNumber = (stockUuid: string) =>
    records.find((r): r is Stock => r.kind === "stock" && r.uuid === stockUuid)
      ?.partNumber ?? "part no longer in stock";
  const locationName = (uuid: unknown) =>
    records.find((r): r is Location => r.kind === "location" && r.uuid === uuid)
      ?.name ?? "unknown location";
  return {
    label: "inspection",
    entityUuid: (i) => i.uuid,
    rules: INSPECTION_KEEP_MINE,
    specs: {
      ...INSPECTION_FIELD_LABELS,
      requiredParts: {
        label: "Required parts",
        itemKey: "stockUuid",
        item: (part) => `Required part ${partNumber(part.stockUuid)}`,
        fields: {
          quantity: "Quantity",
          locationUuid: { label: "Location", format: locationName },
        },
      },
    },
  };
}

const INSPECTION_FIELD_LABELS: FieldSpecs<Inspection> = {
  reference: "Reference",
  description: "Description",
  ataChapter: "ATA chapter",
  materials: "Materials",
  intervalSeconds: { label: "Repeat every (hours)", format: formatHours },
  intervalCycles: "Repeat every (cycles)",
  intervalLandings: "Repeat every (landings)",
  intervalMonths: "Repeat every (months)",
  lastSeconds: { label: "Last complied at (hours)", format: formatHours },
  lastCycles: "Last complied at (cycles)",
  lastLandings: "Last complied at (landings)",
  lastDate: "Last compliance date",
  dueSeconds: { label: "One-time due at (hours)", format: formatHours },
  dueCycles: "One-time due at (cycles)",
  dueLandings: "One-time due at (landings)",
  dueDate: "One-time due date",
  archived: "Archived",
  manualReference: "Manual reference",
  calendarExempt: "Calendar exempt",
  calendarExemptReason: "Calendar exemption reason",
};

function formatHours(value: unknown) {
  return hours(Number(value));
}

function InspectionDialog(
  props: InspectionProps & {
    selected: Inspection | "new";
    execute: Execute;
  },
) {
  const { s, writable, screen, editable, selected } = props;
  const record = selected !== "new" ? selected : undefined;
  const { complete } = screen;
  const stale = useStaleSave(inspectionStaleSave(s));
  const allowed = record
    ? can(s, record.aircraftUuid, "maintenance")
    : editable.length;
  return (
    <Modal
      title={inspectionDialogTitle(complete, record)}
      onClose={() => screen.setSelected(null)}
    >
      <AsyncForm
        key={stale.formKey}
        disabled={!writable || !allowed}
        submitLabel={complete ? "Record completion" : "Save inspection"}
        onSubmit={async (d) => stale.run(inspectionAttempt(props, record, d))}
      >
        {complete && record ? (
          <CompletionFields s={s} record={record} />
        ) : (
          <InspectionFields s={s} record={record} editable={editable} />
        )}
        {complete && <Reason />}
      </AsyncForm>
      {record && <History uuid={record.uuid} />}
      {stale.dialog}
    </Modal>
  );
}

function inspectionDialogTitle(complete: boolean, record?: Inspection) {
  if (complete) return "Record inspection completion";
  return record ? "Inspection details" : "New inspection";
}

// The save as the stale-save review retries or abandons it. A completion's
// draft is the schedule with the readings being recorded as its last
// compliance, so the review refuses it when someone else recorded a
// completion meanwhile.
function inspectionAttempt(
  props: InspectionProps & { execute: Execute },
  record: Inspection | undefined,
  d: FormData,
): StaleSaveAttempt<Inspection> {
  const { screen } = props;
  return {
    draft: record && draftInspection(screen.complete, record, d),
    loaded: record,
    find: (live) => live.inspections.find((i) => i.uuid === record?.uuid),
    save: (version, merged) =>
      saveInspection(props.execute, screen, { record, d, version, merged }),
    useTheirs: (current) => screen.setSelected(current ?? null),
  };
}

function draftInspection(complete: boolean, record: Inspection, d: FormData) {
  if (!complete) return inspectionFromForm(d, record, record.uuid);
  return {
    ...record,
    lastDate: value(d, "date"),
    lastSeconds: secs(d, "seconds"),
    lastCycles: num(d, "cycles"),
    lastLandings: num(d, "landings") ?? record.lastLandings,
  };
}

// "Add parts / repair request" on a new schedule saves it, then opens the
// request for it. `version` is the one the save is checked against: the
// record's, or the current one when the user keeps a stale draft, which
// then saves `merged` (only the user's changes over the current record)
// instead of the form as it stands. A completion is a command on whatever
// the record is now, so it has nothing to merge.
async function saveInspection(
  execute: Execute,
  screen: InspectionScreen,
  save: InspectionSave,
) {
  const { complete } = screen;
  const inspectionUuid = save.record?.uuid ?? crypto.randomUUID();
  await execute(inspectionCommand(complete, save, inspectionUuid));
  if (!complete && value(save.d, "inspectionIntent") === "request")
    screen.setRequestInspectionUuid(inspectionUuid);
  screen.setSelected(null);
}

type InspectionSave = {
  record: Inspection | undefined;
  d: FormData;
  version: number;
  merged?: Inspection;
};

function inspectionCommand(
  complete: boolean,
  { record, d, version, merged }: InspectionSave,
  inspectionUuid: string,
): ManagementCommand {
  const common = {
    requestUuid: crypto.randomUUID(),
    reason: complete
      ? value(d, "reason")
      : record
        ? "Inspection details updated."
        : "Inspection created.",
  };
  if (complete && record)
    return {
      ...common,
      action: "inspection.complete",
      uuid: record.uuid,
      version,
      date: value(d, "date"),
      seconds: secs(d, "seconds")!,
      cycles: num(d, "cycles")!,
      landings: num(d, "landings"),
    };
  return {
    ...common,
    action: "inspection.save",
    record: {
      ...inspectionFromForm(d, record, inspectionUuid),
      ...merged,
      version,
    },
  };
}

// A saved schedule keeps its aircraft, component, time source and materials;
// the form disables the first three and never edits materials.
function inspectionFromForm(
  d: FormData,
  record: Inspection | undefined,
  uuid: string,
) {
  return {
    sourceKey: record?.sourceKey,
    usageMeter: record
      ? record.usageMeter
      : (value(d, "usageMeter") as Inspection["usageMeter"]),
    uuid,
    version: record?.version ?? 0,
    aircraftUuid: record?.aircraftUuid ?? value(d, "aircraft"),
    componentUuid:
      record?.componentUuid ?? (value(d, "component") || undefined),
    ataChapter: ataChapterSchema
      .optional()
      .parse(value(d, "ataChapter") || undefined),
    manualReference: manualReferenceFromForm(d),
    reference: value(d, "reference"),
    description: value(d, "description"),
    materials: record?.materials ?? "",
    requiredParts: requiredPartsFromForm(d),
    archived: d.get("archived") === "on",
    ...limitsFromForm(d),
  };
}

function limitsFromForm(d: FormData) {
  return {
    intervalSeconds: secs(d, "intervalSeconds"),
    intervalCycles: num(d, "intervalCycles"),
    intervalLandings: num(d, "intervalLandings"),
    intervalMonths: num(d, "intervalMonths"),
    calendarExempt: d.get("calendarExempt") === "on",
    calendarExemptReason: value(d, "calendarExemptReason"),
    lastSeconds: secs(d, "lastSeconds"),
    lastCycles: num(d, "lastCycles"),
    lastLandings: num(d, "lastLandings"),
    lastDate: value(d, "lastDate") || undefined,
    dueSeconds: secs(d, "dueSeconds"),
    dueCycles: num(d, "dueCycles"),
    dueLandings: num(d, "dueLandings"),
    dueDate: value(d, "dueDate") || undefined,
  };
}

function CompletionFields({ s, record }: { s: Snapshot; record: Inspection }) {
  const aircraft = () =>
    s.aircraft.find((a) => a.uuid === record.aircraftUuid)!;
  const counters = readCounters(record, aircraft(), s.management);
  return (
    <>
      <p>
        Record the tracked aircraft or component total time, cycles, and
        aircraft total landings when the work was completed. Recurring due
        limits are recalculated; one-time schedules are archived.
      </p>
      <Field label="Completion date">
        <input
          name="date"
          type="date"
          defaultValue={today()}
          max={today()}
          required
        />
      </Field>
      <TrackedAtCompletion counters={counters} />
      {tracksLandings(record) && (
        <LandingsAtCompletion landings={aircraft().landings} />
      )}
    </>
  );
}

function TrackedAtCompletion({
  counters,
}: {
  counters: ReturnType<typeof readCounters>;
}) {
  return (
    <>
      <NumberField
        name="seconds"
        label="Tracked total at completion (hours)"
        decimal
        required
        initial={
          counters?.seconds === undefined
            ? undefined
            : counters.seconds / HOUR_SECONDS
        }
      />
      <NumberField
        name="cycles"
        label="Tracked cycles at completion"
        required
        initial={counters?.cycles}
      />
    </>
  );
}

function LandingsAtCompletion({ landings }: { landings: number }) {
  return (
    <NumberField
      name="landings"
      label="Aircraft total landings at completion"
      initial={landings}
      required
    />
  );
}

function InspectionFields({
  s,
  record,
  editable,
}: {
  s: Snapshot;
  record: Inspection | undefined;
  editable: Aircraft[];
}) {
  return (
    <>
      <InspectionTargetFields s={s} record={record} editable={editable} />
      <AtaChapterField initial={record?.ataChapter} />
      <ManualReferenceFields initial={record?.manualReference} />
      <InspectionTextFields record={record} />
      <InspectionSchedule record={record} />
      <p className="muted form-hint">
        One-time limit: leave the repeat blank and enter the due value.
      </p>
      <CalendarExemptionFields
        record={record ?? undefined}
        members={s.members}
      />
      <InspectionParts record={record} />
      <fieldset className="form-section">
        <legend>Status</legend>
        <label className="checkbox">
          <input
            name="archived"
            type="checkbox"
            defaultChecked={record?.archived}
          />
          Archived
        </label>
      </fieldset>
    </>
  );
}

function InspectionTextFields({ record }: { record: Inspection | undefined }) {
  return (
    <>
      <Field label="Reference" hint="Optional">
        <input
          name="reference"
          defaultValue={record?.reference}
          maxLength={INSPECTION_REFERENCE_MAX_LENGTH}
        />
      </Field>
      <Field label="Description">
        <textarea
          name="description"
          defaultValue={record?.description}
          required
        />
      </Field>
    </>
  );
}

// What a schedule tracks is fixed once it is saved.
function InspectionTargetFields({
  s,
  record,
  editable,
}: {
  s: Snapshot;
  record: Inspection | undefined;
  editable: Aircraft[];
}) {
  return (
    <>
      <Field label="Aircraft">
        <select
          name="aircraft"
          defaultValue={record?.aircraftUuid}
          disabled={!!record}
        >
          {(record ? s.aircraft : editable).map((a) => (
            <option key={a.uuid} value={a.uuid}>
              {a.registration}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label="Aircraft inspection time source"
        hint="Component inspections use the component’s."
      >
        <select
          name="usageMeter"
          defaultValue={record?.usageMeter ?? "aircraft"}
          disabled={!!record}
        >
          <option value="aircraft">Aircraft total time</option>
          <option value="collective">Helicopter collective hourmeter</option>
        </select>
      </Field>
      <TrackedComponentField s={s} record={record} />
    </>
  );
}

function TrackedComponentField({
  s,
  record,
}: {
  s: Snapshot;
  record: Inspection | undefined;
}) {
  const components = (s.management ?? []).filter(
    (r): r is Component => r.kind === "component",
  );
  return (
    <Field label="Track usage on">
      <select
        name="component"
        defaultValue={record?.componentUuid ?? ""}
        disabled={!!record}
      >
        <option value="">Aircraft</option>
        {components.map((c) => (
          <option key={c.uuid} value={c.uuid}>
            {s.aircraft.find((a) => a.uuid === c.aircraftUuid)?.registration} ·{" "}
            {c.partNumber} / {c.serial}
          </option>
        ))}
      </select>
    </Field>
  );
}

// A recurring schedule shows its interval and last compliance; its derived
// due value is left blank, as only a one-time limit enters one.
function InspectionSchedule({ record }: { record: Inspection | undefined }) {
  const tracked = (interval: unknown, due: unknown) =>
    record ? interval !== undefined || due !== undefined : false;
  return (
    <ScheduleTracking
      key={record?.uuid ?? "new"}
      initial={{
        hours: tracked(record?.intervalSeconds, record?.dueSeconds),
        cycles: tracked(record?.intervalCycles, record?.dueCycles),
        calendar: tracked(record?.intervalMonths, record?.dueDate),
        landings: tracked(record?.intervalLandings, record?.dueLandings),
      }}
    >
      {{
        hours: <HourLimits record={record} />,
        cycles: <CycleLimits record={record} />,
        calendar: <CalendarLimits record={record} />,
        landings: <LandingLimits record={record} />,
      }}
    </ScheduleTracking>
  );
}

type LimitProps = { record: Inspection | undefined };

const inHours = (seconds: number | undefined) =>
  seconds === undefined ? undefined : seconds / HOUR_SECONDS;

function HourLimits({ record }: LimitProps) {
  return (
    <>
      <NumberField
        name="intervalSeconds"
        label="Repeat every (hours)"
        decimal
        initial={inHours(record?.intervalSeconds)}
      />
      <NumberField
        name="lastSeconds"
        label="Last complied at (tracked hours)"
        decimal
        initial={inHours(record?.lastSeconds)}
      />
      <NumberField
        name="dueSeconds"
        label="One-time due (tracked hours)"
        decimal
        initial={
          record?.intervalSeconds ? undefined : inHours(record?.dueSeconds)
        }
      />
    </>
  );
}

function CycleLimits({ record }: LimitProps) {
  return (
    <>
      <NumberField
        name="intervalCycles"
        label="Repeat every (cycles)"
        initial={record?.intervalCycles}
      />
      <NumberField
        name="lastCycles"
        label="Last complied at (cycles)"
        initial={record?.lastCycles}
      />
      <NumberField
        name="dueCycles"
        label="One-time due (cycles)"
        initial={record?.intervalCycles ? undefined : record?.dueCycles}
      />
    </>
  );
}

function CalendarLimits({ record }: LimitProps) {
  return (
    <>
      <NumberField
        name="intervalMonths"
        label="Repeat every (months)"
        initial={record?.intervalMonths}
      />
      <Field label="Last compliance date">
        <input
          name="lastDate"
          type="date"
          max={today()}
          defaultValue={record?.lastDate}
        />
      </Field>
      <Field label="One-time due date">
        <input
          name="dueDate"
          type="date"
          defaultValue={record?.intervalMonths ? undefined : record?.dueDate}
        />
      </Field>
      <p className="muted form-hint">
        Calendar intervals expire at the end of the due month.
      </p>
    </>
  );
}

function LandingLimits({ record }: LimitProps) {
  return (
    <>
      <p>Uses the aircraft total landings counter.</p>
      <NumberField
        name="intervalLandings"
        label="Repeat every (landings)"
        initial={record?.intervalLandings}
      />
      <NumberField
        name="lastLandings"
        label="Last complied at (aircraft total landings)"
        initial={record?.lastLandings}
      />
      <NumberField
        name="dueLandings"
        label="One-time due (aircraft total landings)"
        initial={record?.intervalLandings ? undefined : record?.dueLandings}
      />
    </>
  );
}

function InspectionParts({ record }: { record: Inspection | undefined }) {
  return (
    <section className="form-section" aria-label="Parts requests">
      <h3>Parts requests</h3>
      <input
        type="hidden"
        name="requiredParts"
        value={JSON.stringify(record?.requiredParts ?? [])}
      />
      {record ? (
        <RequestPartsButton
          label="Add parts / repair request"
          source={inspectionSource(record.uuid)}
        />
      ) : (
        <>
          <button
            type="submit"
            className="button"
            name="inspectionIntent"
            value="request"
          >
            Add parts / repair request
          </button>
          <p className="muted">Saves, then opens its parts requests.</p>
        </>
      )}
      <PartsAvailability
        parts={record?.requiredParts}
        source={record ? inspectionSource(record.uuid) : undefined}
      />
    </section>
  );
}

type Files = ReturnType<typeof useInventoryFiles>;
type View = ReturnType<typeof useInventoryView>;
type LinkedItem = ReturnType<typeof useLinkedItem>;
type InventoryStock = ReturnType<typeof inventoryStock>;
type InventoryProps = {
  s: Snapshot;
  writable: boolean;
  execute: Execute;
  backend: Backend;
  files: Files;
  view: View;
  link: LinkedItem;
};

// Files chosen for a new stock item upload after it is saved.
function useInventoryFiles() {
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploadIssue, setUploadIssue] = useState("");
  const [newCategory, setNewCategory] = useState("part");
  const reset = () => {
    setPendingFiles([]);
    setUploadIssue("");
  };
  return {
    ...{ pendingFiles, setPendingFiles, uploadIssue, setUploadIssue },
    ...{ newCategory, setNewCategory, reset },
  };
}

function useInventoryView() {
  const [selected, setSelected] = useState<
      ManagedRecord | "stock" | "location" | null
    >(null),
    [move, setMove] = useState(false),
    [search, setSearch] = useState(""),
    [shelfLife, setShelfLife] = useState<"" | ShelfLife>("");
  const record =
    typeof selected === "object" && selected ? selected : undefined;
  return {
    ...{ selected, setSelected, move, setMove, search, setSearch },
    ...{ shelfLife, setShelfLife, record, kind: record?.kind ?? selected },
  };
}

/**
 * Decides whether a scanned or shared link opens its item now: once, for
 * someone who manages the inventory.
 *
 * @param s - The snapshot, for the user's permissions.
 * @param record - The linked stock item or component, when it is in the
 *   snapshot.
 * @param opened - The uuid the screen already opened for this link.
 * @returns The record to open, or undefined.
 */
export function linkedItemToOpen<T extends { uuid: string }>(
  s: Snapshot,
  record: T | undefined,
  opened: string,
): T | undefined {
  if (!record || opened === record.uuid || !managesInventory(s))
    return undefined;
  return record;
}

// A scanned or shared link (?item=) opens that stock item or component once,
// for those who manage the inventory.
function useLinkedItem(s: Snapshot, view: View, files: Files) {
  const { setSelected, setMove } = view;
  const { setPendingFiles, setUploadIssue } = files;
  const linked = useSearch({ from: "/inventory" });
  const navigate = useNavigate({ from: "/inventory" });
  const openedLink = useRef("");
  const linkedRecord = (s.management ?? []).find(
    (r) =>
      r.uuid === linked.item && (r.kind === "stock" || r.kind === "component"),
  );
  useEffect(() => {
    if (!linked.item) {
      openedLink.current = "";
      return;
    }
    const open = linkedItemToOpen(s, linkedRecord, openedLink.current);
    if (!open) return;
    openedLink.current = linked.item;
    setSelected(open);
    setMove(false);
    setPendingFiles([]);
    setUploadIssue("");
  }, [
    linked.item,
    linkedRecord,
    s,
    setSelected,
    setMove,
    setPendingFiles,
    setUploadIssue,
  ]);
  return { linked, navigate, linkedRecord };
}

function inventoryStock(s: Snapshot) {
  const records = s.management ?? [];
  const locations = records.filter((r): r is Location => r.kind === "location");
  return {
    stock: records.filter((r): r is Stock => r.kind === "stock"),
    storedComponents: records.filter(
      (r): r is Component => r.kind === "component" && !r.installed,
    ),
    locations,
    locationName: (uuid: string) =>
      locations.find((l) => l.uuid === uuid)?.name,
  };
}

function inventoryRows(s: Snapshot, view: View, stock: InventoryStock) {
  const day = today();
  const query = view.search.toLowerCase();
  const shown = (date?: string) => matchesShelfLife(view.shelfLife, date, day);
  return {
    stockRows: stock.stock
      .filter((r) => shown(r.expirationDate))
      .filter((r) =>
        `${r.partNumber} ${r.alternates} ${r.description} ${r.vendor ?? ""} ${r.invoiceNumber ?? ""} ${r.poRef ?? ""} ${stock.locationName(r.locationUuid)}`
          .toLowerCase()
          .includes(query),
      ),
    componentRows: stock.storedComponents
      .filter((c) => shown(c.expirationDate))
      .filter((c) =>
        `${c.partNumber} ${c.serial} ${c.componentType} ${componentStorage(s, c)} trackable aircraft component`
          .toLowerCase()
          .includes(query),
      ),
  };
}

function InventoryHeader(props: InventoryProps & { stock: InventoryStock }) {
  return (
    <PageHeader
      eyebrow="INVENTORY"
      title="Inventory"
      description="Parts, locations and an audited stock ledger."
      actions={<InventoryActions {...props} />}
      className="mx-inv-header"
    />
  );
}

function InventoryActions({
  writable,
  files,
  view,
  stock,
}: InventoryProps & { stock: InventoryStock }) {
  const newLocation = () => {
    view.setSelected("location");
    view.setMove(false);
  };
  const newStock = () => {
    files.reset();
    files.setNewCategory("part");
    view.setSelected("stock");
    view.setMove(false);
  };
  return (
    <>
      <ScanButton />
      <RequestPartsButton
        source={{ kind: "stock", uuid: "", workOrderUuid: "" }}
        label="Request parts"
      />
      <button className="button" disabled={!writable} onClick={newLocation}>
        <MapPin size={18} aria-hidden="true" />
        New location
      </button>
      <NewStockButton
        blocker={newStockBlocker(writable, stock.locations.length > 0)}
        onClick={newStock}
      />
    </>
  );
}

// A disabled primary action says why beside it, and names that reason as its
// description, so nobody is left guessing what to do first.
function NewStockButton({
  blocker,
  onClick,
}: {
  blocker: string;
  onClick: () => void;
}) {
  const reasonId = useId();
  return (
    <>
      <button
        className="button primary"
        disabled={!!blocker}
        aria-describedby={blocker ? reasonId : undefined}
        onClick={onClick}
      >
        <Plus size={18} aria-hidden="true" />
        New stock item
      </button>
      {blocker && (
        <p className="mx-inv-blocker">
          <span id={reasonId}>{blocker}</span>
        </p>
      )}
    </>
  );
}

// Stock is received into a storage location, so one must exist first.
function newStockBlocker(writable: boolean, hasLocations: boolean): string {
  if (!writable) return "Reconnect to add stock.";
  if (!hasLocations) return "Add a storage location first.";
  return "";
}

// The item may belong to another program the user can open.
function LinkedItemNotice({ s, writable, backend, link }: InventoryProps) {
  const program = link.linked.program;
  const switchProgram = async () => {
    try {
      await backend.selectProgram(program!);
    } catch (error) {
      useWorkspace.setState({
        error: errorText(error, "Unable to switch Flight Program."),
      });
    }
  };
  return (
    <NoticeBar tone="warn" icon={Warning} role="status">
      <p>
        Not in the active Flight Program. Switch programs or check your access.
      </p>
      {program &&
        program !== s.activeProgramUuid &&
        s.programs?.some((p) => p.uuid === program) && (
          <button
            className="button small mx-notice-action"
            disabled={!writable}
            onClick={switchProgram}
          >
            Open item’s Flight Program
          </button>
        )}
    </NoticeBar>
  );
}

function InventoryStats({ stock: inventory }: { stock: InventoryStock }) {
  const counts = inventoryCounts(
    inventory.stock,
    inventory.storedComponents,
    today(),
  );
  return (
    <StatsStrip className="mx-stats">
      <StatTile label="Stock items" value={counts.stockItems} />
      <StatTile label="At or below reorder" value={counts.atOrBelowReorder} />
      <StatTile label="Expired or expiring" value={counts.expiredOrExpiring} />
      <StatTile
        label="Recorded stock value"
        value={
          counts.recordedValue === undefined
            ? "—"
            : counts.recordedValue.toLocaleString("en-US", {
                style: "currency",
                currency: "USD",
              })
        }
      />
    </StatsStrip>
  );
}

function InventoryFilters({ view }: { view: View }) {
  return (
    <Toolbar className="mx-filters">
      <SearchField
        className="mx-search"
        label="Search inventory"
        placeholder="Part, serial number, description, location, vendor, invoice, or PO"
        value={view.search}
        onChange={view.setSearch}
      />
      <IconSelect
        icon={Hourglass}
        label="Shelf life"
        value={view.shelfLife}
        onChange={(v) => view.setShelfLife(v as "" | ShelfLife)}
      >
        <option value="">All items</option>
        <option value="soon">
          {`Expired or expiring within ${EXPIRING_SOON_DAYS} days`}
        </option>
        <option value="expired">Expired</option>
      </IconSelect>
    </Toolbar>
  );
}

function InventoryList(props: InventoryProps & { stock: InventoryStock }) {
  const { stockRows, componentRows } = inventoryRows(
    props.s,
    props.view,
    props.stock,
  );
  if (stockRows.length || componentRows.length)
    return <InventoryTable {...props} rows={{ stockRows, componentRows }} />;
  if (props.stock.stock.length || props.stock.storedComponents.length)
    return (
      <EmptyState title="No matching items">
        Try another search or shelf-life filter.
      </EmptyState>
    );
  return (
    <EmptyState title="No stock items">
      Create a location, add a part or supply, then receive stock.
    </EmptyState>
  );
}

const INVENTORY_COLUMNS = [
  "Part / supply / component",
  "Qty and status",
  "Stock",
  "Where & condition",
  "Purchase",
  "Actions",
];

function InventoryTable(
  props: InventoryProps & {
    stock: InventoryStock;
    rows: ReturnType<typeof inventoryRows>;
  },
) {
  const plans = maintenancePartsPlans(props.s);
  const { view, rows } = props;
  // Stock first, then stored components, as before paging. The tbody is not
  // keyed by page: a row's own dialogs hold state.
  const page = usePagedList<Stock | Component>(
    [...rows.stockRows, ...rows.componentRows],
    `${view.search}|${view.shelfLife}`,
  );
  return (
    <ListCard className="mx-records-card">
      <table
        className="mx-records mx-inv-table"
        role="table"
        aria-label="Inventory items"
      >
        <InventoryHead />
        <tbody role="rowgroup">
          {page.items.map((r) =>
            r.kind === "stock" ? (
              <StockRow key={r.uuid} {...props} item={r} plans={plans} />
            ) : (
              <ComponentRow key={r.uuid} {...props} component={r} />
            ),
          )}
        </tbody>
      </table>
      <Pager
        {...page.pager}
        label="Inventory pages"
        className="mx-records-pager"
      />
    </ListCard>
  );
}

function InventoryHead() {
  return (
    <thead className="sr-only" role="rowgroup">
      <tr role="row">
        {INVENTORY_COLUMNS.map((h) => (
          <th role="columnheader" scope="col" key={h}>
            {h}
          </th>
        ))}
      </tr>
    </thead>
  );
}

// Opening an item to view it, not to move it, drops files left from another.
function openRecord(
  { files, view }: Pick<InventoryProps, "files" | "view">,
  record: Stock | Component,
  moving: boolean,
) {
  if (!moving) files.reset();
  view.setSelected(record);
  view.setMove(moving);
}

type Plans = ReturnType<typeof maintenancePartsPlans>;

function StockRow(
  props: InventoryProps & { stock: InventoryStock; item: Stock; plans: Plans },
) {
  const { s, stock, item: r } = props;
  const reorder = needsReorder(r);
  return (
    <tr role="row" className="mx-inv-row">
      <StockMainCell item={r} reorder={reorder} />
      <QtyCell
        quantity={r.quantity}
        tone={reorder ? "warn" : "good"}
        status={reorder ? "Reorder" : "In stock"}
      />
      <FactGroup area="stock" title="Stock" facts={stockLevelFacts(s, r)}>
        <PlannedNeeds item={r} plans={props.plans} />
      </FactGroup>
      <FactGroup
        area="where"
        title="Where & condition"
        facts={[
          ["Location", stock.locationName(r.locationUuid)],
          ["Condition", r.condition],
          ...expirationFacts(r.expirationDate),
        ]}
      />
      <FactGroup area="purchase" title="Purchase" facts={purchaseFacts(r)} />
      <StockActionsCell {...props} />
    </tr>
  );
}

// Moving stock is the everyday job, so it is the one filled button; printing
// and requests read as quiet tools beside Details.
function StockActionsCell(props: InventoryProps & { item: Stock }) {
  const { item: r, writable } = props;
  return (
    <td role="cell" className="mx-cell-actions">
      <button
        className="button small primary"
        disabled={!writable}
        onClick={() => openRecord(props, r, true)}
      >
        Move stock
      </button>
      <button
        className="button small"
        onClick={() => openRecord(props, r, false)}
      >
        Details
      </button>
      <span className="mx-inv-tools">
        <InventoryPrintButtons item={r} />
        <RequestPartsButton
          source={{ kind: "stock", uuid: r.uuid, workOrderUuid: "" }}
        />
      </span>
    </td>
  );
}

function StockMainCell({
  item: r,
  reorder,
}: {
  item: Stock;
  reorder: boolean;
}) {
  return (
    <td role="cell" className="mx-cell-main">
      <IconTile icon={r.oil ? Drop : Stack} tone={reorder ? "warn" : "good"} />
      <span className="mx-main-text">
        <strong className="mx-main-title">{r.partNumber}</strong>
        <span className="mx-main-sub">{r.description}</span>
        <span className="mx-main-note">
          {r.category}
          {r.alternates && ` · Alternates: ${r.alternates}`}
        </span>
      </span>
    </td>
  );
}

function QtyCell({
  quantity,
  tone,
  status,
}: {
  quantity: number;
  tone: Tone;
  status: string;
}) {
  return (
    <td role="cell" className="mx-cell-qty">
      <FactLabel>Qty</FactLabel>
      <span className="mx-qty">
        <StatusPill tone={tone} dot={false}>
          {status}
        </StatusPill>
        <strong>{quantity}</strong>
      </span>
    </td>
  );
}

/** A labelled fact on an inventory card; numbers align as tabular figures. */
type Fact = readonly [label: string, value: ReactNode];

// The title repeats the column header a screen reader already announces, so
// it is hidden from one; the facts are a real description list.
function FactGroup({
  area,
  title,
  facts,
  children,
}: {
  area: "stock" | "where" | "purchase";
  title: string;
  facts: Fact[];
  children?: ReactNode;
}) {
  return (
    <td role="cell" className={`mx-inv-group mx-inv-${area}`}>
      <FactLabel>{title}</FactLabel>
      {facts.length ? (
        <dl className="mx-inv-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={typeof value === "number" ? "mx-num" : undefined}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <span className="mx-inv-none">Not recorded</span>
      )}
      {children}
    </td>
  );
}

function stockLevelFacts(s: Snapshot, r: Stock): Fact[] {
  const orders = (s.partsOnOrder ?? []).filter((x) => x.stockUuid === r.uuid);
  const onOrder = orders.reduce((n, x) => n + x.quantity, 0);
  const shipped = orders.reduce((n, x) => n + x.shipped, 0);
  return [
    ["Available", usableQuantity(r)],
    ["Reserved", r.reservedQuantity ?? 0],
    ["Reorder at", r.minimum],
    ["On order", shipped ? `${onOrder} · ${shipped} shipped` : onOrder],
  ];
}

// Purchase details are optional, so only recorded ones show and a lot with
// none says "Not recorded" once. Cost is stored in dollars per unit.
function purchaseFacts(r: Stock): Fact[] {
  const text: Fact[] = [
    ["Vendor", r.vendor],
    ["PO Ref", r.poRef],
    ["Invoice #", r.invoiceNumber],
  ];
  const facts = text.filter(([, value]) => value);
  if (r.cost === undefined) return facts;
  const cost = formatCents(Math.round(r.cost * CENTS_PER_DOLLAR));
  return [...facts, ["Unit cost", cost]];
}

function expirationFacts(date: string | undefined): Fact[] {
  if (!date) return [];
  const value = (
    <>
      <span className="mx-nowrap">{date}</span>{" "}
      <ShelfLifeBadge date={date} today={today()} />
    </>
  );
  return [["Exp. date", value]];
}

function PlannedNeeds({ item: r, plans }: { item: Stock; plans: Plans }) {
  return plannedNeedsFor(plans, r).map(({ plan: p, quantity }) => (
    <span className="mx-fact-note" key={p.uuid}>
      {p.label}: needs {quantity}
      {p.upcoming ? " · Due / open" : " · Scheduled"}
    </span>
  ));
}

// A stored component's condition is its status pill, so the location group
// holds where it is; it carries no lot purchase details.
function ComponentRow(props: InventoryProps & { component: Component }) {
  const { s, component: c } = props;
  return (
    <tr role="row" className="mx-inv-row">
      <ComponentMainCell component={c} />
      <QtyCell
        quantity={1}
        tone={c.outForRepair ? "warn" : "blue"}
        status={c.outForRepair ? "Out for repair" : "In storage"}
      />
      <FactGroup
        area="stock"
        title="Stock"
        facts={[["Tracking", "Individually, by serial"]]}
      />
      <FactGroup
        area="where"
        title="Where & condition"
        facts={[
          ["Location", componentStorage(s, c)],
          ...expirationFacts(c.expirationDate),
        ]}
      />
      <FactGroup area="purchase" title="Purchase" facts={[]} />
      <ComponentActionsCell {...props} />
    </tr>
  );
}

function ComponentActionsCell(
  props: InventoryProps & { component: Component },
) {
  const { s, writable, component: c } = props;
  const movable = mayMaintain(s, c.aircraftUuid);
  return (
    <td role="cell" className="mx-cell-actions">
      {movable ? (
        <button
          className="button small primary"
          disabled={!writable}
          onClick={() => openRecord(props, c, true)}
        >
          Install / service
        </button>
      ) : null}
      <button
        className="button small"
        onClick={() => openRecord(props, c, false)}
      >
        Details
      </button>
      <span className="mx-inv-tools">
        <InventoryPrintButtons item={c} />
        <RequestPartsButton
          source={{ kind: "component", uuid: c.uuid, workOrderUuid: "" }}
        />
      </span>
    </td>
  );
}

function ComponentMainCell({ component: c }: { component: Component }) {
  return (
    <td role="cell" className="mx-cell-main">
      <IconTile icon={Engine} tone={c.outForRepair ? "warn" : "blue"} />
      <span className="mx-main-text">
        <strong className="mx-main-title">
          {c.partNumber || c.componentType}
        </strong>
        <span className="mx-main-sub">{c.componentType}</span>
        <span className="mx-main-note">
          Trackable Aircraft Component · Serial {c.serial || "Not recorded"}
        </span>
      </span>
    </td>
  );
}

function StorageLocations({
  locations,
  view,
}: {
  locations: Location[];
  view: View;
}) {
  return (
    <section className="mx-locations" aria-labelledby="mx-locations-title">
      <h2 className="mx-section-title" id="mx-locations-title">
        Storage locations
      </h2>
      {locations.length ? (
        <div className="mx-location-grid">
          {locations.map((l) => (
            <LocationCard key={l.uuid} location={l} view={view} />
          ))}
        </div>
      ) : (
        <EmptyState title="No storage locations">
          Add a location before receiving stock.
        </EmptyState>
      )}
    </section>
  );
}

// A structured address replaces the legacy contact line.
function LocationCard({
  location: l,
  view,
}: {
  location: Location;
  view: View;
}) {
  const edit = () => {
    view.setSelected(l);
    view.setMove(false);
  };
  return (
    <article className="mx-location-card">
      <IconTile icon={Warehouse} tone="blue" size="md" />
      <div className="mx-location-text">
        <h3>{l.name}</h3>
        {l.address && <p className="mx-location-address">{l.address}</p>}
        {!l.addressDetails && l.contact && <p>{l.contact}</p>}
      </div>
      <button className="button small" onClick={edit}>
        <PencilSimple size={16} aria-hidden="true" />
        Edit location
      </button>
    </article>
  );
}

type DialogProps = InventoryProps & { stock: InventoryStock };

// Closing an item opened from a link also clears the link.
function InventoryDialog(props: DialogProps) {
  const { s, writable, files, view, link } = props;
  const { record, kind, move } = view;
  const close = () => {
    view.setSelected(null);
    if (link.linked.item)
      void link.navigate({
        to: "/inventory",
        search: { item: undefined, program: undefined },
        replace: true,
      });
  };
  return (
    <Modal title={dialogTitle(move, kind)} onClose={close}>
      <div className="mx-dialog-head">
        <p>
          Flight Program:{" "}
          {s.programs?.find((p) => p.uuid === s.activeProgramUuid)?.name ??
            "Unassigned"}
        </p>
        {record &&
          (record.kind === "stock" || record.kind === "component") &&
          !move && <InventoryPrintButtons item={record} />}
      </div>
      {!record && kind === "stock" && (
        <NewItemCategory writable={writable} files={files} />
      )}
      <InventoryDialogBody {...props} />
      <SavedItemAttachments files={files} view={view} />
      {record && <History uuid={record.uuid} />}
    </Modal>
  );
}

function NewItemCategory({
  writable,
  files,
}: {
  writable: boolean;
  files: Files;
}) {
  return (
    <Field label="Category">
      <select
        disabled={!writable}
        value={files.newCategory}
        onChange={(e) => files.setNewCategory(e.target.value)}
      >
        <option value="part">Part</option>
        <option value="supply">Supply / consumable</option>
        <option value="component">Trackable Aircraft Component</option>
      </select>
    </Field>
  );
}

function dialogTitle(move: boolean, kind: View["kind"]) {
  if (move) return "Stock movement";
  return kind === "location" ? "Storage location" : "Stock item";
}

// A component is edited, installed and serviced with the component forms; a
// new one can be created here as inventory.
function InventoryDialogBody(props: DialogProps) {
  const { view, files } = props;
  const { record, move } = view;
  const done = () => view.setSelected(null);
  if (record?.kind === "component")
    return move ? (
      <ServiceForm c={record} onDone={done} />
    ) : (
      <ComponentForm record={record} onDone={done} />
    );
  if (!record && view.kind === "stock" && files.newCategory === "component")
    return (
      <ComponentForm
        inventoryOnly
        review={
          <>
            <p>Tracked by serial, hours, cycles and history.</p>
          </>
        }
        onDone={done}
      />
    );
  return <InventoryRecordForm {...props} />;
}

function InventoryRecordForm(props: DialogProps) {
  const { writable, view } = props;
  const { record, kind, move } = view;
  return (
    <AsyncForm
      disabled={!writable}
      onSubmit={(d) => saveInventoryRecord(props, d)}
    >
      {move && record?.kind === "stock" ? (
        <MovementFields item={record} />
      ) : kind === "location" ? (
        <LocationFields record={record} />
      ) : (
        <StockFields {...props} />
      )}
    </AsyncForm>
  );
}

function inventoryReason(view: View, d: FormData) {
  const { move, kind, record } = view;
  if (move) return `Stock movement recorded: ${value(d, "operation")}.`;
  if (kind === "location")
    return record ? "Storage location updated." : "Storage location created.";
  return record ? "Stock item updated." : "Stock item created.";
}

async function saveInventoryRecord(props: DialogProps, d: FormData) {
  const { execute, view } = props;
  const { move, kind, record } = view;
  const common = {
    requestUuid: crypto.randomUUID(),
    reason: inventoryReason(view, d),
  };
  if (move && record)
    await execute({
      ...common,
      action: "stock.move",
      uuid: record.uuid,
      version: record.version,
      operation: value(d, "operation") as "receive" | "issue" | "adjust",
      quantity: num(d, "quantity")!,
    });
  else if (kind === "location")
    await execute({
      ...common,
      action: "record.save",
      record: locationFromForm(d, record),
    });
  else if (!(await saveStock(props, d, common))) return;
  view.setSelected(null);
}

function locationFromForm(d: FormData, record: ManagedRecord | undefined) {
  const prior = record?.kind === "location" ? record : undefined;
  return {
    kind: "location" as const,
    uuid: record?.uuid ?? crypto.randomUUID(),
    version: record?.version ?? 0,
    name: value(d, "name"),
    addressDetails: addressFromForm(d),
    address: prior ? prior.address : "",
    contact: prior ? prior.contact : "",
  };
}

// Files are checked before the item is saved, and uploaded after it.
async function saveStock(
  { execute, backend, files, view }: DialogProps,
  d: FormData,
  common: { requestUuid: string; reason: string },
) {
  const { record } = view;
  if (!record)
    for (const file of files.pendingFiles)
      validateInventoryFile(file.name, file.type, file.size);
  const stockRecord = stockFromForm(d, record);
  await execute({ ...common, action: "record.save", record: stockRecord });
  if (record) return true;
  return uploadPendingFiles(backend, files, view, stockRecord);
}

function stockFromForm(d: FormData, record: ManagedRecord | undefined): Stock {
  return {
    kind: "stock",
    uuid: record?.uuid ?? crypto.randomUUID(),
    version: record?.version ?? 0,
    partNumber: value(d, "partNumber"),
    description: value(d, "description"),
    alternates: value(d, "alternates"),
    category: value(d, "category") as Stock["category"],
    oil: d.get("oil") === "on" || undefined,
    condition: value(d, "condition") as Stock["condition"],
    locationUuid:
      record?.kind === "stock" ? record.locationUuid : value(d, "location"),
    quantity: num(d, "quantity") ?? 0,
    minimum: num(d, "minimum") ?? 0,
    vendor: value(d, "vendor") || undefined,
    invoiceNumber: value(d, "invoiceNumber") || undefined,
    poRef: value(d, "poRef") || undefined,
    cost: num(d, "cost"),
    expirationDate: value(d, "expirationDate") || undefined,
  };
}

// The item is already saved, so a failed upload keeps the dialog open on it
// with the files still to upload, rather than failing the save.
async function uploadPendingFiles(
  backend: Backend,
  files: Files,
  view: View,
  stockRecord: Stock,
) {
  const { pendingFiles } = files;
  for (let index = 0; index < pendingFiles.length; index++) {
    try {
      await backend.attachInventoryFile(stockRecord.uuid, pendingFiles[index]);
    } catch {
      files.setPendingFiles(pendingFiles.slice(index));
      view.setSelected({ ...stockRecord, version: stockRecord.version + 1 });
      files.setUploadIssue(
        "Item saved, but some files failed to upload. Retry them below.",
      );
      return false;
    }
  }
  files.setPendingFiles([]);
  return true;
}

function MovementFields({ item }: { item: Stock }) {
  return (
    <>
      <p>
        {item.partNumber} · Current stock: <strong>{item.quantity}</strong>
      </p>
      <Field label="Movement type">
        <select name="operation">
          <option value="receive">Receive stock</option>
          <option value="issue">Issue stock</option>
          <option value="adjust">Set counted balance</option>
        </select>
      </Field>
      <NumberField
        name="quantity"
        label="Quantity (counted balance for adjustment)"
        required
      />
    </>
  );
}

function LocationFields({ record }: { record: ManagedRecord | undefined }) {
  const location = record?.kind === "location" ? record : undefined;
  return (
    <>
      <Field label="Location name">
        <input
          name="name"
          defaultValue={location ? location.name : ""}
          required
        />
      </Field>
      <AddressFields
        label="Location address"
        name="addressDetails"
        value={location ? location.addressDetails : undefined}
        legacy={location ? location.address : ""}
        contactName={location ? location.contact : ""}
      />
    </>
  );
}

function StockFields({ stock, files, view }: DialogProps) {
  const { record } = view;
  const item = record?.kind === "stock" ? record : undefined;
  return (
    <>
      <FormSection title="Item">
        <div className="form-grid">
          <StockIdentityFields record={record} />
          <StockCategoryFields
            record={record}
            newCategory={files.newCategory}
          />
        </div>
      </FormSection>
      <FormSection title="Stock">
        <div className="form-grid">
          <StockConditionFields record={record} locations={stock.locations} />
          <StockLevelFields item={item} />
        </div>
      </FormSection>
      <FormSection title="Purchase">
        <PurchaseFields item={item} />
      </FormSection>
      {!record && <NewStockAttachments files={files} />}
      <p className="muted">
        Qty is the counted balance. Use Move stock for receipts and issues;
        changes are logged.
      </p>
    </>
  );
}

function StockLevelFields({ item }: { item: Stock | undefined }) {
  return (
    <>
      <NumberField
        name="quantity"
        label="Qty"
        initial={item ? item.quantity : 0}
        required
      />
      <NumberField
        name="minimum"
        label="Reorder at or below"
        initial={item ? item.minimum : 0}
      />
      <Field
        label="Expiration date"
        hint="Optional; leave blank if not applicable."
      >
        <input
          type="date"
          name="expirationDate"
          defaultValue={item ? item.expirationDate : undefined}
        />
      </Field>
    </>
  );
}

function FormSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="mx-form-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

const STOCK_TEXT_FIELDS = [
  ["partNumber", "Part number"],
  ["description", "Description"],
  ["alternates", "Alternate part numbers"],
] as const;

function StockIdentityFields({
  record,
}: {
  record: ManagedRecord | undefined;
}) {
  return STOCK_TEXT_FIELDS.map(([k, label]) => (
    <Field key={k} label={label}>
      <input
        name={k}
        defaultValue={record?.kind === "stock" ? record[k] : undefined}
        required={k !== "alternates"}
      />
    </Field>
  ));
}

// A saved item's category can change between part and supply; a new item's
// category was chosen above the form.
function StockCategoryFields({
  record,
  newCategory,
}: {
  record: ManagedRecord | undefined;
  newCategory: string;
}) {
  return (
    <>
      {record ? (
        <Field label="Category">
          <select
            name="category"
            defaultValue={record?.kind === "stock" ? record.category : "part"}
          >
            <option value="part">Part</option>
            <option value="supply">Supply / consumable</option>
          </select>
        </Field>
      ) : (
        <input type="hidden" name="category" value={newCategory} />
      )}
      <label className="mx-check">
        <input
          type="checkbox"
          name="oil"
          defaultChecked={record?.kind === "stock" && !!record.oil}
        />{" "}
        Engine oil (flight users can draw it down when logging oil added)
      </label>
    </>
  );
}

// A saved item's location cannot change here.
function StockConditionFields({
  record,
  locations,
}: {
  record: ManagedRecord | undefined;
  locations: Location[];
}) {
  return (
    <>
      <Field label="Condition">
        <select
          name="condition"
          defaultValue={record?.kind === "stock" ? record.condition : "new"}
        >
          {stockSchema.shape.condition.options.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Location">
        <select
          name="location"
          disabled={!!record}
          defaultValue={
            record?.kind === "stock" ? record.locationUuid : undefined
          }
        >
          {locations.map((l) => (
            <option key={l.uuid} value={l.uuid}>
              {l.name}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

const PURCHASE_FIELDS = [
  ["vendor", "Vendor", STOCK_VENDOR_MAX_LENGTH],
  ["invoiceNumber", "Invoice #", PURCHASE_REFERENCE_MAX_LENGTH],
  ["poRef", "PO Ref", PURCHASE_REFERENCE_MAX_LENGTH],
] as const;

function PurchaseFields({ item }: { item: Stock | undefined }) {
  const s = useWorkspace((state) => state.snapshot);
  // A saved lot's cost prices work orders: administrators change it (ADR-0029).
  const locked = !!item && !!s && !programPermission(s, "admin");
  return (
    <>
      <div className="form-grid">
        {PURCHASE_FIELDS.map(([name, label, maxLength]) => (
          <Field key={name} label={label}>
            <input
              name={name}
              maxLength={maxLength}
              defaultValue={item ? item[name] : undefined}
            />
          </Field>
        ))}
      </div>
      <StockCostFields item={item} locked={locked} />
    </>
  );
}

function NewStockAttachments({ files }: { files: Files }) {
  return (
    <section aria-label="New stock attachments">
      <h3>Attachments</h3>
      <p>Images and PDFs upload on save. Up to 7 MiB each.</p>
      <InventoryFilePicker
        files={files.pendingFiles}
        onChange={files.setPendingFiles}
      />
    </section>
  );
}

// Files left from a failed upload are offered again on the saved item.
function SavedItemAttachments({ files, view }: { files: Files; view: View }) {
  const { record, kind, move } = view;
  if (!((kind === "stock" || kind === "component") && !move && record))
    return null;
  return (
    <>
      {files.uploadIssue && <p role="alert">{files.uploadIssue}</p>}
      <InventoryAttachments
        key={record.uuid}
        stockUuid={record.uuid}
        initialFiles={files.pendingFiles}
        onUploaded={files.reset}
      />
    </>
  );
}

function ShelfLifeBadge({ date, today }: { date?: string; today: string }) {
  const status = shelfLifeStatus(date, today);
  return status ? (
    <StatusPill tone={status === "expired" ? "danger" : "warn"} dot={false}>
      {shelfLifeLabels[status]}
    </StatusPill>
  ) : null;
}
