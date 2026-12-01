/**
 * Responsibility: Reads the change log newest first from the index ranges
 *   that hold it, merged, each row once: a Flight Program's whole log, one
 *   record's or one aircraft's.
 * Layer: Server. Convex reads of `audit` and `transferredAudit`; deciding who
 *   may see a row is the caller's.
 * Dependencies: convex/_generated, convex/programContext.
 *
 * A program's log is its own index, the rows transfers listed for it, and
 * each readable aircraft's rows the program index misses (ADR-0005: rows are
 * never re-tagged). Those are the ranges of the index `aircraftProgram` whose
 * program is not this one: legacy rows with none, and rows another program
 * wrote before the aircraft joined. History's pages and the Weekly summary
 * read them the same way (docs/history-paging.md).
 */
import type { QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { transferredAuditLinks } from "./programContext";

/** A change-log row as a source finds it: read whole, or named by a listing. */
interface AuditRef {
  id: Id<"audit">;
  time: number;
  row?: Doc<"audit">;
}

/**
 * One index range of the change log, newest first: up to `take` rows
 * created before `below`, or from the newest when it is undefined.
 */
type AuditSource = (
  below: number | undefined,
  take: number,
) => Promise<AuditRef[]>;

/**
 * A range that holds few of the rows a read needs, such as rows from before
 * a transfer: its first read takes one row, which tells whether the range
 * reaches the page, and each later read twice the rows it has given the
 * merge. Such ranges can overlap in time (rows with no program on every
 * aircraft, a fleet transferred in together), so each reads about what the
 * page takes from it, never a page of its own.
 */
interface SparseSource {
  read: AuditSource;
  /** The range's newest row, when finding the range read it already. */
  newest?: Doc<"audit">;
}

/**
 * The ranges a merge reads: those that hold most of the rows a read needs,
 * and the sparse ones.
 */
export interface AuditSources {
  dense: AuditSource[];
  sparse: SparseSource[];
}

/**
 * The range of one record's or one aircraft's rows.
 *
 * @param index - The audit index: by record (`entity`) or by aircraft.
 * @param uuid - The record's or aircraft's uuid.
 * @returns One dense source.
 */
export function oneIndex(
  ctx: QueryCtx,
  index: "entity" | "aircraft",
  uuid: string,
): AuditSources {
  const field = index === "entity" ? "entityUuid" : "aircraftUuid";
  const source: AuditSource = async (below, take) =>
    refsOf(
      await ctx.db
        .query("audit")
        .withIndex(index, (q) => {
          const eq = q.eq(field, uuid);
          return below === undefined ? eq : eq.lt("_creationTime", below);
        })
        .order("desc")
        .take(take),
    );
  return { dense: [source], sparse: [] };
}

/**
 * The ranges of a Flight Program's whole change log: its own index, and the
 * sparse ranges: the rows transfers listed for it, and each readable
 * aircraft's rows its index misses. Finding an aircraft's ranges reads the
 * newest row of each, and one probe more on each side of the program's.
 *
 * @param program - The active program; undefined for Unassigned records,
 *   whose own rows are those with no program.
 * @param readable - The aircraft whose rows the caller may page.
 * @param from - Only rows created at or after this, such as a period's start.
 * @returns A row two ranges hold is read by each, and merged once.
 */
export async function programIndexes(
  ctx: QueryCtx,
  program: string | undefined,
  readable: readonly string[],
  from = ALL_TIME,
): Promise<AuditSources> {
  const newest = await Promise.all(
    readable.map((aircraftUuid) =>
      otherProgramsNewest(ctx, aircraftUuid, program),
    ),
  );
  const missed = newest
    .flat()
    .filter((row) => row._creationTime >= from)
    .map((row) => ({ read: aircraftTagRange(ctx, row, from), newest: row }));
  return {
    dense: [programRange(ctx, program, from)],
    sparse: [...missed, { read: listedRows(ctx, program, from) }],
  };
}

/**
 * The sources merged newest first, each read a page at a time from where it
 * stopped, so a request reads each row once from each range that holds it.
 */
export class AuditMerge {
  private readonly cursors: Cursor[];

  /**
   * @param sources - The ranges to merge.
   * @param below - Read only rows created before this; all when undefined.
   */
  constructor(
    private readonly ctx: QueryCtx,
    sources: AuditSources,
    below: number | undefined,
  ) {
    const start = (read: AuditSource, sparse: boolean): Cursor => ({
      read,
      refs: [],
      below,
      sparse,
      taken: 0,
      done: false,
    });
    this.cursors = [
      ...sources.dense.map((read) => start(read, false)),
      ...sources.sparse.map(({ read, newest }) =>
        newest && (below === undefined || newest._creationTime < below)
          ? afterFirstRow(read, newest)
          : start(read, true),
      ),
    ];
  }

  /** True once every source is read to its end and all its rows taken. */
  get finished(): boolean {
    return this.cursors.every((c) => c.done && c.refs.length === 0);
  }

  /**
   * Reads the next page of each source whose rows are all taken, and takes
   * the rows no unread row can be newer than. Each call takes at least one
   * row until the merge is finished.
   *
   * @param take - Rows each read takes this time; a sparse source's, at
   *   most.
   * @returns The rows taken, each once, newest first, with listed rows read
   *   by id; and how many rows and listings the call read.
   */
  async next(take: number): Promise<{ rows: Doc<"audit">[]; read: number }> {
    const read = await this.readPages(take);
    const taken = this.takeComplete();
    const rows = await Promise.all(
      taken.map((ref) => ref.row ?? this.ctx.db.get(ref.id)),
    );
    return { rows: rows.filter((d): d is Doc<"audit"> => d !== null), read };
  }

  private async readPages(take: number): Promise<number> {
    const waiting = this.cursors.filter((c) => !c.done && !c.refs.length);
    const sizes = waiting.map((c) => readRows(c, take));
    const pages = await Promise.all(
      waiting.map((c, n) => c.read(c.below, sizes[n])),
    );
    waiting.forEach((c, n) => {
      c.refs = pages[n];
      c.done = pages[n].length < sizes[n];
      c.below = pages[n].at(-1)?.time ?? c.below;
    });
    return pages.reduce((sum, page) => sum + page.length, 0);
  }

  // The rows from the oldest row of the source read least far back, or every
  // row once all are read. That source's rows are all taken.
  private takeComplete(): AuditRef[] {
    const open = this.cursors.filter((c) => !c.done);
    const edge = Math.max(...open.map((c) => c.below ?? Infinity), -Infinity);
    return onceNewestFirst(this.cursors.flatMap((c) => takeAbove(c, edge)));
  }
}

/** One source's place in a merge: its rows read and not yet taken. */
interface Cursor {
  read: AuditSource;
  refs: AuditRef[];
  /** The oldest row read's creation time; the next read starts below it. */
  below: number | undefined;
  sparse: boolean;
  /** Rows the merge has taken from this source. */
  taken: number;
  done: boolean;
}

// Creation times are milliseconds since 1970, so every row is at or after it.
const ALL_TIME = 0;

// A sparse source as its first one-row read would leave it, from the row
// finding it read: the range's newest, inside the merge's bounds.
function afterFirstRow(read: AuditSource, newest: Doc<"audit">): Cursor {
  return {
    read,
    refs: refsOf([newest]),
    below: newest._creationTime,
    sparse: true,
    taken: 0,
    done: false,
  };
}

// A dense source reads what the round asks; a sparse one twice what it has
// given the merge, one row at first.
function readRows(c: Cursor, take: number): number {
  return c.sparse ? Math.min(take, Math.max(1, 2 * c.taken)) : take;
}

// Takes a source's rows at or above `edge`, leaving the rest for later.
function takeAbove(c: Cursor, edge: number): AuditRef[] {
  const left = c.refs.filter((ref) => ref.time < edge);
  const taken = c.refs.slice(0, c.refs.length - left.length);
  c.refs = left;
  c.taken += taken.length;
  return taken;
}

// Each row once, newest first; where a listing and a range both hold a row,
// the copy read whole.
function onceNewestFirst(refs: AuditRef[]): AuditRef[] {
  const byId = new Map<string, AuditRef>();
  for (const ref of refs) if (!byId.get(ref.id)?.row) byId.set(ref.id, ref);
  return [...byId.values()].sort((a, b) => b.time - a.time);
}

function programRange(
  ctx: QueryCtx,
  program: string | undefined,
  from: number,
): AuditSource {
  return async (below, take) =>
    refsOf(
      await ctx.db
        .query("audit")
        .withIndex("program", (q) => {
          const after = q.eq("programUuid", program).gte("_creationTime", from);
          return below === undefined ? after : after.lt("_creationTime", below);
        })
        .order("desc")
        .take(take),
    );
}

// The rows of the newest row's aircraft that carry its program tag, or none.
function aircraftTagRange(
  ctx: QueryCtx,
  { aircraftUuid, programUuid }: Doc<"audit">,
  from: number,
): AuditSource {
  return async (below, take) =>
    refsOf(
      await ctx.db
        .query("audit")
        .withIndex("aircraftProgram", (q) => {
          const after = q
            .eq("aircraftUuid", aircraftUuid)
            .eq("programUuid", programUuid)
            .gte("_creationTime", from);
          return below === undefined ? after : after.lt("_creationTime", below);
        })
        .order("desc")
        .take(take),
    );
}

// Listings name each row and its creation time, so a row is read by id only
// once the merge takes it.
function listedRows(
  ctx: QueryCtx,
  program: string | undefined,
  from: number,
): AuditSource {
  return async (below, take) =>
    (await transferredAuditLinks(ctx, program, take, below, from)).map(
      (link) => ({ id: link.auditId, time: link.auditCreationTime }),
    );
}

// The newest row of each program tag on the aircraft other than `program`:
// each side of it is walked down a tag at a time. No tag sorts below every
// tag, so the walk ends there; without a program, every tag is another's.
async function otherProgramsNewest(
  ctx: QueryCtx,
  aircraftUuid: string,
  program: string | undefined,
): Promise<Doc<"audit">[]> {
  if (program === undefined)
    return walkTagsDown(ctx, { aircraftUuid, program });
  const sides = await Promise.all([
    walkTagsDown(ctx, { aircraftUuid, program, top: program }),
    walkTagsDown(ctx, { aircraftUuid, program, floor: program }),
  ]);
  return sides.flat();
}

/** Where a walk down an aircraft's tags runs: between tags, both exclusive. */
interface TagWalk {
  aircraftUuid: string;
  /** The program whose own tag the walk leaves out. */
  program: string | undefined;
  floor?: string;
  top?: string;
}

async function walkTagsDown(
  ctx: QueryCtx,
  walk: TagWalk,
): Promise<Doc<"audit">[]> {
  const newest: Doc<"audit">[] = [];
  let top = walk.top;
  for (;;) {
    const row = await newestBelowTag(ctx, { ...walk, top });
    if (!row) return newest;
    if (row.programUuid !== walk.program) newest.push(row);
    if (row.programUuid === undefined) return newest;
    top = row.programUuid;
  }
}

// The newest row of the highest tag between the walk's bounds.
function newestBelowTag(ctx: QueryCtx, { aircraftUuid, floor, top }: TagWalk) {
  return ctx.db
    .query("audit")
    .withIndex("aircraftProgram", (q) => {
      const rows = q.eq("aircraftUuid", aircraftUuid);
      if (floor === undefined)
        return top === undefined ? rows : rows.lt("programUuid", top);
      const above = rows.gt("programUuid", floor);
      return top === undefined ? above : above.lt("programUuid", top);
    })
    .order("desc")
    .first();
}

function refsOf(rows: Doc<"audit">[]): AuditRef[] {
  return rows.map((row) => ({ id: row._id, time: row._creationTime, row }));
}
