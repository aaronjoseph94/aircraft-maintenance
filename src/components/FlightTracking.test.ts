/**
 * Responsibility: Pins what the Flight tracking screen shows: refused to
 *   who may not track, off, offline and on; the list's sortable headers and
 *   10-row pages; the focused aircraft's card; the Flightradar24 credit
 *   line; and that it never names a map.
 * Layer: Test. Vitest suite over server-rendered markup; never shipped.
 * Dependencies: src/components/FlightTracking.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain (model, trackingTypes: types),
 *   tests/fixtures/retiredBoardGroups.ts.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot, withDemoRole } from "../data/demo";
import {
  RETIRED_BOARD_KINDS,
  withRetiredBoardMember,
} from "../../tests/fixtures/retiredBoardGroups";
import type { Aircraft, Permission, Snapshot } from "../domain/model";
import type { TrackingPosition } from "../domain/trackingTypes";
import { FlightTracking } from "./FlightTracking";

const workspace = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(workspace.state) : workspace.state,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { children?: unknown; className?: string }) =>
    h("a", { className: props.className }, props.children as never),
}));

const SEEN = "2026-12-04T10:00:00Z";
const EXTRA_AIRCRAFT = 11;

function position(aircraftUuid: string): TrackingPosition {
  return {
    aircraftUuid,
    latitude: 38.29,
    longitude: -104.5,
    altitudeFt: 8500,
    groundSpeedKt: 142,
    headingDeg: 174,
    reportedAt: SEEN,
    provider: "flightaware",
    fetchedAt: Date.parse(SEEN),
  };
}

// The demo's system administrator, carrying `tracking`.
function adminWith(tracking: Snapshot["tracking"]): Snapshot {
  return { ...demoSnapshot(), tracking };
}

function trackingOn(s: Snapshot = demoSnapshot()): Snapshot {
  return {
    ...s,
    tracking: { positions: s.aircraft.map((a) => position(a.uuid)) },
  };
}

function render(snapshot: Snapshot, focus?: string, online = true) {
  workspace.state = { snapshot, online, connected: online, backend: null };
  return renderToStaticMarkup(h(FlightTracking, { focus }));
}

beforeEach(() => {
  workspace.state = {};
});

// The demo's pilot, whose group holds `permissions`.
function pilotWith(permissions: Permission[], s = demoSnapshot()): Snapshot {
  const user = s.members.find((m) => !m.isAdmin)!;
  const groups = s.groups.map((g) =>
    user.groupIds.includes(g.id) ? { ...g, permissions } : g,
  );
  return { ...s, user, groups };
}

describe("for who may not track", () => {
  it("refuses the screen to a member without See flight tracking, by any address", () => {
    const s = pilotWith(["read", "flight", "maintenance"], trackingOn());
    const html = render(s, s.aircraft[0].registration);
    expect(html).toContain("Flight tracking access required");
    expect(html).not.toContain("All aircraft");
    expect(html).not.toContain(s.aircraft[0].registration);
  });

  it("refuses it to owner members", () => {
    const html = render(withDemoRole(trackingOn(), "owner"));
    expect(html).toContain("Flight tracking access required");
    expect(html).not.toContain("Refresh positions");
  });

  // B2 stores administrator rights and every permission, which a retired
  // board group must not honour.
  it.each(RETIRED_BOARD_KINDS)(
    "refuses it to a member whose only group is the retired board group %s",
    (kind) => {
      const html = render(withRetiredBoardMember(trackingOn(), kind));
      expect(html).toContain("Flight tracking access required");
      expect(html).not.toContain("Refresh positions");
    },
  );
});

describe("while tracking is off", () => {
  it("tells a member who can switch it on", () => {
    const member = pilotWith(["read", "tracking"]);
    const html = render(member);
    expect(html).toContain("Flight tracking is off");
    expect(html).toContain("A system administrator can switch it on.");
    expect(html).not.toContain("Open Flight tracking settings");
  });

  it("links a system administrator to its settings", () => {
    const status = { enabled: false, configured: false } as never;
    const html = render(adminWith({ status, positions: [] }));
    expect(html).toContain("Open Flight tracking settings");
    expect(html).toContain("Settings → System → Flight tracking");
  });
});

describe("while tracking is on", () => {
  it("says it needs a connection offline, and lists no position", () => {
    const s = trackingOn();
    const html = render(s, undefined, false);
    expect(html).toContain("Flight tracking needs a connection");
    expect(html).not.toContain(s.aircraft[0].registration);
    expect(html).not.toContain("Refresh positions");
  });

  it("lists each aircraft with sortable headers, as text and never a map", () => {
    const s = trackingOn();
    const html = render(s);
    for (const a of s.aircraft) expect(html).toContain(a.registration);
    expect(html).toContain("8,500 ft · 142 kt · Heading 174°");
    expect(html.match(/aria-sort=/g)).toHaveLength(3);
    expect(html).toContain("Refresh positions");
    expect(html).toContain("All aircraft");
    expect(html).not.toMatch(/map/i);
  });

  it("shows 10 aircraft a page", () => {
    const base = demoSnapshot();
    const extra: Aircraft[] = Array.from(
      { length: EXTRA_AIRCRAFT },
      (_, i) => ({
        ...base.aircraft[0],
        uuid: `extra-${i}`,
        registration: `N${100 + i}XT`,
      }),
    );
    const s = trackingOn({ ...base, aircraft: [...base.aircraft, ...extra] });
    const html = render(s);
    const shown = s.aircraft.filter((a) =>
      html.includes(`>${a.registration}<`),
    );
    expect(shown).toHaveLength(10);
    expect(html).toContain(`Showing 1–10 of ${s.aircraft.length}`);
  });

  it("opens on the aircraft the address names, with its coordinates", () => {
    const s = trackingOn();
    const registration = s.aircraft[0].registration;
    const html = render(s, registration.toUpperCase());
    expect(html).toContain(`aria-label="${registration} details"`);
    expect(html).toContain("38.2900° N, 104.5000° W");
    expect(render(s, "N0NE")).not.toContain("details");
  });

  it("credits Flightradar24 under the list and on its aircraft's card only", () => {
    const base = trackingOn();
    const [first, second] = base.aircraft;
    const positions = base.tracking!.positions.map((p) =>
      p.aircraftUuid === first.uuid
        ? { ...p, provider: "flightradar24" as const }
        : p,
    );
    const s = { ...base, tracking: { positions } };
    const credits = (html: string) =>
      html.split("Positions: Flightradar24").length - 1;
    expect(credits(render(s))).toBe(1);
    expect(credits(render(s, first.registration))).toBe(2);
    expect(credits(render(s, second.registration))).toBe(1);
    expect(render(base)).not.toContain("Positions:");
  });
});
