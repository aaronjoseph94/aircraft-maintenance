/**
 * Responsibility: Pins the status tones, the CSV's status words and zone
 *   notes, which forecast items the Planning screen lists and its paging of
 *   ten, and the records date it counts from. Filters, printing and the download need a browser.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/Planning.tsx, src/data/demo.ts (demoSnapshot),
 *   src/domain/forecast.ts (ForecastItem, mocked forecast),
 *   src/domain/recordsSettings.ts, tests/fixtures/recordsSettings.ts,
 *   react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { addDays, type ForecastItem } from "../domain/forecast";
import { localDate } from "../domain/model";
import {
  timeZoneCsvNoteLines,
  type RecordsSettings,
} from "../domain/recordsSettings";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import {
  forecastCsv,
  forecastCsvRows,
  forecastTone,
  Planning,
} from "./Planning";

const snapshot = demoSnapshot();
const workspace = { snapshot };
let items: ForecastItem[] = [];
const countedFrom: string[] = [];
vi.mock("../data/store", () => ({ useWorkspace: () => workspace }));
vi.mock("../domain/forecast", async (original) => ({
  ...(await original<typeof import("../domain/forecast")>()),
  forecast: (_s: unknown, today: string) => {
    countedFrom.push(today);
    return items;
  },
}));
afterEach(() => {
  vi.useRealTimers();
  workspace.snapshot = snapshot;
});

const item = (title: string, extra: Partial<ForecastItem> = {}) =>
  ({
    key: title,
    kind: "inspection",
    aircraftUuid: "demo-206",
    title,
    detail: "",
    status: "scheduled",
    remaining: "",
    note: "",
    ...extra,
  }) as ForecastItem;
const due = (days: number, overdue = false) => ({
  date: addDays(localDate(), days),
  basis: "hours" as const,
  overdue,
});

describe("forecastTone", () => {
  const component = (status: string) =>
    item("c", { kind: "component", status });
  const ad = (status: string) => item("d", { kind: "ad", status });

  it("marks overdue, past due, due now and overdue projections as danger", () => {
    expect(forecastTone(item("a", { status: "overdue" }))).toBe("danger");
    expect(forecastTone(component("Past due"))).toBe("danger");
    expect(forecastTone(component("Due now"))).toBe("danger");
    expect(forecastTone(ad("Overdue"))).toBe("danger");
    expect(forecastTone(item("a", { projection: due(0, true) }))).toBe(
      "danger",
    );
  });

  it("marks due soon as warn, scheduled and unknown as neutral", () => {
    expect(forecastTone(item("a", { status: "due-soon" }))).toBe("warn");
    expect(forecastTone(component("Due soon"))).toBe("warn");
    expect(forecastTone(item("a"))).toBe("neutral");
    expect(forecastTone(component("Tracked"))).toBe("neutral");
    expect(forecastTone(ad("Scheduled"))).toBe("neutral");
    expect(forecastTone(item("a", { status: "unknown" }))).toBe("neutral");
    expect(forecastTone(component("Set time baseline"))).toBe("neutral");
    expect(forecastTone(ad("Due not set"))).toBe("neutral");
  });
});

describe("forecastCsvRows", () => {
  it("exports the status words the screen shows, not status codes", () => {
    const status = (extra: Partial<ForecastItem>) =>
      forecastCsvRows([item("a", extra)], () => "N206DF")[0].Status;
    expect(status({ status: "due-soon" })).toBe("Due soon");
    expect(status({ status: "Due now" })).toBe("Due now");
    expect(status({ status: "unknown", projection: due(0, true) })).toBe(
      "Overdue",
    );
  });
});

describe("forecastCsv", () => {
  it("lists the items, then a blank row and every zone note under Aircraft", () => {
    const s = withRecords(snapshot, MAX_RECORDS);
    const csv = forecastCsv(s, [item("a")], () => "N206DF");
    const lines = csv.replace("\uFEFF", "").split("\r\n");
    expect(lines[0]).toMatch(/^"Aircraft",/);
    expect(lines[1]).toMatch(/^"N206DF",/);
    expect(lines[2]).toMatch(/^"",/);
    expect(lines.slice(3).map(firstCell)).toEqual(
      timeZoneCsvNoteLines(MAX_RECORDS),
    );
  });

  it("keeps its header when no items are shown", () => {
    const header = (items: ForecastItem[]) =>
      forecastCsv(snapshot, items, () => "N206DF").split("\r\n")[0];
    expect(header([])).toBe(header([item("a")]));
  });
});

describe("Planning", () => {
  const render = () => renderToStaticMarkup(createElement(Planning));

  it("lists items due within 30 days, then those it cannot project", () => {
    items = [
      item("Soon", { projection: due(10) }),
      item("Later", { projection: due(45) }),
      item("Unknown"),
    ];
    const html = render();
    expect(html).toContain("Soon");
    expect(html).not.toContain("Later");
    expect(html.indexOf("Insufficient data")).toBeLessThan(
      html.indexOf("Unknown"),
    );
  });

  it("explains that unprojected items lack flight history or limit usage", () => {
    items = [item("Unknown")];
    expect(render()).toContain(
      "no flight history or usage on those limits to project from",
    );
  });

  it("shows ten rows of a group at a time, with page buttons past ten", () => {
    const titles = Array.from({ length: 11 }, (_, n) => `Unprojected ${n + 1}`);
    items = titles.map((title) => item(title));
    const html = render();
    expect(html).toContain(`>${titles[9]}<`);
    expect(html).not.toContain(`>${titles[10]}<`);
    expect(html).toContain('aria-label="Insufficient data pages"');
  });

  it("titles a row's sub-line with its full text", () => {
    items = [item("Annual", { detail: "AMM 05-20-00 inspection program" })];
    expect(render()).toContain(
      'title="N206DF · Inspection · AMM 05-20-00 inspection program"',
    );
  });

  it("hides aircraft the user may not read", () => {
    items = [item("Elsewhere", { aircraftUuid: "demo-208" })];
    workspace.snapshot = {
      ...snapshot,
      user: { ...snapshot.user, isAdmin: false, groupIds: ["one"] },
      groups: [{ ...snapshot.groups[0], id: "one", aircraftIds: ["demo-206"] }],
    };
    expect(render()).not.toContain("Elsewhere");
    workspace.snapshot = snapshot;
    expect(render()).toContain("Elsewhere");
  });

  // Noon UTC on 1 December is already 2 December in the Chatham Islands.
  it("counts from the records date and names it with its zone", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-01T12:00:00Z") });
    const records: RecordsSettings = {
      timeZone: {
        zone: "Pacific/Chatham",
        source: "stored",
        confirmed: true,
        damaged: false,
        changes: [],
        moreChanges: false,
      },
    };
    workspace.snapshot = withRecords(snapshot, records);
    items = [];
    countedFrom.length = 0;
    const html = render();
    expect(countedFrom).toEqual(["2026-12-02"]);
    expect(html).toContain(
      "Statuses as of 2026-12-02, Chatham Time (Pacific/Chatham)",
    );
  });
});

function firstCell(line: string): string {
  return /^"((?:[^"]|"")*)"/.exec(line)![1].replaceAll('""', '"');
}
