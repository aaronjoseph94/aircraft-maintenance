/**
 * Responsibility: Pins the demo adapter's inventory rule against the
 *   server's (ADR-0029): a member with maintenance permission reads and
 *   writes stock, locations and vendors and their files, a read-only member
 *   is refused with the same texts, and purchase orders stay with
 *   administrators.
 * Layer: Test. Vitest suite with fake IndexedDB; never shipped in the build.
 * Dependencies: src/data/store.ts (the demo workspace), ./local, ./demo
 *   (seed), src/domain (inventoryAttachments, model, rejection),
 *   tests/fixtures/inventoryColumns.ts.
 */
import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { readSnapshot, saveSnapshot } from "./local";
import { demoSnapshot } from "./demo";
import { INVENTORY_ACCESS_REQUIRED } from "../domain/inventoryAttachments";
import type { ManagementCommand } from "../domain/management";
import type { Permission, Snapshot } from "../domain/model";
import { Rejection } from "../domain/rejection";
import {
  HOME,
  lot,
  purchaseDraft,
  store,
  vendor,
} from "../../tests/fixtures/inventoryColumns";

afterEach(() => {
  vi.unstubAllGlobals();
});

// The demo workspace, signed in as the demo pilot, who also holds a group
// with `permissions` on every aircraft of the program; the program holds a
// location, a lot and a vendor.
async function demoAs(namespace: string, permissions: Permission[]) {
  vi.stubGlobal("navigator", { onLine: true });
  const seed = demoSnapshot();
  seed.management = [store(), lot({ minimum: 0 }), vendor()];
  seed.groups.push({
    id: "extra",
    name: "Extra",
    programUuid: HOME,
    aircraftIds: [],
    permissions: ["read", ...permissions],
  });
  const pilot = seed.members.find((m) => m.id === "demo-pilot")!;
  pilot.groupIds = [...pilot.groupIds, "extra"];
  seed.user = { ...pilot, activeProgramUuid: HOME };
  await saveSnapshot(namespace + ":all", seed);
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true });
  return {
    backend: useWorkspace.getState().backend!,
    seen: () => useWorkspace.getState().snapshot!,
    stored: async () => (await readSnapshot(namespace + ":all"))!,
    userId: seed.user.id,
  };
}

const newLot = (): ManagementCommand =>
  ({
    action: "record.save",
    requestUuid: crypto.randomUUID(),
    reason: "Received on the shelf",
    record: { ...lot({ minimum: 0 }), uuid: "new-lot", version: 0 },
  }) as ManagementCommand;

const pdf = () =>
  new File(["%PDF-1.4"], "invoice.pdf", { type: "application/pdf" });

const kindsSeen = (s: Snapshot) =>
  (s.management ?? []).map((r) => r.kind).sort();

it("lets a member with maintenance permission read the inventory, write a lot and file on it, as the server does", async () => {
  const { backend, seen, stored, userId } = await demoAs("demo-inv-mechanic", [
    "maintenance",
  ]);
  expect(kindsSeen(seen())).toEqual(["location", "stock", "vendor"]);
  await backend.manage(newLot());
  await backend.attachInventoryFile("lot", pdf());
  const after = await stored();
  expect(after.management?.some((r) => r.uuid === "new-lot")).toBe(true);
  expect(after.inventoryAttachments).toMatchObject([{ stockUuid: "lot" }]);
  const row = after.audit.find((a) => a.entityUuid === "new-lot");
  expect(row).toMatchObject({ actorId: userId, programUuid: HOME });
});

it("refuses a read-only member the same writes with the server's texts, and shows no inventory", async () => {
  const { backend, seen, stored } = await demoAs("demo-inv-reader", []);
  expect(kindsSeen(seen())).toEqual([]);
  const before = await stored();
  const refused = await backend.manage(newLot()).catch((e: unknown) => e);
  expect(refused).toBeInstanceOf(Rejection);
  expect(refused).toMatchObject({ message: "Permission denied." });
  const upload = await backend
    .attachInventoryFile("lot", pdf())
    .catch((e: unknown) => e);
  expect(upload).toBeInstanceOf(Rejection);
  expect(upload).toMatchObject({ message: INVENTORY_ACCESS_REQUIRED });
  expect(await stored()).toEqual(before);
});

it("keeps purchase orders with administrators: a mechanic is refused", async () => {
  const { backend, stored } = await demoAs("demo-inv-po", ["maintenance"]);
  const before = await stored();
  const refused = await backend
    .purchaseOrder({
      kind: "save",
      requestUuid: crypto.randomUUID(),
      drafts: [purchaseDraft()],
    })
    .catch((e: unknown) => e);
  expect(refused).toMatchObject({
    message: "Inventory administrator access is required for purchase orders.",
  });
  expect(await stored()).toEqual(before);
});
