/**
 * Responsibility: The shared table and list primitive: sortable column
 *   headers, the 10-per-page pager, and the hooks that hold their state.
 * Layer: UI. Arranges rows already in memory; fetches and writes nothing.
 * Dependencies: react, react-dom, @phosphor-icons/react,
 *   src/domain/tableView.ts, src/styles/dataTable.css.
 *
 * Screens keep their own <table>, <td> markup and classes: they swap <th>
 * for SortableTh (or a role="columnheader" for SortableColumnHeader), map
 * view.rows and add a Pager. HistoryPager is a different thing: it loads
 * older server history; this pages what is already loaded.
 * While the page prints, every row shows and the pagers hide, so a printout
 * holds the whole record as it did before paging.
 */
import "../styles/dataTable.css";
import { useMemo, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { HTMLAttributes, ReactNode, ThHTMLAttributes } from "react";
import { ArrowUp, CaretUpDown } from "@phosphor-icons/react";
import {
  PAGE_GAP,
  nextSort,
  pageNumbers,
  paginate,
  pageMemoryFor,
  sortRows,
  viewSignature,
  type ColumnSort,
  type PageMemory,
  type SortDirection,
  type SortState,
} from "../domain/tableView";

/** The sort types, re-exported so screens import tables only from here. */
export type { ColumnSort, SortDirection, SortState };

/** A table's sortable columns: each key with the rule that orders it. */
export type TableSorts<Row, Key extends string = string> = Readonly<
  Record<Key, ColumnSort<Row>>
>;

/** What {@link useTableView} takes besides the rows and their sort rules. */
export interface TableViewOptions<Key extends string> {
  /**
   * The sort on first render, and the one a header's third click returns
   * to; without it rows keep the caller's order.
   */
  initialSort?: SortState<Key>;
  /**
   * The filters or search text; the view returns to page 1 when it changes.
   */
  resetKey?: string | number;
}

/** What a sortable {@link SortableTh} needs; `view.th(key)` returns it. */
export interface ThSortProps {
  /** The column's direction; null while another column, or none, sorts. */
  sort: SortDirection | null;
  onSort(): void;
}

/** What {@link Pager} shows and does; both hooks return it as `pager`. */
export interface PagerProps {
  /** The current page, from 1. */
  page: number;
  pageCount: number;
  /** "Showing 11–20 of 37". */
  rangeText: string;
  /**
   * What the pager announces: the range after the person pages or sorts,
   * empty until then, so rows arriving by sync are not read out.
   */
  announcement?: string;
  onPage(page: number): void;
  /** Names the navigation; say which list when a screen has two pagers. */
  label?: string;
  /** Placement within the list's card. */
  className?: string;
}

/** One page of a list with its pager, from {@link usePagedList}. */
export interface PagedList<Item> {
  /** The items on the current page, at most 10. */
  items: Item[];
  pager: PagerProps;
  /**
   * Changes with the page and the sort. As the `key` of a `dt-body` element
   * it replays the entry motion; state held inside the rows resets with it.
   */
  motionKey: string;
}

/** A table's sorted, paged rows and the props for its headers and pager. */
export interface TableView<Row, Key extends string> {
  /** The rows on the current page, sorted, at most 10. */
  rows: Row[];
  sort: SortState<Key> | null;
  /** Props for the {@link SortableTh} of one sortable column. */
  th(key: Key): ThSortProps;
  pager: PagerProps;
  /** As {@link PagedList.motionKey}, for the `<tbody>`. */
  motionKey: string;
}

/** One column of a {@link DataTable}; `Key` is the union of its keys. */
export interface DataTableColumn<Row, Key extends string = string> {
  key: Key;
  header: ReactNode;
  cell(row: Row): ReactNode;
  /** Right-aligns the column, header included. */
  numeric?: boolean;
  /** Makes the header sortable. */
  sort?: ColumnSort<Row>;
}

const ARROW_SIZE = 14;
const DEFAULT_PAGER_LABEL = "Pagination";
const PRINT_QUERY = "print";

/**
 * Holds a table's sort and page, and returns the rows to show.
 *
 * @param rows - Every row, in the order shown while no column is sorted.
 * @param sorts - The sortable columns. Define it outside the component, or
 *   the rows are sorted again on every render.
 * @param options - The first sort, and the caller's reset key.
 * @returns Ten rows at most, or every row while printing. A header click
 *   sorts its column ascending, then descending, then back to the first
 *   sort, as {@link nextSort} words it. The view returns to page 1 each time
 *   the sort or `options.resetKey` changes; added or removed rows keep the
 *   page, and a list that shrinks below it moves to its last page for good.
 */
export function useTableView<Row, Key extends string>(
  rows: readonly Row[],
  sorts: TableSorts<Row, Key>,
  options: TableViewOptions<NoInfer<Key>> = {},
): TableView<Row, Key> {
  const initialSort = options.initialSort ?? null;
  const [sort, setSort] = useState(initialSort);
  const sorted = useMemo(
    () => sortRows(rows, sort ? sorts[sort.key] : undefined, sortDir(sort)),
    [rows, sorts, sort],
  );
  const paged = usePaging(sorted, sort, options.resetKey);
  const th = (key: Key): ThSortProps => ({
    sort: sort?.key === key ? sort.direction : null,
    onSort: () => {
      setSort((current) => nextSort(current, key, initialSort));
      paged.announce(paginate(rows, 1).rangeText);
    },
  });
  return {
    rows: paged.items,
    sort,
    th,
    pager: paged.pager,
    motionKey: paged.motionKey,
  };
}

/**
 * Pages a card or row list that is not a table, 10 items a page.
 *
 * @param items - Every item, already in display order.
 * @param resetKey - The filters or search text; the list returns to page 1
 *   when it changes.
 * @returns Ten items at most, or every item while printing.
 */
export function usePagedList<Item>(
  items: readonly Item[],
  resetKey?: string | number,
): PagedList<Item> {
  const { items: shown, pager, motionKey } = usePaging(items, null, resetKey);
  return { items: shown, pager, motionKey };
}

/**
 * A column header cell. With `onSort` it holds a button, named by the label
 * alone, that sorts the column ascending and then descending, and the cell
 * carries `aria-sort`; without it the cell is a plain `<th scope="col">`.
 *
 * @param props.sort - The column's direction, or null when it is unsorted.
 * @param props.onSort - Sorts by this column; omit for a column that cannot.
 * @param props.numeric - Right-aligns the header over a number column.
 * @param props.children - The label. Other props reach the `<th>`.
 */
export function SortableTh({
  sort = null,
  onSort,
  numeric,
  className,
  children,
  ...rest
}: Omit<ThHTMLAttributes<HTMLTableCellElement>, "scope" | "aria-sort"> &
  Partial<ThSortProps> & { numeric?: boolean }) {
  const classes = (base: string) =>
    [base, numeric && "dt-num", className].filter(Boolean).join(" ");
  if (!onSort) {
    return (
      <th scope="col" {...rest} className={classes("") || undefined}>
        {children}
      </th>
    );
  }
  return (
    <th
      scope="col"
      aria-sort={ARIA_SORT[sort ?? "none"]}
      {...rest}
      className={classes("dt-th")}
    >
      <SortButton sort={sort} onSort={onSort}>
        {children}
      </SortButton>
    </th>
  );
}

/**
 * {@link SortableTh} for a table built from ARIA roles on plain elements: a
 * `<span role="columnheader">` with the same button, arrow and `aria-sort`.
 *
 * @param props.sort - The column's direction, or null when it is unsorted.
 * @param props.onSort - Sorts by this column; omit for a column that cannot,
 *   and the cell holds the label alone.
 * @param props.children - The label. Other props reach the `<span>`.
 */
export function SortableColumnHeader({
  sort = null,
  onSort,
  children,
  ...rest
}: Omit<HTMLAttributes<HTMLSpanElement>, "role" | "aria-sort"> &
  Partial<ThSortProps>) {
  if (!onSort) {
    return (
      <span role="columnheader" {...rest}>
        {children}
      </span>
    );
  }
  return (
    <span role="columnheader" aria-sort={ARIA_SORT[sort ?? "none"]} {...rest}>
      <SortButton sort={sort} onSort={onSort}>
        {children}
      </SortButton>
    </span>
  );
}

/**
 * Previous, page numbers and Next under a paged table or list, with the
 * range it shows. Renders nothing while the list fits one page.
 *
 * Previous and Next stay focusable at the ends (`aria-disabled`), so the
 * keyboard does not lose its place on the first or last page. A hidden live
 * region reads out `announcement`.
 *
 * @param props - From `useTableView(...).pager` or `usePagedList(...).pager`.
 */
export function Pager(props: PagerProps) {
  const { page, pageCount, rangeText, onPage } = props;
  if (pageCount <= 1) return null;
  const className = ["dt-pager", props.className].filter(Boolean).join(" ");
  return (
    <nav className={className} aria-label={props.label ?? DEFAULT_PAGER_LABEL}>
      <p className="dt-pager-range">{rangeText}</p>
      <p className="sr-only" role="status">
        {props.announcement}
      </p>
      <ul className="dt-pager-pages">
        <StepButton to={page - 1} pageCount={pageCount} onPage={onPage}>
          Previous
        </StepButton>
        {pageNumbers(page, pageCount).map((entry, index) =>
          entry === PAGE_GAP ? (
            <li
              key={`gap-${index}`}
              className="dt-pager-gap"
              aria-hidden="true"
            >
              …
            </li>
          ) : (
            <PageButton key={entry} to={entry} page={page} onPage={onPage} />
          ),
        )}
        <StepButton to={page + 1} pageCount={pageCount} onPage={onPage}>
          Next
        </StepButton>
      </ul>
    </nav>
  );
}

/**
 * What {@link DataTable} takes. Name the column keys as `Key` (a union of
 * string literals) and `initialSort` accepts only one of them.
 */
export interface DataTableProps<Row, Key extends string = string> {
  /** The table's accessible name. */
  label: string;
  /** Define outside the component, as for {@link useTableView}'s `sorts`. */
  columns: readonly DataTableColumn<Row, Key>[];
  rows: readonly Row[];
  /** A stable key for each row. */
  rowKey(row: Row): string;
  /** The column and direction to start sorted by. */
  initialSort?: SortState<Key>;
  /** As {@link TableViewOptions.resetKey}. */
  resetKey?: string | number;
}

/**
 * A simple table built from column definitions: sortable headers, 10 rows a
 * page and the pager, inside the scrolling `.table-wrap`. Tables with their
 * own row markup use {@link useTableView} directly.
 *
 * @param props - See {@link DataTableProps}.
 */
export function DataTable<Row, Key extends string = string>(
  props: DataTableProps<Row, Key>,
) {
  const { columns, rowKey, initialSort, resetKey } = props;
  const sorts = useMemo(() => sortsOf(columns), [columns]);
  const view = useTableView(props.rows, sorts, { initialSort, resetKey });
  return (
    <>
      <div className="table-wrap">
        <table className="data-table" aria-label={props.label}>
          <thead>
            <tr>
              {columns.map((column) => (
                <SortableTh
                  key={column.key}
                  numeric={column.numeric}
                  {...(column.sort ? view.th(column.key) : {})}
                >
                  {column.header}
                </SortableTh>
              ))}
            </tr>
          </thead>
          <tbody key={view.motionKey} className="dt-body">
            {view.rows.map((row) => (
              <DataRow key={rowKey(row)} row={row} columns={columns} />
            ))}
          </tbody>
        </table>
      </div>
      <Pager {...view.pager} />
    </>
  );
}

const ARIA_SORT = {
  asc: "ascending",
  desc: "descending",
  none: "none",
} as const;

// The page is stored with the view it was chosen in, and corrected in the
// render in which that view changes or shrinks: no effect, and no frame
// showing a page that no longer exists.
function usePaging<Row>(
  rows: readonly Row[],
  sort: SortState | null,
  resetKey: string | number | undefined,
): PagedList<Row> & { announce(text: string): void } {
  const signature = viewSignature(sort, resetKey);
  const [memory, setMemory] = useState<PageMemory>({ page: 1, signature });
  const [announcement, setAnnouncement] = useState("");
  const printing = usePrinting();
  const current = pageMemoryFor(memory, signature, rows.length);
  if (current !== memory) setMemory(current);
  const view = paginate(rows, current.page);
  return {
    items: printing ? [...rows] : view.rows,
    pager: {
      page: view.page,
      pageCount: view.pageCount,
      rangeText: view.rangeText,
      announcement,
      onPage: (page) => {
        setMemory({ page, signature });
        setAnnouncement(paginate(rows, page).rangeText);
      },
    },
    motionKey: `${sort?.key ?? ""}:${sortDir(sort)}:${view.page}`,
    announce: setAnnouncement,
  };
}

const printing = { active: false };

function usePrinting(): boolean {
  return useSyncExternalStore(subscribePrinting, readPrinting, () => false);
}

function readPrinting() {
  return printing.active;
}

// beforeprint covers the print dialog; the print media query also covers
// browsers that print without firing it.
function subscribePrinting(notify: () => void) {
  if (typeof window === "undefined") return () => {};
  const query = window.matchMedia?.(PRINT_QUERY);
  const start = () => setPrinting(true, notify);
  const stop = () => setPrinting(false, notify);
  const change = (event: MediaQueryListEvent) =>
    setPrinting(event.matches, notify);
  window.addEventListener("beforeprint", start);
  window.addEventListener("afterprint", stop);
  query?.addEventListener("change", change);
  return () => {
    window.removeEventListener("beforeprint", start);
    window.removeEventListener("afterprint", stop);
    query?.removeEventListener("change", change);
  };
}

function setPrinting(active: boolean, notify: () => void) {
  printing.active = active;
  // The browser lays the page out for print as soon as the event returns,
  // so every row must be in the document by then.
  flushSync(notify);
}

function sortDir(sort: SortState | null): SortDirection {
  return sort?.direction ?? "asc";
}

function sortsOf<Row>(columns: readonly DataTableColumn<Row>[]) {
  const sorts: Record<string, ColumnSort<Row>> = {};
  for (const column of columns) {
    if (column.sort) sorts[column.key] = column.sort;
  }
  return sorts;
}

function SortButton({
  sort,
  onSort,
  children,
}: ThSortProps & { children: ReactNode }) {
  return (
    <button type="button" className="dt-sort" onClick={onSort}>
      {children}
      <SortArrow sort={sort} />
    </button>
  );
}

function SortArrow({ sort }: { sort: SortDirection | null }) {
  if (!sort) {
    return (
      <CaretUpDown className="dt-arrow" size={ARROW_SIZE} aria-hidden="true" />
    );
  }
  return (
    <ArrowUp
      className={`dt-arrow is-${sort}`}
      size={ARROW_SIZE}
      aria-hidden="true"
    />
  );
}

function PageButton({
  to,
  page,
  onPage,
}: Pick<PagerProps, "page" | "onPage"> & { to: number }) {
  return (
    <li>
      <button
        type="button"
        className="dt-page"
        aria-label={`Page ${to}`}
        aria-current={to === page ? "page" : undefined}
        onClick={() => onPage(to)}
      >
        {to}
      </button>
    </li>
  );
}

function StepButton({
  to,
  pageCount,
  onPage,
  children,
}: Pick<PagerProps, "pageCount" | "onPage"> & {
  to: number;
  children: ReactNode;
}) {
  const idle = to < 1 || to > pageCount;
  return (
    <li>
      <button
        type="button"
        className="dt-step"
        aria-disabled={idle || undefined}
        onClick={() => {
          if (!idle) onPage(to);
        }}
      >
        {children}
      </button>
    </li>
  );
}

function DataRow<Row>({
  row,
  columns,
}: {
  row: Row;
  columns: readonly DataTableColumn<Row>[];
}) {
  return (
    <tr>
      {columns.map((column) => (
        <td key={column.key} className={column.numeric ? "dt-num" : undefined}>
          {column.cell(row)}
        </td>
      ))}
    </tr>
  );
}
