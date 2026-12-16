/**
 * Responsibility: Pins the dashboard's inspection marks, outlook order and
 *   one-line outlook summary, its component-limit notice (low stock is an
 *   alert) and card warning, its header facts and folded status reasons, the card count
 *   the grid sizes by, which card takes the hero layout, the page size the
 *   outlook shares with the AD card, urgent rows and aircraft not OK to fly
 *   first, a card without a meter reading, the readiness caveat, what pilot
 *   view leaves out, and who may log a flight.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/Dashboard.tsx, src/data/demo.ts,
 *   src/domain (airworthiness, components, model, tableView),
 *   react-dom/server, tests/fixtures/dueFleet.ts,
 *   tests/fixtures/requiredParts.ts.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { withoutMeterReading } from "../../tests/fixtures/dueFleet";
import { neededPart, partsFixture } from "../../tests/fixtures/requiredParts";
import { demoSnapshot, demoWorkspace } from "../data/demo";
import { blankAD } from "../domain/airworthiness";
import { componentSchema, requirementSchema } from "../domain/components";
import {
  localDate,
  totalSeconds,
  type Inspection,
  type Snapshot,
} from "../domain/model";
import { PAGE_SIZE } from "../domain/tableView";
import { Dashboard } from "./Dashboard";

const HOUR = 3600;
let snapshot = demoSnapshot();
vi.mock("../data/store", () => {
  const state = () => ({
    snapshot,
    online: true,
    connected: true,
  });
  const useWorkspace = (select?: (s: ReturnType<typeof state>) => unknown) =>
    select ? select(state()) : state();
  return { useWorkspace: Object.assign(useWorkspace, { getState: state }) };
});
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: unknown }) =>
    createElement("a", null, children as never),
}));
beforeEach(() => {
  snapshot = demoSnapshot();
});
const shift = (days: number) => {
  const d = new Date(localDate() + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
/** N182DF (1,650.4 h on the Hobbs) with only the given inspections. */
function render(...inspections: Partial<Inspection>[]) {
  snapshot.inspections = inspections.map((i, n) => ({
    uuid: `insp-${n}`,
    aircraftUuid: "demo-182",
    reference: `REF-${n}`,
    description: `Inspection ${n}`,
    ...i,
  }));
  const html = page();
  const card = html.slice(html.indexOf(">N182DF</h3>"));
  const timeline = card.slice(
    card.indexOf("dash-timeline"),
    card.indexOf("</article>"),
  );
  const text = (s: string) =>
    s
      .replace(/<[^>]+aria-label="([^"]*)"[^>]*>/g, " $1 ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  // The AD alerts card follows the outlook in the administrator's order.
  const outlook = html.slice(
    html.indexOf("Maintenance outlook"),
    html.indexOf("dash-ads"),
  );
  return { card: text(timeline), outlook: text(outlook) };
}
it("shows the overdue calendar limit, not the hours still remaining", () => {
  const due = shift(-5);
  const { card, outlook } = render({
    reference: "Annual + 100 h",
    lastSeconds: 1600 * HOUR,
    dueSeconds: 1700 * HOUR,
    lastDate: shift(-370),
    dueDate: due,
  });
  expect(card).toContain("Annual + 100 h 5 days overdue");
  expect(card).not.toContain("49.6 h remaining");
  expect(card).toContain("Due " + due.slice(8).replace(/^0/, ""));
  expect(outlook).toMatch(/Annual \+ 100 h .* · overdue/);
  expect(outlook).not.toContain("49.6 h");
});
it("shows the dimension closest to its limit relative to its due-soon allowance", () => {
  // 20 of 30 calendar days left is nearer the limit than 8.6 of 10 hours.
  const calendar = render({
    reference: "Combined",
    dueSeconds: 1659 * HOUR,
    dueDate: shift(10),
  });
  expect(calendar.card).toContain("Combined 10 days remaining");
  expect(calendar.outlook).not.toContain("8.6 h");
  // 2.6 of 10 hours left is nearer than 20 of 30 days.
  const hours = render({
    reference: "Combined",
    dueSeconds: 1653 * HOUR,
    dueDate: shift(20),
  });
  expect(hours.card).toContain("Combined 2.6 h remaining");
  expect(hours.outlook).toContain("2.6 h");
});
it("shows the most overdue limit when several are overdue", () => {
  const { card, outlook } = render({
    reference: "Combined",
    dueSeconds: 1649 * HOUR,
    dueDate: shift(-40),
  });
  expect(card).toContain("Combined 40 days overdue");
  expect(outlook).toMatch(/Combined .* · overdue/);
  const hours = render({
    reference: "Combined",
    dueSeconds: 1600 * HOUR,
    dueDate: shift(-2),
  });
  expect(hours.card).toContain("Combined 50.4 h overdue");
  expect(hours.outlook).toContain("50.4 h overdue");
});
it("keeps the progress track on the dimension shown", () => {
  const { card } = render({
    reference: "Combined",
    lastSeconds: 1600 * HOUR,
    dueSeconds: 1700 * HOUR,
    lastDate: shift(-355),
    dueDate: shift(10),
  });
  expect(card).toContain("Combined 10 days remaining");
  // 355 of 365 days used, not 50.4 of 100 hours.
  expect(card).toContain("Combined: 97% of the interval used");
  expect(card).not.toContain("Last 1,600.0 h");
});
it("picks the most urgent of several inspections with the same status", () => {
  const { card, outlook } = render(
    { reference: "SLIGHTLY-LATE", dueSeconds: 1650 * HOUR },
    { reference: "VERY-LATE", dueSeconds: 1600 * HOUR },
  );
  expect(card).toContain("VERY-LATE 50.4 h overdue");
  expect(outlook.indexOf("VERY-LATE")).toBeLessThan(
    outlook.indexOf("SLIGHTLY-LATE"),
  );
  const scheduled = render(
    { reference: "LATER", dueDate: shift(300) },
    { reference: "SOONER", dueDate: shift(200) },
  );
  expect(scheduled.card).toContain("SOONER 200 days remaining");
});
it("marks cycles by their count, with the singular for one left", () => {
  // N182DF has 1,142 cycles.
  const { card } = render({
    reference: "Cycles",
    lastCycles: 1,
    dueCycles: 1143,
    intervalCycles: 1142,
  });
  expect(card).toContain("Cycles 1 cycle remaining");
  expect(card).toContain("Last 1 cycles");
  expect(card).toContain("Due 1,143 cycles");
});
it("sums up an inspection as its interval and a parts chip, not raw lines", () => {
  snapshot = partsFixture();
  const { outlook } = render({
    reference: "PHASE-D",
    description: "Repeat: 600 hours or 24 months. Source: 5-12",
    intervalSeconds: 600 * HOUR,
    intervalMonths: 24,
    dueSeconds: 1655 * HOUR,
    requiredParts: [neededPart],
  });
  expect(outlook).toMatch(
    /PHASE-D N182DF · every 600 h \/ 24 mo .*1 part short/,
  );
  expect(outlook).not.toContain("Need 3");
  expect(outlook).not.toContain("Repeat: 600 hours");
});
it("words a usage limit at exactly 0 as due now in the outlook", () => {
  const { outlook } = render(
    { reference: "ZERO-HOURS", dueSeconds: 1650.4 * HOUR },
    { reference: "ZERO-CYCLES", dueCycles: 1142 },
  );
  expect(outlook).toMatch(/ZERO-HOURS .* Due now/);
  expect(outlook).toMatch(/ZERO-CYCLES .* Due now/);
  expect(outlook).not.toContain("0.0 h");
});
it("words an expired deferral as expired, apart from one still in force", () => {
  const deferral = (expiresOn: string) => ({
    type: "mel" as const,
    melItem: "33-1",
    category: "B" as const,
    placard: "INOP",
    deferredOn: shift(-10),
    deferredAt: 0,
    deferredBy: "demo-admin",
    deferredByName: "Admin",
    expiresOn,
  });
  const report = {
    aircraftUuid: "demo-182",
    status: "open" as const,
    authorId: "demo-admin",
    createdAt: 0,
  };
  snapshot.discrepancies = [
    {
      ...report,
      uuid: "late",
      description: "LATE",
      deferral: deferral(shift(-1)),
    },
    {
      ...report,
      uuid: "valid",
      description: "VALID",
      deferral: deferral(shift(5)),
    },
  ];
  const { outlook } = render();
  expect(outlook).toMatch(/Deferral expired N182DF · LATE Expired/);
  expect(outlook).toMatch(/Deferred discrepancy N182DF · VALID Deferred/);
  expect(page()).toMatch(/ds-tone-danger dash-outlook-value">.*?Expired</);
});
it("reads an open report red only when it grounds the aircraft", () => {
  const report = {
    aircraftUuid: "demo-182",
    status: "open" as const,
    authorId: "demo-admin",
    createdAt: 0,
  };
  snapshot.discrepancies = [
    { ...report, uuid: "squawk", description: "SQUAWK" },
  ];
  expect(page()).toMatch(/ds-tone-warn dash-outlook-value">.*?Open</);
  snapshot.discrepancies = [
    { ...report, uuid: "stop", description: "STOP", grounding: true },
  ];
  expect(page()).toMatch(/ds-tone-danger dash-outlook-value">.*?Open</);
});
it("keeps an inspection it cannot compute unverified instead of failing", () => {
  const { card } = render({
    reference: "Component",
    componentUuid: "missing",
    dueSeconds: 1700 * HOUR,
  });
  expect(card).toContain("Component Maintenance information needed");
});

describe("component service limits", () => {
  const WARNING = "Component service limits need maintenance review.";

  it("warns on a pilot's aircraft card once a limit is past Tracked", () => {
    snapshot.management = lifeLimit("tracked", 2000 * HOUR);
    snapshot = asPilot(snapshot);
    expect(page()).not.toContain(WARNING);
    snapshot.management = [
      ...lifeLimit("tracked", 2000 * HOUR),
      ...lifeLimit("soon", 105 * HOUR),
    ];
    expect(page()).toContain(WARNING);
  });

  // Low stock is an alert now (src/domain/alerts.ts), not part of the notice.
  it("counts components with a limit past Tracked in the notice, and no stock", () => {
    const stock = { uuid: "s1", kind: "stock", quantity: 0, minimum: 1 };
    snapshot = {
      ...snapshot,
      management: [...lifeLimit("tracked", 2000 * HOUR), stock],
    } as unknown as Snapshot;
    expect(page()).not.toContain("approaching or reached service limits");
    expect(page()).not.toContain("need replenishment");
    snapshot = {
      ...snapshot,
      management: [...lifeLimit("soon", 105 * HOUR), stock],
    } as unknown as Snapshot;
    const html = page();
    expect(html).toContain(
      "1 component(s) with approaching or reached service limits. Review Components.",
    );
    expect(html).not.toContain("need replenishment");
  });

  it("fails on a limit it cannot compute (Characterizes current behaviour)", () => {
    snapshot.management = lifeLimit("early", 2000 * HOUR, HOUR);
    expect(page).toThrow(
      "Aircraft readings or date precede the installation baseline.",
    );
  });
});

describe("aircraft cards", () => {
  it("lists every aircraft, with no search or favourites filter", () => {
    const html = page();
    expect(registrations()).toEqual(["N206DF", "N208DF", "N182DF"]);
    expect(html).not.toContain("Search aircraft");
    expect(html).not.toContain("Favorite");
  });

  it("folds a list of several status reasons behind a closed disclosure", () => {
    const html = page();
    const folded = html.match(
      /<details class="dash-card-reasons"><summary>Show all (\d+) reasons/,
    );
    expect(folded).not.toBeNull();
    expect(Number(folded?.[1])).toBeGreaterThan(1);
    expect(html).not.toContain("<details open");
  });

  it("tells the grid how many cards the page holds, so the row fills", () => {
    const gridCount = () =>
      page().match(/class="dash-grid" data-count="(\d+)"/)?.[1];
    expect(gridCount()).toBe("3");
    snapshot.aircraft = snapshot.aircraft.slice(0, 1);
    expect(gridCount()).toBe("1");
    const [first] = demoSnapshot().aircraft;
    snapshot.aircraft = Array.from({ length: 12 }, (_, n) => ({
      ...first,
      uuid: `fleet-${n}`,
      registration: `N${100 + n}MA`,
    }));
    expect(gridCount()).toBe(String(PAGE_SIZE));
  });

  it("gives the hero layout to a card alone on its page, and to no other", () => {
    const heroes = () => page().match(/dash-card dash-card-hero"/g)?.length;
    expect(heroes()).toBeUndefined();
    const fleet = demoSnapshot().aircraft;
    snapshot.aircraft = fleet.slice(0, 2);
    expect(heroes()).toBeUndefined();
    snapshot.aircraft = fleet.slice(0, 1);
    expect(heroes()).toBe(1);
  });

  it("offers Log flight only on aircraft with the flight permission", () => {
    expect(page()).toContain("Log flight");
    snapshot = asOutsider(snapshot);
    const outsider = page();
    expect(outsider).not.toContain("Log flight");
    expect(outsider).not.toContain("Log a flight");
  });
});

describe("overview tiles", () => {
  // An open report and an approaching inspection are the two counts that
  // once carried a coloured dot; the number alone says it now.
  const tile = (html: string, label: string, footnote: string) => {
    const start = html.indexOf(label);
    return html.slice(start, html.indexOf(footnote, start));
  };

  it("shows the open and approaching counts as plain numbers, with no dot", () => {
    snapshot.discrepancies = [
      {
        uuid: "open-1",
        aircraftUuid: "demo-182",
        description: "Oil leak",
        status: "open",
        authorId: snapshot.user.id,
        createdAt: 1,
      } as Snapshot["discrepancies"][number],
    ];
    const html = page();
    const open = tile(html, "Open discrepancies", "Awaiting maintenance");
    expect(open).toMatch(/ds-kpi-value[^>]*>1</);
    expect(open).not.toContain("dash-dot");
    const soon = tile(html, "Inspections approaching", "Within ");
    expect(soon).toMatch(/ds-kpi-value[^>]*>\d+</);
    expect(soon).not.toContain("dash-dot");
  });
});

describe("an aircraft without a meter reading", () => {
  const card = () => {
    const html = page();
    return html
      .slice(html.indexOf(">N208DF</h3>"))
      .split("</article>")[0]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  };

  it("shows its total as not recorded and judges what it can read", () => {
    withoutMeterReading(snapshot, snapshot.aircraft[1]);
    // The card lists the most urgent items; the fixture's overdue calendar
    // inspection would push the hours inspection off it, so it is left out.
    snapshot.inspections = snapshot.inspections.filter(
      (i) => i.uuid !== "i-calendar-unread",
    );
    const text = card();
    expect(text).toContain("Total Not recorded");
    expect(text).toContain("AD AD-UNREAD-LATE overdue");
    expect(text).toContain(
      "100-hour inspection Maintenance information needed",
    );
  });

  it("shows a calendar-only inspection overdue although the meter is unread", () => {
    withoutMeterReading(snapshot, snapshot.aircraft[1]);
    const text = card();
    expect(text).toContain("i-calendar-unread overdue");
    expect(text).toContain("days overdue Due 1 Jan 2020");
  });
});

describe("what comes first when a list runs long", () => {
  // N182DF's copies are still being set up, which is OK to fly.
  function fleetOf(count: number) {
    const model = snapshot.aircraft.find((a) => a.uuid === "demo-182")!;
    snapshot.aircraft = Array.from({ length: count }, (_, n) => ({
      ...model,
      uuid: `copy-${n + 1}`,
      registration: `N${n + 101}CP`,
    }));
  }

  it("moves an aircraft that is not OK to fly onto the first page", () => {
    fleetOf(12);
    snapshot.discrepancies = [
      {
        uuid: "stop",
        aircraftUuid: "copy-11",
        description: "STOP",
        status: "open",
        authorId: "demo-admin",
        createdAt: 0,
        grounding: true,
      },
    ];
    expect(registrations()).toEqual([
      "N111CP",
      ...Array.from({ length: PAGE_SIZE - 1 }, (_, n) => `N${n + 101}CP`),
    ]);
  });

  it("keeps the fleet order while the fleet fits one page", () => {
    fleetOf(PAGE_SIZE);
    snapshot.discrepancies = [
      {
        uuid: "stop",
        aircraftUuid: "copy-10",
        description: "STOP",
        status: "open",
        authorId: "demo-admin",
        createdAt: 0,
        grounding: true,
      },
    ];
    expect(registrations()[0]).toBe("N101CP");
  });

  // The demo's open report on N208DF is listed after the inspections, yet
  // sorts with the overdue one, ahead of the one only due soon.
  it("lists urgent outlook rows first, each group in its own order", () => {
    const { outlook } = render(
      { reference: "OVERDUE", dueSeconds: 1600 * HOUR },
      { reference: "SOON", dueSeconds: 1655 * HOUR },
    );
    const at = (text: string) => outlook.indexOf(text);
    expect(at("OVERDUE")).toBeGreaterThan(-1);
    expect(at("OVERDUE")).toBeLessThan(at("Left landing light"));
    expect(at("Left landing light")).toBeLessThan(at("SOON"));
  });
});

describe("the outlook beside the AD card", () => {
  /** The outlook's page size and pager range with `outlook` overdue
   * inspections and `ads` ADs awaiting review. */
  function pair(outlook: number, ads: number) {
    snapshot.discrepancies = [];
    snapshot.airworthiness = Array.from({ length: ads }, (_, n) => ({
      ...blankAD("demo-206"),
      source: { ...blankAD("demo-206").source, number: `2020-00-${n}` },
    }));
    render(
      ...Array.from({ length: outlook }, (_, n) => ({
        reference: `LATE-${n}`,
        dueSeconds: 1600 * HOUR,
      })),
    );
    const html = page();
    const card = html.slice(
      html.indexOf("dash-outlook"),
      html.indexOf("dash-ads"),
    );
    return {
      size: Number(card.match(/--panel-rows:(\d+)/)?.[1]),
      range: card.match(/Showing [^<]*/)?.[0],
    };
  }

  it("pages both at the shorter list's length, so the shorter has no pager", () => {
    expect(pair(3, 8)).toEqual({ size: 3, range: undefined });
  });
  it("pages both at six once both lists run longer", () => {
    expect(pair(8, 12)).toEqual({ size: 6, range: "Showing 1–6 of 8" });
  });
  it("pages at six beside an empty AD card", () => {
    expect(pair(9, 0)).toEqual({ size: 6, range: "Showing 1–6 of 9" });
  });
});

describe("header", () => {
  const counts = () =>
    page().match(/class="dash-counts">(.*?)<\/span><\/span>/)?.[1];

  it("says the program on its own line, then the fleet size and how many are OK to fly", () => {
    snapshot = demoWorkspace();
    const html = page();
    expect(html).toMatch(
      /class="dash-facts"><span class="dash-program">[^<·]+<\/span><span class="dash-counts"><span>3 aircraft<\/span><span>3 of 3 OK to fly<\/span><\/span><\/span>/,
    );
    expect(html).not.toContain("OVERVIEW");
    expect(html).not.toContain("Log a flight");
  });

  // Due soon and setup incomplete are still OK to fly; an overdue limit or a
  // grounding report is not.
  it("counts only the aircraft that are OK to fly", () => {
    snapshot = demoWorkspace();
    snapshot.inspections = snapshot.inspections.map((i) =>
      i.aircraftUuid === "demo-206" ? { ...i, dueSeconds: 2000 * HOUR } : i,
    );
    snapshot.discrepancies = snapshot.discrepancies.map((d) =>
      d.aircraftUuid === "demo-208" ? { ...d, grounding: true } : d,
    );
    expect(counts()).toBe("<span>3 aircraft</span><span>1 of 3 OK to fly");
  });
});

describe("the readiness caveat", () => {
  it("closes the page after hours flown, for every role and an empty fleet", () => {
    const CAVEAT = "Missing information never implies aircraft readiness.";
    const html = page();
    expect(html.indexOf(CAVEAT)).toBeGreaterThan(html.indexOf("dash-chart"));
    expect(page()).toContain(CAVEAT);
    snapshot = asPilot(snapshot);
    expect(page()).toContain(CAVEAT);
    snapshot.aircraft = [];
    expect(page()).toContain(CAVEAT);
  });
});

describe("pilot view", () => {
  it("leaves out the component-limits notice, outlook and review KPI and shows each operational status", () => {
    snapshot.management = lifeLimit("soon", 105 * HOUR);
    const full = page();
    expect(full).toContain("approaching or reached service limits");
    expect(full).toContain("Maintenance outlook");
    expect(full).toContain("Flights awaiting review");
    snapshot = asPilot(snapshot);
    const pilot = page();
    expect(pilot).not.toContain("approaching or reached service limits");
    expect(pilot).not.toContain("Maintenance outlook");
    expect(pilot).not.toContain("Flights awaiting review");
    // As the aircraft form words the stored "unknown".
    expect(pilot).toContain("Profile status: Unverified");
  });
});

function page() {
  return renderToStaticMarkup(createElement(Dashboard));
}

function registrations() {
  return [...page().matchAll(/<h3 id="dash-reg-[^"]*">([^<]*)</g)].map(
    (m) => m[1],
  );
}

// The demo's Pilots group: flight and discrepancy, no administration.
function asPilot(s: Snapshot): Snapshot {
  return {
    ...s,
    user: { ...s.user, isAdmin: false, groupIds: ["demo-pilots"] },
  };
}

/** A component on N206DF at 100 h since new, with one time limit. `early`
 * installs it that many seconds past the aircraft's readings. */
function lifeLimit(uuid: string, dueSeconds: number, early = 0) {
  const a = snapshot.aircraft[0];
  const component = componentSchema.parse({
    uuid,
    kind: "component",
    version: 1,
    aircraftUuid: a.uuid,
    componentType: "Pump",
    partNumber: "PN",
    serial: "SN-" + uuid,
    manufacturer: "",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: true,
    installed: true,
    installedDate: "2026-01-01",
    installedSeconds: totalSeconds(a) + early,
    installedCycles: a.cycles,
    timeSinceNew: 100 * HOUR,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 20,
    serviceDaysBase: 0,
  });
  const limit = requirementSchema.parse({
    uuid: uuid + "-life",
    kind: "componentRequirement",
    version: 1,
    componentUuid: uuid,
    aircraftUuid: a.uuid,
    requirementType: "Life Limits",
    description: "Life limit",
    notes: "",
    calendarIntervalUnit: "MONTHS",
    timeBasis: "TSN",
    timeLimitMode: "ABSOLUTE",
    cycleLimitMode: "ABSOLUTE",
    dueSeconds,
    warningCalendarMonths: 0,
    warningSeconds: 10 * HOUR,
    warningCycles: 0,
  });
  return [component, limit];
}

// Sees the aircraft but holds no permission on them.
function asOutsider(s: Snapshot): Snapshot {
  return { ...s, user: { ...s.user, isAdmin: false, groupIds: [] } };
}

describe("the header band's picture", () => {
  const art = () => {
    const html = page();
    const head = html.slice(0, html.indexOf("</header>"));
    return [...head.matchAll(/<img[^>]*class="[^"]*ds-aircraft-art/g)].length;
  };

  it("shows the built-in illustration for a fleet of several aircraft", () => {
    expect(snapshot.aircraft.length).toBeGreaterThan(1);
    expect(art()).toBe(1);
  });

  it("shows the one aircraft's picture, and none without aircraft", () => {
    snapshot.aircraft = snapshot.aircraft.slice(0, 1);
    expect(art()).toBe(1);
    snapshot.aircraft = [];
    expect(art()).toBe(0);
    expect(page()).not.toContain("ds-page-art");
  });
});
