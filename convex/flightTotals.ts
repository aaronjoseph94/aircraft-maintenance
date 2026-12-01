/**
 * Responsibility: Checks every aircraft's stored totals and its flights'
 *   starting readings against a replay of every flight, one aircraft and one
 *   page of flights per call, and reports what differs; it changes nothing.
 * Layer: Server. Internal functions run by hand with `npx convex run`; no
 *   public entry point and no change-log rows.
 * Dependencies: convex/values, convex/server, ./_generated, ./collections,
 *   ./workingSet, src/domain/flightReconcile.ts.
 *
 * A bounded flight review keeps the stored totals past its window
 * (docs/history-paging.md, "The bounded flight review"). Run this after a
 * restore or an import. A difference has no remedy in the app yet: a counter
 * change would take `previous` from the wrong stored total and make every
 * later full replay refuse, so the output is kept and sent to the vendor.
 */
import { v } from "convex/values";
import { makeFunctionReference } from "convex/server";
import { internalAction, internalQuery } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { decodeFlight } from "./collections";
import { hasUnfilledStart } from "./workingSet";
import {
  reconcileFlights,
  type ReconcileProgress,
  type TotalsDifference,
} from "../src/domain/flightReconcile";

// Flights per call: about 1 KB each, far inside Convex's per-query limits.
const RECONCILE_PAGE = 500;
// Starting readings listed per aircraft; the count gives the rest.
const LISTED_STARTING_READINGS = 20;
// Aircraft named in the log line; the count gives the rest.
const LOGGED_AIRCRAFT = 20;
const UNFILLED =
  "Flights lack their start column; run migrations:backfillHistoryColumns first.";

/** One page's findings, and where the next page of the aircraft starts. */
interface TotalsPage {
  differences: TotalsDifference[];
  refusal?: string;
  unchecked?: string;
  /** The replay so far as JSON, for the next page. */
  progress: string;
  /** The next page's cursor; null once the aircraft is done. */
  cursor: string | null;
}

/** An aircraft whose stored values differ, or that could not be checked. */
interface AircraftFinding {
  uuid: string;
  registration: string;
  /** Each total that differs, at most nine. */
  totals: TotalsDifference[];
  /** How many accepted flights' starting readings differ. */
  startingReadings: number;
  /** The first 20 of them, in start order. */
  firstStartingReadings: TotalsDifference[];
  /** Why its stored flights do not replay, when they do not. */
  refusal?: string;
  /** Why it was not checked. */
  unchecked?: string;
}

type AircraftRef = { uuid: string; registration: string };
// By name, with its types spelled out: the generated references to this
// module's own queries would make the action's type circular.
const PAGE = makeFunctionReference<
  "query",
  {
    aircraftUuid: string;
    cursor: string | null;
    progress: string | null;
    pageSize: number;
  },
  TotalsPage
>("flightTotals:reconcilePage");
const FLEET = makeFunctionReference<
  "query",
  Record<string, never>,
  AircraftRef[]
>("flightTotals:fleet");

/**
 * Every aircraft of every Flight Program, by uuid and registration.
 *
 * @returns The aircraft in table order.
 */
export const fleet = internalQuery({
  args: {},
  handler: async (ctx): Promise<AircraftRef[]> => {
    const aircraft = await ctx.db.query("aircraft").collect();
    return aircraft.map(({ uuid, registration }) => ({ uuid, registration }));
  },
});

/**
 * Compares one page of an aircraft's flights, in the start index's order,
 * with a replay continued from the previous page, without writing.
 *
 * @param aircraftUuid - The aircraft.
 * @param cursor - The page; null for the first.
 * @param progress - The previous page's progress; null for the first.
 * @param pageSize - Flights per page.
 * @returns The page's differences, a refusal or why it was not checked, and
 *   the next page's cursor and progress; the cursor is null once done.
 */
export const reconcilePage = internalQuery({
  args: {
    aircraftUuid: v.string(),
    cursor: v.union(v.string(), v.null()),
    progress: v.union(v.string(), v.null()),
    pageSize: v.number(),
  },
  handler: async (ctx, args): Promise<TotalsPage> => {
    const aircraft = await ctx.db
      .query("aircraft")
      .withIndex("uuid", (q) => q.eq("uuid", args.aircraftUuid))
      .unique();
    if (
      !aircraft ||
      (args.cursor === null && (await hasUnfilledStart(ctx, aircraft.uuid)))
    )
      return {
        differences: [],
        unchecked: aircraft ? UNFILLED : "Aircraft not found.",
        progress: "",
        cursor: null,
      };
    const page = await ctx.db
      .query("flights")
      .withIndex("started", (q) => q.eq("aircraftUuid", aircraft.uuid))
      .paginate({ cursor: args.cursor, numItems: args.pageSize });
    const progress = args.progress
      ? (JSON.parse(args.progress) as ReconcileProgress)
      : null;
    const result = reconcileFlights(
      aircraft,
      progress,
      page.page.map(decodeFlight),
      page.isDone,
    );
    const done = page.isDone || result.refusal !== undefined;
    return {
      differences: result.differences,
      refusal: result.refusal,
      progress: JSON.stringify(result.progress),
      cursor: done ? null : page.continueCursor,
    };
  },
});

/**
 * Checks every aircraft's stored totals (the four meters, landings, cycles,
 * time source, adjustment and latest flight time) and each accepted flight's
 * starting readings against a replay of every flight. A difference is logged
 * with the aircraft's registrations (the first 20) and their count, and its
 * output goes to the vendor; nothing is changed.
 *
 * @param pageSize - Flights per call; 500 by default.
 * @returns How many aircraft differ or could not be checked, and for each
 *   its registration, every total that differs, and how many starting
 *   readings differ with the first 20 of them.
 */
export const reconcile = internalAction({
  args: { pageSize: v.optional(v.number()) },
  handler: async (ctx, { pageSize = RECONCILE_PAGE }) => {
    const findings: AircraftFinding[] = [];
    for (const aircraft of await ctx.runQuery(FLEET, {})) {
      const finding = await reconcileAircraft(ctx, aircraft, pageSize);
      if (finding) findings.push(finding);
    }
    if (findings.length)
      console.error("Aircraft totals differ from a replay of their flights.", {
        aircraft: findings.length,
        first: findings.slice(0, LOGGED_AIRCRAFT).map((f) => f.registration),
      });
    return { differing: findings.length, aircraft: findings };
  },
});

async function reconcileAircraft(
  ctx: ActionCtx,
  { uuid, registration }: AircraftRef,
  pageSize: number,
): Promise<AircraftFinding | undefined> {
  const differences: TotalsDifference[] = [];
  let page: TotalsPage | undefined;
  do {
    page = await ctx.runQuery(PAGE, {
      aircraftUuid: uuid,
      cursor: page?.cursor ?? null,
      progress: page?.progress ?? null,
      pageSize,
    });
    differences.push(...page.differences);
  } while (page.cursor !== null);
  const { refusal, unchecked } = page;
  if (!differences.length && !refusal && !unchecked) return undefined;
  const starts = differences.filter((d) => d.flightUuid !== undefined);
  return {
    uuid,
    registration,
    totals: differences.filter((d) => d.flightUuid === undefined),
    startingReadings: starts.length,
    firstStartingReadings: starts.slice(0, LISTED_STARTING_READINGS),
    refusal,
    unchecked,
  };
}
