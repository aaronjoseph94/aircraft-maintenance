/**
 * Responsibility: Seeds Flight Programs, their callers and a change log that
 *   reaches every index History's program-wide page reads, for the suites
 *   that measure that page and compare it with the earlier scan.
 * Layer: Test. Fixture for convex-test suites; never shipped in the build.
 * Dependencies: convex (_generated, collections), src/data/demo,
 *   src/domain (costs, management).
 *
 * The other programs' uuids sort below and above the paged one, so the rows
 * they wrote on an aircraft lie on both sides of its own in the audit index
 * `aircraftProgram`.
 */
import type { Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { encode } from "../../convex/collections";
import { demoSnapshot } from "../../src/data/demo";
import { costRecordSchema } from "../../src/domain/costs";
import { recordSchema } from "../../src/domain/management";

/** The program History pages. */
export const LOG_PROGRAM = "demo-program";
/** A program whose uuid sorts before {@link LOG_PROGRAM}'s. */
export const BELOW_PROGRAM = "aaa-program";
/** A program whose uuid sorts after {@link LOG_PROGRAM}'s. */
export const ABOVE_PROGRAM = "zzz-program";
/** Each program's aircraft as seeded; `unassigned` has no program. */
export const LOG_AIRCRAFT = {
  [LOG_PROGRAM]: ["log-a1", "log-a2", "log-a3", "log-a4", "log-a5", "log-a6"],
  [BELOW_PROGRAM]: ["log-b1"],
  [ABOVE_PROGRAM]: ["log-z1"],
  unassigned: ["log-u1"],
} as const;
/** Every aircraft the fixture seeds, whatever its program. */
export const ALL_LOG_AIRCRAFT: readonly string[] =
  Object.values(LOG_AIRCRAFT).flat();
/** The program's labor rates: rows about them name a cost record. */
export const LOG_RATES = ["rate-0", "rate-1"];
/** A location of the program that once belonged to {@link BELOW_PROGRAM}. */
export const MOVED_LOCATION = "location-moved";
/** Each program's own location, as seeded. */
export const LOG_LOCATIONS = {
  [LOG_PROGRAM]: "location-log",
  [BELOW_PROGRAM]: "location-below",
  [ABOVE_PROGRAM]: "location-above",
} as const;

const PROGRAMS = [LOG_PROGRAM, BELOW_PROGRAM, ABOVE_PROGRAM] as const;
const SESSION_MS = 86_400_000;
// About the size of a job card's change-log row, so bytes read mean something.
const ROW_NOTES = "Torque values recorded. ".repeat(40);
// Rows per aircraft in each unit of the steady log: thirty job cards a unit,
// each saved twice and signed.
const STEADY_ROWS = 90;
const CARD_ACTIONS = ["taskCard.save", "taskCard.save", "taskCard.sign"];
// Every this many steps the steady log adds program rows, a row of another
// program's aircraft and, every second time, a row a transfer listed.
const PROGRAM_ROW_EVERY = 10;
// The program's own rows after a fleet's overlapping ranges.
const FLEET_OWN_ROWS = 200;
// Rows from before the steady stretches on each index the program's own
// misses: more than the largest page, so every source fills its first read
// at any size of history.
const OLDER_ROWS = 120;

/** One change-log row as the fixture writes it. */
export interface LogRow {
  programUuid?: string;
  aircraftUuid?: string;
  entityUuid: string;
  action: string;
  /** Lists the row for this program, as a transfer of its record does. */
  listedFor?: string;
}

/** The identity subjects of the callers who page the log. */
export interface LogCallers {
  /** Program administrator of {@link LOG_PROGRAM}. */
  admin: string;
  /** Member of {@link LOG_PROGRAM} who reads its first two aircraft. */
  member: string;
  /** Program administrators of the programs below and above it. */
  belowAdmin: string;
  aboveAdmin: string;
  /** System administrator working in {@link LOG_PROGRAM}. */
  system: string;
  /** System administrator in Unassigned records. */
  unassigned: string;
  /** System administrator who moves records between programs. */
  mover: string;
}

/**
 * Seeds the three programs, their aircraft, locations and the program's
 * labor rates, and the callers.
 *
 * @returns The callers' identity subjects.
 */
export async function seedLogWorld(ctx: MutationCtx): Promise<LogCallers> {
  const [program] = demoSnapshot().programs!;
  for (const uuid of PROGRAMS)
    await ctx.db.insert("programs", { ...program, uuid, name: uuid });
  for (const [owner, planes] of Object.entries(LOG_AIRCRAFT))
    for (const uuid of planes) await insertAircraft(ctx, uuid, owner);
  for (const [owner, uuid] of Object.entries(LOG_LOCATIONS))
    await insertLocation(ctx, uuid, owner);
  await insertLocation(ctx, MOVED_LOCATION, LOG_PROGRAM);
  for (const uuid of LOG_RATES)
    await ctx.db.insert(
      "costs",
      encode(
        "costs",
        costRecordSchema.parse({
          uuid,
          version: 1,
          programUuid: LOG_PROGRAM,
          kind: "settings",
          laborRateCents: 9500,
        }),
      ),
    );
  return seedCallers(ctx);
}

/**
 * Writes the rows in order, each in its own creation time, and lists those
 * that name a program in `listedFor`, as a transfer would.
 */
export async function insertLog(
  ctx: MutationCtx,
  rows: readonly LogRow[],
): Promise<void> {
  for (const { listedFor, ...row } of rows) {
    const auditId = await ctx.db.insert("audit", {
      ...row,
      uuid: crypto.randomUUID(),
      actorId: "mechanic",
      at: Date.now(),
      after: JSON.stringify({ notes: ROW_NOTES }),
    });
    if (!listedFor) continue;
    const listed = await ctx.db.get(auditId);
    await ctx.db.insert("transferredAudit", {
      programUuid: listedFor,
      auditId,
      auditCreationTime: listed!._creationTime,
    });
  }
}

/**
 * A program's change log over `units` equal stretches of time, after a
 * stretch its own index misses: legacy rows without a program on its fifth
 * aircraft, rows another program wrote on its sixth before it joined, and
 * rows about a location from before it was transferred in. Each stretch
 * holds thirty job cards an aircraft, three rows each; rows about the
 * program, its people and its labor rates; rows a transfer listed for it;
 * and another program's own rows.
 *
 * @returns The rows, oldest first.
 */
export function steadyLog(units: number): LogRow[] {
  const rows: LogRow[] = [];
  for (let n = 0; n < OLDER_ROWS; n++) rows.push(...olderRows());
  for (let unit = 0; unit < units; unit++)
    for (let step = 0; step < STEADY_ROWS; step++)
      rows.push(...steadyStep(unit, step));
  return rows;
}

/**
 * Adds aircraft to {@link LOG_PROGRAM} until it flies `count`, the seeded six
 * first.
 *
 * @returns The program's aircraft, in that order.
 */
export async function insertFleet(
  ctx: MutationCtx,
  count: number,
): Promise<string[]> {
  const seeded = LOG_AIRCRAFT[LOG_PROGRAM];
  const added = Array.from(
    { length: count - seeded.length },
    (_, n) => `fleet-${String(n + 1).padStart(2, "0")}`,
  );
  for (const uuid of added) await insertAircraft(ctx, uuid, LOG_PROGRAM);
  return [...seeded, ...added];
}

/** The record of the first row the program's own index holds in a fleet. */
export const FLEET_BOUNDARY = "fleet-own-first";

/**
 * A fleet whose rows the program's index misses overlap in time, as after
 * an install that ran before rows carried a program, or a fleet transferred
 * in together: on every aircraft, rows with no program and rows each other
 * program wrote, interleaved, `rowsPerRange` of each; then the program's
 * own rows, the first of them about {@link FLEET_BOUNDARY}.
 *
 * @returns The rows, oldest first.
 */
export function overlappingLog(
  fleet: readonly string[],
  rowsPerRange: number,
): LogRow[] {
  const missed = (aircraftUuid: string): LogRow[] =>
    [undefined, BELOW_PROGRAM, ABOVE_PROGRAM].map((programUuid) => ({
      ...(programUuid ? { programUuid } : {}),
      aircraftUuid,
      entityUuid: `${aircraftUuid}-${programUuid ?? "legacy"}`,
      action: "flight.created",
    }));
  const rows: LogRow[] = [];
  for (let n = 0; n < rowsPerRange; n++) rows.push(...fleet.flatMap(missed));
  const own = Array.from({ length: FLEET_OWN_ROWS }, (_, n) => ({
    programUuid: LOG_PROGRAM,
    aircraftUuid: fleet[n % fleet.length],
    entityUuid: n === 0 ? FLEET_BOUNDARY : `fleet-own-${n}`,
    action: "flight.created",
  }));
  return [...rows, ...own];
}

/**
 * The record whose first row lies halfway back through
 * {@link steadyLog}`(units)`, at the start of a step, so a page below it
 * meets the same rows at any size.
 */
export function steadyHalfway(units: number): string {
  const [first] = LOG_AIRCRAFT[LOG_PROGRAM];
  const card = STEADY_ROWS / 2 / CARD_ACTIONS.length;
  return `${first}-u${Math.floor(units / 2)}-c${card}`;
}

/**
 * A random history of `count` rows over every index the pages read: rows
 * on any aircraft tagged by its program, by none or by another; program,
 * people, labor-rate, order and location rows of each program, some on an
 * aircraft; and rows with no program at all. Entities come from small pools,
 * so a page never looks up more records than History allows.
 *
 * @param random - Numbers in [0, 1), such as {@link seededRandom}'s.
 * @param programOf - Where an aircraft or location belongs now.
 * @returns The rows, oldest first.
 */
export function randomLog(
  random: () => number,
  count: number,
  programOf: (uuid: string) => string | undefined,
): LogRow[] {
  const pick = <T>(items: readonly T[]) =>
    items[Math.floor(random() * items.length)];
  const kinds = [aircraftRow, aircraftRow, aircraftRow, programRow, placeRow];
  return Array.from({ length: count }, () => pick(kinds)({ pick, programOf }));
}

/**
 * Where each seeded aircraft and location belongs, as {@link randomLog}'s
 * `programOf` reads it; undefined for none.
 */
export function seededOwners(): Map<string, string | undefined> {
  const owners = new Map<string, string | undefined>();
  for (const [owner, planes] of Object.entries(LOG_AIRCRAFT))
    for (const uuid of planes)
      owners.set(uuid, owner === "unassigned" ? undefined : owner);
  for (const [owner, uuid] of Object.entries(LOG_LOCATIONS))
    owners.set(uuid, owner);
  return owners.set(MOVED_LOCATION, LOG_PROGRAM);
}

/**
 * A repeatable source of numbers in [0, 1) (mulberry32), so a failing
 * random history can be seeded again.
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

interface RowChoice {
  pick: <T>(items: readonly T[]) => T;
  programOf: (uuid: string) => string | undefined;
}

// Mostly as the app writes it now, tagged by the aircraft's program; else a
// legacy row with none, or a row another program wrote before a transfer.
function aircraftRow({ pick, programOf }: RowChoice): LogRow {
  const aircraftUuid = pick(ALL_LOG_AIRCRAFT);
  const tags = [programOf(aircraftUuid), programOf(aircraftUuid), undefined];
  return {
    programUuid: pick([...tags, ...PROGRAMS]),
    aircraftUuid,
    entityUuid: `${aircraftUuid}-e${pick([0, 1, 2, 3, 4])}`,
    action: pick(["flight.created", "taskCard.save", "stock.saved"]),
  };
}

// Rows about a program, its groups and people, its labor rates and orders
// that it holds or not; and account-wide rows with no program.
function programRow({ pick }: RowChoice): LogRow {
  const programUuid = pick([...PROGRAMS, undefined]);
  const [action, entityUuid] = pick([
    ["program.saved", programUuid ?? "account"],
    ["group.saved", `group-${pick([0, 1, 2])}`],
    ["user.permissions_changed", `user-${pick([0, 1, 2])}`],
    ["cost.settings.laborRate", pick([...LOG_RATES, "rate-other"])],
    ["po.save", `po-${pick([0, 1, 2])}`],
  ]);
  return { programUuid, entityUuid, action };
}

// A location's rows, tagged by its program now, some written on an aircraft.
function placeRow({ pick, programOf }: RowChoice): LogRow {
  const entityUuid = pick(Object.values(LOG_LOCATIONS));
  const aircraftUuid = pick([undefined, pick(ALL_LOG_AIRCRAFT)]);
  return {
    programUuid: programOf(entityUuid),
    ...(aircraftUuid ? { aircraftUuid } : {}),
    entityUuid,
    action: "location.saved",
  };
}

function olderRows(): LogRow[] {
  const [, , , , legacy, joined] = LOG_AIRCRAFT[LOG_PROGRAM];
  return [
    {
      aircraftUuid: legacy,
      entityUuid: `${legacy}-old`,
      action: "flight.created",
    },
    {
      programUuid: ABOVE_PROGRAM,
      aircraftUuid: joined,
      entityUuid: `${joined}-old`,
      action: "flight.created",
    },
    {
      programUuid: BELOW_PROGRAM,
      entityUuid: MOVED_LOCATION,
      action: "location.saved",
      listedFor: LOG_PROGRAM,
    },
  ];
}

function steadyStep(unit: number, step: number): LogRow[] {
  const card = Math.floor(step / CARD_ACTIONS.length);
  const rows: LogRow[] = LOG_AIRCRAFT[LOG_PROGRAM].map((aircraftUuid) => ({
    programUuid: LOG_PROGRAM,
    aircraftUuid,
    entityUuid: `${aircraftUuid}-u${unit}-c${card}`,
    action: CARD_ACTIONS[step % CARD_ACTIONS.length],
  }));
  if (step % PROGRAM_ROW_EVERY > 0) return rows;
  const [rate] = LOG_RATES;
  rows.push(
    {
      programUuid: LOG_PROGRAM,
      entityUuid: LOG_PROGRAM,
      action: "program.saved",
    },
    { programUuid: LOG_PROGRAM, entityUuid: "group-0", action: "group.saved" },
    {
      programUuid: LOG_PROGRAM,
      entityUuid: rate,
      action: "cost.settings.laborRate",
    },
    {
      programUuid: ABOVE_PROGRAM,
      aircraftUuid: LOG_AIRCRAFT[ABOVE_PROGRAM][0],
      entityUuid: `z1-u${unit}-s${step}`,
      action: "flight.created",
    },
  );
  if (step % (2 * PROGRAM_ROW_EVERY) === 0)
    rows.push({
      programUuid: BELOW_PROGRAM,
      entityUuid: MOVED_LOCATION,
      action: "location.saved",
      listedFor: LOG_PROGRAM,
    });
  return rows;
}

async function insertAircraft(ctx: MutationCtx, uuid: string, owner: string) {
  const programUuid = owner === "unassigned" ? undefined : owner;
  await ctx.db.insert("aircraft", {
    ...demoSnapshot().aircraft[0],
    uuid,
    registration: `N${uuid.slice(-2).toUpperCase()}`,
    programUuid,
    program: programUuid ?? "",
  });
}

async function insertLocation(ctx: MutationCtx, uuid: string, owner: string) {
  const record = recordSchema.parse({
    uuid,
    version: 1,
    programUuid: owner,
    kind: "location",
    name: uuid,
    address: "Hangar 4",
    contact: "stores@example.test",
  });
  await ctx.db.insert("management", encode("management", record));
}

async function seedCallers(ctx: MutationCtx): Promise<LogCallers> {
  const [first, second] = LOG_AIRCRAFT[LOG_PROGRAM];
  const managers = (programUuid: string) =>
    insertGroup(ctx, programUuid, [], true);
  const pilots = await insertGroup(ctx, LOG_PROGRAM, [first, second], false);
  return {
    admin: await signIn(ctx, false, LOG_PROGRAM, [await managers(LOG_PROGRAM)]),
    member: await signIn(ctx, false, LOG_PROGRAM, [pilots]),
    belowAdmin: await signIn(ctx, false, BELOW_PROGRAM, [
      await managers(BELOW_PROGRAM),
    ]),
    aboveAdmin: await signIn(ctx, false, ABOVE_PROGRAM, [
      await managers(ABOVE_PROGRAM),
    ]),
    system: await signIn(ctx, true, LOG_PROGRAM, []),
    unassigned: await signIn(ctx, true, "", []),
    mover: await signIn(ctx, true, LOG_PROGRAM, []),
  };
}

function insertGroup(
  ctx: MutationCtx,
  programUuid: string,
  aircraftIds: string[],
  programAdmin: boolean,
): Promise<Id<"groups">> {
  return ctx.db.insert("groups", {
    programUuid,
    programAdmin,
    name: programAdmin ? "Managers" : "Pilots",
    aircraftIds,
    permissions: ["read"],
  });
}

async function signIn(
  ctx: MutationCtx,
  isAdmin: boolean,
  activeProgramUuid: string,
  groupIds: Id<"groups">[],
): Promise<string> {
  const userId = await ctx.db.insert("users", {
    name: isAdmin ? "Root" : "Member",
    active: true,
    isAdmin,
    activeProgramUuid,
    groupIds,
  });
  const session = await ctx.db.insert("authSessions", {
    userId,
    expirationTime: Date.now() + SESSION_MS,
  });
  return `${userId}|${session}`;
}
