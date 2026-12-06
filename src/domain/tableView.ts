/**
 * Responsibility: Sorts and pages rows already in memory for tables and
 *   long lists: one comparator per column type, and 10 rows a page.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: none.
 *
 * Server history is paged elsewhere (src/data/historyPages.ts); this only
 * arranges the rows a screen already holds.
 */

/** Rows on one page of any table or long list. */
export const PAGE_SIZE = 10;

/** Stands for the hidden pages in a {@link pageNumbers} list. */
export const PAGE_GAP = "gap";

// With 44px touch targets, seven numbers beside Previous and Next already
// wrap to two rows on a 360px phone, so no more are listed in full.
const MAX_PAGES_LISTED_IN_FULL = 7;

/** Which way a sorted column runs: "asc" puts the smallest, oldest or A first. */
export type SortDirection = "asc" | "desc";

/** The sorted column and its direction. */
export interface SortState<Key extends string = string> {
  key: Key;
  direction: SortDirection;
}

/**
 * How one column orders its rows. `value` returns what the column compares;
 * a null, undefined, empty, NaN or unreadable value is blank. Dates are ISO
 * text, a timestamp or a Date. A custom `compare` gives the ascending order.
 */
export type ColumnSort<Row> =
  | { type: "text"; value(row: Row): string | null | undefined }
  | { type: "number"; value(row: Row): number | null | undefined }
  | { type: "date"; value(row: Row): string | number | Date | null | undefined }
  | {
      type: "custom";
      compare(a: Row, b: Row): number;
      isBlank?(row: Row): boolean;
    };

/** One page of a list, and the words that say which rows it shows. */
export interface Page<Row> {
  /** The page shown, from 1, after clamping. */
  page: number;
  /** At least 1, so an empty list is one empty page. */
  pageCount: number;
  total: number;
  rows: Row[];
  /** "Showing 11–20 of 37"; a single row reads "Showing 11 of 11". */
  rangeText: string;
}

/** The page a view last showed, and the view it showed it for. */
export interface PageMemory {
  page: number;
  signature: string;
}

/**
 * Orders rows by one column.
 *
 * @param rows - Left as they are.
 * @param sort - The column's rule; undefined keeps the caller's order.
 * @param direction - Flips the order of the values, never the blanks.
 * @returns A new array. Blank rows come last in both directions, and equal
 *   rows keep the caller's order in both directions.
 */
export function sortRows<Row>(
  rows: readonly Row[],
  sort: ColumnSort<Row> | undefined,
  direction: SortDirection,
): Row[] {
  if (!sort) return [...rows];
  const { isBlank, compare } = comparatorFor(sort);
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const blankA = isBlank(a);
    const blankB = isBlank(b);
    if (blankA || blankB) return Number(blankA) - Number(blankB);
    return sign * compare(a, b);
  });
}

/**
 * The sort after a column header is clicked.
 *
 * @param current - The sort now; null when no column is sorted.
 * @param key - The clicked column.
 * @param home - The screen's own order: the sort it opens with, or null
 *   when it shows rows as the caller supplies them.
 * @returns Ascending for a newly chosen column, descending for the column
 *   sorted ascending, and `home` for the column sorted descending. A
 *   column the screen already shows descending goes to ascending instead,
 *   so no click leaves the table as it was.
 */
export function nextSort<Key extends string>(
  current: SortState<Key> | null,
  key: Key,
  home: SortState<Key> | null = null,
): SortState<Key> | null {
  if (current?.key !== key) return { key, direction: "asc" };
  if (current.direction === "asc") return { key, direction: "desc" };
  const homeIsThisColumnDescending =
    home?.key === key && home.direction === "desc";
  return homeIsThisColumnDescending ? { key, direction: "asc" } : home;
}

/**
 * Cuts one page of {@link PAGE_SIZE} rows from a list.
 *
 * @param rows - The whole list, already sorted.
 * @param page - The page asked for, from 1. A page outside the list is
 *   clamped to the nearest real page, and a fraction is rounded down.
 */
export function paginate<Row>(rows: readonly Row[], page: number): Page<Row> {
  const total = rows.length;
  const pageCount = pageCountOf(total);
  const shown = Math.min(pageCount, Math.max(1, Math.floor(page) || 1));
  const start = (shown - 1) * PAGE_SIZE;
  const visible = rows.slice(start, start + PAGE_SIZE);
  return {
    page: shown,
    pageCount,
    total,
    rows: visible,
    rangeText: rangeText(start, visible.length, total),
  };
}

/**
 * The page numbers a pager offers.
 *
 * @param page - The current page, from 1.
 * @param pageCount - How many pages there are.
 * @returns Ascending. Every page up to seven; past that the first, the last
 *   and the current page with a neighbour each side, with {@link PAGE_GAP}
 *   where two or more pages are hidden (a lone hidden page is listed).
 */
export function pageNumbers(
  page: number,
  pageCount: number,
): (number | typeof PAGE_GAP)[] {
  const all = Array.from({ length: pageCount }, (_, i) => i + 1);
  if (pageCount <= MAX_PAGES_LISTED_IN_FULL) return all;
  const kept = all.filter(
    (n) => n === 1 || n === pageCount || Math.abs(n - page) <= 1,
  );
  return kept.flatMap((n, i) => [...bridge(kept[i - 1], n), n]);
}

/**
 * Names what a view's page belongs to, for {@link pageMemoryFor}.
 *
 * @param sort - The sort now.
 * @param resetKey - The caller's filters or search text.
 */
export function viewSignature(
  sort: SortState | null,
  resetKey?: string | number,
): string {
  return JSON.stringify([
    sort?.key ?? null,
    sort?.direction ?? null,
    resetKey ?? null,
  ]);
}

/**
 * What to remember as the page of the view now. A view keeps its page while
 * rows are added or removed (older history loaded, a sync), so the person
 * stays where they were.
 *
 * A page that can no longer be shown is forgotten, not just hidden, so it
 * cannot return on its own later: page 1 once the sort or reset key has
 * changed (also when it changes back to an earlier view), and the last page
 * when the list has shrunk below it.
 *
 * @param memory - The page last chosen and the view it was chosen in.
 * @param signature - The view now, from {@link viewSignature}.
 * @param total - How many rows the view holds now.
 * @returns `memory` itself while it is still right, so callers can compare
 *   by identity; otherwise a new memory for this view.
 */
export function pageMemoryFor(
  memory: PageMemory,
  signature: string,
  total: number,
): PageMemory {
  if (memory.signature !== signature) return { page: 1, signature };
  const page = Math.min(memory.page, pageCountOf(total));
  return page === memory.page ? memory : { page, signature };
}

function comparatorFor<Row>(sort: ColumnSort<Row>): {
  isBlank(row: Row): boolean;
  compare(a: Row, b: Row): number;
} {
  if (sort.type === "custom") {
    return { isBlank: sort.isBlank ?? (() => false), compare: sort.compare };
  }
  if (sort.type === "text") {
    const text = (row: Row) => sort.value(row)?.trim() ?? "";
    return {
      isBlank: (row) => text(row) === "",
      compare: (a, b) => compareText(text(a), text(b)),
    };
  }
  const number = (row: Row) => toNumber(sort.value(row));
  return {
    isBlank: (row) => Number.isNaN(number(row)),
    compare: (a, b) => number(a) - number(b),
  };
}

// Numeric collation reads "WO-9" before "WO-10"; base sensitivity keeps
// "filter" beside "Filter" as people expect from a register.
function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function toNumber(value: string | number | Date | null | undefined): number {
  if (value === null || value === undefined) return Number.NaN;
  if (typeof value === "string") return Date.parse(value);
  return typeof value === "number" ? value : value.getTime();
}

function pageCountOf(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

function rangeText(start: number, count: number, total: number): string {
  if (count === 0) return `Showing 0 of ${total}`;
  const first = start + 1;
  const last = start + count;
  const range = first === last ? `${first}` : `${first}–${last}`;
  return `Showing ${range} of ${total}`;
}

function bridge(
  previous: number | undefined,
  next: number,
): (number | typeof PAGE_GAP)[] {
  const hidden = next - (previous ?? next) - 1;
  if (hidden <= 0) return [];
  return hidden === 1 ? [next - 1] : [PAGE_GAP];
}
