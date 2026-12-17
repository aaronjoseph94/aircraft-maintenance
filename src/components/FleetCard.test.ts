/**
 * Responsibility: Pins what one aircraft's card on the Aircraft page shows:
 *   its naming, sub-line, total time, meters, notes and setup chips, and who
 *   is offered which button.
 * Layer: Test. Vitest suite over server-rendered markup; never shipped.
 * Dependencies: src/components/FleetCard.tsx, src/data/demo.ts (seed),
 *   src/domain/model.ts (types), react-dom/server.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoWorkspace } from "../data/demo";
import type { Aircraft, Group, Member, Snapshot } from "../domain/model";
import { FleetCard } from "./FleetCard";

const workspace = vi.hoisted(() => ({ snapshot: null as Snapshot | null }));
vi.mock("../data/store", () => ({
  useWorkspace: (select: (state: unknown) => unknown) => select(workspace),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: {
    to: string;
    params?: { aircraftUuid: string };
    search: { step?: string; aircraft?: string };
    className?: string;
    "aria-label"?: string;
    children?: unknown;
  }) => {
    const query = new URLSearchParams(props.search as Record<string, string>);
    const path = props.to.replace(
      "$aircraftUuid",
      props.params?.aircraftUuid ?? "",
    );
    return h(
      "a",
      {
        className: props.className,
        href: `${path}?${query}`,
        "aria-label": props["aria-label"],
      },
      props.children as never,
    );
  },
}));
vi.mock("./Manuals", () => ({
  AircraftManuals: (p: { aircraftUuid: string }) =>
    h("i", { "data-manuals": p.aircraftUuid }),
}));
vi.mock("./EngineTrends", () => ({
  AircraftEngineTrends: (p: { aircraftUuid: string }) =>
    h("i", { "data-trends": p.aircraftUuid }),
}));
vi.mock("./AircraftPicture", () => ({
  AircraftPicture: (p: { width: number; className: string }) =>
    h("img", { width: p.width, className: p.className }),
}));

const PROGRAM = "demo-program";
const HOUR = 3600;
const noop = () => {};

const aircraftIn = (s: Snapshot, uuid: string) =>
  s.aircraft.find((a) => a.uuid === uuid)!;

/** The demo snapshot with `change` applied to one aircraft. */
function withAircraft(uuid: string, change: Partial<Aircraft>): Snapshot {
  const s = demoWorkspace();
  return {
    ...s,
    aircraft: s.aircraft.map((a) =>
      a.uuid === uuid ? { ...a, ...change } : a,
    ),
  };
}

/** The snapshot as seen by a member of one group (not a system administrator). */
function asMember(s: Snapshot, group: Group): Snapshot {
  const user: Member = {
    ...s.user,
    id: "member",
    isAdmin: false,
    groupIds: [group.id],
  };
  return { ...s, user, groups: [...s.groups, group] };
}

const programAdminGroup: Group = {
  id: "padmin",
  name: "Program administrators",
  programUuid: PROGRAM,
  aircraftIds: [],
  permissions: ["read"],
  programAdmin: true,
};
const maintenanceOn208: Group = {
  id: "maint208",
  name: "Maintenance of N208DF",
  programUuid: PROGRAM,
  aircraftIds: ["demo-208"],
  permissions: ["read", "maintenance"],
};

// Maintenance on every aircraft, but no program administration: the setup
// wizard refuses this member, so the card must offer no chips.
const mechanic: Group = {
  id: "mechanic",
  name: "Mechanics",
  programUuid: PROGRAM,
  aircraftIds: [],
  permissions: ["read", "maintenance"],
};

/** Each actor of the rules: a view of one snapshot. */
const actors = {
  system: (s: Snapshot) => s,
  programAdmin: (s: Snapshot) => asMember(s, programAdminGroup),
  maintenanceOn208: (s: Snapshot) => asMember(s, maintenanceOn208),
  mechanic: (s: Snapshot) => asMember(s, mechanic),
  pilot: (s: Snapshot) => ({
    ...s,
    user: s.members.find((m) => m.id === "demo-pilot")!,
  }),
};

interface Options {
  writable?: boolean;
}

function card(s: Snapshot, uuid: string, { writable = true }: Options = {}) {
  workspace.snapshot = s;
  return renderToStaticMarkup(
    h(FleetCard, {
      aircraft: aircraftIn(s, uuid),
      s,
      writable,
      onEdit: noop,
      onAddComponent: noop,
    }),
  );
}

const demo = () => demoWorkspace();
const items = (html: string) =>
  [...html.matchAll(/<dt>([^<]*)<span class="sr-only">: <\/span><\/dt>/g)].map(
    (m) => m[1],
  );

describe("FleetCard naming", () => {
  it("names the card by its registration, as an h2 in an article in a list item", () => {
    const html = card(demo(), "demo-206");
    expect(html).toMatch(
      /^<li class="fleet-card-item"><article class="ds-card fleet-card" aria-labelledby="fleet-reg-demo-206">/,
    );
    expect(html).toContain('<h2 id="fleet-reg-demo-206">N206DF</h2>');
    expect(html).not.toContain("<h3");
    expect(html).toContain('<img width="128" class="fleet-art"/>');
  });
});

describe("FleetCard sub-line and total time", () => {
  const sub = (html: string) =>
    html.match(/<p class="fleet-card-sub" title="([^"]*)">([^<]*)<\/p>/)!;

  it("puts the type, serial and options in the sub-line, and the whole line in its title", () => {
    const plain = sub(card(demo(), "demo-206"));
    expect(plain[2]).toBe("Cessna 206 Stationair · Serial DEMO-demo-206");
    expect(plain[1]).toBe(plain[2]);

    const equipped = sub(
      card(
        withAircraft("demo-206", {
          helicopter: true,
          turbine: true,
          flightTimeLog: true,
          currentFlightTimeLog: 0,
        }),
        "demo-206",
      ),
    );
    expect(equipped[2]).toMatch(/ · Helicopter · Turbine · Flight time log$/);
    expect(equipped[1]).toBe(equipped[2]);

    const bare = sub(
      card(withAircraft("demo-206", { serial: "" }), "demo-206"),
    );
    expect(bare[2]).toBe("Cessna 206 Stationair");
    expect(bare[1]).toBe(bare[2]);
  });

  it("lists the options in a fixed order, only those set", () => {
    const html = card(
      withAircraft("demo-206", {
        amphibious: true,
        flightTimeLog: true,
        currentFlightTimeLog: 0,
        turbine: true,
        twin: true,
        helicopter: true,
      }),
      "demo-206",
    );
    expect(sub(html)[2]).toMatch(
      / · Helicopter · Twin · Turbine · Flight time log · Amphibious$/,
    );
  });

  it("shows total time with a small unit, or Not recorded", () => {
    const html = card(demo(), "demo-206");
    expect(html).toContain(
      '<span class="fleet-card-label">Total time<span class="sr-only">: </span></span>',
    );
    expect(html).toContain('2,341.2<span class="dash-unit"> h</span>');
    const unread = card(
      withAircraft("demo-206", {
        meter: "flightTimeLog",
        flightTimeLog: true,
        currentFlightTimeLog: undefined,
      }),
      "demo-206",
    );
    expect(unread).toContain("<strong>Not recorded</strong>");
  });
});

describe("FleetCard readout", () => {
  const R66: Partial<Aircraft> = {
    model: " r66 ",
    helicopter: true,
    turbine: true,
    meter: "hobbs",
    currentCyclicHobbs: 12 * HOUR,
    flightTimeLog: true,
    currentFlightTimeLog: undefined,
  };

  it("lists each meter the aircraft has, and options are no meter", () => {
    expect(items(card(demo(), "demo-206"))).toEqual([
      "Total time source",
      "Hobbs / tach",
      "Landings",
      "Profile",
    ]);
    const html = card(withAircraft("demo-206", R66), "demo-206");
    expect(items(html)).toEqual([
      "Total time source",
      "Run-time hourmeter / tach",
      "Flight time log",
      "Collective hourmeter",
      "Engine starts / landings",
      "Profile",
    ]);
    expect(html).toContain("Flight time log<span");
    expect(html).toContain("<dd>Not recorded</dd>");
    expect(html).not.toContain(">Options<");
  });

  it("names the counters by the aircraft's engines", () => {
    const turbine = card(
      withAircraft("demo-206", { turbine: true }),
      "demo-206",
    );
    expect(items(turbine)).toContain("Cycles / landings");
    expect(turbine).toContain("<dd>1894 / 2194</dd>");
  });

  it("puts the adjustment on its own line, apart from the meter's name", () => {
    expect(card(demo(), "demo-206")).toContain(
      'Hobbs<span class="sr-only">, </span><span class="fleet-readout-note">Adjustment 0.0 h</span>',
    );
    const adjusted = withAircraft("demo-206", {
      adjustmentSeconds: -150 * HOUR,
    });
    expect(card(adjusted, "demo-206")).toContain("Adjustment -150.0 h");
  });

  it("keeps the tach's unit with its figure", () => {
    expect(card(demo(), "demo-206")).toContain(
      "<dd>2,341.2 / 2,261.2\u00a0h</dd>",
    );
  });
});

describe("FleetCard notes", () => {
  const grounded = () =>
    withAircraft("demo-208", { operationalStatus: "grounded" });

  it("titles a grounded aircraft's reasons and gives them the danger tone", () => {
    const html = card(grounded(), "demo-208");
    expect(html).toContain(
      '<div class="fleet-card-notes fleet-card-notes-danger">',
    );
    expect(html).toContain(
      '<p class="fleet-card-notes-title">Why it is grounded</p>',
    );
    expect(html).not.toContain("Needs attention");
  });

  it("titles other reasons Needs attention in the warn tone", () => {
    const html = card(demo(), "demo-206");
    expect(html).toContain(
      '<div class="fleet-card-notes fleet-card-notes-warn">',
    );
    expect(html).toContain(
      '<p class="fleet-card-notes-title">Needs attention</p>',
    );
    expect(html).not.toContain("Why it is grounded");
  });

  it("gives an administrator setup chips instead of setup reasons", () => {
    for (const actor of [actors.system, actors.programAdmin]) {
      const html = card(actor(demo()), "demo-182");
      expect(html).toContain(
        '<span class="fleet-card-label">Finish setup</span>',
      );
      expect(html).toContain(
        '<p class="setup-chips" aria-label="N182DF setup">',
      );
      expect(html).toContain(
        '<a class="setup-chip" href="/aircraft/setup/demo-182?step=components">Components missing</a>',
      );
      const chips = [
        ...html.matchAll(/class="setup-chip" href="[^"]*">([^<]*)</g),
      ];
      expect(chips.map((m) => m[1])).toEqual([
        "Components missing",
        "ADs not reviewed",
      ]);
      expect(html).not.toContain("<li>Components missing</li>");
      expect(html).toContain("<li>Annual inspection due soon</li>");
    }
  });

  it("shows no title when only setup chips remain", () => {
    const bare = { ...demo(), inspections: [] };
    const html = card(actors.programAdmin(bare), "demo-182");
    expect(html).toContain("Inspections missing</a>");
    expect(html).not.toContain("fleet-card-notes-title");
    expect(html).not.toContain("dash-status-reasons");
    expect(card(actors.pilot(bare), "demo-182")).toContain(
      '<p class="fleet-card-notes-title">Needs attention</p>',
    );
  });

  it("lists the setup reasons for anyone else, with no chips", () => {
    for (const actor of [actors.pilot, actors.mechanic]) {
      const html = card(actor(demo()), "demo-182");
      expect(html).toContain(
        '<p class="fleet-card-notes-title">Needs attention</p>',
      );
      expect(html).toContain("<li>Components missing</li>");
      expect(html).toContain("<li>ADs not reviewed</li>");
      expect(html).not.toContain("setup-chip");
      expect(html).not.toContain("Finish setup");
    }
  });

  it("shows no notes when nothing needs attention", () => {
    for (const actor of [actors.system, actors.pilot]) {
      expect(card(actor(demo()), "demo-208")).not.toContain("fleet-card-notes");
    }
  });
});

describe("FleetCard buttons", () => {
  const edit = "Edit aircraft";
  const add = "Add component";

  it("offers Add component and Edit aircraft only with maintenance on this aircraft, disabled offline", () => {
    for (const actor of [actors.system, actors.programAdmin]) {
      const html = card(actor(demo()), "demo-206");
      expect(html).toContain(add);
      expect(html).toContain(edit);
      expect(html).not.toContain("disabled");
      const offline = card(actor(demo()), "demo-206", { writable: false });
      expect(offline.match(/<button[^>]*disabled=""/g)).toHaveLength(2);
    }
    const member = actors.maintenanceOn208(demo());
    expect(card(member, "demo-208")).toContain(edit);
    expect(card(member, "demo-208")).toContain(add);
    expect(card(member, "demo-206")).not.toContain(edit);
    expect(card(member, "demo-206")).not.toContain(add);
    const pilot = actors.pilot(demo());
    expect(card(pilot, "demo-206")).not.toContain(edit);
    expect(card(pilot, "demo-206")).not.toContain(add);
  });

  it("puts Add component in the tools and Edit aircraft after them", () => {
    const html = card(demo(), "demo-206");
    const foot = html.match(/fleet-card-tools">(.*?)<\/div>(.*)<\/footer>/)!;
    expect(foot[1]).toContain(add);
    expect(foot[1]).not.toContain(edit);
    expect(foot[2]).toContain(edit);
    expect(html).toMatch(/<button type="button" class="button small"[^>]*>/);
  });

  it("offers Manuals and Engine trends to every reader", () => {
    for (const actor of Object.values(actors)) {
      const html = card(actor(demo()), "demo-206");
      expect(html).toContain('<i data-manuals="demo-206"></i>');
      expect(html).toContain('<i data-trends="demo-206"></i>');
    }
  });

  it("offers Track flight only where tracking is shown", () => {
    const on = { ...demo(), tracking: { positions: [] } };
    expect(card(on, "demo-206")).toContain('aria-label="Track flight N206DF"');
    expect(card(demo(), "demo-206")).not.toContain("Track flight");
    expect(card(actors.pilot(on), "demo-206")).not.toContain("Track flight");
  });
});
