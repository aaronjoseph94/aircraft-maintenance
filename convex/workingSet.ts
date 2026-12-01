/**
 * Responsibility: The bounded reads a save loads instead of whole history
 *   (ADR-0013): records by uuid, a work order's job cards, cards on no work
 *   order, open work orders and problem reports, recent close-outs, a work
 *   order's parts requests and costs, requests and orders by lookup key, the
 *   highest-numbered request and order, and the flights a review replays.
 * Layer: Server. Convex reads only, each within the caller's Flight Program;
 *   the rules that use them are the domain's.
 * Dependencies: zod, ./_generated (types), ./collections, ./purchasingKeys,
 *   src/domain (model, rejection, flightReview, flightReplay).
 *
 * Each loader returns rows in the order a whole-history loader does (by
 * aircraft, or for program-wide tables by program, then creation time), so
 * an applier that takes the first match finds the same record in a bounded
 * load as in a full one.
 */
import { ZodError } from "zod";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { decode, decodeFlight } from "./collections";
import { uuidsByKey, type PurchasingKeyKind } from "./purchasingKeys";
import type { Flight } from "../src/domain/model";
import { Rejection } from "../src/domain/rejection";
import {
  reviewedFlight,
  type FlightReview,
  type LoadedWindow,
} from "../src/domain/flightReview";
import {
  changeSpan,
  replayFromCheckpoint,
  type ReplaySpan,
} from "../src/domain/flightReplay";

type Ctx = QueryCtx | MutationCtx;
/** The Flight Program's aircraft, as the caller's context holds them. */
type Fleet = readonly { uuid: string }[];
/** A row kept per aircraft. */
type AircraftRow = { _id: string; _creationTime: number; aircraftUuid: string };
/** A row kept per Flight Program. */
type ProgramRow = { _id: string; _creationTime: number; programUuid: string };
/** What a review's replay needs once the flights loaded so far are given. */
type ReplayNeed = "settled" | "more" | "full";

/** The flights loaded so far for a review's replay, and what it changes. */
interface ReplayLoad {
  aircraft: Doc<"aircraft">;
  rows: Doc<"flights">[];
  after: Flight;
  span?: ReplaySpan;
  latest?: Flight;
}

/** What a review loads of its aircraft's flights. */
export interface ReviewReplayDocs {
  /** The rows, in load order. */
  rows: Doc<"flights">[];
  /** The window its replay reads, when the rows are not every flight. */
  window?: LoadedWindow;
}

/**
 * Work orders by uuid, on the program's aircraft only, so another program's
 * order reads as missing.
 *
 * @param uuids - Order uuids; blanks and repeats are skipped.
 * @returns In load order.
 */
export const workOrderDocsByUuid = (
  ctx: Ctx,
  uuids: Iterable<string>,
  fleet: Fleet,
) =>
  rowsByUuid(uuids, fleet, (uuid) =>
    ctx.db
      .query("workOrders")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .collect(),
  );

/**
 * Job cards by uuid, on the program's aircraft only.
 *
 * @param uuids - Card uuids; blanks and repeats are skipped.
 * @returns In load order.
 */
export const taskCardDocsByUuid = (
  ctx: Ctx,
  uuids: Iterable<string>,
  fleet: Fleet,
) =>
  rowsByUuid(uuids, fleet, (uuid) =>
    ctx.db
      .query("taskCards")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .collect(),
  );

/**
 * Problem reports by uuid, on the program's aircraft only.
 *
 * @param uuids - Report uuids; blanks and repeats are skipped.
 * @returns In load order.
 */
export const discrepancyDocsByUuid = (
  ctx: Ctx,
  uuids: Iterable<string>,
  fleet: Fleet,
) =>
  rowsByUuid(uuids, fleet, (uuid) =>
    ctx.db
      .query("discrepancies")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .collect(),
  );

/**
 * The job cards of the given work orders, on the program's aircraft.
 *
 * @param orderUuids - Work order uuids; blanks and repeats are skipped.
 * @returns In load order.
 */
export async function workOrderCardDocs(
  ctx: Ctx,
  orderUuids: Iterable<string>,
  fleet: Fleet,
): Promise<Doc<"taskCards">[]> {
  const wanted = [...new Set(orderUuids)].filter(Boolean);
  const rows = await Promise.all(
    wanted.map((uuid) =>
      ctx.db
        .query("taskCards")
        .withIndex("workOrder", (q) => q.eq("workOrderUuid", uuid))
        .collect(),
    ),
  );
  return inLoadOrder(onFleet(rows.flat(), fleet), fleet);
}

/**
 * The archived job cards of the given work orders, on the program's
 * aircraft.
 *
 * @param orderUuids - Work order uuids; blanks and repeats are skipped.
 * @returns In load order.
 */
export async function archivedCardDocs(
  ctx: Ctx,
  orderUuids: Iterable<string>,
  fleet: Fleet,
): Promise<Doc<"archivedTaskCards">[]> {
  const wanted = [...new Set(orderUuids)].filter(Boolean);
  const rows = await Promise.all(
    wanted.map((uuid) =>
      ctx.db
        .query("archivedTaskCards")
        .withIndex("workOrder", (q) => q.eq("workOrderUuid", uuid))
        .collect(),
    ),
  );
  return inLoadOrder(onFleet(rows.flat(), fleet), fleet);
}

/**
 * Archived job cards by uuid, on the program's aircraft only.
 *
 * @param uuids - Card uuids; blanks and repeats are skipped.
 * @returns In load order.
 */
export const archivedCardDocsByUuid = (
  ctx: Ctx,
  uuids: Iterable<string>,
  fleet: Fleet,
) =>
  rowsByUuid(uuids, fleet, (uuid) =>
    ctx.db
      .query("archivedTaskCards")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .collect(),
  );

/**
 * The aircraft's cards on no work order: templates and loose cards, kept
 * whatever their age.
 *
 * @returns In load order.
 */
export async function looseCardDocs(
  ctx: Ctx,
  fleet: Fleet,
): Promise<Doc<"taskCards">[]> {
  const rows = await Promise.all(
    fleet.map(({ uuid }) =>
      ctx.db
        .query("taskCards")
        .withIndex("aircraftWorkOrder", (q) =>
          q.eq("aircraftUuid", uuid).eq("workOrderUuid", ""),
        )
        .collect(),
    ),
  );
  return rows.flat();
}

/**
 * The aircraft's work orders with no closing time: every open order, and an
 * order cancelled with neither a close-out nor a completion date.
 *
 * @returns In load order.
 */
export async function openWorkOrderDocs(
  ctx: Ctx,
  fleet: Fleet,
): Promise<Doc<"workOrders">[]> {
  const rows = await Promise.all(
    fleet.map(({ uuid }) =>
      ctx.db
        .query("workOrders")
        .withIndex("closed", (q) =>
          q.eq("aircraftUuid", uuid).eq("closedAt", undefined),
        )
        .collect(),
    ),
  );
  return rows.flat();
}

/**
 * The aircraft's work orders closed at or after `since`, at most `limit` on
 * each aircraft.
 *
 * @param since - Milliseconds; a row's `closedAt` is never before its
 *   close-out, so every order closed out since then is among them.
 * @param limit - The most rows to read per aircraft.
 * @returns In load order.
 */
export async function workOrdersClosedSince(
  ctx: Ctx,
  fleet: Fleet,
  since: number,
  limit: number,
): Promise<Doc<"workOrders">[]> {
  const rows = await Promise.all(
    fleet.map(({ uuid }) =>
      ctx.db
        .query("workOrders")
        .withIndex("closed", (q) =>
          q.eq("aircraftUuid", uuid).gte("closedAt", since),
        )
        .take(limit),
    ),
  );
  return inLoadOrder(rows.flat(), fleet);
}

/**
 * The aircraft's open problem reports, deferred ones included.
 *
 * @returns In load order.
 */
export async function openDiscrepancyDocs(
  ctx: Ctx,
  fleet: Fleet,
): Promise<Doc<"discrepancies">[]> {
  const rows = await Promise.all(
    fleet.map(({ uuid }) =>
      ctx.db
        .query("discrepancies")
        .withIndex("status", (q) =>
          q.eq("aircraftUuid", uuid).eq("status", "open"),
        )
        .collect(),
    ),
  );
  return rows.flat();
}

/**
 * A Flight Program's parts requests raised on the given work orders or with
 * the given sources.
 *
 * @param on - `workOrderUuids` match a request's source work order;
 *   `sourceUuids` its source record. Blanks are skipped.
 * @returns Each once, in the program loader's order (creation time).
 */
export async function partsRequestDocsOn(
  ctx: Ctx,
  programUuid: string,
  on: { workOrderUuids: Iterable<string>; sourceUuids: Iterable<string> },
): Promise<Doc<"partsRequests">[]> {
  const byOrder = [...new Set(on.workOrderUuids)].filter(Boolean);
  const bySource = [...new Set(on.sourceUuids)].filter(Boolean);
  const rows = await Promise.all([
    ...byOrder.map((uuid) =>
      ctx.db
        .query("partsRequests")
        .withIndex("sourceWorkOrder", (q) => q.eq("sourceWorkOrderUuid", uuid))
        .collect(),
    ),
    ...bySource.map((uuid) =>
      ctx.db
        .query("partsRequests")
        .withIndex("source", (q) => q.eq("sourceUuid", uuid))
        .collect(),
    ),
  ]);
  const inProgram = rows.flat().filter((r) => r.programUuid === programUuid);
  return byCreation(unique(inProgram));
}

/**
 * A Flight Program's cost records of the given work orders, then its
 * budgets and labor-rate settings, in the program loader's order: records on
 * an aircraft first, the settings row (aircraft "") last.
 *
 * @param workOrderUuids - Work order uuids; blanks and repeats are skipped.
 */
export async function workOrderCostDocs(
  ctx: Ctx,
  programUuid: string,
  workOrderUuids: Iterable<string>,
): Promise<Doc<"costs">[]> {
  const ofOrder = (uuid: string) =>
    ctx.db
      .query("costs")
      .withIndex("workOrder", (q) => q.eq("workOrderUuid", uuid))
      .collect();
  const orders = [...new Set(workOrderUuids)].filter(Boolean);
  const [standing, ...ofOrders] = await Promise.all([
    budgetAndSettingsDocs(ctx, programUuid),
    ...orders.map(ofOrder),
  ]);
  return inCostLoadOrder([
    ...ofOrders.flat().filter((r) => r.programUuid === programUuid),
    ...standing,
  ]);
}

/**
 * A Flight Program's budgets and labor-rate settings, by the derived `kind`
 * column, and those among its rows written before the column (until
 * migrations:backfillHistoryColumns fills it).
 *
 * @returns Budgets, then settings, then the older rows, each by index order.
 */
export async function budgetAndSettingsDocs(
  ctx: Ctx,
  programUuid: string,
): Promise<Doc<"costs">[]> {
  const ofKind = (kind: "budget" | "settings" | undefined) =>
    ctx.db
      .query("costs")
      .withIndex("kind", (q) =>
        q.eq("programUuid", programUuid).eq("kind", kind),
      )
      .collect();
  const [budgets, settings, unfilled] = await Promise.all([
    ofKind("budget"),
    ofKind("settings"),
    ofKind(undefined),
  ]);
  const standing = unfilled.filter(
    (r) => decode("costs", [r])[0].kind !== "workOrder",
  );
  return [...budgets, ...settings, ...standing];
}

/**
 * The Flight Program's parts request holding the highest number, which the
 * next number continues from.
 *
 * @returns None or one.
 */
export function highestRequestDocs(ctx: Ctx, programUuid: string) {
  return ctx.db
    .query("partsRequests")
    .withIndex("number", (q) => q.eq("programUuid", programUuid))
    .order("desc")
    .take(1);
}

/**
 * The Flight Program's purchase order holding the highest number, which the
 * next number continues from.
 *
 * @returns None or one.
 */
export function highestOrderDocs(ctx: Ctx, programUuid: string) {
  return ctx.db
    .query("purchaseOrders")
    .withIndex("number", (q) => q.eq("programUuid", programUuid))
    .order("desc")
    .take(1);
}

/**
 * A Flight Program's parts requests by uuid, so another program's request
 * reads as missing, as the program loader leaves it out.
 *
 * @param uuids - Request uuids; blanks and repeats are skipped.
 * @returns In the program loader's order (creation time).
 */
export const requestDocsByUuid = (
  ctx: Ctx,
  programUuid: string,
  uuids: Iterable<string>,
) =>
  programRowsByUuid(uuids, programUuid, (uuid) =>
    ctx.db
      .query("partsRequests")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .collect(),
  );

/**
 * A Flight Program's purchase orders by uuid, so another program's order
 * reads as missing, as the program loader leaves it out.
 *
 * @param uuids - Order uuids; blanks and repeats are skipped.
 * @returns In the program loader's order (creation time).
 */
export const orderDocsByUuid = (
  ctx: Ctx,
  programUuid: string,
  uuids: Iterable<string>,
) =>
  programRowsByUuid(uuids, programUuid, (uuid) =>
    ctx.db
      .query("purchaseOrders")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .collect(),
  );

/**
 * A Flight Program's parts requests that hold any of the given lookup keys
 * of one kind (convex/purchasingKeys.ts).
 *
 * @param keys - Blanks and repeats are skipped.
 * @returns In the program loader's order (creation time).
 */
export async function requestDocsByKey(
  ctx: Ctx,
  programUuid: string,
  kind: PurchasingKeyKind,
  keys: Iterable<string>,
): Promise<Doc<"partsRequests">[]> {
  const uuids = await uuidsByKey(ctx, programUuid, "partsRequests", kind, keys);
  return requestDocsByUuid(ctx, programUuid, uuids);
}

/**
 * A Flight Program's purchase orders that hold any of the given lookup keys
 * of one kind (convex/purchasingKeys.ts).
 *
 * @param keys - Blanks and repeats are skipped.
 * @returns In the program loader's order (creation time).
 */
export async function orderDocsByKey(
  ctx: Ctx,
  programUuid: string,
  kind: PurchasingKeyKind,
  keys: Iterable<string>,
): Promise<Doc<"purchaseOrders">[]> {
  const uuids = await uuidsByKey(
    ctx,
    programUuid,
    "purchaseOrders",
    kind,
    keys,
  );
  return orderDocsByUuid(ctx, programUuid, uuids);
}

/**
 * The aircraft's stored flights a review's replay reads (replayFromCheckpoint,
 * src/domain/flightReplay.ts): its latest accepted flight, the latest before
 * the change, the flights in the change's span, then later flights in start
 * order until the replay settles. Every flight of the aircraft when the
 * replay needs them all, or while a row lacks its start column. None for a
 * flight on another aircraft, which the review refuses before replaying.
 *
 * @param aircraft - The aircraft the review names.
 * @param reviewed - The reviewed flight's row, if found.
 * @param review - The review, whose corrected flight decides the change.
 * @returns The rows, the reviewed one among them, and the window to give the
 *   review unless they are every flight; the review asks the replay the same
 *   of the window and refuses with an internal error if it would not settle.
 */
export async function reviewReplayDocs(
  ctx: Ctx,
  aircraft: Doc<"aircraft">,
  reviewed: Doc<"flights"> | null,
  review: FlightReview,
): Promise<ReviewReplayDocs> {
  if (reviewed?.aircraftUuid !== aircraft.uuid)
    return { rows: [], window: { flights: [] } };
  if (await hasUnfilledStart(ctx, aircraft.uuid))
    return everyFlight(ctx, aircraft.uuid);
  const latest = await latestAcceptedDocs(ctx, aircraft.uuid, undefined);
  const before = decodeFlight(reviewed);
  const after = reviewedFlight(before, review);
  const span = changeSpan(before, after);
  const rows = [
    reviewed,
    ...(span
      ? await latestAcceptedDocs(ctx, aircraft.uuid, span.from)
      : latest),
    ...(span ? await startedWithin(ctx, aircraft.uuid, span) : []),
  ];
  const load = {
    aircraft,
    rows,
    after,
    span,
    latest: latest.map(decodeFlight)[0],
  };
  if ((await readUntilSettled(ctx, load)) !== "settled")
    return everyFlight(ctx, aircraft.uuid);
  return { rows: inLoadOrder(rows, [aircraft]), window: windowOf(load) };
}

/**
 * Whether any of the aircraft's flights lacks the start column the start
 * index reads (migrations:backfillHistoryColumns fills it), so a read by that
 * index would miss it.
 *
 * @param aircraftUuid - The aircraft whose flights are checked.
 * @returns True when one does.
 */
export async function hasUnfilledStart(ctx: Ctx, aircraftUuid: string) {
  const row = await ctx.db
    .query("flights")
    .withIndex("started", (q) =>
      q.eq("aircraftUuid", aircraftUuid).eq("startedAt", undefined),
    )
    .first();
  return row !== null;
}

/**
 * Rows of a program-wide table from several bounded reads as the program
 * loader holds them: each once, by creation time.
 */
export function inProgramOrder<D extends ProgramRow>(rows: readonly D[]): D[] {
  return byCreation(unique(rows));
}

/**
 * Cost rows from several bounded reads as the program loader holds them:
 * each once, records on an aircraft first, by aircraft uuid (as the program
 * index orders it) then creation time, and the settings row (aircraft "")
 * last.
 */
export function inCostLoadOrder(rows: readonly Doc<"costs">[]): Doc<"costs">[] {
  const once = unique(rows);
  return [
    ...byProgramOrder(once.filter((r) => r.aircraftUuid)),
    ...byProgramOrder(once.filter((r) => !r.aircraftUuid)),
  ];
}

/**
 * Rows from several bounded reads as one whole-history load holds them:
 * each once, by aircraft in the program's order, then by creation time.
 */
export function inLoadOrder<D extends AircraftRow>(
  rows: readonly D[],
  fleet: Fleet,
): D[] {
  const position = new Map(fleet.map((a, i) => [a.uuid, i]));
  return unique(rows).sort(
    (a, b) =>
      position.get(a.aircraftUuid)! - position.get(b.aircraftUuid)! ||
      a._creationTime - b._creationTime,
  );
}

async function rowsByUuid<D extends AircraftRow>(
  uuids: Iterable<string>,
  fleet: Fleet,
  read: (uuid: string) => Promise<D[]>,
): Promise<D[]> {
  const wanted = [...new Set(uuids)].filter(Boolean);
  const rows = await Promise.all(wanted.map(read));
  return inLoadOrder(onFleet(rows.flat(), fleet), fleet);
}

async function programRowsByUuid<D extends ProgramRow>(
  uuids: Iterable<string>,
  programUuid: string,
  read: (uuid: string) => Promise<D[]>,
): Promise<D[]> {
  const wanted = [...new Set(uuids)].filter(Boolean);
  const rows = await Promise.all(wanted.map(read));
  return inProgramOrder(
    rows.flat().filter((r) => r.programUuid === programUuid),
  );
}

function onFleet<D extends { aircraftUuid: string }>(
  rows: readonly D[],
  fleet: Fleet,
): D[] {
  const ids = new Set(fleet.map((a) => a.uuid));
  return rows.filter((r) => ids.has(r.aircraftUuid));
}

function unique<D extends { _id: string }>(rows: readonly D[]): D[] {
  return [...new Map(rows.map((r) => [r._id, r])).values()];
}

function byCreation<D extends { _creationTime: number }>(rows: D[]): D[] {
  return rows.sort((a, b) => a._creationTime - b._creationTime);
}

// The program index orders cost records by aircraft uuid (as code units,
// like the index's ASCII uuids), then creation.
function byProgramOrder(rows: Doc<"costs">[]): Doc<"costs">[] {
  return rows.sort(
    (a, b) =>
      Number(a.aircraftUuid > b.aircraftUuid) -
        Number(a.aircraftUuid < b.aircraftUuid) ||
      a._creationTime - b._creationTime,
  );
}

// Adds later flights in start order. It asks the replay again only once the
// flights read since the span have doubled and the next one starts a new
// instant, so a window running to the latest flight costs a logarithmic
// number of replays and always ends on a whole instant. "more" once none is
// left means the flights never reached the latest one, which only every
// flight can tell.
async function readUntilSettled(
  ctx: Ctx,
  load: ReplayLoad,
): Promise<ReplayNeed> {
  const first = replayNeed(load);
  if (first !== "more" || !load.span) return first;
  let read = 0;
  let askAt = 1;
  let instant: number | undefined;
  for await (const row of laterFlights(ctx, load.aircraft, load.span)) {
    const asks = read >= askAt && row.startedAt !== instant;
    const need = asks ? replayNeed(load) : "more";
    if (need !== "more") return need;
    if (asks) askAt *= 2;
    load.rows.push(row);
    read++;
    instant = row.startedAt;
  }
  return replayNeed(load);
}

function laterFlights(ctx: Ctx, aircraft: Doc<"aircraft">, span: ReplaySpan) {
  return ctx.db
    .query("flights")
    .withIndex("started", (q) =>
      q.eq("aircraftUuid", aircraft.uuid).gt("startedAt", span.through),
    );
}

function windowOf({ aircraft, rows, latest }: ReplayLoad): LoadedWindow {
  return {
    flights: inLoadOrder(rows, [aircraft]).map(decodeFlight),
    latest,
  };
}

async function everyFlight(
  ctx: Ctx,
  aircraftUuid: string,
): Promise<ReviewReplayDocs> {
  return { rows: await aircraftFlightDocs(ctx, aircraftUuid) };
}

// A refusal settles it too: the review raises it, in its own order, from the
// same flights.
function replayNeed(load: ReplayLoad): ReplayNeed {
  const { flights, latest } = windowOf(load);
  try {
    const { kind } = replayFromCheckpoint(
      load.aircraft,
      flights,
      load.after,
      latest,
    );
    return kind === "replayed" ? "settled" : kind;
  } catch (error) {
    if (error instanceof Rejection || error instanceof ZodError)
      return "settled";
    throw error;
  }
}

// Newest first, skipping held and rejected flights.
async function latestAcceptedDocs(
  ctx: Ctx,
  aircraftUuid: string,
  before: number | undefined,
): Promise<Doc<"flights">[]> {
  const newestFirst = ctx.db
    .query("flights")
    .withIndex("started", (q) =>
      before === undefined
        ? q.eq("aircraftUuid", aircraftUuid)
        : q.eq("aircraftUuid", aircraftUuid).lt("startedAt", before),
    )
    .order("desc");
  for await (const row of newestFirst)
    if (row.status === "accepted") return [row];
  return [];
}

function startedWithin(ctx: Ctx, aircraftUuid: string, span: ReplaySpan) {
  return ctx.db
    .query("flights")
    .withIndex("started", (q) =>
      q
        .eq("aircraftUuid", aircraftUuid)
        .gte("startedAt", span.from)
        .lte("startedAt", span.through),
    )
    .collect();
}

function aircraftFlightDocs(ctx: Ctx, aircraftUuid: string) {
  return ctx.db
    .query("flights")
    .withIndex("aircraft", (q) => q.eq("aircraftUuid", aircraftUuid))
    .collect();
}
