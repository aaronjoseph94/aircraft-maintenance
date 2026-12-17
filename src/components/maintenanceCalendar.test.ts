/**
 * Responsibility: Pins how the maintenance calendar marks a day's due items:
 *   the tone class each item carries, the words "Overdue" and "Due soon"
 *   beside their dots, a day's list named by its date with one entry per
 *   item, and a stylesheet that gives a due-soon or overdue item a coloured
 *   dot and nothing else.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/MaintenanceCalendar.tsx,
 *   src/components/maintenanceCalendar.css (read as text), src/data/demo.ts,
 *   react-dom/server.
 *
 * The forecast is stubbed: src/domain/forecast tests own how items and their
 * dates are worked out.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { ForecastItem } from "../domain/forecast";
import { localDate } from "../domain/model";
import { MaintenanceCalendar } from "./MaintenanceCalendar";

vi.mock("@tanstack/react-router", () => ({
  Link: (props: { className?: string; title?: string; children?: ReactNode }) =>
    h("a", { className: props.className, title: props.title }, props.children),
}));
const ui = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock("../data/store", () => ({
  useWorkspace: (select: (x: { snapshot: unknown }) => unknown) =>
    select({ snapshot: SNAPSHOT }),
}));
vi.mock("./design", async (original) => ({
  ...(await original<typeof import("./design")>()),
  useBreakpoint: () => "desktop",
}));
vi.mock("./Planning", async (original) => ({
  ...(await original<typeof import("./Planning")>()),
  readableForecast: () => ui.items,
}));

const SNAPSHOT = demoSnapshot();
const REGISTRATION = SNAPSHOT.aircraft[0].registration;
const NOON_ON_THE_15TH = new Date(2026, 5, 15, 12);
const STYLESHEET = readFileSync(
  new URL("./maintenanceCalendar.css", import.meta.url),
  "utf8",
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON_ON_THE_15TH);
});
afterEach(() => {
  vi.useRealTimers();
});

function item(key: string, status: string, over: Partial<ForecastItem> = {}) {
  return {
    key,
    kind: "inspection",
    aircraftUuid: SNAPSHOT.aircraft[0].uuid,
    title: `Item ${key}`,
    detail: "",
    status,
    remaining: "",
    note: "",
    projection: { date: localDate(), basis: "calendar", overdue: false },
    ...over,
  } as ForecastItem;
}

function render(...items: ForecastItem[]) {
  ui.items = items;
  return renderToStaticMarkup(h(MaintenanceCalendar));
}

// The cell of the day the items fall on, today.
function todayCell(html: string) {
  const cell = /<td class="mcal-day today"[^>]*>.*?<\/td>/s.exec(html);
  if (!cell) throw new Error("No cell for today");
  return cell[0];
}

// The declarations of a stylesheet rule, with comments removed.
function declarations(selector: string) {
  const css = STYLESHEET.replace(/\/\*.*?\*\//gs, "");
  const rule = css.match(new RegExp(`${selector}\\s*\\{([^}]*)\\}`));
  if (!rule) throw new Error(`No rule for ${selector}`);
  return rule[1]
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean);
}

describe("MaintenanceCalendar day cells", () => {
  it("lists nothing in a day with no due item", () => {
    const cell = todayCell(render());
    expect(cell).not.toContain("<ul");
    expect(cell).toContain('aria-current="date"');
  });

  it("names a day's list by its date and lists one entry per item", () => {
    const cell = todayCell(
      render(item("a", "due-soon"), item("b", "ok"), item("c", "overdue")),
    );
    expect(cell).toContain(
      '<ul class="mcal-items" aria-label="Monday 15 June">',
    );
    expect(cell.match(/<li>/g)).toHaveLength(3);
  });

  it("gives each item the tone of its due state", () => {
    const cell = todayCell(
      render(
        item("soon", "due-soon"),
        item("fine", "ok"),
        item("late", "due-soon", {
          projection: { date: localDate(), basis: "calendar", overdue: true },
        }),
      ),
    );
    const tones = [...cell.matchAll(/mcal-item mcal-tone-(\w+)"/g)];
    expect(tones.map((m) => m[1])).toEqual(["warn", "neutral", "danger"]);
  });

  it("says Overdue in words beside an overdue item's dot, and only there", () => {
    const cell = todayCell(
      render(
        item("soon", "due-soon"),
        item("late", "due-soon", {
          projection: { date: localDate(), basis: "calendar", overdue: true },
        }),
      ),
    );
    expect(
      cell.match(/<span class="mcal-overdue">Overdue<\/span>/g),
    ).toHaveLength(1);
    expect(cell).toMatch(
      new RegExp(
        `mcal-tone-danger" title="${REGISTRATION} · Item late"><strong>${REGISTRATION} · Item late</strong><span class="mcal-overdue">Overdue`,
      ),
    );
  });
});

describe("MaintenanceCalendar due-soon cue", () => {
  // Read inside the test, so it falls on the day the clock was set to.
  const late = () =>
    ({
      projection: { date: localDate(), basis: "calendar", overdue: true },
    }) as Partial<ForecastItem>;

  it("says Due soon in words on a due-soon item, and on no other", () => {
    const cell = todayCell(
      render(
        item("soon", "due-soon"),
        item("fine", "ok"),
        item("late", "due-soon", late()),
      ),
    );
    expect(
      cell.match(/<span class="mcal-soon">Due soon<\/span>/g),
    ).toHaveLength(1);
    expect(cell).toMatch(
      new RegExp(
        `mcal-tone-warn" title="${REGISTRATION} · Item soon"><strong>${REGISTRATION} · Item soon</strong><span class="mcal-soon">Due soon`,
      ),
    );
    const entries = cell.split("<li>").slice(1);
    expect(entries.map((e) => e.includes("Due soon"))).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("gives a due-soon item a word the stylesheet styles like Overdue's", () => {
    expect(declarations("\\.mcal-overdue,\\s*\\.mcal-soon")).toEqual([
      "font-weight: var(--fw-semibold)",
    ]);
  });
});

describe("maintenance calendar stylesheet", () => {
  // The dot is the colour mark and the words carry the state: a tinted cell
  // or an edge would only say the colour twice.
  it("gives a due-soon item a gold dot and no fill or edge", () => {
    expect(declarations("\\.mcal-tone-warn")).toEqual([
      "--mcal-dot: var(--warn-dot)",
    ]);
  });

  it("gives an overdue item a danger dot and no fill or edge", () => {
    expect(declarations("\\.mcal-tone-danger")).toEqual([
      "--mcal-dot: var(--danger-dot)",
    ]);
  });

  it("leaves an item with no due state on the neutral dot and wash", () => {
    const base = declarations("\\.mcal-item");
    expect(base).toContain("--mcal-dot: var(--neutral-dot)");
    expect(base).toContain("background: var(--neutral-bg)");
    expect(STYLESHEET).not.toContain("mcal-tone-neutral");
  });
});

describe("MaintenanceCalendar more panel", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => item(`n${i}`, "ok"));
  const day = "Monday 15 June";

  it("shows only the first item's card in the cell's own list", () => {
    const cell = todayCell(render(...many(3)));
    const own = new RegExp(
      `<ul class="mcal-items" aria-label="${day}">(.*?)</ul>`,
      "s",
    ).exec(cell);
    expect(own?.[1].match(/<li>/g)).toHaveLength(1);
    expect(own?.[1]).toContain("Item n0");
    expect(own?.[1]).not.toContain("Item n1");
  });

  it.each([2, 3, 11])("names the button for the %i items on a day", (count) => {
    const cell = todayCell(render(...many(count)));
    const more = count - 1;
    expect(cell).toContain(`aria-label="Show ${more} more on ${day}"`);
    expect(cell).toContain(`<span>+${more} more</span>`);
    expect(cell).toContain('class="mcal-more"');
  });

  it("wires the button to a popover group holding the rest as links", () => {
    const cell = todayCell(render(...many(3)));
    const id = /popovertarget="([^"]+)"/i.exec(cell)?.[1];
    expect(id).toBeTruthy();
    expect(cell).toContain(`aria-expanded="false"`);
    expect(cell).toContain(`aria-controls="${id}"`);
    const panel = new RegExp(
      `<div id="${id}" popover="auto" role="group" aria-label="More due on ${day}"[^>]*>(.*?)</div>`,
      "s",
    ).exec(cell);
    expect(panel?.[1].match(/<li>/g)).toHaveLength(2);
    expect(panel?.[1]).toContain("Item n1");
    expect(panel?.[1]).toContain("Item n2");
    expect(panel?.[1]).not.toContain("Item n0");
  });

  it("has no button for one item and nothing for none", () => {
    expect(todayCell(render(...many(1)))).not.toContain("mcal-more");
    expect(todayCell(render())).not.toContain("mcal-more");
  });

  // The forecast puts overdue first on a day (forecast.test.ts pins it), so
  // the card the cell shows is the overdue one; the cell does not re-sort.
  it("shows the first item the forecast gave as the card, the rest behind the button", () => {
    const late = item("a", "due-soon", {
      title: "Zulu",
      projection: { date: localDate(), basis: "calendar", overdue: true },
    });
    const cell = todayCell(render(late, item("b", "ok", { title: "Alpha" })));
    const card = /<ul class="mcal-items" aria-label="[^"]+">(.*?)<\/ul>/s.exec(
      cell,
    )?.[1];
    expect(card).toContain("Zulu");
    expect(card).toContain("Overdue");
    expect(cell.indexOf("Alpha")).toBeGreaterThan(cell.indexOf("Zulu"));
  });

  it("makes a day 160px tall, 152px under 1100px", () => {
    const css = STYLESHEET.replace(/\/\*.*?\*\//gs, "");
    expect(css).toMatch(/\.mcal-day \{[^}]*height: 160px/);
    expect(css).toMatch(
      /@media \(max-width: 1099px\) \{\s*\.mcal-day \{[^}]*height: 152px/,
    );
  });
});
