/**
 * Responsibility: Pages the change log for History: a Flight Program's,
 *   an aircraft's or a record's entries, newest first; and summarizes a
 *   period of it for Flight Program administrators.
 * Layer: Server. Two public queries; they read only entries the snapshot's
 *   visibility rules let the caller see, loading the cost records, parts
 *   requests and purchase orders that rule reads only as rows name them.
 * Dependencies: convex/programContext, convex/auditMerge,
 *   convex/collections, convex/recordsZone, convex/userErrors, src/domain
 *   (programs, auditHistory, auditSummary, model, recordsTimeZone).
 */
import { ConvexError, v } from "convex/values";
import { query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import {
  checkContext,
  managementDocs,
  checklistDocs,
  componentTemplateDocs,
  componentSetupDocs,
  inspectionTemplateDocs,
  expiringItemDocs,
} from "./programContext";
import {
  AuditMerge,
  oneIndex,
  programIndexes,
  type AuditSources,
} from "./auditMerge";
import { decode } from "./collections";
import { recordsZone } from "./recordsZone";
import {
  activeProgram,
  auditVisible,
  programPermission,
  readsAccountWideAudit,
} from "../src/domain/programs";
import {
  assertSummaryPeriod,
  summarizeAudit,
  type AuditSummaryResult,
  type SummaryPeriod,
} from "../src/domain/auditSummary";
import { exposeRejections } from "./userErrors";
import {
  canPageAuditFilter,
  clampAuditPageSize,
  HISTORY_NOT_FOUND,
  MAX_AUDIT_PAGE_SIZE,
  type AuditFilter,
  type AuditPage,
} from "../src/domain/auditHistory";
import type { AuditEntry, Snapshot } from "../src/domain/model";
import { midnightInZone } from "../src/domain/recordsTimeZone";

// Entries read per request before a page is returned short; only reached when
// a long run of the caller's own program index is hidden from them. The
// summary reads no more rows either, and says when the period was cut short.
const SCAN_BUDGET = 4000;
// The records the summary looks up by uuid, three index ranges each, to
// decide which rows a caller may see before it reports the period cut short,
// as it does past SCAN_BUDGET.
const LOOKUP_BUDGET = 100;
const MIB = 1024 * 1024;
// What a summary reads in all, as Convex counts bytes, before it stops and
// says the period was cut short: the plan's 4 MiB bar (a quarter of Convex's
// 16 MiB read limit, ADR-0013) less 1 MiB for the round that crosses it. At
// the size test's volume a month fits, with change-log rows of 2 to 4 KB.
const SUMMARY_READ_BUDGET = 3 * MIB;
// Rows a summary source reads per page: the round that crosses the budget
// reads a page from a source or two, which stays within its 1 MiB margin
// for rows up to 20 KB. The load test's rows average 3.7 KB; its largest, a
// work order's before and after, is 15 KB.
const SUMMARY_PAGE_ROWS = 25;
// The most rows a History page's read takes from one source: the largest
// page and the row after it, so a long run of hidden rows takes few reads.
const MOST_PAGE_READ_ROWS = MAX_AUDIT_PAGE_SIZE + 1;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
// The furthest any time zone's midnight lies from UTC midnight (UTC+14 and
// UTC-12): local day bounds further than this do not belong to their date.
const MAX_UTC_OFFSET_MS = 14 * HOUR_MS;

type CanSee = (entry: AuditEntry) => boolean;
/** The records the visibility rule looks up by uuid, as rows name them. */
type NamedRecords = {
  [K in "costs" | "partsRequests" | "purchaseOrders"]: NonNullable<Snapshot[K]>;
};
type Scan = {
  visible: Doc<"audit">[];
  exhausted: boolean;
  // The row the scan stopped at, which the caller may not be able to see.
  floor: Doc<"audit"> | undefined;
};

/**
 * Pages the change log newest first: one record's entries, one aircraft's, or
 * the whole program's (its own index, the rows transfers brought in, and
 * each visible aircraft's rows the program's index misses), each row read
 * once (convex/auditMerge). Hidden entries never fill a page, decide
 * `isDone` or show in a cursor (S12): a page cut short by the scan budget
 * resumes from the row the scan stopped at, named by its opaque id, not its
 * time.
 *
 * @param programUuid - The caller's active Flight Program.
 * @param entityUuid - Only this record's entries.
 * @param aircraftUuid - Only this aircraft's entries; with `entityUuid`, the
 *   record's entries on this aircraft.
 * @param cursor - The previous page's `continueCursor`, or null: a time, or
 *   after a page cut short, the id of the row to resume below.
 * @param numItems - Page size, as `clampAuditPageSize`.
 * @returns Entries without Convex fields; `isDone` once no visible entry is
 *   left. The page is short and not done after 4,000 entries are read, or
 *   once its rows name more than 100 records to look up.
 * @throws {ConvexError} "History not found." before paging, the same for a
 *   record or aircraft the caller cannot see as for one that does not exist.
 * @throws {Error} "Invalid history cursor."
 * @throws As `checkContext`, first.
 */
export const page = query({
  args: {
    programUuid: v.optional(v.string()),
    entityUuid: v.optional(v.string()),
    aircraftUuid: v.optional(v.string()),
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
  },
  handler: async (ctx, args): Promise<AuditPage> => {
    const state = await checkContext(ctx, args.programUuid);
    const seen = new RowVisibility(
      ctx,
      state,
      await completeRecords(ctx, state),
    );
    const n = clampAuditPageSize(args.numItems);
    const before = await readCursor(ctx, args.cursor);
    await assertFilterVisible(ctx, seen, args);
    const sources = await selectSources(ctx, state, seen.canSee, args);
    const merge = new AuditMerge(ctx, sources, before);
    const shown = (d: Doc<"audit">) =>
      seen.canSee(d) &&
      (!args.aircraftUuid || d.aircraftUuid === args.aircraftUuid);
    const scan = await scanVisible(merge, seen, shown, n);
    return buildPage(scan, n, before);
  },
});

/**
 * Summarizes the program's change log over a period for the weekly review:
 * per-actor counts by action family and notable events
 * (src/domain/auditSummary), from the same entries History pages. Days are
 * the caller's when it sends its local midnights, else the server's (UTC)
 * dates of each entry. Each row is read once, newest first, within the
 * period; an aircraft's rows only when the program's own index misses some.
 *
 * @param programUuid - The caller's active Flight Program.
 * @param from - The first day, as an ISO date.
 * @param to - The last day, inclusive.
 * @param fromMs - The caller's midnight at the start of `from`; with `toMs`.
 *   Without both, days start at midnight in the records time zone.
 * @param toMs - The caller's midnight just after `to`.
 * @returns The summary; `truncated: true` when the call read 3 MiB, 4,000
 *   change-log rows or 100 looked-up records before reaching the period's
 *   start, so its older entries are not counted (narrow the period in that
 *   case); and `accountWide`, true only for a system administrator in
 *   Unassigned records, the one reader of account-wide entries.
 * @throws {ConvexError} "Flight Program administrator required."; "Choose a
 *   start and end date." for a date that is not YYYY-MM-DD, or bounds that
 *   are not that date's midnight in some time zone; "Choose a start date on
 *   or before the end date."
 * @throws As `checkContext`, first.
 */
export const summary = query({
  args: {
    programUuid: v.optional(v.string()),
    from: v.string(),
    to: v.string(),
    fromMs: v.optional(v.number()),
    toMs: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<AuditSummaryResult> => {
    const state = await checkContext(ctx, args.programUuid);
    if (!programPermission(state, "admin"))
      throw new ConvexError("Flight Program administrator required.");
    const period = await parsePeriod(ctx, args);
    const seen = new RowVisibility(
      ctx,
      state,
      await completeRecords(ctx, state),
    );
    const sources = await periodSources(ctx, state, seen.canSee, period);
    const merge = new AuditMerge(ctx, sources, period.toMs);
    const scan = await scanPeriod(ctx, merge, seen);
    const entries = scan.rows.map(
      ({ _id, _creationTime, ...entry }): AuditEntry => entry,
    );
    return {
      summary: summarizeAudit(entries, period),
      truncated: scan.truncated,
      accountWide: readsAccountWideAudit(state),
    };
  },
});

// The program's records the visibility rule reads that do not grow with
// history: inventory and components, checklists, templates and expiring
// dates.
async function completeRecords(
  ctx: QueryCtx,
  state: Snapshot,
): Promise<Partial<Snapshot>> {
  const program = activeProgram(state);
  const asWritten = (docs: { payload: string }[]) =>
    docs.map((d) => JSON.parse(d.payload));
  return {
    management: decode("management", await managementDocs(ctx, program)),
    checklists: decode("checklists", await checklistDocs(ctx, program)),
    componentTemplates: asWritten(await componentTemplateDocs(ctx, program)),
    componentSetups: asWritten(await componentSetupDocs(ctx, program)),
    inspectionTemplates: decode(
      "inspectionTemplates",
      await inspectionTemplateDocs(ctx, program),
    ),
    expiringItems: decode(
      "expiringItems",
      await expiringItemDocs(ctx, program, state.user.isAdmin),
    ),
  };
}

/**
 * History's visibility rule with the cost records, parts requests and
 * purchase orders loaded as the rows ask for them, not all of them
 * (ADR-0013). Those records only ever widen what the rule shows, so a row
 * it hides is decided again once the record the row names is loaded: by
 * uuid, from the program's own records, as the full load would hold it.
 */
class RowVisibility {
  /** The rule over the records loaded so far. */
  canSee: CanSee;
  private named: NamedRecords = {
    costs: [],
    partsRequests: [],
    purchaseOrders: [],
  };
  private readonly sought = new Set<string>();

  constructor(
    private readonly ctx: QueryCtx,
    private readonly state: Snapshot,
    private readonly complete: Partial<Snapshot>,
  ) {
    this.canSee = this.rule();
  }

  /**
   * Loads the records that rows the rule hides so far name.
   *
   * @returns False, loading nothing, when that would pass LOOKUP_BUDGET
   *   records looked up in all; never before the first lookup, so a scan
   *   always gets past its first round.
   */
  async learn(rows: readonly AuditEntry[]): Promise<boolean> {
    const hidden = rows.filter((r) => !this.canSee(r)).map((r) => r.entityUuid);
    return this.lookUp(hidden);
  }

  /**
   * Loads the records with these uuids, as {@link learn} does for rows.
   *
   * @returns False, loading nothing, past LOOKUP_BUDGET.
   */
  async lookUp(uuids: readonly string[]): Promise<boolean> {
    const wanted = [...new Set(uuids)].filter((u) => !this.sought.has(u));
    const over = this.sought.size + wanted.length > LOOKUP_BUDGET;
    if (over && this.sought.size > 0) return false;
    for (const uuid of wanted) this.sought.add(uuid);
    const found = await programRecordsByUuid(this.ctx, this.state, wanted);
    this.named = {
      costs: [...this.named.costs, ...found.costs],
      partsRequests: [...this.named.partsRequests, ...found.partsRequests],
      purchaseOrders: [...this.named.purchaseOrders, ...found.purchaseOrders],
    };
    this.canSee = this.rule();
    return true;
  }

  private rule() {
    return auditVisible({ ...this.state, ...this.complete, ...this.named });
  }
}

// The program's cost records, parts requests and purchase orders with these
// uuids, as the program loaders would return them.
async function programRecordsByUuid(
  ctx: QueryCtx,
  state: Snapshot,
  uuids: string[],
): Promise<NamedRecords> {
  const program = activeProgram(state);
  const ofProgram = async <D extends { programUuid: string }>(
    read: (uuid: string) => Promise<D[]>,
  ) =>
    (await Promise.all(uuids.map(read)))
      .flat()
      .filter((r) => program !== undefined && r.programUuid === program);
  return {
    costs: decode(
      "costs",
      await ofProgram((uuid) =>
        ctx.db
          .query("costs")
          .withIndex("uuid", (q) => q.eq("uuid", uuid))
          .collect(),
      ),
    ),
    partsRequests: decode(
      "partsRequests",
      await ofProgram((uuid) =>
        ctx.db
          .query("partsRequests")
          .withIndex("uuid", (q) => q.eq("uuid", uuid))
          .collect(),
      ),
    ),
    purchaseOrders: decode(
      "purchaseOrders",
      await ofProgram((uuid) =>
        ctx.db
          .query("purchaseOrders")
          .withIndex("uuid", (q) => q.eq("uuid", uuid))
          .collect(),
      ),
    ),
  };
}

async function parsePeriod(
  ctx: QueryCtx,
  period: SummaryPeriod,
): Promise<Required<SummaryPeriod>> {
  const { from, to, fromMs, toMs } = period;
  exposeRejections(() => assertSummaryPeriod(period));
  // A caller that sends no day bounds gets the records time zone's days,
  // the same days the server's alerts use, for the scan and the counts.
  if (fromMs === undefined && toMs === undefined) {
    const zone = await recordsZone(ctx);
    return {
      from,
      to,
      fromMs: midnightInZone(zone, from),
      toMs: midnightInZone(zone, nextDate(to)),
    };
  }
  const startUtc = Date.parse(from + "T00:00:00Z");
  const endUtc = Date.parse(to + "T00:00:00Z") + DAY_MS;
  if (
    fromMs === undefined ||
    toMs === undefined ||
    !isNear(fromMs, startUtc) ||
    !isNear(toMs, endUtc)
  )
    throw new ConvexError("Choose a start and end date.");
  return { from, to, fromMs, toMs };
}

// A local midnight of the date: within the widest UTC offset of its UTC one.
function isNear(ms: number, utcMidnight: number): boolean {
  return Number.isFinite(ms) && Math.abs(ms - utcMidnight) <= MAX_UTC_OFFSET_MS;
}

// A cursor is a creation time, or the id of the audit row a page cut short
// stopped at; only the server can turn that id into the time to resume from.
async function readCursor(
  ctx: QueryCtx,
  cursor: string | null,
): Promise<number | undefined> {
  if (cursor === null) return undefined;
  const before = Number(cursor);
  if (Number.isFinite(before)) return before;
  const id = ctx.db.normalizeId("audit", cursor);
  const resume = id && (await ctx.db.get(id));
  if (!resume) throw new Error("Invalid history cursor.");
  return resume._creationTime;
}

// Refused with the same answer as an unknown id; at most the record's newest
// entry is read, to check that it is visible.
async function assertFilterVisible(
  ctx: QueryCtx,
  seen: RowVisibility,
  filter: AuditFilter,
): Promise<void> {
  const entityUuid = filter.entityUuid;
  const newest = entityUuid
    ? await ctx.db
        .query("audit")
        .withIndex("entity", (q) => q.eq("entityUuid", entityUuid))
        .order("desc")
        .first()
    : null;
  if (entityUuid) await seen.lookUp([entityUuid]);
  if (!canPageAuditFilter(seen.canSee, filter, newest))
    throw new ConvexError(HISTORY_NOT_FOUND);
}

// Program-wide history merges several indexes, which `.paginate()` cannot
// express; each is read as a range below the cursor's _creationTime instead.
async function selectSources(
  ctx: QueryCtx,
  state: Snapshot,
  canSee: CanSee,
  filter: AuditFilter,
): Promise<AuditSources> {
  if (filter.entityUuid) return oneIndex(ctx, "entity", filter.entityUuid);
  if (filter.aircraftUuid)
    return oneIndex(ctx, "aircraft", filter.aircraftUuid);
  return programIndexes(
    ctx,
    activeProgram(state),
    readableAircraft(state, canSee),
  );
}

// Reads rows until one entry more than a page is visible (so isDone is
// exact), every source is read, or a budget is spent: the rows read, or the
// records looked up to decide them. Rows its lookups cannot decide are left
// for the next page, which resumes above them.
async function scanVisible(
  merge: AuditMerge,
  seen: RowVisibility,
  shown: (d: Doc<"audit">) => boolean,
  n: number,
): Promise<Scan> {
  const scan: Scan = { visible: [], exhausted: false, floor: undefined };
  let scanned = 0,
    judged = 0;
  while (!merge.finished && scan.visible.length <= n && scanned < SCAN_BUDGET) {
    const { rows, read } = await merge.next(
      readSize(n + 1 - scan.visible.length, judged, scan.visible.length),
    );
    scanned += read;
    if (!(await seen.learn(rows))) return scan;
    judged += rows.length;
    scan.floor = rows.at(-1) ?? scan.floor;
    scan.visible.push(...rows.filter(shown));
  }
  return { ...scan, exhausted: merge.finished };
}

// Rows the next read takes: those the page still needs, scaled by how many
// of the rows judged so far were visible. A member who sees a third of the
// program's rows reads about three a row shown, in two reads; reading much
// further would cost lookups, as each record a hidden row names is looked up.
function readSize(needed: number, judged: number, visible: number): number {
  const scaled = Math.ceil((needed * (judged + 1)) / (visible + 1));
  return Math.min(scaled, MOST_PAGE_READ_ROWS);
}

// The summary's sources, each from the period's first midnight up, by
// creation time (written in the same mutation as `at`, so the two agree).
async function periodSources(
  ctx: QueryCtx,
  state: Snapshot,
  canSee: CanSee,
  { fromMs, toMs }: Required<SummaryPeriod>,
): Promise<AuditSources> {
  // A one-day period's bounds, each near a midnight in some time zone, can
  // cross; the period then holds nothing, and no range is read backwards.
  if (fromMs >= toMs) return { dense: [], sparse: [] };
  return programIndexes(
    ctx,
    activeProgram(state),
    readableAircraft(state, canSee),
    fromMs,
  );
}

// The aircraft whose entries the caller may page.
function readableAircraft(state: Snapshot, canSee: CanSee): string[] {
  return state.aircraft
    .filter((a) => canPageAuditFilter(canSee, { aircraftUuid: a.uuid }))
    .map((a) => a.uuid);
}

// Counts the sources' rows newest first from the period's end, until all are
// read or a budget is spent before the next page: the call's bytes, the rows
// read, or the records looked up to decide them. The first pages are always
// read, as the lookups' first round is.
async function scanPeriod(
  ctx: QueryCtx,
  merge: AuditMerge,
  seen: RowVisibility,
): Promise<{ rows: Doc<"audit">[]; truncated: boolean }> {
  const rows: Doc<"audit">[] = [];
  let scanned = 0;
  while (!merge.finished) {
    if (scanned > 0 && (await isOverBudget(ctx, scanned)))
      return { rows, truncated: true };
    const page = await merge.next(SUMMARY_PAGE_ROWS);
    scanned += page.read;
    if (!(await seen.learn(page.rows))) return { rows, truncated: true };
    rows.push(...page.rows.filter(seen.canSee));
  }
  return { rows, truncated: false };
}

async function isOverBudget(ctx: QueryCtx, scanned: number): Promise<boolean> {
  if (scanned >= SCAN_BUDGET) return true;
  const { bytesRead } = await ctx.meta.getTransactionMetrics();
  return bytesRead.used >= SUMMARY_READ_BUDGET;
}

function buildPage(
  scan: Scan,
  n: number,
  before: number | undefined,
): AuditPage {
  const batch = scan.visible.slice(0, n);
  const isDone = scan.exhausted && scan.visible.length <= n;
  return {
    page: batch.map(({ _id, _creationTime, ...entry }): AuditEntry => entry),
    isDone,
    // Short and not done means the scan budget ran out: resume there.
    continueCursor:
      !isDone && batch.length < n
        ? resumeId(scan.floor)
        : String(batch.at(-1)?._creationTime ?? before ?? 0),
  };
}

// A scan stops short only while a full batch remains, so it has a floor.
function resumeId(floor: Doc<"audit"> | undefined): Id<"audit"> {
  if (!floor) throw new Error("A history page cut short has no resume row.");
  return floor._id;
}

// The ISO date after `date`.
function nextDate(date: string): string {
  return new Date(Date.parse(date + "T00:00:00Z") + DAY_MS)
    .toISOString()
    .slice(0, 10);
}
