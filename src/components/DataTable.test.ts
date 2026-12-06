/**
 * Responsibility: Pins the shared table markup: sortable headers (table and
 *   role cells), the pager and its clicks, the first render of the table and
 *   list hooks, and the sort and page the table hook holds between clicks.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/DataTable.tsx, react, react-dom/server.
 */
// @vitest-environment node
import {
  createElement as h,
  isValidElement,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DataTable,
  Pager,
  SortableColumnHeader,
  SortableTh,
  usePagedList,
  useTableView,
  type DataTableColumn,
  type DataTableProps,
  type PagerProps,
  type SortState,
  type TableSorts,
  type TableView,
} from "./DataTable";

interface Tool {
  tag: string;
  dueHours: number | null;
}

const TOOLS = makeTools(12);

const SORTS = {
  tag: { type: "text", value: (tool) => tool.tag },
  due: { type: "number", value: (tool) => tool.dueHours },
} satisfies TableSorts<Tool>;

describe("SortableTh", () => {
  it("is a plain column header when the column does not sort", () => {
    const html = render(h(SortableTh, { className: "wide" }, "Status"));
    expect(html).toBe('<th scope="col" class="wide">Status</th>');
  });

  it("holds a real button named by the label alone, unsorted at first", () => {
    const html = render(h(SortableTh, { sort: null, onSort }, "Opened"));
    expect(html).toMatch(/^<th scope="col" aria-sort="none" class="dt-th">/);
    expect(html).toContain('<button type="button" class="dt-sort">');
    expect(text(html)).toBe("Opened");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("states the direction on the header cell", () => {
    const up = render(h(SortableTh, { sort: "asc", onSort }, "Opened"));
    const down = render(h(SortableTh, { sort: "desc", onSort }, "Opened"));
    expect(up).toContain('aria-sort="ascending"');
    expect(up).toContain("dt-arrow is-asc");
    expect(down).toContain('aria-sort="descending"');
    expect(down).toContain("dt-arrow is-desc");
  });

  it("marks a number column, sortable or not, and keeps the caller's class", () => {
    const sortable = h(
      SortableTh,
      { sort: null, onSort, numeric: true, className: "shop-num" },
      "Total",
    );
    expect(render(sortable)).toContain('class="dt-th dt-num shop-num"');
    const plain = h(SortableTh, { numeric: true }, "Total");
    expect(render(plain)).toContain('class="dt-num"');
  });

  it("sorts when its button is clicked", () => {
    let clicks = 0;
    const tree = SortableTh({ onSort: () => clicks++, children: "Opened" });
    click(tree, "Opened");
    expect(clicks).toBe(1);
  });
});

describe("SortableColumnHeader", () => {
  it("is a plain role header when the column does not sort", () => {
    const html = render(h(SortableColumnHeader, { className: "x" }, "Status"));
    expect(html).toBe('<span role="columnheader" class="x">Status</span>');
  });

  it("puts aria-sort on the cell and the same button inside it", () => {
    const html = render(
      h(SortableColumnHeader, { sort: "desc", onSort }, "Issued"),
    );
    expect(html).toMatch(/^<span role="columnheader" aria-sort="descending">/);
    expect(html).toContain('<button type="button" class="dt-sort">');
    expect(html).toContain("dt-arrow is-desc");
    expect(text(html)).toBe("Issued");
    const idle = render(h(SortableColumnHeader, { onSort }, "Issued"));
    expect(idle).toContain('aria-sort="none"');
  });

  it("sorts when its button is clicked", () => {
    let clicks = 0;
    const tree = SortableColumnHeader({
      onSort: () => clicks++,
      children: "Issued",
    });
    click(tree, "Issued");
    expect(clicks).toBe(1);
  });
});

describe("Pager", () => {
  it("renders nothing while the list fits one page", () => {
    expect(render(pager({ page: 1, pageCount: 1 }))).toBe("");
  });

  it("names the navigation, shows the range and marks the page", () => {
    const html = render(pager({ page: 2, pageCount: 4 }));
    expect(html).toMatch(/^<nav class="dt-pager" aria-label="Pagination">/);
    expect(html).toContain(
      '<p class="dt-pager-range">Showing 11–20 of 37</p><p class="sr-only" role="status"></p>',
    );
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-label="Page 2" aria-current="page"[^>]*>2</);
    expect(text(html)).toBe("Showing 11–20 of 37Previous1234Next");
    expect(html).not.toContain('aria-disabled="true"');
  });

  it("announces only what it is given after paging or sorting", () => {
    const html = render(pager({ pageCount: 4, announcement: RANGE }));
    expect(html).toContain(`<p class="sr-only" role="status">${RANGE}</p>`);
  });

  it("takes a caller's name and class for a second pager on a screen", () => {
    const html = render(
      pager({ page: 1, pageCount: 2, label: "Vendor pages", className: "x" }),
    );
    expect(html).toMatch(/^<nav class="dt-pager x" aria-label="Vendor pages">/);
  });

  it("shows a gap for hidden pages, outside the reading order", () => {
    const html = render(pager({ page: 10, pageCount: 20 }));
    expect(
      html.match(/<li class="dt-pager-gap" aria-hidden="true">…/g),
    ).toHaveLength(2);
    expect(html).not.toContain('aria-label="Page 5"');
  });

  it("moves a page at a time and to a numbered page", () => {
    const asked: number[] = [];
    const tree = Pager(props({ page: 2, pageCount: 4, asked }));
    click(tree, "Previous");
    click(tree, "Next");
    click(tree, "4");
    expect(asked).toEqual([1, 3, 4]);
  });

  it("keeps Previous and Next focusable but idle at the ends", () => {
    const asked: number[] = [];
    const first = Pager(props({ page: 1, pageCount: 4, asked }));
    const last = Pager(props({ page: 4, pageCount: 4, asked }));
    expect(render(first)).toMatch(/aria-disabled="true"[^>]*>Previous/);
    expect(render(first)).not.toMatch(/aria-disabled="true"[^>]*>Next/);
    expect(render(last)).toMatch(/aria-disabled="true"[^>]*>Next/);
    expect(render(first)).not.toContain(' disabled=""');
    click(first, "Previous");
    click(last, "Next");
    expect(asked).toEqual([]);
  });
});

describe("useTableView", () => {
  it("keeps the caller's order on the first page until a column is sorted", () => {
    const html = render(h(ToolTable, { tools: TOOLS }));
    expect(cells(html).slice(0, 2)).toEqual(["T-1", "T-2"]);
    expect(cells(html)).toHaveLength(10);
    expect(html.match(/aria-sort="none"/g)).toHaveLength(2);
    expect(text(html)).toContain("Showing 1–10 of 12");
  });

  it("starts on the caller's sort, with blank values last", () => {
    const html = render(h(ToolTable, { tools: TOOLS, descending: true }));
    expect(cells(html).slice(0, 2)).toEqual(["T-12", "T-11"]);
    expect(cells(html)).not.toContain("T-1");
    expect(html).toContain('aria-sort="descending"');
  });

  it("shows no pager at 10 rows", () => {
    const html = render(h(ToolTable, { tools: TOOLS.slice(0, 10) }));
    expect(cells(html)).toHaveLength(10);
    expect(html).not.toContain("<nav");
  });
});

describe("usePagedList", () => {
  it("pages a list that is not a table by the same rule", () => {
    const eleven = render(h(ToolList, { tools: TOOLS.slice(0, 11) }));
    expect(eleven.match(/<li class="tool">/g)).toHaveLength(10);
    expect(text(eleven)).toContain("Showing 1–10 of 11");
    const ten = render(h(ToolList, { tools: TOOLS.slice(0, 10) }));
    expect(ten.match(/<li class="tool">/g)).toHaveLength(10);
    expect(ten).not.toContain("<nav");
  });

  it("shows nothing, and no pager, for an empty list", () => {
    const html = render(h(ToolList, { tools: [] }));
    expect(html).toBe("<div><ul></ul></div>");
  });
});

describe("DataTable", () => {
  const columns: DataTableColumn<Tool>[] = [
    { key: "tag", header: "Tool", cell: (tool) => tool.tag, sort: SORTS.tag },
    {
      key: "due",
      header: "Due at",
      cell: (tool) => tool.dueHours ?? "Not set",
      numeric: true,
      sort: SORTS.due,
    },
    { key: "open", header: "Open", cell: () => "View" },
  ];

  it("renders a named, scrollable table with its pager", () => {
    const html = render(
      h(DataTable<Tool>, {
        label: "Tools",
        columns,
        rows: TOOLS,
        rowKey: (tool) => tool.tag,
        initialSort: { key: "due", direction: "asc" },
      }),
    );
    expect(html).toMatch(
      /^<div class="table-wrap"><table class="data-table" aria-label="Tools">/,
    );
    expect(html).toContain('<th scope="col">Open</th>');
    expect(html).toContain('aria-sort="ascending" class="dt-th dt-num"');
    expect(html).toContain('<td class="dt-num">5</td>');
    expect(cells(html)[0]).toBe("T-2");
    expect(html).toContain('aria-label="Pagination"');
  });

  it("keeps its headers and shows no row or pager for an empty list", () => {
    const html = render(
      h(DataTable<Tool>, {
        label: "Tools",
        columns,
        rows: [],
        rowKey: (tool) => tool.tag,
      }),
    );
    expect(html).toContain('aria-label="Tools"');
    expect(text(html)).toBe("ToolDue atOpen");
    expect(html).not.toContain("<td");
    expect(html).not.toContain("<nav");
  });

  // Naming the column keys makes the compiler check initialSort against them.
  it("starts sorted by one of its named column keys", () => {
    type Key = "tag" | "due";
    const named: DataTableColumn<Tool, Key>[] = [
      { key: "tag", header: "Tool", cell: (tool) => tool.tag, sort: SORTS.tag },
      {
        key: "due",
        header: "Due at",
        cell: (tool) => tool.dueHours,
        numeric: true,
        sort: SORTS.due,
      },
    ];
    const props = {
      label: "Tools",
      columns: named,
      rows: TOOLS,
      rowKey: (tool) => tool.tag,
      initialSort: { key: "due", direction: "desc" },
    } satisfies DataTableProps<Tool, Key>;
    const html = render(h(DataTable<Tool, Key>, props));
    expect(html).toContain('aria-sort="descending" class="dt-th dt-num"');
    expect(cells(html)[0]).toBe("T-12");
  });
});

describe("the sort and page useTableView holds between clicks", () => {
  it("starts on the screen's own sort, on page 1", () => {
    expect(run([])).toMatchObject({ sort: HOME, firstTag: "T-25", page: 1 });
  });

  it("returns to the screen's own sort on a column's third click", () => {
    const click = clickHeader("tag");
    expect(run([click]).sort).toEqual({ key: "tag", direction: "asc" });
    expect(run([click, click]).sort).toEqual({ key: "tag", direction: "desc" });
    expect(run([click, click, click]).sort).toEqual(HOME);
  });

  it("reverses the column the screen opens sorted by, then returns to it", () => {
    const click = clickHeader("due");
    expect(run([click]).sort).toEqual({ key: "due", direction: "asc" });
    expect(run([click, click]).sort).toEqual(HOME);
  });

  it("keeps the page when more rows load", () => {
    const view = run([goToPage(2), loadRows(32)]);
    expect(view).toMatchObject({ page: 2, range: "Showing 11–20 of 32" });
  });

  it("returns to page 1 when a column is sorted", () => {
    const view = run([goToPage(2), clickHeader("tag")]);
    expect(view).toMatchObject({ page: 1, range: "Showing 1–10 of 25" });
  });

  it("returns to page 1 when the filter changes, and again when it changes back", () => {
    expect(run([goToPage(3), filterBy("brake")]).page).toBe(1);
    const back = run([goToPage(3), filterBy("brake"), filterBy("")]);
    expect(back).toMatchObject({ page: 1, range: "Showing 1–10 of 25" });
  });

  it("stays on the last page a shrunken list moved it to", () => {
    const shrunk = run([goToPage(3), loadRows(12)]);
    expect(shrunk).toMatchObject({ page: 2, range: "Showing 11–12 of 12" });
    const regrown = run([goToPage(3), loadRows(12), loadRows(25)]);
    expect(regrown).toMatchObject({ page: 2, range: "Showing 11–20 of 25" });
  });
});

const HOME: SortState<"tag" | "due"> = { key: "due", direction: "desc" };

interface Controls {
  view: TableView<Tool, "tag" | "due">;
  setCount(count: number): void;
  setFilter(text: string): void;
}
type Step = (controls: Controls) => void;

interface Snapshot {
  ran: number;
  sort: SortState<"tag" | "due"> | null;
  page: number;
  range: string;
  firstTag: string | undefined;
}

const clickHeader =
  (key: "tag" | "due"): Step =>
  ({ view }) =>
    view.th(key).onSort();
const goToPage =
  (page: number): Step =>
  ({ view }) =>
    view.pager.onPage(page);
const loadRows =
  (count: number): Step =>
  ({ setCount }) =>
    setCount(count);
const filterBy =
  (text: string): Step =>
  ({ setFilter }) =>
    setFilter(text);

// A component may set its own state while it renders, and the server renderer
// renders it again with the result. Running one step per render, each seeing
// the state the last left, clicks, pages and loads rows without a browser
// (vitest has no DOM here), through the real hook.
function Scripted({
  steps,
  report,
}: {
  steps: readonly Step[];
  report(snapshot: Snapshot): void;
}) {
  const [ran, setRan] = useState(0);
  const [count, setCount] = useState(25);
  const [filter, setFilter] = useState("");
  const rows = useMemo(() => makeTools(count), [count]);
  const view = useTableView(rows, SORTS, {
    initialSort: HOME,
    resetKey: filter,
  });
  const step = steps[ran];
  if (step) {
    setRan(ran + 1);
    step({ view, setCount, setFilter });
  }
  report({
    ran,
    sort: view.sort,
    page: view.pager.page,
    range: view.pager.rangeText,
    firstTag: view.rows[0]?.tag,
  });
  return null;
}

function run(steps: readonly Step[]): Snapshot {
  const seen: Snapshot[] = [];
  const report = (snapshot: Snapshot) => seen.push(snapshot);
  renderToStaticMarkup(h(Scripted, { steps, report }));
  const last = seen.at(-1);
  if (last?.ran !== steps.length) {
    throw new Error(`Ran ${last?.ran} of ${steps.length} steps`);
  }
  return last;
}

function makeTools(count: number): Tool[] {
  return Array.from({ length: count }, (_, i) => ({
    tag: `T-${i + 1}`,
    dueHours: i === 0 ? null : i * 5,
  }));
}

function ToolTable({
  tools,
  descending,
}: {
  tools: Tool[];
  descending?: boolean;
}) {
  const view = useTableView(tools, SORTS, {
    initialSort: descending ? { key: "due", direction: "desc" } : undefined,
  });
  return h(
    "div",
    null,
    h(
      "table",
      null,
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          h(SortableTh, view.th("tag"), "Tool"),
          h(SortableTh, { ...view.th("due"), numeric: true }, "Due at"),
        ),
      ),
      h(
        "tbody",
        { key: view.motionKey, className: "dt-body" },
        view.rows.map((tool) =>
          h("tr", { key: tool.tag }, h("td", { className: "tag" }, tool.tag)),
        ),
      ),
    ),
    h(Pager, view.pager),
  );
}

function ToolList({ tools }: { tools: Tool[] }) {
  const list = usePagedList(tools, "all");
  return h(
    "div",
    null,
    h(
      "ul",
      null,
      list.items.map((tool) =>
        h("li", { key: tool.tag, className: "tool" }, tool.tag),
      ),
    ),
    h(Pager, list.pager),
  );
}

const RANGE = "Showing 11–20 of 37";

function onSort() {}

function props(given: Partial<PagerProps> & { asked?: number[] }): PagerProps {
  const { asked, ...rest } = given;
  return {
    page: 1,
    pageCount: 1,
    rangeText: RANGE,
    onPage: (page) => asked?.push(page),
    ...rest,
  };
}

function pager(given: Partial<PagerProps>) {
  return h(Pager, props(given));
}

function render(node: ReactNode) {
  return renderToStaticMarkup(node);
}

function text(html: string) {
  return html.replace(/<[^>]+>/g, "");
}

function cells(html: string) {
  const found = html.matchAll(/<td(?: class="tag")?>([^<]*)<\/td>/g);
  return Array.from(found, (match) => match[1]).filter((cell) =>
    cell?.startsWith("T-"),
  );
}

// These components hold no state, so calling one returns its element tree
// and a button's handler can be run without a browser.
function click(tree: ReactNode, name: string) {
  const button = buttons(tree).find((el) => label(el) === name);
  if (!button) throw new Error(`No button named "${name}"`);
  button.props.onClick();
}

type ButtonElement = ReactElement<{ onClick(): void; children?: ReactNode }>;

function buttons(node: ReactNode): ButtonElement[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  if (node.type === "button") return [node as ButtonElement];
  if (typeof node.type === "function") return buttons(renderOnce(node));
  return buttons(node.props.children);
}

function label(button: ButtonElement) {
  return text(render(h("span", null, button.props.children)));
}

function renderOnce(element: ReactElement): ReactNode {
  const component = element.type as (props: unknown) => ReactNode;
  return component(element.props);
}
