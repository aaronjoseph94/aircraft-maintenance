/**
 * Responsibility: Pins the demo's flight tracking against the server's
 *   rules: off until a system administrator switches it on with a key, the
 *   permission and program checks, the cache, the budget, routes, All
 *   aircraft, and that its state never reaches a view.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/demoTracking.ts, ./demo (seed), src/domain (model,
 *   programs, tracking, trackingAccess).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "./demo";
import {
  demoTrackingCalls,
  demoTrackingState,
  withDemoTracking,
} from "./demoTracking";
import type { Permission, Snapshot } from "../domain/model";
import { scopedSnapshot } from "../domain/programs";
import {
  DEFAULT_TRACKING_SETTINGS,
  TRACKING_OFF_MESSAGE,
} from "../domain/tracking";
import { TRACKING_DENIED_MESSAGE } from "../domain/trackingAccess";
import type { TrackingSettings } from "../domain/trackingTypes";

const KEY = "demo-key-not-real-0000";

// The calls over one in-memory snapshot, as demoBackend runs them.
function harness(start: Snapshot = demoSnapshot()) {
  let full = structuredClone(start);
  const calls = demoTrackingCalls(
    async (change) => {
      const next = structuredClone(full);
      change(next);
      full = next;
    },
    async () => full,
  );
  return { calls, get: () => full, set: (s: Snapshot) => (full = s) };
}

async function switchedOn() {
  const h = harness();
  await h.calls.updateTrackingKey({
    provider: "flightaware",
    key: KEY,
    version: 0,
  });
  const { settings } = demoTrackingState(h.get());
  await h.calls.saveTrackingSettings({ ...settings, enabled: true });
  return h;
}

function asPilot(
  s: Snapshot,
  permissions: Snapshot["groups"][number]["permissions"],
): Snapshot {
  return {
    ...s,
    user: s.members.find((m) => m.id === "demo-pilot")!,
    groups: s.groups.map((g) =>
      g.id === "demo-pilots" ? { ...g, permissions, aircraftIds: [] } : g,
    ),
  };
}

describe("the demo's switch", () => {
  it("starts off, with no key, and refuses every lookup", async () => {
    const h = harness();
    expect(demoTrackingState(h.get())).toMatchObject({
      settings: { enabled: false },
      keys: [],
    });
    await expect(h.calls.trackingLocate("demo-206")).rejects.toThrow(
      TRACKING_OFF_MESSAGE,
    );
    expect(await h.calls.trackingFleet()).toEqual([]);
  });

  it("lets only a system administrator save a key or settings, and audits each without the key", async () => {
    const pilot = harness(asPilot(demoSnapshot(), ["read", "tracking"]));
    await expect(
      pilot.calls.updateTrackingKey({
        provider: "flightaware",
        key: KEY,
        version: 0,
      }),
    ).rejects.toThrow("Administrator permission required.");
    await expect(
      pilot.calls.saveTrackingSettings({
        ...DEFAULT_TRACKING_SETTINGS,
        enabled: true,
      }),
    ).rejects.toThrow("Administrator permission required.");
    const h = await switchedOn();
    const actions = h
      .get()
      .audit.slice(0, 2)
      .map((a) => a.action);
    expect(actions).toEqual([
      "tracking.settings.updated",
      "tracking.key.updated",
    ]);
    expect(JSON.stringify(h.get())).not.toContain(KEY);
  });

  it("refuses a save made from a stale form", async () => {
    const h = await switchedOn();
    await expect(
      h.calls.saveTrackingSettings({
        ...DEFAULT_TRACKING_SETTINGS,
        enabled: false,
      }),
    ).rejects.toThrow();
  });
});

describe("lookups once on", () => {
  it("answers a position and serves it from the cache, charged once", async () => {
    const h = await switchedOn();
    const first = await h.calls.trackingLocate("demo-206");
    const again = await h.calls.trackingLocate("demo-206");
    expect(again).toEqual(first);
    expect(demoTrackingState(h.get()).usage).toHaveLength(1);
  });

  it("refuses an aircraft the user may not track, worded as for another program's", async () => {
    const h = await switchedOn();
    h.set(asPilot(h.get(), ["read", "flight"]));
    await expect(h.calls.trackingLocate("demo-206")).rejects.toThrow(
      TRACKING_DENIED_MESSAGE,
    );
    await expect(h.calls.trackingLocate("no-such-aircraft")).rejects.toThrow(
      TRACKING_DENIED_MESSAGE,
    );
  });

  it("refuses a whole refresh when any aircraft is not the user's to track", async () => {
    const h = await switchedOn();
    await expect(
      h.calls.trackingRefresh(["demo-206", "elsewhere"]),
    ).rejects.toThrow(TRACKING_DENIED_MESSAGE);
    expect(demoTrackingState(h.get()).usage).toEqual([]);
  });

  it("refreshes each aircraft once, the cached ones free", async () => {
    const h = await switchedOn();
    await h.calls.trackingLocate("demo-206");
    const results = await h.calls.trackingRefresh([
      "demo-206",
      "demo-208",
      "demo-206",
    ]);
    expect(results.map((r) => r.outcome)).toEqual(["cached", "looked-up"]);
  });
});

describe("All aircraft and views", () => {
  it("lists the fleet's last positions without ids, only to who may read them", async () => {
    const h = await switchedOn();
    await h.calls.trackingLocate("demo-206");
    const fleet = await h.calls.trackingFleet();
    expect(fleet.map((f) => f.registration)).toContain("N206DF");
    expect(JSON.stringify(fleet)).not.toContain("demo-206");
    h.set({
      ...h.get(),
      user: { ...h.get().user, isAdmin: false, groupIds: [] },
    });
    expect(await h.calls.trackingFleet()).toEqual([]);
  });

  it("needs See flight tracking as well as read for a member", async () => {
    const h = await switchedOn();
    await h.calls.trackingLocate("demo-206");
    const member = (permissions: Permission[]) => {
      const s = h.get();
      h.set({
        ...s,
        user: { ...s.user, isAdmin: false, groupIds: ["demo-pilots"] },
        groups: s.groups.map((g) =>
          g.id === "demo-pilots" ? { ...g, permissions, aircraftIds: [] } : g,
        ),
      });
    };
    member(["read", "flight"]);
    expect(await h.calls.trackingFleet()).toEqual([]);
    member(["read", "tracking"]);
    const fleet = await h.calls.trackingFleet();
    expect(fleet.map((f) => f.registration)).toContain("N206DF");
  });

  it("never puts the demo's provider state in a view", async () => {
    const h = await switchedOn();
    const view = scopedSnapshot(withDemoTracking(h.get(), Date.now()));
    expect(view).not.toHaveProperty("trackingDemo");
    expect(view.tracking?.status?.configured).toBe(true);
  });
});

describe("the demo's monthly dollar cap", () => {
  const CAP_RANGE =
    "The monthly tracking cap must be more than $0 and at most $200.";
  const save = async (
    h: Awaited<ReturnType<typeof switchedOn>>,
    fields: Partial<TrackingSettings>,
  ) => {
    const { settings } = demoTrackingState(h.get());
    await h.calls.saveTrackingSettings({ ...settings, ...fields });
  };
  const cap = (h: Awaited<ReturnType<typeof switchedOn>>) =>
    demoTrackingState(h.get()).settings.monthlyCapUsd;

  it("starts at $50 and takes a cap up to $200, with the budget under it", async () => {
    const h = await switchedOn();
    expect(cap(h)).toBe(50);
    await save(h, { monthlyCapUsd: 200, monthlyBudget: 200 });
    expect(cap(h)).toBe(200);
    expect(
      scopedSnapshot(withDemoTracking(h.get(), Date.now())).tracking?.status,
    ).toMatchObject({ monthlyCapUsd: 200, monthlyBudget: 200 });
  });

  it("refuses a cap over $200, as the server does, and keeps the old one", async () => {
    const h = await switchedOn();
    await expect(save(h, { monthlyCapUsd: 201 })).rejects.toThrow(CAP_RANGE);
    await expect(save(h, { monthlyCapUsd: 0 })).rejects.toThrow(CAP_RANGE);
    expect(cap(h)).toBe(50);
  });

  it("takes one cent and refuses a tenth of one, as the server does", async () => {
    const h = await switchedOn();
    await save(h, { monthlyCapUsd: 0.01, monthlyBudget: 0.01 });
    expect(cap(h)).toBe(0.01);
    await expect(
      save(h, { monthlyCapUsd: 0.001, monthlyBudget: 0.001 }),
    ).rejects.toThrow(
      "The monthly tracking cap must be in whole cents, such as $12.34.",
    );
    expect(cap(h)).toBe(0.01);
  });

  it("refuses a budget over the cap, wording the cap as dollars", async () => {
    const h = await switchedOn();
    await expect(save(h, { monthlyBudget: 50.01 })).rejects.toThrow(
      "The monthly tracking budget can't be more than $50.",
    );
  });

  it("leaves a cap to a system administrator", async () => {
    const pilot = harness(asPilot(demoSnapshot(), ["read", "tracking"]));
    await expect(
      pilot.calls.saveTrackingSettings({
        ...DEFAULT_TRACKING_SETTINGS,
        monthlyCapUsd: 200,
        monthlyBudget: 200,
      }),
    ).rejects.toThrow("Administrator permission required.");
  });

  it("holds a demo saved before the cap to $50", async () => {
    const h = await switchedOn();
    const { monthlyCapUsd: _cap, ...old } = demoTrackingState(h.get()).settings;
    // Stored demo state is typed as complete, but an old one lacks the cap.
    const settings = old as TrackingSettings;
    h.set({
      ...h.get(),
      trackingDemo: { ...demoTrackingState(h.get()), settings },
    });
    expect(cap(h)).toBe(50);
  });
});
