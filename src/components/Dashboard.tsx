/**
 * Responsibility: The Overview: Getting started, the fleet facts, the
 *   inventory notice, KPIs, the grid of aircraft cards and what each shows as
 *   its next inspection, the maintenance outlook, AD alerts, the flight-hour
 *   chart and the aircraft detail dialog.
 * Layer: UI. Screen over the workspace snapshot; status rules live in
 *   src/domain.
 * Dependencies: src/data/store.ts, src/domain (model, dueItems, maintenance,
 *   aircraftStatus, management, partsPlanning, partsRequests, requiredParts,
 *   pilotView, overview, readings, remainingMeters, flightHours,
 *   flightReadiness, deferrals, discrepancyList, fleet, tableView,
 *   overviewPanels), ./design, ./statusTone, ./DataTable, ./panelPaging,
 *   ./AircraftCard, ./AircraftPicture, ./GettingStarted, ./OverviewCharts,
 *   ./TermTip and the aircraft, flight, flight readiness, logbook photo,
 *   paper check, parts, remaining meter and FAA components.
 */
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
  type ReactNode,
} from "react";
import { Link } from "@tanstack/react-router";
import {
  AirplaneTakeoff,
  AirplaneTilt,
  BookOpen,
  ClipboardText,
  Clock,
  DotsThree,
  HourglassMedium,
  Info,
  Package,
  Warning,
  WarningCircle,
  Wrench,
  ArrowRight,
} from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { GettingStartedCard } from "./GettingStarted";
import { isPilotView } from "../domain/pilotView";
import { overviewSections, type OverviewSection } from "../domain/overview";
import {
  shownAircraftStatus,
  type ShownAircraftStatus,
} from "../domain/aircraftStatus";
import {
  dueItems,
  type InspectionDue,
  type MaintenanceDue,
  type RequirementDue,
} from "../domain/dueItems";
import { inspectionCounters } from "../domain/management";
import {
  compareInspectionUrgency,
  INSPECTION_DUE_SOON_WITHIN,
  inspectionDueDate,
  inspectionDueLimit,
  type InspectionLimit,
} from "../domain/maintenance";
import { deferralExpired } from "../domain/deferrals";
import { reportStanding } from "../domain/discrepancyList";
import { operationalStatusLabels } from "../domain/fleet";
import { flownByWeek, flownSeconds } from "../domain/flightHours";
import { flightReadiness } from "../domain/flightReadiness";
import { PAGE_SIZE } from "../domain/tableView";
import {
  adAlertRecords,
  pairedPageSize,
  pendingFaaReviews,
  STACKED_ROWS,
} from "../domain/overviewPanels";
import { limitMeter } from "../domain/remainingMeters";
import {
  maintenancePartsPlans,
  requestedParts,
  type PartsPlan,
} from "../domain/partsPlanning";
import type { RequestSource } from "../domain/partsRequests";
import {
  partsAvailability,
  partsNeedAttention,
  type RequiredPart,
} from "../domain/requiredParts";
import { SECONDS_PER_HOUR } from "../domain/readings";
import {
  aircraftMeterLabels,
  can,
  hours,
  localDate,
  type Aircraft,
  type Inspection,
  type Snapshot,
} from "../domain/model";
import { FaaRenewalAlert } from "./FaaKeySettings";
import { ExportAircraftStatus } from "./ExportAircraftStatus";
import { ExportRecordsPackage } from "./ExportRecordsPackage";
import { AircraftForm337 } from "./AircraftFiles";
import { AircraftInspectionSchedules } from "./AircraftInspectionSchedules";
import { PartsAvailability } from "./RequiredParts";
import { FlightForm } from "./FlightForm";
import { LogbookPhotoPrompt, type LogbookPhotoTarget } from "./LogbookPhotos";
import { PaperCheckButton } from "./PaperCheck";
import { RemainingMeter } from "./RemainingMeter";
import { TermTip } from "./TermTip";
import { AircraftStatusBadge, STATUS_TONE } from "./AircraftStatus";
import { FlightReadinessLine } from "./FlightReadiness";
import { AircraftHoursTrend, HoursFlownChart } from "./OverviewCharts";
import { AircraftPicture } from "./AircraftPicture";
import {
  AircraftCard,
  HoursValue,
  Meter,
  operationalTone,
  type AircraftCardProps,
  type NextDue,
} from "./AircraftCard";
import { Pager, usePagedList } from "./DataTable";
import { usePanelPage } from "./panelPaging";
import {
  AircraftArt,
  Dialog,
  EmptyState,
  IconTile,
  KpiStrip,
  KpiTile,
  NoticeBar,
  PageHeader,
  Skeleton,
  RoundButton,
  SectionHeading,
  StatusPill,
  useBreakpoint,
  type IconType,
  type Tone,
} from "./design";
import { dueTone, standingTone, type InspectionState } from "./statusTone";
import "../styles/screens/dashboard.css";

// Loaded after first paint, so the aircraft grid never waits for it.
const ADAlerts = lazy(() =>
  import("./ADAlerts").then((m) => ({ default: m.ADAlerts })),
);

const DAY_MS = 86_400_000;
const DETAIL_ART_WIDTH = 260;
const HEADER_ART_WIDTH = 520;
interface Schedule {
  i: Inspection;
  counters?: ReturnType<typeof inspectionCounters>;
  hoursRemaining?: number;
  cyclesRemaining?: number;
  landingsRemaining?: number;
  daysRemaining?: number;
  /** The limit that drives the status; the card and outlook show it. */
  limit?: InspectionLimit;
  status: InspectionState;
}
type Marks = Omit<NextDue, "reference" | "tone">;
type DashboardState = ReturnType<typeof useDashboard>;
type Fleet = ReturnType<typeof fleetOf>;
type FleetProps = { s: Snapshot; fleet: Fleet };
interface DetailProps {
  aircraft: Aircraft;
  s: Snapshot;
  pilotView: boolean;
  partsPlans: PartsPlan[];
  onClose: () => void;
  onLog: () => void;
}

/**
 * The fleet dashboard: KPIs, a card per aircraft with its most urgent
 * inspection, the maintenance outlook, AD alerts, hours flown and an aircraft
 * detail dialog.
 *
 * @returns The screen, its sections in the order `overviewSections` gives the
 *   member's role. Pilot view leaves out the review KPI, the FAA renewal
 *   alert, the outlook and parts availability, and shows each aircraft's
 *   operational status. Logging a flight needs the flight permission on an
 *   aircraft; the app shell's Log flight opens the form for any of them.
 */
export function Dashboard() {
  const d = useDashboard();
  const { s } = d;
  return (
    <div className="dash">
      <DashboardHeader s={s} fleet={d.fleet} />
      {d.savedFlight && (
        <LogbookPhotoPrompt
          target={d.savedFlight}
          onDismiss={() => d.setSavedFlight(null)}
        />
      )}
      <div className="dash-body">
        {overviewSections(s).map((section) => (
          <DashboardSection key={section} section={section} d={d} />
        ))}
      </div>
      <DashboardDialogs d={d} />
    </div>
  );
}

function DashboardSection({
  section,
  d,
}: {
  section: OverviewSection;
  d: DashboardState;
}) {
  const { s, fleet, pilotView } = d;
  switch (section) {
    case "gettingStarted":
      return <GettingStartedCard />;
    case "inventory":
      return <InventoryNotice s={s} fleet={fleet} />;
    case "kpis":
      return <FleetKpis s={s} fleet={fleet} pilotView={pilotView} />;
    case "fleet":
      return <FleetSection d={d} />;
    case "adAlerts":
      return (
        <section className="ds-card dash-ads">
          <Suspense fallback={<Skeleton shape="section" />}>
            <ADAlerts pageSize={d.panelRows} />
          </Suspense>
        </section>
      );
    case "faaRenewal":
      return <FaaRenewalAlert />;
    case "outlook":
      return <MaintenanceOutlook s={s} fleet={fleet} pageSize={d.panelRows} />;
    case "hours":
      return <HoursSection s={s} fleet={fleet} />;
  }
}

function useDashboard() {
  const s = useWorkspace((x) => x.snapshot)!;
  const today = localDate();
  // Opening a dialog re-renders the page; the due items and the chart's data
  // only change with the snapshot or the date.
  const fleet = useMemo(() => fleetOf(s, today), [s, today]);
  // flight: the aircraft whose flight form is open, null while closed.
  const [flight, setFlight] = useState<string | null>(null),
    [savedFlight, setSavedFlight] = useState<LogbookPhotoTarget | null>(null),
    [detailUuid, setDetailUuid] = useState<string | null>(null);
  return {
    s,
    pilotView: isPilotView(s),
    fleet,
    panelRows: usePanelRows(s, fleet),
    flight,
    setFlight,
    savedFlight,
    setSavedFlight,
    detailUuid,
    setDetailUuid,
  };
}

// Wide screens set the outlook beside the AD card (dashboard.css); the pair
// pages at one shared size so both cards keep one height. Stacked, each card
// pages on its own.
function usePanelRows(s: Snapshot, fleet: Fleet) {
  const wide = useBreakpoint() === "desktop";
  const sections = overviewSections(s);
  const at = sections.indexOf("outlook");
  if (!wide || at < 0 || sections[at + 1] !== "adAlerts") return STACKED_ROWS;
  const adRows = adAlertRecords(s).length + (pendingFaaReviews(s) ? 1 : 0);
  return pairedPageSize(outlookRowCount(fleet), adRows);
}

function fleetOf(s: Snapshot, today: string) {
  const due = dueItems(s, undefined, today);
  const schedules = inspectionSchedules(s, due, today);
  const statuses = new Map(
    s.aircraft.map((a) => [a.uuid, shownAircraftStatus(s, a.uuid)]),
  );
  return {
    today,
    schedules,
    /** Overdue and due-soon inspections, most urgent first. */
    due: [...schedules.values()]
      .flat()
      .filter((x) => x.status === "overdue" || x.status === "due-soon")
      .sort(compareInspectionUrgency),
    open: s.discrepancies.filter((d) => d.status === "open"),
    statuses,
    statusList: [...statuses.values()],
    thisWeek: flownByWeek(s, today, 1)[0],
    partsPlans: maintenancePartsPlans(s),
    expiredComponents: expiredComponents(s, due),
  };
}

function inspectionSchedules(
  s: Snapshot,
  due: MaintenanceDue[],
  today: string,
) {
  const schedules = new Map<string, Schedule[]>();
  for (const d of due) {
    if (d.kind !== "inspection") continue;
    const uuid = d.aircraft.uuid;
    schedules.set(uuid, [
      ...(schedules.get(uuid) ?? []),
      scheduleOf(s, d, today),
    ]);
  }
  return schedules;
}

// Components with a requirement that is anything but "Tracked": approaching
// or past a service limit.
function expiredComponents(s: Snapshot, due: MaintenanceDue[]) {
  const requirements = due.filter(
    (d): d is RequirementDue => d.kind === "componentRequirement",
  );
  return (s.management ?? []).filter(
    (c) =>
      c.kind === "component" &&
      requirements.some((d) => d.component.uuid === c.uuid && isPastTracked(d)),
  );
}

// T13 leaves what an uncomputable status means to each caller: a requirement
// fails the page, checked in record order up to the first one past Tracked.
function isPastTracked(d: RequirementDue) {
  if (!d.due) throw d.error;
  return d.due.status !== "Tracked";
}

/** Remaining amounts for one inspection; an uncomputable schedule (for
 * example a missing component) stays unverified instead of failing the page. */
function scheduleOf(s: Snapshot, d: InspectionDue, today: string): Schedule {
  const { inspection: i, aircraft: a } = d;
  if (!d.due) return { i, status: "unknown" };
  // Read again for the progress bars; dueItems measured the status on these.
  const counters = inspectionCounters(i, a, s.management, today);
  return { i, counters, ...d.due, limit: inspectionDueLimit(d.due) };
}

function DashboardHeader({ s, fleet }: FleetProps) {
  return (
    <PageHeader
      hero
      className="dash-head"
      // PageHeader reserves a picture box for any element, so no aircraft
      // means no element.
      art={s.aircraft.length > 0 && <HeaderArt aircraft={s.aircraft} />}
      title="Fleet"
      accent="overview"
      description={<HeaderFacts s={s} fleet={fleet} />}
    />
  );
}

// One aircraft shows its own picture. A fleet shows the built-in illustration,
// since any one aircraft's picture would misrepresent it.
function HeaderArt({ aircraft }: { aircraft: Snapshot["aircraft"] }) {
  if (aircraft.length > 1) return <AircraftArt width={HEADER_ART_WIDTH} />;
  return <AircraftPicture aircraft={aircraft[0]} width={HEADER_ART_WIDTH} />;
}

// The program names the counts under it, so it takes its own line; the
// counts' separators are drawn in CSS and hidden from assistive technology.
function HeaderFacts({ s, fleet }: FleetProps) {
  const program = s.programs?.find((p) => p.uuid === s.activeProgramUuid);
  const total = s.aircraft.length;
  const ready = fleet.statusList.filter((x) => flightReadiness(x).ok).length;
  return (
    <span className="dash-facts">
      {program && <span className="dash-program">{program.name}</span>}
      <span className="dash-counts">
        <span>{total} aircraft</span>
        {total > 0 && <span>{`${ready} of ${total} OK to fly`}</span>}
      </span>
    </span>
  );
}

// The low-stock half of this notice stays until stock alerts replace it.
function InventoryNotice({ s, fleet }: FleetProps) {
  const lowStock = (s.management ?? []).filter(
    (r) => r.kind === "stock" && r.quantity <= r.minimum,
  );
  const components = fleet.expiredComponents.length;
  if (!components && !lowStock.length) return null;
  return (
    <NoticeBar tone="warn" icon={Warning} className="dash-notice">
      {components} component(s) with approaching or reached service limits ·{" "}
      {lowStock.length} stock item(s) need replenishment. Review Components and
      Inventory.
    </NoticeBar>
  );
}

function FleetKpis({
  s,
  fleet,
  pilotView,
}: FleetProps & { pilotView: boolean }) {
  const { due, open } = fleet;
  // One number for hours and cycles: they share a due-soon window.
  const soon = INSPECTION_DUE_SOON_WITHIN;
  return (
    <KpiStrip
      columns={pilotView ? 3 : 4}
      className={pilotView ? "dash-kpis dash-kpis-odd" : "dash-kpis"}
    >
      <KpiTile
        label="Aircraft in your fleet"
        value={s.aircraft.length}
        icon={AirplaneTilt}
        tone="blue"
        footnote="Within your access"
      />
      <KpiTile
        label="Inspections approaching"
        value={<Figure count={due.length} tone="warn" />}
        icon={HourglassMedium}
        tone="warn"
        footnote={`Within ${soon.hours} hours / cycles or ${soon.days} days`}
      />
      <KpiTile
        label="Open discrepancies"
        value={<Figure count={open.length} tone="warn" />}
        icon={Wrench}
        tone="warn"
        footnote="Awaiting maintenance resolution"
      />
      {!pilotView && <ReviewKpi s={s} />}
    </KpiStrip>
  );
}

// A figure that needs attention carries a dot in its tone; the number itself
// stays in ink.
function Figure({ count, tone }: { count: number; tone: Tone }) {
  return (
    <span className="dash-figure">
      {count}
      {count > 0 && (
        <span className={"dash-dot dash-dot-" + tone} aria-hidden="true" />
      )}
    </span>
  );
}

function ReviewKpi({ s }: { s: Snapshot }) {
  return (
    <KpiTile
      label="Flights awaiting review"
      value={s.flights.filter((f) => f.status === "review").length}
      icon={ClipboardText}
      tone="review"
      footnote="Excluded from aircraft totals"
    />
  );
}

// `data-count` (the cards on this page) lets dashboard.css pick columns that
// fill the row: one aircraft takes the full width in a horizontal layout.
function FleetSection({ d }: { d: DashboardState }) {
  const aircrafts = notReadyFirst(d, d.s.aircraft);
  const list = usePagedList(aircrafts);
  return (
    <section className="ds-section dash-fleet">
      <SectionHeading
        title={
          <>
            Aircraft{" "}
            <span className="dash-count">
              {String(aircrafts.length).padStart(2, "0")}
            </span>
          </>
        }
      />
      {aircrafts.length > 0 ? (
        <>
          <div
            className="dash-grid"
            data-count={list.items.length}
            key={list.motionKey}
          >
            {list.items.map((a, index) => (
              <AircraftCard
                key={a.uuid}
                {...cardProps(d, a, index)}
                lone={list.items.length === 1}
              />
            ))}
          </div>
          <Pager {...list.pager} label="Aircraft pages" />
        </>
      ) : (
        <NoAircraft s={d.s} />
      )}
    </section>
  );
}

// Past one page, an aircraft that is not OK to fly comes first, so it is
// never out of sight on a later page; a shorter list keeps the fleet order.
function notReadyFirst(d: DashboardState, aircrafts: Aircraft[]) {
  if (aircrafts.length <= PAGE_SIZE) return aircrafts;
  const ready = (a: Aircraft) => {
    const status = d.fleet.statuses.get(a.uuid);
    return status ? flightReadiness(status).ok : true;
  };
  return urgentFirst(aircrafts, (a) => !ready(a));
}

/** Moves the urgent items ahead of the rest, each part in its own order. */
function urgentFirst<T>(items: readonly T[], urgent: (item: T) => boolean) {
  return [...items.filter(urgent), ...items.filter((x) => !urgent(x))];
}

function cardProps(
  d: DashboardState,
  a: Aircraft,
  index: number,
): Omit<AircraftCardProps, "lone"> {
  const { s, fleet, pilotView } = d;
  return {
    index,
    aircraft: a,
    s,
    status: fleet.statuses.get(a.uuid) ?? shownAircraftStatus(s, a.uuid),
    weekSeconds: flownSeconds(fleet.thisWeek, a.uuid),
    next: nextDue(fleet.schedules.get(a.uuid) ?? [], a, fleet.today),
    pilotView,
    onView: () => d.setDetailUuid(a.uuid),
    onLog: () => d.setFlight(a.uuid),
    componentWarning:
      pilotView &&
      fleet.expiredComponents.some(
        (c) => c.kind === "component" && c.aircraftUuid === a.uuid,
      ),
    partsAttention:
      !pilotView && upcomingPartsNeedAttention(s, fleet.partsPlans, a.uuid),
  };
}

function upcomingPartsNeedAttention(
  s: Snapshot,
  plans: PartsPlan[],
  uuid: string,
) {
  return plans.some(
    (p) =>
      p.aircraftUuid === uuid && p.upcoming && partsNeedAttention(s, p.parts),
  );
}

function NoAircraft({ s }: { s: Snapshot }) {
  return (
    <EmptyState className="dash-empty" title="No aircraft to display">
      {s.user.isAdmin
        ? "Add an aircraft in Administration."
        : "Ask your administrator to assign aircraft access."}
    </EmptyState>
  );
}

// Hours flown, then the caveat every reading of this page needs: the cards
// and counts above summarize what was recorded, never more.
function HoursSection({ s, fleet }: FleetProps) {
  return (
    <>
      {s.aircraft.length > 0 && <HoursFlownChart s={s} today={fleet.today} />}
      <p className="dash-caveat">
        Dashboard indicators summarize recorded data. Missing information never
        implies aircraft readiness.
      </p>
    </>
  );
}

function MaintenanceOutlook({
  s,
  fleet,
  pageSize,
}: FleetProps & { pageSize: number }) {
  const otherPlans = otherUpcomingPlans(fleet);
  const count = fleet.due.length + fleet.open.length + otherPlans.length;
  const rows = outlookRows(s, fleet, otherPlans);
  // The note on missing schedules takes the first row, so it pages with them.
  if (!fleet.due.length) rows.unshift(<OutlookEmpty key="empty" />);
  const list = usePanelPage(rows, pageSize, "Maintenance outlook pages");
  return (
    <section className="ds-card dash-panel dash-outlook">
      <OutlookHead count={count} />
      <div
        className="dash-panel-list"
        style={{ "--panel-rows": pageSize } as CSSProperties}
      >
        {list.rows}
      </div>
      <Pager {...list.pager} />
    </section>
  );
}

/** Rows the outlook lists: its items, and the missing-schedules note. */
function outlookRowCount(fleet: Fleet) {
  const items =
    fleet.due.length + fleet.open.length + otherUpcomingPlans(fleet).length;
  return fleet.due.length ? items : items + 1;
}

// Every urgent row (overdue inspections, open discrepancies, expired
// deferrals) comes first so page 1 holds it, even an open report that does
// not ground the aircraft and so reads in the warn tone. Within each group
// the outlook keeps its order: inspections most urgent first, discrepancies,
// parts plans.
function outlookRows(s: Snapshot, fleet: Fleet, otherPlans: PartsPlan[]) {
  const rows = [
    ...inspectionRows(s, fleet),
    ...discrepancyRows(s, fleet),
    ...otherPlans.map((p) => ({
      danger: false,
      node: (
        <PartsOutlook
          key={p.uuid}
          plan={p}
          registration={registrationOf(s, p.aircraftUuid)}
        />
      ),
    })),
  ];
  return urgentFirst(rows, (row) => row.danger).map((row) => row.node);
}

function inspectionRows(s: Snapshot, { due, today }: Fleet) {
  return due.map((x) => ({
    danger: x.status === "overdue",
    node: (
      <InspectionOutlook
        key={x.i.uuid}
        schedule={x}
        registration={registrationOf(s, x.i.aircraftUuid)}
        today={today}
      />
    ),
  }));
}

function discrepancyRows(s: Snapshot, { open, today }: Fleet) {
  return open.map((d) => ({
    // Undeferred and expired reports lead the outlook, grounding or not.
    danger: !d.deferral || deferralExpired(d.deferral, today),
    node: (
      <DiscrepancyOutlook
        key={d.uuid}
        report={d}
        registration={registrationOf(s, d.aircraftUuid)}
        today={today}
      />
    ),
  }));
}

// Upcoming parts plans for anything the outlook does not already list.
function otherUpcomingPlans({ partsPlans, due, open }: Fleet) {
  return partsPlans.filter(
    (p) =>
      p.upcoming &&
      !due.some((x) => x.i.uuid === p.uuid) &&
      !open.some((d) => d.uuid === p.uuid),
  );
}

const registrationOf = (s: Snapshot, uuid: string) =>
  s.aircraft.find((a) => a.uuid === uuid)?.registration ?? "Unknown aircraft";

function OutlookHead({ count }: { count: number }) {
  return (
    <SectionHeading
      title="Maintenance outlook"
      end={
        <StatusPill tone={count ? "warn" : "neutral"} dot={false}>
          {count} {count === 1 ? "item" : "items"}
        </StatusPill>
      }
    />
  );
}

function OutlookEmpty() {
  return (
    <div className="ds-row dash-outlook-empty">
      <span>
        <strong>No approaching inspections</strong>
        <small>Missing schedules remain unverified.</small>
      </span>
    </div>
  );
}

function PartsOutlook({
  plan,
  registration,
}: {
  plan: PartsPlan;
  registration: string;
}) {
  return (
    <OutlookRow
      to="/components"
      icon={Package}
      tone="warn"
      title={plan.label}
      aircraft={registration}
    >
      <PartsChip parts={plan.parts} />
    </OutlookRow>
  );
}

function InspectionOutlook({
  schedule: x,
  registration,
  today,
}: {
  schedule: Schedule;
  registration: string;
  today: string;
}) {
  return (
    <OutlookRow
      to="/inspections"
      icon={Clock}
      tone={x.status === "overdue" ? "danger" : "warn"}
      title={x.i.reference}
      aircraft={registration}
      detail={intervalText(x.i) || x.i.description}
      hint={x.i.description}
      value={dueShort(x, today)}
      meter={
        x.limit && (
          <RemainingMeter
            meter={limitMeter(x.i, x.limit)}
            item={x.i.reference || x.i.description}
          />
        )
      }
    >
      <PartsChip
        parts={x.i.requiredParts}
        source={{ kind: "inspection", uuid: x.i.uuid, workOrderUuid: "" }}
      />
    </OutlookRow>
  );
}

function DiscrepancyOutlook({
  report: d,
  registration,
  today,
}: {
  report: Snapshot["discrepancies"][number];
  registration: string;
  today: string;
}) {
  const { tone, title, value } = discrepancyOutlook(d, today);
  return (
    <OutlookRow
      to="/discrepancies"
      icon={Warning}
      tone={tone}
      title={title}
      aircraft={registration}
      detail={d.description}
      value={value}
    >
      <PartsChip
        parts={d.requiredParts}
        source={{ kind: "discrepancy", uuid: d.uuid, workOrderUuid: "" }}
      />
    </OutlookRow>
  );
}

function discrepancyOutlook(
  d: Snapshot["discrepancies"][number],
  today: string,
): { tone: Tone; title: string; value: string } {
  const standing = reportStanding(d, today);
  const tone = standingTone(standing);
  if (!d.deferral) return { tone, title: "Open discrepancy", value: "Open" };
  if (standing === "expired")
    return { tone, title: "Deferral expired", value: "Expired" };
  return { tone, title: "Deferred discrepancy", value: "Deferred" };
}

// One line under the title: the aircraft as a chip, then the interval or
// description; the full description stays in the tooltip. The due pill and
// its meter share the end column, so most rows keep two lines and the paired
// cards' pages match in height.
interface OutlookRowProps {
  to: "/inspections" | "/discrepancies" | "/components";
  icon: IconType;
  tone: Tone;
  title: string;
  aircraft: string;
  detail?: string;
  hint?: string;
  value?: string;
  meter?: ReactNode;
  children?: ReactNode;
}

function OutlookRow(props: OutlookRowProps) {
  const { to, icon, tone, title, aircraft, detail, value, meter } = props;
  return (
    <Link to={to} className="ds-row dash-outlook-row">
      <IconTile icon={icon} tone={tone} size="md" />
      <span className="dash-outlook-text">
        <strong className="dash-outlook-title">{title}</strong>
        <span className="dash-outlook-sub" title={props.hint ?? detail}>
          <span className="dash-reg-chip">{aircraft}</span>
          {detail && <> · {detail}</>}
        </span>
        {props.children}
      </span>
      <span className="dash-outlook-end">
        {value && (
          <StatusPill tone={tone} className="dash-outlook-value">
            {value}
          </StatusPill>
        )}
        {meter}
      </span>
    </Link>
  );
}

// Whichever limit comes first ends the interval, so the limits read as one
// "every 600 h / 24 mo" line.
function intervalText(i: Inspection) {
  const limits = [
    i.intervalSeconds &&
      `${(i.intervalSeconds / SECONDS_PER_HOUR).toLocaleString("en-US", {
        maximumFractionDigits: 1,
      })} h`,
    i.intervalCycles && `${i.intervalCycles.toLocaleString()} cycles`,
    i.intervalLandings && `${i.intervalLandings.toLocaleString()} landings`,
    i.intervalMonths && `${i.intervalMonths} mo`,
  ].filter(Boolean);
  return limits.length ? `every ${limits.join(" / ")}` : "";
}

// The outlook gives the parts verdict in one chip; the row's link leads to
// the per-part lines (need, available, on order, shipped).
function PartsChip({
  parts = [],
  source,
}: {
  parts?: RequiredPart[];
  source?: RequestSource;
}) {
  const { snapshot, online, connected } = useWorkspace();
  if (!snapshot) return null;
  const needed = (source && requestedParts(snapshot, source)) ?? parts;
  if (!needed.length) return null;
  const { tone, label } = partsVerdict(partsAvailability(snapshot, needed));
  const cached = !online || !connected ? " · cached stock" : "";
  return (
    <StatusPill tone={tone} icon={Package} className="dash-outlook-parts">
      {label}
      {cached}
    </StatusPill>
  );
}

function partsVerdict(rows: ReturnType<typeof partsAvailability>) {
  if (rows.some((p) => p.available === undefined))
    return { tone: "warn" as const, label: "Parts availability unknown" };
  const short = rows.reduce((n, p) => n + (p.shortage ?? 0), 0);
  if (!short) return { tone: "good" as const, label: "Parts available" };
  return {
    tone: "warn" as const,
    label: `${short} ${short === 1 ? "part" : "parts"} short`,
  };
}

function DashboardDialogs({ d }: { d: DashboardState }) {
  const detail = d.s.aircraft.find((a) => a.uuid === d.detailUuid);
  return (
    <>
      {d.flight !== null && <LogFlightDialog d={d} flight={d.flight} />}
      {detail && (
        <AircraftDetail
          aircraft={detail}
          s={d.s}
          pilotView={d.pilotView}
          partsPlans={d.fleet.partsPlans}
          onClose={() => d.setDetailUuid(null)}
          onLog={() => {
            d.setDetailUuid(null);
            d.setFlight(detail.uuid);
          }}
        />
      )}
    </>
  );
}

// `flight` is the aircraft to log for.
function LogFlightDialog({ d, flight }: { d: DashboardState; flight: string }) {
  const closeFlight = () => d.setFlight(null);
  return (
    <Dialog
      title="Log a flight"
      subtitle="Saved on this device first, then synced."
      onClose={closeFlight}
      dismissOnScrim={false}
      className="dash-flight"
    >
      <FlightForm
        aircraftUuid={flight}
        onSaved={(f) =>
          d.setSavedFlight({
            aircraftUuid: f.aircraftUuid,
            linkedKind: "flight",
            linkedUuid: f.uuid,
          })
        }
        onDone={closeFlight}
        onCancel={closeFlight}
      />
    </Dialog>
  );
}

/** The most urgent inspection of an aircraft, described the way the card
 * shows it: remaining amount, and the last/due marks that are on record. */
function nextDue(schedules: Schedule[], a: Aircraft, today: string): NextDue {
  const next = [...schedules].sort(compareInspectionUrgency)[0];
  if (!next)
    return {
      reference: "No inspection schedule",
      remaining: "Maintenance information needed",
      tone: "neutral",
    };
  const { i } = next;
  const reference = i.reference || i.description;
  const tone = dueTone(next.status);
  const marks = limitMarks(next, a, today);
  if (marks) return { reference, tone, ...marks };
  return {
    reference,
    tone,
    remaining: i.calendarExempt
      ? "Calendar exempt"
      : "Maintenance information needed",
  };
}

function limitMarks(x: Schedule, a: Aircraft, today: string) {
  const { i, counters } = x;
  switch (x.limit?.dimension) {
    case "hours":
      return hoursMarks(x);
    case "days":
      return daysMarks(x, today);
    case "cycles":
      return countMarks(x.cyclesRemaining, "cycle", "cycles", {
        last: i.lastCycles,
        due: i.dueCycles,
        now: counters?.cycles,
      });
    case "landings":
      return countMarks(x.landingsRemaining, "landing", "landings", {
        last: i.lastLandings,
        due: i.dueLandings,
        now: a.landings,
      });
  }
  return undefined;
}

function hoursMarks({ i, counters, hoursRemaining }: Schedule) {
  if (hoursRemaining === undefined) return undefined;
  return {
    remaining: amount(hoursRemaining, "h", "h", 1),
    progress:
      counters?.seconds === undefined
        ? undefined
        : used(i.lastSeconds, i.dueSeconds, counters.seconds),
    last: i.lastSeconds !== undefined ? `${hours(i.lastSeconds)} h` : undefined,
    due: i.dueSeconds !== undefined ? `${hours(i.dueSeconds)} h` : undefined,
  };
}

function daysMarks({ i, daysRemaining }: Schedule, today: string) {
  const dueDate = inspectionDueDate(i);
  if (!dueDate || daysRemaining === undefined) return undefined;
  return {
    remaining: amount(daysRemaining, "day", "days", 0, "Due today"),
    progress: i.lastDate
      ? used(dayNumber(i.lastDate), dayNumber(dueDate), dayNumber(today))
      : undefined,
    last: i.lastDate ? formatDate(i.lastDate) : undefined,
    due: formatDate(dueDate),
  };
}

// Cycles and landings: the marks read "1,200 cycles" whatever the count.
function countMarks(
  remaining: number | undefined,
  singular: string,
  plural: string,
  counter: { last?: number; due?: number; now?: number },
): Marks | undefined {
  if (remaining === undefined) return undefined;
  const { last, due, now } = counter;
  const mark = (n?: number) =>
    n !== undefined ? `${n.toLocaleString()} ${plural}` : undefined;
  return {
    remaining: amount(remaining, singular, plural),
    progress: now === undefined ? undefined : used(last, due, now),
    last: mark(last),
    due: mark(due),
  };
}

const dayNumber = (iso: string) => Date.parse(iso + "T00:00:00Z") / DAY_MS;
function formatDate(iso: string, today?: string) {
  const d = new Date(iso + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(today && today.slice(0, 4) === iso.slice(0, 4)
      ? {}
      : { year: "numeric" }),
    timeZone: "UTC",
  });
}
const fixed = (value: number, decimals: number) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
/** "8.8 h remaining", "3 days overdue", "Due now". */
function amount(
  value: number,
  singular: string,
  plural: string,
  decimals = 0,
  zero = "Due now",
) {
  if (value === 0) return zero;
  const abs = Math.abs(value);
  return `${fixed(abs, decimals)} ${abs === 1 ? singular : plural} ${value < 0 ? "overdue" : "remaining"}`;
}
/** Fraction of the interval used, when both ends of the interval are
 * recorded. */
function used(last: number | undefined, due: number | undefined, now: number) {
  return last !== undefined && due !== undefined && due > last
    ? (now - last) / (due - last)
    : undefined;
}
/** Compact due value for the maintenance outlook ("8.8 h", "26 Nov"), for
 * the limit that drives the inspection's status. A usage limit at 0 is
 * reached (GLOSSARY "Overdue"), so it reads "Due now", as on the cards. */
function dueShort(x: Schedule, today: string) {
  const short = (v: number, unit: string, decimals = 0) => {
    if (v === 0) return "Due now";
    return v < 0
      ? `${fixed(-v, decimals)} ${unit} overdue`
      : `${fixed(v, decimals)} ${unit}`;
  };
  const { limit } = x;
  if (limit?.dimension === "hours") return short(limit.remaining, "h", 1);
  const dueDate = inspectionDueDate(x.i);
  if (limit?.dimension === "days" && dueDate)
    return (
      formatDate(dueDate, today) + (limit.remaining < 0 ? " · overdue" : "")
    );
  if (limit?.dimension === "landings")
    return short(limit.remaining, "landings");
  return short(x.cyclesRemaining ?? 0, "cycles");
}

function AircraftDetail(detail: DetailProps) {
  const { aircraft: a, s } = detail;
  const status = shownAircraftStatus(s, a.uuid);
  return (
    <Dialog
      title={a.registration}
      size="wide"
      onClose={detail.onClose}
      className="dash-detail"
      header={
        <RoundButton
          label="Close dialog"
          onClick={detail.onClose}
          className="dash-detail-close"
        />
      }
      footer={<DetailActions {...detail} />}
    >
      <DetailHero aircraft={a} status={status} />
      <DetailStats aircraft={a} />
      <div className="dash-detail-cols">
        <div className="dash-detail-col dash-detail-side">
          <StatusNotes aircraft={a} status={status} />
          <DetailHours {...detail} />
        </div>
        <div className="dash-detail-col">
          <DetailRecords {...detail} />
        </div>
      </div>
    </Dialog>
  );
}

function DetailHero({
  aircraft: a,
  status,
}: {
  aircraft: Aircraft;
  status: ShownAircraftStatus;
}) {
  return (
    <div className="dash-detail-hero">
      <div className="dash-detail-id">
        <p className="eyebrow">AIRCRAFT</p>
        <h2>{a.registration}</h2>
        <p className="dash-detail-sub">
          {a.make} {a.model} · Serial {a.serial} ·{" "}
          {a.program || "No program assigned"}
        </p>
        <AircraftStatusBadge status={status} className="dash-detail-pill" />
        <FlightReadinessLine status={status} />
      </div>
      <AircraftPicture
        aircraft={a}
        width={DETAIL_ART_WIDTH}
        className="dash-detail-art"
      />
    </div>
  );
}

// On phones the exports fold behind "More" so the footer keeps the sheet
// readable; the panel stays mounted (hidden by CSS) so an export in progress
// or a paper check opened from it survives the panel closing.
function DetailActions({ aircraft: a, s, onLog }: DetailProps) {
  const moreButton = useRef<HTMLButtonElement>(null);
  const more = useMoreActions(moreButton);
  return (
    <div className="dash-detail-actions">
      <button
        ref={moreButton}
        type="button"
        className="button dash-detail-more"
        aria-expanded={more.open}
        aria-controls={more.panelId}
        onClick={more.toggle}
      >
        <DotsThree size={18} aria-hidden="true" /> More
      </button>
      <div
        id={more.panelId}
        role="group"
        aria-label="More actions"
        className="dash-detail-export"
        data-open={more.open || undefined}
      >
        <ExportAircraftStatus aircraftUuid={a.uuid} state={s} />
        <ExportRecordsPackage aircraftUuid={a.uuid} state={s} />
        <PaperCheckButton aircraftUuid={a.uuid} state={s} />
      </div>
      <Link to="/flights" className="button">
        <BookOpen size={18} aria-hidden="true" /> Flight history
      </Link>
      {can(s, a.uuid, "flight") && (
        <button type="button" className="button primary" onClick={onLog}>
          <AirplaneTakeoff size={18} aria-hidden="true" /> Log flight
        </button>
      )}
    </div>
  );
}

// Escape on "More" or in its panel closes the panel and returns focus to
// "More" without closing the aircraft dialog; Escape inside a dialog opened
// from the panel is that dialog's own.
function useMoreActions(button: RefObject<HTMLButtonElement | null>) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        !isInMorePanel(e.target, button.current, panelId)
      )
        return;
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, button, panelId]);
  return { open, panelId, toggle: () => setOpen((o) => !o) };
}

function isInMorePanel(
  target: EventTarget | null,
  button: HTMLElement | null,
  panelId: string,
) {
  if (!(target instanceof Element) || !button) return false;
  if (target === button) return true;
  const panel = document.getElementById(panelId);
  return (
    !!panel?.contains(target) &&
    target.closest("dialog") === panel.closest("dialog")
  );
}

function DetailStats({ aircraft: a }: { aircraft: Aircraft }) {
  return (
    <dl className="ds-card ds-facts bare dash-detail-stats">
      <HoursStat
        term={
          a.helicopter ? (
            "Run-time hourmeter (console Hobbs)"
          ) : (
            <TermTip term="hobbs" />
          )
        }
        seconds={a.currentHobbs}
      />
      <HoursStat term={<TermTip term="tach" />} seconds={a.currentTach} />
      {a.flightTimeLog && (
        <Meter term="Flight time log">
          {a.currentFlightTimeLog === undefined ? (
            "Not recorded"
          ) : (
            <HoursValue seconds={a.currentFlightTimeLog} />
          )}
        </Meter>
      )}
      {a.helicopter && a.currentCyclicHobbs !== undefined && (
        <HoursStat term="Collective hourmeter" seconds={a.currentCyclicHobbs} />
      )}
      <Meter term="Landings">{a.landings.toLocaleString()}</Meter>
      <Meter term="Tracking meter">{aircraftMeterLabels[a.meter]}</Meter>
    </dl>
  );
}

function HoursStat({ term, seconds }: { term: ReactNode; seconds: number }) {
  return (
    <Meter term={term}>
      <HoursValue seconds={seconds} />
    </Meter>
  );
}

function StatusNotes({
  aircraft: a,
  status,
}: {
  aircraft: Aircraft;
  status: ShownAircraftStatus;
}) {
  const tone = STATUS_TONE[status.level];
  return (
    <section className="dash-detail-section" aria-labelledby="dash-notes">
      <h3 id="dash-notes">Status notes</h3>
      <ul className="dash-notes" aria-label={`${a.registration} status notes`}>
        {status.reasons.map((r) => (
          <li
            key={r.kind + r.entityUuid + r.label}
            className={"dash-note " + tone}
          >
            <WarningCircle size={18} aria-hidden="true" />
            {r.label}
          </li>
        ))}
        <li className={"dash-note " + operationalTone(a)}>
          <Info size={18} aria-hidden="true" />
          Profile status: {operationalStatusLabels[a.operationalStatus]}.
        </li>
      </ul>
      <p className="dash-detail-foot">
        Status derives from recorded data. Missing information never implies
        aircraft readiness.
      </p>
    </section>
  );
}

function DetailHours({ aircraft: a, s }: DetailProps) {
  return (
    <section className="dash-detail-section" aria-labelledby="dash-hours">
      <h3 id="dash-hours">Hours flown</h3>
      <AircraftHoursTrend aircraft={a} s={s} today={localDate()} />
    </section>
  );
}

function DetailRecords(detail: DetailProps) {
  const { aircraft: a, s, pilotView } = detail;
  return (
    <>
      <div className="dash-detail-section dash-detail-inspections">
        <AircraftInspectionSchedules key={a.uuid} aircraft={a} state={s} />
        {!pilotView && (
          <Link to="/inspections" className="ds-link dash-detail-manage">
            Manage <ArrowRight size={14} aria-hidden="true" />
          </Link>
        )}
      </div>
      <div className="dash-detail-section dash-detail-ads">
        <Suspense fallback={<Skeleton shape="section" />}>
          <ADAlerts aircraftUuid={a.uuid} />
        </Suspense>
      </div>
      <AircraftForm337 state={s} aircraft={a} />
      {!pilotView && <DetailParts {...detail} />}
    </>
  );
}

function DetailParts({ aircraft: a, partsPlans }: DetailProps) {
  const plans = partsPlans.filter((p) => p.aircraftUuid === a.uuid);
  return (
    <section
      className="dash-detail-section"
      aria-labelledby="dash-detail-parts"
    >
      <h3 id="dash-detail-parts">Maintenance parts availability</h3>
      {plans.length ? (
        plans.map((p) => (
          <div className="dash-detail-part" key={p.uuid}>
            <strong>{p.label}</strong>
            <PartsAvailability parts={p.parts} />
          </div>
        ))
      ) : (
        <p className="dash-detail-empty">
          No inventory parts linked to active maintenance items.
        </p>
      )}
    </section>
  );
}
