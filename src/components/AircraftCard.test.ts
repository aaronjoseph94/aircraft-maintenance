/**
 * Responsibility: Pins what an aircraft card shows and offers, alone on its
 *   page and among others: every item and action, the pilot-view extras, and
 *   which card takes the hero layout.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AircraftCard.tsx, src/data/demo.ts,
 *   react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { AircraftCard, type AircraftCardProps } from "./AircraftCard";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: unknown }) =>
    createElement("a", null, children as never),
}));

const REASONS = [
  "Phase 4 inspection due soon",
  "Propeller overhaul due soon",
  "Transponder test due soon",
];
const ITEMS = [
  "N206DF",
  "Cessna 206 Stationair",
  "Due soon",
  "OK to fly",
  "+2 more",
  "Show all 3 reasons",
  ...REASONS,
  "Total 2,341.2 h",
  "Hobbs 2341.2",
  "Tach 2261.2",
  "Landings 2,194",
  "Cycles 310",
  "This week 1.5 h",
  "Phase 4 inspection",
  "9 days remaining",
  "Phase 4 inspection: 96% of the interval used",
  "Last 31 Dec 2024",
  "Due 13 Dec 2026",
  "Parts need attention",
  "Log flight",
  "View aircraft",
];
const PILOT_ITEMS = [
  "Profile status: Maintenance",
  "Component service limits need maintenance review.",
  "Report a problem",
];

/** N206DF as a due-soon turbine with three reasons and parts wanted. */
function props(over: Partial<AircraftCardProps> = {}): AircraftCardProps {
  const s = demoSnapshot();
  return {
    aircraft: {
      ...s.aircraft[0],
      turbine: true,
      cycles: 310,
      operationalStatus: "maintenance",
    },
    lone: true,
    s,
    status: {
      level: "due-soon",
      reasons: REASONS.map((label, n) => ({
        kind: "inspection",
        label,
        entityUuid: `reason-${n}`,
      })),
    },
    next: {
      reference: "Phase 4 inspection",
      remaining: "9 days remaining",
      tone: "warn",
      progress: 0.962,
      last: "31 Dec 2024",
      due: "13 Dec 2026",
    },
    pilotView: false,
    weekSeconds: 5400,
    onView: () => undefined,
    onLog: () => undefined,
    componentWarning: false,
    partsAttention: true,
    ...over,
  };
}

const markup = (over?: Partial<AircraftCardProps>) =>
  renderToStaticMarkup(createElement(AircraftCard, props(over)));
/** The card's words, with each accessible name in place of its element. */
const words = (html: string) =>
  html
    .replace(/<[^>]+aria-label="([^"]*)"[^>]*>/g, " $1 ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("an aircraft card alone on its page", () => {
  it("shows every item and action of the card", () => {
    const html = markup();
    const shown = words(html);
    for (const item of ITEMS) expect(shown, item).toContain(item);
    expect(html).toContain('class="ds-aircraft-art dash-card-art"');
  });

  it("leaves out the program, which the whole screen already shows", () => {
    expect(words(markup())).not.toContain("Demo Flight Operations");
  });

  it("takes the hero layout and labels the next inspection", () => {
    const html = markup();
    expect(html).toContain('class="ds-card lift dash-card dash-card-hero"');
    expect(words(html)).toContain("Next inspection Phase 4 inspection");
  });

  it("keeps the reasons folded, under the OK-to-fly answer", () => {
    const html = markup();
    expect(html).not.toContain("<details open");
    expect(html.indexOf("OK to fly")).toBeLessThan(
      html.indexOf("Show all 3 reasons"),
    );
  });

  it("adds the profile status, component warning and report link in pilot view", () => {
    const office = words(markup());
    const pilot = words(markup({ pilotView: true, componentWarning: true }));
    for (const item of PILOT_ITEMS) {
      expect(pilot, item).toContain(item);
      expect(office, item).not.toContain(item);
    }
    for (const item of ITEMS) expect(pilot, item).toContain(item);
  });

  it("says so when the aircraft has no inspection schedule", () => {
    const html = markup({
      next: {
        reference: "No inspection schedule",
        remaining: "Maintenance information needed",
        tone: "neutral",
      },
    });
    expect(words(html)).toContain(
      "Next inspection No inspection schedule Maintenance information needed",
    );
    expect(html).not.toContain('role="progressbar"');
  });
});

describe("an aircraft card among others", () => {
  it("shows the same items without the hero layout or its label", () => {
    const html = markup({ lone: false });
    const shown = words(html);
    for (const item of ITEMS) expect(shown, item).toContain(item);
    expect(html).toContain('class="ds-card lift dash-card"');
    expect(html).not.toContain("dash-card-hero");
    expect(shown).not.toContain("Next inspection");
  });
});

describe("an aircraft card's type", () => {
  it("shows the short type, the registry name in its title, and the type's picture", () => {
    const aircraft = {
      ...props().aircraft,
      make: "Cessna Aircraft Company",
      model: "182Q",
    };
    const html = markup({ aircraft });
    expect(words(html)).toContain("Cessna 182Q");
    expect(html).toContain('title="Cessna Aircraft Company 182Q"');
    expect(html).toContain('src="/branding/aircraft-cessna-182.webp"');
  });
});
