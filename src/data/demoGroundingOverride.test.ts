/**
 * Responsibility: Pins the demo adapter's grounding override against the
 *   server's rules (ADR-0019): maintenance may override through the outbox,
 *   a flight-only pilot is refused the same way, the flight keeps the
 *   override and its grounding items, and the alert reaches administrators.
 * Layer: Test. Vitest suite with fake IndexedDB; never shipped in the build.
 * Dependencies: src/data/store.ts (the demo workspace), ./local, ./demo
 *   (seed), src/domain (aircraftStatus, alerts, model), convex/values.
 */
import "fake-indexeddb/auto";
import { ConvexError } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";
import { readSnapshot, saveSnapshot } from "./local";
import { demoSnapshot } from "./demo";
import { aircraftStatus, OVERRIDE_REFUSAL } from "../domain/aircraftStatus";
import { computeAlerts } from "../domain/alerts";
import {
  localDate,
  type Operation,
  type Permission,
  type Snapshot,
} from "../domain/model";

const REASON = "Inspected the alternator myself";
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

afterEach(() => {
  vi.unstubAllGlobals();
});

// A demo workspace over a grounded N206DF, signed in as the demo pilot with
// `permissions` on every aircraft besides the pilot group's.
async function demoAs(namespace: string, permissions: Permission[]) {
  vi.stubGlobal("navigator", { onLine: true });
  const seed = groundedSeed(permissions);
  await saveSnapshot(namespace + ":all", seed);
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true });
  return {
    workspace: useWorkspace.getState(),
    stored: async () => (await readSnapshot(namespace + ":all"))!,
  };
}

function groundedSeed(permissions: Permission[]): Snapshot {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  s.discrepancies.push({
    uuid: "alternator",
    aircraftUuid: a.uuid,
    description: "Alternator inoperative",
    status: "open",
    grounding: true,
    authorId: s.user.id,
    createdAt: Date.now() - DAY_MS,
  });
  s.groups.push({
    id: "extra",
    name: "Extra",
    programUuid: a.programUuid!,
    aircraftIds: [],
    permissions: ["read", ...permissions],
  });
  const pilot = s.members.find((m) => m.id === "demo-pilot")!;
  pilot.groupIds = [...pilot.groupIds, "extra"];
  s.user = { ...pilot, activeProgramUuid: a.programUuid };
  return s;
}

function overrideFlight(s: Snapshot): Operation {
  const a = s.aircraft[0];
  return {
    programUuid: a.programUuid,
    kind: "flight",
    uuid: crypto.randomUUID(),
    authorId: s.user.id,
    baseVersion: a.version,
    dispatchOverrideReason: REASON,
    input: {
      aircraftUuid: a.uuid,
      pilotId: s.user.id,
      startTime: new Date(Date.now() - HOUR_MS).toISOString(),
      hobbsOn: a.currentHobbs + HOUR_MS / 1000,
      landings: 1,
      cycles: 0,
      origin: "AAA",
      destination: "BBB",
      operation: "Private (Part 91)",
      flightRules: "VFR",
      remarks: "",
      discrepancy: "",
    },
  };
}

it("lets maintenance override through the outbox, keeping the items open", async () => {
  const { workspace, stored } = await demoAs("demo-override-mx", [
    "maintenance",
  ]);
  const op = overrideFlight(await stored());
  await workspace.enqueue(op);
  // enqueue starts the sync itself; wait for the entry to reach the adapter.
  const flight = await vi.waitFor(async () => {
    const found = (await stored()).flights.find((f) => f.uuid === op.uuid);
    if (!found) throw new Error("Flight not synced yet.");
    return found;
  });
  const s = await stored();
  expect(flight.dispatchOverride).toMatchObject({
    by: "demo-pilot",
    reason: REASON,
    items: [
      {
        kind: "discrepancy",
        label: "Open discrepancy: Alternator inoperative",
        entityUuid: "alternator",
      },
    ],
  });
  expect(s.audit.map((e) => e.action)).toContain("flight.dispatch_override");
  expect(aircraftStatus(s, s.aircraft[0].uuid).level).toBe("grounded");
  // The overrider is not told of their own override; an administrator is.
  const today = localDate();
  const kinds = (x: Snapshot) => computeAlerts(x, today).map((a) => a.kind);
  expect(kinds(s)).not.toContain("grounding-override");
  const admin = { ...s, user: s.members.find((m) => m.id === "demo-admin")! };
  expect(kinds(admin)).toContain("grounding-override");
});

it("refuses a flight-only pilot's override at the outbox and in the adapter, as the server does", async () => {
  const { workspace, stored } = await demoAs("demo-override-pilot", []);
  const op = overrideFlight(await stored());
  await expect(workspace.enqueue(op)).rejects.toThrow(OVERRIDE_REFUSAL);
  const refused = await workspace.backend!.submit(op).catch((e) => e);
  expect(refused).toBeInstanceOf(ConvexError);
  expect(refused).toMatchObject({ data: OVERRIDE_REFUSAL });
  expect((await stored()).flights).toEqual([]);
});
