/**
 * Responsibility: Pins the server path from an account to the read tools: that
 *   a tool answers only from the caller's own Flight Program and role, that a
 *   signed-out or disabled account gets nothing, that a proven account gets
 *   exactly a session's view, that a round, an input and a result are
 *   bounded, and that a result holds no contact, vendor, cost, licence or
 *   position field.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/assistantTools.ts, convex/_generated,
 *   src/domain/helpSections.ts, tests/fixtures (toolWorld, trackingWorld).
 *
 * Each refusal is pinned by its exact text: a message that differs for
 * another program's record tells the caller the record exists. Record text is
 * not scrubbed (see "free text in a record"): the field checks cover fields,
 * not what a person typed into a description.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  MAX_TOOL_CALLS_PER_ROUND,
  identityViewer,
  runTool,
  sessionViewer,
  type ToolCallResult,
  type ToolViewer,
} from "./assistantTools";
import { api } from "./_generated/api";
import type { Identity } from "./operations";
import { HELP_SECTIONS } from "../src/domain/helpSections";
import {
  PLANTED,
  addStockRows,
  marker,
  registrationOf,
  seedToolWorld,
  type ProgramName,
  type ToolWorld,
} from "../tests/fixtures/toolWorld";
import {
  PROGRAM,
  addNoGroupMember,
  restoreWorld,
} from "../tests/fixtures/trackingWorld";

type Role = keyof ToolWorld["ids"];

/** One tool call to make: the input is JSON text, or an object to encode. */
interface Ask {
  name: string;
  input?: object | string;
}

const PROGRAM_NAMES: ProgramName[] = ["A", "B"];
const OTHER: Record<ProgramName, ProgramName> = { A: "B", B: "A" };
const MANAGER = { A: "managerA", B: "managerB" } as const;
const RESTRICTED_ROLES: Role[] = ["pilot", "untracked", "owner"];
// Members with maintenance permission manage the inventory (ADR-0029), so
// their snapshot, and therefore their tools, carry stock.
const INVENTORY_ROLES: Role[] = ["untracked"];
// The wording the tools answer with, written out so a change fails a test.
const SIGNED_OUT = '{"error":"The person asking is no longer signed in."}';
const TOO_MANY = '{"error":"Only 8 tool calls run per turn; ask for fewer."}';
const NOT_JSON = '{"error":"Invalid input: not a JSON object."}';
const INVALID_INPUT = JSON.stringify({
  error:
    "Invalid input: a field is missing, unknown, out of range or of the wrong type.",
});
const NO_AIRCRAFT =
  '{"error":"No aircraft with that registration in your workspace."}';
const NO_WORK_ORDER =
  '{"error":"No work order with that number in your workspace."}';
const TRUNCATED =
  '{"truncated":true,"note":"Result too large. Narrow the question."}';
const ACCOUNT_REFUSAL = "An active account is required.";
const MAX_CALLS = 8;
const MAX_RESULT = 20_000;
const MAX_ITEMS = 25;
const MAX_TEXT = 280;
const MAX_HELP_SECTIONS = 4;
const MAX_HELP_TEXT = 1500;
const BULK_ROWS = 30;
const BULK_TEXT = 400;
const UNKNOWN_REGISTRATION = "N000ZZ";
// A position rounded to about 10 metres is still where the aircraft is.
const COORDINATE_DECIMALS = 4;
const DAY_MS = 86_400_000;

function everyTool(program: ProgramName): Ask[] {
  const mark = marker(program);
  const registration = registrationOf(program);
  return [
    { name: "search_help", input: { query: "inspection" } },
    { name: "list_aircraft" },
    { name: "get_aircraft_status", input: { registration } },
    { name: "list_due_items", input: { registration } },
    { name: "search_records", input: { query: mark } },
    { name: "get_work_order", input: { number: `${mark}-WO-OPEN` } },
    { name: "list_stock", input: { query: mark } },
  ];
}

// What each tool must show of its own program's records, by tool name.
function ownRecord(program: ProgramName): Record<string, string> {
  const mark = marker(program);
  return {
    list_aircraft: registrationOf(program),
    get_aircraft_status: `${mark} grounding report`,
    list_due_items: `${mark}-INSP`,
    search_records: `${mark}-WO-OPEN`,
    get_work_order: `${mark}-WO-OPEN`,
    list_stock: `${mark}-PART-1`,
  };
}

async function runAs(
  world: ToolWorld,
  role: Role,
  asks: Ask[],
): Promise<ToolCallResult[]> {
  const calls = asks.map(({ name, input = {} }, i) => ({
    id: `call-${i}`,
    name,
    input: typeof input === "string" ? input : JSON.stringify(input),
  }));
  return world.as(role).query(internal.assistantTools.runToolCalls, { calls });
}

async function contentOf(world: ToolWorld, role: Role, ask: Ask) {
  const [result] = await runAs(world, role, [ask]);
  return result.content;
}

async function identityOf(ctx: QueryCtx, subject: string): Promise<Identity> {
  const [userId, sessionId] = subject.split("|");
  const user = await ctx.db.get(userId as Id<"users">);
  const session = await ctx.db.get(sessionId as Id<"authSessions">);
  if (!user || !session) throw new Error(`No account behind ${subject}`);
  return { user, session };
}

function markersIn(text: string): string[] {
  return text.match(/[AB]-MARK[\w-]*/g) ?? [];
}

function longestString(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (typeof value !== "object" || value === null) return 0;
  return Math.max(0, ...Object.values(value).map(longestString));
}

describe("the tools, over a seeded world", () => {
  let world: ToolWorld;
  beforeAll(async () => {
    world = await seedToolWorld();
  });
  afterAll(restoreWorld);

  describe.each(PROGRAM_NAMES)("a manager of program %s", (program) => {
    const other = OTHER[program];
    const manager = MANAGER[program];

    it("is answered by every tool from its own program's records", async () => {
      const results = await runAs(world, manager, everyTool(program));
      const asks = everyTool(program);
      const own = ownRecord(program);
      results.forEach(({ content }, i) => {
        const text = own[asks[i].name];
        if (text) expect(content).toContain(text);
      });
      expect(results).toHaveLength(asks.length);
    });

    it("lists only the aircraft of its own program", async () => {
      const content = await contentOf(world, manager, {
        name: "list_aircraft",
      });
      const registrations = JSON.parse(content).aircraft.map(
        (a: { registration: string }) => a.registration,
      );
      expect(registrations).toContain(registrationOf(program));
      expect(registrations).not.toContain(registrationOf(other));
    });

    it("is told nothing of the other program, whatever the input names", async () => {
      const results = await runAs(world, manager, everyTool(other));
      const leak = new RegExp(`${marker(other)}|${registrationOf(other)}`);
      for (const { content } of results) expect(content).not.toMatch(leak);
    });

    it("is refused the other program's aircraft and work order as if they did not exist", async () => {
      const asks = everyTool(other);
      const [, , status, due, , order] = await runAs(world, manager, asks);
      const unknown = await contentOf(world, manager, {
        name: "get_aircraft_status",
        input: { registration: UNKNOWN_REGISTRATION },
      });
      expect(unknown).toBe(NO_AIRCRAFT);
      expect(status.content).toBe(NO_AIRCRAFT);
      expect(due.content).toBe(NO_AIRCRAFT);
      expect(order.content).toBe(NO_WORK_ORDER);
    });

    it("finds none of the other program's records by search or stock", async () => {
      const searched = await contentOf(world, manager, {
        name: "search_records",
        input: { query: registrationOf(other) },
      });
      const stock = await contentOf(world, manager, {
        name: "list_stock",
        input: { query: `${marker(other)}-PART` },
      });
      expect(JSON.parse(searched)).toEqual({ total: 0, items: [] });
      expect(JSON.parse(stock)).toEqual({ total: 0, items: [] });
    });
  });

  describe("a role the snapshot restricts", () => {
    it.each(RESTRICTED_ROLES)(
      "%s gets nothing from any tool that its own snapshot omits",
      async (role) => {
        const snapshot = await world
          .as(role)
          .query(api.operations.snapshot, {});
        const own = JSON.stringify(snapshot);
        const asks = [...everyTool("A"), ...everyTool("B")];
        const results = await runAs(world, role, asks);
        const shown = results.flatMap(({ content }) => markersIn(content));
        expect(
          (snapshot?.management ?? []).some((r) => r.kind === "stock"),
        ).toBe(INVENTORY_ROLES.includes(role));
        expect(shown.length).toBeGreaterThan(0);
        for (const token of shown) expect(own).toContain(token);
      },
    );

    it("gives stock to those who manage the inventory and to nobody else", async () => {
      const stock = { name: "list_stock", input: { query: "MARK" } };
      const admin = JSON.parse(await contentOf(world, "managerA", stock));
      expect(admin.total).toBe(1);
      for (const role of RESTRICTED_ROLES)
        expect(JSON.parse(await contentOf(world, role, stock))).toEqual(
          INVENTORY_ROLES.includes(role) ? admin : { total: 0, items: [] },
        );
    });

    it("does not give an owner an open work order the owner view omits", async () => {
      const ask = {
        name: "get_work_order",
        input: { number: "A-MARK-WO-OPEN" },
      };
      expect(await contentOf(world, "owner", ask)).toBe(NO_WORK_ORDER);
      expect(await contentOf(world, "managerA", ask)).not.toBe(NO_WORK_ORDER);
    });

    it("answers a retired board group's only member as it answers a member with no group, from no record", async () => {
      const asks = [...everyTool("A"), ...everyTool("B")];
      const calls = asks.map(({ name, input = {} }, i) => ({
        id: `call-${i}`,
        name,
        input: typeof input === "string" ? input : JSON.stringify(input),
      }));
      const nobody = await addNoGroupMember(world);
      const none = await nobody.query(internal.assistantTools.runToolCalls, {
        calls,
      });
      const retired = await runAs(world, "retiredBoard", asks);
      expect(retired).toEqual(none);
      expect(retired.flatMap(({ content }) => markersIn(content))).toEqual([]);
    });
  });

  describe("a signed-out caller", () => {
    it("has no viewer", async () => {
      expect(await world.t.run((ctx) => sessionViewer(ctx))).toBeNull();
    });

    it("has every call answered as signed out, and no record read", async () => {
      const calls = everyTool("A").map(({ name, input }, i) => ({
        id: `call-${i}`,
        name,
        input: JSON.stringify(input ?? {}),
      }));
      const results = await world.t.query(
        internal.assistantTools.runToolCalls,
        {
          calls,
        },
      );
      expect(results.map((r) => r.content)).toEqual(
        calls.map(() => SIGNED_OUT),
      );
      expect(results.map((r) => r.id)).toEqual(calls.map((c) => c.id));
    });
  });

  describe("a proven account", () => {
    const roles = (): Role[] => Object.keys(world.ids) as Role[];

    it("gets exactly the viewer its session would", async () => {
      for (const role of roles()) {
        const session = await world.as(role).run((ctx) => sessionViewer(ctx));
        const proven = await world.t.run(async (ctx) =>
          identityViewer(ctx, await identityOf(ctx, world.ids[role].subject)),
        );
        expect(session).not.toBeNull();
        expect(proven).toEqual(session);
      }
    });

    it("is scoped by the account in the database, not by a copy of it", async () => {
      const pilot = await world.as("pilot").run((ctx) => sessionViewer(ctx));
      const forged = await world.t.run(async (ctx) => {
        const identity = await identityOf(ctx, world.ids.pilot.subject);
        const user = { ...identity.user, isAdmin: true, groupIds: [] };
        return identityViewer(ctx, { ...identity, user });
      });
      expect(forged).toEqual(pilot);
      expect(forged.snapshot.user.isAdmin).toBe(false);
      expect(forged.snapshot.management).toEqual([]);
    });
  });

  describe("a round of calls", () => {
    const listAircraft = (count: number): Ask[] =>
      Array.from({ length: count }, () => ({ name: "list_aircraft" }));

    it("runs every call up to the round's limit", async () => {
      const results = await runAs(world, "managerA", listAircraft(MAX_CALLS));
      const once = await contentOf(world, "managerA", {
        name: "list_aircraft",
      });
      expect(MAX_TOOL_CALLS_PER_ROUND).toBe(MAX_CALLS);
      expect(results.map((r) => r.content)).toEqual(
        Array(MAX_CALLS).fill(once),
      );
    });

    it("answers the calls past the limit without running them, in order", async () => {
      const results = await runAs(
        world,
        "managerA",
        listAircraft(MAX_CALLS + 2),
      );
      const once = await contentOf(world, "managerA", {
        name: "list_aircraft",
      });
      expect(results.map((r) => r.id)).toEqual(
        Array.from({ length: MAX_CALLS + 2 }, (_, i) => `call-${i}`),
      );
      expect(results.slice(0, MAX_CALLS).every((r) => r.content === once)).toBe(
        true,
      );
      expect(results.slice(MAX_CALLS).map((r) => r.content)).toEqual([
        TOO_MANY,
        TOO_MANY,
      ]);
    });

    it("answers no calls with no results", async () => {
      expect(await runAs(world, "managerA", [])).toEqual([]);
    });
  });

  describe("a call the tools refuse", () => {
    const BAD_CALLS: [string, Ask, string][] = [
      ["an unknown tool", { name: "nope" }, '{"error":"Unknown tool: nope."}'],
      [
        "input that is not JSON",
        { name: "list_stock", input: "{nope" },
        NOT_JSON,
      ],
      [
        "a registration of the wrong type",
        { name: "get_aircraft_status", input: { registration: 5 } },
        INVALID_INPUT,
      ],
      [
        "an input that is not an object",
        { name: "get_aircraft_status", input: "[1]" },
        INVALID_INPUT,
      ],
      [
        "an input with a key the tool does not take",
        { name: "get_aircraft_status", input: { registration: "N1", x: 1 } },
        INVALID_INPUT,
      ],
      [
        "a key the caller invented, which is not echoed",
        {
          name: "list_aircraft",
          input: { "<script>1</script>/etc/passwd": 1 },
        },
        INVALID_INPUT,
      ],
    ];

    it.each(BAD_CALLS)(
      "answers %s with a fixed error",
      async (_, ask, error) => {
        expect(await contentOf(world, "managerA", ask)).toBe(error);
      },
    );

    it.each(BAD_CALLS)("shows no stack or path for %s", async (_, ask) => {
      const content = await contentOf(world, "managerA", ask);
      expect(content).not.toMatch(
        /\bat \S+ \(|\.[jt]s:\d|node_modules|\/home\//,
      );
    });

    it("takes empty input text as no input", async () => {
      const content = await contentOf(world, "managerA", {
        name: "list_aircraft",
        input: "",
      });
      expect(JSON.parse(content).total).toBe(2);
    });

    it("keeps one bad call from stopping the others", async () => {
      const results = await runAs(world, "managerA", [
        { name: "nope" },
        { name: "list_aircraft" },
      ]);
      expect(JSON.parse(results[1].content).total).toBe(2);
    });
  });

  describe("search_help", () => {
    it("returns at most four guide sections of at most 1500 characters", async () => {
      const content = await contentOf(world, "managerA", {
        name: "search_help",
        input: { query: "inspection aircraft" },
      });
      const { sections } = JSON.parse(content) as {
        sections: { page: string; heading: string; text: string }[];
      };
      expect(sections.length).toBeGreaterThan(0);
      expect(sections.length).toBeLessThanOrEqual(MAX_HELP_SECTIONS);
      for (const section of sections) {
        expect(section.text.length).toBeLessThanOrEqual(MAX_HELP_TEXT);
        expect(
          HELP_SECTIONS.some(
            (s) => s.page === section.page && s.heading === section.heading,
          ),
        ).toBe(true);
      }
    });

    it("finds nothing of the records, only the guide", async () => {
      const content = await contentOf(world, "managerA", {
        name: "search_help",
        input: { query: `${marker("A")} oil filter` },
      });
      expect(content).not.toContain(marker("A"));
    });
  });

  describe("the fields no tool returns", () => {
    const PERSONAL = [
      PLANTED.contact,
      PLANTED.phone,
      PLANTED.address,
      PLANTED.vendor,
      String(PLANTED.cost),
      PLANTED.licence,
      String(PLANTED.latitude),
      String(PLANTED.longitude),
      PLANTED.latitude.toFixed(COORDINATE_DECIMALS),
      PLANTED.longitude.toFixed(COORDINATE_DECIMALS),
    ];
    const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
    const PHONE = /\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/;
    const KEY_FIELD =
      /"(licenseNumber|password|passwordHash|email|apiKey|key|token|secret|latitude|longitude|position|cost|vendor|contact|phone|address)"\s*:/i;

    const tour = (): Ask[] => [
      ...everyTool("A"),
      { name: "search_records", input: { query: "@" } },
      { name: "search_records", input: { query: "555" } },
      { name: "list_stock", input: { lowOnly: true } },
      { name: "list_due_items" },
    ];

    it("puts what the scan looks for within reach of the caller", async () => {
      const manager = await world
        .as("managerA")
        .query(api.operations.snapshot, {});
      const pilot = await world.as("pilot").query(api.operations.snapshot, {});
      const reach = JSON.stringify(manager);
      for (const detail of [PLANTED.contact, PLANTED.vendor, PLANTED.address])
        expect(reach).toContain(detail);
      expect(reach).toContain(String(PLANTED.cost));
      expect(JSON.stringify(pilot?.tracking)).toContain(
        String(PLANTED.latitude),
      );
    });

    it.each([
      "managerA",
      "admin",
      "pilot",
      "untracked",
      "owner",
      "retiredBoard",
    ] as Role[])(
      "leaves out contact, vendor, cost, licence and position fields for %s",
      async (role) => {
        const results = await runAs(world, role, tour());
        const text = results.map((r) => r.content).join("\n");
        expect(text).not.toMatch(EMAIL);
        expect(text).not.toMatch(PHONE);
        expect(text).not.toMatch(KEY_FIELD);
        for (const detail of PERSONAL) expect(text).not.toContain(detail);
      },
    );
  });
});

describe("the tools, over a world changed by the test", () => {
  let world: ToolWorld;
  beforeEach(async () => {
    world = await seedToolWorld();
  });
  afterEach(restoreWorld);

  describe("a disabled account", () => {
    beforeEach(async () => {
      await world.t.run((ctx) =>
        ctx.db.patch(world.ids.managerA.userId, { active: false }),
      );
    });

    it("has no viewer", async () => {
      const viewer = await world
        .as("managerA")
        .run((ctx) => sessionViewer(ctx));
      expect(viewer).toBeNull();
    });

    it("has every call answered as signed out", async () => {
      const results = await runAs(world, "managerA", everyTool("A"));
      expect(new Set(results.map((r) => r.content))).toEqual(
        new Set([SIGNED_OUT]),
      );
    });

    it("is refused as a proven account, even from a copy that says active", async () => {
      const copy = await world.t.run(async (ctx) => {
        const identity = await identityOf(ctx, world.ids.managerA.subject);
        return { ...identity, user: { ...identity.user, active: true } };
      });
      await expect(
        world.t.run((ctx) => identityViewer(ctx, copy)),
      ).rejects.toThrow(ACCOUNT_REFUSAL);
    });
  });

  it("refuses a proven account that has been deleted", async () => {
    const identity = await world.t.run((ctx) =>
      identityOf(ctx, world.ids.pilot.subject),
    );
    await world.t.run((ctx) => ctx.db.delete(world.ids.pilot.userId));
    await expect(
      world.t.run((ctx) => identityViewer(ctx, identity)),
    ).rejects.toThrow(ACCOUNT_REFUSAL);
  });

  it("has no viewer for an expired session", async () => {
    const [, sessionId] = world.ids.managerA.subject.split("|");
    await world.t.run((ctx) =>
      ctx.db.patch(sessionId as Id<"authSessions">, {
        expirationTime: Date.now() - DAY_MS,
      }),
    );
    const viewer = await world.as("managerA").run((ctx) => sessionViewer(ctx));
    expect(viewer).toBeNull();
  });

  it("takes a changed group into effect on the next call", async () => {
    const stock = { name: "list_stock", input: { query: "MARK" } };
    expect(JSON.parse(await contentOf(world, "pilot", stock)).total).toBe(0);
    await world.t.run(async (ctx) => {
      const user = await ctx.db.get(world.ids.pilot.userId);
      const [groupId] = user?.groupIds ?? [];
      await ctx.db.patch(groupId, { programAdmin: true });
    });
    expect(JSON.parse(await contentOf(world, "pilot", stock)).total).toBe(1);
  });

  // Characterizes current behaviour: record text goes to the model as typed,
  // clipped to MAX_TEXT. Whether to scrub contact details out of it is the
  // owner's decision; until it is made, this test says what is true.
  describe("free text in a record", () => {
    const NOTE =
      "Call Sam Reyes on 555-010-9999 or sam.reyes@example.test about the left mag";
    const CONTACT = ["Sam Reyes", "555-010-9999", "sam.reyes@example.test"];

    async function typeIntoReport(description: string) {
      await world.t.run(async (ctx) => {
        const report = await ctx.db
          .query("discrepancies")
          .filter((q) => q.eq(q.field("uuid"), `${marker("A")}-discrepancy`))
          .unique();
        await ctx.db.patch(report!._id, { description });
      });
    }

    async function reportedText(): Promise<string> {
      const status = JSON.parse(
        await contentOf(world, "managerA", {
          name: "get_aircraft_status",
          input: { registration: registrationOf("A") },
        }),
      );
      expect(status.openProblemReports.items).toHaveLength(1);
      return status.openProblemReports.items[0].description;
    }

    beforeEach(() => typeIntoReport(NOTE));

    it("Characterizes current behaviour: get_aircraft_status returns a contact detail typed into a problem report, whole", async () => {
      expect(await reportedText()).toBe(NOTE);
    });

    it("Characterizes current behaviour: search_records returns it whole too", async () => {
      const content = await contentOf(world, "managerA", {
        name: "search_records",
        input: { query: "left mag" },
      });
      for (const detail of CONTACT) expect(content).toContain(detail);
    });

    it("clips it to the text limit like any other record text", async () => {
      await typeIntoReport(`${NOTE} ${"x".repeat(MAX_TEXT)}`);
      const text = await reportedText();
      expect(text).toHaveLength(MAX_TEXT);
      expect(text.startsWith(NOTE)).toBe(true);
    });
  });

  describe("the records date", () => {
    // 23:30 UTC is already the next day in Auckland and still the same day in
    // Honolulu; the QUIET aircraft's inspection falls due on the UTC date, so
    // it is due soon in one zone and overdue in the other. The instant is
    // tomorrow's 23:30 UTC, worked out when the file loads: convex-test never
    // runs a function's clock behind the world's earlier commits, so a fixed
    // past instant stops working the day after it is written.
    const ISO_DATE_LENGTH = "2026-12-06".length;
    const HALF_HOUR_MS = 1_800_000;
    const TODAY_START_MS = Math.floor(Date.now() / DAY_MS) * DAY_MS;
    const INSTANT_MS = TODAY_START_MS + 2 * DAY_MS - HALF_HOUR_MS;
    const INSTANT = new Date(INSTANT_MS).toISOString();
    const UTC_DATE = INSTANT.slice(0, ISO_DATE_LENGTH);
    const AUCKLAND = {
      zone: "Pacific/Auckland",
      date: new Date(INSTANT_MS + DAY_MS)
        .toISOString()
        .slice(0, ISO_DATE_LENGTH),
    };
    const HONOLULU = { zone: "Pacific/Honolulu", date: UTC_DATE };
    const QUIET = "N208DF";

    beforeEach(async () => {
      vi.setSystemTime(new Date(INSTANT));
      const [, sessionId] = world.ids.managerA.subject.split("|");
      await world.t.run(async (ctx) => {
        await ctx.db.patch(sessionId as Id<"authSessions">, {
          expirationTime: Date.now() + DAY_MS,
        });
        await ctx.db.insert("inspections", {
          uuid: "edge-inspection",
          aircraftUuid: "demo-208",
          programUuid: PROGRAM,
          reference: "EDGE-INSP",
          description: "due on the UTC date",
          dueDate: UTC_DATE,
        });
      });
    });

    // Both ways an account reaches the tools, in one zone.
    async function viewersIn(zone: string): Promise<ToolViewer[]> {
      vi.stubEnv("RECORDS_TIME_ZONE", zone);
      const session = await world.as("managerA").run((c) => sessionViewer(c));
      const proven = await world.t.run(async (ctx) =>
        identityViewer(ctx, await identityOf(ctx, world.ids.managerA.subject)),
      );
      return [session!, proven];
    }

    function judged(viewer: ToolViewer) {
      const status = JSON.parse(
        runTool(
          viewer,
          "get_aircraft_status",
          JSON.stringify({ registration: QUIET }),
        ),
      );
      return {
        today: viewer.today,
        okToFly: status.okToFly,
        due: status.dueItems.items[0],
      };
    }

    it("starts at an instant where Auckland's date is a day past UTC's", () => {
      expect(new Date().toISOString().slice(0, UTC_DATE.length)).toBe(UTC_DATE);
      expect(AUCKLAND.date).not.toBe(UTC_DATE);
    });

    it.each([AUCKLAND, HONOLULU])(
      "gives a session and a proven account the date in $zone",
      async ({ zone, date }) => {
        for (const viewer of await viewersIn(zone))
          expect(viewer.today).toBe(date);
      },
    );

    it("judges a due date on the records date for a session and a proven account", async () => {
      for (const viewer of await viewersIn(HONOLULU.zone))
        expect(judged(viewer)).toMatchObject({
          okToFly: true,
          due: { level: "due-soon", daysRemaining: 0 },
        });
      for (const viewer of await viewersIn(AUCKLAND.zone))
        expect(judged(viewer)).toMatchObject({
          okToFly: false,
          due: { level: "overdue", daysRemaining: -1 },
        });
    });

    it("answers a round of calls on the records date, as a session", async () => {
      vi.stubEnv("RECORDS_TIME_ZONE", AUCKLAND.zone);
      const content = await contentOf(world, "managerA", {
        name: "list_due_items",
        input: { registration: QUIET },
      });
      expect(JSON.parse(content).items[0]).toMatchObject({
        level: "overdue",
        daysRemaining: -1,
      });
    });
  });

  describe("a result past its limits", () => {
    it("lists at most 25 items, each text at most 280 characters", async () => {
      await world.t.run((ctx) =>
        addStockRows(ctx, "A", { count: BULK_ROWS, textLength: BULK_TEXT }),
      );
      const content = await contentOf(world, "managerA", {
        name: "list_stock",
      });
      const result = JSON.parse(content);
      expect(result.total).toBe(BULK_ROWS + 1);
      expect(result.items).toHaveLength(MAX_ITEMS);
      expect(longestString(result.items)).toBe(MAX_TEXT);
    });

    it("replaces a result over 20,000 characters, and a narrower question is answered", async () => {
      await world.t.run((ctx) =>
        addStockRows(ctx, "A", {
          count: BULK_ROWS,
          textLength: BULK_TEXT,
          locationLength: BULK_TEXT,
        }),
      );
      const wide = await contentOf(world, "managerA", { name: "list_stock" });
      const narrow = await contentOf(world, "managerA", {
        name: "list_stock",
        input: { query: "BULK-3-" },
      });
      expect(wide).toBe(TRUNCATED);
      expect(narrow.length).toBeLessThanOrEqual(MAX_RESULT);
      expect(JSON.parse(narrow).total).toBe(1);
    });
  });
});
