/**
 * Responsibility: Pins what one page of a Flight Program's change log
 *   (History, auditHistory.page) reads at one and ten times the history,
 *   for a program administrator and a member who reads two aircraft: the
 *   first page, one from halfway back, and the last; and a page from a
 *   fleet whose rows the program's index misses overlap in time.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex (auditHistory, schema), tests/fixtures/changeLog,
 *   src/domain/auditHistory.
 *
 * Documents, bytes and index ranges are convex-test's transaction metrics.
 * Change-log rows and the index ranges by table are counted on the way to
 * the database, so a row read twice in one request counts twice
 * (docs/history-paging.md, "History's pages").
 */
import { convexTest, type TestConvex } from "convex-test";
import { beforeAll, describe, expect, it } from "vitest";
import schema from "./schema";
import { page } from "./auditHistory";
import type { QueryCtx } from "./_generated/server";
import {
  AUDIT_PAGE_SIZE,
  MAX_AUDIT_PAGE_SIZE,
  type AuditPage,
} from "../src/domain/auditHistory";
import {
  FLEET_BOUNDARY,
  insertFleet,
  insertLog,
  LOG_PROGRAM,
  overlappingLog,
  seedLogWorld,
  steadyHalfway,
  steadyLog,
  type LogCallers,
} from "../tests/fixtures/changeLog";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const SIZES = [1, 10] as const;
const CALLERS = ["admin", "member"] as const;
const PAGES = ["first", "deep", "last"] as const;
// Rows below the last page's cursor: fewer than a page, all from ranges the
// program's index misses, so each of those ranges is read to its end.
const LAST_ROWS = 30;
// A fleet as large as a big operator's, each aircraft with rows of no
// program and of both other programs, overlapping in time: 10 rows of each
// range at one times the history.
const FLEET_AIRCRAFT = 30;
const FLEET_RANGE_ROWS = 10;
// The largest page for the administrator, who sees every missed row; the
// usual page for the member, who sees two aircraft's.
const FLEET_PAGE = { admin: MAX_AUDIT_PAGE_SIZE, member: AUDIT_PAGE_SIZE };
// Up to about 9,000 rows of 1 KB at ten times; convex-test scans a table for
// each index range.
const SEED_TIMEOUT_MS = 300_000;
// The plan's bar for a bounded read (ADR-0013): within 10% of the smaller
// history.
const FLAT = 1.1;
// The tables the visibility rule looks a hidden row's record up in.
const LOOKUP_TABLES = ["costs", "partsRequests", "purchaseOrders"];

type Caller = (typeof CALLERS)[number];
type PageName = (typeof PAGES)[number];
type Handler = (ctx: QueryCtx, args: object) => Promise<AuditPage>;

/** What one page request read, and the rows it returned. */
interface Reads {
  documents: number;
  bytes: number;
  indexRanges: number;
  /** Index ranges of the change log: its indexes, and rows read by id. */
  changeLogRanges: number;
  /** Index ranges looking up the records hidden rows name. */
  lookupRanges: number;
  /** Change-log rows read, each time it is read. */
  changeLogRows: number;
  /** Distinct change-log rows read. */
  distinctRows: number;
  returned: number;
  isDone: boolean;
}

const reads = new Map<string, Reads>();

beforeAll(async () => {
  for (const size of SIZES) await measureSize(size);
  for (const size of SIZES) await measureFleet(size);
}, SEED_TIMEOUT_MS);

it("matches the recorded reads", async () => {
  await expect(
    JSON.stringify(Object.fromEntries(reads), null, 1),
  ).toMatchFileSnapshot("./__golden__/auditPageCost.json");
});

const cases = SIZES.flatMap((size) =>
  CALLERS.flatMap((caller) => PAGES.map((name) => ({ size, caller, name }))),
);

describe("one page of the program's change log", () => {
  it.each(cases.filter(({ name }) => name !== "last"))(
    "returns a whole page: $caller's $name page at $size×",
    ({ size, caller, name }) =>
      expect(readsOf(size, caller, name)).toMatchObject({
        returned: AUDIT_PAGE_SIZE,
        isDone: false,
      }),
  );

  it.each(SIZES)("ends with the last page at %i×", (size) => {
    for (const caller of CALLERS)
      expect(readsOf(size, caller, "last").isDone).toBe(true);
  });

  it.each(cases)(
    "reads each change-log row once: $caller's $name page at $size×",
    ({ size, caller, name }) => {
      const { changeLogRows, distinctRows } = readsOf(size, caller, name);
      expect(changeLogRows).toBe(distinctRows);
    },
  );

  it.each(CALLERS.flatMap((caller) => PAGES.map((name) => ({ caller, name }))))(
    "reads the same at ten times the history: $caller's $name page",
    ({ caller, name }) => {
      const [one, ten] = SIZES.map((size) => readsOf(size, caller, name));
      expect(ten.indexRanges).toBe(one.indexRanges);
      expect(ten.changeLogRows).toBe(one.changeLogRows);
      expect(ten.documents).toBeLessThanOrEqual(one.documents * FLAT);
      expect(ten.bytes).toBeLessThanOrEqual(one.bytes * FLAT);
    },
  );
});

// Each missed range is read only as far as the page takes rows from it, not
// a page's worth each, so the page fills and reads the same at any size.
describe("a page from a fleet whose missed rows overlap in time", () => {
  it.each(SIZES.flatMap((size) => CALLERS.map((caller) => ({ size, caller }))))(
    "returns a whole page, each row read once: $caller at $size×",
    ({ size, caller }) => {
      const read = fleetReadsOf(size, caller);
      expect(read).toMatchObject({
        returned: FLEET_PAGE[caller],
        isDone: false,
      });
      expect(read.changeLogRows).toBe(read.distinctRows);
    },
  );

  it.each(CALLERS)("reads the same at ten times the history: %s", (caller) => {
    const [one, ten] = SIZES.map((size) => fleetReadsOf(size, caller));
    expect(ten.documents).toBeLessThanOrEqual(one.documents * FLAT);
    expect(ten.bytes).toBeLessThanOrEqual(one.bytes * FLAT);
    expect(ten.indexRanges).toBeLessThanOrEqual(one.indexRanges * FLAT);
  });
});

function readsOf(size: number, caller: Caller, name: PageName): Reads {
  return reads.get(`${caller}.${name}.${size}x`)!;
}

function fleetReadsOf(size: number, caller: Caller): Reads {
  return reads.get(`fleet.${caller}.${size}x`)!;
}

async function measureSize(size: number) {
  const t = convexTest(schema, modules);
  const callers = await t.run(seedLogWorld);
  await t.run((ctx) => insertLog(ctx, steadyLog(size)));
  const cursors = {
    first: null,
    deep: await halfwayBack(t, size),
    last: await nearTheEnd(t),
  };
  for (const caller of CALLERS)
    for (const name of PAGES)
      reads.set(
        `${caller}.${name}.${size}x`,
        await measurePage(t, callers[caller as keyof LogCallers], {
          programUuid: LOG_PROGRAM,
          cursor: cursors[name],
          numItems: AUDIT_PAGE_SIZE,
        }),
      );
}

// From the program's first own row down, every row is in a missed range.
async function measureFleet(size: number) {
  const t = convexTest(schema, modules);
  const callers = await t.run(seedLogWorld);
  const fleet = await t.run((ctx) => insertFleet(ctx, FLEET_AIRCRAFT));
  const log = overlappingLog(fleet, FLEET_RANGE_ROWS * size);
  await t.run((ctx) => insertLog(ctx, log));
  const cursor = await firstRowTime(t, FLEET_BOUNDARY);
  for (const caller of CALLERS)
    reads.set(
      `fleet.${caller}.${size}x`,
      await measurePage(t, callers[caller as keyof LogCallers], {
        programUuid: LOG_PROGRAM,
        cursor,
        numItems: FLEET_PAGE[caller],
      }),
    );
}

// A cursor halfway back through the history, as the previous page ending
// there would return.
function halfwayBack(
  t: TestConvex<typeof schema>,
  size: number,
): Promise<string> {
  return firstRowTime(t, steadyHalfway(size));
}

// The creation time of a record's first row, as a cursor.
async function firstRowTime(
  t: TestConvex<typeof schema>,
  entityUuid: string,
): Promise<string> {
  const first = await t.run((ctx) =>
    ctx.db
      .query("audit")
      .withIndex("entity", (q) => q.eq("entityUuid", entityUuid))
      .first(),
  );
  return String(first!._creationTime);
}

async function nearTheEnd(t: TestConvex<typeof schema>): Promise<string> {
  const rows = await t.run((ctx) => ctx.db.query("audit").collect());
  return String(rows[LAST_ROWS]._creationTime);
}

// Convex keeps a registered function's handler on `_handler`; calling it
// inside a test query is the only way to read that query's metrics after it.
function measurePage(
  t: TestConvex<typeof schema>,
  subject: string,
  args: object,
): Promise<Reads> {
  return t.withIdentity({ subject }).query(async (ctx) => {
    const tally = new ReadTally(ctx.db);
    const handler = (page as unknown as { _handler: Handler })._handler;
    const result = await handler({ ...ctx, db: tally.db }, args);
    const metrics = await ctx.meta.getTransactionMetrics();
    return {
      documents: metrics.documentsRead.used,
      bytes: metrics.bytesRead.used,
      indexRanges: metrics.databaseQueries.used,
      ...tally.counts(),
      returned: result.page.length,
      isDone: result.isDone,
    };
  });
}

/**
 * Counts what a request asks the database for, by wrapping its reader: the
 * change-log rows each query and lookup by id returns, and the index ranges
 * of the change log and of the records the visibility rule looks up.
 */
class ReadTally {
  readonly db: QueryCtx["db"];
  private readonly rows: string[] = [];
  private readonly ranges = new Map<string, number>();

  constructor(private readonly reader: QueryCtx["db"]) {
    this.db = new Proxy(reader, {
      get: (target, key) => {
        if (key === "query") return (table: string) => this.query(table);
        if (key === "get") return (...args: unknown[]) => this.get(args);
        return Reflect.get(target, key, target);
      },
    });
  }

  counts() {
    const lookups = LOOKUP_TABLES.map((table) => this.ranges.get(table) ?? 0);
    return {
      changeLogRanges: this.ranges.get("audit") ?? 0,
      lookupRanges: lookups.reduce((sum, n) => sum + n, 0),
      changeLogRows: this.rows.length,
      distinctRows: new Set(this.rows).size,
    };
  }

  private query(table: string) {
    this.ranges.set(table, (this.ranges.get(table) ?? 0) + 1);
    const query = this.reader.query(table as "audit");
    return table === "audit" ? this.tap(query) : query;
  }

  private async get(args: unknown[]) {
    const get = this.reader.get as (...a: unknown[]) => Promise<unknown>;
    const doc = await get.apply(this.reader, args);
    if (isChangeLogRow(this.reader, doc)) {
      this.ranges.set("audit", (this.ranges.get("audit") ?? 0) + 1);
      this.rows.push(doc._id);
    }
    return doc;
  }

  // A query builder whose every step stays tapped, and whose results are
  // recorded as change-log rows.
  private tap<Q extends object>(builder: Q): Q {
    return new Proxy(builder, {
      get: (target, key) => {
        const member = Reflect.get(target, key, target);
        if (typeof member !== "function") return member;
        return (...args: unknown[]) => this.follow(member.apply(target, args));
      },
    });
  }

  private follow(result: unknown): unknown {
    if (result instanceof Promise) return result.then((r) => this.record(r));
    return typeof result === "object" && result ? this.tap(result) : result;
  }

  private record<R>(result: R): R {
    const docs = Array.isArray(result) ? result : [result];
    for (const doc of docs) if (doc?._id) this.rows.push(doc._id);
    return result;
  }
}

function isChangeLogRow(
  reader: QueryCtx["db"],
  doc: unknown,
): doc is { _id: string } {
  const id = (doc as { _id?: string } | null)?._id;
  return !!id && reader.normalizeId("audit", id) !== null;
}
