/**
 * Responsibility: Pins the monthly dollar cap on flight tracking's server
 *   side: who may set it, its range, the budget held under it, what a form
 *   without it keeps, prices that are not the list prices, a row saved before
 *   it, the audit trail (price changes included), and that a new cap bears on
 *   the next paid call.
 * Layer: Test. convex-test suite with the provider stubbed; never shipped.
 * Dependencies: convex (tracking, trackingSettings, operations),
 *   tests/fixtures/trackingWorld.ts, src/domain (rejection, tracking).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import {
  DEFAULT_TRACKING_SETTINGS,
  budgetUsedUpMessage,
  trackingMonth,
} from "../src/domain/tracking";
import type {
  TrackingPrices,
  TrackingSettings,
} from "../src/domain/trackingTypes";
import {
  OTHER_PROGRAM,
  OWNED,
  PROGRAM,
  TEST_KEY,
  restoreWorld,
  seedTrackingWorld,
  stubProvider,
  switchOn,
  type Role,
  type TrackingWorld,
} from "../tests/fixtures/trackingWorld";

const ADMIN_ONLY = "Administrator permission required.";
const SESSION_REQUIRED = "An active account and session are required.";
const CAP_RANGE =
  "The monthly tracking cap must be more than $0 and at most $200.";
const CAP_CENTS =
  "The monthly tracking cap must be in whole cents, such as $12.34.";
const MILLIONTHS = 1_000_000;
const FIVE_MINUTES = 5 * 60_000;

let world: TrackingWorld;

beforeEach(async () => {
  world = await seedTrackingWorld();
});
afterEach(restoreWorld);

const status = async () =>
  (await world.as("admin").query(api.operations.snapshot, {}))?.tracking
    ?.status;
const storedCap = async () => (await status())?.monthlyCapUsd;

/** Saves settings as the administrator, at the version the status shows. */
async function save(fields: Partial<TrackingSettings>, version?: number) {
  const settings = {
    ...DEFAULT_TRACKING_SETTINGS,
    enabled: true,
    ...fields,
    version: version ?? (await status())?.version ?? 0,
  };
  return world
    .as("admin")
    .mutation(api.trackingSettings.saveSettings, { settings });
}

/** Saves a cap with the budget at it, the way the Settings panel does. */
const saveCap = (monthlyCapUsd: number) =>
  save({ monthlyCapUsd, monthlyBudget: monthlyCapUsd });

describe("who may set the cap", () => {
  it("lets only a system administrator, and leaves the cap as it was", async () => {
    await switchOn(world);
    const roles: Role[] = [
      "pilot",
      "untracked",
      "owner",
      "retiredBoard",
      "outsider",
    ];
    for (const role of roles)
      await expect(
        world.as(role).mutation(api.trackingSettings.saveSettings, {
          settings: {
            ...DEFAULT_TRACKING_SETTINGS,
            enabled: true,
            monthlyCapUsd: 200,
            monthlyBudget: 200,
            version: 2,
          },
        }),
      ).rejects.toThrow(ADMIN_ONLY);
    await expect(
      world.t.mutation(api.trackingSettings.saveSettings, {
        settings: { ...DEFAULT_TRACKING_SETTINGS, monthlyCapUsd: 200 },
      }),
    ).rejects.toThrow(SESSION_REQUIRED);
    expect(await storedCap()).toBe(50);
  });

  it("lets an administrator set it", async () => {
    await switchOn(world);
    await saveCap(120);
    expect(await storedCap()).toBe(120);
  });
});

describe("the cap's range", () => {
  beforeEach(() => switchOn(world));

  it.each([0.01, 1, 75.5, 200])("allows a cap of $%s", async (cap) => {
    await saveCap(cap);
    expect(await storedCap()).toBe(cap);
  });

  it.each([
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    200.01,
    201,
  ])("refuses a cap of %s, and keeps the old one", async (cap) => {
    // The budget stays $50: the cap's range is checked before the budget's.
    await expect(save({ monthlyCapUsd: cap })).rejects.toThrow(CAP_RANGE);
    expect(await storedCap()).toBe(50);
  });

  it.each([0.001, 0.005, 75.555, 1e-7])(
    "refuses a cap of %s, which has a fraction of a cent, and keeps the old one",
    async (cap) => {
      await expect(save({ monthlyCapUsd: cap })).rejects.toThrow(CAP_CENTS);
      expect(await storedCap()).toBe(50);
    },
  );
});

describe("the budget held under the cap", () => {
  beforeEach(() => switchOn(world));

  it("refuses a budget over the cap, wording the cap as dollars", async () => {
    await expect(save({ monthlyBudget: 50.01 })).rejects.toThrow(
      "The monthly tracking budget can't be more than $50.",
    );
    await expect(
      save({ monthlyCapUsd: 75.5, monthlyBudget: 75.51 }),
    ).rejects.toThrow("The monthly tracking budget can't be more than $75.50.");
    await expect(
      save({ monthlyCapUsd: 200, monthlyBudget: 250 }),
    ).rejects.toThrow("The monthly tracking budget can't be more than $200.");
  });

  it("refuses lowering the cap under the budget", async () => {
    await expect(save({ monthlyCapUsd: 20 })).rejects.toThrow(
      "The monthly tracking budget can't be more than $20.",
    );
    expect(await storedCap()).toBe(50);
  });

  it("holds a credit provider to the cap by the dollars its credits cost", async () => {
    const airnav = { provider: "airnav" as const, monthlyCapUsd: 50 };
    await expect(save({ ...airnav, monthlyBudget: 4167 })).rejects.toThrow(
      "The monthly tracking budget can't be more than $50.",
    );
    await save({ ...airnav, monthlyBudget: 4166 });
    expect(await status()).toMatchObject({
      unit: "credits",
      monthlyBudget: 4166,
      monthlyCapUsd: 50,
    });
  });

  it("refuses a stale form and changes nothing", async () => {
    await expect(save({ monthlyCapUsd: 80 }, 1)).rejects.toThrow(
      STALE_RECORD_MESSAGE,
    );
    expect(await storedCap()).toBe(50);
  });
});

describe("a form that sends less than the settings hold", () => {
  beforeEach(() => switchOn(world));

  it("keeps the stored cap when the form sends none", async () => {
    await saveCap(100);
    const { monthlyCapUsd: _cap, ...noCap } = {
      ...DEFAULT_TRACKING_SETTINGS,
      enabled: true,
      monthlyBudget: 100,
      version: (await status())?.version ?? 0,
    };
    await world
      .as("admin")
      .mutation(api.trackingSettings.saveSettings, { settings: noCap });
    expect(await storedCap()).toBe(100);
  });

  it("holds a form without a cap to the stored one", async () => {
    const { monthlyCapUsd: _cap, ...noCap } = {
      ...DEFAULT_TRACKING_SETTINGS,
      enabled: true,
      monthlyBudget: 51,
      version: (await status())?.version ?? 0,
    };
    await expect(
      world
        .as("admin")
        .mutation(api.trackingSettings.saveSettings, { settings: noCap }),
    ).rejects.toThrow("The monthly tracking budget can't be more than $50.");
  });

  it("keeps the stored prices of a provider the form sends none for", async () => {
    const listed = DEFAULT_TRACKING_SETTINGS.prices.flightradar24;
    const flightradar24 = { ...listed, position: listed.position + 1 };
    const { prices } = DEFAULT_TRACKING_SETTINGS;
    await save({ prices: { ...prices, flightradar24 } });
    const { flightradar24: _omitted, ...without } = prices;
    await save({ prices: without as TrackingSettings["prices"] });
    expect((await status())?.prices.flightradar24).toEqual(flightradar24);
  });

  it("round-trips prices that are not the list prices, as the panel sends them", async () => {
    const custom = dearerThanList();
    await save({ prices: custom });
    const shown = (await status())?.prices;
    expect(shown).toEqual(custom);
    await save({ prices: shown });
    expect((await status())?.prices).toEqual(custom);
  });
});

describe("settings stored before the cap was settable", () => {
  beforeEach(async () => {
    const { monthlyCapUsd: _cap, ...old } = DEFAULT_TRACKING_SETTINGS;
    await world.t.run((ctx) =>
      ctx.db.insert("trackingSettings", {
        settings: { ...old, enabled: true, version: 1 },
        updatedAt: Date.now(),
      }),
    );
  });

  it("reads as the $50 cap they were held to", async () => {
    expect(await storedCap()).toBe(50);
  });

  it("is still held to $50 when saved without a cap", async () => {
    const { monthlyCapUsd: _cap, ...noCap } = {
      ...DEFAULT_TRACKING_SETTINGS,
      enabled: true,
      version: 1,
    };
    const saveOld = (monthlyBudget: number) =>
      world.as("admin").mutation(api.trackingSettings.saveSettings, {
        settings: { ...noCap, monthlyBudget },
      });
    await expect(saveOld(50.01)).rejects.toThrow(
      "The monthly tracking budget can't be more than $50.",
    );
    await saveOld(50);
    expect(await storedCap()).toBe(50);
  });

  it("refuses a call once the old row's $50 is spent", async () => {
    await world.t.run((ctx) =>
      ctx.db.insert("trackingUsage", {
        month: trackingMonth(Date.now()),
        provider: "flightaware",
        programUuid: OTHER_PROGRAM,
        spent: 0,
        spentUsd: 50 * MILLIONTHS,
      }),
    );
    await world.as("admin").action(api.trackingSettings.replaceKey, {
      provider: "flightaware",
      key: TEST_KEY,
      version: 1,
    });
    const fetcher = stubProvider();
    await expect(locate()).rejects.toThrow(
      budgetUsedUpMessage(trackingMonth(Date.now())),
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("the audit trail", () => {
  it("records the cap before and after, and never the key", async () => {
    await switchOn(world);
    await saveCap(100);
    const rows = await world.t.run((ctx) => ctx.db.query("audit").collect());
    const saves = rows.filter((r) => r.action === "tracking.settings.updated");
    const last = saves[saves.length - 1];
    expect(JSON.parse(last.before ?? "{}")).toMatchObject({
      monthlyCapUsd: 50,
    });
    expect(JSON.parse(last.after ?? "{}")).toMatchObject({
      monthlyCapUsd: 100,
      monthlyBudget: 100,
    });
    expect(JSON.stringify(rows)).not.toContain(TEST_KEY);
  });

  it("records a changed price table whole, before and after", async () => {
    await switchOn(world);
    const custom = dearerThanList();
    await save({ prices: custom });
    const [change] = await settingsChanges();
    expect(JSON.parse(change.before ?? "{}").prices).toEqual(
      DEFAULT_TRACKING_SETTINGS.prices,
    );
    expect(JSON.parse(change.after ?? "{}").prices).toEqual(custom);
  });

  // Characterizes current behaviour: the panel no longer edits prices, but a
  // system administrator's own client may still send a price table, and a
  // credit price near zero makes the dollar cap bound nothing for it.
  it("takes a near-zero credit price from an administrator's client, and audits it", async () => {
    await switchOn(world);
    const { prices } = DEFAULT_TRACKING_SETTINGS;
    const nearZero = { ...prices.airnav, usdPerCredit: 0.000_001 };
    await save({
      provider: "airnav",
      prices: { ...prices, airnav: nearZero },
      monthlyBudget: 50_000_000,
    });
    expect(await status()).toMatchObject({
      provider: "airnav",
      monthlyBudget: 50_000_000,
      monthlyCapUsd: 50,
    });
    const [change] = await settingsChanges();
    expect(JSON.parse(change.after ?? "{}").prices.airnav).toEqual(nearZero);
  });

  it("writes nothing for a cap that was refused", async () => {
    await switchOn(world);
    const count = async () =>
      (await world.t.run((ctx) => ctx.db.query("audit").collect())).length;
    const before = await count();
    await expect(saveCap(201)).rejects.toThrow(CAP_RANGE);
    expect(await count()).toBe(before);
  });
});

describe("who sees the cap", () => {
  beforeEach(() => switchOn(world));

  it("shows it to a system administrator only", async () => {
    expect(await storedCap()).toBe(50);
    for (const role of [
      "pilot",
      "untracked",
      "owner",
      "retiredBoard",
    ] as const) {
      const snapshot = await world.as(role).query(api.operations.snapshot, {});
      expect(snapshot?.tracking?.status).toBeUndefined();
      expect(JSON.stringify(snapshot)).not.toContain("monthlyCapUsd");
    }
  });
});

describe("a new cap and the next paid call", () => {
  beforeEach(() => switchOn(world));

  it("lets a raised cap admit a call the old one refused", async () => {
    await spend(OTHER_PROGRAM, 50);
    const fetcher = stubProvider();
    await expect(locate()).rejects.toThrow(
      budgetUsedUpMessage(trackingMonth(Date.now())),
    );
    await saveCap(100);
    await expect(locate()).resolves.toMatchObject({ aircraftUuid: OWNED });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refuses the next call once a lowered cap is under the month's spend", async () => {
    await saveCap(100);
    await spend(OTHER_PROGRAM, 60);
    const fetcher = stubProvider();
    await expect(locate()).resolves.toMatchObject({ aircraftUuid: OWNED });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await saveCap(50);
    fetcher.mockClear();
    // Past the cache, so the call would be billed.
    vi.setSystemTime(Date.now() + FIVE_MINUTES);
    await expect(locate("admin")).rejects.toThrow(
      budgetUsedUpMessage(trackingMonth(Date.now())),
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("the key an administrator pastes", () => {
  it("is trimmed before it is sealed, and sent to the provider as typed", async () => {
    await world.as("admin").action(api.trackingSettings.replaceKey, {
      provider: "flightaware",
      key: `  ${TEST_KEY}\n`,
      version: 0,
    });
    await save({}, 1);
    const fetcher = stubProvider();
    await locate();
    const [, init] = fetcher.mock.calls[0];
    expect(new Headers(init?.headers).get("x-apikey")).toBe(TEST_KEY);
  });

  it("is not echoed in the refusal of a malformed one", async () => {
    const bad = "short key with spaces";
    const refusal = await world
      .as("admin")
      .action(api.trackingSettings.replaceKey, {
        provider: "flightaware",
        key: bad,
        version: 0,
      })
      .then(
        () => "",
        (error: Error) => error.message,
      );
    expect(refusal).toContain("Enter the provider's API key");
    expect(refusal).not.toContain(bad);
  });
});

/** The list prices with every provider's call prices and credit rate raised. */
function dearerThanList(): TrackingSettings["prices"] {
  const dearer = (listed: TrackingPrices): TrackingPrices => ({
    ...listed,
    position: listed.position + 1,
    ...(listed.usdPerCredit && { usdPerCredit: listed.usdPerCredit * 2 }),
  });
  const { prices } = DEFAULT_TRACKING_SETTINGS;
  return {
    flightaware: dearer(prices.flightaware),
    airnav: dearer(prices.airnav),
    flightradar24: dearer(prices.flightradar24),
  };
}

/** The settings changes in the audit trail, newest first. */
async function settingsChanges() {
  const rows = await world.t.run((ctx) => ctx.db.query("audit").collect());
  return rows.filter((r) => r.action === "tracking.settings.updated").reverse();
}

function locate(role: Role = "pilot") {
  return world
    .as(role)
    .action(api.tracking.locate, { aircraftUuid: OWNED, programUuid: PROGRAM });
}

/** Records a month's spend of `usd` dollars, as the reservations would. */
function spend(programUuid: string, usd: number) {
  return world.t.run((ctx) =>
    ctx.db.insert("trackingUsage", {
      month: trackingMonth(Date.now()),
      provider: "flightaware",
      programUuid,
      spent: 0,
      spentUsd: usd * MILLIONTHS,
    }),
  );
}
