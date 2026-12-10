/**
 * Responsibility: Pins the derived-column backfill, with the file rows'
 *   owner copies and the purchasing lookup keys, and the recordNumbers
 *   rebuild: each fills older rows page by page, changes nothing else,
 *   writes no change-log row, reports what it filled, finds nothing on a
 *   second run, and names a damaged row. Also the one-off switch of draft
 *   job cards to Ready, audited per card. And that no migration touches a
 *   board group stored before board groups were retired (ADR-0026).
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/migrations.ts, convex/schema.ts, convex/collections,
 *   tests/fixtures (storedCollections, derivedColumns, retiredBoardGroups),
 *   src/data/demo.ts, src/domain (taskCards, workOrders).
 */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import { makeFunctionReference } from "convex/server";
import {
  seedStoredCollections,
  PROGRAM,
} from "../tests/fixtures/storedCollections";
import {
  expectDerivedColumns,
  expectPurchasingKeys,
  expectRecordNumbers,
  forgetDerivedColumns,
  type DerivedTable,
} from "../tests/fixtures/derivedColumns";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardFields,
} from "../tests/fixtures/retiredBoardGroups";
import { demoSnapshot } from "../src/data/demo";
import { encode } from "./collections";
import {
  taskCardDefaults,
  taskCardSchema,
  type TaskCard,
} from "../src/domain/taskCards";
import { workOrderSchema, type WorkOrder } from "../src/domain/workOrders";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const TABLES: DerivedTable[] = [
  "flights",
  "workOrders",
  "taskCards",
  "archivedTaskCards",
  "costs",
  "partsRequests",
  "purchaseOrders",
  "flightPlans",
];
// File rows that copy their owner, filled after the derived tables.
const FILE_TABLES = ["taskEvidence", "inventoryFiles"];
// More than one backfill page, so the backfill has to go on to the next.
const OLD_FLIGHTS = 150;
const backfill = makeFunctionReference<
  "action",
  Record<string, never>,
  { missing: number; tables: Record<string, number> }
>("migrations:backfillHistoryColumns");
const rebuild = makeFunctionReference<
  "action",
  Record<string, never>,
  { missing: number; tables: Record<string, number> }
>("migrations:rebuildRecordNumbers");
const [N206, , N182] = demoSnapshot().aircraft.map((a) => a.uuid);

afterEach(() => {
  vi.useRealTimers();
});
// The fixture's live work order and job card, and its archived job card.
const ORDER = "00000000-0000-4000-8000-000000000005";
const CARD = "00000000-0000-4000-8000-000000000003";
const ARCHIVED_CARD = "00000000-0000-4000-8000-000000000004";
// The fixture's parts request and purchase order.
const REQUEST = "request-1";
const PO = "po-1";

// The seeded program, with every row of the derived tables written as it
// was before the columns: the fixture's payload rows, and OLD_FLIGHTS
// flights.
async function olderRows() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await seedStoredCollections(ctx);
    const aircraftUuid = demoSnapshot().aircraft[0].uuid;
    for (let n = 0; n < OLD_FLIGHTS; n++)
      await ctx.db.insert("flights", oldFlight(aircraftUuid, n));
  });
  return t;
}

function oldFlight(aircraftUuid: string, n: number) {
  return {
    uuid: `old-flight-${n}`,
    aircraftUuid,
    authorId: "pilot",
    pilotId: "pilot",
    startTime: new Date(Date.UTC(2025, 0, 1) + n * 3_600_000).toISOString(),
    submittedAt: Date.UTC(2025, 0, 1),
    status: "accepted" as const,
    landings: 1,
    cycles: 1,
    origin: "AAA",
    destination: "BBB",
    operation: "Private (Part 91)" as const,
    flightRules: "VFR" as const,
    remarks: "",
    discrepancy: "",
  };
}

function readRows(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const tables = [];
    for (const table of TABLES)
      tables.push({ table, rows: await ctx.db.query(table).collect() });
    return { tables, audit: await ctx.db.query("audit").collect() };
  });
}

it("fills the derived columns on older rows, page by page, and changes nothing else", async () => {
  const t = await olderRows();
  const before = await readRows(t);
  const result = await t.action(backfill, {});
  expect(result).toEqual({
    missing: OLD_FLIGHTS + 8,
    tables: {
      flights: OLD_FLIGHTS,
      workOrders: 1,
      taskCards: 1,
      archivedTaskCards: 1,
      costs: 2,
      partsRequests: 1,
      purchaseOrders: 1,
      flightPlans: 1,
      taskEvidence: 0,
      inventoryFiles: 0,
    },
  });
  const after = await readRows(t);
  for (const { table, rows } of after.tables)
    await expectDerivedColumns(
      t,
      table,
      rows.map((r) => r.uuid),
    );
  await expectPurchasingKeys(t, "partsRequests", [REQUEST]);
  await expectPurchasingKeys(t, "purchaseOrders", [PO]);
  expect(after.audit).toEqual(before.audit);
  // Every field each row held before is as it was.
  expect(after.tables).toEqual(
    before.tables.map(({ table, rows }) => ({
      table,
      rows: rows.map((row) => expect.objectContaining(row)),
    })),
  );
});

it("finds nothing missing on a second run, and changes nothing", async () => {
  const t = await olderRows();
  await t.action(backfill, {});
  const filled = await readRows(t);
  expect(await t.action(backfill, {})).toEqual({
    missing: 0,
    tables: Object.fromEntries(
      [...TABLES, ...FILE_TABLES].map((table) => [table, 0]),
    ),
  });
  expect(await readRows(t)).toEqual(filled);
});

// Rows written before H5 hold no allocation keys; a stale one, such as a
// request taken off the order, is deleted. Only the order counts as filled.
it("writes each purchase order's allocation keys, and deletes stale ones", async () => {
  const t = await olderRows();
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("purchaseOrders").first())!;
    const po = JSON.parse(row.payload) as { lines: object[] };
    const allocations = [
      { requestUuid: "request-1", lineUuid: "request-line-1", quantity: 1 },
    ];
    po.lines = po.lines.map((l) => ({ ...l, requestAllocations: allocations }));
    await ctx.db.patch(row._id, { payload: JSON.stringify(po) });
    await ctx.db.insert("purchasingKeys", {
      programUuid: PROGRAM,
      table: "purchaseOrders",
      kind: "allocation",
      key: "request-gone",
      uuid: "po-1",
    });
  });
  expect((await t.action(backfill, {})).tables.purchaseOrders).toBe(1);
  const rows = await t.run((ctx) => ctx.db.query("purchasingKeys").collect());
  expect(
    rows
      .filter((r) => r.kind === "allocation")
      .map(({ programUuid, table, key, uuid }) => ({
        programUuid,
        table,
        key,
        uuid,
      })),
  ).toEqual([
    {
      programUuid: PROGRAM,
      table: "purchaseOrders",
      key: "request-1",
      uuid: "po-1",
    },
  ]);
  expect((await t.action(backfill, {})).missing).toBe(0);
});

it("refills only the rows that lost a column", async () => {
  const t = await olderRows();
  await t.action(backfill, {});
  await forgetDerivedColumns(t, "flights", ["old-flight-7"]);
  await forgetDerivedColumns(t, "costs", ["budget-206"]);
  const result = await t.action(backfill, {});
  expect(result).toMatchObject({
    missing: 2,
    tables: { flights: 1, costs: 1 },
  });
  await expectDerivedColumns(t, "flights", ["old-flight-7"]);
  await expectDerivedColumns(t, "costs", ["budget-206"]);
});

it("refills an order's lost lookup keys and drops a request's stale one, counting each row once", async () => {
  const t = await olderRows();
  await t.action(backfill, {});
  await t.run(async (ctx) => {
    const keys = await ctx.db
      .query("purchasingKeys")
      .withIndex("record", (q) =>
        q.eq("table", "purchaseOrders").eq("uuid", PO),
      )
      .collect();
    expect(keys.map((k) => [k.kind, k.key])).toEqual([
      ["requestId", "request-1"],
    ]);
    for (const key of keys) await ctx.db.delete(key._id);
    await ctx.db.insert("purchasingKeys", {
      programUuid: PROGRAM,
      table: "partsRequests",
      kind: "component",
      key: "no-longer-repaired",
      uuid: REQUEST,
    });
  });
  expect(await t.action(backfill, {})).toMatchObject({
    missing: 2,
    tables: { partsRequests: 1, purchaseOrders: 1 },
  });
  await expectPurchasingKeys(t, "partsRequests", [REQUEST]);
  await expectPurchasingKeys(t, "purchaseOrders", [PO]);
});

it("files evidence under its card's aircraft and work order and an inventory file under its item's program, correcting stale copies", async () => {
  const t = await olderRows();
  const ids = await t.run(async (ctx) => {
    const blob = await ctx.storage.store(new Blob(["%PDF-1.4"]));
    const file = { storageId: blob, name: "f.pdf", size: 8, uploadedAt: 1 };
    const evidence = (taskCardUuid: string, workOrderUuid?: string) =>
      ctx.db.insert("taskEvidence", {
        ...file,
        taskCardUuid,
        workOrderUuid,
        category: "photo",
      });
    const item = (stockUuid: string, programUuid?: string) =>
      ctx.db.insert("inventoryFiles", {
        ...file,
        stockUuid,
        programUuid,
        type: "application/pdf",
      });
    return {
      live: await evidence(CARD),
      archived: await evidence(ARCHIVED_CARD),
      stale: await evidence(CARD, "another-order"),
      orphan: await evidence("gone-card"),
      stock: await item("stock-1"),
      moved: await item("stock-1", "another-program"),
      lost: await item("gone-stock"),
    };
  });
  const result = await t.action(backfill, {});
  expect(result.tables).toMatchObject({ taskEvidence: 3, inventoryFiles: 2 });
  const rows = await t.run(async (ctx) => ({
    live: await ctx.db.get(ids.live),
    archived: await ctx.db.get(ids.archived),
    stale: await ctx.db.get(ids.stale),
    orphan: await ctx.db.get(ids.orphan),
    stock: await ctx.db.get(ids.stock),
    moved: await ctx.db.get(ids.moved),
    lost: await ctx.db.get(ids.lost),
  }));
  // The fixture's cards are on no work order.
  const card = { aircraftUuid: N206, workOrderUuid: "" };
  expect(rows).toMatchObject({
    live: card,
    archived: { aircraftUuid: N182, workOrderUuid: "" },
    stale: card,
    stock: { programUuid: PROGRAM },
    moved: { programUuid: PROGRAM },
  });
  // A file whose owner is gone is shown nowhere, and left as it was.
  expect(rows.orphan).not.toHaveProperty("workOrderUuid");
  expect(rows.lost).not.toHaveProperty("programUuid");
});

it("names a row whose payload its schema refuses, and fills nothing on its page", async () => {
  const t = await olderRows();
  await t.run((ctx) =>
    ctx.db.insert("purchaseOrders", {
      uuid: "damaged",
      programUuid: PROGRAM,
      payload: "{}",
    }),
  );
  await expect(t.action(backfill, {})).rejects.toThrow(
    "Cannot derive the columns of purchaseOrders row damaged.",
  );
  const rows = await t.run((ctx) => ctx.db.query("purchaseOrders").collect());
  expect(rows.map((r) => r.numberValue)).toEqual([undefined, undefined]);
  await expectDerivedColumns(t, "partsRequests", ["request-1"]);
});

describe("the recordNumbers rebuild", () => {
  it("writes a row for each work order and live job card, none for an archived card, and no change-log row", async () => {
    const t = await olderRows();
    const audit = await t.run((ctx) => ctx.db.query("audit").collect());
    expect(await t.action(rebuild, {})).toEqual({
      missing: 2,
      tables: { workOrders: 1, taskCards: 1, recordNumbers: 0 },
    });
    expect(await numberRows(t)).toEqual([
      { aircraftUuid: N206, kind: "workOrder", key: "wo-1", uuid: ORDER },
      { aircraftUuid: N206, kind: "taskCard", key: "jc-1", uuid: CARD },
    ]);
    expect(await t.run((ctx) => ctx.db.query("audit").collect())).toEqual(
      audit,
    );
  });

  it("finds nothing missing on a second run, and changes nothing", async () => {
    const t = await olderRows();
    await t.action(rebuild, {});
    const rows = await numberRows(t);
    expect(await t.action(rebuild, {})).toEqual({
      missing: 0,
      tables: { workOrders: 0, taskCards: 0, recordNumbers: 0 },
    });
    expect(await numberRows(t)).toEqual(rows);
  });

  it("corrects a stale row and deletes one no live record holds", async () => {
    const t = await olderRows();
    await t.action(rebuild, {});
    await t.run(async (ctx) => {
      const order = await ctx.db
        .query("recordNumbers")
        .withIndex("uuid", (q) => q.eq("uuid", ORDER))
        .unique();
      await ctx.db.patch(order!._id, { key: "wo-2" });
      await ctx.db.insert("recordNumbers", {
        aircraftUuid: N182,
        kind: "taskCard",
        key: "jc-1",
        uuid: ARCHIVED_CARD,
      });
    });
    expect(await t.action(rebuild, {})).toEqual({
      missing: 2,
      tables: { workOrders: 1, taskCards: 0, recordNumbers: 1 },
    });
    expect((await numberRows(t)).map((r) => [r.uuid, r.key])).toEqual([
      [ORDER, "wo-1"],
      [CARD, "jc-1"],
    ]);
  });

  it("names a row whose payload its schema refuses", async () => {
    const t = await olderRows();
    await t.run((ctx) =>
      ctx.db.insert("taskCards", {
        uuid: "damaged",
        aircraftUuid: N206,
        payload: "{}",
      }),
    );
    await expect(t.action(rebuild, {})).rejects.toThrow(
      "Cannot derive the columns of taskCards row damaged.",
    );
  });
});

async function numberRows(t: ReturnType<typeof convexTest>) {
  const rows = await t.run((ctx) => ctx.db.query("recordNumbers").collect());
  return rows.map(({ _id, _creationTime, ...row }) => row);
}

describe("readyDraftJobCards", () => {
  const OTHER_PROGRAM = "other-program";
  const OTHER_AIRCRAFT = "other-aircraft";
  const NOW = Date.parse("2026-12-03T15:00:00Z");
  // More drafts than one page switches, so the run has to go on to the next.
  const MANY_DRAFTS = 30;
  const readyDrafts = makeFunctionReference<
    "action",
    { dryRun?: boolean },
    { changed: number; remaining: number }
  >("migrations:readyDraftJobCards");
  const readyDraftsPage = makeFunctionReference<
    "mutation",
    { cursor: string | null; dryRun: boolean },
    { drafts: number; cursor: string | null }
  >("migrations:readyDraftJobCardsPage");
  // Each page is one transaction, which Convex bounds in reads and writes.
  const PAGE_SIZE = 25;
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const card = (n: number, patch: Partial<TaskCard> = {}) =>
    taskCardSchema.parse({
      ...taskCardDefaults(N206),
      status: "draft",
      uuid: id(n),
      version: 3,
      cardNumber: `JC-${n}`,
      title: "Replace the fuel filter",
      createdAt: 1,
      updatedAt: 1,
      createdBy: "seed",
      technicianSignoff: null,
      inspectionSignoff: null,
      stepSignoffs: {},
      ...patch,
    });
  const order = (n: number, status: WorkOrder["status"]) =>
    workOrderSchema.parse({
      uuid: id(n),
      version: 1,
      number: `WO-${n}`,
      aircraftUuid: N206,
      dateOpened: "2026-01-01",
      supervisor: "Chief inspector",
      scope: "Annual inspection",
      priority: "routine",
      status,
      completionDate: status === "completed" ? "2026-01-02" : "",
      releaseOutcome: "",
      recordedAt: 1,
      createdBy: "seed",
      aircraft: {
        registration: "N206MA",
        make: "Cessna",
        model: "206",
        serial: "1",
        totalSeconds: 0,
        hobbs: 0,
        tach: 0,
        meter: "hobbs",
        cycles: 0,
      },
      componentReadings: [],
      tasks: [],
    });
  const OPEN = 101;
  const COMPLETED = 102;
  const CANCELLED = 103;
  // The drafts the switch takes, then the cards it must leave as they are.
  const switched = [
    card(1),
    card(2, { workOrderUuid: id(OPEN) }),
    card(3, { aircraftUuid: OTHER_AIRCRAFT }),
    ...Array.from({ length: MANY_DRAFTS }, (_, n) => card(200 + n)),
  ];
  const left = [
    card(11, { workOrderUuid: id(COMPLETED) }),
    card(12, { workOrderUuid: id(CANCELLED) }),
    card(13, { workOrderUuid: id(999) }),
    card(14, { inspectionUuid: demoSnapshot().inspections[0].uuid }),
    card(15, { status: "ready" }),
    card(16, { status: "canceled" }),
    // The same uuid as an archived card: archived cards are read-only.
    card(17),
    card(19, {
      technicianSignoff: { userId: "tech", name: "Tech", at: 1 },
    }),
    card(20, {
      stepSignoffs: { step: { userId: "tech", name: "Tech", at: 1 } },
    }),
    card(21, { aircraftUuid: "aircraft-not-on-record" }),
  ];
  const archived = [card(17), card(18)];

  async function seeded() {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const demo = demoSnapshot();
      for (const a of demo.aircraft) await ctx.db.insert("aircraft", a);
      await ctx.db.insert("aircraft", {
        ...demo.aircraft[0],
        uuid: OTHER_AIRCRAFT,
        registration: "N999ZZ",
        programUuid: OTHER_PROGRAM,
      });
      for (const [n, status] of [
        [OPEN, "open"],
        [COMPLETED, "completed"],
        [CANCELLED, "cancelled"],
      ] as const)
        await ctx.db.insert(
          "workOrders",
          encode("workOrders", order(n, status)),
        );
      // The first as a row written before the derived columns existed.
      const [first, ...rest] = [...switched, ...left];
      await ctx.db.insert("taskCards", {
        uuid: first.uuid,
        aircraftUuid: first.aircraftUuid,
        payload: JSON.stringify(first),
      });
      for (const c of rest)
        await ctx.db.insert("taskCards", encode("taskCards", c));
      for (const c of archived)
        await ctx.db.insert(
          "archivedTaskCards",
          encode("archivedTaskCards", c),
        );
    });
    return t;
  }
  // The cards as stored, without decoding: one test stores a damaged row.
  const stored = (t: ReturnType<typeof convexTest>) =>
    t.run(async (ctx) => {
      const payloads = async (table: "taskCards" | "archivedTaskCards") =>
        (await ctx.db.query(table).collect()).map(
          (row) => JSON.parse(row.payload) as TaskCard,
        );
      return {
        cards: await payloads("taskCards"),
        archived: await payloads("archivedTaskCards"),
        audit: await ctx.db.query("audit").collect(),
      };
    });

  it("switches every draft job card on live work to Ready, page by page, as a save would", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const t = await seeded();
    expect(await t.action(readyDrafts, {})).toEqual({
      changed: switched.length,
      remaining: 0,
    });
    const after = (await stored(t)).cards.slice(0, switched.length);
    // Only the status, the version and the time of the change differ.
    expect(after).toEqual(
      switched.map((c, n) => ({
        ...c,
        status: "ready",
        version: c.version + 1,
        updatedAt: after[n].updatedAt,
      })),
    );
    expect(after.every((c) => c.updatedAt >= NOW)).toBe(true);
    const uuids = switched.map((c) => c.uuid);
    await expectDerivedColumns(t, "taskCards", uuids);
    await expectRecordNumbers(t, "taskCards", uuids);
  });

  it("switches at most 25 cards in one transaction, and says where to go on", async () => {
    const t = await seeded();
    const first = await t.mutation(readyDraftsPage, {
      cursor: null,
      dryRun: false,
    });
    expect(first.drafts).toBe(PAGE_SIZE);
    expect(first.cursor).not.toBeNull();
    const { audit } = await stored(t);
    expect(audit.map((row) => row.entityUuid)).toEqual(
      switched.slice(0, PAGE_SIZE).map((c) => c.uuid),
    );
  });

  it("leaves templates, cards on closed work orders, archived and other cards as they are", async () => {
    const t = await seeded();
    await t.action(readyDrafts, {});
    const after = await stored(t);
    expect(after.cards.slice(switched.length)).toEqual(left);
    expect(after.archived).toEqual(archived);
    expect(after.audit.map((row) => row.entityUuid)).toEqual(
      switched.map((c) => c.uuid),
    );
  });

  it("records each switch in the change log, by the system, under the card's own Flight Program", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const t = await seeded();
    await t.action(readyDrafts, {});
    const { cards, audit } = await stored(t);
    const rowFor = (c: TaskCard) =>
      audit.find((row) => row.entityUuid === c.uuid)!;
    expect(rowFor(switched[0])).toMatchObject({
      actorId: "system",
      action: "taskCard.save",
      aircraftUuid: N206,
      programUuid: PROGRAM,
      reason:
        "Switched from Draft to Ready with every draft job card: new job cards start as Ready.",
    });
    expect(rowFor(switched[2])).toMatchObject({
      aircraftUuid: OTHER_AIRCRAFT,
      programUuid: OTHER_PROGRAM,
    });
    for (const c of switched) {
      const row = rowFor(c);
      expect(row.at).toBeGreaterThanOrEqual(NOW);
      expect(JSON.parse(row.before!)).toEqual(c);
      expect(JSON.parse(row.after!)).toEqual(
        cards.find((x) => x.uuid === c.uuid),
      );
    }
  });

  it("counts without changing on a dry run, and finds nothing to change on a second run", async () => {
    const t = await seeded();
    const before = await stored(t);
    expect(await t.action(readyDrafts, { dryRun: true })).toEqual({
      changed: 0,
      remaining: switched.length,
    });
    expect(await stored(t)).toEqual(before);
    await t.action(readyDrafts, {});
    const once = await stored(t);
    expect(await t.action(readyDrafts, {})).toEqual({
      changed: 0,
      remaining: 0,
    });
    expect(await stored(t)).toEqual(once);
  });

  it.each([
    ["job card", "taskCards", card(1)],
    ["work order", "workOrders", card(2, { workOrderUuid: "damaged" })],
  ] as const)(
    "names a %s it cannot read, switching no card on that page",
    async (name, table, draft) => {
      const t = convexTest(schema, modules);
      await t.run(async (ctx) => {
        await ctx.db.insert("taskCards", encode("taskCards", draft));
        await ctx.db.insert(table, {
          uuid: "damaged",
          aircraftUuid: N206,
          payload: "{}",
        });
      });
      const before = await stored(t);
      await expect(t.action(readyDrafts, {})).rejects.toThrow(
        `Cannot read ${name} damaged.`,
      );
      expect(await stored(t)).toEqual(before);
    },
  );
});

describe("a board group stored before board groups were retired", () => {
  type Run = Record<string, never>;
  const migrations = [
    backfill,
    rebuild,
    makeFunctionReference<"action", Run, unknown>(
      "migrations:rebuildCostLedger",
    ),
    makeFunctionReference<"action", Run, unknown>(
      "migrations:reconcileCostLedger",
    ),
    makeFunctionReference<"action", Run, unknown>(
      "migrations:readyDraftJobCards",
    ),
  ];

  it.each(RETIRED_BOARD_KINDS)(
    "is left as stored by every migration: %s",
    async (kind) => {
      const t = await olderRows();
      await t.run((ctx) =>
        ctx.db.insert("groups", retiredBoardFields(kind, PROGRAM, N206)),
      );
      const groups = () => t.run((ctx) => ctx.db.query("groups").collect());
      const before = await groups();
      expect(before.filter((g) => g.board)).toHaveLength(1);
      for (const migration of migrations) await t.action(migration, {});
      expect(await groups()).toEqual(before);
    },
  );
});
