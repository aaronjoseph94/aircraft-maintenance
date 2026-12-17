/**
 * Responsibility: Pins what the Flight log's docs promise: flight order and
 *   every sort, search, filters, the override marks, paging, older flights,
 *   optional columns and the type of operation, and who may correct a flight.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/FlightLog.tsx, src/data/demo.ts,
 *   react-dom/server.
 *
 * Child screens and dialogs are stubbed; their own suites and tests/e2e
 * cover them.
 */
// @vitest-environment node
import { createElement as h, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Flight, Permission, Snapshot } from "../domain/model";
import { emptyHistoryRecords } from "../domain/retention";
import { Flights } from "./FlightLog";

type Props = Record<string, unknown> & { children?: ReactNode };
type Handler = (...args: unknown[]) => unknown;

const ui = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  breakpoint: "desktop",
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
// The real component decides start (its own suite); here it hands over both
// parts so the screen's placement of them can be read.
vi.mock("./FlightSession", () => ({
  FlightSessions: ({
    children,
  }: {
    children: (parts: { start: ReactNode; inFlight: ReactNode }) => ReactNode;
  }) => children({ start: "START-FLIGHT", inFlight: "IN-FLIGHT" }),
}));
vi.mock("./FlightLogImport", () => ({
  FlightLogImportButton: () => "IMPORT-LOGBOOK",
}));
vi.mock("./LogbookPhotos", () => ({
  LogbookPhotoStrip: ({ compact }: { compact?: boolean }) =>
    compact ? "PHOTOS-COMPACT" : "PHOTOS-FULL",
  LogbookPhotoPrompt: () => null,
  PendingThumbnail: () => null,
}));
vi.mock("./FlightFluids", () => ({ FlightFluidSummary: () => null }));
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

beforeEach(() => {
  ui.states = [];
  ui.breakpoint = "desktop";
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

describe("Flights logbook photos", () => {
  it("shows each row's and card's photo control compact", () => {
    setWorkspace(
      withFlights(flight("a", "2026-10-01"), flight("b", "2026-10-02")),
    );
    const row = render(Flights);
    expect(row.match(/PHOTOS-COMPACT/g)).toHaveLength(2);
    expect(row).not.toContain("PHOTOS-FULL");
    ui.breakpoint = "phone";
    const card = render(Flights);
    expect(card.match(/PHOTOS-COMPACT/g)).toHaveLength(2);
    expect(card).not.toContain("PHOTOS-FULL");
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

describe("Flights header", () => {
  const noGroup = (s: Snapshot): Snapshot => ({
    ...s,
    user: { ...s.user, isAdmin: false, groupIds: [] },
  });
  // A member of one group covering every aircraft with these permissions.
  const inGroup = (s: Snapshot, permissions: Permission[]): Snapshot => ({
    ...s,
    groups: [
      ...s.groups,
      {
        id: "test-group",
        name: "Test group",
        programUuid: s.activeProgramUuid,
        aircraftIds: s.aircraft.map((a) => a.uuid),
        permissions,
      },
    ],
    user: { ...s.user, isAdmin: false, groupIds: ["test-group"] },
  });
  // None of these may fly. The read-only member and the mechanic read every
  // aircraft, so only the flight permission, not read, tells them from a
  // pilot; the person in no group reads none.
  const MAY_FLY_NONE: [string, (s: Snapshot) => Snapshot][] = [
    ["a person in no group", noGroup],
    ["a read-only member", (s) => inGroup(s, ["read"])],
    [
      "a mechanic",
      (s) => inGroup(s, ["read", "discrepancy", "resolve", "maintenance"]),
    ],
  ];

  it("puts Start flight before Log a completed flight, and flights in progress under the header", () => {
    const html = render(Flights);
    const header = html.slice(0, html.indexOf("</header>"));
    expect(header.indexOf("START-FLIGHT")).toBeGreaterThan(-1);
    expect(header.indexOf("START-FLIGHT")).toBeLessThan(
      header.indexOf("Log a completed flight"),
    );
    expect(html.indexOf("IN-FLIGHT")).toBeGreaterThan(
      html.indexOf("</header>"),
    );
    expect(html.indexOf("IN-FLIGHT")).toBeLessThan(
      html.indexOf("Search flights"),
    );
  });

  // Display only: flights:log refuses a person who may not fly, whatever the
  // screen shows.
  it("offers Log a completed flight and Import only to a person who may fly an aircraft", () => {
    for (const s of [
      ADMIN,
      asPilot(ADMIN),
      inGroup(ADMIN, ["read", "flight"]),
    ]) {
      setWorkspace(s);
      const html = render(Flights);
      expect(html).toContain("Log a completed flight");
      expect(html).toContain("IMPORT-LOGBOOK");
    }
  });

  it.each(MAY_FLY_NONE)(
    "hides Log a completed flight and Import from %s",
    (_who, make) => {
      setWorkspace(make(ADMIN));
      const html = render(Flights);
      expect(html).not.toContain("Log a completed flight");
      expect(html).not.toContain("IMPORT-LOGBOOK");
    },
  );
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
