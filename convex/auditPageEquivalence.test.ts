/**
 * Responsibility: Pins History's merged change-log page equal to the earlier
 *   scan, page by page and cursor by cursor, over random histories with
 *   transfers between Flight Programs, for every kind of caller; and the
 *   Weekly summary, which reads the same ranges, to the rows those pages show.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex (auditHistory, programs, schema),
 *   tests/fixtures (changeLog, legacyAuditPage), src/domain (auditHistory,
 *   auditSummary, model).
 *
 * Short of its budgets (4,000 rows read, 100 records looked up), a page must
 * be the same; the histories stay inside both, and each page checks that
 * neither side was cut short.
 */
import { convexTest, type TestConvex } from "convex-test";
import { ConvexError } from "convex/values";
import { expect, it } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import type { AuditFilter, AuditPage } from "../src/domain/auditHistory";
import { summarizeAudit } from "../src/domain/auditSummary";
import type { AuditEntry } from "../src/domain/model";
import {
  ABOVE_PROGRAM,
  ALL_LOG_AIRCRAFT,
  BELOW_PROGRAM,
  insertLog,
  LOG_AIRCRAFT,
  LOG_LOCATIONS,
  LOG_PROGRAM,
  randomLog,
  seededOwners,
  seededRandom,
  seedLogWorld,
  type LogCallers,
  type LogRow,
} from "../tests/fixtures/changeLog";
import {
  legacyAuditPage,
  type LegacyPageArgs,
} from "../tests/fixtures/legacyAuditPage";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
// Random rows between one transfer and the next.
const STRETCH_ROWS = 120;
const PAGE_SIZES = [1, 2, 7, 20, 50, 100];
// More pages than any history here needs at one row a page.
const MAX_PAGES = 1000;
// Eight histories of about 600 rows, each paged by six callers with both
// readers, take a minute or more in convex-test on a shared machine.
const SEED_TIMEOUT_MS = 300_000;
const DAY_MS = 86_400_000;
const [FIRST, , THIRD] = LOG_AIRCRAFT[LOG_PROGRAM];
const [OTHER] = LOG_AIRCRAFT[ABOVE_PROGRAM];
// Each moves records between programs as the system administrator would;
// the random seeds make these moves in a random order.
const TRANSFERS: readonly Move[] = [
  { kind: "aircraft", uuid: OTHER, to: LOG_PROGRAM },
  { kind: "aircraft", uuid: THIRD, to: BELOW_PROGRAM },
  { kind: "location", uuid: LOG_LOCATIONS[BELOW_PROGRAM], to: LOG_PROGRAM },
  { kind: "aircraft", uuid: LOG_AIRCRAFT[BELOW_PROGRAM][0], to: LOG_PROGRAM },
];
// Records that leave a program and come back, in this order: the member's
// first aircraft through both other programs, and the program's location
// out to the program above twice, so that program lists rows twice.
const ROUND_TRIPS: readonly Move[] = [
  { kind: "aircraft", uuid: FIRST, to: BELOW_PROGRAM },
  { kind: "location", uuid: LOG_LOCATIONS[LOG_PROGRAM], to: ABOVE_PROGRAM },
  { kind: "aircraft", uuid: FIRST, to: LOG_PROGRAM },
  { kind: "location", uuid: LOG_LOCATIONS[LOG_PROGRAM], to: LOG_PROGRAM },
  { kind: "aircraft", uuid: OTHER, to: LOG_PROGRAM },
  { kind: "location", uuid: LOG_LOCATIONS[LOG_PROGRAM], to: ABOVE_PROGRAM },
  { kind: "aircraft", uuid: FIRST, to: ABOVE_PROGRAM },
  { kind: "aircraft", uuid: OTHER, to: BELOW_PROGRAM },
  { kind: "aircraft", uuid: FIRST, to: LOG_PROGRAM },
];
const ROUND_TRIP_SEED = 9;
// Each caller pages the program they work in; in Unassigned records, none.
const CALLERS: [keyof LogCallers, string | undefined][] = [
  ["admin", LOG_PROGRAM],
  ["member", LOG_PROGRAM],
  ["belowAdmin", BELOW_PROGRAM],
  ["aboveAdmin", ABOVE_PROGRAM],
  ["system", LOG_PROGRAM],
  ["unassigned", undefined],
];

type Convex = TestConvex<typeof schema>;
/** One transfer: a record and the program it moves to. */
interface Move {
  kind: "aircraft" | "location";
  uuid: string;
  to: string;
}
type Client = ReturnType<Convex["withIdentity"]>;
/** What one reader answered for one request. */
type Answer<T> = T | { refused: unknown };

it.each(SEEDS)(
  "pages a random history with transfers as the earlier scan did (seed %i)",
  async (seed) => {
    const random = seededRandom(seed);
    const moves = [...TRANSFERS].sort(() => random() - 0.5);
    await compareHistory(random, moves);
  },
  SEED_TIMEOUT_MS,
);

it(
  "pages a history of records moved out of a program and back as the earlier scan did",
  () => compareHistory(seededRandom(ROUND_TRIP_SEED), ROUND_TRIPS),
  SEED_TIMEOUT_MS,
);

// Seeds a history with these moves and has every caller page it with both
// readers.
async function compareHistory(random: () => number, moves: readonly Move[]) {
  const { t, callers, rows } = await seedHistory(random, moves);
  let compared = 0;
  for (const [caller, programUuid] of CALLERS) {
    const as = t.withIdentity({ subject: callers[caller] });
    const pick = <T>(items: readonly T[]) =>
      items[Math.floor(random() * items.length)];
    const size = () => pick(PAGE_SIZES);
    const log = await comparePages(as, { programUuid }, size);
    await compareSummary(as, programUuid, log);
    const aircraftUuid = pick(ALL_LOG_AIRCRAFT);
    const aircraft = await comparePages(
      as,
      { programUuid, aircraftUuid },
      size,
    );
    const { entityUuid } = pick(rows);
    const record = await comparePages(as, { programUuid, entityUuid }, size);
    compared += log.length + aircraft.length + record.length;
  }
  // Enough of each history reached the pages for the check to mean
  // something: about half of its rows for each program-wide caller.
  expect(compared).toBeGreaterThan(rows.length);
}

// Seeds the world, then random rows between the moves, each row tagged as
// its writer would by where its aircraft or location is then.
async function seedHistory(random: () => number, moves: readonly Move[]) {
  const t = convexTest(schema, modules);
  const callers = await t.run(seedLogWorld);
  const owners = seededOwners();
  const rows: LogRow[] = [];
  for (const transfer of [...moves, undefined]) {
    const stretch = randomLog(random, STRETCH_ROWS, (uuid) => owners.get(uuid));
    await t.run((ctx) => insertLog(ctx, stretch));
    rows.push(...stretch);
    if (!transfer) break;
    await moveRecord(t, callers.mover, owners.get(transfer.uuid), transfer);
    owners.set(transfer.uuid, transfer.to);
  }
  return { t, callers, rows };
}

async function moveRecord(
  t: Convex,
  mover: string,
  from: string | undefined,
  move: Move,
) {
  const as = t.withIdentity({ subject: mover });
  await as.mutation(api.programs.select, { programUuid: from ?? "" });
  await as.mutation(api.programs.transfer, {
    programUuid: from,
    kind: move.kind,
    uuid: move.uuid,
    destination: move.to,
    reason: "Moved to another base",
  });
}

// Pages one request to its end with both readers, page sizes drawn as it
// goes, each page continuing from the cursor both returned.
async function comparePages(
  as: Client,
  filter: AuditFilter & { programUuid?: string },
  size: () => number,
): Promise<AuditEntry[]> {
  let cursor: string | null = null;
  const entries: AuditEntry[] = [];
  for (let pages = 0; pages < MAX_PAGES; pages++) {
    const request: LegacyPageArgs = { ...filter, cursor, numItems: size() };
    const merged = await answer(as.query(api.auditHistory.page, request));
    const earlier = await answer(
      as.query((ctx) => legacyAuditPage(ctx, request)),
    );
    expect(merged, JSON.stringify(request)).toEqual(earlier);
    if ("refused" in earlier) return entries;
    expect(isCutShort(earlier, request.numItems)).toBe(false);
    entries.push(...earlier.page);
    if (earlier.isDone) return entries;
    cursor = earlier.continueCursor;
  }
  throw new Error("History did not finish paging.");
}

// A summary over days around now holds the whole history, so it counts
// exactly the rows the program's pages show; a caller who may not ask for
// one is refused, as before.
async function compareSummary(
  as: Client,
  programUuid: string | undefined,
  log: AuditEntry[],
) {
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  const period = {
    from: new Date(today - DAY_MS).toISOString().slice(0, 10),
    to: new Date(today + DAY_MS).toISOString().slice(0, 10),
    fromMs: today - DAY_MS,
    toMs: today + 2 * DAY_MS,
  };
  const result = await answer(
    as.query(api.auditHistory.summary, { programUuid, ...period }),
  );
  if ("refused" in result) return;
  expect(result.truncated).toBe(false);
  expect(result.summary).toEqual(summarizeAudit(log, period));
}

async function answer<T>(request: Promise<T>): Promise<Answer<T>> {
  try {
    return await request;
  } catch (error) {
    // A refusal is an answer to compare: the same for both, or a failure.
    if (error instanceof Error && error.name === "ConvexError")
      return { refused: (error as ConvexError<string>).data };
    throw error;
  }
}

// Short and not done: a budget ran out before the page filled.
function isCutShort({ page, isDone }: AuditPage, numItems: number) {
  return !isDone && page.length < numItems;
}
