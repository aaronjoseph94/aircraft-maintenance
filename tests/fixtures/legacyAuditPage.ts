/**
 * Responsibility: History's change-log page as auditHistory.page read it
 *   before its sources were merged once: every visible aircraft's index
 *   beside the program's and the transfers' listing, a round at a time.
 * Layer: Test. Fixture for convex-test suites; never shipped in the build.
 * Dependencies: convex (_generated, programContext, collections),
 *   src/domain (programs, auditHistory, model).
 *
 * The oracle for the merged page (docs/history-paging.md): short of its
 * budgets, the server's page must equal this one, cursor included. Kept as
 * it was, so a change to the server's reads cannot change what it is
 * compared with.
 */
import { ConvexError } from "convex/values";
import type { QueryCtx } from "../../convex/_generated/server";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  checkContext,
  managementDocs,
  checklistDocs,
  componentTemplateDocs,
  componentSetupDocs,
  inspectionTemplateDocs,
  expiringItemDocs,
  transferredAuditDocs,
} from "../../convex/programContext";
import { decode } from "../../convex/collections";
import { activeProgram, auditVisible } from "../../src/domain/programs";
import {
  canPageAuditFilter,
  clampAuditPageSize,
  HISTORY_NOT_FOUND,
  type AuditFilter,
  type AuditPage,
} from "../../src/domain/auditHistory";
import type { AuditEntry, Snapshot } from "../../src/domain/model";

// Entries read per request before a page is returned short; only reached when
// a long run of the caller's own program index is hidden from them. The
// summary reads no more rows either, and says when the period was cut short.
const SCAN_BUDGET = 4000;
// The records the summary looks up by uuid, three index ranges each, to
// decide which rows a caller may see before it reports the period cut short,
// as it does past SCAN_BUDGET.
const LOOKUP_BUDGET = 100;
type CanSee = (entry: AuditEntry) => boolean;
/** The records the visibility rule looks up by uuid, as rows name them. */
type NamedRecords = {
  [K in "costs" | "partsRequests" | "purchaseOrders"]: NonNullable<Snapshot[K]>;
};
type Source = (below: number | undefined) => Promise<Doc<"audit">[]>;
type Scan = {
  visible: Doc<"audit">[];
  exhausted: boolean;
  // The row the scan stopped at, which the caller may not be able to see.
  floor: Doc<"audit"> | undefined;
};

/** A page request, as auditHistory.page takes it. */
export interface LegacyPageArgs extends AuditFilter {
  programUuid?: string;
  cursor: string | null;
  numItems: number;
}

/**
 * The earlier auditHistory.page handler: pages the change log newest first,
 * reading every visible aircraft's index beside the program's each round.
 *
 * @returns As auditHistory.page.
 * @throws As auditHistory.page.
 */
export async function legacyAuditPage(
  ctx: QueryCtx,
  args: LegacyPageArgs,
): Promise<AuditPage> {
  const state = await checkContext(ctx, args.programUuid);
  const seen = new RowVisibility(ctx, state, await completeRecords(ctx, state));
  const n = clampAuditPageSize(args.numItems);
  const before = await readCursor(ctx, args.cursor);
  await assertFilterVisible(ctx, seen, args);
  const sources = selectSources(ctx, state, seen.canSee, args, n);
  const shown = (d: Doc<"audit">) =>
    seen.canSee(d) &&
    (!args.aircraftUuid || d.aircraftUuid === args.aircraftUuid);
  const scan = await scanVisible(sources, seen, shown, n, before);
  return buildPage(scan, n, before);
}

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

// Most aircraft entries carry no program column, so program-wide history
// merges several indexes, which `.paginate()` cannot express; each is read as
// a range below the cursor's _creationTime instead.
function selectSources(
  ctx: QueryCtx,
  state: Snapshot,
  canSee: CanSee,
  filter: AuditFilter,
  n: number,
): Source[] {
  if (filter.entityUuid)
    return [readIndex(ctx, n, "entity", "entityUuid", filter.entityUuid)];
  if (filter.aircraftUuid)
    return [readIndex(ctx, n, "aircraft", "aircraftUuid", filter.aircraftUuid)];
  const program = activeProgram(state);
  return [
    readIndex(ctx, n, "program", "programUuid", program),
    ...state.aircraft
      .filter((a) => canPageAuditFilter(canSee, { aircraftUuid: a.uuid }))
      .map((a) => readIndex(ctx, n, "aircraft", "aircraftUuid", a.uuid)),
    (below) => transferredAuditDocs(ctx, program, n, below),
  ];
}

function readIndex(
  ctx: QueryCtx,
  n: number,
  index: "program" | "aircraft" | "entity",
  field: "programUuid" | "aircraftUuid" | "entityUuid",
  value: string | undefined,
): Source {
  return (below) =>
    ctx.db
      .query("audit")
      .withIndex(index, (q) => {
        const eq = q.eq(field, value);
        return below === undefined ? eq : eq.lt("_creationTime", below);
      })
      .order("desc")
      .take(n);
}

// Reads rounds below `floor` until one entry more than a page is visible (so
// isDone is exact), every source is exhausted, or a budget is spent: the rows
// scanned, or the records looked up to decide them. A round its lookups
// cannot decide is left for the next page, which resumes above it.
async function scanVisible(
  sources: Source[],
  seen: RowVisibility,
  shown: (d: Doc<"audit">) => boolean,
  n: number,
  before: number | undefined,
): Promise<Scan> {
  const visible: Doc<"audit">[] = [];
  let floor: Doc<"audit"> | undefined,
    exhausted = false,
    scanned = 0;
  while (!exhausted && visible.length <= n && scanned < SCAN_BUDGET) {
    const below = floor?._creationTime ?? before;
    const batches = await Promise.all(sources.map((s) => s(below)));
    const edge = findCompleteEdge(batches, n);
    const complete = mergeCompleteRows(batches, edge);
    if (!(await seen.learn(complete))) return { visible, exhausted, floor };
    scanned += batches.reduce((sum, b) => sum + b.length, 0);
    floor = edge;
    exhausted = floor === undefined;
    visible.push(...complete.filter(shown));
  }
  return { visible, exhausted, floor };
}

// Rows at or above the newest last row of any full batch are complete: no
// source can still hold an unread row there. Undefined when none was full.
function findCompleteEdge(
  batches: Doc<"audit">[][],
  n: number,
): Doc<"audit"> | undefined {
  const lasts = batches.filter((b) => b.length === n).map((b) => b.at(-1)!);
  return lasts.sort((a, b) => b._creationTime - a._creationTime)[0];
}

function mergeCompleteRows(
  batches: Doc<"audit">[][],
  edge: Doc<"audit"> | undefined,
): Doc<"audit">[] {
  return [...new Map(batches.flat().map((d) => [d._id, d])).values()]
    .filter((d) => !edge || d._creationTime >= edge._creationTime)
    .sort((a, b) => b._creationTime - a._creationTime);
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
