/**
 * Responsibility: The maintenance calendar: a month of what falls due across
 *   the fleet, as a grid on wider screens and a day-by-day agenda on phones,
 *   then the items that have no date, least usage left first.
 * Layer: UI. Read-only; projections from src/domain/forecast.ts, laid out by
 *   src/domain/dueCalendar.ts.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store.ts, src/domain (dueCalendar, forecast, model), ./Planning
 *   (readable items, tones, status words), ./statusTone (type),
 *   ./OpsList, ./DataTable, ./design, ./calendarMore (panel placement),
 *   ./maintenanceCalendar.css.
 *
 * A grid day shows its first item; the rest open in a "more" popover, so a
 * busy day never makes its week taller. Phones keep the agenda, which lists
 * every item.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Link } from "@tanstack/react-router";
import {
  Airplane,
  CaretDown,
  CaretLeft,
  CaretRight,
} from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import {
  compareUsageLeft,
  dueMonth,
  monthOf,
  shiftMonth,
  type CalendarDay,
} from "../domain/dueCalendar";
import type { ForecastItem } from "../domain/forecast";
import { localDate, type Snapshot } from "../domain/model";
import {
  forecastTone,
  readableAircraft,
  readableForecast,
  statusText,
} from "./Planning";
import type { DueTone } from "./statusTone";
import { OpsSelect } from "./OpsList";
import {
  EmptyState,
  PageHeader,
  StatusPill,
  Toolbar,
  useBreakpoint,
} from "./design";
import {
  Pager,
  SortableTh,
  useTableView,
  type TableSorts,
  type TableView,
} from "./DataTable";
import { placeMorePanel } from "./calendarMore";
import "./maintenanceCalendar.css";

const WEEKDAYS = [
  ["Mon", "Monday"],
  ["Tue", "Tuesday"],
  ["Wed", "Wednesday"],
  ["Thu", "Thursday"],
  ["Fri", "Friday"],
  ["Sat", "Saturday"],
  ["Sun", "Sunday"],
] as const;
const ITEM_SCREENS = {
  inspection: "/inspections",
  component: "/components",
  ad: "/airworthiness",
} as const;
const BASIS_WORDS = { hours: "hours", cycles: "cycles", landings: "landings" };
const UNDATED_TITLE = "Due by hours, no date";
// Scheduled and unknown items share a tone, so usage left orders them.
const TONE_RANK: Record<DueTone, number> = { danger: 0, warn: 1, neutral: 2 };

type Calendar = ReturnType<typeof useCalendar>;
type CalendarProps = { calendar: Calendar };
type UndatedRow = { item: ForecastItem; registration: string };
type UndatedKey = "aircraft" | "item" | "remaining" | "status";

const byUsageLeft = (a: UndatedRow, b: UndatedRow) =>
  compareUsageLeft(a.item.remainingValues, b.item.remainingValues);
const UNDATED_SORTS: TableSorts<UndatedRow, UndatedKey> = {
  aircraft: { type: "text", value: (r) => r.registration },
  item: { type: "text", value: (r) => r.item.title },
  remaining: {
    type: "custom",
    compare: byUsageLeft,
    isBlank: (r) => !r.item.remainingValues,
  },
  status: {
    type: "custom",
    compare: (a, b) =>
      TONE_RANK[forecastTone(a.item)] - TONE_RANK[forecastTone(b.item)] ||
      byUsageLeft(a, b),
  },
};
const LEAST_LEFT_FIRST = { key: "remaining", direction: "asc" } as const;

/**
 * The maintenance calendar screen: every inspection, component requirement
 * and AD task the user may read, on the date it falls due, a month at a
 * time. Usage-limited items sit on the date the forecast projects; overdue
 * items sit on today; items with no date are listed below the month.
 *
 * @returns The screen; it changes no records.
 */
export function MaintenanceCalendar() {
  const calendar = useCalendar();
  const phone = useBreakpoint() === "phone";
  return (
    <div className="mcal ops-page">
      <PageHeader
        eyebrow="MAINTENANCE"
        title="Maintenance"
        accent="calendar"
        description="What falls due across the fleet, by day. Dates for hours, cycles and landings are projected from recent flights."
      />
      <CalendarToolbar calendar={calendar} />
      <div className="mcal-body">
        {phone ? (
          <Agenda calendar={calendar} />
        ) : (
          <MonthGrid calendar={calendar} />
        )}
        <Undated calendar={calendar} phone={phone} />
      </div>
    </div>
  );
}

function useCalendar() {
  const s = useWorkspace((x) => x.snapshot)!;
  const today = localDate();
  const [month, setMonth] = useState(monthOf(today));
  const [aircraft, setAircraft] = useState("");
  const all = useMemo(() => readableForecast(s, today), [s, today]);
  // Memoised so the undated table keeps its sorted rows between renders.
  const layout = useMemo(
    () =>
      dueMonth(
        all.filter((i) => !aircraft || i.aircraftUuid === aircraft),
        month,
      ),
    [all, aircraft, month],
  );
  return { s, today, month, setMonth, aircraft, setAircraft, layout };
}

function CalendarToolbar({ calendar: c }: CalendarProps) {
  const label = monthLabel(c.month);
  return (
    <Toolbar className="mcal-toolbar">
      <div className="mcal-nav">
        <button
          type="button"
          className="icon-button"
          aria-label="Previous month"
          onClick={() => c.setMonth(shiftMonth(c.month, -1))}
        >
          <CaretLeft size={20} aria-hidden="true" />
        </button>
        <h2 className="mcal-month" aria-live="polite">
          {label}
        </h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Next month"
          onClick={() => c.setMonth(shiftMonth(c.month, 1))}
        >
          <CaretRight size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="button small"
          onClick={() => c.setMonth(monthOf(c.today))}
        >
          Today
        </button>
      </div>
      <AircraftFilter calendar={c} />
    </Toolbar>
  );
}

function AircraftFilter({ calendar: c }: CalendarProps) {
  return (
    <OpsSelect
      label="Aircraft"
      icon={Airplane}
      value={c.aircraft}
      onChange={c.setAircraft}
    >
      <option value="">All aircraft</option>
      {readableAircraft(c.s).map((a) => (
        <option key={a.uuid} value={a.uuid}>
          {a.registration}
        </option>
      ))}
    </OpsSelect>
  );
}

function MonthGrid({ calendar: c }: CalendarProps) {
  return (
    <div className="mcal-grid-frame">
      <table className="mcal-grid">
        <caption className="sr-only">
          Maintenance due in {monthLabel(c.month)}
        </caption>
        <thead>
          <tr>
            {WEEKDAYS.map(([short, long]) => (
              <th key={short} scope="col">
                <abbr title={long}>{short}</abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {c.layout.weeks.map((week) => (
            <tr key={week[0].date}>
              {week.map((day) => (
                <GridDay key={day.date} day={day} calendar={c} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GridDay({
  day,
  calendar: c,
}: CalendarProps & { day: CalendarDay<ForecastItem> }) {
  const isToday = day.date === c.today;
  const [first, ...rest] = day.items;
  const classes = ["mcal-day", !day.inMonth && "outside", isToday && "today"];
  return (
    <td
      className={classes.filter(Boolean).join(" ")}
      aria-current={isToday ? "date" : undefined}
    >
      <span className="mcal-date" aria-hidden="true">
        {Number(day.date.slice(8))}
      </span>
      <span className="sr-only">
        {dayLabel(day.date)}
        {isToday ? ", today" : ""}
      </span>
      {first && <DueList items={[first]} s={c.s} label={dayLabel(day.date)} />}
      {rest.length > 0 && (
        <MoreItems
          items={rest}
          s={c.s}
          date={day.date}
          closeKey={`${c.month}|${c.aircraft}`}
        />
      )}
    </td>
  );
}

/**
 * The button and popover that hold a grid day's items after the first. The
 * panel sits in the top layer, so opening it moves no cell or week.
 */
function MoreItems({
  items,
  s,
  date,
  closeKey,
}: {
  items: ForecastItem[];
  s: Snapshot;
  date: string;
  closeKey: string;
}) {
  const more = useMorePanel(closeKey);
  const { id, open, button, panel } = more;
  const label = dayLabel(date);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="mcal-more"
        popoverTarget={id}
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Show ${items.length} more on ${label}`}
      >
        <span>+{items.length} more</span>
        <CaretDown size={14} aria-hidden="true" />
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        role="group"
        aria-label={`More due on ${label}`}
        className="mcal-more-panel"
        onToggle={more.onToggle}
      >
        <DueList items={items} s={s} />
      </div>
    </>
  );
}

// Open state, refs and placement for one day's panel; it closes when the
// month or the aircraft filter (closeKey) changes.
function useMorePanel(closeKey: string) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useCloseOnScrollOrResize(open, panel);
  // A closed popover ignores hidePopover, so this only acts on an open one.
  useEffect(() => {
    panel.current?.hidePopover();
  }, [closeKey]);
  function onToggle(event: { newState: string }) {
    const opening = event.newState === "open";
    setOpen(opening);
    if (opening && button.current && panel.current)
      placeOpenPanel(button.current, panel.current);
  }
  return { id, open, button, panel, onToggle };
}

// A fixed panel would float away from its button as the page scrolls or the
// window changes size; a scroll inside the panel keeps it.
function useCloseOnScrollOrResize(
  open: boolean,
  panel: RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const close = () => panel.current?.hidePopover();
    const onScroll = (event: Event) => {
      const inside =
        event.target instanceof Node && panel.current?.contains(event.target);
      if (!inside) close();
    };
    window.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, [open, panel]);
}

// Boxes are in screen pixels, but top, left, width and max-height are read in
// the page's zoom (the "Larger text" setting zooms <html>), so they are
// divided back. The width goes in first: the panel's height depends on it.
function placeOpenPanel(button: HTMLElement, panel: HTMLElement) {
  const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const anchor = button.getBoundingClientRect();
  const column = (button.closest("td") ?? button).getBoundingClientRect();
  panel.style.maxHeight = "";
  panel.style.width = `${placeMorePanel(anchor, column, 0, viewport).width / zoom}px`;
  const height = panel.getBoundingClientRect().height;
  const place = placeMorePanel(anchor, column, height, viewport);
  panel.style.top = `${place.top / zoom}px`;
  panel.style.left = `${place.left / zoom}px`;
  panel.style.maxHeight = `${place.maxHeight / zoom}px`;
}

function Agenda({ calendar: c }: CalendarProps) {
  const { agenda } = c.layout;
  if (!agenda.length)
    return (
      <EmptyState title={`Nothing falls due in ${monthLabel(c.month)}`}>
        Items with no projected date are listed below.
      </EmptyState>
    );
  return (
    <ol className="mcal-agenda" aria-label={`Due in ${monthLabel(c.month)}`}>
      {agenda.map((day) => (
        <li key={day.date} className="mcal-agenda-day">
          <h3 aria-current={day.date === c.today ? "date" : undefined}>
            {dayLabel(day.date)}
            {day.date === c.today && <span className="mcal-today"> Today</span>}
          </h3>
          <DueList items={day.items} s={c.s} label={dayLabel(day.date)} />
        </li>
      ))}
    </ol>
  );
}

function Undated({ calendar: c, phone }: CalendarProps & { phone: boolean }) {
  const { undated } = c.layout;
  const rows = useMemo(
    () =>
      undated.map((item) => ({
        item,
        registration: registrationOf(c.s, item),
      })),
    [undated, c.s],
  );
  const view = useTableView(rows, UNDATED_SORTS, {
    initialSort: LEAST_LEFT_FIRST,
    resetKey: c.aircraft,
  });
  return (
    <aside className="mcal-undated" aria-labelledby="mcal-undated-title">
      <header className="mcal-undated-head">
        <h2 id="mcal-undated-title">{UNDATED_TITLE}</h2>
        <span className="mcal-count">{countText(undated.length)}</span>
        <p className="mcal-help">
          Limits in hours, cycles or landings with too little flight history to
          project a date.
        </p>
      </header>
      {!undated.length && (
        <EmptyState title="Every usage limit has a date" className="mcal-empty">
          Nothing is waiting on more flight history.
        </EmptyState>
      )}
      {undated.length > 0 &&
        (phone ? (
          <UndatedList rows={view.rows} motionKey={view.motionKey} />
        ) : (
          <UndatedTable view={view} />
        ))}
      <Pager {...view.pager} label="Items with no date, pages" />
    </aside>
  );
}

function UndatedTable({ view }: { view: TableView<UndatedRow, UndatedKey> }) {
  return (
    <div className="table-wrap">
      <table
        className="data-table mcal-undated-table"
        aria-label={UNDATED_TITLE}
      >
        <thead>
          <tr>
            <SortableTh {...view.th("aircraft")}>Aircraft</SortableTh>
            <SortableTh {...view.th("item")}>Item</SortableTh>
            <SortableTh {...view.th("remaining")}>Remaining</SortableTh>
            <SortableTh {...view.th("status")}>Status</SortableTh>
          </tr>
        </thead>
        <tbody key={view.motionKey} className="dt-body">
          {view.rows.map(({ item, registration }) => (
            <tr key={item.key}>
              <td className="mcal-reg">{registration}</td>
              <td className="mcal-item-cell">
                <Link to={ITEM_SCREENS[item.kind]} className="mcal-row-link">
                  {item.title}
                </Link>
                {item.detail && <span className="mcal-sub">{item.detail}</span>}
              </td>
              <td>{item.remaining || "—"}</td>
              <td>
                <UndatedStatus item={item} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Phones get a list in the same order: four columns do not fit 390px.
function UndatedList({
  rows,
  motionKey,
}: {
  rows: UndatedRow[];
  motionKey: string;
}) {
  return (
    <ul
      key={motionKey}
      className="mcal-undated-list dt-body"
      aria-label={UNDATED_TITLE}
    >
      {rows.map(({ item, registration }) => (
        <li key={item.key}>
          <Link to={ITEM_SCREENS[item.kind]} className="mcal-row-link">
            {registration} · {item.title}
          </Link>
          <span className="mcal-sub">{item.remaining || "—"}</span>
          <UndatedStatus item={item} />
        </li>
      ))}
    </ul>
  );
}

function UndatedStatus({ item }: { item: ForecastItem }) {
  return <StatusPill tone={forecastTone(item)}>{statusText(item)}</StatusPill>;
}

function DueList({
  items,
  s,
  label,
}: {
  items: ForecastItem[];
  s: Snapshot;
  label?: string;
}) {
  return (
    <ul className="mcal-items" aria-label={label}>
      {items.map((item) => (
        <li key={item.key}>
          <DueLink item={item} s={s} />
        </li>
      ))}
    </ul>
  );
}

function DueLink({ item, s }: { item: ForecastItem; s: Snapshot }) {
  const tone = forecastTone(item);
  const overdue = !!item.projection?.overdue;
  const basis = item.projection?.basis;
  const name = `${registrationOf(s, item)} · ${item.title}`;
  // A narrow day cell cuts a long word with an ellipsis; the title keeps
  // the whole name reachable.
  return (
    <Link
      to={ITEM_SCREENS[item.kind]}
      className={"mcal-item mcal-tone-" + (overdue ? "danger" : tone)}
      title={name}
    >
      <strong>{name}</strong>
      {overdue && <span className="mcal-overdue">Overdue</span>}
      {!overdue && tone === "warn" && (
        <span className="mcal-soon">Due soon</span>
      )}
      {basis && basis !== "calendar" && !overdue && (
        <span className="mcal-note">Projected by {BASIS_WORDS[basis]}</span>
      )}
      {!item.projection && item.remaining && (
        <span className="mcal-note">{item.remaining}</span>
      )}
    </Link>
  );
}

function countText(count: number) {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

function registrationOf(s: Snapshot, item: ForecastItem) {
  if (!item.aircraftUuid) return "Inventory";
  const aircraft = s.aircraft.find((a) => a.uuid === item.aircraftUuid);
  return aircraft?.registration ?? "Unknown aircraft";
}

function monthLabel(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function dayLabel(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}
