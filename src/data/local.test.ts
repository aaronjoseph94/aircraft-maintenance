/**
 * Responsibility: Pins the device cache: its database, store and key names,
 *   queue order, the queued photo store, the unsynced counts per namespace,
 *   the listing of work left under other namespaces, connection release on
 *   another tab's upgrade, and positions a provider limits kept off the device.
 * Layer: Test. Vitest suite over fake-indexeddb; never shipped in the build.
 * Dependencies: src/data/local.ts, src/data/demo.ts, src/domain/model.ts
 *   (types), fake-indexeddb, idb.
 */
import "fake-indexeddb/auto";
import { openDB } from "idb";
import { it, expect, onTestFinished, vi } from "vitest";
import {
  readQueue,
  persistOperation,
  removeOperation,
  saveSnapshot,
  readSnapshot,
  clearSnapshot,
  saveFavorites,
  readFavorites,
  saveManualBlob,
  readManualBlob,
  readPendingPhotos,
  savePendingPhoto,
  removePendingPhoto,
  favoritesKey,
  alertReadsKey,
  clearUserData,
  unsyncedCounts,
  readUnsyncedIn,
  UNKNOWN_NAMESPACE,
} from "./local";
import { demoSnapshot } from "./demo";
import type { Snapshot } from "../domain/model";

function discrepancy(queuedAt: number, uuid: string, authorId = "user-a") {
  return {
    queuedAt,
    operation: {
      kind: "discrepancy" as const,
      uuid,
      authorId,
      aircraftUuid: "aircraft",
      description: "Broken light",
    },
  };
}

function queuedPhoto(key: string, authorId: string) {
  return {
    key,
    aircraftUuid: "aircraft",
    linkedKind: "flight" as const,
    linkedUuid: "flight-1",
    authorId,
    name: key,
    type: "image/jpeg",
    size: 1,
    queuedAt: 1,
    blob: new Blob([new Uint8Array([1])], { type: "image/jpeg" }),
  };
}

// The photo store test lists every key the store holds, so a test that queues
// photos clears them even when an assertion fails.
async function clearPhotoStore() {
  const photos = await openDB("mr-logbook-photos-v1", 1);
  await photos.clear("photos");
  photos.close();
}

it("persists idempotent offline operations separately from snapshots and deployments", async () => {
  const entry = {
    queuedAt: 123,
    operation: {
      kind: "discrepancy" as const,
      uuid: crypto.randomUUID(),
      authorId: "user-a",
      aircraftUuid: "aircraft",
      description: "Broken light",
    },
  };
  await persistOperation("live:a", entry);
  await persistOperation("live:a", entry);
  await saveSnapshot("live:a", demoSnapshot());
  await clearSnapshot("live:a");
  expect(await readSnapshot("live:a")).toBeUndefined();
  expect(await readQueue("live:a")).toHaveLength(1);
  expect(await readQueue("demo")).toHaveLength(0);
  await removeOperation("live:a", entry.operation.uuid);
  expect(await readQueue("live:a")).toHaveLength(0);
});
// Devices already hold data under these names: renaming any of them strands it.
it("keeps data under the database, store and key names devices hold", async () => {
  await saveSnapshot("layout", demoSnapshot());
  await persistOperation("layout", discrepancy(2, "op-late"));
  await persistOperation("layout", discrepancy(1, "op-early"));
  await saveFavorites("layout:user", ["N1"]);
  await saveManualBlob("layout", "manual", new Blob(["pdf"]));
  const cache = await openDB("mr-v1");
  expect(cache.version).toBe(2);
  expect([...cache.objectStoreNames]).toEqual([
    "outbox",
    "settings",
    "snapshots",
  ]);
  expect(await cache.getAllKeys("outbox")).toEqual(
    expect.arrayContaining(["layout:op-early", "layout:op-late"]),
  );
  expect(await cache.get("outbox", "layout:op-late")).toMatchObject({
    namespace: "layout",
    queuedAt: 2,
  });
  expect(await cache.get("settings", "layout:user")).toEqual(["N1"]);
  expect(await cache.get("snapshots", "layout")).toBeDefined();
  cache.close();
  const manuals = await openDB("mr-manuals-v1");
  expect(manuals.version).toBe(1);
  expect([...manuals.objectStoreNames]).toEqual(["files"]);
  expect(await manuals.getAllKeys("files")).toEqual(["layout:manual"]);
  manuals.close();
  expect((await readQueue("layout")).map((q) => q.operation.uuid)).toEqual([
    "op-early",
    "op-late",
  ]);
  expect(await readFavorites("layout:user")).toEqual(["N1"]);
  expect(await (await readManualBlob("layout", "manual"))?.text()).toBe("pdf");
});

it("rewrites a cached snapshot that still holds retired work-order fields", async () => {
  const s = demoSnapshot();
  s.workOrders = [{ uuid: "wo", estimate: "100 USD" } as never];
  const cache = await openDB("mr-v1");
  await cache.put("snapshots", s, "retired");
  expect((await readSnapshot("retired"))?.workOrders).toEqual([{ uuid: "wo" }]);
  expect((await cache.get("snapshots", "retired")).workOrders).toEqual([
    { uuid: "wo" },
  ]);
  cache.close();
  await expect(removeOperation("retired", "missing")).resolves.toBeUndefined();
});

it("keeps Flightradar24 positions off the device, even in an older copy", async () => {
  const position = (provider: "flightaware" | "flightradar24") => ({
    aircraftUuid: `a-${provider}`,
    latitude: 38.9,
    longitude: -104.7,
    reportedAt: "2026-11-28T15:31:40Z",
    provider,
    fetchedAt: 1,
  });
  const s = demoSnapshot();
  s.tracking = {
    positions: [position("flightaware"), position("flightradar24")],
  } as Snapshot["tracking"];
  await saveSnapshot("limited", s);
  const cache = await openDB("mr-v1");
  onTestFinished(() => cache.close());
  const kept = [position("flightaware")];
  expect((await cache.get("snapshots", "limited")).tracking.positions).toEqual(
    kept,
  );
  await cache.put("snapshots", s, "older");
  expect((await readSnapshot("older"))?.tracking?.positions).toEqual(kept);
  expect((await cache.get("snapshots", "older")).tracking.positions).toEqual(
    kept,
  );
});

it("counts every author's unsynced entries and photos in each namespace", async () => {
  const near = "live:http://127.0.0.1:3210";
  const far = "live:http://127.0.0.1:32101";
  const bare = "live:http://localhost";
  const ported = "live:http://localhost:3210";
  const cleared = "live:http://127.0.0.1:32102";
  onTestFinished(clearPhotoStore);
  await persistOperation(near, discrepancy(1, "near-a"));
  await persistOperation(near, discrepancy(2, "near-b", "user-b"));
  await persistOperation(far, discrepancy(3, "far-a"));
  await savePendingPhoto(near, queuedPhoto("near.jpg", "user-b"));
  await savePendingPhoto(far, queuedPhoto("far-a.jpg", "user-a"));
  await savePendingPhoto(far, queuedPhoto("far-b.jpg", "user-b"));
  await saveSnapshot(bare, demoSnapshot());
  await saveSnapshot(ported, demoSnapshot());
  await savePendingPhoto(ported, queuedPhoto("ported.jpg", "user-a"));
  await savePendingPhoto(cleared, queuedPhoto("orphan.jpg", "user-a"));
  const reads = vi.spyOn(IDBObjectStore.prototype, "get");
  onTestFinished(() => reads.mockRestore());

  const counts = await unsyncedCounts();

  expect(Object.fromEntries(counts)).toMatchObject({
    [near]: 3,
    [far]: 3,
    [bare]: 0,
    [ported]: 1,
    [cleared]: 1,
  });
  expect(counts.has(UNKNOWN_NAMESPACE)).toBe(false);
  expect(reads.mock.calls).toEqual([[`${cleared}:orphan.jpg`]]);
});

it("counts a photo under its own namespace after a sign-out cleared that namespace's snapshot", async () => {
  const ns = "live:https://fleet.convex.cloud";
  onTestFinished(clearPhotoStore);
  await saveSnapshot(ns, demoSnapshot());
  await persistOperation(ns, discrepancy(1, "signed-out"));
  await savePendingPhoto(ns, queuedPhoto("waiting.jpg", "user-b"));
  await clearUserData(ns, "user-a");

  const counts = await unsyncedCounts();

  expect(counts.get(ns)).toBe(1);
  expect(counts.has(UNKNOWN_NAMESPACE)).toBe(false);
});

it("counts an entry or a photo stored without its namespace as unknown", async () => {
  onTestFinished(clearPhotoStore);
  onTestFinished(() => removeOperation("legacy", "op"));
  const cache = await openDB("mr-v1");
  await cache.put("outbox", discrepancy(1, "op"), "legacy:op");
  cache.close();
  const photos = await openDB("mr-logbook-photos-v1", 1);
  await photos.put(
    "photos",
    queuedPhoto("lost.jpg", "user-a"),
    "lost:flight-1:lost.jpg",
  );
  photos.close();

  const counts = await unsyncedCounts();

  expect(counts.get(UNKNOWN_NAMESPACE)).toBe(2);
  expect([...counts.keys()]).not.toContain(undefined);
});

it("never lets a host without a port claim the photos of that host with one", async () => {
  const bare = "live:http://[::1]";
  const ported = "live:http://[::1]:3210";
  onTestFinished(clearPhotoStore);
  await saveSnapshot(bare, demoSnapshot());
  await savePendingPhoto(bare, queuedPhoto("bare.jpg", "user-a"));
  await savePendingPhoto(ported, queuedPhoto("ported.jpg", "user-a"));

  expect(Object.fromEntries(await unsyncedCounts())).toMatchObject({
    [bare]: 1,
    [ported]: 1,
  });
});

it("lets the longer of two nested namespaces claim its own photos", async () => {
  onTestFinished(clearPhotoStore);
  await saveSnapshot("nest", demoSnapshot());
  await saveSnapshot("nest:all", demoSnapshot());
  await savePendingPhoto("nest:all", queuedPhoto("inner.jpg", "user-a"));

  expect(Object.fromEntries(await unsyncedCounts())).toMatchObject({
    nest: 0,
    "nest:all": 1,
  });
});

it("lists every author's entries and photos under the namespaces asked for, oldest first", async () => {
  const old = "live:https://old.convex.cloud";
  const older = "live:https://older.convex.cloud";
  const active = "live:https://new.convex.cloud";
  const ops: [string, string][] = [
    [old, "old-b"],
    [old, "old-a"],
    [older, "older-a"],
    [active, "new-a"],
  ];
  onTestFinished(clearPhotoStore);
  onTestFinished(async () => {
    for (const [namespace, uuid] of ops) await removeOperation(namespace, uuid);
  });
  await persistOperation(old, discrepancy(1, "old-b", "user-b"));
  await persistOperation(old, discrepancy(5, "old-a"));
  await persistOperation(older, discrepancy(3, "older-a"));
  await persistOperation(active, discrepancy(0, "new-a"));
  await savePendingPhoto(old, queuedPhoto("old.jpg", "user-b"));
  await savePendingPhoto(active, queuedPhoto("new.jpg", "user-a"));

  const left = await readUnsyncedIn([old, older]);

  expect(left.entries.map((q) => [q.namespace, q.operation.uuid])).toEqual([
    [old, "old-b"],
    [older, "older-a"],
    [old, "old-a"],
  ]);
  expect(left.photos.map((p) => [p.namespace, p.key, p.authorId])).toEqual([
    [old, "old.jpg", "user-b"],
  ]);
  expect(await left.photos[0].blob.arrayBuffer()).toEqual(
    new Uint8Array([1]).buffer,
  );
});

it("lists an entry or a photo stored without its namespace under the unknown one", async () => {
  onTestFinished(clearPhotoStore);
  onTestFinished(() => removeOperation("legacy", "op"));
  const cache = await openDB("mr-v1");
  await cache.put("outbox", discrepancy(1, "op"), "legacy:op");
  cache.close();
  const photos = await openDB("mr-logbook-photos-v1", 1);
  await photos.put(
    "photos",
    queuedPhoto("lost.jpg", "user-a"),
    "lost:flight-1:lost.jpg",
  );
  photos.close();

  const left = await readUnsyncedIn([UNKNOWN_NAMESPACE]);

  expect(left.entries.map((q) => [q.namespace, q.operation.uuid])).toEqual([
    [UNKNOWN_NAMESPACE, "op"],
  ]);
  expect(left.photos.map((p) => [p.namespace, p.key])).toEqual([
    [UNKNOWN_NAMESPACE, "lost.jpg"],
  ]);
});

it("rejects, never resolving partial counts, when a read fails", async () => {
  onTestFinished(clearPhotoStore);
  await savePendingPhoto(
    "live:https://gone.convex.cloud",
    queuedPhoto("orphan.jpg", "user-a"),
  );
  const failure = new DOMException("The read failed.", "UnknownError");
  const reads = vi
    .spyOn(IDBObjectStore.prototype, "get")
    .mockImplementation(() => {
      throw failure;
    });
  onTestFinished(() => reads.mockRestore());

  await expect(unsyncedCounts()).rejects.toBe(failure);
});

it("clears one user's device data but keeps other authors' unsynced work and the demo's own records", async () => {
  const ns = "wipe";
  await saveSnapshot(ns, demoSnapshot());
  await saveSnapshot(`${ns}:all`, demoSnapshot());
  await persistOperation(ns, discrepancy(1, "mine"));
  await persistOperation(ns, discrepancy(2, "theirs", "user-b"));
  await persistOperation("other", discrepancy(3, "elsewhere"));
  await savePendingPhoto(ns, queuedPhoto("mine.jpg", "user-a"));
  await savePendingPhoto(ns, queuedPhoto("theirs.jpg", "user-b"));
  await savePendingPhoto("other", queuedPhoto("elsewhere.jpg", "user-a"));
  await saveFavorites(favoritesKey(ns, "user-a"), ["N1"]);
  await saveFavorites(favoritesKey(ns, "user-b"), ["N2"]);
  await saveFavorites(alertReadsKey(ns, "user-a", "program"), ["due"]);
  await saveFavorites(alertReadsKey(ns, "user-a", undefined), ["due"]);
  await saveFavorites(alertReadsKey(ns, "user-b", "program"), ["due"]);
  await saveFavorites(`${ns}:demo-alert-reads:user-a:program`, ["due"]);

  await clearUserData(ns, "user-a");

  expect(await readSnapshot(ns)).toBeUndefined();
  expect(await readSnapshot(`${ns}:all`)).toBeDefined();
  const uuids = async (n: string) =>
    (await readQueue(n)).map((q) => q.operation.uuid);
  expect(await uuids(ns)).toEqual(["theirs"]);
  expect(await uuids("other")).toEqual(["elsewhere"]);
  const keys = async (n: string) =>
    (await readPendingPhotos(n)).map((p) => p.key);
  expect(await keys(ns)).toEqual(["theirs.jpg"]);
  expect(await keys("other")).toEqual(["elsewhere.jpg"]);
  expect(await readFavorites(`${ns}:user-a`)).toBeUndefined();
  expect(await readFavorites(`${ns}:user-b`)).toEqual(["N2"]);
  expect(
    await readFavorites(`${ns}:alert-reads:user-a:program`),
  ).toBeUndefined();
  expect(await readFavorites(`${ns}:alert-reads:user-a:`)).toBeUndefined();
  expect(await readFavorites(`${ns}:alert-reads:user-b:program`)).toEqual([
    "due",
  ]);
  expect(await readFavorites(`${ns}:demo-alert-reads:user-a:program`)).toEqual([
    "due",
  ]);
  // The photo store test lists every key the store holds.
  await removePendingPhoto(ns, "theirs.jpg");
  await removePendingPhoto("other", "elsewhere.jpg");
});

// Keep these two after every test that reads mr-v1: they upgrade that database
// past the version this module opens.
it("releases its shared connection when another tab upgrades the database", async () => {
  await readQueue("upgrade-test");
  const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("mr-v1", 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("A stale connection blocked the upgrade."));
  });
  expect(upgraded.version).toBe(3);
  upgraded.close();
  await expect(readQueue("upgrade-test")).rejects.toMatchObject({
    name: "VersionError",
  });
});

it("rejects with VersionError, never resolving zeros, once another tab upgraded the database", async () => {
  (await openDB("mr-v1", 99)).close();

  await expect(unsyncedCounts()).rejects.toMatchObject({
    name: "VersionError",
  });
});

it("releases the manual files connection when another tab upgrades it", async () => {
  await readManualBlob("upgrade-test", "manual");
  const upgraded = await openDB("mr-manuals-v1", 2, {
    blocked: () => {
      throw new Error("A stale connection blocked the upgrade.");
    },
  });
  expect(upgraded.version).toBe(2);
  upgraded.close();
  await expect(readManualBlob("upgrade-test", "manual")).rejects.toMatchObject({
    name: "VersionError",
  });
});

it("queues logbook page photos per namespace, replacing a photo saved again under its key", async () => {
  const photo = (key: string, queuedAt: number, error?: string) => ({
    key,
    aircraftUuid: "aircraft",
    linkedKind: "flight" as const,
    linkedUuid: "flight-1",
    authorId: "user-a",
    programUuid: "program",
    name: key,
    type: "image/jpeg",
    size: 3,
    queuedAt,
    error,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }),
  });
  await savePendingPhoto("live:a", photo("late.jpg", 5));
  await savePendingPhoto("live:a", photo("early.jpg", 1));
  await savePendingPhoto("live:a", photo("early.jpg", 1, "Refused"));
  await savePendingPhoto("demo", photo("demo.jpg", 2));
  const queued = await readPendingPhotos("live:a");
  expect(queued.map((p) => [p.key, p.error])).toEqual([
    ["early.jpg", "Refused"],
    ["late.jpg", undefined],
  ]);
  expect(await queued[0].blob.arrayBuffer()).toEqual(
    new Uint8Array([1, 2, 3]).buffer,
  );
  await removePendingPhoto("live:a", "early.jpg");
  await removePendingPhoto("live:a", "missing.jpg");
  expect((await readPendingPhotos("live:a")).map((p) => p.key)).toEqual([
    "late.jpg",
  ]);
  expect((await readPendingPhotos("demo")).map((p) => p.key)).toEqual([
    "demo.jpg",
  ]);
  const db = await openDB("mr-logbook-photos-v1", 1);
  expect([...db.objectStoreNames]).toEqual(["photos"]);
  expect(await db.getAllKeys("photos")).toEqual([
    "demo:demo.jpg",
    "live:a:late.jpg",
  ]);
  db.close();
});
