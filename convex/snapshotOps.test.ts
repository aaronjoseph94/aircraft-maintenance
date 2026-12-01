/**
 * Responsibility: Pins the system operations the workspace snapshot makes
 *   (index ranges and separate document reads) for each role at one and ten
 *   fleet-years, and that it returns what whole history narrowed by the
 *   window holds.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex (operations, schema, migrations, _generated),
 *   tests/fixtures (programVolume, legacySnapshot), src/domain (programs,
 *   retention, model).
 *
 * The load test found the snapshot's wall time growing about 0.6 s a fleet-
 * year while its documents and bytes barely grew, until Convex refused it for
 * too many system operations (2026-12-01). Each index range and each db.get is
 * one, so they are counted apart from documents: convex-test counts both in
 * databaseQueries, a proxy over ctx.db counts the gets, and the rest are
 * ranges. The volume links every fifth flight to its flight plan and keeps a
 * job card template from the oldest year, as the load test's programs do.
 */
import { convexTest, type TestConvex } from "convex-test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { QueryCtx } from "./_generated/server";
import { snapshot } from "./operations";
import {
  addCardTemplate,
  linkVolumeFlightPlans,
  seedProgramVolume,
  seedVolumeMechanic,
} from "../tests/fixtures/programVolume";
import { legacySnapshot } from "../tests/fixtures/legacySnapshot";
import { scopedSnapshot } from "../src/domain/programs";
import { retainedSnapshot } from "../src/domain/retention";
import type { Snapshot } from "../src/domain/model";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const SEEDED_AT = Date.UTC(2026, 10, 3, 12);
const DAY = 86_400_000;
const YEAR = 365 * DAY;
const YEARS = [1, 10] as const;
const ROLES = ["admin", "mechanic", "pilot", "owner", "board"] as const;
// Two databases of up to about 75,000 rows on a shared machine, the backfill
// and the whole-history oracle.
const SEED_TIMEOUT_MS = 600_000;
const ROLE_TIMEOUT_MS = 120_000;
// Within 10% of year 1, as historyCost.test.ts holds the window's reads.
const FLAT = 1.1;

type Role = (typeof ROLES)[number];
type Years = (typeof YEARS)[number];

/** What one snapshot call costs: system operations, then what they read. */
interface Operations {
  indexRanges: number;
  gets: number;
  documents: number;
  bytes: number;
}

const measured = new Map<Years, Record<Role, Operations>>();
// Before the plans were linked and the template added, at ten fleet-years.
const unlinked = {} as Record<Role, Operations>;
let tenYears: TestConvex<typeof schema>;
let subjects: Record<Role, string>;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: SEEDED_AT });
  for (const years of YEARS) {
    const t = convexTest(schema, modules);
    const roles = await seed(t, years);
    if (years === 10)
      for (const role of ROLES) unlinked[role] = await measure(t, roles[role]);
    await t.run(async (ctx) => {
      await linkVolumeFlightPlans(ctx);
      await addCardTemplate(ctx, SEEDED_AT - years * YEAR + DAY);
    });
    measured.set(years, await measureRoles(t, roles));
    tenYears = t;
    subjects = roles;
  }
}, SEED_TIMEOUT_MS);

afterAll(() => vi.useRealTimers());

it("matches the recorded operations", async () => {
  await expect(
    JSON.stringify(Object.fromEntries(measured), null, 1),
  ).toMatchFileSnapshot("./__golden__/snapshotOps.json");
});

describe("at ten fleet-years against one", () => {
  it.each(ROLES)("the %s's snapshot makes the same operations", (role) => {
    const [one, ten] = YEARS.map((years) => measured.get(years)![role]);
    expect(ten.indexRanges, role).toBe(one.indexRanges);
    expect(ten.gets, role).toBe(one.gets);
    expect(ten.documents, role).toBeLessThanOrEqual(one.documents * FLAT);
    expect(ten.bytes, role).toBeLessThanOrEqual(one.bytes * FLAT);
  });
});

// The window's own reads find the plans of its flights, and a template's
// age bounds nothing the window keeps.
describe("per-record lookups at ten fleet-years", () => {
  it.each(ROLES)(
    "the %s's snapshot reads no more for linked flight plans and an old template",
    (role) => {
      const linked = measured.get(10)![role];
      expect(linked.indexRanges, role).toBe(unlinked[role].indexRanges);
      expect(linked.gets, role).toBe(unlinked[role].gets);
    },
  );
});

describe("what it returns at ten fleet-years", () => {
  it.each(ROLES)(
    "equals the whole load narrowed by the window for the %s",
    async (role) => {
      vi.useFakeTimers({ toFake: ["Date"], now: SEEDED_AT });
      const client = tenYears.withIdentity({ subject: subjects[role] });
      const served = await client.query(api.operations.snapshot, {});
      const windowed = await client.query((ctx) =>
        legacySnapshot(ctx, (full, today) =>
          scopedSnapshot(retainedSnapshot(full, SEEDED_AT), today),
        ),
      );
      expect(served).toEqual(windowed);
    },
    ROLE_TIMEOUT_MS,
  );
});

// The volume, a mechanic, and the backfill a deployment runs first.
async function seed(t: TestConvex<typeof schema>, years: number) {
  const { accounts } = await t.run((ctx) =>
    seedProgramVolume(ctx, SEEDED_AT, years),
  );
  const mechanic = await t.run((ctx) =>
    seedVolumeMechanic(ctx, SEEDED_AT + DAY),
  );
  await t.action(internal.migrations.backfillHistoryColumns, {});
  return { ...accounts, mechanic };
}

async function measureRoles(
  t: TestConvex<typeof schema>,
  roles: Record<Role, string>,
) {
  const byRole = {} as Record<Role, Operations>;
  for (const role of ROLES) byRole[role] = await measure(t, roles[role]);
  return byRole;
}

// Convex keeps a registered function's handler on `_handler`; calling it
// directly is the only way to hand it a ctx whose gets are counted and to
// read its transaction's metrics after it.
function measure(
  t: TestConvex<typeof schema>,
  subject: string,
): Promise<Operations> {
  const handler = (
    snapshot as unknown as {
      _handler: (ctx: QueryCtx, args: object) => Promise<Snapshot | null>;
    }
  )._handler;
  return t.withIdentity({ subject }).query(async (ctx) => {
    const counted = { gets: 0 };
    expect(await handler(countingGets(ctx, counted), {})).not.toBeNull();
    const metrics = await ctx.meta.getTransactionMetrics();
    return {
      indexRanges: metrics.databaseQueries.used - counted.gets,
      gets: counted.gets,
      documents: metrics.documentsRead.used,
      bytes: metrics.bytesRead.used,
    };
  });
}

function countingGets(ctx: QueryCtx, counted: { gets: number }): QueryCtx {
  const db = new Proxy(ctx.db, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      if (key !== "get") return value.bind(target);
      return (...args: unknown[]) => {
        counted.gets++;
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { ...ctx, db };
}
