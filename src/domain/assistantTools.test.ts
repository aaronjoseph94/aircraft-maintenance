/**
 * Responsibility: Pins the read tools Ask AI and MCP share: their fixed list
 *   and input schemas, the refusals and their wording, the fields each tool
 *   returns, the list, text and result limits, the help search, and that no
 *   tool changes the snapshot it reads or returns a member record, a
 *   location's contact fields, a vendor, a cost, a change-log row or a
 *   tracking position.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/assistantTools.ts, helpSections.ts,
 *   workOrders.ts, tests/fixtures (dueFleet, requiredParts, workOrders).
 */
import { describe, expect, it } from "vitest";
import { DUE_FLEET_TODAY, dueFleet } from "../../tests/fixtures/dueFleet";
import { partsFixture } from "../../tests/fixtures/requiredParts";
import { workOrderCommand } from "../../tests/fixtures/workOrders";
import {
  MAX_TOOL_RESULT_CHARS,
  TOOL_LIST_LIMIT,
  TOOL_TEXT_LIMIT,
  assistantToolSpecs,
  clipToolResult,
  runAssistantTool,
  type AssistantViewer,
} from "./assistantTools";
import { GLOSSARY } from "./glossaryTerms";
import { HELP_SECTIONS } from "./helpSections";
import type { Snapshot } from "./model";
import { saveWorkOrder } from "./workOrders";

const TOOL_NAMES = [
  "search_help",
  "list_aircraft",
  "get_aircraft_status",
  "list_due_items",
  "search_records",
  "get_work_order",
  "list_stock",
];
const INVALID_INPUT =
  "Invalid input: a field is missing, unknown, out of range or of the wrong type.";
const NO_AIRCRAFT = "No aircraft with that registration in your workspace.";
const NO_WORK_ORDER = "No work order with that number in your workspace.";
// The limits the tool descriptions and the ADR state, written out here so a
// changed constant fails a test.
const LIST_MAX = 25;
const TEXT_MAX = 280;
const HELP_SECTIONS_MAX = 4;
const HELP_TEXT_MAX = 1500;
const GLOSSARY_MAX = 5;
const LONG_TEXT = "x".repeat(5000);
// Built from parts so this file never holds the name it searches for.
const UPSTREAM_NAME = new RegExp(["angel", "one"].join(" ?"), "i");
const EXTRA_ROWS = 5;
// What each tool may carry, by name: p-7's ADR lists these fields.
const INPUT_FIELDS: Record<string, string[]> = {
  search_help: ["query"],
  list_aircraft: [],
  get_aircraft_status: ["registration"],
  list_due_items: ["level", "registration"],
  search_records: ["kinds", "query"],
  get_work_order: ["number"],
  list_stock: ["lowOnly", "query"],
};

const viewer = (snapshot: Snapshot): AssistantViewer => ({
  snapshot,
  today: DUE_FLEET_TODAY,
});

function output(v: AssistantViewer, name: string, input: unknown) {
  const result = runAssistantTool(v, name, input);
  if (!result.ok) throw new Error(`${name} refused: ${result.error}`);
  return result.output as Record<string, unknown>;
}

function refusal(v: AssistantViewer, name: string, input: unknown) {
  const result = runAssistantTool(v, name, input);
  if (result.ok) throw new Error(`${name} answered: ${JSON.stringify(result)}`);
  return result.error;
}

function keysOf(value: unknown) {
  return Object.keys(value as object).sort();
}

function withWorkOrder(s: Snapshot, number: string) {
  const command = workOrderCommand();
  command.fields.number = number;
  s.workOrders = [saveWorkOrder(s, command)];
  return s;
}

// The fleet with its inventory, one work order and a problem report.
function fullWorld() {
  const { s } = dueFleet();
  s.management = [...(s.management ?? []), ...partsFixture().management!];
  s.discrepancies = partsFixture().discrepancies;
  return withWorkOrder(s, "WO-T-1");
}

function stringsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap(stringsOf);
}

describe("assistantToolSpecs", () => {
  it("lists the read tools in a fixed order with object schemas", () => {
    const specs = assistantToolSpecs();
    expect(specs.map((s) => s.name)).toEqual(TOOL_NAMES);
    for (const spec of specs) {
      expect(spec.inputSchema).toMatchObject({ type: "object" });
      expect(spec.inputSchema).not.toHaveProperty("$schema");
      expect(spec.description.length).toBeGreaterThan(20);
    }
  });

  it("takes no program, user, role or record id as input", () => {
    for (const spec of assistantToolSpecs()) {
      const properties = (spec.inputSchema as { properties: object })
        .properties;
      expect(keysOf(properties)).toEqual(INPUT_FIELDS[spec.name]);
      expect(spec.inputSchema).toMatchObject({ additionalProperties: false });
    }
  });

  it("describes the user guide search in neutral words", () => {
    const [help] = assistantToolSpecs();
    expect(help.description).toBe(
      "Search the app's user guide for how to do something.",
    );
    const text = JSON.stringify(assistantToolSpecs());
    expect(text).not.toMatch(UPSTREAM_NAME);
  });
});

describe("runAssistantTool refusals", () => {
  const v = viewer(partsFixture());

  it("refuses an unknown tool by name, cutting a long name", () => {
    expect(runAssistantTool(v, "delete_aircraft", {})).toEqual({
      ok: false,
      error: "Unknown tool: delete_aircraft.",
    });
    const error = refusal(v, "x".repeat(500), {});
    expect(error).toBe(`Unknown tool: ${"x".repeat(63)}….`);
  });

  it("refuses an input key a tool does not take, whichever the tool", () => {
    const valid: Record<string, object> = {
      search_help: { query: "defer" },
      get_aircraft_status: { registration: "N206DF" },
      search_records: { query: "filter" },
      get_work_order: { number: "WO-T-1" },
    };
    for (const name of TOOL_NAMES) {
      const input = { ...valid[name], programUuid: "other" };
      expect(refusal(v, name, input)).toBe(INVALID_INPUT);
    }
  });

  it("refuses an input that is missing, out of range or of the wrong type", () => {
    for (const [name, input] of [
      ["get_work_order", { number: 5 }],
      ["list_stock", { lowOnly: "yes" }],
      ["get_aircraft_status", {}],
      ["search_help", { query: "x" }],
      ["search_records", { query: "oil", kinds: ["nope"] }],
    ] as const)
      expect(refusal(v, name, input)).toBe(INVALID_INPUT);
  });

  it("refuses an input that is not an object", () => {
    for (const input of [null, "N206DF", 7, ["N206DF"]])
      expect(refusal(v, "get_aircraft_status", input)).toBe(INVALID_INPUT);
  });

  it("repeats nothing the caller sent, a key or a value", () => {
    const hostile = "<script>alert(1)</script>/etc/passwd";
    const errors = [
      refusal(v, "list_aircraft", { [hostile]: 1 }),
      refusal(v, "list_aircraft", { [LONG_TEXT]: 1 }),
      refusal(v, "get_work_order", { number: 5, extra: LONG_TEXT }),
      refusal(v, "get_aircraft_status", { registration: hostile.repeat(20) }),
    ];
    for (const error of errors) expect(error).toBe(INVALID_INPUT);
    expect(errors.join("")).not.toMatch(/script|passwd|xxxxx/);
  });
});

describe("a record the viewer does not hold", () => {
  it("is answered as if it did not exist, whatever the reason", () => {
    const s = withWorkOrder(partsFixture(), "WO-T-1");
    const v = viewer(s);
    for (const registration of ["N999X", "N900OP", " n999x "])
      expect(refusal(v, "get_aircraft_status", { registration })).toBe(
        NO_AIRCRAFT,
      );
    expect(refusal(v, "list_due_items", { registration: "N900OP" })).toBe(
      NO_AIRCRAFT,
    );
    for (const number of ["WO-NONE", "B-WO-1", " wo-none "])
      expect(refusal(v, "get_work_order", { number })).toBe(NO_WORK_ORDER);
  });
});

describe("the tools never write", () => {
  it("change nothing in the snapshot they read", () => {
    const s = fullWorld();
    const before = structuredClone(s);
    const v = viewer(deepFreeze(s));
    const inputs: Record<string, unknown> = {
      search_help: { query: "how do I defer a problem report" },
      get_aircraft_status: { registration: "n206df" },
      search_records: { query: "pump" },
      get_work_order: { number: "WO-T-1" },
    };
    for (const name of TOOL_NAMES)
      runAssistantTool(v, name, inputs[name] ?? {});
    expect(s).toEqual(before);
  });
});

describe("search_help", () => {
  const v = viewer(partsFixture());

  it("returns user guide sections and glossary terms", () => {
    const help = output(v, "search_help", { query: "work order" });
    const sections = help.sections as { link: string }[];
    expect(sections.length).toBeGreaterThan(0);
    expect(sections[0].link).toMatch(/^docs\/wiki\/[\w-]+\.md#[\w-]+$/);
    expect(help.glossary).toEqual(
      expect.arrayContaining([expect.objectContaining({ term: "Work order" })]),
    );
  });

  it("returns at most four sections of 1,500 characters, from the guide only", () => {
    const help = output(v, "search_help", { query: "aircraft flight" });
    const sections = help.sections as {
      page: string;
      heading: string;
      text: string;
    }[];
    expect(sections).toHaveLength(HELP_SECTIONS_MAX);
    for (const section of sections) {
      expect(section.text.length).toBeLessThanOrEqual(HELP_TEXT_MAX);
      const source = HELP_SECTIONS.find(
        (h) => h.page === section.page && h.heading === section.heading,
      );
      expect(source).toBeDefined();
      expect(source!.text.startsWith(section.text.replace(/…$/, ""))).toBe(
        true,
      );
    }
    expect((help.glossary as object[]).length).toBeLessThanOrEqual(
      GLOSSARY_MAX,
    );
  });

  it("clips a section longer than 1,500 characters and says so with an ellipsis", () => {
    const longest = Math.max(...HELP_SECTIONS.map((h) => h.text.length));
    expect(longest).toBeGreaterThan(HELP_TEXT_MAX);
    const help = output(v, "search_help", { query: "defer problem report" });
    const lengths = (help.sections as { text: string }[]).map(
      (s) => s.text.length,
    );
    expect(Math.max(...lengths)).toBe(HELP_TEXT_MAX);
  });

  it("names a short term only as a whole word", () => {
    const terms = (query: string) =>
      (output(v, "search_help", { query }).glossary as { term: string }[]).map(
        (e) => e.term,
      );
    expect(terms("when is an AD due")[0]).toBe("AD");
    expect(terms("read the header")).not.toContain("AD");
  });

  it("answers the same whatever the snapshot holds", () => {
    const query = "how do I defer a problem report";
    expect(output(viewer(dueFleet().s), "search_help", { query })).toEqual(
      output(v, "search_help", { query }),
    );
  });
});

describe("the records date", () => {
  // The domain reads no clock: the viewer's date decides what is overdue, due
  // soon and OK to fly, and the real date here is long past all three.
  const DAY_BEFORE = "2026-10-29";
  const DAY_AFTER = "2026-10-31";

  // N206DF holds one inspection, due on the fleet's date, and nothing else.
  function dueToday(today: string): AssistantViewer {
    const { s, a } = dueFleet();
    s.management = [];
    s.airworthiness = [];
    s.discrepancies = [];
    s.inspections = [
      {
        uuid: "only",
        aircraftUuid: a.uuid,
        reference: "ONLY",
        description: "due on the fleet's date",
        dueDate: DUE_FLEET_TODAY,
      },
    ];
    return { snapshot: s, today };
  }

  function dueRow(today: string) {
    const due = output(dueToday(today), "list_due_items", {
      registration: "N206DF",
    });
    return (due.items as { level: string; daysRemaining: number }[])[0];
  }

  it("counts the days to a due date from the viewer's date", () => {
    expect(dueRow(DAY_BEFORE)).toMatchObject({
      level: "due-soon",
      daysRemaining: 1,
    });
    expect(dueRow(DUE_FLEET_TODAY)).toMatchObject({
      level: "due-soon",
      daysRemaining: 0,
    });
    expect(dueRow(DAY_AFTER)).toMatchObject({
      level: "overdue",
      daysRemaining: -1,
    });
  });

  it("turns an aircraft from OK to fly to grounded when its due date passes", () => {
    const verdict = (today: string) => {
      const v = dueToday(today);
      const status = output(v, "get_aircraft_status", {
        registration: "N206DF",
      });
      const rows = output(v, "list_aircraft", {}).aircraft as {
        registration: string;
        okToFly: boolean;
      }[];
      const row = rows.find((r) => r.registration === "N206DF");
      return [status.status === "Grounded", status.okToFly, row!.okToFly];
    };
    expect(verdict(DUE_FLEET_TODAY)).toEqual([false, true, true]);
    expect(verdict(DAY_AFTER)).toEqual([true, false, false]);
  });
});

describe("the reason and glossary limits", () => {
  const LIST_REASONS_MAX = 3;
  const STATUS_REASONS_MAX = 10;
  const GLOSSARY_NAMED = 6;

  // Each overdue inspection is one reason, and an aircraft that holds an
  // inspection no longer reports its setup gaps, so the count is the argument.
  function withReasons(reasons: number) {
    const { s, a } = dueFleet();
    s.management = [];
    s.airworthiness = [];
    s.discrepancies = [];
    s.inspections = Array.from({ length: reasons }, (_, i) => ({
      uuid: `late-${i}`,
      aircraftUuid: a.uuid,
      reference: `LATE-${i}`,
      description: "late",
      dueDate: "2020-01-01",
    }));
    return viewer(s);
  }

  it("lists at most three reasons for an aircraft in the fleet list", () => {
    for (const reasons of [LIST_REASONS_MAX, LIST_REASONS_MAX + 1]) {
      const rows = output(withReasons(reasons), "list_aircraft", {})
        .aircraft as { registration: string; reasons: string[] }[];
      const row = rows.find((r) => r.registration === "N206DF");
      expect(row!.reasons).toHaveLength(LIST_REASONS_MAX);
    }
  });

  it("lists at most ten reasons for one aircraft's status", () => {
    for (const reasons of [STATUS_REASONS_MAX, STATUS_REASONS_MAX + 1]) {
      const status = output(withReasons(reasons), "get_aircraft_status", {
        registration: "N206DF",
      });
      expect(status.dueItems).toMatchObject({ total: reasons });
      expect(status.reasons).toHaveLength(STATUS_REASONS_MAX);
    }
  });

  it("names at most five glossary terms, however many the question names", () => {
    const named = GLOSSARY.filter((e) => /^[A-Za-z]{5,}$/.test(e.term)).slice(
      0,
      GLOSSARY_NAMED,
    );
    const terms = (count: number) =>
      (
        output(viewer(partsFixture()), "search_help", {
          query: named
            .slice(0, count)
            .map((e) => e.term)
            .join(" "),
        }).glossary as { term: string }[]
      ).map((e) => e.term);
    expect(terms(GLOSSARY_MAX)).toHaveLength(GLOSSARY_MAX);
    expect(terms(GLOSSARY_NAMED)).toHaveLength(GLOSSARY_MAX);
  });
});

describe("list_aircraft and get_aircraft_status", () => {
  const v = viewer(dueFleet().s);

  it("read the fleet, with the OK-to-fly verdict", () => {
    const fleet = output(v, "list_aircraft", {});
    expect(fleet.total).toBe(3);
    const rows = fleet.aircraft as { registration: string; okToFly: boolean }[];
    expect(rows.map((r) => [r.registration, r.okToFly])).toEqual([
      ["N206DF", false],
      ["N208DF", false],
      ["N182DF", true],
    ]);
    expect(keysOf(rows[0])).toEqual([
      "makeAndModel",
      "okToFly",
      "reasons",
      "registration",
      "status",
    ]);
    expect(
      rows.map((r) => (r as unknown as { status: string }).status),
    ).toEqual(["Grounded", "Grounded", "Setup incomplete"]);
  });

  it("lists aircraft that are not OK to fly first, so the limit never hides one", () => {
    const { s } = dueFleet();
    const [, , setup] = s.aircraft;
    const fillers = Array.from({ length: TOOL_LIST_LIMIT }, (_, i) => ({
      ...setup,
      uuid: `extra-${i}`,
      registration: `N${i}EX`,
    }));
    s.aircraft = [...fillers, ...s.aircraft.slice(0, 2)];
    const fleet = output(viewer(s), "list_aircraft", {});
    const rows = fleet.aircraft as { registration: string }[];
    expect(fleet.total).toBe(TOOL_LIST_LIMIT + 2);
    expect(rows).toHaveLength(LIST_MAX);
    expect(rows.slice(0, 2).map((r) => r.registration)).toEqual([
      "N206DF",
      "N208DF",
    ]);
  });

  it("give one aircraft's status with every reason, found in any case", () => {
    const status = output(v, "get_aircraft_status", { registration: "n206df" });
    expect(status).toMatchObject({
      registration: "N206DF",
      status: "Grounded",
      okToFly: false,
    });
    expect(keysOf(status)).toEqual([
      "dueItems",
      "okToFly",
      "openProblemReports",
      "reasons",
      "registration",
      "status",
    ]);
    expect(keysOf((status.reasons as object[])[0])).toEqual(["kind", "label"]);
  });

  it("list an aircraft's open problem reports with grounding and deferral", () => {
    const s = partsFixture();
    s.discrepancies[0].grounding = true;
    const status = output(viewer(s), "get_aircraft_status", {
      registration: "N206DF",
    });
    const reports = status.openProblemReports as {
      total: number;
      items: object[];
    };
    expect(reports.total).toBe(1);
    expect(reports.items).toEqual([
      {
        description: "Replace cabin filter",
        grounding: true,
        deferred: false,
      },
    ]);
  });
});

describe("list_due_items", () => {
  const v = viewer(dueFleet().s);

  it("lists overdue items first and filters by level", () => {
    const all = output(v, "list_due_items", { registration: "N206DF" });
    const items = all.items as { level: string; item: string }[];
    expect(items[0].level).toBe("overdue");
    expect(items.map((i) => i.item)).toContain("i-late i-late description");
    const soon = output(v, "list_due_items", { level: "due-soon" });
    const levels = (soon.items as { level: string }[]).map((i) => i.level);
    expect(new Set(levels)).toEqual(new Set(["due-soon"]));
  });

  it("carries only these fields for each kind of item", () => {
    const items = output(v, "list_due_items", {}).items as {
      kind: string;
    }[];
    const byKind = (kind: string) => items.find((i) => i.kind === kind);
    expect(keysOf(byKind("inspection")!)).toEqual(
      expect.arrayContaining(["aircraft", "item", "kind", "level"]),
    );
    expect(keysOf(byKind("component limit")!)).toEqual(
      expect.arrayContaining(["aircraft", "item", "kind", "level", "status"]),
    );
    expect(keysOf(byKind("AD")!)).toEqual([
      "aircraft",
      "item",
      "kind",
      "level",
      "status",
    ]);
    const allowed = new Set([
      "aircraft",
      "cyclesRemaining",
      "daysRemaining",
      "hoursRemaining",
      "item",
      "kind",
      "level",
      "status",
    ]);
    for (const item of items)
      for (const key of keysOf(item)) expect(allowed.has(key)).toBe(true);
  });

  it("never lists more than the limit, and gives the total", () => {
    const { s, a } = dueFleet();
    const late = s.inspections.find((i) => i.reference === "i-late")!;
    s.inspections = Array.from(
      { length: TOOL_LIST_LIMIT + EXTRA_ROWS },
      (_, i) => ({
        ...late,
        uuid: `late-${i}`,
        reference: `late-${i}`,
      }),
    );
    const found = output(viewer(s), "list_due_items", {
      registration: a.registration,
    });
    expect((found.total as number) > TOOL_LIST_LIMIT).toBe(true);
    expect(found.items).toHaveLength(LIST_MAX);
  });
});

describe("search_records", () => {
  it("returns labelled hits without links or ids", () => {
    const found = output(viewer(partsFixture()), "search_records", {
      query: "oil filter",
    });
    expect(found).toEqual({
      total: 1,
      items: [
        { kind: "Stock", title: "FILTER-1 Oil filter", detail: "Quantity 2" },
      ],
    });
  });

  it("finds an aircraft by registration, a work order by number and stock by part number", () => {
    const v = viewer(fullWorld());
    const kinds = (query: string) =>
      (output(v, "search_records", { query }).items as { kind: string }[]).map(
        (i) => i.kind,
      );
    expect(kinds("N206DF")).toContain("Aircraft");
    expect(kinds("wo-t-1")).toEqual(["Work order"]);
    expect(kinds("REMOTE-1")).toEqual(["Stock"]);
  });

  it("keeps to the kinds asked for", () => {
    const v = viewer(fullWorld());
    const found = output(v, "search_records", {
      query: "filter",
      kinds: ["discrepancy"],
    });
    expect(found.total).toBe(1);
  });

  it("finds nothing for a search the tool refuses as too short", () => {
    expect(
      refusal(viewer(partsFixture()), "search_records", { query: "f" }),
    ).toBe(INVALID_INPUT);
  });
});

describe("get_work_order", () => {
  it("finds an order by number in any case and returns only these fields", () => {
    const s = withWorkOrder(partsFixture(), "WO-T-1");
    const order = output(viewer(s), "get_work_order", { number: "wo-t-1" });
    expect(order).toMatchObject({
      number: "WO-T-1",
      aircraft: "N206DF",
      status: "Open",
      scope: "Annual maintenance",
    });
    expect(keysOf(order)).toEqual([
      "aircraft",
      "completionDate",
      "dateOpened",
      "number",
      "priority",
      "scope",
      "status",
      "supervisor",
      "workItems",
    ]);
  });
});

describe("list_stock", () => {
  const v = viewer(partsFixture());

  it("shows quantity and location, never cost, vendor or contact", () => {
    expect(output(v, "list_stock", { lowOnly: true })).toEqual({
      total: 0,
      items: [],
    });
    const filter = output(v, "list_stock", { query: "filter-1" });
    expect(filter.items).toEqual([
      {
        partNumber: "FILTER-1",
        description: "Oil filter",
        quantity: 2,
        minimum: 0,
        location: "Main hangar",
      },
    ]);
    expect(JSON.stringify(filter)).not.toMatch(/Private vendor|99/);
  });

  it("lists only items at or below their minimum when asked", () => {
    const s = partsFixture();
    const stock = s.management!.find(
      (r) => r.kind === "stock" && r.uuid === "parts-stock",
    )!;
    if (stock.kind === "stock") stock.minimum = 2;
    const low = output(viewer(s), "list_stock", { lowOnly: true });
    expect(
      (low.items as { partNumber: string }[]).map((i) => i.partNumber),
    ).toEqual(["FILTER-1"]);
  });
});

describe("limits", () => {
  it("lists at most 25 items and says how many there are", () => {
    expect(TOOL_LIST_LIMIT).toBe(LIST_MAX);
    const s = partsFixture();
    const stock = s.management!.find((r) => r.kind === "stock")!;
    s.management = Array.from(
      { length: TOOL_LIST_LIMIT + EXTRA_ROWS },
      (_, i) => ({
        ...stock,
        uuid: `stock-${i}`,
      }),
    );
    const listed = output(viewer(s), "list_stock", {});
    expect(listed.total).toBe(TOOL_LIST_LIMIT + EXTRA_ROWS);
    expect(listed.items).toHaveLength(LIST_MAX);
    const found = output(viewer(s), "search_records", { query: "filter-1" });
    expect(found.total).toBe(TOOL_LIST_LIMIT + EXTRA_ROWS);
    expect(found.items).toHaveLength(LIST_MAX);
  });

  it("cuts record text at 280 characters, ending in an ellipsis", () => {
    expect(TOOL_TEXT_LIMIT).toBe(TEXT_MAX);
    const s = fullWorld();
    for (const a of s.aircraft) {
      a.make = LONG_TEXT;
      a.model = LONG_TEXT;
    }
    s.discrepancies[0].description = LONG_TEXT;
    s.workOrders![0].scope = LONG_TEXT;
    s.workOrders![0].supervisor = LONG_TEXT;
    for (const r of s.management ?? []) {
      if (r.kind === "stock") {
        r.partNumber = LONG_TEXT;
        r.description = LONG_TEXT;
      }
      if (r.kind === "location") r.name = LONG_TEXT;
    }
    const v = viewer(s);
    const outputs = [
      output(v, "list_aircraft", {}),
      output(v, "get_aircraft_status", { registration: "N206DF" }),
      output(v, "list_due_items", {}),
      output(v, "search_records", { query: "xxxx" }),
      output(v, "get_work_order", { number: "WO-T-1" }),
      output(v, "list_stock", {}),
    ];
    const lengths = outputs.flatMap(stringsOf).map((t) => t.length);
    expect(Math.max(...lengths)).toBe(TEXT_MAX);
    const order = outputs[4] as { scope: string };
    expect(order.scope).toBe(`${"x".repeat(TEXT_MAX - 1)}…`);
  });
});

describe("clipToolResult", () => {
  it("keeps a result of exactly the limit and replaces one character more", () => {
    const exact = "a".repeat(MAX_TOOL_RESULT_CHARS);
    expect(clipToolResult(exact)).toBe(exact);
    const over = clipToolResult(exact + "a");
    expect(JSON.parse(over)).toEqual({
      truncated: true,
      note: "Result too large. Narrow the question.",
    });
    expect(over.length).toBeLessThan(MAX_TOOL_RESULT_CHARS);
  });

  it("is 20,000 characters", () => {
    expect(MAX_TOOL_RESULT_CHARS).toBe(20_000);
  });
});

describe("the fields no tool returns", () => {
  const PLANTED = {
    memberEmail: "member-email@example.test",
    memberName: "Planted Member Name",
    license: "LICENSE-1234567",
    contact: "stores-contact@example.test",
    address: "1 Planted Street",
    phone: "555-010-4242",
    vendor: "Planted Vendor Co",
    cost: "48271.65",
    audit: "PLANTED-AUDIT-ROW",
    track: "38.912399",
  };

  function plantedWorld() {
    const s = fullWorld();
    s.user.email = PLANTED.memberEmail;
    s.members = [
      {
        ...s.user,
        name: PLANTED.memberName,
        licenseNumber: PLANTED.license,
        email: PLANTED.memberEmail,
      },
    ];
    for (const r of s.management ?? []) {
      if (r.kind === "location") {
        r.contact = `${PLANTED.contact} ${PLANTED.phone}`;
        r.address = PLANTED.address;
      }
      if (r.kind === "stock") {
        r.vendor = PLANTED.vendor;
        r.cost = Number(PLANTED.cost);
      }
    }
    s.audit = [
      {
        uuid: "audit-1",
        actorId: "someone",
        at: 1,
        action: PLANTED.audit,
        entityUuid: "e",
        after: PLANTED.audit,
      },
    ];
    s.tracking = {
      positions: [
        {
          aircraftUuid: s.aircraft[0].uuid,
          latitude: Number(PLANTED.track),
          longitude: -104.5,
          reportedAt: "2026-10-30T00:00:00Z",
          provider: "flightaware",
          fetchedAt: 1,
        },
      ],
    };
    return s;
  }

  function everyOutput(s: Snapshot): string {
    const v = viewer(s);
    const queries = ["pump", "filter", "wo-t-1", "n206df", "planted"];
    return JSON.stringify([
      ...queries.map((query) =>
        runAssistantTool(v, "search_records", { query }),
      ),
      ...queries.map((query) => runAssistantTool(v, "search_help", { query })),
      runAssistantTool(v, "list_aircraft", {}),
      runAssistantTool(v, "get_aircraft_status", { registration: "N206DF" }),
      runAssistantTool(v, "list_due_items", {}),
      runAssistantTool(v, "get_work_order", { number: "WO-T-1" }),
      runAssistantTool(v, "list_stock", {}),
    ]);
  }

  it("leaves out member, contact, vendor, cost, change-log and position fields", () => {
    const text = everyOutput(plantedWorld());
    expect(text).toContain("FILTER-1");
    for (const planted of Object.values(PLANTED))
      expect(text).not.toContain(planted);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(text).not.toMatch(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
    expect(text).not.toMatch(
      /"(latitude|longitude|positions|apiKey|key|token)"/i,
    );
  });
});

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}
