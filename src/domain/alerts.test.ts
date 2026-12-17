/**
 * Responsibility: Pins which maintenance alerts fire, their keys and order,
 *   the email preference and the digest email.
 * Layer: Test. Vitest over pure domain functions.
 * Dependencies: src/domain/alerts.ts, alertDigest.ts, airworthiness.ts,
 *   components.ts, faa.ts, management.ts, model.ts, navigation.ts,
 *   programs.ts; src/data/demo.ts (seed), tests/fixtures/dueFleet.ts.
 */
import { describe, expect, it } from "vitest";
import {
  DUE_FLEET_TODAY,
  dueFleet,
  withoutMeterReading,
} from "../../tests/fixtures/dueFleet";
import { demoSnapshot } from "../data/demo";
import {
  computeAlerts as allAlerts,
  URGENT_ALERT_KINDS,
  systemDateAlerts,
  urgentAlerts,
  wantsAlertEmails,
  wantsUrgentAlertEmails,
  type Alert,
} from "./alerts";
import type { ExpiringItem } from "./expiringItems";
import { digestEmail, DIGEST_LIMIT } from "./alertDigest";
import {
  blankAD,
  blankADTask,
  adStatus,
  SETTLED_AD_STATUSES,
} from "./airworthiness";
import { adAircraftUuid } from "./adOwnership";
import type { Component, ComponentRequirement } from "./components";
import type { FaaCandidate } from "./faa";
import type { Stock } from "./management";
import {
  totalSeconds,
  type Flight,
  type Permission,
  type Snapshot,
} from "./model";
import { menuPaths } from "./navigation";
import { scopedSnapshot } from "./programs";

const today = "2026-10-30";
const plus = (days: number) =>
  new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
// Aircraft N206DF (demo-206) reads 2341.2 h with 1894 cycles.
function fleet(): Snapshot {
  return { ...demoSnapshot(), inspections: [] };
}
const kinds = (alerts: Alert[]) => alerts.map((a) => a.kind);
// Per-kind tests leave out the grounded summary, which has its own test.
const computeAlerts = (s: Snapshot, day: string) =>
  allAlerts(s, day).filter((a) => a.kind !== "aircraft-grounded");

describe("inspection alerts", () => {
  const at = (patch: Partial<Snapshot["inspections"][number]>) =>
    computeAlerts(
      {
        ...fleet(),
        inspections: [
          {
            uuid: "insp",
            aircraftUuid: "demo-206",
            reference: "Annual",
            description: "Calendar inspection",
            ...patch,
          },
        ],
      },
      today,
    );
  it("flags calendar inspections due within 30 days and overdue after the due date", () => {
    expect(kinds(at({ dueDate: plus(31) }))).toEqual([]);
    expect(kinds(at({ dueDate: plus(30) }))).toEqual(["inspection-due-soon"]);
    expect(kinds(at({ dueDate: today }))).toEqual(["inspection-due-soon"]);
    const overdue = at({ dueDate: plus(-1) });
    expect(overdue).toMatchObject([
      {
        kind: "inspection-overdue",
        severity: "danger",
        aircraftUuid: "demo-206",
        entityUuid: "insp",
        dueDate: plus(-1),
        link: "/inspections",
      },
    ]);
    expect(overdue[0].detail).toContain("N206DF");
  });
  it("flags hour limits within 10 hours and at the limit", () => {
    expect(kinds(at({ dueSeconds: (2351.2 + 0.1) * 3600 }))).toEqual([]);
    expect(kinds(at({ dueSeconds: 2351.2 * 3600 }))).toEqual([
      "inspection-due-soon",
    ]);
    expect(kinds(at({ dueSeconds: 2341.2 * 3600 }))).toEqual([
      "inspection-overdue",
    ]);
  });
  it("ignores archived schedules", () => {
    expect(at({ dueDate: plus(-1), archived: true })).toEqual([]);
  });
  it("keeps keys stable until the due point or status changes", () => {
    const first = at({ dueDate: plus(5) })[0].key;
    expect(at({ dueDate: plus(5) })[0].key).toBe(first);
    expect(at({ dueDate: plus(6) })[0].key).not.toBe(first);
    expect(at({ dueDate: plus(-1) })[0].key).not.toBe(
      at({ dueDate: plus(-1), dueSeconds: 9999 * 3600 })[0].key,
    );
  });
});

describe("AD alerts", () => {
  function withTask(patch: Partial<ReturnType<typeof blankADTask>>) {
    const s = fleet();
    const r = blankAD("demo-206");
    r.source.number = "2026-01-01";
    r.applicability = "Applicable";
    r.reviewRequired = false;
    r.tasks = [{ ...blankADTask(), description: "Inspect", ...patch }];
    return { s: { ...s, airworthiness: [r] }, r };
  }
  it("flags tasks due within 30 days and overdue", () => {
    expect(
      kinds(computeAlerts(withTask({ dueDate: plus(31) }).s, today)),
    ).toEqual([]);
    expect(
      computeAlerts(withTask({ dueDate: plus(30) }).s, today),
    ).toMatchObject([
      {
        kind: "ad-due-soon",
        title: "AD 2026-01-01 due soon",
        severity: "warning",
      },
    ]);
    expect(kinds(computeAlerts(withTask({ dueHours: 2341 }).s, today))).toEqual(
      ["ad-overdue"],
    );
  });
  it("skips ADs that are not applicable", () => {
    const { s, r } = withTask({ dueDate: plus(-3) });
    r.applicability = "Not applicable";
    expect(computeAlerts(s, today)).toEqual([]);
  });
  it("alerts on an action of an AD under review (Characterizes current behaviour)", () => {
    const { s, r } = withTask({ dueDate: plus(-3) });
    r.reviewRequired = true;
    expect(kinds(computeAlerts(s, today))).toEqual(["ad-overdue"]);
  });
  it("asks for review of an AD that needs attention but has no action coming due", () => {
    const unset = withTask({});
    expect(computeAlerts(unset.s, today)).toMatchObject([
      {
        kind: "ad-review",
        severity: "info",
        title: "AD 2026-01-01: Due not set",
        entityUuid: unset.r.uuid,
        link: "/airworthiness",
      },
    ]);
    const review = withTask({ dueDate: plus(31) });
    review.r.reviewRequired = true;
    const [alert] = computeAlerts(review.s, today);
    expect(alert.title).toBe("AD 2026-01-01: Needs review");
    expect(alert.key).not.toBe(computeAlerts(unset.s, today)[0].key);
  });
  it("mentions exactly the ADs the dashboard's AD panel lists", () => {
    const { s } = dueFleet();
    const listed = (s.airworthiness ?? []).filter(
      (r) =>
        s.aircraft.some((a) => a.uuid === adAircraftUuid(s, r)) &&
        !SETTLED_AD_STATUSES.includes(adStatus(s, r, DUE_FLEET_TODAY)),
    );
    const mentioned = allAlerts(s, DUE_FLEET_TODAY)
      .filter((a) => a.kind.startsWith("ad-"))
      .map((a) => a.entityUuid);
    expect(listed.map((r) => adStatus(s, r, DUE_FLEET_TODAY))).toEqual(
      expect.arrayContaining(["Counter unavailable", "Due not set"]),
    );
    expect([...new Set(mentioned)].sort()).toEqual(
      listed.map((r) => r.uuid).sort(),
    );
  });
});

describe("component requirement alerts", () => {
  function setup(
    dueDate: string,
    installed = true,
    patch: Partial<ComponentRequirement> = {},
  ) {
    const s = fleet();
    const a = s.aircraft[0];
    const component: Component = {
      uuid: "pump",
      version: 1,
      kind: "component",
      aircraftUuid: installed ? a.uuid : "",
      componentType: "Hydraulic pump",
      partNumber: "PN1",
      serial: "SN1",
      manufacturer: "Example",
      notes: "",
      trackTime: true,
      trackCycles: true,
      trackCalendar: true,
      installed,
      installedDate: "2026-01-01",
      installedSeconds: totalSeconds(a),
      installedCycles: a.cycles,
      timeSinceNew: 100 * 3600,
      timeSinceOverhaul: null,
      timeSinceRepair: null,
      cyclesSinceNew: 25,
      serviceDaysBase: 30,
    };
    const requirement: ComponentRequirement = {
      uuid: "req",
      version: 1,
      kind: "componentRequirement",
      componentUuid: "pump",
      aircraftUuid: component.aircraftUuid,
      requirementType: "Life Limits",
      description: "Replace pump",
      notes: "",
      calendarIntervalUnit: "MONTHS",
      timeBasis: "TSN",
      timeLimitMode: "ABSOLUTE",
      cycleLimitMode: "ABSOLUTE",
      dueDate,
      warningCalendarMonths: 1,
      warningSeconds: 0,
      warningCycles: 0,
      ...patch,
    };
    return { ...s, management: [component, requirement] };
  }
  it("flags installed components near or past their limits", () => {
    expect(computeAlerts(setup(plus(60)), today)).toEqual([]);
    expect(computeAlerts(setup(plus(10)), today)).toMatchObject([
      {
        kind: "component-due-soon",
        entityUuid: "req",
        link: "/components",
      },
    ]);
    expect(kinds(computeAlerts(setup(plus(-1)), today))).toEqual([
      "component-past-due",
    ]);
    const usedUp = setup(plus(60), true, { dueSeconds: 100 * 3600 });
    expect(computeAlerts(usedUp, today)).toMatchObject([
      {
        kind: "component-past-due",
        title: "Component due now: Hydraulic pump",
      },
    ]);
  });
  it("ignores removed components", () => {
    expect(computeAlerts(setup(plus(-1), false), today)).toEqual([]);
  });
  it("measures a component inspection on the alert date, not the clock's", () => {
    const s = setup("2099-12-31");
    Object.assign(s.management[0], { installedDate: "2099-01-01" });
    s.inspections = [
      {
        uuid: "insp",
        aircraftUuid: s.aircraft[0].uuid,
        reference: "Pump check",
        description: "",
        componentUuid: "pump",
        dueSeconds: 100 * 3600,
      },
    ];
    const alerts = computeAlerts(s, "2099-06-01");
    expect(kinds(alerts.filter((a) => a.entityUuid === "insp"))).toEqual([
      "inspection-overdue",
    ]);
  });
});

describe("certificate alerts", () => {
  const at = (expiresOn: string, renewalDate?: string) =>
    computeAlerts(
      {
        ...fleet(),
        user: {
          ...fleet().user,
          certifications: [
            { kind: "pilot", number: "P1", issuedOn: "", expiresOn },
            {
              kind: "mechanic",
              number: "M1",
              issuedOn: "",
              ia: !!renewalDate,
              renewalDate,
            },
          ],
        },
      },
      today,
    );
  it("warns within 30 days and flags expired certificates", () => {
    expect(at(plus(31))).toEqual([]);
    expect(at(plus(30))).toMatchObject([
      { kind: "certificate-expiring", dueDate: plus(30), link: "/" },
    ]);
    expect(at(today)[0].kind).toBe("certificate-expiring");
    expect(at(plus(-1))).toMatchObject([
      { kind: "certificate-expired", severity: "danger" },
    ]);
  });
  it("shows an inactive user none, not even their own certificates", () => {
    const s = fleet();
    const certifications = [
      { kind: "pilot" as const, number: "P1", issuedOn: "", expiresOn: today },
    ];
    expect(
      computeAlerts({ ...s, user: { ...s.user, certifications } }, today),
    ).toHaveLength(1);
    expect(
      computeAlerts(
        { ...s, user: { ...s.user, certifications, active: false } },
        today,
      ),
    ).toEqual([]);
  });
  it("includes the IA renewal date", () => {
    expect(at(plus(200), plus(3))).toMatchObject([
      {
        kind: "certificate-expiring",
        title: `IA renewal expires on ${plus(3)}`,
      },
    ]);
  });
});

describe("FAA monitor alerts", () => {
  const candidate = (id: string, patch: Partial<FaaCandidate> = {}) => ({
    id,
    modified: "2026-10-01",
    source: { ...blankAD("demo-206").source, number: "2026-" + id },
    emergency: false,
    status: "Final",
    reviewReason: "",
    ...patch,
  });
  const at = (candidates: FaaCandidate[]) =>
    computeAlerts(
      {
        ...fleet(),
        faaMonitors: [
          {
            aircraftUuid: "demo-206",
            enabled: true,
            terms: [],
            error: "",
            runId: "",
            candidates,
          },
        ],
      },
      today,
    );
  it("summarizes unreviewed documents per aircraft and re-fires when they change", () => {
    expect(at([candidate("a", { reviewReason: "Not applicable" })])).toEqual(
      [],
    );
    const first = at([candidate("a"), candidate("b")]);
    expect(first).toMatchObject([
      {
        kind: "faa-ad-review",
        severity: "info",
        link: "/airworthiness",
      },
    ]);
    expect(first[0].title).toContain("2 new or changed");
    expect(at([candidate("b"), candidate("a")])[0].key).toBe(first[0].key);
    expect(
      at([candidate("a"), candidate("b", { modified: "2026-10-02" })])[0].key,
    ).not.toBe(first[0].key);
    expect(at([candidate("a", { emergency: true })])[0].severity).toBe(
      "danger",
    );
  });
});

describe("permission filtering", () => {
  it("only returns alerts for aircraft the user can read", () => {
    const s = demoSnapshot();
    const pilot = { ...s.members[1], activeProgramUuid: "demo-program" };
    const limited: Snapshot = {
      ...s,
      user: pilot,
      groups: [{ ...s.groups[0], aircraftIds: ["demo-182"] }],
      inspections: [
        {
          uuid: "a",
          aircraftUuid: "demo-206",
          reference: "Annual",
          description: "",
          dueDate: plus(-1),
        },
        {
          uuid: "b",
          aircraftUuid: "demo-182",
          reference: "Annual",
          description: "",
          dueDate: plus(-1),
        },
      ],
    };
    expect(computeAlerts(limited, today).map((a) => a.entityUuid)).toEqual([
      "b",
    ]);
    expect(
      computeAlerts({ ...limited, user: { ...pilot, active: false } }, today),
    ).toEqual([]);
  });
});

// A member of the demo program: with `permissions` on every aircraft, or
// administering the program when `programAdmin`.
function asMember(
  s: Snapshot,
  permissions: Permission[],
  programAdmin = false,
): Snapshot {
  return {
    ...s,
    user: {
      ...s.members[1],
      id: "viewer",
      groupIds: ["viewers"],
      activeProgramUuid: "demo-program",
    },
    groups: [
      {
        id: "viewers",
        name: "Viewers",
        programUuid: "demo-program",
        aircraftIds: [],
        permissions: ["read", ...permissions],
        programAdmin,
      },
    ],
  };
}

describe("low-stock alerts", () => {
  const lot = (quantity: number, minimum = 2, uuid = "lot"): Stock => ({
    kind: "stock",
    uuid,
    version: 1,
    partNumber: "CH48110-1",
    description: "Oil filter",
    alternates: "",
    category: "part",
    condition: "new",
    locationUuid: "shelf",
    quantity,
    minimum,
  });
  const withLots = (...lots: Stock[]): Snapshot => ({
    ...fleet(),
    management: lots,
  });
  const stockAlerts = (s: Snapshot) =>
    computeAlerts(s, today).filter((a) => a.kind === "low-stock");

  it("alerts at and below the minimum, not above it", () => {
    expect(stockAlerts(withLots(lot(3)))).toEqual([]);
    expect(stockAlerts(withLots(lot(2)))).toEqual([
      {
        key: "low-stock|lot",
        kind: "low-stock",
        severity: "warning",
        title: "Oil filter needs replenishment",
        detail: "P/N CH48110-1 · 2 on hand, minimum 2",
        entityUuid: "lot",
        link: "/inventory",
      },
    ]);
    expect(stockAlerts(withLots(lot(1)))).toHaveLength(1);
    expect(stockAlerts(withLots(lot(0)))).toHaveLength(1);
  });
  it("keys the alert by the lot alone, so a count that moves while low is not a new alert", () => {
    const key = (q: number) => stockAlerts(withLots(lot(q)))[0].key;
    expect(key(1)).toBe(key(2));
    expect(key(0)).toBe(key(2));
  });
  it("raises one alert per lot", () => {
    const alerts = stockAlerts(withLots(lot(0), lot(1, 2, "lot-2"), lot(5)));
    expect(alerts.map((a) => a.entityUuid).sort()).toEqual(["lot", "lot-2"]);
  });
  // Characterizes current behaviour: the alert follows needsReorder, as the
  // Inventory screen's "at or below reorder" count does, so a lot with a zero
  // minimum alerts only once it is empty.
  it("alerts a lot with a zero minimum only when none is on hand", () => {
    expect(stockAlerts(withLots(lot(1, 0)))).toEqual([]);
    expect(stockAlerts(withLots(lot(0, 0)))).toHaveLength(1);
  });
  it("clears once the stock is restored or the lot is removed", () => {
    expect(stockAlerts(withLots(lot(1)))).toHaveLength(1);
    expect(stockAlerts(withLots(lot(3)))).toEqual([]);
    expect(stockAlerts(withLots())).toEqual([]);
  });
  it("is for administrators only, though a mechanic can open the inventory screen", () => {
    const s = withLots(lot(1));
    const pilot = asMember(s, ["flight"]);
    expect(stockAlerts(pilot)).toEqual([]);
    // ADR-0029: maintenance permission opens the inventory, not the
    // restocking decision the alert asks for.
    const mechanic = asMember(s, ["maintenance"]);
    expect(menuPaths(mechanic)).toContain("/inventory");
    expect(stockAlerts(mechanic)).toEqual([]);
    const admin = asMember(s, [], true);
    expect(menuPaths(admin)).toContain("/inventory");
    expect(stockAlerts(admin)).toHaveLength(1);
  });
  it("leaves out another program's stock once the workspace is scoped", () => {
    const shelf = (uuid: string, programUuid: string) => ({
      kind: "location" as const,
      uuid,
      version: 1,
      programUuid,
      name: uuid,
      address: "",
      contact: "",
    });
    const s = asMember(
      {
        ...fleet(),
        programs: [
          ...(fleet().programs ?? []),
          { ...fleet().programs![0], uuid: "other-program", name: "Other" },
        ],
        management: [
          shelf("shelf", "demo-program"),
          shelf("far-shelf", "other-program"),
          lot(0),
          { ...lot(0, 2, "far-lot"), locationUuid: "far-shelf" },
        ],
      },
      [],
      true,
    );
    expect(stockAlerts(scopedSnapshot(s)).map((a) => a.entityUuid)).toEqual([
      "lot",
    ]);
  });
  it("is not urgent: it waits for the daily digest", () => {
    expect(URGENT_ALERT_KINDS).not.toContain("low-stock");
  });
});

describe("grounding override alerts", () => {
  const AT = Date.parse(today) + 15 * 3_600_000;
  const overridden = (by: string, aircraftUuid = "demo-206"): Flight => ({
    uuid: "f-override",
    aircraftUuid,
    authorId: by,
    pilotId: by,
    submittedAt: AT,
    status: "accepted",
    startTime: new Date(AT).toISOString(),
    landings: 1,
    cycles: 1,
    origin: "AAA",
    destination: "BBB",
    operation: "Mission",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
    dispatchOverride: {
      by,
      name: "Jordan Lee",
      reason: "Inspected the alternator myself",
      at: AT,
      items: [
        {
          kind: "discrepancy",
          label: "Open discrepancy: Alternator inoperative",
          entityUuid: "d1",
        },
      ],
    },
  });
  const withFlight = (f: Flight, s = fleet()): Snapshot => ({
    ...s,
    flights: [f],
  });
  const overrideAlerts = (s: Snapshot, day = today) =>
    computeAlerts(s, day).filter((a) => a.kind === "grounding-override");

  it("tells an administrator who overrode, why, and what was grounding", () => {
    expect(overrideAlerts(withFlight(overridden("demo-pilot")))).toEqual([
      {
        key: "grounding-override|f-override",
        kind: "grounding-override",
        severity: "info",
        title: "N206DF grounding overridden by Jordan Lee",
        detail:
          "Inspected the alternator myself · Open discrepancy: Alternator inoperative",
        aircraftUuid: "demo-206",
        entityUuid: "f-override",
        link: "/flights",
      },
    ]);
  });
  it("reaches maintenance and program administrators, not flight-only pilots", () => {
    const s = withFlight(overridden("demo-pilot"));
    expect(overrideAlerts(asMember(s, ["maintenance"]))).toHaveLength(1);
    expect(overrideAlerts(asMember(s, [], true))).toHaveLength(1);
    expect(overrideAlerts(asMember(s, ["flight", "discrepancy"]))).toEqual([]);
  });
  it("lists one alert for a member who is both administrator and maintenance", () => {
    const s = asMember(withFlight(overridden("demo-pilot")), ["maintenance"]);
    s.groups = [
      ...s.groups,
      { ...s.groups[0], id: "admins", programAdmin: true },
    ];
    s.user = { ...s.user, groupIds: ["viewers", "admins"] };
    expect(overrideAlerts(s)).toHaveLength(1);
  });
  it("leaves out maintenance on another aircraft only", () => {
    const s = asMember(withFlight(overridden("demo-pilot")), ["maintenance"]);
    s.groups = [{ ...s.groups[0], aircraftIds: ["demo-208"] }];
    expect(overrideAlerts(s)).toEqual([]);
  });
  it("leaves out maintenance held in another program", () => {
    const s = asMember(withFlight(overridden("demo-pilot")), ["maintenance"]);
    s.groups = [{ ...s.groups[0], programUuid: "other-program" }];
    expect(overrideAlerts(s)).toEqual([]);
  });
  it("tells an administrator nothing of another program's or an unknown aircraft's flight in an unnarrowed snapshot", () => {
    const s = asMember(
      withFlight(overridden("demo-pilot", "other-206")),
      [],
      true,
    );
    s.aircraft = [
      ...s.aircraft,
      { ...s.aircraft[0], uuid: "other-206", programUuid: "other-program" },
    ];
    expect(overrideAlerts(s)).toEqual([]);
    s.flights = [overridden("demo-pilot", "unknown-aircraft")];
    expect(overrideAlerts(s)).toEqual([]);
  });
  it("leaves out the person who overrode", () => {
    const s = asMember(withFlight(overridden("viewer")), ["maintenance"]);
    expect(overrideAlerts(s)).toEqual([]);
  });
  it("names an override recorded before the items were kept by its reason", () => {
    const f = overridden("demo-pilot");
    delete f.dispatchOverride!.items;
    expect(overrideAlerts(withFlight(f))[0].detail).toBe(
      "Inspected the alternator myself",
    );
  });
  it("keeps one key per flight and ends after the alert window", () => {
    const s = withFlight(overridden("demo-pilot"));
    expect(overrideAlerts(s, plus(1))[0].key).toBe(overrideAlerts(s)[0].key);
    expect(overrideAlerts(s, plus(7))).toHaveLength(1);
    expect(overrideAlerts(s, plus(8))).toEqual([]);
  });
  it("is not urgent: it waits for the daily digest", () => {
    expect(URGENT_ALERT_KINDS).not.toContain("grounding-override");
  });
});

describe("ordering", () => {
  it("lists action required first, then by due date with undated last, then by title", () => {
    const inspection = (uuid: string, reference: string, dueDate: string) => ({
      uuid,
      aircraftUuid: "demo-206",
      reference,
      description: "",
      dueDate,
    });
    const alerts = allAlerts(
      {
        ...fleet(),
        inspections: [
          inspection("soon", "Pitot", plus(10)),
          inspection("late", "Transponder", plus(-1)),
          inspection("later", "Annual", plus(-1)),
          inspection("latest", "ELT", plus(-5)),
        ],
      },
      today,
    );
    expect(alerts.map((a) => [a.severity, a.entityUuid])).toEqual([
      ["danger", "latest"],
      ["danger", "later"],
      ["danger", "late"],
      ["danger", "demo-206"],
      ["warning", "soon"],
    ]);
  });
});

describe("email preference", () => {
  const groups = [
    {
      id: "admins",
      programUuid: "p",
      programAdmin: true,
      name: "Admins",
      aircraftIds: [],
      permissions: ["read" as const],
    },
    {
      id: "pilots",
      programUuid: "p",
      name: "Pilots",
      aircraftIds: [],
      permissions: ["read" as const],
    },
  ];
  it("defaults on for program administrators and honours an explicit choice", () => {
    expect(wantsAlertEmails({ groupIds: ["admins"] }, groups, "p")).toBe(true);
    expect(wantsAlertEmails({ groupIds: ["admins"] }, groups, "q")).toBe(false);
    expect(wantsAlertEmails({ groupIds: ["pilots"] }, groups, "p")).toBe(false);
    expect(
      wantsAlertEmails(
        { groupIds: ["pilots"], emailAlerts: true },
        groups,
        "p",
      ),
    ).toBe(true);
    expect(
      wantsAlertEmails(
        { groupIds: ["admins"], emailAlerts: false },
        groups,
        "p",
      ),
    ).toBe(false);
  });
  it("does not default on for an administrator group without read access", () => {
    const noRead = [{ ...groups[0], permissions: [] }];
    expect(wantsAlertEmails({ groupIds: ["admins"] }, noRead, "p")).toBe(false);
  });
  it("sends urgent alerts to administrators and maintenance members by default", () => {
    const maintenance = {
      id: "mx",
      name: "Maintenance",
      programUuid: "p",
      aircraftIds: [],
      permissions: ["read", "maintenance"] as const,
    };
    const all = [
      ...groups,
      { ...maintenance, permissions: [...maintenance.permissions] },
    ];
    expect(wantsUrgentAlertEmails({ groupIds: ["admins"] }, all, "p")).toBe(
      true,
    );
    expect(wantsUrgentAlertEmails({ groupIds: ["mx"] }, all, "p")).toBe(true);
    expect(wantsUrgentAlertEmails({ groupIds: ["pilots"] }, all, "p")).toBe(
      false,
    );
    expect(wantsUrgentAlertEmails({ groupIds: ["mx"] }, all, "q")).toBe(false);
    expect(
      wantsUrgentAlertEmails(
        { groupIds: ["mx"], urgentAlertEmails: false },
        all,
        "p",
      ),
    ).toBe(false);
    expect(
      wantsUrgentAlertEmails(
        { groupIds: ["pilots"], urgentAlertEmails: true },
        all,
        "p",
      ),
    ).toBe(true);
  });
});

describe("expiring-date alerts", () => {
  const date = (patch: Partial<ExpiringItem> = {}): ExpiringItem => ({
    uuid: "11111111-1111-4111-8111-111111111111",
    programUuid: "demo-program",
    kind: "insurance",
    label: "Hull policy",
    expiresOn: plus(10),
    warnDays: 60,
    version: 1,
    ...patch,
  });
  const alertsFor = (s: Snapshot, items: ExpiringItem[]) =>
    allAlerts({ ...s, expiringItems: items }, today).filter(
      (a) => a.kind === "date-expiring" || a.kind === "date-expired",
    );
  it("warns from warnDays before, marks the day after as expired, and keys on the date", () => {
    const [soon] = alertsFor(fleet(), [date({ aircraftUuid: "demo-206" })]);
    expect(soon).toMatchObject({
      kind: "date-expiring",
      severity: "warning",
      title: `Hull policy expires on ${plus(10)}`,
      detail: "Insurance · N206DF · 10 days remaining.",
      aircraftUuid: "demo-206",
      dueDate: plus(10),
      link: "/settings",
      key: `date-expiring|11111111-1111-4111-8111-111111111111|${plus(10)}`,
    });
    expect(alertsFor(fleet(), [date({ expiresOn: plus(61) })])).toEqual([]);
    expect(alertsFor(fleet(), [date({ expiresOn: plus(60) })])).toHaveLength(1);
    const [expired] = alertsFor(fleet(), [date({ expiresOn: plus(-1) })]);
    expect(expired).toMatchObject({
      kind: "date-expired",
      severity: "danger",
      title: `Hull policy expired on ${plus(-1)}`,
      detail:
        "Insurance · Renew it, then record the new date under Expiring dates in Settings.",
    });
    expect(
      alertsFor(fleet(), [date({ archived: true, expiresOn: plus(-1) })]),
    ).toEqual([]);
  });
  it("shows system-wide dates and the FAA key only to system administrators", () => {
    const system = date({
      programUuid: undefined,
      kind: "secret",
      label: "Entra secret",
    });
    const s = {
      ...fleet(),
      faaCredential: { configured: true, expiresOn: plus(5), version: 1 },
    };
    expect(alertsFor(s, [system]).map((a) => a.title)).toEqual([
      `FAA DRS API key expires on ${plus(5)}`,
      `Entra secret expires on ${plus(10)}`,
    ]);
    const member = {
      ...s,
      user: { ...s.user, isAdmin: false, groupIds: ["demo-pilots"] },
    };
    expect(alertsFor(member, [system, date()])).toEqual([]);
  });
  it("lists only the deployment's dates as a system administrator's own alerts, most urgent first", () => {
    const s = {
      ...fleet(),
      faaCredential: { configured: true, expiresOn: plus(5), version: 1 },
      expiringItems: [
        date(),
        date({
          uuid: "22222222-2222-4222-8222-222222222222",
          programUuid: undefined,
          kind: "secret",
          label: "Entra secret",
          expiresOn: plus(-1),
        }),
      ],
    };
    expect(systemDateAlerts(s, today).map((a) => a.title)).toEqual([
      `Entra secret expired on ${plus(-1)}`,
      `FAA DRS API key expires on ${plus(5)}`,
    ]);
    const member = { ...s, user: { ...s.user, isAdmin: false } };
    expect(systemDateAlerts(member, today)).toEqual([]);
    const inactive = { ...s, user: { ...s.user, active: false } };
    expect(systemDateAlerts(inactive, today)).toEqual([]);
  });
});

describe("urgent alerts", () => {
  it("are the grounded, overdue, past-due, expired and report-backlog kinds", () => {
    expect([...URGENT_ALERT_KINDS].sort()).toEqual([
      "ad-overdue",
      "aircraft-grounded",
      "component-past-due",
      "date-expired",
      "inspection-overdue",
      "report-backlog",
    ]);
    const { s } = dueFleet();
    const all = allAlerts(s, DUE_FLEET_TODAY);
    const urgent = urgentAlerts(all);
    expect(urgent.length).toBeGreaterThan(0);
    expect(urgent.every((a) => a.severity === "danger")).toBe(true);
    expect(urgent.map((a) => a.key)).toEqual(
      all.filter((a) => URGENT_ALERT_KINDS.includes(a.kind)).map((a) => a.key),
    );
    expect(urgentAlerts(all.filter((a) => a.severity !== "danger"))).toEqual(
      [],
    );
  });
});

describe("digest email", () => {
  const alert = (n: number): Alert => ({
    key: "k" + n,
    kind: "inspection-overdue",
    severity: "danger",
    title: `Inspection <b>${n}</b> & "more"`,
    detail: "N1 · <script>",
    entityUuid: "e" + n,
    link: "/inspections",
  });
  it("escapes text, links to the app and caps the list", () => {
    const alerts = Array.from({ length: DIGEST_LIMIT + 3 }, (_, i) => alert(i));
    const email = digestEmail(alerts, {
      programName: "Ops\r\nBcc: x",
      siteUrl: "https://app.example.test/",
      judged: { date: "2026-12-01", zone: "UTC" },
    });
    expect(email.shown).toHaveLength(DIGEST_LIMIT);
    expect(email.subject).toBe(
      `Ops Bcc: x: ${DIGEST_LIMIT + 3} maintenance alerts`,
    );
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain(
      "Inspection &lt;b&gt;0&lt;/b&gt; &amp; &quot;more&quot;",
    );
    expect(email.html).toContain('href="https://app.example.test/inspections"');
    expect(email.html).toContain("and 3 more");
    expect(email.text).toContain("and 3 more");
    expect(email.text).toContain("https://app.example.test/inspections");
  });
  it("omits links when the site URL is not http(s)", () => {
    const email = digestEmail([alert(1)], {
      programName: "Ops",
      siteUrl: "javascript:alert(1)",
      judged: { date: "2026-12-01", zone: "UTC" },
    });
    expect(email.html).not.toContain("href");
    expect(email.subject).toBe("Ops: 1 maintenance alert");
  });
});

describe("grounded aircraft alerts", () => {
  it("adds one summary alert per grounded aircraft that changes with its reasons", () => {
    const grounded = (dueDate: string, reference = "Annual") =>
      allAlerts(
        {
          ...fleet(),
          inspections: [
            {
              uuid: "insp",
              aircraftUuid: "demo-206",
              reference,
              description: "Calendar inspection",
              intervalValue: 12,
              intervalUnit: "MONTHS",
              lastDate: "2025-01-01",
              dueDate,
              warningDays: 30,
              warningHours: 10,
              warningCycles: 0,
              trackingType: "calendar",
              archived: false,
            } as Snapshot["inspections"][number],
          ],
        },
        today,
      ).filter((a) => a.kind === "aircraft-grounded");
    expect(grounded(plus(60))).toEqual([]);
    const [alert] = grounded(plus(-1));
    expect(alert).toMatchObject({
      severity: "danger",
      title: "N206DF is grounded",
      aircraftUuid: "demo-206",
      link: "/",
    });
    expect(grounded(plus(-1))[0].key).toBe(alert.key);
  });
});

describe("on the due fleet", () => {
  // Characterizes current behaviour: an AD marked not applicable but awaiting
  // review still alerts, and an AD on a removed component does not.
  it("alerts in severity, due date and title order, with stable keys", () => {
    const { s } = dueFleet();
    expect(
      allAlerts(s, DUE_FLEET_TODAY).map((x) =>
        [x.severity, x.entityUuid, x.title, x.detail, x.dueDate, x.key].join(
          " | ",
        ),
      ),
    ).toStrictEqual(DUE_FLEET_ALERTS);
  });

  it("asks for review of an AD limit an aircraft without a meter reading cannot judge, and alerts its passed due dates", () => {
    const { s, c } = dueFleet();
    withoutMeterReading(s, c);
    const onC = allAlerts(s, DUE_FLEET_TODAY).filter(
      (x) => x.aircraftUuid === c.uuid,
    );
    // The calendar-only inspection alerts although the meter is unread.
    expect(onC.map((x) => `${x.kind} ${x.title}`)).toStrictEqual([
      "ad-overdue AD AD-UNREAD-LATE overdue",
      "inspection-overdue Inspection overdue: i-calendar-unread",
      "aircraft-grounded N182DF is grounded",
      "ad-review AD AD-UNREAD: Counter unavailable",
    ]);
  });
});

const DUE_FLEET_ALERTS = [
  "danger | ad-b | AD AD-B overdue | N208DF · Inspect · due 2020-01-01 | 2020-01-01 | ad-overdue|ad-b|ad-b/monthly-2020-01-01|2020-01-01|||",
  "danger | ad-na-review | AD AD-NA-REVIEW overdue | N206DF · Inspect · due 2020-01-01 | 2020-01-01 | ad-overdue|ad-na-review|ad-na-review/monthly-2020-01-01|2020-01-01|||",
  "danger | ad-overdue | AD AD-OVERDUE overdue | N206DF · Inspect · due 2020-01-01 | 2020-01-01 | ad-overdue|ad-overdue|ad-overdue/monthly-2020-01-01|2020-01-01|||",
  "danger | i-other | Inspection overdue: i-other | N208DF · i-other description · due 2026-01-01 | 2026-01-01 | inspection-overdue|i-other|2026-01-01|||",
  "danger | i-late | Inspection overdue: i-late | N206DF · i-late description · due 2026-10-01 | 2026-10-01 | inspection-overdue|i-late|2026-10-01|||",
  "danger | r-b | Component due now: Type b-pump | N208DF · P/N PN-b-pump S/N SN-b-pump · Life Limits: r-b limit |  | component-past-due|r-b||360000||",
  "danger | r-now | Component due now: Type pump | N206DF · P/N PN-pump S/N SN-pump · Life Limits: r-now limit |  | component-past-due|r-now||360000||",
  "danger | i-zero | Inspection overdue: i-zero | N206DF · i-zero description · 0 h remaining |  | inspection-overdue|i-zero||8428320||",
  "danger | demo-206 | N206DF is grounded | i-late overdue; i-zero overdue; Type pump S/N SN-pump: r-now limit due now and 1 more |  | aircraft-grounded|demo-206|ccc3e606",
  "danger | demo-208 | N208DF is grounded | i-other overdue; Type b-pump S/N SN-b-pump: r-b limit due now; AD AD-B overdue |  | aircraft-grounded|demo-208|1d9eefcc",
  "warning | r-today | Component due soon: Type pump | N206DF · P/N PN-pump S/N SN-pump · Life Limits: r-today limit · due 2026-10-30 | 2026-10-30 | component-due-soon|r-today|2026-10-30|||",
  "warning | i-today | Inspection due soon: i-today | N206DF · i-today description · due 2026-10-30 | 2026-10-30 | inspection-due-soon|i-today|2026-10-30|||",
  "warning | ad-soon | AD AD-SOON due soon | N206DF · Inspect · due at 2351.2 h |  | ad-due-soon|ad-soon|ad-soon/hourly-2351.2||2351.2||",
  "warning | i-cycles | Inspection due soon: i-cycles | N206DF · i-cycles description · 5 cycles remaining |  | inspection-due-soon|i-cycles|||1899|",
  "info | ad-counter | AD AD-COUNTER: Counter unavailable | N206DF · Subject |  | ad-review|ad-counter|Counter unavailable",
  "info | ad-review | AD AD-REVIEW: Needs review | N206DF · Subject |  | ad-review|ad-review|Needs review",
  "info | ad-unset | AD AD-UNSET: Due not set | N206DF · Subject |  | ad-review|ad-unset|Due not set",
];
