/**
 * Responsibility: Pins what the record screens' docs promise: flight order
 *   and every sort, search, filters, the override marks, paging, optional
 *   columns and the type of operation, who may correct or resolve, the report search and counts, the Sync center's
 *   entries, discard and its place for work from an earlier server, the
 *   history filter, account rows naming their account, and how an older
 *   refused sign-in reads.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/Records.tsx, Discrepancies.tsx,
 *   src/data/demo.ts, react-dom/server.
 *
 * Child screens and dialogs are stubbed; their own suites and tests/e2e
 * cover them.
 */
// @vitest-environment node
import { createElement as h, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Discrepancy, Flight, Snapshot } from "../domain/model";
import type { WorkOrder } from "../domain/workOrders";
import { emptyHistoryRecords } from "../domain/retention";
import { Discrepancies } from "./Discrepancies";
import { Flights, History, SyncCenter } from "./Records";

type Props = Record<string, unknown> & { children?: ReactNode };
type Handler = (...args: unknown[]) => unknown;

const ui = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  breakpoint: "desktop",
  history: { entries: [] as unknown[], offline: false, isDone: true },
  historyFilter: undefined as unknown,
  pages: {} as Record<string, unknown>,
  pagesList: undefined as unknown,
  states: [] as unknown[],
  slot: 0,
  handlers: new Map<string, Handler>(),
  setState: vi.fn(),
}));

vi.mock("../data/store", () => {
  const useWorkspace = () => ui.workspace;
  useWorkspace.setState = ui.setState;
  return { useWorkspace };
});
vi.mock("../data/auditHistory", () => ({
  useAuditHistory: (filter: unknown) => {
    ui.historyFilter = filter;
    return ui.history;
  },
}));
vi.mock("../data/historyPages", async (original) => ({
  ...(await original<typeof import("../data/historyPages")>()),
  useHistoryPages: (list: unknown) => {
    ui.pagesList = list;
    return ui.pages;
  },
}));
vi.mock("./design", async (original) => ({
  ...(await original<typeof import("./design")>()),
  useBreakpoint: () => ui.breakpoint,
}));
vi.mock("./FlightForm", () => ({ FlightForm: () => null }));
vi.mock("./FlightSession", () => ({ FlightSessions: () => null }));
vi.mock("./StrandedWork", () => ({
  StrandedWorkSection: () => "EARLIER SERVER",
}));
vi.mock("./FlightLogImport", () => ({ FlightLogImportButton: () => null }));
vi.mock("./LogbookPhotos", () => ({
  LogbookPhotoStrip: () => null,
  LogbookPhotoPrompt: () => null,
  PendingThumbnail: () => null,
}));
vi.mock("./FlightFluids", () => ({ FlightFluidSummary: () => null }));
vi.mock("./Deferrals", () => ({
  DeferralStatus: () => null,
  DeferDiscrepancyForm: () => null,
}));
vi.mock("./RequiredParts", () => ({ DiscrepancyParts: () => "PARTS" }));
vi.mock("./PartsRequests", () => ({ RequestPartsButton: () => null }));
vi.mock("./TaskCards", () => ({ LinkedTaskCards: () => null }));
vi.mock("./WorkOrders", () => ({ AddToWorkOrder: () => null }));
vi.mock("./FlightRoute", () => ({
  FlightRoute: ({ flight }: { flight: Flight }) => `ROUTE:${flight.uuid}`,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: Props) => h("a", null, children),
}));
// Server rendering keeps no state, so each useState slot is kept here and a
// setter takes effect on the next render.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const slot = ui.slot++;
      if (!(slot in ui.states)) ui.states[slot] = initial;
      const set = (next: unknown) => {
        ui.states[slot] =
          typeof next === "function" ? next(ui.states[slot]) : next;
      };
      return [ui.states[slot], set];
    },
  };
});
// Vitest compiles JSX for development, through jsxDEV. Handlers are kept by
// element and label, e.g. "button Correct" or "Segmented Show".
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV: typeof runtime.jsxDEV = (type, props, ...rest) => {
    keepHandler(type, props as Props);
    return runtime.jsxDEV(type, props, ...rest);
  };
  return { ...runtime, jsxDEV };

  function keepHandler(type: unknown, props: Props) {
    const name = typeof type === "string" ? type : (type as Handler).name;
    const label = props.label ?? props.submitLabel ?? textOf(props.children);
    const handler = props.onClick ?? props.onChange ?? props.onSubmit;
    if (typeof handler === "function")
      ui.handlers.set(`${name} ${String(label).trim()}`, handler as Handler);
  }
  function textOf(node: ReactNode): string {
    if (Array.isArray(node)) return node.map(textOf).join("");
    if (isValidElement(node)) return textOf((node.props as Props).children);
    return typeof node === "string" || typeof node === "number"
      ? String(node)
      : "";
  }
});

const ADMIN = demoSnapshot();
const [N206, N208] = ADMIN.aircraft;
const REPORTS = [
  report("old", 1),
  report("grounds", 2, { grounding: true }),
  report("deferred", 3, { grounding: true, deferral: {} }),
  report("fixed", 4, { status: "resolved", resolution: "Fixed" }),
];

beforeEach(() => {
  ui.states = [];
  ui.breakpoint = "desktop";
  ui.history = { entries: [], offline: false, isDone: true };
  ui.pages = olderFlights([]);
  setWorkspace(ADMIN);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Flights", () => {
  it("lists flights newest first and filters them by status", () => {
    setWorkspace(
      withFlights(flight("a", "2026-10-01"), flight("b", "2026-10-03")),
    );
    const html = render(Flights);
    expect(html.indexOf("2026-10-03")).toBeLessThan(html.indexOf("2026-10-01"));
    handler("Segmented Flight status")("review");
    expect(render(Flights)).toContain("No flights in this view");
  });

  it("links to the Sync center only for the user's flights in this program", () => {
    setWorkspace(ADMIN, {
      queue: [
        queued("q1", "flight"),
        queued("q2", "flight", { authorId: "someone-else" }),
        queued("q3", "flight", { programUuid: "other-program" }),
        queued("q4", "discrepancy"),
      ],
    });
    expect(render(Flights)).toContain("1 flight entry awaiting sync");
  });

  it("words each flight's status with a capital first letter", () => {
    setWorkspace(
      withFlights(
        flight("a", "2026-01-01"),
        flight("b", "2026-01-02", { status: "review" }),
        flight("c", "2026-01-03", { status: "rejected" }),
      ),
    );
    const pills = render(Flights)
      .split('class="rec-table data-table"')[1]
      .match(/<\/svg>[^<]+<\/span>/g);
    expect(pills).toEqual([
      "</svg>Rejected</span>",
      "</svg>Needs review</span>",
      "</svg>Accepted</span>",
    ]);
  });

  it("tones a flight held for review purple, like other sign-off waits", () => {
    setWorkspace(withFlights(flight("b", "2026-01-02", { status: "review" })));
    const table = render(Flights).split('class="rec-table data-table"')[1];
    expect(table).toMatch(/ds-tone-review"><svg.*?<\/svg>Needs review</);
  });
});

describe("Flights search and paging", () => {
  it("searches and narrows to an aircraft, counting statuses over the matches", () => {
    setWorkspace(
      withFlights(
        flight("a", "2026-10-01", { destination: "KPAE" }),
        flight("b", "2026-10-02", { destination: "KPAE", status: "review" }),
        flight("c", "2026-10-03", { aircraftUuid: N208.uuid }),
      ),
    );
    render(Flights);
    handler("SearchField Search flights")("kpae");
    const html = render(Flights);
    expect(html).toContain("2026-10-02");
    expect(html).not.toContain("2026-10-03");
    expect(statusCount(html, "All flights")).toBe("2");
    expect(statusCount(html, "Needs review")).toBe("1");
    handler("SearchField Search flights")("");
    render(Flights);
    handler("AircraftSelect")(N208.uuid);
    const one = render(Flights);
    expect(one).toContain("2026-10-03");
    expect(one).not.toContain("2026-10-01");
    expect(statusCount(one, "All flights")).toBe("1");
  });

  it("says when no flight matches the filters", () => {
    setWorkspace(withFlights(flight("a", "2026-10-01")));
    render(Flights);
    handler("SearchField Search flights")("nothing like this");
    expect(render(Flights)).toContain(
      "Try another search, aircraft or status.",
    );
  });

  it("shows 10 flights a page and starts again at page 1 on a new filter", () => {
    const days = Array.from({ length: 25 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    );
    setWorkspace(withFlights(...days.map((day) => flight(day, day))));
    const first = render(Flights);
    expect(flightRows(first)).toBe(10);
    expect(first).toContain("Showing 1–10 of 25");
    expect(first).toContain("2026-01-25");
    handler("button 3")();
    const last = render(Flights);
    expect(flightRows(last)).toBe(5);
    expect(last).toContain("Showing 21–25 of 25");
    expect(last).toContain("2026-01-01");
    handler("Segmented Flight status")("accepted");
    expect(render(Flights)).toContain("Showing 1–10 of 25");
  });

  it("sums the matching flights, not the page, in the summary figures", () => {
    const days = Array.from({ length: 12 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    );
    setWorkspace(
      withFlights(
        ...days.map((day, i) =>
          flight(day, day, i ? {} : { status: "review" }),
        ),
      ),
    );
    const html = render(Flights);
    expect(figure(html, "Flights in this view")).toBe("12");
    expect(html).toMatch(/Awaiting review<.*?rec-summary-flag">1</s);
  });
});

describe("Flights order and sorts", () => {
  // Characterizes current behaviour. The ties are deliberate: t3 and t4 start
  // at the same instant, t2 and t3 share a Hobbs reading and a landing count.
  const sample = () =>
    withFlights(
      flight("t1", "2026-10-01", {
        aircraftUuid: N208.uuid,
        pilotId: "demo-pilot",
        origin: "KBBB",
        destination: "KAAA",
        hobbsOn: 30,
        tachOn: 20,
        landings: 1,
        operation: "t1",
      }),
      flight("t2", "2026-10-02", {
        status: "review",
        origin: "KAAA",
        destination: "KAAA",
        hobbsOn: 10,
        tachOn: 20,
        landings: 3,
        operation: "t2",
      }),
      flight("t3", "2026-10-01", {
        status: "rejected",
        origin: "KCCC",
        hobbsOn: 10,
        landings: 3,
        operation: "t3",
      }),
      flight("t4", "2026-10-01", {
        pilotId: "demo-pilot",
        origin: "KCCC",
        hobbsOn: 20,
        tachOn: 10,
        landings: 1,
        operation: "t4",
      }),
    );
  const order = (html: string) =>
    [...html.matchAll(/<span class="rec-operation">([^<]*)</g)].map(
      (m) => m[1],
    );

  it("lists newest first, equal starts by uuid highest first", () => {
    setWorkspace(sample());
    expect(order(render(Flights))).toEqual(["t2", "t4", "t3", "t1"]);
  });

  // Each header sorts ascending on the first press and descending on the
  // second; a blank reading stays last in both directions, and a tie keeps the
  // list's own order.
  it.each([
    ["Aircraft · date", ["t4", "t3", "t2", "t1"], ["t1", "t2", "t4", "t3"]],
    ["Route · operation", ["t2", "t1", "t4", "t3"], ["t4", "t3", "t1", "t2"]],
    ["Pilot", ["t2", "t3", "t4", "t1"], ["t4", "t1", "t2", "t3"]],
    ["Hobbs", ["t2", "t3", "t4", "t1"], ["t1", "t4", "t2", "t3"]],
    ["Tach", ["t4", "t2", "t1", "t3"], ["t2", "t1", "t4", "t3"]],
    ["Landings", ["t4", "t1", "t2", "t3"], ["t2", "t3", "t4", "t1"]],
    ["Status", ["t4", "t1", "t2", "t3"], ["t3", "t2", "t4", "t1"]],
  ])("sorts by %s, both ways", (label, ascending, descending) => {
    setWorkspace(sample());
    render(Flights);
    handler(`button ${label}`)();
    expect(order(render(Flights))).toEqual(ascending);
    handler(`button ${label}`)();
    expect(order(render(Flights))).toEqual(descending);
  });
});

describe("Flights empty states and override marks", () => {
  // Characterizes current behaviour.
  it("titles an empty view, and says what to do for each cause", () => {
    setWorkspace(withFlights());
    const none = render(Flights);
    expect(none).toContain("No flights in this view");
    expect(none).toContain(
      "Log your first flight to start building the aircraft record.",
    );
    setWorkspace(withFlights(flight("a", "2026-10-01")));
    render(Flights);
    handler("SearchField Search flights")("nothing like this");
    const filtered = render(Flights);
    expect(filtered).toContain("No flights in this view");
    expect(filtered).not.toContain("Log your first flight");
  });

  it("marks a flight logged on a grounded aircraft on its row and card", () => {
    const override = {
      by: "demo-pilot",
      name: "Jordan Lee",
      reason: "Ferry to the shop",
      at: Date.parse("2026-10-01T12:00:00Z"),
      items: [
        {
          kind: "discrepancy" as const,
          label: "Open discrepancy: Alternator inoperative",
          entityUuid: "d1",
        },
      ],
    };
    setWorkspace(
      withFlights(
        flight("a", "2026-10-01", { dispatchOverride: override }),
        flight("b", "2026-10-02"),
      ),
    );
    const row = render(Flights);
    expect(row.match(/Grounding overridden/g)).toHaveLength(1);
    expect(row).toContain(
      'title="Jordan Lee · Ferry to the shop · Open discrepancy: Alternator inoperative"',
    );
    ui.breakpoint = "phone";
    const card = render(Flights);
    expect(card).toContain("<h3>Grounding overridden</h3>");
    expect(card).toContain("<p>Ferry to the shop</p>");
    expect(card).toContain("Open discrepancy: Alternator inoperative");
    expect(card.match(/<h3>Grounding overridden<\/h3>/g)).toHaveLength(1);
  });

  // Characterizes current behaviour: Correct follows the program's
  // administration permission, not permission to fly the aircraft.
  it("offers Correct to an administrator only, not to a person who may fly", () => {
    const s = withFlights(flight("a", "2026-10-01"));
    setWorkspace(asPilot(s));
    expect(render(Flights)).not.toContain(">Correct<");
    setWorkspace({
      ...s,
      user: { ...s.user, isAdmin: false, groupIds: [] },
    });
    expect(render(Flights)).not.toContain(">Correct<");
    setWorkspace(s);
    expect(render(Flights)).toContain(">Correct<");
  });
});

describe("Flights older history", () => {
  it("asks the server for older flights of the chosen aircraft and status", () => {
    render(Flights);
    expect(ui.pagesList).toEqual({ kind: "flights" });
    handler("AircraftSelect")(N208.uuid);
    render(Flights);
    handler("Segmented Flight status")("review");
    render(Flights);
    expect(ui.pagesList).toEqual({
      kind: "flights",
      aircraftUuid: N208.uuid,
      status: "review",
    });
  });

  it("lists older flights after the workspace's, the workspace's copy winning", () => {
    setWorkspace(withFlights(flight("recent", "2026-10-01")));
    ui.pages = olderFlights([
      flight("recent", "2026-10-01", { remarks: "stale page copy" }),
      flight("older", "2025-01-02"),
    ]);
    const html = render(Flights);
    expect(html.indexOf("2026-10-01")).toBeLessThan(html.indexOf("2025-01-02"));
    expect(html).not.toContain("stale page copy");
    expect(html).toContain("Showing the last 6 months and 1 older flight");
    expect(html).toContain(">Load older<");
  });

  it("says the search covers the flights loaded", () => {
    setWorkspace(withFlights(flight("a", "2026-10-01")));
    render(Flights);
    handler("SearchField Search flights")("kpae");
    expect(render(Flights)).toContain("Searches the last 6 months.");
  });

  it("offers Load older on the first page of a paged log", () => {
    const days = Array.from({ length: 25 }, (_, i) =>
      new Date(Date.UTC(2026, 6, 1 + i)).toISOString().slice(0, 10),
    );
    setWorkspace(withFlights(...days.map((day) => flight(day, day))));
    const loadOlder = vi.fn();
    ui.pages = { ...olderFlights([]), loadOlder };
    expect(render(Flights)).toContain(">Load older<");
    handler("button Load older")();
    expect(loadOlder).toHaveBeenCalledOnce();
  });
});

describe("Flights columns and actions", () => {
  it("shows the optional reading columns only when an aircraft or flight uses them", () => {
    const columns = [
      "Collective hourmeter",
      "Flight time log",
      "cycles",
      "Engine starts",
    ];
    setWorkspace(withFlights(flight("a", "2026-10-01")));
    const plain = render(Flights);
    for (const column of columns) expect(plain).not.toContain(column);
    const engineStarts = [{ engine: "single" as const, durationSeconds: 9 }];
    setWorkspace({
      ...withFlights(
        flight("a", "2026-10-01", { flightTimeLogOn: 2, engineStarts }),
      ),
      aircraft: [{ ...N206, helicopter: true, turbine: true }, N208],
    });
    const used = render(Flights);
    for (const column of columns) expect(used).toContain(column);
  });

  it("shows the type of operation on a flight's card and row", () => {
    // Retired since, or missing from this device's list: printed as stored.
    setWorkspace(
      withFlights(
        flight("a", "2026-10-01", { operation: "Banner tow" }),
        flight("b", "2026-10-02", { operation: "Maintenance/ferry" }),
      ),
    );
    const row = render(Flights);
    expect(row).toContain(
      '<button type="button" class="dt-sort">Route · operation<',
    );
    expect(row).toMatch(/2026-10-01.*<span class="rec-operation">Banner tow</s);
    expect(row).toContain("Maintenance/ferry");
    ui.breakpoint = "phone";
    const card = render(Flights);
    expect(card).toContain("<dt>Type of operation</dt><dd>Banner tow</dd>");
    expect(card).toContain("<dd>Maintenance/ferry</dd>");
  });

  it("lists the flights before the weekly charts, and shows no charts on a phone", () => {
    setWorkspace(withFlights(flight("a", "2026-10-01")));
    const html = render(Flights);
    expect(html).toContain("rec-table-card");
    expect(html.indexOf("rec-table-card")).toBeLessThan(
      html.indexOf("rec-charts"),
    );
    ui.breakpoint = "phone";
    expect(render(Flights)).not.toContain("rec-charts");
  });

  it("puts the status chips at the toolbar's end, after the search and aircraft", () => {
    const html = render(Flights);
    const end = html.indexOf('<div class="ds-toolbar-end">');
    expect(end).toBeGreaterThan(html.indexOf("Search flights"));
    expect(html.indexOf("Flight status")).toBeGreaterThan(end);
  });

  it("ends a card with one row of actions, empty for a pilot", () => {
    ui.breakpoint = "phone";
    const s = withFlights(flight("a", "2026-10-01"));
    setWorkspace(s);
    expect(render(Flights)).toMatch(
      /<div class="rec-card-actions"><button[^>]*class="button"[^>]*>Correct</,
    );
    setWorkspace(asPilot(s));
    expect(render(Flights)).toContain('<div class="rec-card-actions"></div>');
  });

  it("keeps Show route in the route cell, under the type of operation", () => {
    setWorkspace(withFlights(flight("a", "2026-10-01")));
    expect(render(Flights)).toMatch(
      /<td class="rec-route-cell">.*rec-operation.*ROUTE:a<\/td>/s,
    );
  });

  it("offers a route for accepted flights only", () => {
    setWorkspace(
      withFlights(
        flight("a", "2026-10-01"),
        flight("b", "2026-10-02", { status: "review" }),
      ),
    );
    const html = render(Flights);
    expect(html.match(/ROUTE:[a-z]+/g)).toEqual(["ROUTE:a"]);
  });

  it("lets administrators correct, or review a held flight, only while connected", () => {
    const s = withFlights(
      flight("a", "2026-10-01"),
      flight("b", "2026-10-02", { status: "review" }),
    );
    setWorkspace(s);
    expect(render(Flights)).toMatch(/>Review<.*>Correct</s);
    setWorkspace(s, { connected: false });
    expect(render(Flights)).toMatch(/disabled="">Correct</);
    setWorkspace(asPilot(s));
    expect(render(Flights)).not.toMatch(/>(Review|Correct)</);
  });
});

describe("Discrepancies", () => {
  it("shows grounding reports first, then the rest newest first, and resolved ones on request", () => {
    setWorkspace({ ...ADMIN, discrepancies: REPORTS });
    const html = render(Discrepancies);
    expect(html.indexOf("Report grounds")).toBeLessThan(
      html.indexOf("Report deferred"),
    );
    expect(html.indexOf("Report deferred")).toBeLessThan(
      html.indexOf("Report old"),
    );
    expect(html).not.toContain("Report fixed");
    handler("Segmented Show")("all");
    expect(render(Discrepancies)).toContain("Report fixed");
    handler("Segmented Show")("open");
    expect(render(Discrepancies)).not.toContain("Report fixed");
  });

  it("keeps the oldest grounding report on page 1 of 12 open reports", () => {
    const newer = Array.from({ length: 12 }, (_, i) =>
      report(`n${String(i).padStart(2, "0")}`, 10 + i),
    );
    setWorkspace({
      ...ADMIN,
      discrepancies: [...newer, report("grounds", 0, { grounding: true })],
    });
    const html = render(Discrepancies);
    expect(html).toContain("Report grounds");
    expect(html).toContain("Showing 1–10 of 13");
    expect(html).not.toContain("Report n02");
  });

  it("gives every report row the header's four cells", () => {
    setWorkspace({ ...ADMIN, discrepancies: REPORTS });
    const html = render(Discrepancies);
    const table = html.split('aria-label="Discrepancy reports"')[1];
    const rows = table.split('role="row"').slice(1);
    expect(rows[0].match(/role="columnheader"/g)).toHaveLength(4);
    for (const row of rows.slice(1))
      expect(row.match(/role="cell"/g)).toHaveLength(4);
    expect(rows).toHaveLength(1 + 3);
  });

  it("lists older reports under All, with the total in the last 3 months", () => {
    setWorkspace({ ...ADMIN, discrepancies: REPORTS });
    ui.pages = {
      ...olderFlights([]),
      records: {
        ...emptyHistoryRecords(),
        discrepancies: [
          report("fixed", 4, { status: "resolved", description: "Stale" }),
          report("archived", 0, { status: "resolved", resolution: "Old fix" }),
        ],
      },
    };
    expect(render(Discrepancies)).not.toContain("Load older");
    handler("Segmented Show")("all");
    const html = render(Discrepancies);
    expect(html).toContain("Report archived");
    expect(html).not.toContain("Stale");
    expect(html).toContain("4 reports in the last 3 months and 1 older");
    expect(html).toContain(">Load older<");
  });

  it("counts a deferred report as deferred, not grounding", () => {
    setWorkspace({ ...ADMIN, discrepancies: REPORTS });
    const html = render(Discrepancies);
    expect(figure(html, "Open")).toBe("3");
    expect(figure(html, "Deferred")).toBe("1");
    expect(figure(html, "Grounding")).toBe("1");
  });
});

describe("Discrepancy search", () => {
  it("narrows the reports and keeps the counts of every open report", () => {
    setWorkspace({ ...ADMIN, discrepancies: REPORTS });
    render(Discrepancies);
    handler("SearchField Search reports")("report grounds");
    const html = render(Discrepancies);
    expect(html).toContain("Report grounds");
    expect(html).not.toContain("Report old");
    expect(figure(html, "Open")).toBe("3");
    handler("SearchField Search reports")("no such report");
    expect(render(Discrepancies)).toContain("No matching reports");
  });
});

describe("Discrepancy actions", () => {
  it("offers Defer and Record resolution only with resolve, while connected", () => {
    setWorkspace({ ...ADMIN, discrepancies: [report("open", 1)] });
    expect(render(Discrepancies)).toMatch(/<button[^>]*>.*Defer \(MEL/s);
    setWorkspace(
      { ...ADMIN, discrepancies: [report("open", 1)] },
      {
        online: false,
      },
    );
    expect(render(Discrepancies)).toMatch(/disabled="">.*Record resolution/s);
    setWorkspace(asPilot({ ...ADMIN, discrepancies: [report("open", 1)] }));
    const pilot = render(Discrepancies);
    expect(pilot).not.toContain("Record resolution");
    expect(pilot).not.toContain("PARTS");
  });

  it("names each report's standing, with a deferral's expiry", () => {
    const expiring = { deferral: { expiresOn: "2099-01-31" } };
    setWorkspace({
      ...ADMIN,
      discrepancies: [
        report("open", 1),
        report("grounds", 2, { grounding: true }),
        report("deferred", 3, { grounding: true, ...expiring }),
      ],
    });
    const html = render(Discrepancies);
    expect(html).toMatch(/is-deferred.*>Deferred<.*Expires 2099-01-31/s);
    expect(html).toMatch(/is-grounding.*>Grounds aircraft</s);
    expect(html).toMatch(/is-open.*>Open</s);
  });

  it("links the work orders covering a report, except in pilot view", () => {
    const order = {
      uuid: "order",
      number: "WO-7",
      dateOpened: "2026-01-01",
      tasks: [{ source: { kind: "discrepancy", uuid: "open" } }],
    } as unknown as WorkOrder;
    const s = {
      ...ADMIN,
      discrepancies: [report("open", 1, { deferral: {} })],
      workOrders: [order],
    };
    setWorkspace(s);
    expect(render(Discrepancies)).toContain("Work order WO-7");
    setWorkspace(asPilot(s));
    expect(render(Discrepancies)).not.toContain("Work order WO-7");
  });

  it("queues a report on the device, also offline", async () => {
    setWorkspace(ADMIN, { online: false });
    render(Discrepancies);
    handler("button Report a problem")();
    expect(render(Discrepancies)).toContain("syncs when connected");
    const data = new FormData();
    data.set("aircraft", N208.uuid);
    data.set("description", " Oil leak ");
    data.set("grounding", "on");
    await handler("AsyncForm Save report")(data);
    expect(ui.workspace.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "discrepancy",
        authorId: ADMIN.user.id,
        aircraftUuid: N208.uuid,
        description: "Oil leak",
        grounding: true,
      }),
    );
  });
});

describe("SyncCenter", () => {
  it("lists only the user's entries, oldest first, and names another program's", () => {
    setWorkspace(ADMIN, {
      queue: [
        queued("first", "discrepancy", { description: "First" }),
        queued("theirs", "discrepancy", { authorId: "someone-else" }),
        queued("second", "discrepancy", {
          description: "Second",
          programUuid: undefined,
        }),
      ],
    });
    const html = render(SyncCenter);
    expect(html).toContain("2 pending entries");
    expect(html.indexOf("First")).toBeLessThan(html.indexOf("Second"));
    expect(html).toContain("Switch to Unassigned records to sync this entry.");
  });

  it("lists the work an earlier server left after the user's own entries", () => {
    setWorkspace(ADMIN, {
      queue: [queued("first", "discrepancy", { description: "First" })],
    });
    const html = render(SyncCenter);
    expect(html).toContain("EARLIER SERVER");
    expect(html.indexOf("First")).toBeLessThan(html.indexOf("EARLIER SERVER"));
  });

  it("lists every failed entry first and pages only the waiting ones", () => {
    const waiting = Array.from({ length: 11 }, (_, i) =>
      queued(`wait-${i}`, "discrepancy", {
        description: `Waiting ${String(i).padStart(2, "0")}`,
      }),
    );
    setWorkspace(ADMIN, {
      queue: [
        ...waiting,
        queued("bad", "discrepancy", { description: "Failed" }, "Refused"),
      ],
    });
    const html = render(SyncCenter);
    expect(html).toContain("12 pending entries");
    expect(html).toContain("Refused");
    expect(html.indexOf("Failed")).toBeLessThan(html.indexOf("Waiting 00"));
    expect(html).toContain("Waiting 09");
    expect(html).not.toContain("Waiting 10");
    expect(html).toContain("Showing 1–10 of 11");
  });

  it("lists a failed photo and an orphan photo first, above the waiting ones", () => {
    const waiting = Array.from({ length: 11 }, (_, i) =>
      queued(`wait-${i}`, "discrepancy", {
        description: `Waiting ${String(i).padStart(2, "0")}`,
      }),
    );
    setWorkspace(ADMIN, {
      queue: waiting,
      pendingPhotos: [
        pendingPhoto("failed.jpg", "wait-0", "Refused"),
        pendingPhoto("orphan.jpg", "no-such-record"),
      ],
    });
    const html = render(SyncCenter);
    const firstWaiting = html.indexOf("Waiting 00");
    expect(html.indexOf("failed.jpg")).toBeGreaterThan(-1);
    expect(html.indexOf("failed.jpg")).toBeLessThan(firstWaiting);
    expect(html.indexOf("orphan.jpg")).toBeGreaterThan(-1);
    expect(html.indexOf("orphan.jpg")).toBeLessThan(firstWaiting);
    expect(html).toContain("Showing 1–10 of 11");
  });

  it("says entries wait on this device until the server acknowledges them", () => {
    expect(render(SyncCenter)).toContain(
      "Entries recorded on this device wait here until the server acknowledges them.",
    );
  });

  it("discards a failed entry only when confirmed, and says so if it fails", async () => {
    setWorkspace(ADMIN, {
      queue: [queued("bad", "discrepancy", {}, "Refused")],
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    render(SyncCenter);
    handler("button Discard entry")();
    expect(ui.workspace.discard).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    handler("button Discard entry")();
    await vi.waitFor(() =>
      expect(ui.setState).toHaveBeenCalledWith({
        error: "Could not discard the entry. Try again.",
      }),
    );
  });
});

describe("History", () => {
  it("loads all history or one aircraft's, and says when it is offline", () => {
    render(History);
    expect(ui.historyFilter).toEqual({ aircraftUuid: undefined });
    handler("select")({ target: { value: N206.uuid } });
    ui.history = { entries: [], offline: true, isDone: true };
    expect(render(History)).toContain("Reconnect for full history.");
    expect(ui.historyFilter).toEqual({ aircraftUuid: N206.uuid });
  });

  // ADR-0015 removed the sign-in that wrote these; ADR-0005 keeps the rows.
  it("still lists an older refused sign-in with its label and recorded values", () => {
    const after = { method: "google", reason: "no_account", email: null };
    ui.history = {
      entries: [
        {
          uuid: "refusal",
          actorId: "system",
          at: Date.parse("2026-10-01T12:00:00Z"),
          action: "user.sign_in_refused",
          entityUuid: "google:1234567890",
          after: JSON.stringify(after),
        },
      ],
      offline: false,
      isDone: true,
    };
    const html = render(History);
    expect(html).toContain("User · sign in refused");
    expect(html).toContain("View recorded values");
    expect(html).toContain("&quot;reason&quot;: &quot;no_account&quot;");
    expect(html).not.toContain("No changes recorded yet");
  });
});

describe("History account rows", () => {
  const row = (action: string, entityUuid: string) => ({
    uuid: `${action}-${entityUuid}`,
    actorId: "demo-admin",
    at: Date.parse("2026-11-01T12:00:00Z"),
    action,
    entityUuid,
  });

  it("names the account an account change was made to", () => {
    ui.history = {
      entries: [
        row("user.permissions_changed", "demo-pilot"),
        row("user.certification_approved", "demo-pilot"),
        // Not an account row, so its record is not looked up as one.
        row("flight.submitted", "demo-pilot"),
        // An account the reader cannot see keeps the label alone.
        row("user.created", "unknown-user"),
      ],
      offline: false,
      isDone: true,
    };
    const html = render(History);
    expect(html).toContain("User · permissions changed · Jordan Lee");
    expect(html).toContain("User · certification approved · Jordan Lee");
    expect(html).toContain("Flight · submitted<");
    expect(html).toContain("User · created<");
  });
});

// The first kept handler whose element and label start with these words.
function handler(start: string) {
  const found = [...ui.handlers].find(([key]) => key.startsWith(start));
  if (!found) throw new Error(`No handler for ${start}`);
  return found[1];
}

// The value of the summary figure whose label first appears in the page.
function figure(html: string, label: string) {
  const found = new RegExp(`${label}<.*?ds-stat-value">(\\d+)<`, "s").exec(
    html,
  );
  return found?.[1];
}

function render(screen: () => ReactNode) {
  ui.slot = 0;
  ui.handlers.clear();
  return renderToStaticMarkup(h(screen));
}

// A pager over these older flights, nothing loading, more to load.
function olderFlights(flights: Flight[]) {
  return {
    records: { ...emptyHistoryRecords(), flights },
    members: [],
    pages: flights.length ? 1 : 0,
    cursor: null,
    isDone: false,
    loading: false,
    error: "",
    offline: false,
    loadOlder: () => {},
  };
}

function setWorkspace(snapshot: Snapshot, over: Record<string, unknown> = {}) {
  ui.workspace = {
    snapshot,
    queue: [],
    pendingPhotos: [],
    online: true,
    connected: true,
    syncing: false,
    enqueue: vi.fn(async () => {}),
    discard: vi.fn(async () => Promise.reject(new Error("IndexedDB"))),
    flush: vi.fn(),
    backend: { resolve: vi.fn() },
    ...over,
  };
}

// Body rows of the flight table only: the weekly charts above it carry data
// tables of their own.
function flightRows(html: string) {
  const table = html.split('class="rec-table data-table"')[1];
  return table.split("</table>")[0].match(/<tr>/g)!.length - 1;
}

// The count a status choice shows beside its label.
function statusCount(html: string, label: string) {
  const choice = new RegExp(`${label}<[^]*?>(\\d+)<`);
  return html.match(choice)?.[1];
}

function withFlights(...flights: Flight[]): Snapshot {
  return { ...ADMIN, flights };
}

// A pilot: the demo's Pilots group, without administration or resolve.
function asPilot(s: Snapshot): Snapshot {
  return {
    ...s,
    user: { ...s.user, isAdmin: false, groupIds: ["demo-pilots"] },
  };
}

function flight(uuid: string, day: string, over: Partial<Flight> = {}) {
  return {
    uuid,
    aircraftUuid: N206.uuid,
    authorId: ADMIN.user.id,
    pilotId: ADMIN.user.id,
    submittedAt: 0,
    startTime: `${day}T10:00:00.000Z`,
    status: "accepted",
    origin: day,
    destination: "",
    landings: 1,
    ...over,
  } as Flight;
}

function report(uuid: string, createdAt: number, over: object = {}) {
  return {
    uuid,
    aircraftUuid: N206.uuid,
    description: `Report ${uuid}`,
    status: "open",
    authorId: ADMIN.user.id,
    createdAt,
    ...over,
  } as Discrepancy;
}

// A logbook photo by the administrator waiting to upload for a flight.
function pendingPhoto(name: string, linkedUuid: string, error?: string) {
  return {
    key: `${linkedUuid}:${name}`,
    linkedKind: "flight",
    linkedUuid,
    aircraftUuid: N206.uuid,
    authorId: ADMIN.user.id,
    name,
    type: "image/jpeg",
    size: 1,
    queuedAt: 0,
    error,
    blob: new Blob(),
  };
}

function queued(
  uuid: string,
  kind: "flight" | "discrepancy",
  over: object = {},
  error?: string,
) {
  const input = {
    aircraftUuid: N206.uuid,
    origin: "",
    destination: "",
    startTime: "2026-10-01T10:00:00.000Z",
  };
  return {
    queuedAt: 0,
    error,
    operation: {
      uuid,
      kind,
      input,
      aircraftUuid: N206.uuid,
      description: uuid,
      authorId: ADMIN.user.id,
      programUuid: ADMIN.activeProgramUuid,
      ...over,
    },
  };
}
